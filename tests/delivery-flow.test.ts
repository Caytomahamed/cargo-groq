import test from 'node:test';
import assert from 'node:assert/strict';
import { sandbox, notifiedShipment, future, sent, sentTo, defaultDrivers } from './helpers.ts';
import { findFreeSuitableDriver, isSuitableDriver, requiredVehicle, vehicleKind } from '../agent/driver-matching.ts';
import { setTimingSettings, timingSettings, offerDurations } from '../agent/offer-timing.ts';

const NO_DRIVER = 'Darawal hadda ma helin. Shaqaalaha ayaa ku caawinaya.';

test('driver matching uses a motorcycle up to 10 kg and a car with enough maxKg above 10 kg', async () => {
  assert.equal(vehicleKind('Motorcycle'), 'motorcycle');
  assert.equal(vehicleKind('motorbike'), 'motorcycle');
  assert.equal(vehicleKind('Car'), 'car');
  assert.equal(vehicleKind('Van'), 'car');
  assert.equal(vehicleKind('Bicycle'), null);
  assert.equal(requiredVehicle(10), 'motorcycle');
  assert.equal(requiredVehicle(10.01), 'car');
  assert.equal(isSuitableDriver({ vehicle: 'Motorcycle', maxKg: 10 }, 10), true);
  assert.equal(isSuitableDriver({ vehicle: 'Motorcycle', maxKg: 10 }, 10.1), false);
  assert.equal(isSuitableDriver({ vehicle: 'Car', maxKg: 100 }, 10), false);
  assert.equal(isSuitableDriver({ vehicle: 'Car', maxKg: 100 }, 10.1), true);
  assert.equal(isSuitableDriver({ vehicle: 'Car', maxKg: 15 }, 20), false);

  const drivers = [
    { id: 'M1', vehicle: 'Motorcycle', maxKg: 10, free: true },
    { id: 'SMALL', vehicle: 'Car', maxKg: 15, free: true },
    { id: 'BIG', vehicle: 'Car', maxKg: 100, free: true },
  ];
  assert.equal(findFreeSuitableDriver(drivers, 10)?.id, 'M1');
  assert.equal(findFreeSuitableDriver(drivers, 10.1)?.id, 'SMALL');
  assert.equal(findFreeSuitableDriver(drivers, 20)?.id, 'BIG');
  assert.equal(findFreeSuitableDriver(drivers, 20, ['BIG']), undefined);
  assert.equal(findFreeSuitableDriver(drivers.map(d => ({ ...d, free: false })), 20), undefined);

  const fx = sandbox('cargo-match-', {
    drivers: [
      { id: 'M1', name: 'Bile', phone: '0001', vehicle: 'Motorcycle', plate: 'M-1', maxKg: 10, free: true },
      { id: 'M2', name: 'Axmed', phone: '0002', vehicle: 'Motorcycle', plate: 'M-2', maxKg: 10, free: true },
      { id: 'SMALL', name: 'Small car', phone: '0003', vehicle: 'Car', plate: 'C-1', maxKg: 15, free: true },
      { id: 'BIG', name: 'Big car', phone: '0004', vehicle: 'Car', plate: 'C-2', maxKg: 100, free: true },
    ],
    shipments: [
      notifiedShipment({ id: 'S1', kg: 10, separateDelivery: true }),
      notifiedShipment({ id: 'S2', kg: 5, separateDelivery: true }),
      notifiedShipment({ id: 'S3', kg: 10.1, separateDelivery: true }),
      notifiedShipment({ id: 'S4', kg: 20, separateDelivery: true }),
      notifiedShipment({ id: 'S5', kg: 20, separateDelivery: true }),
    ],
  });
  try {
    await fx.act('choice', 'S1', { answer: 'delivery' });
    let rows = fx.read('shipments');
    assert.equal(rows[0].driver, 'M1');
    assert.equal(rows[0].status, 'offered');

    // A car is free, but 5 kg still needs a motorcycle.
    await fx.act('choice', 'S2', { answer: 'delivery' });
    rows = fx.read('shipments');
    assert.equal(rows[1].driver, 'M2');

    await fx.act('choice', 'S3', { answer: 'delivery' });
    rows = fx.read('shipments');
    assert.equal(rows[2].driver, 'SMALL');

    await fx.act('choice', 'S4', { answer: 'delivery' });
    rows = fx.read('shipments');
    assert.equal(rows[3].driver, 'BIG');

    // Every suitable car is now busy. Free motorcycles are not enough for 20 kg.
    const result = await fx.act('choice', 'S5', { answer: 'delivery' });
    rows = fx.read('shipments');
    assert.equal(rows[4].status, 'waiting_driver');
    assert.equal(rows[4].driver, null);
    assert.match(sent(result)[0].message, /Fadlan sug 2 daqiiqo/);
    assert.equal(fx.read('drivers').find((d: any) => d.id === 'SMALL').free, false);
    assert.equal(fx.read('drivers').find((d: any) => d.id === 'BIG').free, false);
  } finally { fx.done(); }
});

test('driver offer, agreed price, Accept offer, time, office code and delivery complete without payment', async () => {
  const fx = sandbox('cargo-delivery-happy-', { shipments: [notifiedShipment()] });
  const allEvents: any[] = [];
  try {
    const before = Date.now();
    const choice = await fx.act('choice', 'S1', { answer: 'delivery' });
    allEvents.push(...choice);
    const after = Date.now();
    const [customerOffer, driverOffer] = sent(choice);
    assert.equal(customerOffer.to, '1');
    assert.equal(driverOffer.to, 'M1');
    for (const part of ['Darawalka: Bile', 'Telefoon: 252636000001', 'Gaari: Motorcycle', 'Lambarka: M-1', 'Miisaanka ugu badan: 10 kg'])
      assert.ok(customerOffer.message.includes(part), part);
    assert.ok(customerOffer.message.includes('Wac darawalka oo ku heshiiya qiimaha.'));
    for (const part of ['Macmiilka: Nasriin', 'Telefoon: 252633148389', 'Goobta: North', 'Alaabta: Box', 'Miisaanka: 5 kg'])
      assert.ok(driverOffer.message.includes(part), part);
    assert.ok(driverOffer.message.includes('Fadlan qor qiimaha aad ku heshiiyay.'));

    let s = fx.read('shipments')[0];
    assert.equal(s.status, 'offered');
    assert.equal(s.driver, 'M1');
    assert.equal(s.fulfillment, 'delivery');
    const expiry = Date.parse(s.offerExpiresAt);
    assert.ok(expiry >= before + 120000 - 1000 && expiry <= after + 120000 + 1000);
    assert.equal(fx.read('drivers').find((d: any) => d.id === 'M1').free, false);

    await assert.rejects(fx.act('accept_offer', 'S1', { role: 'customer', actorId: '1', answer: 'accept' }),
      /Wait for the driver to enter an agreed price/);
    for (const bad of ['0', '-5', 'abc', '', 'Infinity'])
      await assert.rejects(fx.act('driver_price', 'S1', { role: 'driver', actorId: 'M1', answer: bad }), /Enter a valid agreed price/);
    await assert.rejects(fx.act('driver_price', 'S1', { role: 'customer', actorId: '1', answer: '5000' }), /no longer available/);
    await assert.rejects(fx.act('driver_price', 'S1', { role: 'driver', actorId: 'M2', answer: '5000' }), /no longer available/);

    const priced = await fx.act('driver_price', 'S1', { role: 'driver', actorId: 'M1', answer: '8,500' });
    allEvents.push(...priced);
    const [priceToCustomer, priceToDriver] = sent(priced);
    assert.ok(priceToCustomer.message.includes('Darawalka Bile'));
    assert.ok(priceToCustomer.message.includes('8,500 SOS'));
    assert.ok(priceToCustomer.message.includes('Ma aqbashaa?'));
    assert.ok(priceToDriver.message.includes('8,500 SOS'));
    assert.equal(priced.at(-1)?.kind, 'staff');
    assert.equal(fx.read('shipments')[0].deliveryPrice, 8500);
    assert.ok(fx.read('shipments')[0].driverPriceAt);

    await assert.rejects(fx.act('driver', 'S1', { role: 'driver', actorId: 'M1', answer: 'accept' }),
      /Only the customer can accept the offer/);
    await assert.rejects(fx.act('accept_offer', 'S1', { role: 'customer', actorId: '2', answer: 'accept' }),
      /This offer is not for you/);

    const accepted = await fx.act('accept_offer', 'S1', { role: 'customer', actorId: '1', answer: 'accept' });
    allEvents.push(...accepted);
    const [acceptCustomer, acceptDriver] = sent(accepted);
    assert.ok(acceptCustomer.message.includes('Fadlan dooro taariikhda iyo waqtiga gaarsiinta.'));
    assert.ok(acceptDriver.message.includes('Macmiilku wuu aqbalay dalabka.'));
    assert.ok(acceptDriver.message.includes('8,500 SOS'));
    s = fx.read('shipments')[0];
    assert.equal(s.status, 'delivery_time');
    assert.equal(s.driver, 'M1');
    assert.equal(s.deliveryPrice, 8500);
    assert.ok(s.acceptedOfferAt);
    assert.equal(s.offerExpiresAt, undefined);
    assert.equal(s.driverPriceAt, undefined);
    assert.equal(s.officePickupCode, undefined);
    assert.equal(fx.read('drivers').find((d: any) => d.id === 'M1').free, false);

    const time = future(24);
    await assert.rejects(fx.act('delivery_time', 'S1', { role: 'driver', actorId: 'M1', answer: time }),
      /Only the customer chooses/);
    await assert.rejects(fx.act('delivery_time', 'S1', { role: 'customer', actorId: '2', answer: time }),
      /This delivery is not for you/);
    await assert.rejects(fx.act('delivery_time', 'S1', { role: 'customer', actorId: '1', answer: future(-1) }),
      /Choose a future time/);

    const timed = await fx.act('delivery_time', 'S1', { role: 'customer', actorId: '1', answer: time });
    allEvents.push(...timed);
    const [timeToCustomer, officeToDriver] = sent(timed);
    assert.equal(timeToCustomer.to, '1');
    assert.equal(officeToDriver.to, 'M1');
    assert.ok(timeToCustomer.message.includes(`Waqtiga gaarsiinta: ${time}`));
    assert.ok(timeToCustomer.message.includes('Darawalka: Bile · 252636000001'));
    assert.ok(timeToCustomer.message.includes('Qiimaha: 8,500 SOS. Waxaad siinaysaa darawalka marka alaabta la gaarsiiyo.'));
    s = fx.read('shipments')[0];
    assert.equal(s.status, 'assigned');
    assert.equal(s.deliveryTime, time);
    assert.match(s.officePickupCode, /^\d{4}$/);
    for (const part of [
      'Xafiiska: Main office', 'Cinwaanka: Road 1, Hargeisa', 'Lambarka rarka: S1',
      `Koodhka xafiiska: *${s.officePickupCode}*`, `Waqtiga: ${time}`,
      'Qiimaha aad heshiiseen: 8,500 SOS. Macmiilka ayaa ku siinaya markaad alaabta gaarsiiso.',
      'Tag xafiiska weyn oo u sheeg koodhka.',
    ]) assert.ok(officeToDriver.message.includes(part), part);

    // Delivery has no payment step, including legacy payment actions.
    for (const action of ['paid', 'mark_payment_paid', 'payment_reminder', 'send_payment_reminder'])
      await assert.rejects(fx.act(action, 'S1'), /already paid|no payment step/);
    assert.equal(fx.read('shipments')[0].status, 'assigned');

    await assert.rejects(fx.act('driver_pickup', 'S1', { code: '0000' }), /Incorrect code \(1\/3\)/);
    const picked = await fx.act('driver_pickup', 'S1', { code: s.officePickupCode });
    allEvents.push(...picked);
    s = fx.read('shipments')[0];
    assert.equal(s.status, 'picked_up');
    assert.equal(s.officePickupCode, undefined);
    assert.match(s.handoverCode, /^\d{4}$/);
    assert.notEqual(s.handoverCode, s.usedHandoverCodes[0]);
    const pickupMessage = sent(picked)[0];
    assert.equal(pickupMessage.to, '1');
    for (const part of [
      'Darawalku wuu qaaday rarka. Lambarka: S1', `Koodhka wareejinta: *${s.handoverCode}*`,
      'Qiimaha darawalka: 8,500 SOS. Siin darawalka markaad alaabta hesho.',
    ]) assert.ok(pickupMessage.message.includes(part), part);

    await assert.rejects(fx.act('driver_complete', 'S1', { role: 'driver', actorId: 'M2', code: s.handoverCode }),
      /Only the assigned driver/);
    await assert.rejects(fx.act('driver_complete', 'S1', { role: 'driver', actorId: 'M1', code: '0000' }), /Incorrect code/);
    const delivered = await fx.act('driver_complete', 'S1', { role: 'driver', actorId: 'M1', code: s.handoverCode });
    allEvents.push(...delivered);
    const [deliveredCustomer, deliveredDriver] = sent(delivered);
    assert.ok(deliveredCustomer.message.includes('Rarka waa laguu keenay. Lambarka: S1. Fadlan qiimee 1 ilaa 5.'));
    assert.ok(deliveredDriver.message.includes('Delivered: S1. You are free.'));
    s = fx.read('shipments')[0];
    assert.equal(s.status, 'delivered');
    assert.equal(s.handoverCode, undefined);
    assert.equal(fx.read('drivers').find((d: any) => d.id === 'M1').free, true);
    assert.equal(fx.read('drivers').find((d: any) => d.id === 'M2').free, true);
    await fx.act('rate_delivery', 'S1', { role: 'customer', actorId: '1', answer: '5' });
    assert.equal(fx.read('shipments')[0].rating, 5);
    await assert.rejects(fx.act('rate_delivery', 'S1', { role: 'customer', actorId: '1', answer: '4' }), /Rating is unavailable/);

    const text = JSON.stringify(allEvents);
    assert.ok(!text.includes('Maan diri karo'));
    assert.ok(!text.includes('Ma bixiyay'));
    // No delivery message asks the customer to pay an office fee.
    for (const event of sent(allEvents).filter(e => e.to === '1'))
      assert.ok(!/bixi|lacagta|xamuul|gaadiid/i.test(event.message), event.message);
  } finally { fx.done(); }
});

test('Another driver, driver reject, timeout and waiting never offer a rejected driver twice', async () => {
  const fx = sandbox('cargo-rotate-', {
    drivers: [
      { id: 'M1', name: 'Bile', phone: '0001', vehicle: 'Motorcycle', plate: 'M-1', maxKg: 10, free: true },
      { id: 'M2', name: 'Axmed', phone: '0002', vehicle: 'Motorcycle', plate: 'M-2', maxKg: 10, free: true },
      { id: 'M3', name: 'Cumar', phone: '0003', vehicle: 'Motorcycle', plate: 'M-3', maxKg: 10, free: true },
      { id: 'CAR', name: 'Car driver', phone: '0004', vehicle: 'Car', plate: 'C-1', maxKg: 100, free: true },
    ],
    shipments: [notifiedShipment()],
  });
  try {
    await fx.act('choice', 'S1', { answer: 'delivery' });
    assert.equal(fx.read('shipments')[0].driver, 'M1');
    await assert.rejects(fx.act('another_driver', 'S1', { role: 'driver', actorId: 'M1', answer: 'another' }), /not for you/);

    const another = await fx.act('another_driver', 'S1', { role: 'customer', actorId: '1', answer: 'another' });
    let messages = sent(another);
    assert.equal(messages[0].to, 'M1');
    assert.ok(messages[0].message.includes('ma aqbalin'));
    assert.equal(messages[1].to, '1');
    assert.ok(messages[1].message.includes('Darawalka: Axmed'));
    assert.ok(messages[1].message.includes('Wac darawalka oo ku heshiiya qiimaha.'));
    assert.equal(messages[2].to, 'M2');
    let rows = fx.read('shipments');
    assert.equal(rows[0].status, 'offered');
    assert.equal(rows[0].driver, 'M2');
    assert.deepEqual(rows[0].rejectedDrivers, ['M1']);
    assert.equal(fx.read('drivers').find((d: any) => d.id === 'M1').free, true);
    assert.equal(fx.read('drivers').find((d: any) => d.id === 'M2').free, false);
    await assert.rejects(fx.act('driver_price', 'S1', { role: 'driver', actorId: 'M1', answer: '4000' }), /no longer available/);

    const rejected = await fx.act('driver', 'S1', { role: 'driver', actorId: 'M2', answer: 'reject' });
    messages = sent(rejected);
    assert.equal(messages[0].to, '1');
    assert.ok(messages[0].message.includes('Darawalka: Cumar'));
    assert.equal(messages[1].to, 'M3');
    rows = fx.read('shipments');
    assert.equal(rows[0].driver, 'M3');
    assert.equal(rows[0].status, 'offered');
    assert.deepEqual(rows[0].rejectedDrivers, ['M1', 'M2']);
    assert.equal(fx.read('drivers').find((d: any) => d.id === 'M2').free, true);

    const noneLeft = await fx.act('another_driver', 'S1', { role: 'customer', actorId: '1', answer: 'another' });
    messages = sent(noneLeft);
    assert.equal(messages[0].to, 'M3');
    assert.equal(messages[1].to, '1');
    assert.match(messages[1].message, /Darawal hadda ma bannaana\. Fadlan sug 2 daqiiqo/);
    rows = fx.read('shipments');
    assert.equal(rows[0].status, 'waiting_driver');
    assert.equal(rows[0].driver, null);
    assert.deepEqual(rows[0].rejectedDrivers, ['M1', 'M2', 'M3']);
    const waitUntil = Date.parse(rows[0].driverWaitUntil);
    assert.ok(waitUntil > Date.now());
    assert.ok(fx.read('drivers').filter((d: any) => d.id !== 'CAR').every((d: any) => d.free === true));

    // Free motorcycles exist, but all three were already rejected.
    fx.check(Date.now());
    assert.equal(fx.read('shipments')[0].status, 'waiting_driver');
    assert.equal(fx.read('shipments')[0].driver, null);
    assert.equal(fx.read('drivers').find((d: any) => d.id === 'CAR').free, true);

    fx.check(waitUntil + 1);
    rows = fx.read('shipments');
    assert.equal(rows[0].status, 'driver_problem');
    assert.equal(rows[0].fulfillment, 'delivery');
    const problem = fx.read('activity').find((a: any) => a.action === 'driver_problem');
    assert.ok(problem);
    assert.equal(sent(problem.events).find((e: any) => e.to === '1')?.message, NO_DRIVER);
    assert.ok(problem.events.some((e: any) => e.kind === 'staff' && e.detail.includes('Problems')));
    assert.equal(fx.read('drivers').find((d: any) => d.id === 'CAR').free, true);
  } finally { fx.done(); }
});

test('driver agreement timeout frees the driver, clears the old price and offers the next driver', async () => {
  const fx = sandbox('cargo-timeout-', {
    shipments: [notifiedShipment()],
  });
  try {
    await fx.act('choice', 'S1', { answer: 'delivery' });
    await fx.act('driver_price', 'S1', { role: 'driver', actorId: 'M1', answer: '7000' });
    const firstExpiry = Date.parse(fx.read('shipments')[0].offerExpiresAt);
    fx.check(firstExpiry + 1);
    let s = fx.read('shipments')[0];
    assert.equal(s.status, 'offered');
    assert.equal(s.driver, 'M2');
    assert.equal(s.deliveryPrice, undefined);
    assert.equal(s.driverPriceAt, undefined);
    assert.deepEqual(s.rejectedDrivers, ['M1']);
    assert.equal(Date.parse(s.offerExpiresAt), firstExpiry + 1 + 120000);
    let drivers = fx.read('drivers');
    assert.equal(drivers.find((d: any) => d.id === 'M1').free, true);
    assert.equal(drivers.find((d: any) => d.id === 'M2').free, false);
    const timeout = fx.read('activity').find((a: any) => a.action === 'driver_timeout');
    assert.ok(timeout);
    assert.equal(sent(timeout.events)[0].to, 'M1');
    assert.ok(sent(timeout.events)[0].message.includes('Offer expired: S1.'));
    assert.ok(sent(timeout.events)[1].message.includes('Darawalka: Axmed'));
    await assert.rejects(fx.act('driver_price', 'S1', { role: 'driver', actorId: 'M1', answer: '7000' }), /no longer available/);

    // Expire the second offer too: only a car is free and the shipment is 5 kg.
    const secondExpiry = Date.parse(s.offerExpiresAt);
    fx.check(secondExpiry + 1);
    s = fx.read('shipments')[0];
    assert.equal(s.status, 'waiting_driver');
    assert.equal(s.driver, null);
    assert.equal(s.deliveryPrice, undefined);
    assert.deepEqual(s.rejectedDrivers, ['M1', 'M2']);
    drivers = fx.read('drivers');
    assert.ok(drivers.filter((d: any) => d.id !== 'C1').every((d: any) => d.free === true));
    assert.equal(drivers.find((d: any) => d.id === 'C1').free, true);
    const secondTimeout = fx.read('activity').find((a: any) => a.action === 'driver_timeout');
    const waiting = sent(secondTimeout.events).find((m: any) => m.to === '1');
    assert.ok(waiting?.message);
    assert.match(waiting!.message, /Fadlan sug 2 daqiiqo/);
  } finally { fx.done(); }
});

test('waiting offers a driver who becomes free, otherwise moves to Problems after the limit', async () => {
  const waitSeed = {
    drivers: [{ id: 'M1', name: 'Bile', phone: '0001', vehicle: 'Motorcycle', plate: 'M-1', maxKg: 10, free: false }],
    shipments: [notifiedShipment()],
  };
  const a = sandbox('cargo-wait-free-', waitSeed);
  try {
    const wait = await a.act('choice', 'S1', { answer: 'delivery' });
    assert.match(sent(wait)[0].message, /Fadlan sug 2 daqiiqo/);
    let s = a.read('shipments')[0];
    assert.equal(s.status, 'waiting_driver');
    assert.equal(Date.parse(s.driverWaitUntil) - Date.parse(s.driverWaitSince), 120000);
    const drivers: any[] = a.read('drivers');
    drivers[0].free = true;
    a.put('drivers', drivers);

    a.check(Date.now());
    s = a.read('shipments')[0];
    assert.equal(s.status, 'offered');
    assert.equal(s.driver, 'M1');
    assert.equal(s.driverWaitSince, undefined);
    assert.equal(s.driverWaitUntil, undefined);
    assert.equal(a.read('drivers')[0].free, false);
    const offer = a.read('activity').find((entry: any) => entry.action === 'driver_offer');
    assert.ok(offer);
    const msgs = sent(offer.events);
    assert.ok(msgs[0].message.includes('Wac darawalka oo ku heshiiya qiimaha.'));
    assert.equal(msgs[1].to, 'M1');
  } finally { a.done(); }

  const b = sandbox('cargo-wait-problem-', waitSeed);
  try {
    await b.act('choice', 'S1', { answer: 'delivery' });
    const s = b.read('shipments')[0];
    const until = Date.parse(s.driverWaitUntil);
    b.check(until + 1);
    const failed = b.read('shipments')[0];
    assert.equal(failed.status, 'driver_problem');
    assert.equal(failed.fulfillment, 'delivery');
    assert.equal(failed.driver, undefined);
    assert.equal(failed.handoverCode, undefined);
    assert.equal(failed.problemStep, 'driver search');
    assert.ok(failed.problemReason);
    const entries = b.read('activity');
    const entry = entries.find((e: any) => e.action === 'driver_problem');
    assert.ok(entry);
    assert.equal(sent(entry.events).find((m: any) => m.to === '1')?.message, NO_DRIVER);
    assert.ok(entry.events.some((e: any) => e.kind === 'staff' && e.detail.includes('Problems')));
    const count = entries.length;
    b.check(until + 5000);
    assert.equal(b.read('activity').length, count);
  } finally { b.done(); }

  const c = sandbox('cargo-wait-other-', {
    drivers: [{ id: 'M1', name: 'Bile', phone: '0001', vehicle: 'Motorcycle', plate: 'M-1', maxKg: 10, free: true }],
    shipments: [
      notifiedShipment({ id: 'S1' }),
      notifiedShipment({ id: 'S2', customerId: '2' }),
    ],
  });
  try {
    await c.act('choice', 'S2', { answer: 'delivery' });
    await c.act('choice', 'S1', { answer: 'delivery' });
    assert.equal(c.read('shipments')[0].status, 'waiting_driver');
    assert.equal(c.read('shipments')[1].driver, 'M1');
    const freed = await c.act('driver', 'S2', { role: 'driver', actorId: 'M1', answer: 'reject' });
    assert.ok(freed);
    const rows = c.read('shipments');
    assert.equal(rows[0].status, 'offered');
    assert.equal(rows[0].driver, 'M1');
    assert.equal(rows[1].status, 'waiting_driver');
    assert.equal(rows[1].driver, null);
    assert.equal(c.read('drivers')[0].free, false);
    const offer = c.read('activity').filter((e: any) => e.action === 'driver_offer' && e.id === 'S1');
    assert.ok(offer.length);
    assert.ok(sent(offer[0].events)[0].message.includes('Darawalka: Bile'));
  } finally { c.done(); }
});

test('staff can assign a suitable driver, including overriding a pending offer or Problems', async () => {
  const fx = sandbox('cargo-staff-assign-', { shipments: [notifiedShipment()] });
  try {
    await fx.act('choice', 'S1', { answer: 'delivery' });
    await assert.rejects(fx.act('staff_assign_driver', 'S1', { driverId: 'C1' }),
      /Choose a suitable motorcycle driver for 5 kg/);
    const assigned = await fx.act('staff_assign_driver', 'S1', { driverId: 'M2', price: '6,500' });
    const msgs = sent(assigned);
    assert.equal(msgs[0].to, '1');
    assert.ok(msgs[0].message.includes('Darawalka: Axmed'));
    assert.ok(msgs[0].message.includes('Fadlan dooro taariikhda iyo waqtiga gaarsiinta.'));
    assert.equal(msgs[1].to, 'M2');
    for (const part of ['Macmiilka: Nasriin', 'Goobta: North', 'Alaabta: Box', 'Miisaanka: 5 kg'])
      assert.ok(msgs[1].message.includes(part), part);
    assert.ok(assigned.some(e => e.kind === 'staff'));
    const s = fx.read('shipments')[0];
    assert.equal(s.status, 'delivery_time');
    assert.equal(s.driver, 'M2');
    assert.equal(s.deliveryPrice, 6500);
    assert.equal(s.staffAssigned, true);
    assert.deepEqual(s.rejectedDrivers, ['M1']);
    assert.equal(fx.read('drivers').find((d: any) => d.id === 'M1').free, true);
    assert.equal(fx.read('drivers').find((d: any) => d.id === 'M2').free, false);

    const time = future(12);
    const timed = await fx.act('delivery_time', 'S1', { role: 'customer', actorId: '1', answer: time });
    const driverMessage = sent(timed).find((m: any) => m.to === 'M2')?.message;
    assert.ok(driverMessage?.includes('Xafiiska: Main office'));
    assert.ok(driverMessage?.includes('Koodhka xafiiska: *'));
    assert.ok(driverMessage?.includes('Qiimaha aad heshiiseen: 6,500 SOS'));
  } finally { fx.done(); }

  const heavy = sandbox('cargo-staff-problem-', {
    drivers: [
      { id: 'SMALL', name: 'Small car', phone: '0001', vehicle: 'Car', plate: 'C-1', maxKg: 15, free: true },
      { id: 'BIG', name: 'Big car', phone: '0002', vehicle: 'Car', plate: 'C-2', maxKg: 100, free: false },
    ],
    shipments: [notifiedShipment({ kg: 20 })],
  });
  try {
    await heavy.act('choice', 'S1', { answer: 'delivery' });
    const waiting = heavy.read('shipments')[0];
    heavy.check(Date.parse(waiting.driverWaitUntil) + 1);
    assert.equal(heavy.read('shipments')[0].status, 'driver_problem');

    const drivers: any[] = heavy.read('drivers');
    drivers[1].free = true;
    heavy.put('drivers', drivers);
    await assert.rejects(heavy.act('staff_assign_driver', 'S1', { driverId: 'SMALL' }),
      /Choose a suitable car driver for 20 kg/);
    const assigned = await heavy.act('staff_assign_driver', 'S1', { driverId: 'BIG', price: 12000 });
    assert.ok(sent(assigned)[0].message.includes('Darawalka: Big car'));
    const s = heavy.read('shipments')[0];
    assert.equal(s.status, 'delivery_time');
    assert.equal(s.driver, 'BIG');
    assert.equal(s.deliveryPrice, 12000);
    assert.equal(s.staffAssigned, true);
    assert.equal(s.problemReason, undefined);
    assert.equal(s.driverWaitUntil, undefined);
    assert.equal(s.rejectedDrivers, undefined);
    assert.equal(heavy.read('drivers').find((d: any) => d.id === 'BIG').free, false);

    const busy = sandbox('cargo-staff-busy-', {
      drivers: [
        { id: 'M1', name: 'Busy', phone: '0001', vehicle: 'Motorcycle', plate: 'M-1', maxKg: 10, free: false },
      ],
      shipments: [notifiedShipment({ status: 'driver_problem' })],
    });
    try {
      await assert.rejects(busy.act('staff_assign_driver', 'S1', { driverId: 'M1' }),
        /Choose an available suitable driver/);
    } finally { busy.done(); }
  } finally { heavy.done(); }
});

test('staff can give more time to an offer, waiting driver window or Problems shipment', async () => {
  const offer = sandbox('cargo-extend-offer-', { shipments: [notifiedShipment()] });
  try {
    await offer.act('choice', 'S1', { answer: 'delivery' });
    const before = Date.parse(offer.read('shipments')[0].offerExpiresAt);
    const extended = await offer.act('extend_time', 'S1');
    let s = offer.read('shipments')[0];
    assert.equal(Date.parse(s.offerExpiresAt), before + 120000);
    assert.equal(s.status, 'offered');
    assert.equal(s.driver, 'M1');
    assert.ok(sent(extended)[0].message.includes('Waqtiga heshiiska darawalka waa la dheereeyay.'));
    assert.ok(extended.some(e => e.kind === 'staff'));

    setTimingSettings({ offerMinutes: 0.5 });
    const shorter = Date.parse(s.offerExpiresAt);
    await offer.act('extend_time', 'S1');
    s = offer.read('shipments')[0];
    assert.equal(Date.parse(s.offerExpiresAt), shorter + 30000);
    assert.equal(offer.read('drivers').find((d: any) => d.id === 'M1').free, false);
  } finally { offer.done(); }

  const wait = sandbox('cargo-extend-wait-', {
    drivers: [{ id: 'SMALL', name: 'Small car', phone: '0001', vehicle: 'Car', plate: 'C-1', maxKg: 15, free: true }],
    shipments: [notifiedShipment({ kg: 20 })],
  });
  try {
    await wait.act('choice', 'S1', { answer: 'delivery' });
    let s = wait.read('shipments')[0];
    assert.equal(s.status, 'waiting_driver');
    const waitUntil = Date.parse(s.driverWaitUntil);
    const extended = await wait.act('extend_time', 'S1');
    s = wait.read('shipments')[0];
    assert.equal(Date.parse(s.driverWaitUntil), waitUntil + 120000);
    assert.equal(s.status, 'waiting_driver');
    assert.match(sent(extended)[0].message, /Waqtiga sugitaanka waa la dheereeyay.*2 daqiiqo/);

    setTimingSettings({ waitingMinutes: 1 });
    const secondWait = Date.parse(s.driverWaitUntil);
    await wait.act('extend_time', 'S1');
    s = wait.read('shipments')[0];
    assert.equal(Date.parse(s.driverWaitUntil), secondWait + 60000);
    assert.match(sent(wait.read('activity')[0].events)[0].message, /1 daqiiqo/);

    wait.check(Date.parse(s.driverWaitUntil) + 1);
    s = wait.read('shipments')[0];
    assert.equal(s.status, 'driver_problem');
    const beforeProblem = Date.now();
    const restarted = await wait.act('extend_time', 'S1');
    s = wait.read('shipments')[0];
    assert.equal(s.status, 'waiting_driver');
    assert.equal(s.problemReason, undefined);
    assert.equal(s.problemStep, undefined);
    assert.equal(s.driver, null);
    const restartedMs = Date.parse(s.driverWaitUntil) - beforeProblem;
    assert.ok(restartedMs >= 59000 && restartedMs <= 62000);
    assert.match(sent(restarted)[0].message, /Fadlan sug 1 daqiiqo/);
    assert.ok(restarted.some(e => e.kind === 'staff'));

    s = wait.read('shipments')[0];
    wait.put('shipments', [{ ...s, status: 'assigned', driver: 'M1' }]);
    await assert.rejects(wait.act('extend_time', 'S1'), /no active driver timer/);
  } finally { wait.done(); }
});

test('staff can switch a delivery to pickup, freeing the driver and issuing the pickup code', async () => {
  const fx = sandbox('cargo-switch-pickup-', {
    drivers: [{ id: 'M1', name: 'Bile', phone: '0001', vehicle: 'Motorcycle', plate: 'M-1', maxKg: 10, free: true }],
    shipments: [notifiedShipment()],
  });
  try {
    await fx.act('choice', 'S1', { answer: 'delivery' });
    assert.equal(fx.read('drivers')[0].free, false);
    const switched = await fx.act('switch_pickup', 'S1');
    let s = fx.read('shipments')[0];
    assert.equal(s.fulfillment, 'pickup');
    assert.equal(s.status, 'handover');
    assert.equal(s.driver, undefined);
    assert.equal(s.deliveryTime, undefined);
    assert.equal(s.deliveryPrice, undefined);
    assert.equal(s.paid, true);
    assert.equal(s.shipment_fee_paid, true);
    assert.equal(s.delivery_fee_paid, false);
    assert.match(s.handoverCode, /^\d{4}$/);
    assert.equal(fx.read('drivers')[0].free, true);
    const message = sent(switched)[0];
    assert.equal(message.to, '1');
    for (const part of ['Ready for pickup', 'Main office', 'Road 1, Hargeisa', 'Lambarka rarka: S1', `Koodhka wareejinta: *${s.handoverCode}*`])
      assert.ok(message.message.includes(part), part);
    assert.ok(!message.message.includes('Gaadiid'));
    const dispatch = await fx.act('dispatch', 'S1');
    assert.ok(dispatch[0].detail.includes('Pickup shipment. No driver is assigned.'));
    await assert.rejects(fx.act('retry_driver', 'S1'), /Pickup shipments never have a driver/);
    await fx.act('collect', 'S1', { code: s.handoverCode });
    assert.equal(fx.read('shipments')[0].status, 'collected');
  } finally { fx.done(); }

  const problem = sandbox('cargo-switch-problem-', {
    drivers: [],
    shipments: [notifiedShipment({ kg: 20 })],
  });
  try {
    await problem.act('choice', 'S1', { answer: 'delivery' });
    problem.check(Date.parse(problem.read('shipments')[0].driverWaitUntil) + 1);
    assert.equal(problem.read('shipments')[0].status, 'driver_problem');
    await problem.act('switch_pickup', 'S1');
    const s = problem.read('shipments')[0];
    assert.equal(s.fulfillment, 'pickup');
    assert.equal(s.status, 'handover');
    assert.equal(s.problemReason, undefined);
    assert.ok(s.handoverCode);
  } finally { problem.done(); }
});

test('both timing limits default to 2 minutes, persist through the settings API and drive timers', async () => {
  const fx = sandbox('cargo-timing-', {
    settings: {},
    drivers: [{ id: 'M1', name: 'Bile', phone: '0001', vehicle: 'Motorcycle', plate: 'M-1', maxKg: 10, free: true }],
    shipments: [notifiedShipment()],
  });
  try {
    assert.deepEqual(timingSettings(), { offerMinutes: 2, waitingMinutes: 2 });
    assert.deepEqual(offerDurations(), { offer: 120000, waiting: 120000 });
    assert.throws(() => setTimingSettings({ offerMinutes: 0 }), /Driver agreement time/);
    assert.throws(() => setTimingSettings({ waitingMinutes: -1 }), /No-driver waiting time/);
    assert.throws(() => setTimingSettings({ offerMinutes: 'abc' }), /Driver agreement time/);
    assert.throws(() => setTimingSettings({ waitingMinutes: 1441 }), /No-driver waiting time/);

    const { GET, POST } = await import('../app/api/settings/route.ts');
    const saved = await POST(new Request('http://localhost/api/settings', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ offerMinutes: 0.5, waitingMinutes: 1.5 }),
    }));
    assert.equal(saved.status, 200);
    assert.deepEqual(await saved.json(), { offerMinutes: 0.5, waitingMinutes: 1.5 });
    assert.deepEqual(await (await GET()).json(), { offerMinutes: 0.5, waitingMinutes: 1.5 });
    const invalid = await POST(new Request('http://localhost/api/settings', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ offerMinutes: 0, waitingMinutes: 2 }),
    }));
    assert.equal(invalid.status, 400);
    assert.deepEqual(timingSettings(), { offerMinutes: 0.5, waitingMinutes: 1.5 });
    assert.deepEqual(offerDurations(), { offer: 30000, waiting: 90000 });
    assert.deepEqual(setTimingSettings({ offerMinutes: 3 }), { offerMinutes: 3, waitingMinutes: 1.5 });

    setTimingSettings({ offerMinutes: 0.5, waitingMinutes: 1.5 });
    const started = Date.now();
    await fx.act('choice', 'S1', { answer: 'delivery' });
    let s = fx.read('shipments')[0];
    const offerMs = Date.parse(s.offerExpiresAt) - started;
    assert.ok(offerMs >= 29000 && offerMs <= 32000, String(offerMs));

    // S1 holds the only motorcycle, so S2 waits with the saved waiting limit.
    fx.put('shipments', [...fx.read('shipments'), notifiedShipment({ id: 'S2', kg: 5 })]);
    const waiting = await fx.act('choice', 'S2', { answer: 'delivery' });
    s = fx.read('shipments')[1];
    assert.equal(s.status, 'waiting_driver');
    assert.equal(Date.parse(s.driverWaitUntil) - Date.parse(s.driverWaitSince), 90000);
    assert.match(sent(waiting)[0].message, /Fadlan sug 1\.5 daqiiqo/);
  } finally { fx.done(); }
});

test('legacy time and payment actions are rejected while the new flow is active', async () => {
  const fx = sandbox('cargo-legacy-actions-', { shipments: [notifiedShipment()] });
  try {
    await fx.act('choice', 'S1', { answer: 'delivery' });
    await fx.act('driver_price', 'S1', { role: 'driver', actorId: 'M1', answer: '5000' });
    for (const action of ['confirm_delivery', 'reschedule', 'time_suggest', 'time_accept', 'staff_time'])
      await assert.rejects(fx.act(action, 'S1', { answer: 'yes' }), /now uses Accept offer, Another driver and the delivery time step/);
    assert.equal(fx.read('shipments')[0].status, 'offered');
    assert.equal(fx.read('shipments')[0].deliveryPrice, 5000);
    await assert.rejects(fx.act('driver', 'S1', { role: 'driver', actorId: 'M1', answer: 'accept' }), /Only the customer/);
    assert.equal(fx.read('shipments')[0].status, 'offered');
  } finally { fx.done(); }
});
