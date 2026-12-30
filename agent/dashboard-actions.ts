import { load, save } from './memory/store.ts';
import { runAgent, type LoopEvent } from './loop.ts';
import { shipmentKey, changeShipment, shipmentStage } from './shipments.ts';
import { randomInt } from 'node:crypto';
import { futureTime, checkDriverTime } from './delivery-agreement.ts';
import { offerDurations } from './offer-timing.ts';
import { deliveryLabel, deliveryLoad, reserveCombined, resolveCombined, syncCombinedOutcome } from './combined-delivery.ts';
import { isPickup, isShipmentFeePaid, shipmentFee, formatAmount } from './payments.ts';
import { findFreeSuitableDriver, isSuitableDriver, requiredVehicle } from './driver-matching.ts';

const ACTIVE_OFFER = 'offered';
const WAITING_DRIVER = 'waiting_driver';
const DRIVER_PROBLEM = 'driver_problem';
const NO_DRIVER_MESSAGE = 'Darawal hadda ma helin. Shaqaalaha ayaa ku caawinaya.';

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}
function messageEvent(to: string, message: string): LoopEvent {
  return { step: 0, kind: 'send_message', detail: JSON.stringify({ to, message }) };
}
function recordActivity(id: string, action: string, events: LoopEvent[], message?: string) {
  const log = activity();
  log.unshift({ id, action, ...(message ? { message } : {}), time: new Date().toISOString(), events });
  save('activity.json', log.slice(0, 200));
}
function waitLabel(minutes: number) { return String(Number(minutes.toFixed(2))); }
function clearOfferFields(s: any) {
  for (const field of ['deliveryPrice','driverPriceAt','offerAcceptedAt','offerExpiresAt','staffAssigned']) delete s[field];
}
function clearWaitFields(s: any) {
  for (const field of ['driverWaitSince','driverWaitUntil']) delete s[field];
}
function clearProblemFields(s: any) {
  for (const field of ['problemReason','problemStep']) delete s[field];
}
function mainOffice() {
  const office = load('locations.json').find((l: any) => l.type === 'office' && String(l.name ?? '').trim().toLowerCase() === 'main office');
  if (!office) throw new Error('Main office is missing');
  if (!office.address || !String(office.address).trim()) throw new Error('Add the main office address first');
  return office;
}
function driverCard(driver: any) {
  return [
    `Darawalka: ${driver.name}`,
    `Telefoon: ${driver.phone ?? '—'}`,
    `Gaari: ${driver.vehicle ?? '—'}`,
    `Lambarka: ${driver.plate ?? '—'}`,
    `Miisaanka ugu badan: ${driver.maxKg} kg`,
  ].join('\n');
}
function driverBrief(s: any, rows: any[], customer: any) {
  const info = deliveryLoad(s, rows);
  const items = info.items.length > 1
    ? `Alaabta:\n${info.items.map(r => `- ${shipmentKey(r)} · ${r.item} · ${r.kg} kg`).join('\n')}\nMiisaanka: ${info.kg} kg`
    : `Alaabta: ${s.item}\nMiisaanka: ${s.kg} kg`;
  return `Macmiilka: ${customer?.name ?? '—'}\nTelefoon: ${customer?.phone ?? '—'}\nGoobta: ${customer?.area ?? '—'}\n${items}`;
}
function parsePrice(value: unknown) {
  if (typeof value === 'number') {
    if (Number.isFinite(value) && value > 0) return value;
    throw new Error('Enter a valid agreed price');
  }
  if (typeof value === 'string' && value.trim()) {
    const n = Number(value.replace(/,/g, '').trim());
    if (Number.isFinite(n) && n > 0) return n;
  }
  throw new Error('Enter a valid agreed price');
}

function paymentReminderMessage(s: any) {
  return `Fadlan bixi lacagta rarka ${shipmentKey(s)}: Xamuul ${formatAmount(shipmentFee(s))} SOS.`;
}
// Pickup still collects the shipment fee at the office. Delivery shipments are already paid.
function pickupStatus(s: any) {
  if (isShipmentFeePaid(s)) { s.paid = true; s.delivery_fee_paid = false; return 'handover'; }
  s.paid = false; s.delivery_fee_paid = false; return 'pickup';
}
function waitForDriver(id: string, now: number): LoopEvent[] {
  const rows = load('shipments.json'), row = rows.find((s: any) => shipmentKey(s) === id);
  if (!row) throw new Error('Shipment not found');
  const duration = offerDurations().waiting;
  clearOfferFields(row); clearProblemFields(row);
  delete row.driver;
  delete row.deliveryTime; delete row.proposedDeliveryTime; delete row.agreement; delete row.deliveryConfirmed;
  changeShipment(row, {
    status: WAITING_DRIVER, driver: null, offerExpiresAt: null,
    driverWaitSince: new Date(now).toISOString(), driverWaitUntil: new Date(now + duration).toISOString(),
  }, 'No free suitable driver; waiting for one to become free');
  save('shipments.json', rows);
  const minutes = waitLabel(duration / 60000);
  return [messageEvent(row.customerId, `Darawal hadda ma bannaana. Fadlan sug ${minutes} daqiiqo, haddii uu soo baxo waan ku soo ogeysiin doonaa.`)];
}
function pickupMessage(id: string, s: any): LoopEvent[] {
  const location = load('locations.json').find((l: any) => l.id === s.locationId);
  if (location && !s.handoverCode) {
    const rows = load('shipments.json'), row = rows.find((r: any) => shipmentKey(r) === id);
    s.handoverCode = newHandoverCode(); row.handoverCode = s.handoverCode; save('shipments.json', rows);
  }
  return location ? [messageEvent(s.customerId, `Soo qaadashada rarka ${s.item}\nXaaladda: Ready for pickup\nGoobta: ${location.name}\nCinwaanka: ${location.address || 'Fadlan la xiriir shaqaalaha.'}\nSaacadaha: ${location.hours}\nXamuul: ${formatAmount(shipmentFee(s))} SOS\nLambarka rarka: ${id}\nKoodhka wareejinta: *${s.handoverCode}*\nMarka aad rarka qaadanayso, koodhka sii shaqaalaha xafiiska.`)]
    : [{ step: 0, kind: 'staff', detail: 'Collection location missing' }];
}
function newHandoverCode(excluded: string[] = []) {
  const used = new Set([...excluded, ...(load('shipments.json') as any[]).flatMap(s => [s.handoverCode, s.officePickupCode, ...(s.usedHandoverCodes ?? [])]).filter(Boolean)]);
  if (used.size >= 9000) throw new Error('No handover codes available');
  let code: string;
  do { code = String(randomInt(1000,10000)); } while (used.has(code));
  return code;
}
function issueHandover(s: any) {
  s.handoverCode ??= newHandoverCode();
  return messageEvent(s.customerId, `Soo qaadashada rarka ${s.item}\nXaaladda: Ready for pickup\nXamuul: ${formatAmount(shipmentFee(s))} SOS\nLambarka rarka: ${shipmentKey(s)}\nKoodhka wareejinta: *${s.handoverCode}*. Fadlan koodhkan sii shaqaalaha xafiiska markaad rarka qaadanayso.`);
}
function issueOfficeCode(s: any, rows: any[]): LoopEvent[] {
  const office = mainOffice();
  s.officePickupCode ??= newHandoverCode();
  const reference = s.combinedShipmentIds ? `${s.deliveryId ?? 'Delivery'} (${s.combinedShipmentIds.join(', ')})` : shipmentKey(s);
  const priceLine = Number(s.deliveryPrice) > 0
    ? `\nQiimaha aad heshiiseen: ${formatAmount(s.deliveryPrice)} SOS. Macmiilka ayaa ku siinaya markaad alaabta gaarsiiso.` : '';
  return [messageEvent(s.driver, `${s.combinedShipmentIds ? deliveryLabel(s, rows) + '\n' : ''}Xafiiska: ${office.name}\nCinwaanka: ${office.address}\nLambarka rarka: ${reference}\nKoodhka xafiiska: *${s.officePickupCode}*${s.deliveryTime ? `\nWaqtiga: ${s.deliveryTime}` : ''}${priceLine}\nTag xafiiska weyn oo u sheeg koodhka.`)];
}
function verifyingCode(s: any, rows: any[], code: unknown, expected: string, step: 'office'|'delivery') {
  if (typeof code === 'string' && code === expected && !(s.usedHandoverCodes ?? []).includes(code)) {
    (s.usedHandoverCodes ??= []).push(code);
    return;
  }
  const attempts = (s.codeAttempts?.[step] ?? 0) + 1;
  s.codeAttempts = {...s.codeAttempts,[step]:attempts};
  if (attempts >= 3) changeShipment(s,{status:'code_problem',problemStep:step,problemReason:'Three incorrect handover codes',
    previousStatus:s.status},'Three incorrect handover codes; staff review required');
  save('shipments.json',rows);
  throw new Error(attempts >= 3 ? 'Three incorrect codes. Shipment moved to Problems.' : `Incorrect code (${attempts}/3).`);
}

// Offer the shipment to the next free suitable driver, or wait for one.
function offerDriver(id: string, now = Date.now()): LoopEvent[] {
  const rows = load('shipments.json'), s = rows.find((r: any) => shipmentKey(r) === id);
  if (!s) throw new Error('Shipment not found');
  if (isPickup(s)) return [{ step: 0, kind: 'staff', detail: `${id}: Pickup shipment. No driver is assigned.` }];
  const info = deliveryLoad(s, rows);
  const drivers = load('drivers.json');
  const driver = findFreeSuitableDriver(drivers, info.kg, s.rejectedDrivers ?? []);
  if (!driver) return waitForDriver(id, now);
  driver.free = false;
  save('drivers.json', drivers);
  clearOfferFields(s); clearWaitFields(s); clearProblemFields(s);
  delete s.deliveryTime; delete s.proposedDeliveryTime; delete s.agreement; delete s.deliveryConfirmed; delete s.officePickupCode;
  changeShipment(s, {
    status: ACTIVE_OFFER, driver: driver.id, offerExpiresAt: new Date(now + offerDurations().offer).toISOString(),
    offerAttempts: (s.offerAttempts ?? 0) + 1,
  }, `Offered to ${driver.name}`);
  save('shipments.json', rows);
  const customer = load('customers.json').find((c: any) => c.id === s.customerId);
  const customerMessage = [
    ...(s.combinedShipmentIds ? [deliveryLabel(s, rows)] : []),
    driverCard(driver),
    'Wac darawalka oo ku heshiiya qiimaha.',
  ].join('\n');
  const driverMessage = [
    `Dalab cusub: ${s.combinedShipmentIds ? (s.deliveryId ?? id) : id}`,
    driverBrief(s, rows, customer),
    'Fadlan qor qiimaha aad ku heshiiyay.',
  ].join('\n');
  return [messageEvent(s.customerId, customerMessage), messageEvent(driver.id, driverMessage)];
}

function activity() {
  try { return load('activity.json'); } catch (e: any) { if (e.code === 'ENOENT') return []; throw e; }
}
export function getActivity() { return activity(); }

// Process deadlines and free-driver waiting on refresh, before actions, and after an action frees a driver.
export function checkDriverOffers(now = Date.now()) {
  const ids = (load('shipments.json') as any[]).map(shipmentKey);
  for (const id of ids) {
    let rows = load('shipments.json');
    let s = rows.find((r: any) => shipmentKey(r) === id);
    if (!s) continue;
    if (s.status === WAITING_DRIVER) {
      const info = deliveryLoad(s, rows), drivers = load('drivers.json');
      // Offer a suitable driver as soon as one is free, even if the next refresh is a little late.
      if (findFreeSuitableDriver(drivers, info.kg, s.rejectedDrivers ?? [])) {
        const events = offerDriver(id, now);
        recordActivity(id, 'driver_offer', events);
      } else if (s.driverWaitUntil && Date.parse(s.driverWaitUntil) <= now) {
        clearOfferFields(s); delete s.driver;
        changeShipment(s, { status: DRIVER_PROBLEM, problemReason: 'No driver after waiting', problemStep: 'driver search' },
          'Driver wait exceeded the deadline; moved to Problems');
        save('shipments.json', rows);
        recordActivity(id, 'driver_problem', [
          messageEvent(s.customerId, NO_DRIVER_MESSAGE),
          { step: 0, kind: 'staff', detail: `${id}: No driver after waiting. Added to Problems.` },
        ]);
      }
    } else if (s.status === ACTIVE_OFFER && s.offerExpiresAt && Date.parse(s.offerExpiresAt) <= now) {
      const oldDriver = s.driver;
      const drivers = load('drivers.json'), driver = drivers.find((d: any) => d.id === oldDriver);
      if (driver) { driver.free = true; save('drivers.json', drivers); }
      if (oldDriver) {
        const rejected = [...(s.rejectedDrivers ?? [])];
        if (!rejected.includes(oldDriver)) rejected.push(oldDriver);
        s.rejectedDrivers = rejected;
      }
      clearOfferFields(s); delete s.driver;
      changeShipment(s, { status: 'delivery', driver: null, offerExpiresAt: null }, 'Driver agreement time expired');
      save('shipments.json', rows);
      const events = [...(oldDriver ? [messageEvent(oldDriver, `Offer expired: ${id}.`)] : []), ...offerDriver(id, now)];
      recordActivity(id, 'driver_timeout', events);
    } else if (s.status === 'delivery' && !s.driver) {
      const events = offerDriver(id, now);
      recordActivity(id, 'driver_offer', events);
    }
  }
}

// Called when the local dashboard refreshes. Each reminder and alert is recorded once.
export function checkOverdue() {
  const rows = load('shipments.json');
  const now = Date.now(), day = offerDurations().offer;
  let changed = false;
  for (const s of rows) {
    if (s.status !== 'notified') continue;
    const notified = Date.parse(s.notifiedAt ?? s.statusSince ?? '');
    if (!Number.isFinite(notified)) continue;
    if (!s.remindedAt && now - notified >= day) {
      const time = new Date(now).toISOString();
      changeShipment(s, { remindedAt:time }, 'No customer reply in time; one reminder sent');
      recordActivity(shipmentKey(s), 'reminder', [messageEvent(s.customerId, 'Fadlan noo sheeg haddii aad soo qaadanayso ama laguu keenayo.')]);
      changed = true;
    } else if (s.remindedAt && !s.staffAlertAt && now - Date.parse(s.remindedAt) >= day) {
      const time = new Date(now).toISOString();
      changeShipment(s, { staffAlertAt:time }, 'No reply after the reminder; staff review required');
      recordActivity(shipmentKey(s), 'staff_alert', [{ step:0, kind:'staff', detail:'No reply after reminder. Staff review required.' }]);
      changed = true;
    }
  }
  if (changed) save('shipments.json', rows);
}

export async function performAction(input: any) {
  checkDriverOffers();
  const { action, id, message, answer } = input ?? {};
  if (action === 'bulk') {
    if (!Array.isArray(input.ids) || !input.ids.length) throw new Error('Select ready shipments');
    const results = [];
    for (const selectedId of [...new Set(input.ids)] as string[]) {
      try { await performAction({ action: 'approve', id: selectedId }); results.push(selectedId); }
      catch (e) { throw new Error(`Sent ${results.length} before stopping: ${e instanceof Error ? e.message : 'Invalid shipment'}`); }
    }
    return [{ step: 0, kind: 'done', detail: `Sent ${results.length} simulated arrival messages` }];
  }
  if (typeof id !== 'string') throw new Error('Choose a shipment');
  const shipments = load('shipments.json');
  const s = shipments.find((x: any) => shipmentKey(x) === id);
  if (!s) throw new Error('Shipment not found');
  if (s.combinedOwner) throw new Error('Use the combined delivery owner shipment');
  let events: LoopEvent[] = [];
  if (action === 'advance') {
    const locations = load('locations.json');
    const stage = shipmentStage(s, locations);
    if (stage === 'expected') {
      const warehouse = locations.find((l: any) => l.id === input.locationId && l.type === 'warehouse')
        ?? locations.find((l: any) => l.type === 'warehouse');
      if (!warehouse) throw new Error('Add a warehouse first');
      changeShipment(s, { status:'warehouse', locationId:warehouse.id, ready:false, arrivalDate:today() }, 'Staff confirmed arrival at warehouse');
      events = [{ step:0, kind:'staff', detail:'Marked at warehouse' }];
    } else if (stage === 'warehouse') {
      const office = locations.find((l: any) => l.id === input.locationId && l.type === 'office');
      if (!office) throw new Error('Choose an office');
      changeShipment(s, { status:'ready', locationId:office.id, ready:true, arrivalDate:today() }, 'Staff confirmed the shipment is ready at the office');
      events = [{ step:0, kind:'staff', detail:'Marked ready at office' }];
    } else throw new Error('This shipment has no warehouse step pending');
    save('shipments.json', shipments);
  } else if (action === 'approve') {
    if (!['arrived','ready'].includes(s.status)) throw new Error('Only ready shipments can be approved');
    const location = load('locations.json').find((l: any) => l.id === s.locationId);
    if (!s.ready || !s.arrivalDate || s.arrivalDate > today() || location?.type !== 'office') throw new Error('Set an arrived date and mark the shipment ready at an office first');
    const customer = load('customers.json').find((c: any) => c.id === s.customerId);
    if (!customer?.phone) throw new Error('Customer phone is missing');
    events = [messageEvent(s.customerId,
      `Salaan ${customer.name}, alaabtaadii ${shipmentKey(s)} (${s.item}, ${s.kg} kg) way timid.\nKharashka shixnadda waa la bixiyay.`)];
    s.notifiedAt = new Date().toISOString();
    changeShipment(s, { status: 'notified' }, 'Staff approved the arrival notification'); save('shipments.json', shipments);
  } else if (action === 'schedule') {
    if (!['arrived','expected'].includes(s.status)) throw new Error('Only unsent shipments can be scheduled');
    const { arrivalDate, locationId, ready } = input;
    if (typeof arrivalDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(arrivalDate) ||
      !load('locations.json').some((l: any) => l.id === locationId) || typeof ready !== 'boolean') throw new Error('Choose date and location');
    if (ready && arrivalDate > today()) throw new Error('A future shipment cannot be marked ready');
    if (ready && !load('locations.json').some((l: any) => l.id === locationId && l.type === 'office')) throw new Error('Ready shipments must be at an office');
    changeShipment(s, { arrivalDate, locationId, ready, status: arrivalDate > today() ? 'expected' : 'arrived' }); save('shipments.json', shipments);
    events = [{ step: 0, kind: 'staff', detail: ready ? 'Shipment marked ready' : 'Shipment schedule updated' }];
  } else if (action === 'choice') {
    if (s.status !== 'notified' || !['pickup','delivery'].includes(answer)) throw new Error('No pending customer choice');
    if (answer === 'delivery' && reserveCombined(s,shipments)) {
      s.fulfillment = 'delivery';
      events = [messageEvent(s.customerId, 'Ma rabtaa in laguu wada keeno?\n' +
        deliveryLabel({...s,combinedShipmentIds:s.combineCandidates,deliveryId:'Pending'},shipments))];
      save('shipments.json',shipments);
    } else if (answer === 'pickup') {
      changeShipment(s, { fulfillment:'pickup', status:pickupStatus(s) }, 'Customer selected pickup');
      save('shipments.json', shipments);
      events = pickupMessage(id, s);
    } else {
      changeShipment(s, { fulfillment:'delivery' }, 'Customer selected delivery');
      save('shipments.json', shipments);
      events = offerDriver(id, Date.now());
    }
  } else if (action === 'combine_choice') {
    if (s.status !== 'combine_choice' || !['yes','no'].includes(answer)) throw new Error('No combined delivery choice pending');
    resolveCombined(s,shipments,answer === 'yes');
    s.fulfillment = 'delivery';
    changeShipment(s,{status:'delivery'},answer === 'yes' ? 'Customer chose combined delivery' : 'Customer chose separate deliveries');
    save('shipments.json',shipments);
    events = offerDriver(id, Date.now());
  } else if (action === 'delivery_time') {
    if (s.status !== 'delivery_time') throw new Error('Accept a driver offer before choosing a delivery time');
    if (input.role && input.role !== 'customer') throw new Error('Only the customer chooses the delivery time');
    if (input.actorId && input.actorId !== s.customerId) throw new Error('This delivery is not for you');
    if (!s.driver) throw new Error('No accepted driver for this delivery');
    const time = futureTime(answer);
    checkDriverTime(shipments, id, s.driver, time);
    const driver = load('drivers.json').find((d: any) => d.id === s.driver);
    if (!driver) throw new Error('Driver not found');
    mainOffice();
    delete s.agreement; delete s.offerExpiresAt;
    changeShipment(s, {
      status: 'assigned', deliveryTime: time, proposedDeliveryTime: time, deliveryConfirmed: true,
    }, 'Customer accepted the offer and chose a delivery time');
    const price = Number(s.deliveryPrice) > 0
      ? `Qiimaha: ${formatAmount(s.deliveryPrice)} SOS. Waxaad siinaysaa darawalka marka alaabta la gaarsiiyo.`
      : 'Qiimaha: waxaad siinaysaa darawalka marka alaabta la gaarsiiyo.';
    events = [
      messageEvent(s.customerId, `Waqtiga gaarsiinta: ${time}.\nDarawalka: ${driver.name} · ${driver.phone}\n${price}`),
      ...issueOfficeCode(s, shipments),
    ];
    save('shipments.json', shipments);
  } else if (action === 'driver_price') {
    if (s.status !== ACTIVE_OFFER || !s.driver) throw new Error('No pending driver offer');
    if (input.role !== 'driver' || input.actorId !== s.driver) throw new Error('This offer is no longer available');
    if (s.offerExpiresAt && Date.parse(s.offerExpiresAt) <= Date.now()) throw new Error('This offer has expired');
    const price = parsePrice(input.price ?? input.amount ?? input.answer);
    const driver = load('drivers.json').find((d: any) => d.id === s.driver);
    const nowIso = new Date().toISOString();
    changeShipment(s, { deliveryPrice: price, driverPriceAt: nowIso }, `Driver entered agreed price: ${formatAmount(price)} SOS`);
    save('shipments.json', shipments);
    events = [
      messageEvent(s.customerId, `${s.combinedShipmentIds ? deliveryLabel(s, shipments) + '\n' : ''}Darawalka ${driver?.name ?? s.driver} wuxuu ku heshiiyay qiimaha ${formatAmount(price)} SOS. Ma aqbashaa?`),
      messageEvent(s.driver, `Qiimaha ${formatAmount(price)} SOS waa la diray. Sug aqbalista macmiilka.`),
      { step: 0, kind: 'staff', detail: `${id}: Driver entered ${formatAmount(price)} SOS. Waiting for the customer to accept.` },
    ];
  } else if (action === 'accept_offer') {
    if (s.status !== ACTIVE_OFFER || !s.driver) throw new Error('No pending driver offer');
    if (input.role !== 'customer' || input.actorId !== s.customerId) throw new Error('This offer is not for you');
    if (s.offerExpiresAt && Date.parse(s.offerExpiresAt) <= Date.now()) throw new Error('This offer has expired');
    if (!(Number(s.deliveryPrice) > 0)) throw new Error('Wait for the driver to enter an agreed price');
    const driver = load('drivers.json').find((d: any) => d.id === s.driver);
    const price = Number(s.deliveryPrice);
    clearOfferFields(s);
    changeShipment(s, { status: 'delivery_time', deliveryPrice: price, acceptedOfferAt: new Date().toISOString() }, 'Customer accepted the driver offer');
    save('shipments.json', shipments);
    events = [
      messageEvent(s.customerId, 'Waa la aqbalay. Fadlan dooro taariikhda iyo waqtiga gaarsiinta.'),
      messageEvent(s.driver, `Macmiilku wuu aqbalay dalabka. Qiimaha la heshiiyay: ${formatAmount(price)} SOS. Sug waqtiga iyo koodhka xafiiska.`),
      { step: 0, kind: 'staff', detail: `${id}: Customer accepted ${driver?.name ?? s.driver} at ${formatAmount(price)} SOS. Waiting for delivery time.` },
    ];
  } else if (action === 'another_driver') {
    if (s.status !== ACTIVE_OFFER || !s.driver) throw new Error('No pending driver offer');
    if (input.role !== 'customer' || input.actorId !== s.customerId) throw new Error('This offer is not for you');
    const oldDriver = s.driver;
    const drivers = load('drivers.json'), driver = drivers.find((d: any) => d.id === oldDriver);
    if (driver) { driver.free = true; save('drivers.json', drivers); }
    const rejected = [...(s.rejectedDrivers ?? [])];
    if (!rejected.includes(oldDriver)) rejected.push(oldDriver);
    s.rejectedDrivers = rejected;
    clearOfferFields(s); delete s.driver;
    changeShipment(s, { status: 'delivery', driver: null }, 'Customer asked for another driver');
    save('shipments.json', shipments);
    events = [messageEvent(oldDriver, `Macmiilku ma aqbalin dalabka: ${id}.`), ...offerDriver(id, Date.now())];
  } else if (action === 'driver') {
    if (s.status !== ACTIVE_OFFER || !s.driver) throw new Error('No pending driver offer');
    if (input.role !== 'driver' || input.actorId !== s.driver) throw new Error('This offer is no longer available');
    if (answer !== 'reject') throw new Error('Only the customer can accept the offer');
    const oldDriver = s.driver;
    const drivers = load('drivers.json'), driver = drivers.find((d: any) => d.id === oldDriver);
    if (driver) { driver.free = true; save('drivers.json', drivers); }
    const rejected = [...(s.rejectedDrivers ?? [])];
    if (!rejected.includes(oldDriver)) rejected.push(oldDriver);
    s.rejectedDrivers = rejected;
    clearOfferFields(s); delete s.driver;
    changeShipment(s, { status: 'delivery', driver: null }, 'Driver rejected; looking for another driver');
    save('shipments.json', shipments);
    events = offerDriver(id, Date.now());
  } else if (action === 'dispatch' || action === 'request_driver' || action === 'retry_driver') {
    if (isPickup(s)) {
      if (action === 'retry_driver') throw new Error('Pickup shipments never have a driver');
      events = [{ step: 0, kind: 'staff', detail: `${id}: Pickup shipment. No driver is assigned.` }];
    } else if (['offered','delivery_time','assigned','picked_up','delivered','collected','cancelled','return_pending'].includes(s.status)) {
      throw new Error('A driver is already assigned or the shipment is complete');
    } else if (!['delivery','waiting_driver','driver_problem'].includes(s.status)) {
      throw new Error('Customer must choose delivery first');
    } else {
      clearProblemFields(s);
      changeShipment(s, { status: 'delivery', driver: null, offerExpiresAt: null }, 'Driver search requested');
      save('shipments.json', shipments);
      events = offerDriver(id, Date.now());
    }
  } else if (action === 'staff_assign_driver') {
    if (isPickup(s)) throw new Error('Pickup shipments never have a driver');
    if (!['offered','delivery','driver_problem','waiting_driver'].includes(s.status)) throw new Error('Staff can assign a driver while searching, waiting, offered or in Problems');
    const drivers = load('drivers.json'), info = deliveryLoad(s, shipments);
    const driver = drivers.find((d: any) => d.id === input.driverId);
    if (!driver || !isSuitableDriver(driver, info.kg)) throw new Error(`Choose a suitable ${requiredVehicle(info.kg)} driver for ${info.kg} kg`);
    const oldDriver = s.driver;
    if (!driver.free && driver.id !== oldDriver) throw new Error('Choose an available suitable driver');
    let price: number | undefined;
    if (input.price !== undefined && input.price !== null && input.price !== '') price = parsePrice(input.price);
    if (oldDriver && oldDriver !== driver.id) {
      const old = drivers.find((d: any) => d.id === oldDriver);
      if (old) old.free = true;
      s.rejectedDrivers = [...new Set([...(s.rejectedDrivers ?? []), oldDriver])];
    }
    driver.free = false; save('drivers.json', drivers);
    clearOfferFields(s); clearWaitFields(s); clearProblemFields(s);
    delete s.deliveryPrice; delete s.officePickupCode;
    if (price !== undefined) s.deliveryPrice = price;
    changeShipment(s, {
      status: 'delivery_time', driver: driver.id, staffAssigned: true, acceptedOfferAt: new Date().toISOString(),
    }, `Staff assigned ${driver.name}`);
    save('shipments.json', shipments);
    const customer = load('customers.json').find((c: any) => c.id === s.customerId);
    events = [
      messageEvent(s.customerId, `${driverCard(driver)}\nFadlan dooro taariikhda iyo waqtiga gaarsiinta.`),
      messageEvent(driver.id, `Dalab cusub: ${s.combinedShipmentIds ? (s.deliveryId ?? id) : id}\n${driverBrief(s, shipments, customer)}\nMacmiilku wuu aqbalay. Sug waqtiga iyo koodhka xafiiska.`),
      { step: 0, kind: 'staff', detail: `${id}: Staff assigned ${driver.name}. Waiting for the customer's delivery time.` },
    ];
  } else if (action === 'extend_time') {
    const now = Date.now(), durations = offerDurations();
    if (s.status === ACTIVE_OFFER) {
      const base = Math.max(now, Date.parse(s.offerExpiresAt ?? '') || now);
      const until = new Date(base + durations.offer).toISOString();
      changeShipment(s, { offerExpiresAt: until }, 'Staff extended the driver agreement time');
      save('shipments.json', shipments);
      events = [
        { step: 0, kind: 'staff', detail: `${id}: Driver agreement time extended to ${new Date(until).toLocaleString()}.` },
        messageEvent(s.customerId, 'Waqtiga heshiiska darawalka waa la dheereeyay.'),
      ];
    } else if (s.status === WAITING_DRIVER) {
      const base = Math.max(now, Date.parse(s.driverWaitUntil ?? '') || now);
      const until = new Date(base + durations.waiting).toISOString();
      changeShipment(s, { driverWaitUntil: until }, 'Staff extended the no-driver waiting time');
      save('shipments.json', shipments);
      events = [
        { step: 0, kind: 'staff', detail: `${id}: Waiting time extended to ${new Date(until).toLocaleString()}.` },
        messageEvent(s.customerId, `Waqtiga sugitaanka waa la dheereeyay. Fadlan sug ${waitLabel(durations.waiting / 60000)} daqiiqo.`),
      ];
    } else if ([DRIVER_PROBLEM,'time_problem'].includes(s.status)) {
      clearOfferFields(s); clearProblemFields(s); delete s.driver;
      changeShipment(s, {
        status: WAITING_DRIVER, driver: null, offerExpiresAt: null,
        driverWaitSince: new Date(now).toISOString(), driverWaitUntil: new Date(now + durations.waiting).toISOString(),
      }, 'Staff gave more time to find a driver');
      save('shipments.json', shipments);
      events = [
        { step: 0, kind: 'staff', detail: `${id}: More time given; searching for a driver again.` },
        messageEvent(s.customerId, `Darawal hadda ma bannaana. Fadlan sug ${waitLabel(durations.waiting / 60000)} daqiiqo, haddii uu soo baxo waan ku soo ogeysiin doonaa.`),
      ];
    } else throw new Error('There is no active driver timer to extend');
  } else if (action === 'confirm_delivery' || action === 'reschedule' || action === 'time_suggest' || action === 'time_accept' || action === 'staff_time') {
    throw new Error('The delivery flow now uses Accept offer, Another driver and the delivery time step');
  } else if (['staff_question','customer_chat','driver_chat'].includes(action)) {
    const role = input.role;
    if (!['customer','driver'].includes(role) || (action === 'customer_chat' && role !== 'customer') ||
      (action === 'driver_chat' && role !== 'driver')) throw new Error('Choose a conversation');
    const participant = role === 'customer' ? s.customerId : s.driver;
    if (!participant || input.actorId !== participant) throw new Error('Shipment is not in this conversation');
    if (typeof answer !== 'string' || !answer.trim() || answer.trim().length > 2000) throw new Error('Enter a message up to 2000 characters');
    events = action === 'staff_question' ? [messageEvent(participant, `Rarka ${shipmentKey(s)}: ${answer.trim()}`)] : [];
  } else if (action === 'reply') {
    if (!['notified','combine_choice','pickup','delivery','waiting_driver','offered','delivery_time','assigned','handover','picked_up','driver_problem'].includes(s.status)) throw new Error('Approve the shipment first');
    if (typeof message !== 'string' || !message.trim()) throw new Error('Enter a customer reply');
    events = await runAgent(`Customer ${id} says: ${message.trim()}`);
  } else if (action === 'paid' || action === 'mark_payment_paid') {
    if (!isPickup(s)) throw new Error('Delivery shipments are already paid; no payment step is needed');
    if (isShipmentFeePaid(s)) throw new Error('Payment is already confirmed');
    if (s.status !== 'pickup') throw new Error('Pickup payment is not pending');
    changeShipment(s, { shipment_fee_paid:true, delivery_fee_paid:false, paid:true }, 'Shipment fee confirmed paid');
    changeShipment(s, { status:'handover' }, 'Staff confirmed pickup payment; handover code issued');
    events = [issueHandover(s)];
    save('shipments.json', shipments);
  } else if (action === 'payment_reminder' || action === 'send_payment_reminder') {
    if (!isPickup(s)) throw new Error('Delivery shipments are already paid; no payment step is needed');
    if (isShipmentFeePaid(s)) throw new Error('Payment is already confirmed');
    s.paymentReminderAt = new Date().toISOString();
    s.paymentReminderCount = (s.paymentReminderCount ?? 0) + 1;
    events = [messageEvent(s.customerId, paymentReminderMessage(s)),
      { step: 0, kind: 'staff', detail: `Payment reminder sent to customer: Xamuul ${formatAmount(shipmentFee(s))} SOS` }];
    save('shipments.json', shipments);
  } else if (['switch_pickup','pick_up'].includes(action)) {
    if (['picked_up','delivered','collected','cancelled','return_pending','code_problem'].includes(s.status))
      throw new Error('This shipment cannot switch to pickup now');
    const members = s.combinedShipmentIds ? shipments.filter((r: any) => shipmentKey(r) === shipmentKey(s) || (s.combinedShipmentIds as string[]).includes(shipmentKey(r))) : [s];
    const eventsList: LoopEvent[] = [];
    const drivers = load('drivers.json');
    for (const r of members) {
      if (r.driver) {
        const d = drivers.find((x: any) => x.id === r.driver);
        if (d) d.free = true;
      }
      clearOfferFields(r); clearWaitFields(r); clearProblemFields(r);
      for (const field of ['driver','deliveryTime','proposedDeliveryTime','agreement','deliveryConfirmed','officePickupCode']) delete r[field];
      delete r.combinedShipmentIds; delete r.combinedOwner; delete r.deliveryId; delete r.combineCandidates;
      r.separateDelivery = true; r.deliveryConfirmed = false;
      changeShipment(r, { fulfillment:'pickup', status:pickupStatus(r), paid:isShipmentFeePaid(r) }, 'Switched to pickup; no driver will be assigned');
      eventsList.push(...pickupMessage(shipmentKey(r), r));
    }
    save('drivers.json', drivers);
    save('shipments.json', shipments);
    events = eventsList;
  } else if (action === 'collect' || action === 'driver_complete') {
    const delivery = action === 'driver_complete';
    if (delivery && (input.role !== 'driver' || input.actorId !== s.driver)) throw new Error('Only the assigned driver can complete delivery');
    const expected = delivery ? 'picked_up' : 'handover';
    if (s.status !== expected || !s.handoverCode)
      throw new Error('Handover code does not match or shipment is not ready');
    if (delivery && isPickup(s)) throw new Error('Pickup shipments have no driver delivery');
    if (delivery) verifyingCode(s,shipments,input.code,s.handoverCode,'delivery');
    else if (input.code !== s.handoverCode) throw new Error('Handover code does not match');
    changeShipment(s, { status:delivery ? 'delivered' : 'collected' },
      delivery ? 'Driver confirmed customer handover code' : 'Staff confirmed the pickup handover code');
    syncCombinedOutcome(s,shipments);
    delete s.handoverCode;
    if (delivery) {
      const drivers = load('drivers.json'); const driver = drivers.find((d: any) => d.id === s.driver);
      if (driver) { driver.free = true; save('drivers.json', drivers); }
    }
    save('shipments.json', shipments);
    events = delivery ? [messageEvent(s.customerId, `Rarka waa laguu keenay. Lambarka: ${s.deliveryId ?? id}. Fadlan qiimee 1 ilaa 5.`),
      messageEvent(s.driver, `Delivered: ${s.deliveryId ?? id}. You are free.`), {step:0,kind:'staff',detail:`Delivered: ${s.deliveryId ?? id}. Driver is free.`}]
      : [messageEvent(s.customerId, `Rarka waa la guddoonsiiyey. Lambarka: ${id}. Fadlan qiimee 1 ilaa 5.`)];
  } else if (action === 'driver_pickup') {
    if (isPickup(s) || s.status !== 'assigned' || !s.officePickupCode)
      throw new Error('Enter the driver’s office pickup code');
    verifyingCode(s,shipments,input.code,s.officePickupCode,'office');
    delete s.officePickupCode;
    changeShipment(s, { status:'picked_up' }, 'Staff confirmed the driver picked up the shipment');
    s.handoverCode = newHandoverCode();
    const price = Number(s.deliveryPrice) > 0 ? `\nQiimaha darawalka: ${formatAmount(s.deliveryPrice)} SOS. Siin darawalka markaad alaabta hesho.` : '';
    events = [messageEvent(s.customerId, `Darawalku wuu qaaday rarka. Lambarka: ${s.deliveryId ?? id}\nKoodhka wareejinta: *${s.handoverCode}*. Sii darawalka marka aad alaabta hesho.${price}`)]; save('shipments.json', shipments);
  } else if (action === 'cancel_shipment') {
    if (typeof input.reason !== 'string' || !input.reason.trim()) throw new Error('Enter a cancellation reason');
    if (['delivered','collected','cancelled','return_pending'].includes(s.status)) throw new Error('Shipment cannot be cancelled');
    const pickedUp = s.status === 'picked_up' || (s.status === 'code_problem' && s.previousStatus === 'picked_up');
    const reason = input.reason.trim().slice(0,500);
    s.usedHandoverCodes = [...(s.usedHandoverCodes ?? []), ...[s.handoverCode,s.officePickupCode].filter(Boolean)];
    delete s.handoverCode; delete s.officePickupCode; s.refundNeeded = isShipmentFeePaid(s);
    changeShipment(s,{status:pickedUp ? 'return_pending' : 'cancelled',cancelReason:reason},'Shipment cancelled: ' + reason);
    syncCombinedOutcome(s,shipments);
    if (s.driver && !pickedUp) { const drivers = load('drivers.json'), d = drivers.find((x:any) => x.id === s.driver);
      if (d) { d.free = true; save('drivers.json',drivers); } }
    save('shipments.json',shipments);
    events = [messageEvent(s.customerId,`Cancelled: ${id}. Reason: ${reason}`),
      ...(s.driver ? [messageEvent(s.driver,`Cancelled: ${id}. Reason: ${reason}${pickedUp ? '. Return cargo to office.' : ''}`)] : []),
      {step:0,kind:'staff',detail:`Cancelled: ${id}. Reason: ${reason}${s.refundNeeded ? '. Refund needed' : ''}${pickedUp ? '. Awaiting cargo return' : ''}`}];
  } else if (action === 'confirm_return') {
    if (s.status !== 'return_pending') throw new Error('No cargo return pending');
    const drivers = load('drivers.json'), d = drivers.find((x:any) => x.id === s.driver);
    if (d) { d.free = true; save('drivers.json',drivers); }
    changeShipment(s,{status:'cancelled'},'Staff confirmed cargo returned'); syncCombinedOutcome(s,shipments); save('shipments.json',shipments);
    events = [{step:0,kind:'staff',detail:`Cargo returned: ${id}. Driver free.`}];
  } else if (action === 'rate_delivery') {
    const rating = Number(answer);
    if (!['delivered','collected'].includes(s.status) || input.role !== 'customer' || input.actorId !== s.customerId || s.rating != null ||
      !Number.isInteger(rating) || rating < 1 || rating > 5) throw new Error('Rating is unavailable');
    s.rating = rating; s.ratedAt = new Date().toISOString(); save('shipments.json',shipments);
    events = [{step:0,kind:'staff',detail:`Customer rated delivery ${rating}/5`}];
  } else if (action === 'office_code') {
    if (isPickup(s) || s.status !== 'assigned' || !s.driver || s.officePickupCode) throw new Error('Office code cannot be issued');
    events = issueOfficeCode(s, shipments); save('shipments.json', shipments);
  } else throw new Error('Unknown action');
  recordActivity(id, action, events, action === 'reply' ? message.trim() :
    ['staff_question','customer_chat','driver_chat','choice','combine_choice','driver_price','accept_offer','another_driver','delivery_time'].includes(action) && typeof answer === 'string'
      ? (action === 'driver_price' ? String(s.deliveryPrice ?? answer) : answer.trim()) : undefined);
  // A different shipment may have freed a driver while this shipment was waiting.
  checkDriverOffers();
  return events;
}
