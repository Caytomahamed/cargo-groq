import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performAction, checkDriverOffers } from '../agent/dashboard-actions.ts';

export const future = (hours = 24) => new Date(Date.now() + hours * 3600000).toISOString();

export const defaultLocations = [
  { id: 'O', name: 'Main office', type: 'office', address: 'Road 1, Hargeisa', hours: '08:00-17:00' },
  { id: 'W', name: 'Central warehouse', type: 'warehouse', hours: '08:00-18:00' },
];

export const defaultCustomers = [
  { id: '1', name: 'Nasriin', phone: '252633148389', area: 'North' },
  { id: '2', name: 'Hodan', phone: '252633000002', area: 'South' },
];

export const defaultDrivers = [
  { id: 'M1', name: 'Bile', phone: '252636000001', vehicle: 'Motorcycle', plate: 'M-1', maxKg: 10, free: true },
  { id: 'M2', name: 'Axmed', phone: '252636000002', vehicle: 'Motorcycle', plate: 'M-2', maxKg: 10, free: true },
  { id: 'C1', name: 'Cayto', phone: '252636000003', vehicle: 'Car', plate: 'C-1', maxKg: 100, free: true },
];

export function notifiedShipment(overrides: Record<string, unknown> = {}) {
  return {
    id: 'S1', customerId: '1', item: 'Box', kg: 5, fulfillment: 'delivery',
    shipment_fee: 15000, delivery_fee: 5000, fee: 15000,
    shipment_fee_paid: true, delivery_fee_paid: true, paid: true,
    status: 'notified', locationId: 'O', arrivalDate: '2026-12-30', history: [],
    ...overrides,
  };
}

export type Seed = {
  customers?: any[]; drivers?: any[]; locations?: any[]; shipments?: any[];
  settings?: Record<string, unknown>; activity?: any[];
};

export function sandbox(prefix: string, seed: Seed = {}) {
  const original = process.cwd();
  const dir = mkdtempSync(join(tmpdir(), prefix));
  const data = join(dir, 'data');
  mkdirSync(data, { recursive: true });
  const put = (name: string, value: unknown) =>
    writeFileSync(join(data, name + '.json'), JSON.stringify(value));
  const read = (name: string) => JSON.parse(readFileSync(join(data, name + '.json'), 'utf8'));
  put('customers', seed.customers ?? defaultCustomers);
  put('drivers', seed.drivers ?? defaultDrivers);
  put('locations', seed.locations ?? defaultLocations);
  put('shipments', seed.shipments ?? []);
  put('activity', seed.activity ?? []);
  put('settings', seed.settings ?? {});
  put('memory', {});
  process.chdir(dir);
  const act = (action: string, id: string, extra: Record<string, unknown> = {}) =>
    performAction({ action, id, ...extra });
  const check = (now = Date.now()) => checkDriverOffers(now);
  const done = () => {
    process.chdir(original);
    rmSync(dir, { recursive: true, force: true });
  };
  return { dir, data, put, read, act, check, done };
}

export function sent(events: any[]) {
  return events
    .filter((event) => event.kind === 'send_message')
    .map((event) => JSON.parse(event.detail) as { to: string; message: string });
}

export function sentTo(events: any[], to: string) {
  return sent(events).filter((event) => event.to === to);
}
