import test from 'node:test';
import assert from 'node:assert/strict';
import { sandbox, notifiedShipment, future, sent, sentTo } from './helpers.ts';
import { getActivity } from '../agent/dashboard-actions.ts';
import { feeSummary } from '../agent/payments.ts';

test('delivery is already paid: driver enters a price, customer accepts, time and codes follow', async () => {
  const fx = sandbox('cargo-actions-', {
    shipments: [notifiedShipment({ shipment_fee_paid: false, delivery_fee_paid: false, paid: false })],
  });
  try {
    const legacy = fx.read('shipments')[0];
    const fees = feeSummary(legacy, [legacy]);
    assert.equal(fees.paid, true);
    assert.equal(fees.shipmentFeePaid, true);
    assert.equal(fees.deliveryFeePaid, true);

    const offered = await fx.act('choice', 'S1', { answer: 'delivery' });
    assert.equal(fx.read('shipments')[0].status, 'offered');
    assert.equal(fx.read('shipments')[0].driver, 'M1');
    assert.ok(sent(offered)[0].message.includes('Wac darawalka oo ku heshiiya qiimaha.'));

    await assert.rejects(
      fx.act('driver', 'S1', { answer: 'accept', role: 'driver', actorId: 'M1' }),
      /Only the customer can accept the offer/,
    );
    for (const action of ['paid', 'mark_payment_paid', 'payment_reminder', 'send_payment_reminder'])
      await assert.rejects(fx.act(action, 'S1'), /Delivery shipments are already paid; no payment step is needed/);
    assert.equal(fx.read('shipments')[0].status, 'offered');
    assert.equal(fx.read('shipments')[0].deliveryPrice, undefined);

    const priced = await fx.act('driver_price', 'S1', { role: 'driver', actorId: 'M1', answer: '6,500' });
    const offerToCustomer = sentTo(priced, '1')[0];
    assert.ok(offerToCustomer.message.includes('Darawalka Bile'));
    assert.ok(offerToCustomer.message.includes('6,500 SOS'));
    assert.ok(offerToCustomer.message.includes('Ma aqbashaa?'));
    assert.equal(fx.read('shipments')[0].status, 'offered');
    assert.equal(fx.read('shipments')[0].deliveryPrice, 6500);

    await assert.rejects(
      fx.act('accept_offer', 'S1', { role: 'customer', actorId: '2', answer: 'accept' }),
      /This offer is not for you/,
    );
    const accepted = await fx.act('accept_offer', 'S1', { role: 'customer', actorId: '1', answer: 'accept' });
    assert.ok(sentTo(accepted, 'M1')[0].message.includes('Macmiilku wuu aqbalay dalabka.'));
    assert.equal(fx.read('shipments')[0].status, 'delivery_time');
    assert.equal(fx.read('shipments')[0].deliveryPrice, 6500);

    const time = future(24);
    const timed = await fx.act('delivery_time', 'S1', { role: 'customer', actorId: '1', answer: time });
    const shipment = fx.read('shipments')[0];
    assert.equal(shipment.status, 'assigned');
    assert.equal(shipment.deliveryTime, time);
    assert.ok(shipment.officePickupCode);
    const officeMessage = sentTo(timed, 'M1')[0].message;
    assert.ok(officeMessage.includes('Xafiiska: Main office'));
    assert.ok(officeMessage.includes('Cinwaanka: Road 1, Hargeisa'));
    assert.ok(officeMessage.includes(`Koodhka xafiiska: *${shipment.officePickupCode}*`));
    assert.ok(officeMessage.includes('Qiimaha aad heshiiseen: 6,500 SOS'));
    assert.ok(sentTo(timed, '1')[0].message.includes('Qiimaha: 6,500 SOS'));
    assert.equal(getActivity().length, 4);
    assert.equal(fx.read('drivers').find((d: any) => d.id === 'M1').free, false);

    await assert.rejects(
      fx.act('driver', 'S1', { answer: 'accept', role: 'driver', actorId: 'M1' }),
      /No pending driver offer/,
    );
    await assert.rejects(
      fx.act('confirm_delivery', 'S1', { answer: 'yes' }),
      /Accept offer, Another driver and the delivery time step/,
    );
  } finally { fx.done(); }
});
