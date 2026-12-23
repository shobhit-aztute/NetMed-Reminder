import { fetch } from 'expo/fetch';
import * as SecureStore from 'expo-secure-store';

export const API_URL = (process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:3000').replace(/\/$/, '');

interface Session {
  accessToken: string;
  refreshToken: string;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const KEY = 'session';
let session: Session | null = null;
let refreshing: Promise<Session> | null = null;
let onSignedOut = () => {};

/** The app calls this once to learn when the server has ended the session. */
export const setSignedOutHandler = (handler: () => void) => {
  onSignedOut = handler;
};

export async function loadSession(): Promise<boolean> {
  const saved = await SecureStore.getItemAsync(KEY);
  session = saved ? (JSON.parse(saved) as Session) : null;
  return session !== null;
}

async function saveSession(next: Session | null): Promise<void> {
  session = next;
  if (next) await SecureStore.setItemAsync(KEY, JSON.stringify(next));
  else await SecureStore.deleteItemAsync(KEY);
}

async function send(path: string, init: { method: string; headers?: Record<string, string>; body?: string | FormData }) {
  try {
    return await fetch(`${API_URL}${path}`, init);
  } catch {
    throw new ApiError(0, 'offline', 'Could not reach the server. Check your internet connection and try again.');
  }
}

async function read<T>(response: Awaited<ReturnType<typeof send>>): Promise<T> {
  const text = await response.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    // A proxy can answer with an HTML error page.
  }
  if (response.ok) return body as T;
  const error = body as { code?: string; message?: string } | null;
  throw new ApiError(response.status, error?.code ?? 'error', error?.message ?? 'Something went wrong. Try again.');
}

const postJson = (body: unknown) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

/** Each refresh token works once, so requests that expire together share one refresh. */
function refresh(): Promise<Session> {
  refreshing ??= (async () => {
    try {
      const next = await read<Session>(await send('/auth/refresh', postJson({ refreshToken: session?.refreshToken ?? '' })));
      await saveSession(next);
      return next;
    } catch (error) {
      if (error instanceof ApiError && (error.status === 401 || error.status === 400)) {
        await saveSession(null);
        onSignedOut();
      }
      throw error;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

export async function api<T = void>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: object): Promise<T> {
  const attempt = (token: string) => {
    const headers: Record<string, string> = { authorization: `Bearer ${token}` };
    if (body instanceof FormData) return send(path, { method, headers, body });
    if (body) headers['content-type'] = 'application/json';
    return send(path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  };
  const token = session?.accessToken ?? '';
  let response = await attempt(token);
  if (response.status === 401) {
    // Another request may have refreshed the session while this one was on its way.
    const current = session && session.accessToken !== token ? session : await refresh();
    response = await attempt(current.accessToken);
  }
  return read<T>(response);
}

/** For images and files that the phone downloads by itself. */
export async function authHeaders(): Promise<Record<string, string>> {
  await api('GET', '/me');
  return { authorization: `Bearer ${session?.accessToken ?? ''}` };
}

export const requestCode = async (phone: string) => read<void>(await send('/auth/otp/request', postJson({ phone })));

export async function verifyCode(phone: string, code: string): Promise<void> {
  await saveSession(await read<Session>(await send('/auth/otp/verify', postJson({ phone, code }))));
}

export async function endSession(): Promise<void> {
  const refreshToken = session?.refreshToken;
  await saveSession(null);
  // Logging out works offline too. The token then expires on its own.
  if (refreshToken) await send('/auth/logout', postJson({ refreshToken })).catch(() => {});
}
