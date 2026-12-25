import type { ReasonCode, Slot } from '../../shared/types.ts';

export interface TmsCustomer {
  name: string;
  phone: string;
  preferred_language: string | null;
}

export interface TmsAddress {
  line1: string;
  landmark?: string;
  city: string;
  pincode: string;
}

export interface TmsItem {
  sku: string;
  name: string;
  qty: number;
}

export interface TmsNdrEvent {
  ndr_id: string;
  awb: string;
  brand: string;
  reason_code: ReasonCode;
  courier_remark?: string;
  attempt_no: number;
  attempted_at: string;
  payment_mode: 'COD' | 'PREPAID' | string;
  cod_amount: number;
  customer: TmsCustomer;
  address: TmsAddress;
  items?: TmsItem[];
}

export interface TmsNdrPage {
  data: TmsNdrEvent[];
  page: number;
  per_page: number;
  next_page: number | null;
}

export interface TmsTimelineEntry {
  event?: string;
  type?: string;
  timestamp?: string;
  created_at?: string;
  note?: string;
  detail?: unknown;
  [k: string]: unknown;
}

export interface TmsShipment {
  awb: string;
  ndr_id?: string;
  brand: string;
  status: string;
  reason_code?: ReasonCode;
  courier_remark?: string;
  attempt_no?: number;
  attempted_at?: string;
  payment_mode?: string;
  cod_amount?: number;
  customer?: TmsCustomer;
  address?: TmsAddress;
  items?: TmsItem[];
  timeline?: TmsTimelineEntry[];
  reattempt_date?: string;
  reattempt_slot?: Slot;
  opted_out?: boolean;
  payment_link?: string;
  [k: string]: unknown;
}

export interface TmsPincodeResult {
  pincode: string;
  serviceable: boolean;
  city?: string;
  state?: string;
  cod_available?: boolean;
  reason?: string;
}

export interface TmsWriteResult {
  ok: boolean;
  status: number;
  reconciled?: boolean;
  deduplicated?: boolean;
  idempotencyKey: string;
  payment_link?: string;
  data?: unknown;
  error?: string;
}

export interface TmsReattemptInput {
  date: string;
  slot: Slot;
  note?: string;
}

export interface TmsAddressInput {
  line1: string;
  landmark: string;
  city: string;
  pincode: string;
}

export interface TmsClient {
  readonly mode: 'real' | 'mock';
  readonly keyFingerprint: string;
  listNdrs(opts: { status?: 'open' | 'closed'; page?: number; perPage?: number; awb?: string }): Promise<TmsNdrPage>;
  getShipment(awb: string): Promise<TmsShipment | null>;
  checkPincode(pincode: string): Promise<TmsPincodeResult>;
  scheduleReattempt(awb: string, input: TmsReattemptInput, idempotencyKey: string): Promise<TmsWriteResult>;
  updateAddress(awb: string, input: TmsAddressInput, idempotencyKey: string): Promise<TmsWriteResult>;
  convertToPrepaid(awb: string, idempotencyKey: string): Promise<TmsWriteResult>;
  markRto(awb: string, reason: string, idempotencyKey: string): Promise<TmsWriteResult>;
  optOut(awb: string, idempotencyKey: string): Promise<TmsWriteResult>;
}

export interface RateLimiter {
  acquire(keyFingerprint: string, limitPerMinute: number): Promise<void>;
}

export interface IdempotencyRecord {
  key: string;
  status: 'in_flight' | 'succeeded' | 'uncertain' | 'failed';
  response_json: string | null;
  request_payload_json: string;
  attempts: number;
  updated_at?: string;
}

export type IdempotencyClaimResult =
  | { acquired: true; attempts: number }
  | { acquired: false; status: 'succeeded'; response_json: string | null }
  | { acquired: false; status: 'in_flight' };

export interface IdempotencyStore {
  get(key: string): Promise<IdempotencyRecord | null>;
  claim?(
    record: {
      key: string;
      tenant_id: string;
      awb: string;
      action: string;
      request_payload_json: string;
    },
    staleLockMs?: number
  ): Promise<IdempotencyClaimResult>;
  upsert(record: {
    key: string;
    tenant_id: string;
    awb: string;
    action: string;
    request_payload_json: string;
    status: 'in_flight' | 'succeeded' | 'uncertain' | 'failed';
    response_json?: string | null;
    error_message?: string | null;
    attempts?: number;
  }): Promise<void>;
}

export class TmsRateLimitError extends Error {
  retryAfterMs: number;
  constructor(message: string, retryAfterMs = 2000) {
    super(message);
    this.name = 'TmsRateLimitError';
    this.retryAfterMs = retryAfterMs;
  }
}

export class TmsHttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'TmsHttpError';
    this.status = status;
  }
}
