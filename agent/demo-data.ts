import { load, save } from './memory/store.ts';
import { localDate } from './shipments.ts';

const testPhone = '252636717613';
const digits = (value: unknown) => String(value ?? '').replace(/\D/g,'');

// Reset only known demo records. Keep unrelated customer and shipment data.
export function seedFlow(reset = false) {
  const locations = load('locations.json');
  const warehouse = locations.find((l:any) => l.name.trim().toLowerCase() === 'central warehouse');
  if (!warehouse) throw new Error('Central warehouse must exist first');
  const oldCustomers: any[] = load('customers.json');
  const oldDrivers: any[] = load('drivers.json');
  const oldShipments: any[] = load('shipments.json');
  // Retain the previously linked test driver's ID when it matches the old demo.
  const oldLinkedDriver = oldDrivers.find(d => d.id === 'D3' &&
    ['maxamed','Cayto'].includes(d.name) && digits(d.phone) === testPhone);
  const oldCustomerNames: Record<string,string> = {'1':'Test Ahmed','2':'Test Hodan','3':'Test Ali'};
  const oldDriverNames: Record<string,string> = {D1:'Test Driver One',D2:'Test Driver Two'};
  const demoCustomer = (c:any) => c.demo === true || /^(TEST|FLOW|DEMO)-C\d+$/.test(c.id) || (!!oldCustomerNames[c.id] && oldCustomerNames[c.id] === c.name);
  const demoDriver = (d:any) => d.demo === true || /^(TEST|FLOW|DEMO)-D\d+$/.test(d.id) ||
    (!!oldDriverNames[d.id] && oldDriverNames[d.id] === d.name) || d === oldLinkedDriver;
  const demoCustomerIds = new Set(oldCustomers.filter(demoCustomer).map(c => c.id));
  const demoShipment = (s:any) => s.demo === true || /^(TEST|FLOW|DEMO)-S\d+$/.test(s.id ?? '') ||
    (!s.id && demoCustomerIds.has(s.customerId));
  const removedIds = new Set(oldShipments.filter(demoShipment).map(s => s.id ?? s.customerId));
  function nextId(prefix:string, occupied:Set<string>) {
    let n = 1;
    while (occupied.has(prefix + n)) n++;
    const id = prefix + n; occupied.add(id); return id;
  }
  const customerId = oldCustomers.find(c => c.demo && c.name === 'Nasriin')?.id ??
    nextId('',new Set(oldCustomers.filter(c => !demoCustomer(c)).map(c => c.id)));
  const driverOccupied = new Set(oldDrivers.filter(d => !demoDriver(d)).map(d => d.id));
  const driverId = oldDrivers.find(d => d.demo && d.name === 'Cayto')?.id ?? oldLinkedDriver?.id ??
    nextId('D',driverOccupied);
  driverOccupied.add(driverId);
  const motoDriverId = oldDrivers.find(d => d.demo && d.name === 'Maxamed' && /moto/i.test(d.vehicle))?.id ??
    nextId('D',driverOccupied);
  const customer = {id:customerId,name:'Nasriin',phone:'252633148389',area:'Main office area',demo:true};
  const carDriver = {id:driverId,name:'Cayto',phone:testPhone,
    vehicle:'Car',plate:'33333',maxKg:500,free:true,demo:true};
  const motoDriver = {id:motoDriverId,name:'Maxamed',phone:'252636000004',
    vehicle:'Motorcycle',plate:'44444',maxKg:10,free:true,demo:true};
  const occupied = new Set(oldShipments.filter(s => !demoShipment(s)).map(s => s.id));
  const now = new Date().toISOString();
  const shipments = ['Shoes','Books','Blender','Clothes','Fan'].map((item,i) => {
    const shipmentFee = 15000 + i * 2000, deliveryFee = 5000;
    return {
      id:nextId('S',occupied),customerId:customer.id,item,kg:i+2,
      fulfillment:'delivery',shipment_fee:shipmentFee,delivery_fee:deliveryFee,fee:shipmentFee,
      shipment_fee_paid:true,delivery_fee_paid:true,paid:true,demo:true,
      locationId:warehouse.id,arrivalDate:localDate(),status:'expected',ready:false,
      createdAt:now,statusSince:now,history:[{time:now,reason:'Shipment added',
        changes:{status:'expected',locationId:warehouse.id,fulfillment:'delivery',shipment_fee:shipmentFee,delivery_fee:deliveryFee}}],
    };
  });
  function merge(file:string, existing:any[], fresh:any[], isDemo:(r:any) => boolean) {
    const kept = reset ? existing.filter(r => !isDemo(r)) : existing;
    for (const r of fresh) if (kept.some(x => x.id === r.id)) {
      if (reset) throw new Error(`Demo ID conflicts with an existing record: ${r.id}`);
    }
    const added = fresh.filter(r => !kept.some(x => x.id === r.id));
    save(file,[...kept,...added]);
    return added.length;
  }
  const result = {
    customers:merge('customers.json',oldCustomers,[customer],demoCustomer),
    drivers:merge('drivers.json',oldDrivers,[carDriver,motoDriver],demoDriver),
    shipments:merge('shipments.json',oldShipments,shipments,demoShipment),
  };
  if (reset) {
    const activity = load('activity.json') as any[];
    save('activity.json',activity.filter(a => !removedIds.has(a.id) && !shipments.some(s => s.id === a.id)));
    try {
      const memory = load('memory.json');
      for (const id of [...demoCustomerIds,customer.id]) delete memory[id];
      save('memory.json',memory);
    } catch (e:any) { if (e.code !== 'ENOENT') throw e; }
  }
  return result;
}
