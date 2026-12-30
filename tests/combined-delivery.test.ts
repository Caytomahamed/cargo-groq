import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performAction, checkDriverOffers } from '../agent/dashboard-actions.ts';
import { localDate } from '../agent/shipments.ts';

function sandbox(prefix: string, seed: { drivers: any[]; shipments: any[]; shipmentFee?: boolean }) {
  const cwd = process.cwd(), dir = mkdtempSync(join(tmpdir(), prefix));
  const data = join(dir,'data'); mkdirSync(data);
  const put = (name:string, value:unknown) => writeFileSync(join(data,name+'.json'),JSON.stringify(value));
  const read = (name:string) => JSON.parse(readFileSync(join(data,name+'.json'),'utf8'));
  put('customers',[{id:'C1',name:'Test customer',phone:'0001',area:'North'}]);
  put('drivers',seed.drivers);
  put('locations',[{id:'O',name:'Main office',type:'office',hours:'08–17',address:'Test road'}]);
  put('shipments',seed.shipments); put('activity',[]); put('settings',{}); put('memory',{});
  process.chdir(dir);
  const act = (action:string, extra:Record<string,unknown> = {}) => performAction({action,id:'S1',...extra});
  return {
    act, read, put,
    done: () => { process.chdir(cwd); rmSync(dir,{recursive:true,force:true}); },
  };
}
const notified = (id: string, kg: number, extra: Record<string, unknown> = {}) => ({
  id, customerId: 'C1', item: 'Box', kg, fee: 10, delivery_fee: 5, status: 'notified',
  locationId: 'O', arrivalDate: localDate(), fulfillment: 'delivery',
  shipment_fee_paid: true, delivery_fee_paid: true, paid: true, ...extra,
});
const sentMessages = (events: any[]) =>
  events.filter(e => e.kind === 'send_message').map(e => JSON.parse(e.detail) as { to: string; message: string });

test('combined delivery needs no payment: one free car driver, one agreed price and a pair of codes', async () => {
  const fx = sandbox('cargo-combined-', {
    drivers: [{ id: 'D1', name: 'Test driver', phone: '0002', vehicle: 'Van', plate: 'TEST', maxKg: 20, free: true }],
    shipments: [notified('S1', 8, { shipment_fee_paid: false, delivery_fee_paid: false, paid: false }), notified('S2', 9)],
  });
  try {
    const prompt = await fx.act('choice', { answer: 'delivery' });
    assert.ok(prompt[0].detail.includes('Ma rabtaa in laguu wada keeno'));
    assert.deepEqual(fx.read('shipments').map((s: any) => s.status), ['combine_choice', 'combine_pending']);

    const offered = await fx.act('combine_choice', { answer: 'yes' });
    let rows = fx.read('shipments');
    assert.equal(rows[0].status, 'offered');
    assert.equal(rows[0].driver, 'D1');
    assert.equal(rows[1].status, 'grouped');
    assert.ok(rows[0].deliveryId);
    assert.equal(rows[1].deliveryId, rows[0].deliveryId);
    assert.ok(rows[0].combinedShipmentIds.includes('S1') && rows[0].combinedShipmentIds.includes('S2'));
    assert.equal(fx.read('drivers')[0].free, false);
    const offerMessages = sentMessages(offered);
    const driverOffer = offerMessages.find(m => m.to === 'D1')!;
    assert.ok(driverOffer.message.includes('S1') && driverOffer.message.includes('S2'));
    assert.ok(driverOffer.message.includes('Miisaanka: 17 kg'));
    assert.equal(offerMessages.filter(m => m.to === 'D1').length, 1);

    await fx.act('driver_price', { role: 'driver', actorId: 'D1', answer: '12000' });
    assert.equal(fx.read('shipments')[0].deliveryPrice, 12000);
    await fx.act('accept_offer', { role: 'customer', actorId: 'C1', answer: 'accept' });
    rows = fx.read('shipments');
    assert.equal(rows[0].status, 'delivery_time');
    assert.equal(rows[1].status, 'grouped');

    const timed = await fx.act('delivery_time', { role: 'customer', actorId: 'C1', answer: new Date(Date.now()+86400000).toISOString() });
    rows = fx.read('shipments');
    assert.equal(rows[0].status, 'assigned');
    assert.ok(rows[0].officePickupCode);
    assert.equal(rows[1].officePickupCode, undefined);
    const office = sentMessages(timed).find(m => m.to === 'D1')!;
    assert.ok(office.message.includes(rows[0].deliveryId));
    assert.ok(office.message.includes('S1') && office.message.includes('S2'));
    assert.ok(office.message.includes('Qiimaha aad heshiiseen: 12,000 SOS'));

    await assert.rejects(fx.act('paid'), /already paid/);
    await fx.act('driver_pickup', { code: rows[0].officePickupCode });
    rows = fx.read('shipments');
    assert.ok(rows[0].handoverCode);
    assert.equal(rows[1].handoverCode, undefined);
    await fx.act('driver_complete', { role: 'driver', actorId: 'D1', code: rows[0].handoverCode });
    assert.deepEqual(fx.read('shipments').map((s: any) => s.status), ['delivered', 'delivered']);
    assert.equal(fx.read('drivers')[0].free, true);
    await assert.rejects(fx.act('paid', { id: 'S2' }), /combined delivery owner/);
  } finally { fx.done(); }
});

test('combined weight too heavy waits for a free suitable car and then goes to Problems without splitting', async () => {
  const fx = sandbox('cargo-heavy-', {
    drivers: [{ id: 'D1', name: 'Small car', phone: '0001', vehicle: 'Car', maxKg: 10, free: true }],
    shipments: [notified('S1', 8), notified('S2', 8)],
  });
  try {
    await fx.act('choice', { answer: 'delivery' });
    const waiting = await fx.act('combine_choice', { answer: 'yes' });
    let rows = fx.read('shipments');
    assert.deepEqual(rows.map((s: any) => s.status), ['waiting_driver', 'grouped']);
    assert.ok(sentMessages(waiting)[0].message.includes('Fadlan sug 2 daqiiqo'));
    assert.equal(fx.read('drivers')[0].free, true);
    assert.equal(rows[1].combinedOwner, 'S1');

    checkDriverOffers(Date.parse(rows[0].driverWaitUntil) + 1);
    rows = fx.read('shipments');
    assert.deepEqual(rows.map((s: any) => s.status), ['driver_problem', 'grouped']);
    assert.equal(rows[1].combinedOwner, 'S1');
    assert.equal(fx.read('drivers')[0].free, true);
  } finally { fx.done(); }
});

test('combined rejection, timeout and cancellation keep the group together', async () => {
  const fx = sandbox('cargo-group-reject-', {
    drivers: [1,2,3].map(n => ({ id: 'D'+n, name: 'Driver '+n, phone: '000'+n, vehicle: 'Car', maxKg: 30, free: true })),
    shipments: [notified('S1', 8), notified('S2', 8)],
  });
  try {
    await fx.act('choice', { answer: 'delivery' });
    await fx.act('combine_choice', { answer: 'yes' });
    assert.equal(fx.read('shipments')[0].driver, 'D1');
    await fx.act('driver', { role: 'driver', actorId: 'D1', answer: 'reject' });
    assert.equal(fx.read('shipments')[0].driver, 'D2');
    assert.deepEqual(fx.read('shipments').map((s: any) => s.status), ['offered', 'grouped']);
    const expiry = Date.parse(fx.read('shipments')[0].offerExpiresAt);
    checkDriverOffers(expiry + 1);
    assert.equal(fx.read('shipments')[0].driver, 'D3');
    assert.deepEqual(fx.read('shipments')[0].rejectedDrivers, ['D1', 'D2']);
    await fx.act('cancel_shipment', { reason: 'Customer cancelled' });
    assert.deepEqual(fx.read('shipments').map((s: any) => s.status), ['cancelled', 'cancelled']);
    assert.ok(fx.read('drivers').every((d: any) => d.free));
  } finally { fx.done(); }
});
