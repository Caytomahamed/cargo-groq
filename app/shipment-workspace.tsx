'use client';

import { useEffect, useState } from 'react';
import { shipmentKey, shipmentStage, localDate } from '../agent/shipments';
import { deliveryItems, deliveryLoad } from '../agent/combined-delivery';
import { feeSummary, feeLine, formatAmount, fulfillmentOf, stageLabel } from '../agent/payments';
import { isSuitableDriver, requiredVehicle, vehicleKind } from '../agent/driver-matching';

type Props = { shipments: any[]; customers: any[]; drivers: any[]; locations: any[]; activity: any[]; busy: boolean;
  act: (action: string, id: string, extra?: Record<string,unknown>) => Promise<void>;
  create: (data: Record<string,unknown>) => Promise<boolean>;
  openInbox?: (role: 'customer' | 'driver', id: string) => void;
  openReset: () => void;
  initialLocation?: string; initialFocus?: string | null };
type Tab = 'action' | 'waiting' | 'driver_wait' | 'done' | 'all';
type ActionTab = 'all' | 'notify' | 'payment' | 'driver' | 'problems';
const actionTabs: { id: ActionTab; label: string }[] = [
  {id:'all',label:'All'}, {id:'notify',label:'Notify'}, {id:'payment',label:'Pickup payment'},
  {id:'driver',label:'Driver pickup'}, {id:'problems',label:'Problems'}
];
const tabs: { id: Tab; label: string }[] = [
  {id:'action',label:'Needs action'}, {id:'waiting',label:'Waiting'}, {id:'driver_wait',label:'Waiting for driver'}, {id:'done',label:'Done'}, {id:'all',label:'All'}
];
const nextLabels: Record<string,string> = { expected:'Mark at warehouse', warehouse:'Mark ready at office', ready:'Send notification',
  pickup:'Mark Payment Paid', handover:'Enter handover code', delivery:'Find driver', offered:'Review offer',
  delivery_time:'Waiting for delivery time', assigned:'Confirm office pickup', waiting_driver:'Waiting for driver',
  driver_problem:'Assign driver', time_problem:'Review time problem', code_problem:'Review code problem' };
const actionReasons: Record<string,string> = { approve:'Staff approved the arrival notification', bulk:'Staff approved arrival notifications',
  choice:'Customer selected a collection method', combine_choice:'Customer answered combined delivery',
  driver:'Driver rejected the offer', driver_price:'Driver entered an agreed price', accept_offer:'Customer accepted the driver offer',
  another_driver:'Customer asked for another driver', delivery_time:'Customer chose the delivery time',
  staff_assign_driver:'Staff assigned a driver', extend_time:'Staff gave more time', driver_timeout:'Driver agreement time expired',
  driver_offer:'Free driver offered the shipment', driver_problem:'No driver found; shipment moved to Problems',
  paid:'Staff confirmed pickup payment', payment_reminder:'Payment reminder sent to customer', switch_pickup:'Switched to pickup; no driver assigned',
  dispatch:'Staff requested a driver search', collect:'Staff verified the pickup handover', deliver:'Staff verified the delivery handover',
  driver_pickup:'Staff confirmed the driver picked up the shipment', retry_driver:'Staff requested another driver',
  office_code:'Office pickup code sent to the driver', reminder:'No customer reply after 24 hours, so a reminder was sent',
  staff_alert:'No reply after the reminder; staff review requested' };

function group(stage: string): Exclude<Tab,'all'> {
  if (stage === 'waiting_driver') return 'driver_wait';
  if (['collected','delivered','cancelled'].includes(stage)) return 'done';
  if (['expected','warehouse','ready','pickup','handover','driver_problem','code_problem','return_pending','assigned','time_problem'].includes(stage)) return 'action';
  return 'waiting';
}
function actionGroup(s: any, stage: string): Exclude<ActionTab,'all'> | null {
  if (group(stage) !== 'action') return null;
  if (stage === 'driver_problem' || stage === 'time_problem' || stage === 'code_problem' || stage === 'return_pending' || s.staffAlertAt) return 'problems';
  if (['expected','warehouse','ready'].includes(stage)) return 'notify';
  if (['pickup','handover'].includes(stage)) return 'payment';
  if (stage === 'assigned') return 'driver';
  return null;
}
function duration(s: any, now: number) {
  const time = s.statusSince ?? [...(s.history ?? [])].reverse().find((h: any) => 'status' in h.changes)?.time;
  const mins = Math.floor((now - Date.parse(time ?? '')) / 60000);
  if (!now || !Number.isFinite(mins)) return 'Unknown';
  if (mins < 1) return 'Under 1 min';
  return mins < 60 ? `${mins} min` : mins < 1440 ? `${Math.floor(mins/60)} hr ${mins%60} min` : `${Math.floor(mins/1440)} days ${Math.floor(mins%1440/60)} hr`;
}
function Timeline({ s, activity }: { s: any; activity: any[] }) {
  const entries: {time:string; text:string; kind:string}[] = (s.history ?? []).map((h: any) => ({ time:h.time,
    text:h.reason ?? Object.entries(h.changes).map(([k,v]) => `${k}: ${v}`).join(' · '),
    kind:['delivered','collected','ready'].includes(h.changes.status) ? 'complete' : h.changes.status === 'warehouse' ? 'warehouse' : 'update' }));
  for (const entry of activity.filter(a => a.id === shipmentKey(s))) if (actionReasons[entry.action]) entries.push({ time:entry.time,
    text:actionReasons[entry.action], kind:['staff_alert','reminder','retry_driver','driver_timeout','driver_problem'].includes(entry.action) ? 'attention' : 'message' });
  entries.sort((a,b) => Date.parse(a.time) - Date.parse(b.time));
  return <div className="detail-timeline"><h3>Timeline</h3>{entries.length ? <ol className="popup-timeline">{entries.map((entry,i) =>
    <li key={i} className={'event-' + entry.kind}><span className="timeline-dot" /><div className="timeline-event">
      <div className="event-meta"><span className="event-label">{({complete:'Completed',warehouse:'Warehouse',update:'Update',message:'Message',attention:'Attention'} as Record<string,string>)[entry.kind]}</span>
        <small>{new Date(entry.time).toLocaleString()}</small></div><p>{entry.text}</p></div></li>)}</ol> : <p className="muted">No recorded activity yet.</p>}</div>;
}

function NextAction({ s, stage, locations, drivers, shipments, busy, act }: {
  s: any; stage: string; locations: any[]; drivers: any[]; shipments: any[]; busy: boolean; act: Props['act'];
}) {
  const id = shipmentKey(s);
  const pickup = fulfillmentOf(s) === 'pickup';
  const fees = feeSummary(s, shipments);
  const loadInfo = deliveryLoad(s, shipments);
  const vehicle = requiredVehicle(loadInfo.kg);
  const freeSuitable = drivers.filter(d => d.free && isSuitableDriver(d, loadInfo.kg));
  const driver = drivers.find(d => d.id === s.driver);

  function assignDriverForm() {
    if (!freeSuitable.length) return <p className="muted">No free suitable {vehicle} driver for {loadInfo.kg} kg. Give more time or switch to pickup.</p>;
    return <form className="detail-action-form" onSubmit={e => {
      e.preventDefault(); const f = new FormData(e.currentTarget);
      const price = String(f.get('price') ?? '').trim();
      void act('staff_assign_driver', id, { driverId: f.get('driver'), ...(price ? { price: Number(price) } : {}) });
    }}>
      <label>Assign a free suitable driver ({vehicle}, {loadInfo.kg} kg)<select name="driver" required defaultValue={freeSuitable[0]?.id}>
        {freeSuitable.map(d => <option key={d.id} value={d.id}>{d.name} · {d.vehicle} · max {d.maxKg} kg</option>)}
      </select></label>
      <label>Agreed price (SOS, optional)<input name="price" type="number" min="1" step="any" placeholder="Leave empty to agree later" /></label>
      <button disabled={busy}>Assign driver</button>
    </form>;
  }
  function staffControls(showExtend = true) {
    return <div className="actions">
      {showExtend && <button className="secondary" disabled={busy} onClick={() => act('extend_time', id)}>Give more time</button>}
      <button className="secondary" disabled={busy} onClick={() => act('switch_pickup', id)}>Switch to pickup</button>
    </div>;
  }
  function paymentConfirmation() { return null; }

  if (stage === 'return_pending') return <button disabled={busy} onClick={() => act('confirm_return',id)}>Confirm cargo returned</button>;
  if (stage === 'code_problem') return <p className="attention-note">{s.problemReason} · Step: {s.problemStep}</p>;
  if (stage === 'expected' || stage === 'warehouse') {
    const type = stage === 'expected' ? 'warehouse' : 'office';
    const places = locations.filter(l => l.type === type);
    return <form className="detail-action-form" onSubmit={e => {
      e.preventDefault(); const f = new FormData(e.currentTarget); void act('advance',id,{locationId:f.get('location')});
    }}><label>{type === 'warehouse' ? 'Warehouse' : 'Office'}<select name="location" required defaultValue={places[0]?.id ?? ''}>
      {!places.length && <option value="">No location available</option>}{places.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
      <button disabled={busy || !places.length}>{nextLabels[stage]}</button></form>;
  }
  if (stage === 'ready') return <button disabled={busy} onClick={() => act('approve',id)}>Send notification</button>;
  if (stage === 'notified' || stage === 'combine_choice') return <p className="muted">
    {s.staffAlertAt ? 'Customer has not replied; review needed.' : 'Waiting for the customer to choose pickup or delivery.'}</p>;
  if (stage === 'pickup') return <div className="pickup-panel">
    <p><strong>Ready for pickup</strong> · Pickup pays the shipment fee only. No driver is assigned.</p>
    <p className="muted">{feeLine(s, shipments)}</p>
    <button disabled={busy} onClick={() => act('paid', id)}>Mark Payment Paid</button>
  </div>;
  if (stage === 'handover') return <form className="detail-action-form" onSubmit={e => {
    e.preventDefault(); const code = new FormData(e.currentTarget).get('code'); void act('collect',id,{code});
  }}><label>Customer handover code<input name="code" inputMode="numeric" required placeholder="Enter code" /></label>
    <button disabled={busy}>Confirm collected</button></form>;
  if (stage === 'offered') return <div className="detail-action-form">
    {driver ? <p><strong>{driver.name}</strong> · {driver.phone}<br />{driver.vehicle} · {driver.plate} · max {driver.maxKg} kg</p> : null}
    {Number(s.deliveryPrice) > 0
      ? <p className="attention-note">Driver entered {formatAmount(s.deliveryPrice)} SOS. Waiting for the customer: Accept offer or Another driver.</p>
      : <p className="muted">Waiting for the driver to enter the agreed price.</p>}
    {s.offerExpiresAt && <p className="muted">Agreement deadline: {new Date(s.offerExpiresAt).toLocaleString()}</p>}
    {freeSuitable.length > 0 && <details><summary>Assign another driver</summary>{assignDriverForm()}</details>}
    {staffControls()}
  </div>;
  if (stage === 'delivery_time') return <div className="detail-action-form">
    {driver ? <p><strong>{driver.name}</strong> · {driver.phone} · {driver.vehicle} · {driver.plate}</p> : null}
    <p className="muted">Offer accepted{Number(s.deliveryPrice) > 0 ? ` at ${formatAmount(s.deliveryPrice)} SOS` : ''}. Waiting for the customer to choose the delivery time.</p>
    {staffControls(false)}
  </div>;
  if (stage === 'waiting_driver') return <div className="detail-action-form">
    <p className="muted">Waiting for a free {vehicle} driver for {loadInfo.kg} kg{s.driverWaitUntil ? ` until ${new Date(s.driverWaitUntil).toLocaleString()}` : ''}.</p>
    {assignDriverForm()}
    {staffControls()}
  </div>;
  if (stage === 'driver_problem' || stage === 'time_problem') return <div className="detail-action-form">
    <p className="attention-note">{s.problemReason ?? 'Driver search needs staff review'} · Shipment is in Problems.</p>
    {stage === 'driver_problem' && assignDriverForm()}
    {staffControls()}
  </div>;
  if (stage === 'delivery') return <div className="detail-action-form">
    <p className="muted">Finding a free suitable driver for {loadInfo.kg} kg ({vehicle}).</p>
    <button disabled={busy} onClick={() => act('dispatch', id)}>Find available driver</button>
  </div>;
  if (stage === 'assigned') return <div className="detail-action-form">
    {driver ? <p><strong>{driver.name}</strong> · {driver.phone} · {driver.vehicle} · {driver.plate}</p> : null}
    {s.deliveryTime && <p className="muted">Delivery time: {new Date(s.deliveryTime).toLocaleString()}</p>}
    {!s.officePickupCode
      ? <button disabled={busy} onClick={() => act('office_code',id)}>Issue office code</button>
      : <form onSubmit={e => {
        e.preventDefault(); const code = new FormData(e.currentTarget).get('code'); void act('driver_pickup',id,{code});
      }}><label>Driver pickup code (office code)<input name="code" inputMode="numeric" required placeholder="Enter driver’s code" /></label>
        <button disabled={busy}>Confirm office pickup</button></form>}
  </div>;
  if (stage === 'picked_up') return <p className="muted">Driver picked up the shipment. Awaiting customer handover code and delivery confirmation. Customer pays {Number(s.deliveryPrice) > 0 ? `${formatAmount(s.deliveryPrice)} SOS` : 'the agreed price'} directly to the driver on delivery.</p>;
  if (stage === 'delivery_confirm' || stage === 'payment_pending') return <p className="muted">Legacy delivery step. Use the driver offer flow for new deliveries.</p>;
  return <p className="muted">{['collected','delivered'].includes(stage) ? 'Workflow complete' : 'Awaiting next update'}</p>;
}

export default function ShipmentWorkspace({ shipments, customers, drivers, locations, activity, busy, act, create, openInbox, openReset, initialLocation, initialFocus }: Props) {
  const [tab, setTab] = useState<Tab>(initialLocation && initialLocation !== 'all' ? 'all' : 'action');
  const [actionTab, setActionTab] = useState<ActionTab>('all');
  const [location, setLocation] = useState(initialLocation ?? 'all');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(initialFocus ?? null);
  const [addOpen, setAddOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [customerId, setCustomerId] = useState('');
  const places = locations.filter(l => ['main office','central warehouse'].includes(l.name.trim().toLowerCase()));
  const customerOf = (s: any) => customers.find(c => c.id === s.customerId);
  const stageOf = (s: any) => shipmentStage(s,locations);
  const base = shipments.filter(s => places.some(l => l.id === s.locationId) && (location === 'all' || s.locationId === location) &&
    `${shipmentKey(s)} ${s.item} ${customerOf(s)?.name ?? ''} ${customerOf(s)?.phone ?? ''}`.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a,b) => shipmentKey(a).localeCompare(shipmentKey(b),undefined,{numeric:true}));
  const actionRows = base.filter(s => group(stageOf(s)) === 'action');
  const rows = base.filter(s => (tab === 'all' || group(stageOf(s)) === tab) &&
    (tab !== 'action' || actionTab === 'all' || actionGroup(s,stageOf(s)) === actionTab));
  const selected = shipments.find(s => shipmentKey(s) === selectedId);
  const stage = selected ? stageOf(selected) : '';
  const ready = rows.filter(s => stageOf(s) === 'ready' && s.ready && s.arrivalDate && s.arrivalDate <= localDate());
  useEffect(() => {
    if (!selected) return;
    const currentGroup = group(shipmentStage(selected, locations));
    if (tab !== 'all' && tab !== currentGroup) setTab(currentGroup);
    if (tab === 'action' && currentGroup === 'action' && actionTab !== 'all') {
      const currentAction = actionGroup(selected, shipmentStage(selected, locations));
      if (currentAction && actionTab !== currentAction) setActionTab(currentAction);
    }
    if (location !== 'all' && location !== selected.locationId) setLocation(selected.locationId);
  }, [selected, locations, tab, location, actionTab]);
  useEffect(() => {
    if (!selectedId) return;
    const handleKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setSelectedId(null); };
    window.addEventListener('keydown',handleKey); return () => window.removeEventListener('keydown',handleKey);
  }, [selectedId]);
  const selectedFees = selected ? feeSummary(selected, shipments) : null;
  return <div className={'shipment-workspace shipment-workspace-new' + (selected ? ' has-detail' : '')}>
    <div className="view-heading"><div><p className="eyebrow">Operations</p><h1>Shipments</h1></div>
      <div className="actions"><button className="secondary compact" onClick={openReset}>Reset demo</button>
        <button className="secondary" onClick={() => setAddOpen(!addOpen)}>{addOpen ? 'Close form' : '+ Add shipment'}</button></div></div>
    {addOpen && <section><h2>Add shipment</h2><form className="shipment-add" onSubmit={async e => {
      e.preventDefault(); const form = e.currentTarget, f = new FormData(form);
      if (await create({ customerId, item:f.get('item'), kg:Number(f.get('kg')),
        shipment_fee:Number(f.get('shipment_fee')), delivery_fee:Number(f.get('delivery_fee')),
        fulfillment:f.get('fulfillment'), arrivalDate:f.get('date'), locationId:f.get('location') })) {
        form.reset(); setSearch(''); setCustomerId(''); setAddOpen(false);
      }
    }}><div className="grid"><label>Search customer<input value={search} onChange={e => { setSearch(e.target.value); setCustomerId(''); }} placeholder="Name or phone" /></label>
      <label>Customer<select value={customerId} required onChange={e => setCustomerId(e.target.value)}><option value="">Choose customer</option>
        {customers.filter(c => `${c.name} ${c.phone}`.toLowerCase().includes(search.trim().toLowerCase())).map(c => <option key={c.id} value={c.id}>{c.name} · {c.phone}</option>)}</select></label>
      <label>Item<input name="item" required /></label><label>Kg<input name="kg" type="number" min="0.01" step="any" required /></label>
      <label>Shipment fee (SOS)<input name="shipment_fee" type="number" min="0" step="any" required /></label>
      <label>Delivery fee (SOS)<input name="delivery_fee" type="number" min="0" step="any" required /></label>
      <label>Fulfillment<select name="fulfillment" required defaultValue="delivery"><option value="delivery">Delivery (paid)</option><option value="pickup">Pickup (shipment fee at office)</option></select></label>
      <label>Expected arrival<input name="date" type="date" required /></label>
      <label>Initial location<select name="location" required defaultValue={places.find(l => l.type === 'warehouse')?.id ?? ''}>
        <option value="">Choose location</option>{places.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label></div>
      <button className="secondary" disabled={busy || !customerId}>Save shipment</button></form></section>}
    {location === 'all' ? <div className="location-split">
      {places.map(l => {
        const items = shipments.filter(s => s.locationId === l.id);
        return <button key={l.id} className={'location-panel ' + (l.type === 'warehouse' ? 'warehouse' : '')}
          onClick={() => { setLocation(l.id); setTab('all'); setActionTab('all'); setQuery(''); setSelectedId(null); }}>
          <span className="location-kicker">Location</span><strong className="location-title">{l.name}</strong>
          <span className="location-total">{items.length} shipments</span>
          <span className="location-stats">{(['action','waiting','done'] as const).map(g => <span key={g}>
            <small>{g === 'action' ? 'Needs action' : g === 'waiting' ? 'Waiting' : 'Done'}</small>
            <b>{items.filter(s => group(stageOf(s)) === g).length}</b></span>)}</span>
          <span className="location-open">View shipments →</span>
        </button>;
      })}
    </div> : <>
    <div className="shipment-location-heading"><button className="secondary compact" onClick={() => {
      setLocation('all'); setSelectedId(null); setQuery('');
    }}>← Locations</button><h2>{places.find(l => l.id === location)?.name ?? 'Location'}</h2></div>
    <div className="shipment-list-surface">
      <div className="shipment-tabs" role="tablist" aria-label="Shipment groups">{tabs.map(t => <button key={t.id} role="tab" aria-selected={tab === t.id}
        className={tab === t.id ? 'active' : ''} onClick={() => { setTab(t.id); setSelectedId(null); }}>{t.label}
        <span>{base.filter(s => t.id === 'all' || group(stageOf(s)) === t.id).length}</span></button>)}</div>
      {tab === 'action' && <div className="shipment-subtabs" role="tablist" aria-label="Needs action categories">
        {actionTabs.map(t => <button key={t.id} role="tab" aria-selected={actionTab === t.id}
          className={actionTab === t.id ? 'active' : ''} onClick={() => { setActionTab(t.id); setSelectedId(null); }}>
          {t.label} <span>{t.id === 'all' ? actionRows.length : actionRows.filter(s => actionGroup(s,stageOf(s)) === t.id).length}</span>
        </button>)}
      </div>}
      <div className="shipment-list-filters"><label>Search<input value={query} onChange={e => setQuery(e.target.value)} placeholder="Shipment or customer" /></label>
        <label>Location<select value={location} onChange={e => { setLocation(e.target.value); setSelectedId(null); }}>
          <option value="all">All locations</option>{places.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
        <button className="secondary compact" disabled={busy || !ready.length} onClick={() => act('bulk','',{
          ids:ready.map(s => shipmentKey(s)) })}>Send all ready</button></div>
      <div className="shipment-table-wrap"><table className="shipment-table compact-shipments"><thead><tr>
        <th>Shipment</th><th>Customer</th><th>Status</th><th>Next action</th></tr></thead><tbody>
        {rows.map(s => {
          const id = shipmentKey(s), current = stageOf(s), needs = group(current) === 'action';
          return <tr key={id} className={selectedId === id ? 'selected-row' : ''} onClick={() => setSelectedId(id)}>
            <td><strong>{s.item}</strong><small>{id} · {fulfillmentOf(s) === 'pickup' ? 'Pickup' : 'Delivery'}</small></td><td>{customerOf(s)?.name ?? s.customerId}</td>
            <td><span className={'status-pill state-' + current}>{stageLabel(s, current)}</span></td>
            <td><button className={needs ? 'row-action' : 'quiet-action'} onClick={e => { e.stopPropagation(); setSelectedId(id); }}>
              {needs ? nextLabels[current] ?? 'Review' : current === 'picked_up' ? 'View shipment' : group(current) === 'done' ? 'View details' : 'View waiting'}</button></td>
          </tr>;
        })}
      </tbody></table></div>
      {!rows.length && <p className="empty-list">No shipments in this view.</p>}
    </div>
    </>}
    {selected && <aside className="shipment-detail" aria-label="Shipment details"><header className="detail-header">
      <div><p className="eyebrow">Shipment {shipmentKey(selected)}</p><h2>{selected.item}</h2></div>
      <button className="secondary compact" onClick={() => setSelectedId(null)} aria-label="Close shipment details">Close</button></header>
      <div className="detail-body"><span className={'status-pill state-' + stage}>{stageLabel(selected, stage)}</span>
        <dl className="detail-facts"><div><dt>Customer</dt><dd>{customerOf(selected)?.name ?? selected.customerId}</dd></div>
          <div><dt>Phone</dt><dd>{customerOf(selected)?.phone ?? '—'}</dd></div>
          {selected.driver && (() => { const driver = drivers.find(d => d.id === selected.driver); return driver && <>
            <div><dt>Driver</dt><dd>{driver.name} · {driver.id}</dd></div>
            <div><dt>Driver phone</dt><dd>{driver.phone ?? '—'}</dd></div>
            <div><dt>Vehicle</dt><dd>{driver.vehicle} · {driver.plate}</dd></div>
            <div><dt>Max kg</dt><dd>{driver.maxKg} kg</dd></div></>; })()}
          <div><dt>Location</dt><dd>{locations.find(l => l.id === selected.locationId)?.name ?? 'Not set'}</dd></div>
          <div><dt>Arrival date</dt><dd>{selected.arrivalDate || 'Not set'}</dd></div>
          <div><dt>Weight</dt><dd>{selected.kg} kg · needs {requiredVehicle(selected.kg)}</dd></div>
          <div><dt>Fulfillment</dt><dd>{selectedFees?.fulfillment === 'pickup' ? 'Pickup' : 'Delivery'}</dd></div>
          {selectedFees?.fulfillment === 'pickup' ? <>
            <div><dt>Shipment fee</dt><dd>{formatAmount(selectedFees.shipmentFee)} SOS · {selectedFees.shipmentFeePaid ? 'Paid' : 'Unpaid'}</dd></div>
            <div><dt>Total</dt><dd>{formatAmount(selectedFees.total)} SOS · {selectedFees.paid ? 'Paid' : 'Unpaid'}</dd></div>
          </> : <>
            <div><dt>Shipment fee</dt><dd>{formatAmount(selectedFees?.shipmentFee)} SOS · Paid</dd></div>
            <div><dt>Delivery fee</dt><dd>{formatAmount(selectedFees?.requiredDeliveryFee)} SOS · Paid</dd></div>
            {Number(selected.deliveryPrice) > 0 && <div><dt>Agreed delivery price</dt><dd>{formatAmount(selected.deliveryPrice)} SOS · Paid to driver on delivery</dd></div>}
          </>}
          {selected.deliveryTime && <div><dt>Delivery time</dt><dd>{new Date(selected.deliveryTime).toLocaleString()}</dd></div>}
          {selected.offerExpiresAt && <div><dt>Agreement deadline</dt><dd>{new Date(selected.offerExpiresAt).toLocaleString()}</dd></div>}
          {selected.driverWaitUntil && selected.status === 'waiting_driver' && <div><dt>Waiting until</dt><dd>{new Date(selected.driverWaitUntil).toLocaleString()}</dd></div>}
        </dl>
        {selected.deliveryId && <div className="detail-next"><h3>Combined delivery</h3><p>{selected.deliveryId}</p>
          {(() => { const owner = selected.combinedOwner ? shipments.find(r => shipmentKey(r) === selected.combinedOwner) : selected;
            if (!owner) return null;
            const load = deliveryLoad(owner,shipments);
            return <><ul>{deliveryItems(owner,shipments).map(r => <li key={shipmentKey(r)}>{shipmentKey(r)} · {r.item} · {r.kg} kg · {formatAmount(r.shipment_fee ?? r.fee)} SOS</li>)}</ul>
              <p>{load.kg} kg · {feeLine(owner, shipments)}</p>
              {selected.combinedOwner && <button className="secondary" onClick={() => setSelectedId(shipmentKey(owner))}>Open delivery</button>}</>;
          })()}</div>}
        {!selected.combinedOwner && <div className="detail-next"><h3>Next action</h3><NextAction key={shipmentKey(selected) + stage} s={selected} stage={stage}
          locations={places} drivers={drivers} shipments={shipments} busy={busy} act={act} /></div>}
        {openInbox && !selected.combinedOwner && <div className="actions">
          <button className="secondary compact" onClick={() => openInbox('customer', selected.customerId)}>Open customer chat</button>
          {selected.driver && <button className="secondary compact" onClick={() => openInbox('driver', selected.driver)}>Open driver chat</button>}
        </div>}
        {selected.refundNeeded && <p className="attention-note">Refund needed</p>}
        {selected.cancelReason && <p>Cancellation reason · {selected.cancelReason}</p>}
        {!selected.combinedOwner && ['delivery','offered','delivery_time','waiting_driver','driver_problem','assigned','picked_up','code_problem'].includes(stage) && <details className="detail-next"><summary>Cancel delivery</summary>
          <form className="detail-action-form" onSubmit={e => { e.preventDefault(); const reason = new FormData(e.currentTarget).get('reason');
            void act('cancel_shipment',shipmentKey(selected),{reason}); }}><label>Reason<input name="reason" required maxLength={500} /></label>
            <button disabled={busy}>Confirm cancellation</button></form></details>}
        <Timeline s={selected} activity={activity} />
      </div></aside>}
  </div>;
}
