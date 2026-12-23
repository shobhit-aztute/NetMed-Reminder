import { z } from 'zod';
import { addDays, isRealDate, TIME_RE } from './dates.js';
import type { Db, Queryable } from './db.js';
import { transaction } from './db.js';
import { AppError } from './errors.js';
import type { Extractor, PageFile, PageType } from './extract.js';
import { buildPlan } from './plan.js';
import { buildSchedule, continuesAfter, type AppointmentRow, type MedicineRow } from './schedule.js';
import type { Storage } from './storage.js';

/** The launch countries. They write numeric dates in a different order. */
const countryOf = (phone: string) => (phone.startsWith('+91') ? 'India' : phone.startsWith('+1') ? 'the United States' : '');

const EXTENSION: Record<PageType, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

const date = z.string().refine(isRealDate, 'Use a real date as YYYY-MM-DD');
const time = z.string().regex(TIME_RE, 'Use a time as HH:MM');
const short = z.string().trim().max(300);
const long = z.string().trim().max(4000);
const list = z.array(z.string().trim().min(1).max(1000)).max(100);

/** What the user sends back after reviewing, and possibly correcting, a scan. */
export const Review = z.object({
  patientName: short,
  patientAge: short,
  patientSex: short,
  weightKg: z.number().positive().max(700).nullable(),
  heightCm: z.number().positive().max(300).nullable(),
  prescribedOn: date.nullable(),
  doctorName: short,
  doctorDetails: long,
  clinic: long,
  symptoms: list,
  diagnoses: list,
  treatment: list,
  vitals: z.array(z.object({ name: short, value: short })).max(50),
  otherNotes: long,
  medicines: z
    .array(
      z
        .object({
          id: z.uuid().optional(),
          name: short.min(1),
          strength: short,
          form: short,
          dose: short,
          instructions: long,
          schedule: z.enum(['daily', 'every_n_days', 'weekly', 'as_needed']),
          times: z.array(time).max(24),
          everyNDays: z.int().min(1).max(365),
          weekdays: z.array(z.int().min(0).max(6)).max(7),
          startDate: date,
          endDate: date.nullable(),
          remindersOn: z.boolean(),
        })
        .refine((m) => m.schedule === 'as_needed' || m.times.length > 0, 'Add at least one time for each medicine')
        .refine((m) => m.schedule !== 'weekly' || m.weekdays.length > 0, 'Choose at least one day for each weekly medicine')
        .refine((m) => !m.endDate || m.endDate >= m.startDate, 'The end date must be on or after the start date'),
    )
    .max(50),
  appointments: z
    .array(
      z.object({
        id: z.uuid().optional(),
        kind: z.enum(['lab', 'doctor_visit']),
        title: short.min(1),
        instructions: long,
        dueDate: date.nullable(),
        dueTime: time.nullable(),
        remindersOn: z.boolean(),
      }),
    )
    .max(50),
});
export type Review = z.infer<typeof Review>;

const PRESCRIPTION_COLUMNS = `
  id, status, error, scanned_on as "scannedOn", patient_name as "patientName", patient_age as "patientAge",
  patient_sex as "patientSex", weight_kg as "weightKg", height_cm as "heightCm", prescribed_on as "prescribedOn",
  doctor_name as "doctorName", doctor_details as "doctorDetails", clinic, symptoms, diagnoses, treatment, vitals,
  other_notes as "otherNotes", warnings, created_at as "createdAt"`;

const MEDICINE_COLUMNS = `
  m.id, m.prescription_id as "prescriptionId", m.name, m.strength, m.form, m.dose, m.written_as as "writtenAs",
  m.instructions, m.schedule, m.times, m.every_n_days as "everyNDays", m.weekdays, m.start_date as "startDate",
  m.end_date as "endDate", m.reminders_on as "remindersOn", m.check_note as "checkNote"`;

const APPOINTMENT_COLUMNS = `
  a.id, a.prescription_id as "prescriptionId", a.kind, a.title, a.instructions, a.due_date as "dueDate",
  a.due_time as "dueTime", a.reminders_on as "remindersOn", a.done, a.check_note as "checkNote"`;

const notFound = () => new AppError(404, 'not_found', 'This prescription no longer exists.');

/** Reading a scan runs in memory, so a server restart can leave one stuck. After this long it counts as failed. */
const STUCK_AFTER = `interval '12 minutes'`;

export class Prescriptions {
  /** Scans being read right now. Tests wait on these. */
  readonly running = new Set<Promise<void>>();

  constructor(
    private readonly db: Db,
    private readonly storage: Storage,
    private readonly extract: Extractor,
    private readonly log: { error(obj: unknown, msg?: string): void },
  ) {}

  async create(userId: string, pages: PageFile[], scannedOn: string): Promise<string> {
    const id = crypto.randomUUID();
    const names = pages.map((p, i) => `${userId}/${id}/page-${i + 1}.${EXTENSION[p.contentType]}`);
    try {
      await Promise.all(pages.map((p, i) => this.storage.put(names[i]!, p.data, p.contentType)));
      await transaction(this.db, async (tx) => {
        await tx.query(`insert into prescriptions (id, user_id, status, scanned_on) values ($1, $2, 'processing', $3)`, [id, userId, scannedOn]);
        for (const [i, p] of pages.entries()) {
          await tx.query(`insert into prescription_pages values ($1, $2, $3, $4)`, [id, i + 1, names[i], p.contentType]);
        }
      });
    } catch (error) {
      await this.storage.remove(names).catch(() => {});
      throw error;
    }
    this.read(id, pages, scannedOn);
    return id;
  }

  async retry(userId: string, id: string): Promise<void> {
    await this.failStuck(userId);
    const { rows } = await this.db.query(
      `update prescriptions set status = 'processing', error = null, processing_since = now()
       where id = $1 and user_id = $2 and status = 'failed' returning scanned_on`,
      [id, userId],
    );
    if (!rows[0]) throw new AppError(409, 'not_failed', 'This prescription cannot be read again right now.');
    try {
      const pages = await this.pages(userId, id);
      const files = await Promise.all(
        pages.map(async (p) => ({ data: await this.storage.get(p.blob_name), contentType: p.content_type as PageType })),
      );
      this.read(id, files, rows[0].scanned_on);
    } catch (error) {
      await this.fail(id, error);
      throw error;
    }
  }

  private read(id: string, pages: PageFile[], scannedOn: string): void {
    const job = (async () => {
      try {
        const { rows } = await this.db.query(
          `select u.phone from users u join prescriptions p on p.user_id = u.id where p.id = $1`,
          [id],
        );
        const extraction = await this.extract(pages, scannedOn, countryOf(rows[0]?.phone ?? ''));
        await this.saveExtraction(id, extraction, scannedOn);
      } catch (error) {
        await this.fail(id, error);
      }
    })()
      .catch((error) => this.log.error(error, 'Could not record a failed scan'))
      .finally(() => this.running.delete(job));
    this.running.add(job);
  }

  private async fail(id: string, error: unknown): Promise<void> {
    if (!(error instanceof AppError)) this.log.error(error, 'Reading a prescription failed');
    const message = error instanceof AppError ? error.message : 'Something went wrong while reading this prescription. Try again.';
    await this.db.query(`update prescriptions set status = 'failed', error = $2 where id = $1 and status = 'processing'`, [id, message]);
  }

  private async saveExtraction(id: string, x: Parameters<typeof buildPlan>[0], scannedOn: string): Promise<void> {
    const plan = buildPlan(x, scannedOn);
    await transaction(this.db, async (tx) => {
      const { rowCount } = await tx.query(
        `update prescriptions set status = 'needs_review', patient_name = $2, patient_age = $3, patient_sex = $4, weight_kg = $5,
           height_cm = $6, prescribed_on = $7, doctor_name = $8, doctor_details = $9, clinic = $10, symptoms = $11,
           diagnoses = $12, treatment = $13, vitals = $14, other_notes = $15, warnings = $16, raw_extraction = $17
         where id = $1 and status = 'processing'`,
        [
          id, x.patient_name, x.patient_age, x.patient_sex, x.weight_kg, x.height_cm, plan.prescribedOn, x.doctor_name,
          x.doctor_details, x.clinic, x.symptoms, x.diagnoses, x.treatment, JSON.stringify(x.vitals), x.other_notes,
          plan.warnings, JSON.stringify(x),
        ],
      );
      // Deleted, or already marked as stuck, while Claude was reading it.
      if (rowCount === 0) return;
      for (const [i, m] of plan.medicines.entries()) {
        await tx.query(
          `insert into medicines (prescription_id, position, name, strength, form, dose, written_as, instructions, schedule,
             times, every_n_days, weekdays, start_date, end_date, check_note)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
          [id, i, m.name, m.strength, m.form, m.dose, m.writtenAs, m.instructions, m.schedule, m.times, m.everyNDays, m.weekdays, m.startDate, m.endDate, m.checkNote],
        );
      }
      for (const [i, a] of plan.appointments.entries()) {
        await tx.query(
          `insert into appointments (prescription_id, position, kind, title, instructions, due_date, due_time, check_note)
           values ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [id, i, a.kind, a.title, a.instructions, a.dueDate, a.dueTime, a.checkNote],
        );
      }
    });
  }

  private async failStuck(userId: string): Promise<void> {
    await this.db.query(
      `update prescriptions set status = 'failed', error = 'Reading this prescription took too long. Try again.'
       where user_id = $1 and status = 'processing' and processing_since < now() - ${STUCK_AFTER}`,
      [userId],
    );
  }

  async list(userId: string) {
    await this.failStuck(userId);
    const { rows } = await this.db.query(
      `select ${PRESCRIPTION_COLUMNS} from prescriptions where user_id = $1 order by created_at desc`,
      [userId],
    );
    return rows;
  }

  async get(userId: string, id: string) {
    await this.failStuck(userId);
    const { rows } = await this.db.query(
      `select ${PRESCRIPTION_COLUMNS} from prescriptions where id = $1 and user_id = $2`,
      [id, userId],
    );
    if (!rows[0]) throw notFound();
    const [medicines, appointments, pages] = await Promise.all([
      this.db.query(`select ${MEDICINE_COLUMNS} from medicines m where prescription_id = $1 order by position`, [id]),
      this.db.query(`select ${APPOINTMENT_COLUMNS} from appointments a where prescription_id = $1 order by position`, [id]),
      this.db.query(`select page_no as "pageNo", content_type as "contentType" from prescription_pages where prescription_id = $1 order by page_no`, [id]),
    ]);
    return { ...rows[0], medicines: medicines.rows, appointments: appointments.rows, pages: pages.rows };
  }

  private async pages(userId: string, id: string): Promise<{ page_no: number; blob_name: string; content_type: string }[]> {
    const { rows } = await this.db.query(
      `select g.page_no, g.blob_name, g.content_type from prescription_pages g
       join prescriptions p on p.id = g.prescription_id where p.id = $1 and p.user_id = $2 order by g.page_no`,
      [id, userId],
    );
    return rows;
  }

  async page(userId: string, id: string, pageNo: number) {
    const page = (await this.pages(userId, id)).find((p) => p.page_no === pageNo);
    if (!page) throw notFound();
    return { data: await this.storage.get(page.blob_name), contentType: page.content_type };
  }

  /** Saves the reviewed details. Nothing is scheduled until this has happened once. */
  async confirm(userId: string, id: string, r: Review): Promise<void> {
    await transaction(this.db, async (tx) => {
      const { rowCount } = await tx.query(
        `update prescriptions set status = 'confirmed', confirmed_at = coalesce(confirmed_at, now()), patient_name = $3,
           patient_age = $4, patient_sex = $5, weight_kg = $6, height_cm = $7, prescribed_on = $8, doctor_name = $9,
           doctor_details = $10, clinic = $11, symptoms = $12, diagnoses = $13, treatment = $14, vitals = $15,
           other_notes = $16, warnings = '{}'
         where id = $1 and user_id = $2 and status in ('needs_review', 'confirmed')`,
        [
          id, userId, r.patientName, r.patientAge, r.patientSex, r.weightKg, r.heightCm, r.prescribedOn, r.doctorName,
          r.doctorDetails, r.clinic, r.symptoms, r.diagnoses, r.treatment, JSON.stringify(r.vitals), r.otherNotes,
        ],
      );
      if (rowCount === 0) throw notFound();
      await this.saveMedicines(tx, id, r.medicines);
      await this.saveAppointments(tx, id, r.appointments);
    });
  }

  // Rows are updated in place where they still exist, so the history of taken doses survives an edit.
  private async saveMedicines(tx: Queryable, id: string, medicines: Review['medicines']): Promise<void> {
    const keep = medicines.flatMap((m) => m.id ?? []);
    await tx.query(`delete from medicines where prescription_id = $1 and not (id = any($2::uuid[]))`, [id, keep]);
    for (const [i, m] of medicines.entries()) {
      const values = [
        id, i, m.name, m.strength, m.form, m.dose, m.instructions, m.schedule, [...new Set(m.times)].sort(), m.everyNDays,
        m.weekdays, m.startDate, m.endDate, m.remindersOn,
      ];
      if (m.id) {
        const { rowCount } = await tx.query(
          `update medicines set position = $2, name = $3, strength = $4, form = $5, dose = $6, instructions = $7, schedule = $8,
             times = $9, every_n_days = $10, weekdays = $11, start_date = $12, end_date = $13, reminders_on = $14, check_note = ''
           where id = $15 and prescription_id = $1`,
          [...values, m.id],
        );
        if (rowCount === 0) throw notFound();
      } else {
        await tx.query(
          `insert into medicines (prescription_id, position, name, strength, form, dose, instructions, schedule, times,
             every_n_days, weekdays, start_date, end_date, reminders_on)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
          values,
        );
      }
    }
  }

  private async saveAppointments(tx: Queryable, id: string, appointments: Review['appointments']): Promise<void> {
    const keep = appointments.flatMap((a) => a.id ?? []);
    await tx.query(`delete from appointments where prescription_id = $1 and not (id = any($2::uuid[]))`, [id, keep]);
    for (const [i, a] of appointments.entries()) {
      const values = [id, i, a.kind, a.title, a.instructions, a.dueDate, a.dueTime, a.remindersOn];
      if (a.id) {
        const { rowCount } = await tx.query(
          `update appointments set position = $2, kind = $3, title = $4, instructions = $5, due_date = $6, due_time = $7,
             reminders_on = $8, check_note = '' where id = $9 and prescription_id = $1`,
          [...values, a.id],
        );
        if (rowCount === 0) throw notFound();
      } else {
        await tx.query(
          `insert into appointments (prescription_id, position, kind, title, instructions, due_date, due_time, reminders_on)
           values ($1, $2, $3, $4, $5, $6, $7, $8)`,
          values,
        );
      }
    }
  }

  async remove(userId: string, id: string): Promise<void> {
    const pages = await this.pages(userId, id);
    // Blobs go first: if that fails the record remains, and the user can delete again.
    await this.storage.remove(pages.map((p) => p.blob_name));
    const { rowCount } = await this.db.query(`delete from prescriptions where id = $1 and user_id = $2`, [id, userId]);
    if (rowCount === 0) throw notFound();
  }

  async removeUser(userId: string): Promise<void> {
    const { rows } = await this.db.query(
      `select g.blob_name from prescription_pages g join prescriptions p on p.id = g.prescription_id where p.user_id = $1`,
      [userId],
    );
    await this.storage.remove(rows.map((r) => r.blob_name));
    await this.db.query(`delete from users where id = $1`, [userId]);
  }

  async schedule(userId: string, from: string, days: number) {
    const mine = `join prescriptions p on p.id = prescription_id and p.user_id = $1 and p.status = 'confirmed'`;
    const [medicines, appointments, logs] = await Promise.all([
      this.db.query<MedicineRow>(`select ${MEDICINE_COLUMNS} from medicines m ${mine} where m.reminders_on`, [userId]),
      this.db.query<AppointmentRow>(`select ${APPOINTMENT_COLUMNS} from appointments a ${mine} where a.reminders_on`, [userId]),
      this.db.query(
        `select l.medicine_id, l.scheduled_for, l.status from dose_logs l join medicines m on m.id = l.medicine_id ${mine}
         where l.scheduled_for >= $2`,
        [userId, from],
      ),
    ]);
    const logged = new Map(logs.rows.map((l) => [`${l.medicine_id}@${l.scheduled_for}`, l.status]));
    return {
      items: buildSchedule(medicines.rows, appointments.rows, logged, from, days),
      continues: continuesAfter(medicines.rows, addDays(from, days - 1)),
    };
  }

  async logDose(userId: string, medicineId: string, at: string, status: 'taken' | 'skipped' | null): Promise<void> {
    const { rows } = await this.db.query(
      `select 1 from medicines m join prescriptions p on p.id = m.prescription_id where m.id = $1 and p.user_id = $2`,
      [medicineId, userId],
    );
    if (!rows[0]) throw new AppError(404, 'not_found', 'This medicine no longer exists.');
    if (status === null) {
      await this.db.query(`delete from dose_logs where medicine_id = $1 and scheduled_for = $2`, [medicineId, at]);
    } else {
      await this.db.query(
        `insert into dose_logs (medicine_id, scheduled_for, status) values ($1, $2, $3)
         on conflict (medicine_id, scheduled_for) do update set status = excluded.status, logged_at = now()`,
        [medicineId, at, status],
      );
    }
  }

  async setAppointmentDone(userId: string, id: string, done: boolean): Promise<void> {
    const { rowCount } = await this.db.query(
      `update appointments a set done = $3 from prescriptions p where a.id = $1 and p.id = a.prescription_id and p.user_id = $2`,
      [id, userId, done],
    );
    if (rowCount === 0) throw new AppError(404, 'not_found', 'This appointment no longer exists.');
  }
}
