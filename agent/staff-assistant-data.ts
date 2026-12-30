import { shipmentKey, shipmentStage } from './shipments.ts';
import { driverStats } from './driver-stats.ts';
import { fulfillmentOf, feeSummary } from './payments.ts';

export type CargoSnapshot = {
  shipments: any[]; customers: any[]; drivers: any[]; locations: any[]; activity: any[];
};
export const staffToolNames = ['get_top_drivers','get_top_customers_by_kg','get_warehouse_summary','search_shipments','get_overview_stats'] as const;
export type StaffToolName = typeof staffToolNames[number];

const completed = new Set(['delivered','collected','cancelled']);
const activeDriver = new Set(['offered','delivery_time','time_agreement','assigned','picked_up','driver_problem','time_problem','return_pending','code_problem']);
function kg(value: unknown): number | null {
  if (typeof value !== 'number' && !(typeof value === 'string' && value.trim())) return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}
function addKg(total: number | null, value: unknown): number | null {
  const n = kg(value);
  return total === null || n === null ? null : total + n;
}
function limit(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(1,Math.min(50,Math.floor(value))) : 10;
}

// These functions only read the supplied snapshot. They never save records.
export function runStaffTool(name: string, args: Record<string,unknown>, data: CargoSnapshot): unknown {
  if (name === 'get_overview_stats') {
    const statuses: Record<string,number> = {};
    const actions: Record<string,number> = {};
    let totalKg: number | null = 0;
    let waiting = 0, delivered = 0, handshakePending = 0;
    for (const s of data.shipments) {
      const stage = shipmentStage(s,data.locations);
      statuses[stage] = (statuses[stage] ?? 0) + 1;
      totalKg = addKg(totalKg,s.kg);
      if (!completed.has(stage)) waiting++;
      if (stage === 'delivered') delivered++;
      if (['handover','assigned','picked_up','code_problem'].includes(stage)) handshakePending++;
    }
    for (const a of data.activity) if (typeof a.action === 'string' && /^[a-z_]{1,40}$/.test(a.action))
      actions[a.action] = (actions[a.action] ?? 0) + 1;
    return {totalShipments:data.shipments.length,totalCustomers:data.customers.length,totalDrivers:data.drivers.length,
      totalKg,waiting,delivered,handshakePending,statuses,activityCounts:actions};
  }
  if (name === 'get_top_drivers') {
    return data.drivers.map(d => {
      const stats = driverStats(d.id,data.shipments);
      const activeJobs = data.shipments.filter(s => s.driver === d.id && !s.combinedOwner && activeDriver.has(s.status)).length;
      return {id:d.id,name:d.name,avgRating:stats.average,ratedCount:stats.ratingCount,totalDelivered:stats.deliveries,activeJobs};
    }).sort((a,b) => (b.avgRating ?? -1) - (a.avgRating ?? -1) || b.ratedCount-a.ratedCount ||
      b.totalDelivered-a.totalDelivered || String(a.id).localeCompare(String(b.id))).slice(0,limit(args.limit));
  }
  if (name === 'get_top_customers_by_kg') {
    return data.customers.map(c => {
      const rows = data.shipments.filter(s => s.customerId === c.id);
      return {id:c.id,name:c.name,totalKg:rows.reduce<number|null>((n,s) => addKg(n,s.kg),0),shipmentCount:rows.length};
    }).sort((a,b) => (b.totalKg ?? -1)-(a.totalKg ?? -1) || String(a.id).localeCompare(String(b.id))).slice(0,limit(args.limit));
  }
  if (name === 'get_warehouse_summary') {
    const groups = new Map<string,{locationId:string; location:string; total:number; waiting:number; delivered:number; totalKg:number|null}>();
    for (const l of data.locations) groups.set(l.id,{locationId:l.id,location:l.name,total:0,waiting:0,delivered:0,totalKg:0});
    for (const s of data.shipments) {
      const id = s.locationId ?? 'unknown';
      const g = groups.get(id) ?? {locationId:id,location:'Unknown location',total:0,waiting:0,delivered:0,totalKg:0};
      const stage = shipmentStage(s,data.locations);
      g.total++; g.totalKg = addKg(g.totalKg,s.kg);
      if (!completed.has(stage)) g.waiting++;
      if (stage === 'delivered') g.delivered++;
      groups.set(id,g);
    }
    return [...groups.values()];
  }
  if (name === 'search_shipments') {
    const status = typeof args.status === 'string' ? args.status.trim().toLowerCase() : '';
    const query = typeof args.query === 'string' ? args.query.trim().toLowerCase() : '';
    const rows = data.shipments.map(s => {
      const customer = data.customers.find(c => c.id === s.customerId);
      const location = data.locations.find(l => l.id === s.locationId);
      const id = shipmentKey(s);
      const recent = data.activity.find(a => a.id === id);
      const fees = feeSummary(s, data.shipments);
      return {id,item:s.item,kg:kg(s.kg),fee:s.fee,status:shipmentStage(s,data.locations),paid:fees.paid,
        fulfillment:fulfillmentOf(s),shipment_fee:fees.shipmentFee,delivery_fee:fees.requiredDeliveryFee,
        shipment_fee_paid:fees.shipmentFeePaid,delivery_fee_paid:fees.deliveryFeePaid,
        customer:customer?.name,area:customer?.area,location:location?.name,landmark:location?.address,
        driverId:s.driver,driver:data.drivers.find(d => d.id === s.driver)?.name,
        arrivalDate:s.arrivalDate,lastAction:recent?.action,lastActionTime:recent?.time,
        handshakeStatus:['handover','assigned','picked_up','code_problem'].includes(shipmentStage(s,data.locations)) ? 'pending' : 'not pending'};
    }).filter(s => {
      const matchesStatus = !status || status === 'all' || (status === 'handshake_pending' ? s.handshakeStatus === 'pending'
        : status === 'unpaid' ? !s.paid && !completed.has(s.status)
        : status === 'waiting' ? !completed.has(s.status) : String(s.status).toLowerCase() === status);
      const text = [s.id,s.item,s.customer,s.driver,s.area,s.location,s.landmark].join(' ').toLowerCase();
      return matchesStatus && (!query || text.includes(query));
    });
    return {total:rows.length,shipments:rows.slice(0,50)};
  }
  throw new Error('Unknown read-only tool');
}
