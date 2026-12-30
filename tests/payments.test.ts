import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performAction } from '../agent/dashboard-actions.ts';
import { feeSummary, stageLabel } from '../agent/payments.ts';

function sandbox(prefix: string, seed: { shipments: any[]; customers?: any[]; drivers?: any[]; locations?: any[] }) {
  const cwd = process.cwd();
  const dir = mkdtempSync(join(tmpdir(), prefix));
  const data = join(dir, 'data');
  mkdirSync(data);
  const put = (name: string, value: unknown) => writeFileSync(join(data, name + '.json'), JSON.stringify(value));
  const read = (name: string) => JSON.parse(readFileSync(join(data, name + '.json'), 'utf8'));
  put('customers', seed.customers ?? [{ id: 'C1', name: 'Test customer', phone: '0001', area: 'North' }]);
  put('drivers', seed.drivers ?? [{ id: 'D1', name: 'Test driver', phone: '0002', vehicle: 'Motorcycle', plate: 'TEST', maxKg: 10, free: true }]);
  put('locations', seed.locations ?? [{ id: 'O', name: 'Main office', type: 'office', address: 'Test road', hours: '08–17' }]);
  put('shipments', seed.shipments);
  put('activity', []);
  put('settings', {});
  put('memory', {});
  process.chdir(dir);
  return {
    put, read,
    act: (action: string, id: string, extra: Record<string, unknown> = {}) => performAction({ action, id, ...extra }),
    done: () => { process.chdir(cwd); rmSync(dir, { recursive: true, force: true }); },
  };
}

const deliveryFixture = (overrides: Record<string, unknown> = {}) => ({
  id: 'D1', customerId: 'C1', item: 'Box', kg: 3,
  fulfillment: 'delivery', shipment_fee: 15000, delivery_fee: 5000, fee: 15000,
  shipment_fee_paid: false, delivery_fee_paid: false, paid: false,
  status: 'notified', locationId: 'O', arrivalDate: '2026-01-01',
  history: [],
  ...overrides,
});

test('pickup shows Ready for pickup, needs only the shipment fee and never assigns a driver', async () => {
  const fx = sandbox('cargo-pickup-', {
    shipments: [deliveryFixture({ id: 'P1', fulfillment: 'pickup', status: 'pickup', deliveryTime: undefined, deliveryConfirmed: undefined })],
  });
  try {
    const s = fx.read('shipments')[0];
    assert.equal(stageLabel(s, 'pickup'), 'Ready for pickup');
    assert.equal(stageLabel(s, 'handover'), 'Ready for pickup');
    const summary = feeSummary(s, [s]);
    assert.equal(summary.shipmentFee, 15000);
    assert.equal(summary.requiredDeliveryFee, 0);
    assert.equal(summary.total, 15000);
    assert.equal(summary.paid, false);

    const dispatch = await fx.act('dispatch', 'P1');
    assert.ok(dispatch.every(e => !e.detail.includes('"to":"D1"')));
    assert.match(dispatch[0].detail, /Pickup shipment\. No driver is assigned\./);
    let rows = fx.read('shipments');
    assert.equal(rows[0].driver, undefined);
    assert.equal(fx.read('drivers')[0].free, true);

    await assert.rejects(fx.act('retry_driver', 'P1'), /Pickup shipments never have a driver/);
    await assert.rejects(fx.act('driver', 'P1', { answer: 'accept', role: 'driver', actorId: 'D1' }), /No pending driver offer/);
    await assert.rejects(fx.act('driver_pickup', 'P1', { role: 'driver', actorId: 'D1', code: '1234' }));

    const paid = await fx.act('paid', 'P1');
    rows = fx.read('shipments');
    assert.equal(rows[0].status, 'handover');
    assert.equal(rows[0].paid, true);
    assert.equal(rows[0].shipment_fee_paid, true);
    assert.equal(rows[0].delivery_fee_paid, false);
    assert.equal(rows[0].driver, undefined);
    assert.equal(fx.read('drivers')[0].free, true);
    assert.ok(paid.some(e => e.detail.includes('Ready for pickup') && e.detail.includes('Xamuul: 15,000 SOS')));
    assert.ok(!paid.some(e => e.detail.includes('Gaadiid') || e.detail.includes('20,000')));
    assert.ok(rows[0].handoverCode);

    const collected = await fx.act('collect', 'P1', { code: rows[0].handoverCode });
    assert.ok(collected.some(e => e.detail.includes('collected') || e.detail.includes('guddoonsiiyey')));
    assert.equal(fx.read('shipments')[0].status, 'collected');
  } finally { fx.done(); }
});

test('delivery is payment-free and offers a driver immediately; staff can switch to pickup and collect', async () => {
  const fx = sandbox('cargo-delivery-free-', {
    drivers: [{ id: 'D1', name: 'Test driver', phone: '0002', vehicle: 'Motorcycle', plate: 'TEST', maxKg: 10, free: true }],
    shipments: [deliveryFixture()],
  });
  try {
    const s0 = fx.read('shipments')[0];
    const summary = feeSummary(s0, [s0]);
    assert.equal(summary.paid, true);
    assert.equal(summary.shipmentFeePaid, true);
    assert.equal(summary.deliveryFeePaid, true);
    assert.equal(summary.requiredDeliveryFee, 5000);

    const offered = await fx.act('choice', 'D1', { answer: 'delivery' });
    const offerMessages = offered.filter(e => e.kind === 'send_message').map(e => JSON.parse(e.detail));
    assert.ok(offerMessages.some(m => m.to === 'C1' && m.message.includes('Wac darawalka oo ku heshiiya qiimaha.')));
    assert.ok(offerMessages.some(m => m.to === 'D1' && m.message.includes('Macmiilka: Test customer')));
    let rows = fx.read('shipments');
    assert.equal(rows[0].status, 'offered');
    assert.equal(rows[0].driver, 'D1');
    assert.equal(fx.read('drivers')[0].free, false);

    for (const action of ['paid', 'mark_payment_paid', 'payment_reminder', 'send_payment_reminder'])
      await assert.rejects(fx.act(action, 'D1'), /Delivery shipments are already paid; no payment step is needed/);
    rows = fx.read('shipments');
    assert.equal(rows[0].status, 'offered');
    assert.equal(rows[0].driver, 'D1');

    const switched = await fx.act('pick_up', 'D1');
    rows = fx.read('shipments');
    assert.equal(rows[0].fulfillment, 'pickup');
    assert.equal(rows[0].status, 'pickup');
    assert.equal(rows[0].driver, undefined);
    assert.equal(rows[0].deliveryPrice, undefined);
    assert.equal(rows[0].paid, false);
    assert.equal(rows[0].delivery_fee_paid, false);
    assert.equal(fx.read('drivers')[0].free, true);
    assert.ok(switched.some(e => e.detail.includes('Ready for pickup')));
    assert.equal(stageLabel(rows[0], rows[0].status), 'Ready for pickup');

    const dispatch = await fx.act('dispatch', 'D1');
    assert.match(dispatch[0].detail, /Pickup shipment\. No driver is assigned\./);
    const pickupPaid = await fx.act('paid', 'D1');
    rows = fx.read('shipments');
    assert.equal(rows[0].status, 'handover');
    assert.equal(rows[0].paid, true);
    assert.equal(rows[0].shipment_fee_paid, true);
    assert.equal(rows[0].driver, undefined);
    assert.ok(pickupPaid.some(e => e.detail.includes('Ready for pickup')));
    await fx.act('collect', 'D1', { code: rows[0].handoverCode });
    assert.equal(fx.read('shipments')[0].status, 'collected');
  } finally { fx.done(); }
});

test('delivery with legacy unpaid flags still dispatches without any payment step', async () => {
  const fx = sandbox('cargo-legacy-flags-', {
    shipments: [deliveryFixture({
      id: 'D2', kg: 12, delivery_fee: 7000,
      status: 'notified', shipment_fee_paid: false, delivery_fee_paid: false, paid: false,
    })],
    drivers: [{ id: 'D1', name: 'Test driver', phone: '0002', vehicle: 'Car', plate: 'TEST', maxKg: 50, free: true }],
  });
  try {
    const s = fx.read('shipments')[0];
    assert.equal(feeSummary(s, [s]).paid, true);
    const offered = await fx.act('choice', 'D2', { answer: 'delivery' });
    const rows = fx.read('shipments');
    assert.equal(rows[0].status, 'offered');
    assert.equal(rows[0].driver, 'D1');
    assert.equal(fx.read('drivers')[0].free, false);
    assert.ok(offered.some(e => e.kind === 'send_message' && e.detail.includes('"to":"D1"')));
    assert.ok(!offered.some(e => e.detail.includes('Maan diri karo') || e.detail.includes('Ma bixiyay') || e.detail.includes('lacag')));

    await assert.rejects(fx.act('confirm_delivery', 'D2', { answer: 'yes' }), /Accept offer, Another driver and the delivery time step/);
    await assert.rejects(fx.act('paid', 'D2'), /already paid/);
    await fx.act('driver_price', 'D2', { role: 'driver', actorId: 'D1', answer: '8000' });
    assert.equal(fx.read('shipments')[0].status, 'offered');
    assert.equal(fx.read('shipments')[0].deliveryPrice, 8000);
  } finally { fx.done(); }
});
