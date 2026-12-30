import { load, save, text } from "../memory/store.ts";
import { shipmentKey, changeShipment } from '../shipments.ts';
import { deliveryLoad } from '../combined-delivery.ts';
import { offerDurations } from '../offer-timing.ts';
import { fulfillmentOf } from '../payments.ts';
import { findFreeSuitableDriver, requiredVehicle } from '../driver-matching.ts';
type Args = Record<string, string>;
const tool = (name: string, description: string, keys: string[], run: (a: Args) => unknown) => ({
  run,
  spec: { name, description, input_schema: { type: "object",
    properties: Object.fromEntries(keys.map((k) => [k, { type: "string" }])), required: keys } },
});
function update(id: string, change: Record<string, unknown>, reason?: string) {
  const all = load("shipments.json");
  const s = all.find((x: any) => shipmentKey(x) === id);
  if (!s) return "No such customer";
  changeShipment(s, change, reason);
  save("shipments.json", all);
  return s;
}
export const tools = [
  tool("get_customer", "Customer, shipment and memory by shipment ID", ["id"], ({ id }) => {
    const shipment = load('shipments.json').find((s: any) => shipmentKey(s) === id);
    const customerId = shipment?.customerId ?? id;
    return { customer: load('customers.json').find((c: any) => c.id === customerId), shipment,
      memory: load('memory.json')[customerId] ?? [] };
  }),
  tool("read_cargo_rules", "Office and delivery rules", [], () => text("cargo-rules.md")),
  tool("send_message", "Message a customer or driver", ["to", "message"], ({ to, message }) => {
    console.log(`\n  [to ${to}] ${message}`);
    return "sent";
  }),
  tool("set_choice", "choice is pickup or delivery", ["id", "choice"], ({ id, choice }) => {
    if (!["pickup", "delivery"].includes(choice)) return "Invalid choice";
    return update(id, { fulfillment: choice, status: choice === 'delivery' ? 'delivery' : 'pickup' });
  }),
  tool("offer_driver", "Pick a free suitable driver for a delivery: up to 10 kg needs a motorcycle, over 10 kg needs a car with enough maxKg", ["id"], ({ id }) => {
    const rows = load("shipments.json");
    const s = rows.find((x: any) => shipmentKey(x) === id);
    if (!s) return "No such shipment";
    if (fulfillmentOf(s) === 'pickup') return "Pickup shipment: no driver is ever assigned.";
    if (!['delivery','waiting_driver','driver_problem','notified','grouped'].includes(s.status))
      return "A driver is already offered or assigned.";
    const info = deliveryLoad(s, rows);
    const drivers = load("drivers.json");
    const d = findFreeSuitableDriver(drivers, info.kg, s.rejectedDrivers ?? []);
    if (!d) return `No free ${requiredVehicle(info.kg)} driver for ${info.kg} kg. The shipment waits for a free driver.`;
    d.free = false;
    save('drivers.json', drivers);
    for (const field of ['deliveryPrice','driverPriceAt','offerAcceptedAt','driverWaitSince','driverWaitUntil','problemReason','problemStep']) delete s[field];
    delete s.deliveryTime; delete s.proposedDeliveryTime; delete s.agreement; delete s.deliveryConfirmed;
    update(id, { status: "offered", driver: d.id, offerExpiresAt: new Date(Date.now() + offerDurations().offer).toISOString(),
      offerAttempts: (s.offerAttempts ?? 0) + 1 }, `Offered to ${d.name}`);
    return { driver: d.id, name: d.name, phone: d.phone, vehicle: d.vehicle, plate: d.plate, maxKg: d.maxKg };
  }),
  tool("save_memory", "Remember a fact about a customer", ["id", "fact"], ({ id, fact }) => {
    const m = load("memory.json");
    (m[id] ??= []).push(fact);
    save("memory.json", m);
    return "saved";
  }),
  tool("ask_staff", "Ask a human", ["question"], ({ question }) => {
    console.log(`\n  [STAFF] ${question}`);
    return "Staff will answer later. Do not promise anything.";
  }),
];
