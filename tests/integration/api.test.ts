import { describe, expect, it, vi } from 'vitest';
import { app } from '../../src/server/index.ts';
import type { Env } from '../../src/server/env.ts';
import { encryptSecret, decryptSecret } from '../../src/server/crypto.ts';
import { classifyWithWorkersAi, WORKERS_AI_MODEL, parseIntentJson, extractWorkersAiText } from '../../src/server/agent/ai-client.ts';

function createFakeD1(): D1Database {
  const rows = {
    tenants: new Map<string, Record<string, unknown>>(),
    ai_usage_logs: [] as Array<Record<string, unknown>>,
    conversations: new Map<string, Record<string, unknown>>(),
  };

  const makeStmt = (sql: string, binds: unknown[] = []) => ({
    bind: (...args: unknown[]) => makeStmt(sql, args),
    first: async <T,>() => {
      if (sql.includes('COUNT(*) AS cnt FROM ai_usage_logs')) {
        return { cnt: rows.ai_usage_logs.length } as unknown as T;
      }
      if (sql.includes('FROM conversations c') && binds[0]) {
        return (rows.conversations.get(String(binds[0])) ?? null) as unknown as T;
      }
      return null;
    },
    all: async () => ({ results: [] }),
    run: async () => {
      if (sql.includes('INSERT INTO ai_usage_logs')) {
        rows.ai_usage_logs.push({ id: binds[0], tenant: binds[1], status: binds[9] });
      }
      return { success: true };
    },
  });

  return {
    prepare: (sql: string) => makeStmt(sql),
  } as unknown as D1Database;
}

describe('API & security integration', () => {
  it('returns healthy status from /api/health', async () => {
    const env = { DB: createFakeD1(), TMS_MODE: 'mock', EVAL_ENDPOINTS_ENABLED: 'true' } as Env;
    const res = await app.request('/api/health', {}, env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string; eval_enabled: boolean };
    expect(body.status).toBe('ok');
    expect(body.eval_enabled).toBe(true);
  });

  it('disables mandatory evaluator endpoints when EVAL_ENDPOINTS_ENABLED=false', async () => {
    const env = { DB: createFakeD1(), EVAL_ENDPOINTS_ENABLED: 'false' } as Env;
    const res = await app.request(
      '/api/eval/conversations',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ awb: 'AWB1', tms_api_key: 'key123' }),
      },
      env
    );
    expect(res.status).toBe(404);
  });

  it('protects ops routes behind authentication', async () => {
    const env = { DB: createFakeD1() } as Env;
    const res = await app.request('/api/ops/dashboard', {}, env);
    expect(res.status).toBe(401);
  });

  it('encrypts and decrypts evaluator TMS keys with AES-GCM', async () => {
    const secret = 'test-secret-32-chars-minimum-key';
    const rawKey = 'tms_live_super_secret_abc123';
    const enc = await encryptSecret(rawKey, secret);
    expect(enc).not.toContain(rawKey);
    const dec = await decryptSecret(enc, secret);
    expect(dec).toBe(rawKey);
  });

  it('falls back deterministically when Workers AI fails or hits quota', async () => {
    const env = {
      DB: createFakeD1(),
      AI_ENABLED: 'true',
      AI_DAILY_REQUEST_LIMIT: '500',
      AI: {
        run: vi.fn(async () => {
          throw new Error('AI outage');
        }),
      },
    } as unknown as Env;

    const out = await classifyWithWorkersAi(env, 't1', 'c1', 'not sure what to do', 'en');
    expect(out.provider).toBe('deterministic_fallback');
    expect(out.usedAi).toBe(false);
    expect(out.status).toBe('error');
    expect(out.model).toBe(WORKERS_AI_MODEL);
    expect(out.intent).toBe('ambiguous');
  });

  it('uses @cf/google/gemma-4-26b-a4b-it and parses native & OpenAI-compatible/reasoning outputs', async () => {
    expect(WORKERS_AI_MODEL).toBe('@cf/google/gemma-4-26b-a4b-it');
    expect(parseIntentJson('<think>User wants online pay</think>\n```json\n{"intent":"prepaid"}\n```')).toBe('prepaid');
    expect(parseIntentJson('sorry I cannot decide')).toBeNull();
    expect(
      extractWorkersAiText({
        choices: [{ message: { content: '{"intent":"rto"}', reasoning_content: 'thinking...' } }],
      }).text
    ).toBe('{"intent":"rto"}');

    const runMock = vi.fn(async () => ({
      choices: [
        {
          finish_reason: 'stop',
          message: { content: '{"intent":"reattempt"}', reasoning_content: 'Customer wants later delivery' },
        },
      ],
      usage: { prompt_tokens: 42, completion_tokens: 8 },
    }));
    const env = {
      DB: createFakeD1(),
      AI_ENABLED: 'true',
      AI_DAILY_REQUEST_LIMIT: '500',
      AI: { run: runMock },
    } as unknown as Env;

    const okRes = await classifyWithWorkersAi(env, 't1', 'c2', 'can we shift this somehow?', 'en');
    expect(runMock).toHaveBeenCalledWith(
      WORKERS_AI_MODEL,
      expect.objectContaining({
        stream: false,
        max_completion_tokens: 256,
        chat_template_kwargs: { enable_thinking: false },
        response_format: { type: 'json_object' },
      })
    );
    expect(okRes.usedAi).toBe(true);
    expect(okRes.status).toBe('ok');
    expect(okRes.finishReason).toBe('stop');
    expect(okRes.intent).toBe('reattempt');

    // Reasoning-only truncated output MUST NOT be treated as executable intent
    const truncatedEnv = {
      DB: createFakeD1(),
      AI_ENABLED: 'true',
      AI_DAILY_REQUEST_LIMIT: '500',
      AI: {
        run: vi.fn(async () => ({
          choices: [
            {
              finish_reason: 'length',
              message: { content: '', reasoning_content: '{"intent":"rto"}' },
            },
          ],
          usage: { prompt_tokens: 122, completion_tokens: 256 },
        })),
      },
    } as unknown as Env;
    const truncRes = await classifyWithWorkersAi(truncatedEnv, 't1', 'c4', 'maybe later?', 'en');
    expect(truncRes.usedAi).toBe(false);
    expect(truncRes.status).toBe('fallback');
    expect(truncRes.finishReason).toBe('length');
    expect(truncRes.reason).toBe('truncated_empty_output');
    expect(truncRes.intent).toBe('ambiguous');

    const malformedEnv = {
      DB: createFakeD1(),
      AI_ENABLED: 'true',
      AI_DAILY_REQUEST_LIMIT: '500',
      AI: { run: vi.fn(async () => ({ response: 'not json at all' })) },
    } as unknown as Env;
    const badRes = await classifyWithWorkersAi(malformedEnv, 't1', 'c3', 'hmm maybe later', 'en');
    expect(badRes.usedAi).toBe(false);
    expect(badRes.status).toBe('fallback');
    expect(badRes.reason).toBe('malformed_model_output');
  });
});
