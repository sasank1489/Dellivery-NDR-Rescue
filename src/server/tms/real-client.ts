import type {
  IdempotencyStore,
  RateLimiter,
  TmsAddressInput,
  TmsClient,
  TmsNdrPage,
  TmsPincodeResult,
  TmsReattemptInput,
  TmsShipment,
  TmsWriteResult,
} from './types.ts';
import { TmsHttpError, TmsRateLimitError } from './types.ts';

export interface RealTmsClientOptions {
  baseUrl: string;
  apiKey: string;
  keyFingerprint: string;
  tenantId: string;
  rateLimiter?: RateLimiter;
  idempotencyStore?: IdempotencyStore;
  fetchImpl?: typeof fetch;
  maxRetries?: number;
  baseDelayMs?: number;
  timeoutMs?: number;
  limitPerMinute?: number;
  sleepImpl?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

const defaultFetch: typeof fetch = (input, init) => globalThis.fetch(input, init);

function computeBackoffMs(attempt: number, baseDelayMs: number): number {
  const exp = Math.min(baseDelayMs * Math.pow(2, attempt), 8000);
  const jitter = Math.random() * 0.35 * exp;
  return Math.round(exp + jitter);
}

/**
 * In-memory fallback rate limiter (used in unit tests or when D1 limiter is not attached).
 */
export class InMemoryRateLimiter implements RateLimiter {
  private windows = new Map<string, number>();

  async acquire(keyFingerprint: string, limitPerMinute: number): Promise<void> {
    const windowStart = Math.floor(Date.now() / 60_000) * 60_000;
    const mapKey = `${keyFingerprint}:${windowStart}`;
    const current = this.windows.get(mapKey) ?? 0;
    if (current >= limitPerMinute) {
      const waitMs = Math.max(500, windowStart + 60_000 - Date.now());
      throw new TmsRateLimitError(
        `TMS rate limit reached (${limitPerMinute}/min). Retry in ${Math.ceil(waitMs / 1000)}s.`,
        waitMs
      );
    }
    this.windows.set(mapKey, current + 1);
  }
}

/**
 * Persistent D1-backed rate limiter ensuring <= 30 req/min per TMS API key across isolates.
 */
export class D1RateLimiter implements RateLimiter {
  constructor(private db: D1Database) {}

  async acquire(keyFingerprint: string, limitPerMinute: number): Promise<void> {
    const windowStart = Math.floor(Date.now() / 60_000) * 60_000;
    await this.db
      .prepare(
        `INSERT INTO rate_limit_windows (key_fingerprint, window_start, count)
         VALUES (?1, ?2, 1)
         ON CONFLICT(key_fingerprint, window_start)
         DO UPDATE SET count = count + 1`
      )
      .bind(keyFingerprint, windowStart)
      .run();

    const row = await this.db
      .prepare(
        `SELECT count FROM rate_limit_windows WHERE key_fingerprint = ?1 AND window_start = ?2`
      )
      .bind(keyFingerprint, windowStart)
      .first<{ count: number }>();

    const count = row?.count ?? 0;
    if (count > limitPerMinute) {
      const waitMs = Math.max(500, windowStart + 60_000 - Date.now());
      throw new TmsRateLimitError(
        `TMS rate limit reached (${limitPerMinute}/min). Retry in ${Math.ceil(waitMs / 1000)}s.`,
        waitMs
      );
    }
  }
}

export class RealTmsClient implements TmsClient {
  readonly mode = 'real' as const;
  readonly keyFingerprint: string;

  private baseUrl: string;
  private apiKey: string;
  private tenantId: string;
  private rateLimiter: RateLimiter;
  private idempotencyStore?: IdempotencyStore;
  private fetchImpl: typeof fetch;
  private maxRetries: number;
  private baseDelayMs: number;
  private timeoutMs: number;
  private limitPerMinute: number;
  private sleepImpl: (ms: number) => Promise<void>;

  constructor(opts: RealTmsClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.apiKey = opts.apiKey;
    this.keyFingerprint = opts.keyFingerprint;
    this.tenantId = opts.tenantId;
    this.rateLimiter = opts.rateLimiter ?? new InMemoryRateLimiter();
    this.idempotencyStore = opts.idempotencyStore;
    this.fetchImpl = opts.fetchImpl ?? defaultFetch;
    this.maxRetries = opts.maxRetries ?? 3;
    this.baseDelayMs = opts.baseDelayMs ?? 300;
    this.timeoutMs = opts.timeoutMs ?? 8000;
    this.limitPerMinute = opts.limitPerMinute ?? 30;
    this.sleepImpl = opts.sleepImpl ?? defaultSleep;
  }

  private async request(
    path: string,
    init: RequestInit = {},
    opts: { isWrite?: boolean; idempotencyKey?: string } = {}
  ): Promise<Response> {
    const url = `${this.baseUrl}${path}`;
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${this.apiKey}`);
    headers.set('Accept', 'application/json');
    if (init.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    if (opts.idempotencyKey) {
      headers.set('Idempotency-Key', opts.idempotencyKey);
    }

    let lastError: unknown;
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      await this.rateLimiter.acquire(this.keyFingerprint, this.limitPerMinute);

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);

      try {
        const fetchFn = this.fetchImpl;
        const sleepFn = this.sleepImpl;
        const res = await fetchFn(url, {
          ...init,
          headers,
          signal: controller.signal,
        });
        clearTimeout(timer);

        if (res.status === 429) {
          const retryAfter = Number(res.headers.get('Retry-After') || '0');
          const waitMs =
            retryAfter > 0
              ? Math.min(retryAfter * 1000, 10_000)
              : computeBackoffMs(attempt, this.baseDelayMs);
          if (attempt < this.maxRetries) {
            await sleepFn(waitMs);
            continue;
          }
          throw new TmsRateLimitError('TMS returned 429 Too Many Requests', waitMs);
        }

        if (res.status >= 500 && res.status < 600) {
          lastError = new TmsHttpError(res.status, `TMS server error ${res.status}`);
          if (attempt < this.maxRetries) {
            await sleepFn(computeBackoffMs(attempt, this.baseDelayMs));
            continue;
          }
          throw lastError;
        }

        return res;
      } catch (err) {
        clearTimeout(timer);
        lastError = err;
        if (err instanceof TmsRateLimitError || err instanceof TmsHttpError) {
          throw err;
        }
        // Network error or timeout on a write: allow retry ONLY if idempotencyKey is set
        if (attempt < this.maxRetries && (!opts.isWrite || Boolean(opts.idempotencyKey))) {
          const sleepFn = this.sleepImpl;
          await sleepFn(computeBackoffMs(attempt, this.baseDelayMs));
          continue;
        }
        throw err;
      }
    }
    throw lastError ?? new Error('TMS request failed after retries');
  }

  async listNdrs(opts: {
    status?: 'open' | 'closed';
    page?: number;
    perPage?: number;
    awb?: string;
  }): Promise<TmsNdrPage> {
    const params = new URLSearchParams();
    if (opts.status) params.set('status', opts.status);
    params.set('page', String(opts.page ?? 1));
    params.set('per_page', String(Math.min(opts.perPage ?? 50, 50)));
    if (opts.awb) params.set('awb', opts.awb);

    const res = await this.request(`/v1/ndr?${params.toString()}`);
    if (!res.ok) {
      throw new TmsHttpError(res.status, `Failed to list NDRs (${res.status})`);
    }
    const body = (await res.json()) as Record<string, unknown>;
    const rawItems = (body.data ?? body.items ?? body.events ?? body.ndr ?? []) as TmsNdrPage['data'];
    const nextPage =
      body.next_page === null || body.next_page === undefined
        ? null
        : Number(body.next_page);
    return {
      data: Array.isArray(rawItems) ? rawItems : [],
      page: Number(body.page ?? opts.page ?? 1),
      per_page: Number(body.per_page ?? opts.perPage ?? 50),
      next_page: Number.isFinite(nextPage as number) ? (nextPage as number) : null,
    };
  }

  async getShipment(awb: string): Promise<TmsShipment | null> {
    const res = await this.request(`/v1/shipments/${encodeURIComponent(awb)}`);
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new TmsHttpError(res.status, `Failed to fetch shipment ${awb} (${res.status})`);
    }
    const raw = (await res.json()) as Record<string, unknown>;
    // Handle both wrapped { shipment: {...} } and flat responses safely
    const shipment = (raw.shipment && typeof raw.shipment === 'object'
      ? { ...(raw.shipment as Record<string, unknown>), timeline: raw.timeline ?? (raw.shipment as Record<string, unknown>).timeline }
      : raw) as TmsShipment;
    return shipment;
  }

  async checkPincode(pincode: string): Promise<TmsPincodeResult> {
    if (!/^\d{6}$/.test(pincode)) {
      return { pincode, serviceable: false, reason: 'Pincode must be 6 digits' };
    }
    const res = await this.request(`/v1/pincodes/${encodeURIComponent(pincode)}`);
    if (res.status === 404) {
      return { pincode, serviceable: false, reason: 'Pincode not found or not serviceable' };
    }
    if (!res.ok) {
      throw new TmsHttpError(res.status, `Failed to check pincode ${pincode} (${res.status})`);
    }
    const data = (await res.json()) as Record<string, unknown>;
    return {
      pincode,
      serviceable: Boolean(data.serviceable ?? data.ok ?? false),
      city: typeof data.city === 'string' ? data.city : undefined,
      state: typeof data.state === 'string' ? data.state : undefined,
      cod_available: typeof data.cod_available === 'boolean' ? data.cod_available : undefined,
      reason: typeof data.reason === 'string' ? data.reason : undefined,
    };
  }

  private async reconcileOutcome(
    awb: string,
    action: string,
    payload: Record<string, unknown>
  ): Promise<boolean> {
    try {
      const shipment = await this.getShipment(awb);
      if (!shipment) return false;
      const status = String(shipment.status || '').toLowerCase();
      const timelineJson = JSON.stringify(shipment.timeline ?? []).toLowerCase();

      if (action === 'reattempt') {
        const targetDate = String(payload.date || '').toLowerCase();
        const targetSlot = String(payload.slot || '').toLowerCase();
        return (
          (shipment.reattempt_date === payload.date && shipment.reattempt_slot === payload.slot) ||
          (timelineJson.includes('reattempt') && timelineJson.includes(targetDate) && timelineJson.includes(targetSlot))
        );
      }
      if (action === 'address_update') {
        const pin = String(payload.pincode || '');
        return (
          shipment.address?.pincode === pin ||
          (timelineJson.includes('address') && timelineJson.includes(pin))
        );
      }
      if (action === 'prepaid') {
        return (
          String(shipment.payment_mode || '').toLowerCase() === 'prepaid' ||
          timelineJson.includes('prepaid')
        );
      }
      if (action === 'rto') {
        return status.includes('rto') || timelineJson.includes('rto');
      }
      if (action === 'opt_out') {
        return Boolean(shipment.opted_out) || timelineJson.includes('opt');
      }
      return false;
    } catch {
      return false;
    }
  }

  private async executeWrite(
    awb: string,
    action: string,
    path: string,
    payload: Record<string, unknown>,
    idempotencyKey: string
  ): Promise<TmsWriteResult> {
    const payloadJson = JSON.stringify(payload);

    // Atomically claim the idempotency key before sending the TMS mutation
    if (this.idempotencyStore) {
      if (this.idempotencyStore.claim) {
        const claim = await this.idempotencyStore.claim({
          key: idempotencyKey,
          tenant_id: this.tenantId,
          awb,
          action,
          request_payload_json: payloadJson,
        });
        if (!claim.acquired) {
          if (claim.status === 'succeeded') {
            const parsed = claim.response_json ? JSON.parse(claim.response_json) : undefined;
            return {
              ok: true,
              status: 200,
              deduplicated: true,
              idempotencyKey,
              payment_link: parsed?.payment_link,
              data: parsed,
            };
          }
          // Concurrent in_flight claim owned by another isolate — do not double-fire mutation
          return {
            ok: false,
            status: 409,
            idempotencyKey,
            error: 'Duplicate mutation is already in flight. Please retry shortly.',
          };
        }
      } else {
        const existing = await this.idempotencyStore.get(idempotencyKey);
        if (existing && existing.status === 'succeeded') {
          const parsed = existing.response_json ? JSON.parse(existing.response_json) : undefined;
          return {
            ok: true,
            status: 200,
            deduplicated: true,
            idempotencyKey,
            payment_link: parsed?.payment_link,
            data: parsed,
          };
        }
        await this.idempotencyStore.upsert({
          key: idempotencyKey,
          tenant_id: this.tenantId,
          awb,
          action,
          request_payload_json: payloadJson,
          status: 'in_flight',
          attempts: (existing?.attempts ?? 0) + 1,
        });
      }
    }

    try {
      const res = await this.request(
        path,
        {
          method: 'POST',
          body: payloadJson,
        },
        { isWrite: true, idempotencyKey }
      );

      let data: Record<string, unknown> = {};
      try {
        data = (await res.json()) as Record<string, unknown>;
      } catch {
        data = {};
      }

      if (res.ok) {
        if (this.idempotencyStore) {
          await this.idempotencyStore.upsert({
            key: idempotencyKey,
            tenant_id: this.tenantId,
            awb,
            action,
            request_payload_json: payloadJson,
            status: 'succeeded',
            response_json: JSON.stringify(data),
          });
        }
        return {
          ok: true,
          status: res.status,
          idempotencyKey,
          payment_link:
            typeof data.payment_link === 'string'
              ? data.payment_link
              : typeof data.url === 'string'
                ? data.url
                : undefined,
          data,
        };
      }

      const errorMsg =
        typeof data.error === 'string'
          ? data.error
          : typeof data.message === 'string'
            ? data.message
            : `TMS write rejected (${res.status})`;

      if (this.idempotencyStore) {
        await this.idempotencyStore.upsert({
          key: idempotencyKey,
          tenant_id: this.tenantId,
          awb,
          action,
          request_payload_json: payloadJson,
          status: 'failed',
          error_message: errorMsg,
        });
      }
      return {
        ok: false,
        status: res.status,
        idempotencyKey,
        error: errorMsg,
        data,
      };
    } catch (err) {
      // Lost response / network timeout: reconcile by reading back shipment state before failing!
      const reconciled = await this.reconcileOutcome(awb, action, payload);
      if (reconciled) {
        if (this.idempotencyStore) {
          await this.idempotencyStore.upsert({
            key: idempotencyKey,
            tenant_id: this.tenantId,
            awb,
            action,
            request_payload_json: payloadJson,
            status: 'succeeded',
            response_json: JSON.stringify({ reconciled: true }),
          });
        }
        return {
          ok: true,
          status: 200,
          reconciled: true,
          idempotencyKey,
        };
      }

      const message = err instanceof Error ? err.message : 'Uncertain write outcome';
      if (this.idempotencyStore) {
        await this.idempotencyStore.upsert({
          key: idempotencyKey,
          tenant_id: this.tenantId,
          awb,
          action,
          request_payload_json: payloadJson,
          status: 'uncertain',
          error_message: message,
        });
      }
      return {
        ok: false,
        status: 503,
        idempotencyKey,
        error: message,
      };
    }
  }

  async scheduleReattempt(
    awb: string,
    input: TmsReattemptInput,
    idempotencyKey: string
  ): Promise<TmsWriteResult> {
    return this.executeWrite(
      awb,
      'reattempt',
      `/v1/shipments/${encodeURIComponent(awb)}/reattempt`,
      { date: input.date, slot: input.slot, note: input.note ?? 'Confirmed by customer via NDR rescue' },
      idempotencyKey
    );
  }

  async updateAddress(
    awb: string,
    input: TmsAddressInput,
    idempotencyKey: string
  ): Promise<TmsWriteResult> {
    return this.executeWrite(
      awb,
      'address_update',
      `/v1/shipments/${encodeURIComponent(awb)}/address`,
      {
        line1: input.line1,
        landmark: input.landmark,
        city: input.city,
        pincode: input.pincode,
      },
      idempotencyKey
    );
  }

  async convertToPrepaid(awb: string, idempotencyKey: string): Promise<TmsWriteResult> {
    return this.executeWrite(
      awb,
      'prepaid',
      `/v1/shipments/${encodeURIComponent(awb)}/payment-mode`,
      { mode: 'prepaid' },
      idempotencyKey
    );
  }

  async markRto(
    awb: string,
    reason: string,
    idempotencyKey: string
  ): Promise<TmsWriteResult> {
    return this.executeWrite(
      awb,
      'rto',
      `/v1/shipments/${encodeURIComponent(awb)}/rto`,
      { reason },
      idempotencyKey
    );
  }

  async optOut(awb: string, idempotencyKey: string): Promise<TmsWriteResult> {
    return this.executeWrite(
      awb,
      'opt_out',
      `/v1/shipments/${encodeURIComponent(awb)}/opt-out`,
      {},
      idempotencyKey
    );
  }
}
