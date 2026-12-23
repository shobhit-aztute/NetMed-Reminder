import Anthropic from '@anthropic-ai/sdk';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { createDb, migrate } from './db.js';
import { createExtractor } from './extract.js';
import { createOtp } from './otp.js';
import { AzureStorage } from './storage.js';

const config = loadConfig();
const db = createDb(config.DATABASE_URL, config.DATABASE_SSL);
const storage = new AzureStorage(config);
await migrate(db);
await storage.init();

const claude = new Anthropic({ apiKey: config.ANTHROPIC_API_KEY, timeout: 150_000, maxRetries: 1 });
const { app, prescriptions } = await buildApp({
  db,
  storage,
  otp: createOtp(config),
  extract: createExtractor(claude, config.CLAUDE_MODEL),
  jwtSecret: config.JWT_SECRET,
  allowedDialCodes: config.ALLOWED_DIAL_CODES,
  trustProxy: config.TRUST_PROXY,
  logger: true,
});

await app.listen({ port: config.PORT, host: '0.0.0.0' });

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, async () => {
    await app.close();
    await Promise.allSettled(prescriptions.running);
    await db.end();
    process.exit(0);
  });
}
