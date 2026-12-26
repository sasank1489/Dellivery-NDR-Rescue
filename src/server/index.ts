import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { buildQuotaExceededBody, isD1QuotaError } from './db-errors.ts';
import type { Env } from './env.ts';
import { authRoutes } from './routes/auth.ts';
import { evalRoutes } from './routes/eval.ts';
import { opsRoutes } from './routes/ops.ts';
import {
  DEFAULT_TENANT_ID,
  pollNdrBatch,
  reconcileUncertainWrites,
  runReminderAndEscalationSweep,
} from './services/poller.ts';

const app = new Hono<{ Bindings: Env }>();

app.onError((err, c) => {
  if (isD1QuotaError(err)) {
    const q = buildQuotaExceededBody();
    c.header('Retry-After', String(q.retryAfterSeconds));
    return c.json(q.body, q.status);
  }
  console.error('Unhandled API error:', err instanceof Error ? err.message : err);
  return c.json({ error: 'Internal server error' }, 500);
});

app.use('/api/*', cors());

app.get('/api/health', (c) =>
  c.json({
    status: 'ok',
    service: 'dellivery-ndr-rescue',
    tms_mode: c.env.TMS_MODE || 'mock',
    eval_enabled: c.env.EVAL_ENDPOINTS_ENABLED === 'true',
    timestamp: new Date().toISOString(),
  })
);

// Demo ops authentication
app.route('/api/auth', authRoutes);

// Mandatory unauthenticated evaluator endpoints (flag-gated)
app.route('/api/eval', evalRoutes);

// Protected ops console endpoints
app.route('/api/ops', opsRoutes);

// Serve SPA static assets for non-API routes when running on Cloudflare Workers
app.get('*', async (c) => {
  if (c.env.ASSETS) {
    return c.env.ASSETS.fetch(c.req.raw);
  }
  return c.text('Dellivery NDR Rescue API is running. Build frontend assets to view UI.', 200);
});

export { app };

export default {
  fetch: app.fetch,
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(
      (async () => {
        try {
          await pollNdrBatch(env, DEFAULT_TENANT_ID);
          await runReminderAndEscalationSweep(env, DEFAULT_TENANT_ID);
          await reconcileUncertainWrites(env, DEFAULT_TENANT_ID);
        } catch (err) {
          if (isD1QuotaError(err)) {
            console.warn('Scheduled job skipped gracefully: D1 daily quota exceeded.');
            return;
          }
          console.error('Scheduled job error:', err instanceof Error ? err.message : err);
        }
      })()
    );
  },
};
