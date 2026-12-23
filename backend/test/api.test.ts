import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { createDb, migrate, type Db } from '../src/db.js';
import { AppError } from '../src/errors.js';
import type { Extraction, PageFile } from '../src/extract.js';
import { DevOtp } from '../src/otp.js';
import { AzureStorage } from '../src/storage.js';
import { extraction } from './sample.js';
import { AZURITE_PORT } from './setup.js';

const DAY = '2026-03-02';
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('scan of page')]);
const SCHEMA = `test_${Date.now()}`;
const URL = process.env.TEST_DATABASE_URL ?? 'postgres://app:app@localhost:5432/app';

const storage = new AzureStorage({
  // Azurite's public, well-known development account.
  AZURE_STORAGE_CONNECTION_STRING: `DefaultEndpointsProtocol=http;AccountName=devstoreaccount1;AccountKey=Eby8vdM02xNOcqFlqUwJPLlmEtlCDXJ1OUzFT50uSRZ6IFsuFq2UVErCz4I6tq/K1SZFPTOtr/KBHBeksoGMGw==;BlobEndpoint=http://127.0.0.1:${AZURITE_PORT}/devstoreaccount1;`,
  AZURE_STORAGE_ACCOUNT_URL: undefined,
  AZURE_STORAGE_CONTAINER: 'test',
});

let db: Db;
let app: Awaited<ReturnType<typeof buildApp>>['app'];
let prescriptions: Awaited<ReturnType<typeof buildApp>>['prescriptions'];
let read: (pages: PageFile[], country: string) => Promise<Extraction>;

const build = () =>
  buildApp({ db, storage, otp: new DevOtp('123456'), extract: (pages, _scannedOn, country) => read(pages, country), jwtSecret: 'x'.repeat(32), allowedDialCodes: ['+91', '+1'] });

beforeAll(async () => {
  const admin = createDb(URL, false);
  await admin.query(`create schema ${SCHEMA}`);
  await admin.end();
  db = createDb(`${URL}?options=-c%20search_path%3D${SCHEMA}`, false);
  await migrate(db);
  await migrate(db); // safe to run on every start
  await storage.init();
  ({ app, prescriptions } = await build());
});
afterAll(async () => {
  await app.close();
  await db.query(`drop schema ${SCHEMA} cascade`);
  await db.end();
});

let nextPhone = 9000000000;
async function login(phone = `+91${nextPhone++}`) {
  await app.inject({ method: 'POST', url: '/auth/otp/request', payload: { phone } });
  const res = await app.inject({ method: 'POST', url: '/auth/otp/verify', payload: { phone, code: '123456' } });
  const session = res.json();
  const call = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) =>
    app.inject({ method, url, payload, headers: { authorization: `Bearer ${session.accessToken}` } });
  return { ...session, call } as { accessToken: string; refreshToken: string; call: typeof call };
}

function form(files: Buffer[], scannedOn = DAY) {
  const parts: Uint8Array[] = [Buffer.from(`--b\r\ncontent-disposition: form-data; name="scannedOn"\r\n\r\n${scannedOn}\r\n`)];
  for (const f of files) {
    parts.push(Buffer.from('--b\r\ncontent-disposition: form-data; name="pages"; filename="p"\r\ncontent-type: image/jpeg\r\n\r\n'), f, Buffer.from('\r\n'));
  }
  return Buffer.concat([...parts, Buffer.from('--b--\r\n')]);
}
const upload = (token: string, payload: Buffer) =>
  app.inject({ method: 'POST', url: '/prescriptions', payload, headers: { authorization: `Bearer ${token}`, 'content-type': 'multipart/form-data; boundary=b' } });

async function scan(user: Awaited<ReturnType<typeof login>>, files = [JPEG]) {
  const res = await upload(user.accessToken, form(files));
  expect(res.statusCode).toBe(202);
  await Promise.all(prescriptions.running);
  return res.json().id as string;
}

describe('login', () => {
  it('rejects bad numbers, unsupported countries and wrong codes', async () => {
    const send = (url: string, payload: object) => app.inject({ method: 'POST', url, payload });
    expect((await send('/auth/otp/request', { phone: '98765' })).statusCode).toBe(400);
    expect((await send('/auth/otp/request', { phone: '+447700900123' })).json().code).toBe('country_not_supported');
    expect((await send('/auth/otp/verify', { phone: '+919000000000', code: '000000' })).json().code).toBe('wrong_code');
  });

  it('keeps the same account for the same number', async () => {
    const a = await login('+919111111111');
    const id = await scan(a, [JPEG]).catch(() => null);
    const b = await login('+919111111111');
    expect((await b.call('GET', '/prescriptions')).json().map((p: any) => p.id)).toEqual([id]);
  });

  it('replaces the refresh token each time and stops after logout', async () => {
    const { refreshToken } = await login();
    const refresh = (token: string) => app.inject({ method: 'POST', url: '/auth/refresh', payload: { refreshToken: token } });
    const next = await refresh(refreshToken);
    expect(next.statusCode).toBe(200);
    expect((await refresh(refreshToken)).statusCode).toBe(401);
    await app.inject({ method: 'POST', url: '/auth/logout', payload: { refreshToken: next.json().refreshToken } });
    expect((await refresh(next.json().refreshToken)).statusCode).toBe(401);
  });

  it('limits codes per number and guesses per number', async () => {
    const { app: fresh } = await build();
    const send = (url: string, payload: object) => fresh.inject({ method: 'POST', url, payload }).then((r) => r.statusCode);
    const phone = '+919222222222';
    for (let i = 0; i < 5; i++) expect(await send('/auth/otp/request', { phone })).toBe(204);
    expect(await send('/auth/otp/request', { phone })).toBe(429);
    expect(await send('/auth/otp/request', { phone: '+919222222223' })).toBe(204);
    for (let i = 0; i < 10; i++) expect(await send('/auth/otp/verify', { phone, code: '000000' })).toBe(400);
    expect(await send('/auth/otp/verify', { phone, code: '123456' })).toBe(429);
    await fresh.close();
  });

  it('needs a valid token', async () => {
    expect((await app.inject('/prescriptions')).statusCode).toBe(401);
    expect((await app.inject({ url: '/schedule', headers: { authorization: 'Bearer nonsense' } })).statusCode).toBe(401);
  });
});

describe('prescriptions', () => {
  beforeAll(() => {
    read = async () => extraction();
  });

  it('goes from scan to review to reminders', async () => {
    const user = await login();
    let received: PageFile[] = [];
    read = async (pages) => ((received = pages), extraction());
    const id = await scan(user, [JPEG, JPEG]);
    expect(received).toHaveLength(2);

    const scanned = (await user.call('GET', `/prescriptions/${id}`)).json();
    expect(scanned).toMatchObject({
      status: 'needs_review', patientName: 'Test Patient', patientAge: '42 years', weightKg: 61.5, prescribedOn: DAY,
      symptoms: ['fever', 'sore throat'], diagnoses: ['tonsillitis'], treatment: ['rest'], vitals: [{ name: 'BP', value: '120/80' }],
      pages: [{ pageNo: 1 }, { pageNo: 2 }],
    });

    // The stored scan comes back byte for byte.
    const page = await user.call('GET', `/prescriptions/${id}/pages/1`);
    expect(page.headers['content-type']).toBe('image/jpeg');
    expect(page.rawPayload.equals(JPEG)).toBe(true);

    // Nothing is scheduled until the user confirms.
    const schedule = async (from = DAY, days = 30) => (await user.call('GET', `/schedule?from=${from}&days=${days}`)).json().items;
    expect(await schedule()).toEqual([]);

    scanned.medicines[0].times = ['09:00'];
    scanned.appointments[1].dueTime = '17:30';
    expect((await user.call('PUT', `/prescriptions/${id}`, scanned)).json().status).toBe('confirmed');
    const items = await schedule();
    expect(items.filter((i: any) => i.type === 'medicine').map((i: any) => i.at)).toEqual(
      ['02', '03', '04', '05', '06'].map((d) => `2026-03-${d}T09:00`),
    );
    expect(items.find((i: any) => i.type === 'lab')).toMatchObject({ at: '2026-03-05T09:00', hasTime: false, title: 'CBC' });
    expect(items.find((i: any) => i.type === 'doctor_visit')).toMatchObject({ at: '2026-03-09T17:30', hasTime: true });

    // A logged dose survives a later edit.
    const medicineId = scanned.medicines[0].id;
    const dose = (status: string | null) => user.call('PUT', '/doses', { medicineId, at: `${DAY}T09:00`, status });
    expect((await dose('taken')).statusCode).toBe(204);
    await user.call('PUT', `/prescriptions/${id}`, { ...scanned, patientName: 'Corrected' });
    expect((await schedule(DAY, 1))[0].status).toBe('taken');
    await dose(null);
    expect((await schedule(DAY, 1))[0].status).toBe('pending');

    await user.call('PUT', `/appointments/${scanned.appointments[0].id}/done`, { done: true });
    expect((await schedule()).find((i: any) => i.type === 'lab').status).toBe('done');
  });

  it('passes on the country, because India and the US order dates differently', async () => {
    const seen: string[] = [];
    read = async (_pages, country) => (seen.push(country), extraction());
    await scan(await login('+919333333333'));
    await scan(await login('+12025550123'));
    expect(seen).toEqual(['India', 'the United States']);
  });

  it('refuses a review that would leave a medicine without a reminder time', async () => {
    const user = await login();
    const id = await scan(user);
    const p = (await user.call('GET', `/prescriptions/${id}`)).json();
    p.medicines[0].times = [];
    const res = await user.call('PUT', `/prescriptions/${id}`, p);
    expect(res.statusCode).toBe(400);
    expect(res.json().message).toBe('Add at least one time for each medicine');
  });

  it('keeps one user out of another user’s data', async () => {
    const owner = await login();
    const other = await login();
    const id = await scan(owner);
    const p = (await owner.call('GET', `/prescriptions/${id}`)).json();
    await owner.call('PUT', `/prescriptions/${id}`, p);
    const attempts = await Promise.all([
      other.call('GET', `/prescriptions/${id}`),
      other.call('GET', `/prescriptions/${id}/pages/1`),
      other.call('PUT', `/prescriptions/${id}`, p),
      other.call('DELETE', `/prescriptions/${id}`),
      other.call('PUT', '/doses', { medicineId: p.medicines[0].id, at: `${DAY}T08:00`, status: 'taken' }),
      other.call('PUT', `/appointments/${p.appointments[0].id}/done`, { done: true }),
    ]);
    expect(attempts.map((r) => r.statusCode)).toEqual([404, 404, 404, 404, 404, 404]);
    expect((await other.call('GET', `/schedule?from=${DAY}&days=5`)).json()).toEqual({ items: [], continues: false });

    // Nor can someone move another user's medicine into their own prescription.
    const mine = await scan(other);
    const own = (await other.call('GET', `/prescriptions/${mine}`)).json();
    own.medicines[0].id = p.medicines[0].id;
    expect((await other.call('PUT', `/prescriptions/${mine}`, own)).statusCode).toBe(404);
    expect((await owner.call('GET', `/prescriptions/${id}`)).json().medicines).toHaveLength(1);
  });

  it('explains a failed scan and can read it again', async () => {
    const user = await login();
    read = async () => {
      throw new AppError(422, 'unreadable', 'Too blurry.');
    };
    const id = await scan(user);
    expect((await user.call('GET', `/prescriptions/${id}`)).json()).toMatchObject({ status: 'failed', error: 'Too blurry.' });
    read = async (pages) => (expect(pages[0]!.data.equals(JPEG)).toBe(true), extraction());
    expect((await user.call('POST', `/prescriptions/${id}/retry`)).statusCode).toBe(202);
    await Promise.all(prescriptions.running);
    expect((await user.call('GET', `/prescriptions/${id}`)).json().status).toBe('needs_review');
    expect((await user.call('POST', `/prescriptions/${id}/retry`)).statusCode).toBe(409);
  });

  it('frees a scan that a server restart left behind', async () => {
    const user = await login();
    const id = await scan(user);
    await db.query(`update prescriptions set status = 'processing', processing_since = now() - interval '1 hour' where id = $1`, [id]);
    expect((await user.call('GET', '/prescriptions')).json()[0].status).toBe('failed');
  });

  it('rejects files that are not scans, and too many pages', async () => {
    const user = await login();
    expect((await upload(user.accessToken, form([Buffer.from('<script>')]))).json().code).toBe('bad_file');
    expect((await upload(user.accessToken, form([]))).json().code).toBe('no_pages');
    expect((await upload(user.accessToken, form([JPEG], '2026-02-31'))).statusCode).toBe(400);
    expect((await upload(user.accessToken, form(Array(7).fill(JPEG)))).statusCode).toBe(413);
  });

  it('limits how many scans one user can send', async () => {
    const user = await login();
    for (let i = 0; i < 20; i++) expect((await upload(user.accessToken, form([]))).statusCode).toBe(400);
    expect((await upload(user.accessToken, form([JPEG]))).statusCode).toBe(429);
    const other = await login();
    expect((await upload(other.accessToken, form([JPEG]))).statusCode).toBe(202);
    await Promise.all(prescriptions.running);
  });

  it('deletes the scan from storage with the prescription, and with the account', async () => {
    const user = await login();
    const blob = async (id: string) => (await db.query(`select blob_name from prescription_pages where prescription_id = $1`, [id])).rows[0].blob_name;
    const first = await scan(user);
    const firstBlob = await blob(first);
    await user.call('DELETE', `/prescriptions/${first}`);
    await expect(storage.get(firstBlob)).rejects.toMatchObject({ statusCode: 404 });
    const secondBlob = await blob(await scan(user));
    expect((await user.call('DELETE', '/me')).statusCode).toBe(204);
    await expect(storage.get(secondBlob)).rejects.toMatchObject({ statusCode: 404 });
    expect((await user.call('GET', '/me')).statusCode).toBe(401);
  });
});
