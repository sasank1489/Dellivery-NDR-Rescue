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

const DEFAULT_RTO_COST_INR = 175;

export async function computeDashboardMetrics(
  db: D1Database,
  tenantId: string
): Promise<DashboardMetrics> {
  const [
    shipmentsCount,
    convStats,
    reasons,
    languages,
    brands,
    aiStats,
    resolvedTimes,
  ] = await Promise.all([
    db
      .prepare(
        `SELECT
           COUNT(*) AS total,
           SUM(CASE WHEN confirmed_delivery = 1 THEN 1 ELSE 0 END) AS confirmed_deliveries
         FROM shipments WHERE tenant_id = ?1`
      )
      .bind(tenantId)
      .first<{ total: number; confirmed_deliveries: number | null }>(),
    db
      .prepare(
        `SELECT
           COUNT(*) AS contacted,
           SUM(CASE WHEN state IN ('resolved_rescued','resolved_rto','opted_out','closed_politely') THEN 1 ELSE 0 END) AS resolved,
           SUM(CASE WHEN state = 'resolved_rescued' THEN 1 ELSE 0 END) AS rescued,
           SUM(CASE WHEN state = 'resolved_rto' THEN 1 ELSE 0 END) AS rto_confirmed,
           SUM(CASE WHEN state IN ('opening_sent','awaiting_info','awaiting_confirmation') THEN 1 ELSE 0 END) AS pending,
           SUM(CASE WHEN state = 'escalated' THEN 1 ELSE 0 END) AS escalated,
           SUM(CASE WHEN opted_out = 1 OR state = 'opted_out' THEN 1 ELSE 0 END) AS opt_outs
         FROM conversations WHERE tenant_id = ?1 AND is_eval = 0`
      )
      .bind(tenantId)
      .first<{
        contacted: number;
        resolved: number | null;
        rescued: number | null;
        rto_confirmed: number | null;
        pending: number | null;
        escalated: number | null;
        opt_outs: number | null;
      }>(),
    db
      .prepare(
        `SELECT reason_code, COUNT(*) AS count FROM shipments
         WHERE tenant_id = ?1 GROUP BY reason_code ORDER BY count DESC`
      )
      .bind(tenantId)
      .all<{ reason_code: string; count: number }>(),
    db
      .prepare(
        `SELECT language, COUNT(*) AS count FROM conversations
         WHERE tenant_id = ?1 AND is_eval = 0 GROUP BY language ORDER BY count DESC`
      )
      .bind(tenantId)
      .all<{ language: string; count: number }>(),
    db
      .prepare(
        `SELECT s.brand, COUNT(*) AS count,
                SUM(CASE WHEN s.rescue_action IS NOT NULL AND s.rescue_action != 'rto' THEN 1 ELSE 0 END) AS rescued
         FROM shipments s WHERE s.tenant_id = ?1
         GROUP BY s.brand ORDER BY count DESC`
      )
      .bind(tenantId)
      .all<{ brand: string; count: number; rescued: number | null }>(),
    db
      .prepare(
        `SELECT
           SUM(CASE WHEN provider = 'workers_ai' THEN 1 ELSE 0 END) AS ai_calls,
           COALESCE(SUM(estimated_cost_inr), 0) AS total_cost
         FROM ai_usage_logs WHERE tenant_id = ?1`
      )
      .bind(tenantId)
      .first<{ ai_calls: number | null; total_cost: number | null }>(),
    db
      .prepare(
        `SELECT created_at, resolved_at FROM conversations
         WHERE tenant_id = ?1 AND is_eval = 0 AND resolved_at IS NOT NULL`
      )
      .bind(tenantId)
      .all<{ created_at: string; resolved_at: string }>(),
  ]);

  const totalNdrs = shipmentsCount?.total ?? 0;
  const confirmedDeliveries = shipmentsCount?.confirmed_deliveries ?? 0;
  const contactedCustomers = convStats?.contacted ?? 0;
  const resolvedConversations = convStats?.resolved ?? 0;
  const rescuedActions = convStats?.rescued ?? 0;
  const rtoConfirmed = convStats?.rto_confirmed ?? 0;
  const pendingCases = convStats?.pending ?? 0;
  const humanEscalations = convStats?.escalated ?? 0;
  const optOuts = convStats?.opt_outs ?? 0;

  const rescuedPercentage =
    contactedCustomers > 0
      ? Number(((rescuedActions / contactedCustomers) * 100).toFixed(1))
      : 0;

  // Compute real median time to resolve (in minutes)
  const durations = resolvedTimes.results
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

  const totalAiCostInr = Number((aiStats?.total_cost ?? 0).toFixed(4));
  const aiCallsCount = aiStats?.ai_calls ?? 0;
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
    // Estimate avoided RTO freight only from persisted rescue actions (clearly labeled as estimate)
    estimatedAvoidedRtoCostInr: rescuedActions * DEFAULT_RTO_COST_INR,
    totalAiCostInr,
    aiCallsCount,
    aiCostPerRescuedInr,
    reasonDistribution: reasons.results,
    languageDistribution: languages.results,
    brandDistribution: brands.results.map((b) => ({
      brand: b.brand,
      count: b.count,
      rescued: b.rescued ?? 0,
    })),
  };
}
