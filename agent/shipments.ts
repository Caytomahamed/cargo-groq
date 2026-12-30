export function shipmentKey(s: any): string { return s.id ?? s.customerId; }
export function localDate() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}

export function changeShipment(s: any, changes: Record<string, unknown>, reason?: string) {
  const now = new Date().toISOString();
  const changed = Object.entries(changes).filter(([key, value]) => s[key] !== value);
  if (!changed.length) return;
  if (changes.status !== undefined && changes.status !== s.status) s.statusSince = now;
  (s.history ??= []).push({ time: now, changes: Object.fromEntries(changed), ...(reason ? { reason } : {}) });
  Object.assign(s, changes);
}

export function newShipment(rows: any[], data: Record<string, unknown>) {
  let n = 1;
  while (rows.some(s => shipmentKey(s) === 'S' + n)) n++;
  const now = new Date().toISOString();
  const status = 'expected';
  const shipmentFee = Number(data.shipment_fee ?? data.fee ?? 0);
  const deliveryFee = Number(data.delivery_fee ?? 0);
  const fulfillment = data.fulfillment === 'pickup' ? 'pickup' : 'delivery';
  // Delivery is already paid. Pickup keeps its office payment step for the shipment fee.
  const paid = fulfillment === 'delivery';
  return { ...data, id: 'S' + n, status, ready: false, createdAt: now, statusSince: now,
    fulfillment, shipment_fee: shipmentFee, delivery_fee: deliveryFee, fee: shipmentFee,
    shipment_fee_paid: paid, delivery_fee_paid: paid, paid,
    history: [{ time: now, reason: 'Staff added the shipment', changes: { status, locationId: data.locationId, arrivalDate: data.arrivalDate, fulfillment, shipment_fee: shipmentFee, delivery_fee: deliveryFee } }] };
}

export function shipmentStage(s: any, locations: any[]) {
  if (s.status === 'arrived') {
    if (s.ready) return 'ready';
    if (locations.find(l => l.id === s.locationId)?.type === 'warehouse') return 'warehouse';
    return 'expected';
  }
  return s.status;
}
