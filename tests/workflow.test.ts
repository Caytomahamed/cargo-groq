import test from 'node:test';
import assert from 'node:assert/strict';
import { sandbox, notifiedShipment, future, sent, sentTo } from './helpers.ts';
import { checkOverdue } from '../agent/dashboard-actions.ts';
import { newShipment, localDate } from '../agent/shipments.ts';
import { checkDriverTime } from '../agent/delivery-agreement.ts';

test('pickup and delivery flows, handover codes, overdue reminders and cancellation', async () => {
  const fx = sandbox('cargo-flow-');
  try {
    const shipments: any[] = [];
    shipments.push(newShipment(shipments, { customerId: '1', item: 'Box', kg: 2, fee: 10, arrivalDate: localDate(), locationId: 'W', fulfillment: 'pickup' }));
    shipments.push(newShipment(shipments, { customerId: '2', item: 'Bag', kg: 2, fee: 10, delivery_fee: 5, arrivalDate: localDate(), locationId: 'W' }));
    shipments.push(newShipment(shipments, { customerId: '1', item: 'Books', kg: 2, fee: 10, delivery_fee: 5, arrivalDate: localDate(), locationId: 'W' }));
    fx.put('shipments', shipments);

    for (const id of ['S1', 'S2', 'S3']) {
      await fx.act('advance', id, { locationId: 'W' });
      await fx.act('advance', id, { locationId: 'O' });
      const notification = await fx.act('approve', id);
      const item = id === 'S1' ? 'Box' : id === 'S2' ? 'Bag' : 'Books';
      const customer = id === 'S2' ? 'Hodan' : 'Nasriin';
      assert.equal(sent(notification)[0].message,
        `Salaan ${customer}, alaabtaadii ${id} (${item}, 2 kg) way timid.\nKharashka shixnadda waa la bixiyay.`);
    }

    // Pickup collects only the shipment fee at the office and never assigns a driver.
    const pickupChoice = await fx.act('choice', 'S1', { answer: 'pickup' });
    let rows = fx.read('shipments');
    assert.equal(rows[0].status, 'pickup');
    assert.equal(rows[0].fulfillment, 'pickup');
    assert.ok(rows[0].handoverCode);
    assert.equal(rows[0].driver, undefined);
    assert.ok(sent(pickupChoice)[0].message.includes('Ready for pickup'));
    const pickupCode = rows[0].handoverCode;
    const paid = await fx.act('paid', 'S1');
    rows = fx.read('shipments');
    assert.equal(rows[0].status, 'handover');
    assert.equal(rows[0].handoverCode, pickupCode);
    assert.ok(sentTo(paid, '1')[0].message.includes(`*${pickupCode}*`));
    const question = await fx.act('staff_question', 'S1', { role: 'customer', actorId: '1', answer: 'Is the box fragile?' });
    assert.ok(sent(question)[0].message.includes('Is the box fragile?'));
    await fx.act('customer_chat', 'S1', { role: 'customer', actorId: '1', answer: 'Yes, glass.' });
    assert.ok(fx.read('activity').some((a: any) => a.action === 'customer_chat' && a.message === 'Yes, glass.'));
    await assert.rejects(fx.act('customer_chat', 'S1', { role: 'customer', actorId: '2', answer: 'Wrong conversation' }));
    await assert.rejects(fx.act('collect', 'S1', { code: 'wrong' }), /Handover code does not match/);
    await fx.act('collect', 'S1', { code: pickupCode });
    assert.equal(fx.read('shipments')[0].status, 'collected');
    await fx.act('rate_delivery', 'S1', { role: 'customer', actorId: '1', answer: '4' });
    assert.equal(fx.read('shipments')[0].rating, 4);
    await assert.rejects(fx.act('rate_delivery', 'S1', { role: 'customer', actorId: '1', answer: '5' }), /Rating is unavailable/);

    // Delivery is already paid: offer, agreed price, Accept offer, time, office code, handover code.
    const offer = await fx.act('choice', 'S2', { answer: 'delivery' });
    rows = fx.read('shipments');
    assert.equal(rows[1].status, 'offered');
    assert.equal(rows[1].driver, 'M1');
    assert.ok(sentTo(offer, '2')[0].message.includes('Wac darawalka oo ku heshiiya qiimaha.'));
    assert.ok(sentTo(offer, 'M1')[0].message.includes('Macmiilka: Hodan'));
    await assert.rejects(fx.act('paid', 'S2'), /already paid/);
    await assert.rejects(fx.act('confirm_delivery', 'S2', { answer: 'yes' }), /Accept offer, Another driver and the delivery time step/);
    await fx.act('driver_price', 'S2', { role: 'driver', actorId: 'M1', answer: '5000' });
    await fx.act('accept_offer', 'S2', { role: 'customer', actorId: '2', answer: 'accept' });
    rows = fx.read('shipments');
    assert.equal(rows[1].status, 'delivery_time');
    assert.equal(rows[1].driver, 'M1');
    assert.equal(rows[1].deliveryPrice, 5000);
    const deliveryTime = future(24);
    const timed = await fx.act('delivery_time', 'S2', { role: 'customer', actorId: '2', answer: deliveryTime });
    rows = fx.read('shipments');
    assert.equal(rows[1].status, 'assigned');
    assert.equal(rows[1].deliveryTime, deliveryTime);
    assert.ok(rows[1].officePickupCode);
    assert.equal(rows[1].handoverCode, undefined);
    assert.ok(sentTo(timed, 'M1')[0].message.includes(`Koodhka xafiiska: *${rows[1].officePickupCode}*`));
    assert.ok(sentTo(timed, 'M1')[0].message.includes('Main office'));
    assert.ok(sentTo(timed, 'M1')[0].message.includes('5,000 SOS'));

    await assert.rejects(fx.act('driver_pickup', 'S2', { code: 'wrong' }), /Incorrect code/);
    await assert.rejects(fx.act('driver_pickup', 'S2', { code: pickupCode }), /Incorrect code/);
    assert.equal(fx.read('shipments')[1].status, 'assigned');
    const pickup = await fx.act('driver_pickup', 'S2', { code: rows[1].officePickupCode });
    rows = fx.read('shipments');
    assert.ok(rows[1].handoverCode);
    assert.notEqual(rows[1].handoverCode, rows[1].usedHandoverCodes[0]);
    assert.ok(sentTo(pickup, '2')[0].message.includes(`*${rows[1].handoverCode}*`));
    assert.ok(sentTo(pickup, '2')[0].message.includes('5,000 SOS'));

    await assert.rejects(fx.act('deliver', 'S2', { code: rows[1].handoverCode }), /Unknown action/);
    await assert.rejects(fx.act('driver_complete', 'S2', { role: 'driver', actorId: 'OTHER', code: rows[1].handoverCode }), /Only the assigned driver/);
    await assert.rejects(fx.act('driver_complete', 'S2', { role: 'driver', actorId: 'M1', code: 'wrong' }), /Incorrect code/);
    await assert.rejects(fx.act('driver_complete', 'S2', { role: 'driver', actorId: 'M1', code: rows[1].officePickupCode }), /Incorrect code/);
    await fx.act('driver_complete', 'S2', { role: 'driver', actorId: 'M1', code: rows[1].handoverCode });
    await assert.rejects(fx.act('driver_complete', 'S2', { role: 'driver', actorId: 'M1', code: rows[1].handoverCode }));
    await fx.act('rate_delivery', 'S2', { role: 'customer', actorId: '2', answer: '5' });
    await assert.rejects(fx.act('rate_delivery', 'S2', { role: 'customer', actorId: '2', answer: '4' }), /Rating is unavailable/);
    rows = fx.read('shipments');
    assert.equal(rows[0].status, 'collected');
    assert.equal(rows[1].status, 'delivered');
    assert.equal(fx.read('drivers').find((d: any) => d.id === 'M1').free, true);

    // Three wrong codes move the delivery to Problems.
    rows.push({ id: 'S4', customerId: '3', driver: 'M1', status: 'picked_up', fulfillment: 'delivery', paid: true, handoverCode: '9876' });
    fx.put('shipments', rows);
    fx.put('drivers', fx.read('drivers').map((d: any) => d.id === 'M1' ? { ...d, free: false } : d));
    for (let i = 0; i < 3; i++)
      await assert.rejects(fx.act('driver_complete', 'S4', { role: 'driver', actorId: 'M1', code: 'wrong' }), /Incorrect code|Three incorrect codes/);
    rows = fx.read('shipments');
    assert.equal(rows[3].status, 'code_problem');

    // Overdue reminders are sent once each.
    rows[2].notifiedAt = new Date(Date.now() - 25 * 3600000).toISOString();
    fx.put('shipments', rows);
    checkOverdue();
    rows = fx.read('shipments');
    assert.ok(rows[2].remindedAt);
    rows[2].remindedAt = new Date(Date.now() - 25 * 3600000).toISOString();
    fx.put('shipments', rows);
    checkOverdue();
    rows = fx.read('shipments');
    assert.ok(rows[2].staffAlertAt);
    const count = fx.read('activity').length;
    checkOverdue();
    assert.equal(fx.read('activity').length, count);

    // Cancelling an assigned delivery frees the driver and flags a refund; a picked-up one waits for return.
    rows = fx.read('shipments');
    rows.push({ id: 'BEFORE', customerId: '2', driver: 'M1', status: 'assigned', fulfillment: 'delivery', paid: true, shipment_fee_paid: true, officePickupCode: '4321' });
    fx.put('shipments', rows);
    fx.put('drivers', fx.read('drivers').map((d: any) => d.id === 'M1' ? { ...d, free: false } : d));
    const before = await fx.act('cancel_shipment', 'BEFORE', { reason: 'Customer request' });
    rows = fx.read('shipments');
    assert.equal(rows.at(-1).status, 'cancelled');
    assert.equal(rows.at(-1).refundNeeded, true);
    assert.equal(rows.at(-1).officePickupCode, undefined);
    assert.equal(fx.read('drivers').find((d: any) => d.id === 'M1').free, true);
    assert.ok(before.some(e => e.kind === 'staff' && e.detail.includes('Refund needed')));

    rows.push({ id: 'AFTER', customerId: '2', driver: 'M1', status: 'picked_up', fulfillment: 'delivery', paid: true, shipment_fee_paid: true, handoverCode: '5678' });
    fx.put('shipments', rows);
    fx.put('drivers', fx.read('drivers').map((d: any) => d.id === 'M1' ? { ...d, free: false } : d));
    await fx.act('cancel_shipment', 'AFTER', { reason: 'Return required' });
    rows = fx.read('shipments');
    assert.equal(rows.at(-1).status, 'return_pending');
    assert.equal(rows.at(-1).handoverCode, undefined);
    assert.equal(fx.read('drivers').find((d: any) => d.id === 'M1').free, false);
    await assert.rejects(fx.act('driver_complete', 'AFTER', { role: 'driver', actorId: 'M1', code: '5678' }), /Only the assigned driver|Handover code|Unknown action/);
    await fx.act('confirm_return', 'AFTER');
    assert.equal(fx.read('drivers').find((d: any) => d.id === 'M1').free, true);
  } finally { fx.done(); }
});

test('three free drivers are offered in turn by reject and timeout; time windows cannot overlap', async () => {
  const fx = sandbox('cargo-drivers-', {
    drivers: [
      { id: 'D1', name: 'Driver 1', phone: '0001', vehicle: 'Motorcycle', plate: 'M-1', maxKg: 10, free: true },
      { id: 'D2', name: 'Driver 2', phone: '0002', vehicle: 'Motorcycle', plate: 'M-2', maxKg: 10, free: true },
      { id: 'D3', name: 'Driver 3', phone: '0003', vehicle: 'Motorcycle', plate: 'M-3', maxKg: 10, free: true },
      { id: 'CAR', name: 'Car driver', phone: '0004', vehicle: 'Car', plate: 'C-1', maxKg: 100, free: true },
    ],
    shipments: [notifiedShipment()],
  });
  try {
    await fx.act('choice', 'S1', { answer: 'delivery' });
    for (const [current, next] of [['D1', 'D2'], ['D2', 'D3']]) {
      assert.equal(fx.read('shipments')[0].driver, current);
      const events = await fx.act('driver', 'S1', { role: 'driver', actorId: current, answer: 'reject' });
      const rows = fx.read('shipments');
      assert.equal(rows[0].status, 'offered');
      assert.equal(rows[0].driver, next);
      const customerOffer = sentTo(events, '1')[0];
      assert.ok(customerOffer.message.includes(`Darawalka: Driver ${next.slice(1)}`));
      assert.ok(customerOffer.message.includes('Wac darawalka oo ku heshiiya qiimaha.'));
      const drivers = fx.read('drivers');
      assert.equal(drivers.find((d: any) => d.id === current).free, true);
      assert.equal(drivers.find((d: any) => d.id === next).free, false);
    }
    assert.equal(fx.read('drivers').find((d: any) => d.id === 'CAR').free, true);
    assert.equal(fx.read('shipments')[0].driver, 'D3');

    // D3's agreement deadline expires: no motorcycle is left, so the shipment waits for a suitable driver.
    const expiry = Date.parse(fx.read('shipments')[0].offerExpiresAt);
    fx.check(expiry + 1);
    let s = fx.read('shipments')[0];
    assert.equal(s.status, 'waiting_driver');
    assert.equal(s.driver, null);
    assert.deepEqual(s.rejectedDrivers, ['D1', 'D2', 'D3']);
    assert.ok(fx.read('drivers').every((d: any) => d.free === true));

    // Give more time and switch to pickup: pickup is never automatic.
    const restarted = await fx.act('extend_time', 'S1');
    assert.ok(sent(restarted)[0].message.includes('Fadlan sug 2 daqiiqo'));
    const switched = await fx.act('switch_pickup', 'S1');
    s = fx.read('shipments')[0];
    assert.equal(s.fulfillment, 'pickup');
    assert.equal(s.status, 'handover');
    assert.equal(s.driver, undefined);
    assert.equal(s.deliveryTime, undefined);
    assert.equal(s.deliveryPrice, undefined);
    assert.ok(s.handoverCode);
    assert.ok(sent(switched)[0].message.includes('Road 1, Hargeisa'));
    assert.ok(fx.read('drivers').every((d: any) => d.free === true));
    await fx.act('collect', 'S1', { code: s.handoverCode });
    assert.equal(fx.read('shipments')[0].status, 'collected');

    // Time windows: a driver cannot get two overlapping jobs.
    const rows = [{ id: 'A', driver: 'D1', status: 'assigned', deliveryTime: future(24) }];
    assert.throws(() => checkDriverTime(rows, 'B', 'D1', future(24)), /Driver already has a job at that time/);
    assert.doesNotThrow(() => checkDriverTime(rows, 'B', 'D1', future(26)));
    assert.doesNotThrow(() => checkDriverTime(rows, 'B', 'D2', future(24)));
  } finally { fx.done(); }
});

test('no free suitable driver waits, then sends the exact message and moves to Problems; staff switch pickup can collect', async () => {
  const fx = sandbox('cargo-expiry-', {
    drivers: [
      { id: 'D1', name: 'Driver 1', phone: '0001', vehicle: 'Car', plate: 'C-1', maxKg: 50, free: true },
    ],
    shipments: [notifiedShipment({ shipment_fee_paid: false, delivery_fee_paid: false, paid: false })],
  });
  try {
    const waiting = await fx.act('choice', 'S1', { answer: 'delivery' });
    let s = fx.read('shipments')[0];
    assert.equal(s.status, 'waiting_driver');
    assert.equal(s.fulfillment, 'delivery');
    assert.equal(s.driver, null);
    assert.ok(sentTo(waiting, '1')[0].message.includes('Fadlan sug 2 daqiiqo'));
    assert.equal(fx.read('drivers')[0].free, true);

    fx.check(Date.parse(s.driverWaitUntil) + 1);
    s = fx.read('shipments')[0];
    assert.equal(s.status, 'driver_problem');
    assert.equal(s.fulfillment, 'delivery');
    assert.equal(s.driver, undefined);
    const problem = fx.read('activity').find((a: any) => a.action === 'driver_problem');
    assert.ok(problem);
    assert.equal(sentTo(problem.events, '1')[0].message, 'Darawal hadda ma helin. Shaqaalaha ayaa ku caawinaya.');
    assert.ok(problem.events.some((e: any) => e.kind === 'staff' && e.detail.includes('Problems')));

    // Staff switch to pickup: the shipment fee is collected at the office, no driver involved.
    const switched = await fx.act('switch_pickup', 'S1');
    s = fx.read('shipments')[0];
    assert.equal(s.fulfillment, 'pickup');
    assert.equal(s.status, 'pickup');
    assert.equal(s.driver, undefined);
    assert.equal(s.problemReason, undefined);
    assert.equal(s.delivery_fee_paid, false);
    assert.ok(sentTo(switched, '1')[0].message.includes('Ready for pickup'));
    const paid = await fx.act('paid', 'S1');
    s = fx.read('shipments')[0];
    assert.equal(s.status, 'handover');
    assert.equal(s.paid, true);
    assert.equal(s.shipment_fee_paid, true);
    assert.equal(s.delivery_fee_paid, false);
    assert.ok(s.handoverCode);
    assert.ok(sentTo(paid, '1')[0].message.includes('Xamuul: 15,000 SOS'));
    await fx.act('collect', 'S1', { code: s.handoverCode });
    assert.equal(fx.read('shipments')[0].status, 'collected');
  } finally { fx.done(); }
});
