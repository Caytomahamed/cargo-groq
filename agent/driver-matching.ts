export type VehicleKind = 'motorcycle' | 'car';

// Vehicle names are free text in the staff form, so accept the common spellings.
export function vehicleKind(vehicle: unknown): VehicleKind | null {
  const value = String(vehicle ?? '').trim();
  if (!value) return null;
  if (/moto|bike|scooter/i.test(value)) return 'motorcycle';
  if (/car|van|truck|pickup|pick-up|suv|lorry|minivan|baabuur/i.test(value)) return 'car';
  return null;
}

export function requiredVehicle(kg: unknown): VehicleKind {
  const weight = Number(kg);
  return Number.isFinite(weight) && weight <= 10 ? 'motorcycle' : 'car';
}

export function isSuitableDriver(driver: any, kg: unknown): boolean {
  const weight = Number(kg);
  if (!Number.isFinite(weight) || weight <= 0) return false;
  if (vehicleKind(driver?.vehicle) !== requiredVehicle(weight)) return false;
  const maxKg = Number(driver?.maxKg);
  return Number.isFinite(maxKg) && maxKg >= weight;
}

export function findFreeSuitableDriver(drivers: any[], kg: unknown, excluded: string[] = []) {
  const excludedIds = new Set(excluded);
  return drivers.find(driver => driver?.free === true && !excludedIds.has(driver.id) && isSuitableDriver(driver, kg));
}
