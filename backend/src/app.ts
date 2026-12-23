import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyRequest } from 'fastify';
import { z } from 'zod';
import { Auth } from './auth.js';
import { DATE_RE, isRealDate, TIME_RE } from './dates.js';
import type { Db } from './db.js';
import { AppError } from './errors.js';
import type { Extractor, PageFile, PageType } from './extract.js';
import type { OtpProvider } from './otp.js';
import { Prescriptions, Review } from './prescriptions.js';
import type { Storage } from './storage.js';

declare module 'fastify' {
  interface FastifyRequest {
    userId: string;
  }
}

export interface Deps {
  db: Db;
  storage: Storage;
  otp: OtpProvider;
  extract: Extractor;
  jwtSecret: string;
  allowedDialCodes?: string[];
  trustProxy?: boolean;
  logger?: boolean;
}

const MB = 1024 * 1024;
const MAX_PAGES = 6;
// Claude accepts images up to 5 MB after base64 encoding, which adds a third.
const MAX_IMAGE = 3.5 * MB;
const MAX_PDF = 10 * MB;

/** Decides the type from the file's first bytes, because the type a client sends can be wrong. */
export function detectType(data: Buffer): PageType | null {
  if (data.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg';
  if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  if (data.toString('latin1', 0, 5) === '%PDF-') return 'application/pdf';
  return null;
}

const Phone = z.string().regex(/^\+[1-9]\d{7,14}$/, 'Enter your mobile number with its country code');
const Id = z.object({ id: z.uuid() });
const LocalDate = z.string().refine(isRealDate, 'Use a real date as YYYY-MM-DD');

// Azure App Service passes the client address with its port, which changes on every connection.
const clientIp = (req: FastifyRequest) => req.ip.replace(/^(\d+\.\d+\.\d+\.\d+):\d+$/, '$1');

export async function buildApp(deps: Deps) {
  const app = Fastify({
    logger: deps.logger ? { redact: ['req.headers.authorization'] } : false,
    trustProxy: deps.trustProxy ?? false,
    bodyLimit: MB,
  });
  const auth = new Auth(deps.jwtSecret);
  const prescriptions = new Prescriptions(deps.db, deps.storage, deps.extract, app.log);

  await app.register(helmet);
  await app.register(multipart, { limits: { files: MAX_PAGES, fileSize: MAX_PDF, fields: 2, fieldSize: 100 } });
  await app.register(rateLimit, { max: 300, timeWindow: '1 minute', keyGenerator: clientIp });

  app.setErrorHandler((error: Error & { statusCode?: number; code?: string }, req, reply) => {
    if (error instanceof AppError) {
      return reply.code(error.statusCode).send({ code: error.code, message: error.message });
    }
    if (error instanceof z.ZodError) {
      return reply.code(400).send({ code: 'invalid', message: error.issues[0]?.message ?? 'Check the details and try again.' });
    }
    if (error.statusCode === 413) {
      return reply.code(413).send({ code: 'too_large', message: `Send at most ${MAX_PAGES} pages, each PDF up to 10 MB.` });
    }
    if (error.statusCode === 429) {
      return reply.code(429).send({ code: 'too_many_requests', message: 'Too many attempts. Wait a few minutes and try again.' });
    }
    if (error.statusCode && error.statusCode < 500) {
      return reply.code(error.statusCode).send({ code: 'bad_request', message: 'The request was not valid.' });
    }
    req.log.error(error);
    return reply.code(500).send({ code: 'server_error', message: 'Something went wrong. Try again.' });
  });

  app.get('/health', async () => {
    await deps.db.query('select 1');
    return { ok: true };
  });

  // ---- Login ----

  const byIp = (max: number) => ({ config: { rateLimit: { max, timeWindow: '15 minutes' } } });
  // The plugin applies only one route limit per request, so limits by phone or user are checked by hand.
  const limiter = (max: number, timeWindow: string, keyGenerator: (req: FastifyRequest) => string) => {
    const check = app.createRateLimit({ max, timeWindow, keyGenerator });
    return async (req: FastifyRequest) => {
      const result = await check(req);
      if (!result.isAllowed && result.isExceeded) {
        throw new AppError(429, 'too_many_requests', 'Too many attempts. Wait a while and try again.');
      }
    };
  };
  const byPhone = (max: number) =>
    limiter(max, '15 minutes', (req) => String((req.body as { phone?: unknown } | null)?.phone));

  app.post('/auth/otp/request', { ...byIp(20), preHandler: byPhone(5) }, async (req, reply) => {
    const { phone } = z.object({ phone: Phone }).parse(req.body);
    const allowed = deps.allowedDialCodes ?? [];
    if (allowed.length > 0 && !allowed.some((code) => phone.startsWith(code))) {
      throw new AppError(400, 'country_not_supported', 'The app is not available for numbers from this country yet.');
    }
    await deps.otp.send(phone);
    return reply.code(204).send();
  });

  app.post('/auth/otp/verify', { ...byIp(40), preHandler: byPhone(10) }, async (req) => {
    const { phone, code } = z
      .object({ phone: Phone, code: z.string().regex(/^\d{4,8}$/, 'Enter the code from the SMS') })
      .parse(req.body);
    if (!(await deps.otp.check(phone, code))) {
      throw new AppError(400, 'wrong_code', 'That code is wrong or has expired.');
    }
    const { rows } = await deps.db.query(
      `insert into users (phone) values ($1) on conflict (phone) do update set phone = excluded.phone returning id`,
      [phone],
    );
    return auth.createSession(deps.db, rows[0].id);
  });

  const RefreshBody = z.object({ refreshToken: z.string().min(1).max(200) });
  app.post('/auth/refresh', byIp(100), async (req) => auth.refresh(deps.db, RefreshBody.parse(req.body).refreshToken));
  app.post('/auth/logout', async (req, reply) => {
    await auth.revoke(deps.db, RefreshBody.parse(req.body).refreshToken);
    return reply.code(204).send();
  });

  // ---- Everything below needs a logged-in user ----

  await app.register(async (api) => {
    api.decorateRequest('userId', '');
    api.addHook('onRequest', async (req) => {
      req.userId = await auth.verify(req.headers.authorization);
    });

    api.get('/me', async (req) => {
      const { rows } = await deps.db.query(`select phone from users where id = $1`, [req.userId]);
      if (!rows[0]) throw new AppError(401, 'signed_out', 'Please log in again.');
      return rows[0];
    });
    api.delete('/me', async (req, reply) => {
      await prescriptions.removeUser(req.userId);
      return reply.code(204).send();
    });

    // Each scan costs a Claude request, so new scans and retries share one limit.
    const scanLimit = { preHandler: limiter(20, '1 hour', (req) => req.userId) };

    // Send the "scannedOn" field, then one to six "pages" files.
    api.post('/prescriptions', scanLimit, async (req, reply) => {
      const pages: PageFile[] = [];
      let scannedOn = '';
      for await (const part of req.parts()) {
        if (part.type === 'field') {
          if (part.fieldname === 'scannedOn') scannedOn = String(part.value);
          continue;
        }
        const data = await part.toBuffer();
        const contentType = detectType(data);
        if (!contentType) throw new AppError(400, 'bad_file', 'Use a JPEG, PNG or WebP photo, or a PDF.');
        if (contentType !== 'application/pdf' && data.length > MAX_IMAGE) {
          throw new AppError(413, 'too_large', 'This photo is too large. Use one under 3.5 MB.');
        }
        pages.push({ data, contentType });
      }
      if (pages.length === 0) throw new AppError(400, 'no_pages', 'Add at least one page.');
      const id = await prescriptions.create(req.userId, pages, LocalDate.parse(scannedOn));
      return reply.code(202).send({ id });
    });

    api.get('/prescriptions', async (req) => prescriptions.list(req.userId));
    api.get('/prescriptions/:id', async (req) => prescriptions.get(req.userId, Id.parse(req.params).id));
    api.post('/prescriptions/:id/retry', scanLimit, async (req, reply) => {
      await prescriptions.retry(req.userId, Id.parse(req.params).id);
      return reply.code(202).send();
    });
    api.put('/prescriptions/:id', async (req) => {
      const { id } = Id.parse(req.params);
      await prescriptions.confirm(req.userId, id, Review.parse(req.body));
      return prescriptions.get(req.userId, id);
    });
    api.delete('/prescriptions/:id', async (req, reply) => {
      await prescriptions.remove(req.userId, Id.parse(req.params).id);
      return reply.code(204).send();
    });
    api.get('/prescriptions/:id/pages/:page', async (req, reply) => {
      const { id, page } = Id.extend({ page: z.coerce.number().int().positive() }).parse(req.params);
      const file = await prescriptions.page(req.userId, id, page);
      return reply.type(file.contentType).header('cache-control', 'private, max-age=3600').send(file.data);
    });

    api.get('/schedule', async (req) => {
      const { from, days } = z.object({ from: LocalDate, days: z.coerce.number().int().min(1).max(60) }).parse(req.query);
      return prescriptions.schedule(req.userId, from, days);
    });

    api.put('/doses', async (req, reply) => {
      const body = z
        .object({
          medicineId: z.uuid(),
          at: z.string().refine((v) => {
            const [d = '', t = ''] = v.split('T');
            return DATE_RE.test(d) && isRealDate(d) && TIME_RE.test(t) && v.length === 16;
          }, 'Use a time as YYYY-MM-DDTHH:MM'),
          status: z.enum(['taken', 'skipped']).nullable(),
        })
        .parse(req.body);
      await prescriptions.logDose(req.userId, body.medicineId, body.at, body.status);
      return reply.code(204).send();
    });

    api.put('/appointments/:id/done', async (req, reply) => {
      const { done } = z.object({ done: z.boolean() }).parse(req.body);
      await prescriptions.setAppointmentDone(req.userId, Id.parse(req.params).id, done);
      return reply.code(204).send();
    });
  });

  return { app, prescriptions };
}
