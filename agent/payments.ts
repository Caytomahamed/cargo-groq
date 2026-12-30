import { shipmentKey } from './shipments.ts';

export type Fulfillment = 'delivery' | 'pickup';

const num = (value: unknown) => {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
};
export const formatAmount = (value: unknown) =>
  num(value).toLocaleString('en-US', { maximumFractionDigits: 2 });

// Old records did not store fulfillment. Infer it from the pickup-only stages.
export function fulfillmentOf(s: any): Fulfillment {
  if (s?.fulfillment === 'pickup' || s?.fulfillment === 'delivery') return s.fulfillment;
  if (['pickup', 'handover', 'collected'].includes(s?.status) || s?.pickupFallbackNotified) return 'pickup';
  return 'delivery';
}
export const isPickup = (s: any) => fulfillmentOf(s) === 'pickup';

export const shipmentFee = (s: any) => num(s?.shipment_fee ?? s?.fee);
export const deliveryFee = (s: any) =>
  num(s?.delivery_fee ?? s?.quotedDeliveryPrice ?? s?.deliveryPrice);

// Pickup records track the shipment fee separately at the office. Saved delivery
// flags are informational only because every delivery is already paid.
export function isShipmentFeePaid(s: any) {
  if (typeof s?.shipment_fee_paid === 'boolean') return s.shipment_fee_paid;
  return s?.paid === true;
}
export function isDeliveryFeePaid(_s: any) {
  return true;
}

export function feeItems(s: any, rows: any[] = []): any[] {
  if (s?.combinedShipmentIds?.length) {
    const items = s.combinedShipmentIds
      .map((id: string) => rows.find(r => shipmentKey(r) === id))
      .filter(Boolean);
    if (items.length) return items;
  }
  return [s];
}

export function feeSummary(s: any, rows: any[] = []) {
  const items = feeItems(s, rows);
  const fulfillment = fulfillmentOf(s);
  const shipment = items.reduce((n, r) => n + shipmentFee(r), 0);
  const delivery = items.reduce((n, r) => n + deliveryFee(r), 0);
  const requiredDelivery = fulfillment === 'pickup' ? 0 : delivery;
  const shipmentPaid = fulfillment === 'delivery' ? true : items.every(isShipmentFeePaid);
  const deliveryPaid = true;
  return {
    fulfillment, items,
    shipmentFee: shipment,
    deliveryFee: delivery,
    requiredDeliveryFee: requiredDelivery,
    total: shipment + requiredDelivery,
    shipmentFeePaid: shipmentPaid,
    deliveryFeePaid: deliveryPaid,
    paid: shipmentPaid && deliveryPaid,
  };
}

export const isFullyPaid = (s: any, rows: any[] = []) => feeSummary(s, rows).paid;

export function feeLine(s: any, rows: any[] = []) {
  const f = feeSummary(s, rows);
  return f.fulfillment === 'pickup'
    ? `Xamuul ${formatAmount(f.shipmentFee)} SOS`
    : `Xamuul ${formatAmount(f.shipmentFee)} + Gaadiid ${formatAmount(f.requiredDeliveryFee)} = ${formatAmount(f.total)} SOS`;
}

// Delivery is already paid. Only pickup has a shipment-fee payment step.
const stageLabels: Record<string, string> = {
  expected: 'Expected', warehouse: 'At warehouse', ready: 'Ready at office', notified: 'Notified',
  pickup: 'Ready for pickup', handover: 'Ready for pickup', collected: 'Collected',
  delivery_confirm: 'Legacy delivery confirmation', payment_pending: 'Legacy payment pending', delivery: 'Finding driver',
  waiting_driver: 'Waiting for driver', driver_problem: 'Driver problem', code_problem: 'Handover code problem',
  time_problem: 'Time agreement problem', time_agreement: 'Waiting for time agreement',
  offered: 'Driver offered', delivery_time: 'Choose delivery time', assigned: 'Driver assigned', picked_up: 'Picked up', delivered: 'Delivered',
  combine_choice: 'Waiting for combined choice', combine_pending: 'Combined choice pending', grouped: 'Combined delivery',
  cancelled: 'Cancelled', return_pending: 'Return pending', arrived: 'Arrived',
};
export function stageLabel(s: any, stage: string) {
  if (fulfillmentOf(s) === 'pickup' && ['pickup', 'handover', 'collected'].includes(stage)) return 'Ready for pickup';
  return stageLabels[stage] ?? stage;
}
