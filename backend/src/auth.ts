import { createHash, randomBytes } from 'node:crypto';
import { jwtVerify, SignJWT } from 'jose';
import type { Queryable } from './db.js';
import { AppError } from './errors.js';

const ACCESS_TTL = '15m';
const REFRESH_DAYS = 90;

const hash = (token: string) => createHash('sha256').update(token).digest('hex');

export interface Session {
  accessToken: string;
  refreshToken: string;
}

export class Auth {
  private readonly key: Uint8Array;

  constructor(secret: string) {
    this.key = new TextEncoder().encode(secret);
  }

  async createSession(db: Queryable, userId: string): Promise<Session> {
    const refreshToken = randomBytes(32).toString('base64url');
    await db.query(
      `insert into refresh_tokens (token_hash, user_id, expires_at) values ($1, $2, now() + make_interval(days => $3))`,
      [hash(refreshToken), userId, REFRESH_DAYS],
    );
    const accessToken = await new SignJWT()
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(userId)
      .setIssuedAt()
      .setExpirationTime(ACCESS_TTL)
      .sign(this.key);
    return { accessToken, refreshToken };
  }

  /** Each refresh token works once and is replaced by a new one. */
  async refresh(db: Queryable, refreshToken: string): Promise<Session> {
    const { rows } = await db.query(
      `delete from refresh_tokens where token_hash = $1 returning user_id, expires_at > now() as valid`,
      [hash(refreshToken)],
    );
    if (!rows[0]?.valid) throw new AppError(401, 'signed_out', 'Please log in again.');
    return this.createSession(db, rows[0].user_id);
  }

  async revoke(db: Queryable, refreshToken: string): Promise<void> {
    await db.query(`delete from refresh_tokens where token_hash = $1`, [hash(refreshToken)]);
  }

  async verify(header: string | undefined): Promise<string> {
    const token = header?.startsWith('Bearer ') ? header.slice(7) : '';
    try {
      const { payload } = await jwtVerify(token, this.key, { algorithms: ['HS256'] });
      if (payload.sub) return payload.sub;
    } catch {
      // Falls through to the same answer for every kind of bad token.
    }
    throw new AppError(401, 'unauthorized', 'Please log in again.');
  }
}
