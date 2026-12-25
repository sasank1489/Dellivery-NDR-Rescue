import { Hono } from 'hono';
import { z } from 'zod';
import type { Env } from '../env.ts';
import {
  createSessionToken,
  getAuthenticatedSession,
  validateDemoCredentials,
} from '../services/auth.ts';
import { DEFAULT_TENANT_ID, ensureDefaultTenant } from '../services/poller.ts';

const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export const authRoutes = new Hono<{ Bindings: Env }>();

authRoutes.post('/login', async (c) => {
  await ensureDefaultTenant(c.env.DB);
  const body = await c.req.json().catch(() => null);
  const parsed = LoginSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Valid email and password are required' }, 400);
  }

  if (!validateDemoCredentials(parsed.data.email, parsed.data.password, c.env)) {
    return c.json({ error: 'Invalid credentials' }, 401);
  }

  const session = {
    email: parsed.data.email.trim().toLowerCase(),
    tenantId: DEFAULT_TENANT_ID,
    role: 'ops_lead' as const,
    exp: Date.now() + 24 * 60 * 60 * 1000,
  };
  const token = await createSessionToken(session, c.env);

  c.header(
    'Set-Cookie',
    `dellivery_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=86400`
  );

  return c.json({
    token,
    user: { email: session.email, role: session.role, tenantId: session.tenantId },
  });
});

authRoutes.post('/logout', (c) => {
  c.header('Set-Cookie', 'dellivery_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
  return c.json({ ok: true });
});

authRoutes.get('/me', async (c) => {
  const session = await getAuthenticatedSession(c);
  if (!session) {
    return c.json({ authenticated: false }, 401);
  }
  return c.json({
    authenticated: true,
    user: { email: session.email, role: session.role, tenantId: session.tenantId },
  });
});
