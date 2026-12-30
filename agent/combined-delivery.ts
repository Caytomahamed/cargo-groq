import { shipmentKey, changeShipment } from './shipments.ts';
import { feeItems, formatAmount, shipmentFee, deliveryFee, fulfillmentOf } from './payments.ts';

// The first shipment owns the trip. Other shipments remain individually identifiable.
export function deliveryItems(s: any, rows: any[]): any[] {
  return feeItems(s, rows);
}
export function deliveryLoad(s: any, rows: any[]) {
  const items = deliveryItems(s, rows);
  const fee = items.reduce((n, r) => n + shipmentFee(r), 0);
  const delivery = items.reduce((n, r) => n + deliveryFee(r), 0);
  return { items, kg: items.reduce((n, r) => n + Number(r.kg), 0),
    fee, deliveryFee: delivery, total: fee + delivery };
}
export function deliveryLabel(s: any, rows: any[]) {
  const { items, fee, deliveryFee: delivery } = deliveryLoad(s, rows);
  return s.combinedShipmentIds
    ? `Delivery ${s.deliveryId}\n` + items.map(r => `${shipmentKey(r)} · ${r.item} · ${r.kg} kg · ${formatAmount(shipmentFee(r))} SOS`).join('\n') +
      `\nXamuul ${formatAmount(fee)} + Gaadiid ${formatAmount(delivery)} = ${formatAmount(fee + delivery)} SOS`
    : `Lambarka rarka: ${shipmentKey(s)}\nAlaabta: ${s.item} · ${s.kg} kg`;
}
export function reserveCombined(s: any, rows: any[]): boolean {
  if (s.separateDelivery) return false;
  const others = rows.filter(r => r !== s && r.customerId === s.customerId &&
    r.locationId === s.locationId && r.status === 'notified' && !r.combinedOwner && !r.separateDelivery);
  if (!others.length) return false;
  s.combineCandidates = [shipmentKey(s), ...others.map(shipmentKey)];
  changeShipment(s,{status:'combine_choice'},'Customer asked about combined delivery');
  for (const r of others) changeShipment(r,{status:'combine_pending',combinedOwner:shipmentKey(s)},'Reserved for combined delivery choice');
  return true;
}
export function resolveCombined(s: any, rows: any[], yes: boolean) {
  const ids: string[] = s.combineCandidates ?? [];
  if (ids.length < 2) throw new Error('No combined delivery pending');
  if (yes) {
    s.deliveryId = 'DEL-' + globalThis.crypto.randomUUID();
    s.combinedShipmentIds = ids;
  }
  if (!yes) s.separateDelivery = true;
  for (const id of ids.slice(1)) {
    const r = rows.find(x => shipmentKey(x) === id);
    if (!r || r.combinedOwner !== shipmentKey(s) || r.status !== 'combine_pending') throw new Error('Shipment group changed');
    changeShipment(r,{status:yes ? 'grouped' : 'notified'},yes ? 'Added to combined delivery' : 'Customer chose separate deliveries');
    if (yes) r.deliveryId = s.deliveryId;
    else { delete r.combinedOwner; r.separateDelivery = true; }
  }
  delete s.combineCandidates;
}
export function dissolveCombined(s: any, rows: any[]) {
  for (const r of rows.filter(r => r.combinedOwner === shipmentKey(s))) {
    r.status = 'notified'; delete r.combinedOwner; delete r.deliveryId; r.separateDelivery = true;
  }
  delete s.combinedShipmentIds; delete s.deliveryId; s.separateDelivery = true;
}
export function syncCombinedOutcome(s: any, rows: any[]) {
  if (!s.combinedShipmentIds || !['delivered','cancelled','return_pending'].includes(s.status)) return;
  for (const id of s.combinedShipmentIds.slice(1)) {
    const r = rows.find(x => shipmentKey(x) === id);
    if (r?.combinedOwner !== shipmentKey(s)) continue;
    changeShipment(r,{status:s.status, cancelReason:s.cancelReason, refundNeeded:s.refundNeeded},
      `Combined delivery ${s.deliveryId}: ${s.status}`);
  }
}
function markPaid(r: any) {
  if (fulfillmentOf(r) === 'delivery') {
    r.shipment_fee_paid = true; r.delivery_fee_paid = true;
  } else {
    r.shipment_fee_paid = true; r.delivery_fee_paid = false;
  }
  r.paid = true;
}
export function syncCombinedPayment(s: any, rows: any[]) {
  markPaid(s);
  if (!s.combinedShipmentIds) return;
  for (const id of s.combinedShipmentIds.slice(1)) {
    const r = rows.find(x => shipmentKey(x) === id);
    if (r?.combinedOwner !== shipmentKey(s)) continue;
    changeShipment(r,{paid:true, shipment_fee_paid:true,
      delivery_fee_paid: fulfillmentOf(r) === 'delivery'},
      `Payment confirmed for ${s.deliveryId}`);
    if (fulfillmentOf(r) === 'pickup') r.delivery_fee_paid = false;
  }
}
