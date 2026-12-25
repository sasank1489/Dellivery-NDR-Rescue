import type {
  TmsAddressInput,
  TmsClient,
  TmsNdrEvent,
  TmsNdrPage,
  TmsPincodeResult,
  TmsReattemptInput,
  TmsShipment,
  TmsWriteResult,
} from './types.ts';

const VALID_PINCODE_CITIES: Record<string, { city: string; state: string }> = {
  '110016': { city: 'Delhi', state: 'Delhi' },
  '110033': { city: 'Delhi', state: 'Delhi' },
  '110014': { city: 'Delhi', state: 'Delhi' },
  '110012': { city: 'Delhi', state: 'Delhi' },
  '226010': { city: 'Lucknow', state: 'Uttar Pradesh' },
  '226087': { city: 'Lucknow', state: 'Uttar Pradesh' },
  '302018': { city: 'Jaipur', state: 'Rajasthan' },
  '400012': { city: 'Mumbai', state: 'Maharashtra' },
  '400013': { city: 'Mumbai', state: 'Maharashtra' },
  '400021': { city: 'Mumbai', state: 'Maharashtra' },
  '400027': { city: 'Mumbai', state: 'Maharashtra' },
  '411021': { city: 'Pune', state: 'Maharashtra' },
  '411016': { city: 'Pune', state: 'Maharashtra' },
  '411047': { city: 'Pune', state: 'Maharashtra' },
  '500032': { city: 'Hyderabad', state: 'Telangana' },
  '500037': { city: 'Hyderabad', state: 'Telangana' },
  '500054': { city: 'Hyderabad', state: 'Telangana' },
  '560038': { city: 'Bengaluru', state: 'Karnataka' },
  '560076': { city: 'Bengaluru', state: 'Karnataka' },
  '560090': { city: 'Bengaluru', state: 'Karnataka' },
  '600016': { city: 'Chennai', state: 'Tamil Nadu' },
  '600018': { city: 'Chennai', state: 'Tamil Nadu' },
  '600020': { city: 'Chennai', state: 'Tamil Nadu' },
  '641012': { city: 'Coimbatore', state: 'Tamil Nadu' },
  '641080': { city: 'Coimbatore', state: 'Tamil Nadu' },
  '800012': { city: 'Patna', state: 'Bihar' },
};

const UNSERVICEABLE_PINCODES = new Set(['999999', '000000', '123456', '799999']);

export function createFixtureNdrs(): TmsNdrEvent[] {
  const now = Date.now();
  return [
    {
      ndr_id: 'NDRMOCK00001',
      awb: 'DLVMOCK100001',
      brand: 'boAt',
      reason_code: 'CUSTOMER_NOT_REACHABLE',
      courier_remark: 'Phone switched off, no answer at door',
      attempt_no: 1,
      attempted_at: new Date(now - 22 * 60_000).toISOString(),
      payment_mode: 'COD',
      cod_amount: 1299,
      customer: { name: 'Aarav Sharma', phone: '9800000001', preferred_language: 'hinglish' },
      address: { line1: '42, MG Road', city: 'Mumbai', pincode: '400021' },
      items: [{ sku: 'SKU-BOAT-1', name: 'Wireless Earbuds', qty: 1 }],
    },
    {
      ndr_id: 'NDRMOCK00002',
      awb: 'DLVMOCK100002',
      brand: 'Bewakoof',
      reason_code: 'ADDRESS_ISSUE',
      courier_remark: 'Address incomplete, house number missing',
      attempt_no: 1,
      attempted_at: new Date(now - 45 * 60_000).toISOString(),
      payment_mode: 'COD',
      cod_amount: 799,
      customer: { name: 'Priya Nair', phone: '9800000002', preferred_language: 'en' },
      address: { line1: 'Indiranagar 2nd Stage', city: 'Bengaluru', pincode: '560038' },
      items: [{ sku: 'SKU-BWK-2', name: 'Cotton T-shirt', qty: 1 }],
    },
    {
      ndr_id: 'NDRMOCK00003',
      awb: 'DLVMOCK100003',
      brand: 'Mamaearth',
      reason_code: 'COD_NOT_READY',
      courier_remark: 'Customer did not have cash',
      attempt_no: 2,
      attempted_at: new Date(now - 18 * 60_000).toISOString(),
      payment_mode: 'COD',
      cod_amount: 549,
      customer: { name: 'Sunita Verma', phone: '9800000003', preferred_language: 'hi' },
      address: { line1: '18, Civil Lines', city: 'Lucknow', pincode: '226010' },
      items: [{ sku: 'SKU-MM-3', name: 'Face Wash', qty: 1 }],
    },
    {
      ndr_id: 'NDRMOCK00004',
      awb: 'DLVMOCK100004',
      brand: 'Wakefit',
      reason_code: 'FUTURE_DELIVERY_REQUESTED',
      courier_remark: 'Customer asked to come later',
      attempt_no: 1,
      attempted_at: new Date(now - 60 * 60_000).toISOString(),
      payment_mode: 'COD',
      cod_amount: 1649,
      customer: { name: 'Karthik Krishnan', phone: '9800000004', preferred_language: 'ta' },
      address: { line1: '24, Anna Salai', city: 'Chennai', pincode: '600020' },
      items: [{ sku: 'SKU-WK-4', name: 'Memory Foam Pillow', qty: 1 }],
    },
    {
      ndr_id: 'NDRMOCK00005',
      awb: 'DLVMOCK100005',
      brand: 'Plum',
      reason_code: 'CUSTOMER_REFUSED',
      courier_remark: 'Customer says not ordered',
      attempt_no: 1,
      attempted_at: new Date(now - 90 * 60_000).toISOString(),
      payment_mode: 'COD',
      cod_amount: 649,
      customer: { name: 'Rohan Mehta', phone: '9800000005', preferred_language: 'en' },
      address: { line1: '88, Green Park', city: 'Delhi', pincode: '110016' },
      items: [{ sku: 'SKU-PL-5', name: 'Vitamin C Serum', qty: 1 }],
    },
    {
      ndr_id: 'NDRMOCK00006',
      awb: 'DLVMOCK100006',
      brand: 'Snitch',
      reason_code: 'CUSTOMER_NOT_REACHABLE',
      courier_remark: 'No answer at door',
      attempt_no: 2,
      attempted_at: new Date(now - 12 * 60_000).toISOString(),
      payment_mode: 'COD',
      cod_amount: 1149,
      customer: { name: 'Ananya Rao', phone: '9800000006', preferred_language: 'hinglish' },
      address: { line1: '105, Baner Road', city: 'Pune', pincode: '411021' },
      items: [{ sku: 'SKU-SN-6', name: 'Linen Shirt', qty: 1 }],
    },
    {
      ndr_id: 'NDRMOCK00007',
      awb: 'DLVMOCK100007',
      brand: 'Sugar Cosmetics',
      reason_code: 'ADDRESS_ISSUE',
      courier_remark: 'Could not locate, landmark needed',
      attempt_no: 1,
      attempted_at: new Date(now - 35 * 60_000).toISOString(),
      payment_mode: 'COD',
      cod_amount: 899,
      customer: { name: 'Meera Iyer', phone: '9800000007', preferred_language: 'ta' },
      address: { line1: 'Race Course Road', city: 'Coimbatore', pincode: '641012' },
      items: [{ sku: 'SKU-SG-7', name: 'Matte Lip Kit', qty: 1 }],
    },
    {
      ndr_id: 'NDRMOCK00008',
      awb: 'DLVMOCK100008',
      brand: 'Lenskart Lite',
      reason_code: 'COD_NOT_READY',
      courier_remark: 'Customer requested UPI link',
      attempt_no: 1,
      attempted_at: new Date(now - 50 * 60_000).toISOString(),
      payment_mode: 'COD',
      cod_amount: 1499,
      customer: { name: 'Vikram Patel', phone: '9800000008', preferred_language: 'en' },
      address: { line1: '55, Gachibowli', city: 'Hyderabad', pincode: '500032' },
      items: [{ sku: 'SKU-LK-8', name: 'Blue-Cut Frames', qty: 1 }],
    },
  ];
}

export class MockTmsClient implements TmsClient {
  readonly mode = 'mock' as const;
  readonly keyFingerprint = 'mock-local-tenant';

  private ndrs: TmsNdrEvent[];
  private shipments = new Map<string, TmsShipment>();
  private idempotency = new Map<string, TmsWriteResult>();
  public writeLog: Array<{ action: string; awb: string; key: string; payload: unknown }> = [];

  constructor(seedNdrs: TmsNdrEvent[] = createFixtureNdrs()) {
    this.ndrs = seedNdrs;
    for (const ev of seedNdrs) {
      this.shipments.set(ev.awb, {
        awb: ev.awb,
        ndr_id: ev.ndr_id,
        brand: ev.brand,
        status: 'open',
        reason_code: ev.reason_code,
        courier_remark: ev.courier_remark,
        attempt_no: ev.attempt_no,
        attempted_at: ev.attempted_at,
        payment_mode: ev.payment_mode,
        cod_amount: ev.cod_amount,
        customer: ev.customer,
        address: ev.address,
        items: ev.items,
        timeline: [
          {
            event: 'ndr.created',
            timestamp: ev.attempted_at,
            note: ev.courier_remark ?? ev.reason_code,
          },
        ],
      });
    }
  }

  addShipment(ev: TmsNdrEvent): void {
    this.ndrs.push(ev);
    this.shipments.set(ev.awb, {
      awb: ev.awb,
      ndr_id: ev.ndr_id,
      brand: ev.brand,
      status: 'open',
      reason_code: ev.reason_code,
      courier_remark: ev.courier_remark,
      attempt_no: ev.attempt_no,
      attempted_at: ev.attempted_at,
      payment_mode: ev.payment_mode,
      cod_amount: ev.cod_amount,
      customer: ev.customer,
      address: ev.address,
      items: ev.items,
      timeline: [{ event: 'ndr.created', timestamp: ev.attempted_at, note: ev.courier_remark ?? ev.reason_code }],
    });
  }

  async listNdrs(opts: {
    status?: 'open' | 'closed';
    page?: number;
    perPage?: number;
    awb?: string;
  }): Promise<TmsNdrPage> {
    const page = opts.page ?? 1;
    const perPage = Math.min(opts.perPage ?? 50, 50);
    let filtered = this.ndrs;
    if (opts.awb) {
      filtered = filtered.filter((n) => n.awb === opts.awb);
    }
    if (opts.status) {
      filtered = filtered.filter((n) => {
        const s = this.shipments.get(n.awb);
        return opts.status === 'open' ? s?.status === 'open' : s?.status !== 'open';
      });
    }
    const start = (page - 1) * perPage;
    const slice = filtered.slice(start, start + perPage);
    return {
      data: slice,
      page,
      per_page: perPage,
      next_page: start + perPage < filtered.length ? page + 1 : null,
    };
  }

  async getShipment(awb: string): Promise<TmsShipment | null> {
    return this.shipments.get(awb) ?? null;
  }

  async checkPincode(pincode: string): Promise<TmsPincodeResult> {
    if (!/^\d{6}$/.test(pincode)) {
      return { pincode, serviceable: false, reason: 'Pincode must be exactly 6 digits' };
    }
    if (UNSERVICEABLE_PINCODES.has(pincode)) {
      return { pincode, serviceable: false, reason: 'Pincode is currently unserviceable' };
    }
    const known = VALID_PINCODE_CITIES[pincode];
    if (known) {
      return {
        pincode,
        serviceable: true,
        city: known.city,
        state: known.state,
        cod_available: true,
      };
    }
    // Realistic fallback for valid 6-digit Indian pincodes in mock mode (starts with 1-8)
    if (/^[1-8]\d{5}$/.test(pincode)) {
      return {
        pincode,
        serviceable: true,
        city: 'Serviceable Area',
        cod_available: true,
      };
    }
    return { pincode, serviceable: false, reason: 'Pincode not serviceable' };
  }

  private getOrCreate(awb: string): TmsShipment | null {
    return this.shipments.get(awb) ?? null;
  }

  private record(
    awb: string,
    action: string,
    key: string,
    payload: unknown,
    mutator: (s: TmsShipment) => TmsWriteResult
  ): TmsWriteResult {
    const existing = this.idempotency.get(key);
    if (existing) {
      return { ...existing, deduplicated: true };
    }
    const s = this.getOrCreate(awb);
    if (!s) {
      return { ok: false, status: 404, idempotencyKey: key, error: `Shipment ${awb} not found` };
    }
    this.writeLog.push({ action, awb, key, payload });
    const result = mutator(s);
    this.idempotency.set(key, result);
    return result;
  }

  async scheduleReattempt(
    awb: string,
    input: TmsReattemptInput,
    idempotencyKey: string
  ): Promise<TmsWriteResult> {
    return this.record(awb, 'reattempt', idempotencyKey, input, (s) => {
      s.status = 'reattempt_scheduled';
      s.reattempt_date = input.date;
      s.reattempt_slot = input.slot;
      s.timeline = [
        ...(s.timeline ?? []),
        { event: 'reattempt.scheduled', timestamp: new Date().toISOString(), note: `${input.date} ${input.slot}` },
      ];
      return {
        ok: true,
        status: 200,
        idempotencyKey,
        data: { awb, status: s.status, date: input.date, slot: input.slot },
      };
    });
  }

  async updateAddress(
    awb: string,
    input: TmsAddressInput,
    idempotencyKey: string
  ): Promise<TmsWriteResult> {
    return this.record(awb, 'address_update', idempotencyKey, input, (s) => {
      s.status = 'address_updated';
      s.address = { line1: input.line1, landmark: input.landmark, city: input.city, pincode: input.pincode };
      s.timeline = [
        ...(s.timeline ?? []),
        { event: 'address.updated', timestamp: new Date().toISOString(), note: `Updated pincode ${input.pincode}` },
      ];
      return { ok: true, status: 200, idempotencyKey, data: { awb, status: s.status } };
    });
  }

  async convertToPrepaid(awb: string, idempotencyKey: string): Promise<TmsWriteResult> {
    return this.record(awb, 'prepaid', idempotencyKey, { mode: 'prepaid' }, (s) => {
      const paymentLink = `https://pay.dellivery-sandbox.local/upi/${encodeURIComponent(awb)}`;
      s.status = 'prepaid_pending';
      s.payment_mode = 'PREPAID';
      s.payment_link = paymentLink;
      s.timeline = [
        ...(s.timeline ?? []),
        { event: 'payment_mode.prepaid', timestamp: new Date().toISOString(), note: 'Payment link sent' },
      ];
      return {
        ok: true,
        status: 200,
        idempotencyKey,
        payment_link: paymentLink,
        data: { awb, mode: 'prepaid', payment_link: paymentLink },
      };
    });
  }

  async markRto(awb: string, reason: string, idempotencyKey: string): Promise<TmsWriteResult> {
    return this.record(awb, 'rto', idempotencyKey, { reason }, (s) => {
      s.status = 'rto_initiated';
      s.timeline = [
        ...(s.timeline ?? []),
        { event: 'rto.initiated', timestamp: new Date().toISOString(), note: reason },
      ];
      return { ok: true, status: 200, idempotencyKey, data: { awb, status: s.status, reason } };
    });
  }

  async optOut(awb: string, idempotencyKey: string): Promise<TmsWriteResult> {
    return this.record(awb, 'opt_out', idempotencyKey, {}, (s) => {
      s.opted_out = true;
      s.timeline = [
        ...(s.timeline ?? []),
        { event: 'customer.opt_out', timestamp: new Date().toISOString(), note: 'Suppressed per STOP' },
      ];
      return { ok: true, status: 200, idempotencyKey, data: { awb, opted_out: true } };
    });
  }
}
