/**
 * Detects Cloudflare D1 free-tier daily row-read / row-write quota exhaustion errors.
 */
export function isD1QuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? `${err.name} ${err.message}` : String(err ?? '');
  return (
    /D1_ERROR.*exceeded.*daily row (?:read|write) limit/i.test(msg) ||
    /exceeded D1'?s free tier daily row (?:read|write) limit/i.test(msg) ||
    /daily row (?:read|write) limit/i.test(msg)
  );
}

export function buildQuotaExceededBody() {
  // Next UTC midnight is when Cloudflare D1 daily free-tier counters reset
  const now = new Date();
  const nextReset = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0);
  const retryAfterSeconds = Math.max(300, Math.ceil((nextReset - now.getTime()) / 1000));
  return {
    status: 503 as const,
    retryAfterSeconds,
    body: {
      error:
        'Database daily free-tier quota has been reached. Service will resume automatically after the daily UTC reset.',
      code: 'D1_QUOTA_EXCEEDED',
      retry_after_seconds: retryAfterSeconds,
      reset_at: new Date(nextReset).toISOString(),
    },
  };
}
