import type { TmsShipment } from './types.ts';

type ShipmentWithNextAttempt = TmsShipment & {
  next_attempt?: { date?: string | null; slot?: string | null } | null;
};

/**
 * Shared read-back reconciliation matcher used by BOTH `RealTmsClient.reconcileOutcome`
 * and `poller.ts` (`reconcileUncertainWrites`).
 *
 * Supports:
 * - Real TMS sandbox `next_attempt: { date, slot }`
 * - Backward-compatible flat `reattempt_date` / `reattempt_slot`
 * - Exact date AND slot matching (mismatched date/slot returns false)
 */
export function doesShipmentMatchAction(
  shipment: TmsShipment,
  action: string,
  payload: Record<string, unknown>
): boolean {
  const s = shipment as ShipmentWithNextAttempt;
  const status = String(s.status || '').toLowerCase();
  const timelineJson = JSON.stringify(s.timeline ?? []).toLowerCase();

  if (action === 'reattempt') {
    const targetDate = typeof payload.date === 'string' ? payload.date.trim() : '';
    const targetSlot = typeof payload.slot === 'string' ? payload.slot.trim().toLowerCase() : '';
    if (!targetDate || !targetSlot) return false;

    const nextDate = typeof s.next_attempt?.date === 'string' ? s.next_attempt.date.trim() : '';
    const nextSlot =
      typeof s.next_attempt?.slot === 'string' ? s.next_attempt.slot.trim().toLowerCase() : '';
    if (nextDate && nextSlot) {
      return nextDate === targetDate && nextSlot === targetSlot;
    }

    const flatDate = typeof s.reattempt_date === 'string' ? s.reattempt_date.trim() : '';
    const flatSlot =
      typeof s.reattempt_slot === 'string' ? s.reattempt_slot.trim().toLowerCase() : '';
    if (flatDate && flatSlot) {
      return flatDate === targetDate && flatSlot === targetSlot;
    }

    return (
      timelineJson.includes('reattempt') &&
      timelineJson.includes(targetDate.toLowerCase()) &&
      timelineJson.includes(targetSlot)
    );
  }

  if (action === 'address_update') {
    const pin = String(payload.pincode || '').trim();
    if (!pin) return false;
    return (
      s.address?.pincode === pin ||
      (timelineJson.includes('address') && timelineJson.includes(pin))
    );
  }

  if (action === 'prepaid') {
    const pm = String(s.payment_mode || '').toLowerCase();
    return pm === 'prepaid' || pm === 'prepaid_pending' || timelineJson.includes('prepaid');
  }

  if (action === 'rto') {
    return status.includes('rto') || timelineJson.includes('rto');
  }

  if (action === 'opt_out') {
    return Boolean(s.opted_out) || timelineJson.includes('opt');
  }

  return false;
}
