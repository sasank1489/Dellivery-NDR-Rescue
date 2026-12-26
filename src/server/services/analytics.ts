import { isD1QuotaError } from '../db-errors.ts';

export interface DashboardMetrics {
  totalNdrs: number;
  contactedCustomers: number;
  resolvedConversations: number;
  rescuedActions: number;
  confirmedDeliveries: number;
  rescuedPercentage: number;
  medianTimeToResolveMinutes: number | null;
  pendingCases: number;
  humanEscalations: number;
  optOuts: number;
  rtoConfirmed: number;
  estimatedAvoidedRtoCostInr: number;
  totalAiCostInr: number;
  aiCallsCount: number;
  aiCostPerRescuedInr: number;
  reasonDistribution: Array<{ reason_code: string; count: number }>;
  languageDistribution: Array<{ language: string; count: number }>;
  brandDistribution: Array<{ brand: string; count: number; rescued: number }>;
}

export interface CachedDashboardResult {
  metrics: DashboardMetrics;
  updatedAt: string;
  cached: boolean;
  stale: boolean;
}

const DEFAULT_RTO_COST_INR = 175;
// 5-minute server-side freshness window keeps free-tier D1 reads well under 5M/day
export const METRICS_CACHE_TTL_MS = 5 * 60_000;

interface CacheEntry {
  metrics: DashboardMetrics;
  updatedAt: string;
  expiresAt: number;
}

const memoryCache = new Map<string, CacheEntry>();
const inflightByTenant = new Map<string, Promise<CachedDashboardResult>>();

export function invalidateMetricsCache(tenantId?: string): void {
  if (!tenantId) {
    memoryCache.clear();
    return;
  }
  const existing = memoryCache.get(tenantId);
  if (existing) {
    // Keep metrics for stale fallback on quota errors, but force recompute on next request
    existing.expiresAt = 0;
  }
}

export function clearMetricsCacheForTests(): void {
  memoryCache.clear();
  inflightByTenant.clear();
}

function toNum(val: unknown): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Returns tenant-scoped dashboard metrics with:
 * - Per-isolate TTL caching (default 5 min)
 * - Single-flight deduplication so concurrent requests share 1 D1 batch()
 * - Stale-cache fallback if D1 daily quota is exhausted (never fabricates metrics)
 * - Persistent metrics_snapshots write-through (best-effort, non-fatal)
 */
export async function getCachedDashboardMetrics(
  db: D1Database,
  tenantId: string,
  opts: { ttlMs?: number; forceRefresh?: boolean } = {}
): Promise<CachedDashboardResult> {
  const ttlMs = opts.ttlMs ?? METRICS_CACHE_TTL_MS;
  const nowMs = Date.now();
  const cached = memoryCache.get(tenantId);

  if (!opts.forceRefresh && cached && cached.expiresAt > nowMs) {
    return {
      metrics: cached.metrics,
      updatedAt: cached.updatedAt,
      cached: true,
      stale: false,
    };
  }

  // Single-flight deduplication for concurrent dashboard loads
  const existingFlight = inflightByTenant.get(tenantId);
  if (existingFlight) {
    return existingFlight;
  }

  const flight = (async (): Promise<CachedDashboardResult> => {
    try {
      const metrics = await computeDashboardMetrics(db, tenantId);
      const updatedAt = new Date().toISOString();
      memoryCache.set(tenantId, {
        metrics,
        updatedAt,
        expiresAt: Date.now() + ttlMs,
      });

      // Best-effort snapshot persistence for cold-start recovery (ignore quota/missing-table errors)
      try {
        await db
          .prepare(
            `INSERT INTO metrics_snapshots (tenant_id, metrics_json, computed_at)
             VALUES (?1, ?2, ?3)
             ON CONFLICT(tenant_id) DO UPDATE SET
               metrics_json = excluded.metrics_json,
               computed_at = excluded.computed_at`
          )
          .bind(tenantId, JSON.stringify(metrics), updatedAt)
          .run();
      } catch {
        // Non-fatal: snapshot table may not yet exist before migration 0002 is applied
      }

      return { metrics, updatedAt, cached: false, stale: false };
    } catch (err) {
      // On D1 quota exhaustion, serve last known real snapshot honestly marked stale
      if (isD1QuotaError(err) && cached) {
        return {
          metrics: cached.metrics,
          updatedAt: cached.updatedAt,
          cached: true,
          stale: true,
        };
      }
      throw err;
    } finally {
      inflightByTenant.delete(tenantId);
    }
  })();

  inflightByTenant.set(tenantId, flight);
  return flight;
}

export async function computeDashboardMetrics(
  db: D1Database,
  tenantId: string
): Promise<DashboardMetrics> {
  const stmts = [
    db
      .prepare(
        `SELECT
           COUNT(*) AS total,
           COALESCE(SUM(CASE WHEN confirmed_delivery = 1 THEN 1 ELSE 0 END), 0) AS confirmed_deliveries
         FROM shipments WHERE tenant_id = ?1`
      )
      .bind(tenantId),
    db
      .prepare(
        `SELECT
           COUNT(*) AS contacted,
           COALESCE(SUM(CASE WHEN state IN ('resolved_rescued','resolved_rto','opted_out','closed_politely') THEN 1 ELSE 0 END), 0) AS resolved,
           COALESCE(SUM(CASE WHEN state = 'resolved_rescued' THEN 1 ELSE 0 END), 0) AS rescued,
           COALESCE(SUM(CASE WHEN state = 'resolved_rto' THEN 1 ELSE 0 END), 0) AS rto_confirmed,
           COALESCE(SUM(CASE WHEN state IN ('opening_sent','awaiting_info','awaiting_confirmation') THEN 1 ELSE 0 END), 0) AS pending,
           COALESCE(SUM(CASE WHEN state = 'escalated' THEN 1 ELSE 0 END), 0) AS escalated,
           COALESCE(SUM(CASE WHEN opted_out = 1 OR state = 'opted_out' THEN 1 ELSE 0 END), 0) AS opt_outs
         FROM conversations WHERE tenant_id = ?1 AND is_eval = 0`
      )
      .bind(tenantId),
    db
      .prepare(
        `SELECT reason_code, COUNT(*) AS count FROM shipments
         WHERE tenant_id = ?1 GROUP BY reason_code ORDER BY count DESC`
      )
      .bind(tenantId),
    db
      .prepare(
        `SELECT language, COUNT(*) AS count FROM conversations
         WHERE tenant_id = ?1 AND is_eval = 0 GROUP BY language ORDER BY count DESC`
      )
      .bind(tenantId),
    db
      .prepare(
        `SELECT s.brand, COUNT(*) AS count,
                COALESCE(SUM(CASE WHEN s.rescue_action IS NOT NULL AND s.rescue_action != 'rto' THEN 1 ELSE 0 END), 0) AS rescued
         FROM shipments s WHERE s.tenant_id = ?1
         GROUP BY s.brand ORDER BY count DESC`
      )
      .bind(tenantId),
    db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN provider = 'workers_ai' THEN 1 ELSE 0 END), 0) AS ai_calls,
           COALESCE(SUM(estimated_cost_inr), 0) AS total_cost
         FROM ai_usage_logs WHERE tenant_id = ?1`
      )
      .bind(tenantId),
    db
      .prepare(
        `SELECT created_at, resolved_at FROM conversations
         WHERE tenant_id = ?1 AND is_eval = 0 AND resolved_at IS NOT NULL`
      )
      .bind(tenantId),
  ];

  // Single D1 batch() round-trip avoids the Free Tier 6-simultaneous-subrequest limit.
  let batchResults: Array<{ results?: unknown[] }>;
  if (typeof db.batch === 'function') {
    batchResults = (await db.batch(stmts)) as Array<{ results?: unknown[] }>;
  } else {
    batchResults = [];
    for (const stmt of stmts) {
      batchResults.push((await stmt.all()) as { results?: unknown[] });
    }
  }

  const shipmentsCount = (batchResults[0]?.results?.[0] ?? {}) as Record<string, unknown>;
  const convStats = (batchResults[1]?.results?.[0] ?? {}) as Record<string, unknown>;
  const reasons = (batchResults[2]?.results ?? []) as Array<{ reason_code: string; count: number }>;
  const languages = (batchResults[3]?.results ?? []) as Array<{ language: string; count: number }>;
  const brands = (batchResults[4]?.results ?? []) as Array<{ brand: string; count: number; rescued: number | null }>;
  const aiStats = (batchResults[5]?.results?.[0] ?? {}) as Record<string, unknown>;
  const resolvedTimes = (batchResults[6]?.results ?? []) as Array<{ created_at: string; resolved_at: string }>;

  const totalNdrs = toNum(shipmentsCount.total);
  const confirmedDeliveries = toNum(shipmentsCount.confirmed_deliveries);
  const contactedCustomers = toNum(convStats.contacted);
  const resolvedConversations = toNum(convStats.resolved);
  const rescuedActions = toNum(convStats.rescued);
  const rtoConfirmed = toNum(convStats.rto_confirmed);
  const pendingCases = toNum(convStats.pending);
  const humanEscalations = toNum(convStats.escalated);
  const optOuts = toNum(convStats.opt_outs);

  const rescuedPercentage =
    contactedCustomers > 0
      ? Number(((rescuedActions / contactedCustomers) * 100).toFixed(1))
      : 0;

  const durations = resolvedTimes
    .map((r) => (Date.parse(r.resolved_at) - Date.parse(r.created_at)) / 60_000)
    .filter((d) => Number.isFinite(d) && d >= 0)
    .sort((a, b) => a - b);

  let medianTimeToResolveMinutes: number | null = null;
  if (durations.length > 0) {
    const mid = Math.floor(durations.length / 2);
    medianTimeToResolveMinutes = Number(
      (durations.length % 2 === 0
        ? (durations[mid - 1] + durations[mid]) / 2
        : durations[mid]
      ).toFixed(1)
    );
  }

  const totalAiCostInr = Number(toNum(aiStats.total_cost).toFixed(4));
  const aiCallsCount = toNum(aiStats.ai_calls);
  const aiCostPerRescuedInr =
    rescuedActions > 0 ? Number((totalAiCostInr / rescuedActions).toFixed(4)) : 0;

  return {
    totalNdrs,
    contactedCustomers,
    resolvedConversations,
    rescuedActions,
    confirmedDeliveries,
    rescuedPercentage,
    medianTimeToResolveMinutes,
    pendingCases,
    humanEscalations,
    optOuts,
    rtoConfirmed,
    estimatedAvoidedRtoCostInr: rescuedActions * DEFAULT_RTO_COST_INR,
    totalAiCostInr,
    aiCallsCount,
    aiCostPerRescuedInr,
    reasonDistribution: reasons.map((r) => ({
      reason_code: String(r.reason_code ?? 'UNKNOWN'),
      count: toNum(r.count),
    })),
    languageDistribution: languages.map((l) => ({
      language: String(l.language ?? 'en'),
      count: toNum(l.count),
    })),
    brandDistribution: brands.map((b) => ({
      brand: String(b.brand ?? 'Unknown'),
      count: toNum(b.count),
      rescued: toNum(b.rescued),
    })),
  };
}
