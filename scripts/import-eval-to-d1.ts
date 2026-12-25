/**
 * Idempotent, schema-validated importer for sanitized `eval-report.json` summaries
 * into the existing D1 `eval_runs` table.
 *
 * Defaults to LOCAL D1 (`--local`). Remote import requires explicit `--remote` flag
 * and owner authorization. Never imports raw pilot datasets or customer PII.
 *
 * Usage:
 *   npm run eval:import:local
 *   npx tsx scripts/import-eval-to-d1.ts --tenant tenant_default --remote
 */
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { z } from 'zod';

const require = createRequire(import.meta.url);

function resolveWranglerCli(): string {
  try {
    return require.resolve('wrangler/bin/wrangler.js');
  } catch {
    const localBin = path.resolve('node_modules/wrangler/bin/wrangler.js');
    if (fs.existsSync(localBin)) return localBin;
    throw new Error('Could not resolve wrangler/bin/wrangler.js. Run "npm install" first.');
  }
}

const BucketSchema = z.object({
  total: z.number().int().min(0),
  passed: z.number().int().min(0),
  accuracy: z.number().min(0).max(1),
});

const EvalReportSchema = z.object({
  totalCases: z.number().int().min(1),
  passedCases: z.number().int().min(0),
  failedCases: z.number().int().min(0),
  accuracy: z.number().min(0).max(1),
  byLanguage: z.record(z.string(), BucketSchema),
  byReason: z.record(z.string(), BucketSchema),
  failureCategories: z.record(z.string(), z.number().int().min(0)).default({}),
  fieldCorrectness: z.object({
    structuredReattemptRate: z.number().min(0).max(1),
    pincodeRejectionRate: z.number().min(0).max(1),
  }),
  aiUsage: z.object({
    calls: z.number().int().min(0),
    provider: z.string().min(1),
    estimatedCostInr: z.number().min(0),
    note: z.string().optional(),
  }),
  executedAt: z.string().min(1),
});

function sqlQuote(val: string): string {
  return `'${val.replace(/'/g, "''")}'`;
}

function main() {
  const args = process.argv.slice(2);
  const isRemote = args.includes('--remote');
  const tenantIdx = args.indexOf('--tenant');
  const tenantId = tenantIdx >= 0 && args[tenantIdx + 1] ? args[tenantIdx + 1] : 'tenant_default';
  const fileIdx = args.indexOf('--file');
  const reportPath =
    fileIdx >= 0 && args[fileIdx + 1] ? path.resolve(args[fileIdx + 1]) : path.resolve('eval-report.json');

  if (!fs.existsSync(reportPath)) {
    throw new Error(`Report not found at ${reportPath}. Run "npm run eval" first.`);
  }

  const raw = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
  const parsed = EvalReportSchema.parse(raw);

  // Strip any sample failure strings / potential PII — persist aggregate metrics only
  const sanitized = {
    totalCases: parsed.totalCases,
    passedCases: parsed.passedCases,
    failedCases: parsed.failedCases,
    accuracy: parsed.accuracy,
    evaluationMode: 'simulated_deterministic',
    byLanguage: parsed.byLanguage,
    byReason: parsed.byReason,
    failureCategories: parsed.failureCategories,
    fieldCorrectness: parsed.fieldCorrectness,
    aiUsage: parsed.aiUsage,
    executedAt: parsed.executedAt,
  };

  const reportJson = JSON.stringify(sanitized);
  const digest = crypto
    .createHash('sha256')
    .update(`${tenantId}:${sanitized.executedAt}:${sanitized.totalCases}:${sanitized.passedCases}`)
    .digest('hex')
    .slice(0, 16);
  const runId = `eval_${digest}`;

  const sql =
    `INSERT OR IGNORE INTO eval_runs (id, tenant_id, total_cases, passed_cases, accuracy, report_json, created_at) ` +
    `VALUES (${sqlQuote(runId)}, ${sqlQuote(tenantId)}, ${sanitized.totalCases}, ${sanitized.passedCases}, ${sanitized.accuracy}, ${sqlQuote(reportJson)}, ${sqlQuote(sanitized.executedAt)});`;

  const modeFlag = isRemote ? '--remote' : '--local';
  const wranglerCli = resolveWranglerCli();
  console.log(`Importing sanitized eval run ${runId} for tenant ${tenantId} into D1 (${modeFlag})...`);

  execFileSync(
    process.execPath,
    [wranglerCli, 'd1', 'execute', 'dellivery-ndr-rescue', modeFlag, '--command', sql],
    { stdio: 'inherit' }
  );

  console.log(`Done: idempotent eval run ${runId} processed (${modeFlag}).`);
}

main();
