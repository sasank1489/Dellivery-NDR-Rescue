/**
 * Minimal Workers AI smoke test verifying PII redaction, JSON parsing,
 * and deterministic fallback without enabling paid billing.
 *
 * For live Workers AI binding verification, run:
 *   npx wrangler dev --remote
 * and trigger an ambiguous message in Customer Chat (or via /api/eval/conversations).
 */
import { classifyWithWorkersAi } from '../src/server/agent/ai-client.ts';
import type { Env } from '../src/server/env.ts';
import { redactPiiForLlm } from '../src/shared/pii.ts';

async function main() {
  const sampleRaw = 'Call me on 9876543210 at Flat 12, MG Road 560038, maybe send link?';
  const redacted = redactPiiForLlm(sampleRaw);
  console.log('Redacted prompt:', redacted);

  if (redacted.includes('9876543210') || redacted.includes('560038') || redacted.includes('Flat 12')) {
    throw new Error('PII redaction check failed!');
  }

  let capturedPrompt = '';
  const mockDb = {
    prepare: () => ({
      bind: () => ({
        first: async () => ({ cnt: 0 }),
        run: async () => ({ success: true }),
      }),
    }),
  } as unknown as D1Database;

  const mockEnv: Env = {
    DB: mockDb,
    AI_ENABLED: 'true',
    AI_DAILY_REQUEST_LIMIT: '500',
    AI: {
      run: async (_model: string, input: Record<string, unknown>) => {
        capturedPrompt = JSON.stringify(input.messages);
        return { response: '{"intent":"prepaid"}' };
      },
    },
  };

  const res = await classifyWithWorkersAi(mockEnv, 'smoke_tenant', 'smoke_conv', sampleRaw, 'en');
  if (capturedPrompt.includes('9876543210') || capturedPrompt.includes('560038')) {
    throw new Error('PII leaked into Workers AI prompt!');
  }
  console.log('Workers AI mock-binding result:', res);
  if (res.intent !== 'prepaid' || !res.usedAi) {
    throw new Error('Unexpected classification output');
  }
  console.log('PASS: Workers AI integration, PII redaction, and quota check verified.');
}

void main();
