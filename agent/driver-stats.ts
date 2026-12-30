import { shipmentKey } from './shipments.ts';

export function driverStats(driverId: string, shipments: any[]) {
  // A combined delivery is one trip, owned by its first shipment.
  const completed = shipments.filter(s => s.driver === driverId && s.status === 'delivered' && !s.combinedOwner);
  const ratings = completed.map(s => Number(s.rating)).filter(n => Number.isInteger(n) && n >= 1 && n <= 5);
  return {
    deliveries: new Set(completed.map(s => s.deliveryId ?? shipmentKey(s))).size,
    shipments: completed.reduce((n,s) => n + (s.combinedShipmentIds?.length ?? 1), 0),
    ratingCount: ratings.length,
    average: ratings.length ? ratings.reduce((a,b) => a+b,0) / ratings.length : null,
  };
}
