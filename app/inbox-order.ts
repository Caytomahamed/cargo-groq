import { shipmentKey } from '../agent/shipments.ts';

const byId = (a: string, b: string) => a.localeCompare(b, undefined, { numeric:true });

export function inboxSlots(people: any[], selectedId: string | undefined, role: 'customer' | 'driver') {
  const sorted = [...people].sort((a,b) => role === 'driver' ? byId(a.id,b.id)
    : String(a.name ?? a.id).localeCompare(String(b.name ?? b.id)) || byId(a.id,b.id));
  const chosen = selectedId && sorted.some(p => p.id === selectedId) ? [selectedId] : [];
  return [...chosen, ...sorted.filter(p => !chosen.includes(p.id)).map(p => p.id)].slice(0,3)
    .sort(role === 'driver' ? byId : (a,b) => sorted.findIndex(p => p.id === a) - sorted.findIndex(p => p.id === b));
}

export function driverJobsFor(shipments: any[], driverId: string | undefined) {
  if (!driverId) return [];
  return shipments.filter(s => s.driver === driverId || (s.rejectedDrivers ?? []).includes(driverId))
    .sort((a,b) => byId(shipmentKey(a),shipmentKey(b)));
}
