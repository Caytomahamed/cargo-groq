import { driverStats } from '../agent/driver-stats';

export default function DriverPerformance({ driverId, shipments }: { driverId: string; shipments: any[] }) {
  const stats = driverStats(driverId, shipments);
  return <div className="driver-performance" aria-label="Driver performance">
    <div><small>Average rating</small><strong>{stats.average == null ? 'No ratings yet' : `${stats.average.toFixed(1)} / 5`}</strong>
      <small>{stats.ratingCount} {stats.ratingCount === 1 ? 'rating' : 'ratings'}</small></div>
    <div><small>Completed deliveries</small><strong>{stats.deliveries}</strong>
      <small>{stats.shipments} shipments delivered</small></div>
  </div>;
}
