import pg from 'pg';

// Keep DATE as "YYYY-MM-DD" text. The default turns it into a Date and shifts it by time zone.
pg.types.setTypeParser(pg.types.builtins.DATE, (v) => v);
pg.types.setTypeParser(pg.types.builtins.NUMERIC, (v) => Number(v));

export type Db = pg.Pool;
export type Queryable = Pick<pg.Pool, 'query'>;

export function createDb(url: string, ssl: boolean): Db {
  return new pg.Pool({ connectionString: url, ssl: ssl ? { rejectUnauthorized: true } : undefined });
}

const SCHEMA = `
create table if not exists users (
  id uuid primary key default gen_random_uuid(),
  phone text not null unique,
  created_at timestamptz not null default now()
);

create table if not exists refresh_tokens (
  token_hash text primary key,
  user_id uuid not null references users on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists refresh_tokens_user on refresh_tokens (user_id);

create table if not exists prescriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users on delete cascade,
  status text not null check (status in ('processing', 'needs_review', 'confirmed', 'failed')),
  error text,
  scanned_on date not null,
  processing_since timestamptz not null default now(),
  patient_name text not null default '',
  patient_age text not null default '',
  patient_sex text not null default '',
  weight_kg numeric,
  height_cm numeric,
  prescribed_on date,
  doctor_name text not null default '',
  doctor_details text not null default '',
  clinic text not null default '',
  symptoms text[] not null default '{}',
  diagnoses text[] not null default '{}',
  treatment text[] not null default '{}',
  vitals jsonb not null default '[]',
  other_notes text not null default '',
  warnings text[] not null default '{}',
  raw_extraction jsonb,
  created_at timestamptz not null default now(),
  confirmed_at timestamptz
);
create index if not exists prescriptions_user on prescriptions (user_id, created_at desc);

create table if not exists prescription_pages (
  prescription_id uuid not null references prescriptions on delete cascade,
  page_no int not null,
  blob_name text not null,
  content_type text not null,
  primary key (prescription_id, page_no)
);

create table if not exists medicines (
  id uuid primary key default gen_random_uuid(),
  prescription_id uuid not null references prescriptions on delete cascade,
  position int not null,
  name text not null,
  strength text not null default '',
  form text not null default '',
  dose text not null default '',
  written_as text not null default '',
  instructions text not null default '',
  schedule text not null check (schedule in ('daily', 'every_n_days', 'weekly', 'as_needed')),
  times text[] not null default '{}',
  every_n_days int not null default 1 check (every_n_days between 1 and 365),
  weekdays int[] not null default '{}',
  start_date date not null,
  end_date date,
  reminders_on boolean not null default true,
  check_note text not null default ''
);
create index if not exists medicines_prescription on medicines (prescription_id);

create table if not exists appointments (
  id uuid primary key default gen_random_uuid(),
  prescription_id uuid not null references prescriptions on delete cascade,
  position int not null,
  kind text not null check (kind in ('lab', 'doctor_visit')),
  title text not null,
  instructions text not null default '',
  due_date date,
  due_time text,
  reminders_on boolean not null default true,
  done boolean not null default false,
  check_note text not null default ''
);
create index if not exists appointments_prescription on appointments (prescription_id);

create table if not exists dose_logs (
  medicine_id uuid not null references medicines on delete cascade,
  scheduled_for text not null,
  status text not null check (status in ('taken', 'skipped')),
  logged_at timestamptz not null default now(),
  primary key (medicine_id, scheduled_for)
);
`;

export async function migrate(db: Db): Promise<void> {
  await db.query(SCHEMA);
}

export async function transaction<T>(db: Db, run: (tx: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    await client.query('begin');
    const result = await run(client);
    await client.query('commit');
    return result;
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
}
