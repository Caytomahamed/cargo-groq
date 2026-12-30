import { shipmentKey } from './shipments.ts';

export function futureTime(value: unknown): string {
  if (typeof value !== 'string') throw new Error('Choose a date and time');
  const time = Date.parse(value);
  if (!Number.isFinite(time) || time <= Date.now()) throw new Error('Choose a future time');
  return new Date(time).toISOString();
}

// Reserve a one-hour window for each agreed or pending job.
export function checkDriverTime(rows: any[], id: string, driver: string, time: string) {
  const start = Date.parse(time), hour = 3600000;
  if (rows.some(s => shipmentKey(s) !== id && s.driver === driver &&
    ['offered','delivery_time','assigned','picked_up'].includes(s.status) &&
    s.deliveryTime && start < Date.parse(s.deliveryTime) + hour && Date.parse(s.deliveryTime) < start + hour))
    throw new Error('Driver already has a job at that time');
}
