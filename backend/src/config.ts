import { z } from 'zod';

const flag = z.enum(['true', 'false']).default('false').transform((v) => v === 'true');

const Env = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(3000),
  DATABASE_URL: z.string().min(1),
  /** Set to true on Azure Postgres and other servers that need TLS. */
  DATABASE_SSL: flag,
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  /** Set to true when a proxy such as Azure App Service sits in front of the API. */
  TRUST_PROXY: flag,

  OTP_PROVIDER: z.enum(['twilio', 'dev']).default('twilio'),
  /** The code that always works when OTP_PROVIDER=dev. */
  DEV_OTP_CODE: z.string().regex(/^\d{6}$/).default('123456'),
  TWILIO_ACCOUNT_SID: z.string().optional(),
  TWILIO_AUTH_TOKEN: z.string().optional(),
  TWILIO_VERIFY_SERVICE_SID: z.string().optional(),
  /** Comma-separated dialling codes that may receive an OTP, such as "+91,+1". Empty allows all. */
  ALLOWED_DIAL_CODES: z
    .string()
    .default('')
    .transform((v) => v.split(',').map((s) => s.trim()).filter(Boolean)),

  /** Use either a connection string, or an account URL with a managed identity. */
  AZURE_STORAGE_CONNECTION_STRING: z.string().optional(),
  AZURE_STORAGE_ACCOUNT_URL: z.string().optional(),
  AZURE_STORAGE_CONTAINER: z.string().default('prescriptions'),

  ANTHROPIC_API_KEY: z.string().min(1),
  CLAUDE_MODEL: z.string().default('claude-opus-5-6'),
});

export type Config = z.infer<typeof Env>;

export function loadConfig(source: NodeJS.ProcessEnv = process.env): Config {
  // An empty line such as "TWILIO_AUTH_TOKEN=" in .env counts as not set.
  const present = Object.fromEntries(Object.entries(source).filter(([, v]) => v !== ''));
  const parsed = Env.safeParse(present);
  if (!parsed.success) {
    throw new Error(`Invalid configuration:\n${z.prettifyError(parsed.error)}`);
  }
  const c = parsed.data;
  if (c.NODE_ENV === 'production' && c.OTP_PROVIDER === 'dev') {
    throw new Error('OTP_PROVIDER=dev accepts a fixed code, so it cannot be used in production.');
  }
  if (c.OTP_PROVIDER === 'twilio' && !(c.TWILIO_ACCOUNT_SID && c.TWILIO_AUTH_TOKEN && c.TWILIO_VERIFY_SERVICE_SID)) {
    throw new Error('OTP_PROVIDER=twilio needs the three TWILIO_ settings. Use OTP_PROVIDER=dev to work without SMS.');
  }
  if (!c.AZURE_STORAGE_CONNECTION_STRING && !c.AZURE_STORAGE_ACCOUNT_URL) {
    throw new Error('Set AZURE_STORAGE_CONNECTION_STRING or AZURE_STORAGE_ACCOUNT_URL.');
  }
  return c;
}
