export interface Env {
  DB: D1Database;
  AI?: {
    run: (model: string, input: Record<string, unknown>) => Promise<unknown>;
  };
  ASSETS?: Fetcher;
  TMS_MODE?: string;
  TMS_BASE_URL?: string;
  TMS_API_KEY?: string;
  EVAL_ENDPOINTS_ENABLED?: string;
  ENCRYPTION_SECRET?: string;
  SESSION_SECRET?: string;
  DEMO_OPS_EMAIL?: string;
  DEMO_OPS_PASSWORD?: string;
  AI_ENABLED?: string;
  AI_DAILY_REQUEST_LIMIT?: string;
  AI_ESTIMATED_COST_PER_1K_NEURONS_INR?: string;
}

export function getBoolEnv(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  return value.toLowerCase() === 'true' || value === '1';
}

export function getIntEnv(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.floor(n) : fallback;
}
