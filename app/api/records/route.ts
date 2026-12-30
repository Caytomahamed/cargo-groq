import { load, save } from '../../../agent/memory/store.ts';
import { newShipment } from '../../../agent/shipments.ts';
import { checkOverdue, checkDriverOffers } from '../../../agent/dashboard-actions.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  checkOverdue();
  checkDriverOffers();
  return Response.json({ customers: load('customers.json'), drivers: load('drivers.json'), shipments: load('shipments.json'), locations: load('locations.json') });
}

export async function PATCH(request: Request) {
  try {
    const {id,address} = await request.json();
    if (typeof address !== 'string' || !address.trim() || address.length > 300) throw new Error('Enter an office address');
    const locations = load('locations.json'), location = locations.find((l:any) => l.id === id);
    if (!location) throw new Error('Location not found');
    location.address = address.trim(); save('locations.json',locations);
    return Response.json({ok:true});
  } catch (e) { return Response.json({error:e instanceof Error ? e.message : 'Could not save address'},{status:400}); }
}

export async function PUT(request: Request) {
  try {
    const { kind, id, data } = await request.json();
    if (kind !== 'customers' && kind !== 'drivers') throw new Error('Invalid form');
    const rows = load(kind + '.json'), row = rows.find((x: any) => x.id === id);
    if (!row) throw new Error('Not found');
    for (const f of kind === 'customers' ? ['name', 'phone', 'area'] : ['name', 'phone', 'vehicle', 'plate', 'maxKg']) {
      const v = String(data?.[f] ?? '').trim();
      if (!v) throw new Error(f + ' is required');
      if (f === 'maxKg' && !(Number(v) > 0)) throw new Error('Invalid maxKg');
      row[f] = f === 'maxKg' ? Number(v) : v;
    }
    if (rows.some((x: any) => x.id !== id && x.phone === row.phone)) throw new Error('That phone is already used');
    save(kind + '.json', rows);
    return Response.json({ ok: true });
  } catch (e) { return Response.json({ error: e instanceof Error ? e.message : 'Could not save' }, { status: 400 }); }
}

export async function POST(request: Request) {
  let body: any;
  try { body = await request.json(); } catch { return Response.json({ error: 'Invalid form' }, { status: 400 }); }
  const kind = body?.kind;
  const data = body?.data;
  if (!['customers', 'drivers', 'locations'].includes(kind) || !data || typeof data !== 'object')
    return Response.json({ error: 'Invalid form' }, { status: 400 });
  if (kind === 'locations') {
    if (typeof data.name !== 'string' || !data.name.trim() || !['office','warehouse','other'].includes(data.type) || typeof data.hours !== 'string' || !data.hours.trim())
      return Response.json({ error: 'Enter a name, type and hours' }, { status: 400 });
    const rows = load('locations.json'); let n = 1;
    while (rows.some((r: any) => r.id === 'L' + n)) n++;
    const id = 'L' + n;
    rows.push({ id, name: data.name.trim(), type: data.type, hours: data.hours.trim() });
    save('locations.json', rows);
    return Response.json({ id }, { status: 201 });
  }
  const fields = kind === 'customers' ? ['name','phone','area','item'] : ['name','phone','vehicle','plate'];
  const strings: Record<string,string> = {};
  for (const field of fields) {
    if (typeof data[field] !== 'string' || !data[field].trim())
      return Response.json({ error: field + ' is required' }, { status: 400 });
    strings[field] = data[field].trim();
  }
  const values: Record<string,number> = {};
  if (kind === 'customers') {
    const shipmentFee = data.shipment_fee ?? data.fee;
    const deliveryFee = data.delivery_fee ?? 0;
    const fulfillment = data.fulfillment ?? 'delivery';
    for (const [field, n, allowZero] of [['kg', data.kg, false], ['shipment_fee', shipmentFee, true], ['delivery_fee', deliveryFee, true]] as const) {
      if (typeof n !== 'number' || !Number.isFinite(n) || (allowZero ? n < 0 : n <= 0))
        return Response.json({ error: 'Invalid ' + field }, { status: 400 });
    }
    if (!['delivery', 'pickup'].includes(fulfillment))
      return Response.json({ error: 'Choose delivery or pickup fulfillment' }, { status: 400 });
    values.kg = data.kg; values.shipment_fee = shipmentFee; values.delivery_fee = deliveryFee; values.fee = shipmentFee;
    strings.fulfillment = fulfillment;
  } else {
    const n = data.maxKg;
    if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0)
      return Response.json({ error: 'Invalid maxKg' }, { status: 400 });
    values.maxKg = n;
  }
  const rows = load(kind + '.json');
  if (kind === 'customers' && (typeof data.arrivalDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(data.arrivalDate) ||
      !load('locations.json').some((l: any) => l.id === data.locationId)))
    return Response.json({ error: 'Choose an arrival date and location' }, { status: 400 });
  const prefix = kind === 'drivers' ? 'D' : '';
  let n = 1;
  while (rows.some((r: any) => r.id === prefix + n)) n++;
  const id = prefix + n;
  if (kind === 'customers') {
    const shipments = load('shipments.json');
    const { fulfillment, ...customerFields } = strings;
    rows.push({ id, ...customerFields });
    shipments.push(newShipment(shipments, { customerId: id, ...values, fulfillment, item: strings.item, arrivalDate: data.arrivalDate, locationId: data.locationId }));
    save('customers.json', rows);
    save('shipments.json', shipments);
  } else {
    rows.push({ id, ...strings, ...values, free: true });
    save('drivers.json', rows);
  }
  return Response.json({ id }, { status: 201 });
}
