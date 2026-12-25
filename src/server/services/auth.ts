import { hmacSign, timingSafeEqual } from '../crypto.ts';
import type { Env } from '../env.ts';

export interface OpsSession {
  email: string;
  tenantId: string;
  role: 'ops_lead';
  exp: number;
}

const DEFAULT_SESSION_SECRET = 'dev-only-session-secret-change-me-32chars';

export function getSessionSecret(env: Env): string {
  return env.SESSION_SECRET || DEFAULT_SESSION_SECRET;
}

export async function createSessionToken(session: OpsSession, env: Env): Promise<string> {
  const payload = btoa(JSON.stringify(session))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  const sig = await hmacSign(payload, getSessionSecret(env));
  return `${payload}.${sig}`;
}

export async function verifySessionToken(token: string, env: Env): Promise<OpsSession | null> {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expected = await hmacSign(payload, getSessionSecret(env));
  if (!timingSafeEqual(sig, expected)) return null;

  try {
    const padded = payload.replace(/-/g, '+').replace(/_/g, '/');
    const decoded = JSON.parse(atob(padded)) as OpsSession;
    if (!decoded.exp || decoded.exp < Date.now()) return null;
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

export function validateDemoCredentials(email: string, password: string, env: Env): boolean {
  const expectedEmail = env.DEMO_OPS_EMAIL || 'ops@dellivery.local';
  const expectedPassword = env.DEMO_OPS_PASSWORD || 'dellivery-demo-2026';
  return timingSafeEqual(email.trim().toLowerCase(), expectedEmail.trim().toLowerCase()) &&
    timingSafeEqual(password, expectedPassword);
}
