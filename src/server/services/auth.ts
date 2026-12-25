import { hmacSign, timingSafeEqual } from '../crypto.ts';
import type { Env } from '../env.ts';

export interface OpsSession {
  email: string;
  tenantId: string;
  role: 'ops_lead';
  exp: number;
}

/**
 * Returns the configured HMAC signing secret. Fails closed (returns null)
 * when SESSION_SECRET is unset or too short (< 16 chars).
 */
export function getSessionSecret(env: Env): string | null {
  const secret = (env.SESSION_SECRET || '').trim();
  if (secret.length < 16) return null;
  return secret;
}

export async function createSessionToken(session: OpsSession, env: Env): Promise<string> {
  const secret = getSessionSecret(env);
  if (!secret) {
    throw new Error('Authentication misconfigured: SESSION_SECRET is required');
  }
  const payload = btoa(JSON.stringify(session))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  const sig = await hmacSign(payload, secret);
  return `${payload}.${sig}`;
}

export async function verifySessionToken(token: string, env: Env): Promise<OpsSession | null> {
  const secret = getSessionSecret(env);
  if (!secret) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expected = await hmacSign(payload, secret);
  if (!timingSafeEqual(sig, expected)) return null;

  try {
    const padded = payload.replace(/-/g, '+').replace(/_/g, '/');
    const decoded = JSON.parse(atob(padded)) as OpsSession;
    if (!decoded.exp || decoded.exp < Date.now()) return null;
    if (!decoded.email || !decoded.tenantId) return null;
    return decoded;
  } catch {
    return null;
  }
}

export async function getAuthenticatedSession(
  c: { env: Env; req: { header: (name: string) => string | undefined } }
): Promise<OpsSession | null> {
  const auth = c.req.header('Authorization');
  if (auth && auth.startsWith('Bearer ')) {
    const token = auth.slice(7).trim();
    return verifySessionToken(token, c.env);
  }
  const cookieHeader = c.req.header('Cookie') || '';
  const match = /(?:^|;\s*)dellivery_session=([^;]+)/.exec(cookieHeader);
  if (match) {
    return verifySessionToken(decodeURIComponent(match[1]), c.env);
  }
  return null;
}

export function isAuthConfigured(env: Env): boolean {
  return Boolean(
    getSessionSecret(env) &&
    (env.DEMO_OPS_EMAIL || '').trim().length > 0 &&
    (env.DEMO_OPS_PASSWORD || '').length > 0
  );
}

/**
 * Validates ops console credentials against explicitly configured secrets.
 * Fails closed when DEMO_OPS_EMAIL or DEMO_OPS_PASSWORD is missing.
 */
export function validateOpsCredentials(email: string, password: string, env: Env): boolean {
  const expectedEmail = (env.DEMO_OPS_EMAIL || '').trim().toLowerCase();
  const expectedPassword = env.DEMO_OPS_PASSWORD || '';
  if (!expectedEmail || !expectedPassword) return false;
  return (
    timingSafeEqual(email.trim().toLowerCase(), expectedEmail) &&
    timingSafeEqual(password, expectedPassword)
  );
}

export function isHttpsRequest(url: string, forwardedProto?: string): boolean {
  if (forwardedProto) {
    return forwardedProto.split(',')[0].trim().toLowerCase() === 'https';
  }
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

export function buildSessionCookieHeader(
  token: string,
  opts: { isSecure: boolean; maxAgeSeconds: number }
): string {
  const parts = [
    `dellivery_session=${encodeURIComponent(token)}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${opts.maxAgeSeconds}`,
  ];
  if (opts.isSecure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}
