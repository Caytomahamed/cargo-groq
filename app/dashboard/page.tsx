'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import EditPerson from '../edit-person';
import ShipmentWorkspace from '../shipment-workspace';
import CargoInsights from '../cargo-insights';
import LocationsWorkspace from '../locations-workspace';
import AgentActivity from '../agent-activity';
import { inboxSlots } from '../inbox-order';
import { driverStats } from '../../agent/driver-stats';

const forms = {
  customers: [['name','Name'],['phone','Phone'],['area','Area'],['item','Item'],['kg','Kg'],['shipment_fee','Shipment fee (SOS)'],['delivery_fee','Delivery fee (SOS)']],
  drivers: [['name','Name'],['phone','Phone'],['vehicle','Vehicle (Motorcycle for up to 10 kg, Car above 10 kg)'],['plate','Plate'],['maxKg','Maximum kg the vehicle can carry']],
};
type Kind = keyof typeof forms;
const numeric = new Set(['kg','shipment_fee','delivery_fee','maxKg']);
type Records = { customers: any[]; drivers: any[]; shipments: any[]; locations: any[] };
const staffTabs = ['Overview', 'Cargo assistant', 'Customers', 'Drivers', 'Locations', 'Shipments', 'Agent activity'] as const;
type StaffTab = typeof staffTabs[number];

export default function Dashboard() {
  const [records, setRecords] = useState<Records | null>(null);
  const [activity, setActivity] = useState<any[]>([]);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [timing, setTiming] = useState({ offerMinutes: 5, waitingMinutes: 5 });
  const [tab, setTab] = useState<StaffTab>('Overview');
  const [shipmentLocation, setShipmentLocation] = useState('all');
  const [shipmentFocus, setShipmentFocus] = useState<string | null>(null);
  const [directorySearch, setDirectorySearch] = useState('');
  const resetDialog = useRef<HTMLDialogElement>(null);
  const [resetError, setResetError] = useState('');
  function openReset() { setResetError(''); resetDialog.current?.showModal(); }
  async function resetDemo() {
    setBusy(true); setResetError('');
    try {
      const r = await fetch('/api/demo', { method:'POST' }); const result = await r.json();
      if (!r.ok) throw new Error(result.error || 'Could not reset demo data');
      await refresh(); setNotice('Demo data restored.'); resetDialog.current?.close();
    } catch (e) { setResetError(e instanceof Error ? e.message : 'Could not reset demo data'); }
    finally { setBusy(false); }
  }
  const mainLocations = (records?.locations ?? []).filter(l => ['main office','central warehouse'].includes(l.name.trim().toLowerCase()));
  const matchesDirectory = (p: any) => `${p.name ?? ''} ${p.phone ?? ''} ${p.plate ?? ''}`.toLowerCase().includes(directorySearch.trim().toLowerCase());
  async function refresh() {
    const r = await fetch('/api/records', { cache: 'no-store' });
    if (!r.ok) throw new Error('Could not load records');
    setRecords(await r.json());
    const log = await fetch('/api/actions', { cache: 'no-store' });
    if (log.ok) setActivity(await log.json());
  }
  async function act(action: string, id: string, extra: Record<string,unknown> = {}) {
    setBusy(true); setNotice('Running…');
    try {
      const r = await fetch('/api/actions', { method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({ action, id, ...extra }) });
      const result = await r.json();
      if (!r.ok) throw new Error(result.error || 'Action failed');
      const review = result.events?.find((event: any) => event.kind === 'staff');
      setNotice(review ? review.detail : 'Action completed');
    } catch (e) { setNotice(e instanceof Error ? e.message : 'Action failed'); }
    finally { setBusy(false); await refresh().catch(() => {}); }
  }
  useEffect(() => {
    refresh().catch(e => setNotice(e.message));
    void fetch('/api/settings').then(r => r.json()).then(s => {
      if (Number(s.offerMinutes) > 0 && Number(s.waitingMinutes) > 0)
        setTiming({ offerMinutes: Number(s.offerMinutes), waitingMinutes: Number(s.waitingMinutes) });
    }).catch(() => {});
    const timer = setInterval(() => { void refresh().catch(() => {}); }, 5000);
    return () => clearInterval(timer);
  }, []);
  async function saveTiming(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const next = { offerMinutes: Number(f.get('offerMinutes')), waitingMinutes: Number(f.get('waitingMinutes')) };
    setBusy(true);
    try {
      const r = await fetch('/api/settings',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(next)});
      const result = await r.json();
      if (!r.ok) throw new Error(result.error || 'Could not save timing settings');
      setTiming({ offerMinutes: result.offerMinutes, waitingMinutes: result.waitingMinutes });
      setNotice('Timing settings saved.');
    } catch (e) { setNotice(e instanceof Error ? e.message : 'Could not save timing settings'); }
    finally { setBusy(false); }
  }
  async function createShipment(data: Record<string,unknown>) {
    setBusy(true);
    try {
      const r = await fetch('/api/shipments', { method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(data) });
      const result = await r.json();
      if (!r.ok) throw new Error(result.error || 'Could not add shipment');
      setNotice('Added shipment ' + result.id); await refresh(); return true;
    } catch (e) { setNotice(e instanceof Error ? e.message : 'Could not add shipment'); return false; }
    finally { setBusy(false); }
  }
  async function submit(e: FormEvent<HTMLFormElement>, kind: Kind) {
    e.preventDefault();
    const form = e.currentTarget;
    const data: Record<string, string | number> = Object.fromEntries(new FormData(form)) as Record<string,string>;
    for (const k of numeric) if (k in data) data[k] = Number(data[k]);
    setBusy(true);
    try {
      const r = await fetch('/api/records', { method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({ kind, data }) });
      const result = await r.json();
      if (!r.ok) throw new Error(result.error || 'Could not save');
      setNotice('Added ' + result.id); form.reset(); await refresh();
    } catch (e) { setNotice(e instanceof Error ? e.message : 'Request failed'); }
    finally { setBusy(false); }
  }
  return <div className="shell"><aside className="sidebar"><div className="brand">Cargo Desk</div><p className="muted">Staff dashboard</p>
    <nav className="staff-tabs" aria-label="Staff workspace tabs"><span>Staff workspace</span>
      {staffTabs.map(t => <button key={t} className={tab === t ? 'active' : ''} aria-current={tab === t ? 'page' : undefined}
        onClick={() => { setTab(t); setNotice(''); setDirectorySearch(''); setShipmentLocation('all'); setShipmentFocus(null); }}>{t}</button>)}</nav>
    <form method="post" action="/api/login"><button name="logout" value="1" className="secondary">Log out</button></form>
  </aside><main>
    {notice && <p className="notice" role="status">{notice}</p>}
    <>
      {tab !== 'Shipments' && <div className="view-heading"><div><p className="eyebrow">Staff workspace</p><h1>{tab === 'Overview' ? 'Cargo staff dashboard' : tab}</h1><p className="muted">{tab === 'Overview' ? 'Manage arrivals, drivers and agent activity.' : 'Manage ' + tab.toLowerCase() + ' from this tab.'}</p></div>
        </div>}
      {tab === 'Overview' && <><div className="stats"><div><small>Customers</small><strong>{records?.customers.length ?? '—'}</strong></div>
        <div><small>Drivers available</small><strong>{records?.drivers.filter(d => d.free).length ?? '—'}</strong></div>
        <div><small>Awaiting approval</small><strong>{records?.shipments.filter(s => s.status === 'arrived').length ?? '—'}</strong></div></div>
      <section><h2>Workspace sections</h2><div className="quick-links">{staffTabs.slice(1).map(t => <button className="quick-link" key={t} onClick={() => setTab(t)}><strong>{t}</strong><span>Open section →</span></button>)}</div></section>
      <section><h2>Demo data</h2><p className="muted">Restore the sample shipment workflow for testing.</p><button className="secondary" onClick={openReset}>Reset demo data</button></section>
      <section><h2>Timing settings</h2>
        <form className="timing-form" onSubmit={saveTiming}>
          <label>Driver agreement / offer limit (minutes)<input name="offerMinutes" type="number" min="0.1" max="1440" step="0.1" required value={timing.offerMinutes}
            onChange={e => setTiming(t => ({ ...t, offerMinutes: Number(e.target.value) }))} /></label>
          <label>No-driver waiting limit (minutes)<input name="waitingMinutes" type="number" min="0.1" max="1440" step="0.1" required value={timing.waitingMinutes}
            onChange={e => setTiming(t => ({ ...t, waitingMinutes: Number(e.target.value) }))} /></label>
          <button disabled={busy}>Save timing</button>
        </form>
        <p className="muted">Both limits default to 5 minutes. Changes apply to new offers and waiting windows.</p></section></>}
      {tab === 'Cargo assistant' && <CargoInsights records={records} />}
      {(['Customers','Drivers'] as StaffTab[]).includes(tab) && <div className="grid">{(Object.keys(forms) as Kind[]).filter(kind => kind === tab.toLowerCase()).map(kind => <section key={kind}>
        <details className="add-panel"><summary className="button primary">+ Add {kind === 'customers' ? 'customer' : kind === 'drivers' ? 'driver' : 'location'}</summary>
        <h2>{kind === 'customers' ? 'Add customer and shipment' : kind === 'drivers' ? 'Add driver' : 'Add location'}</h2>
        <form onSubmit={e => submit(e, kind)}>{forms[kind].map(([key,label]) => <label key={key}>{label}
          {key === 'type' ? <select name={key} required><option value="office">Office</option><option value="warehouse">Warehouse</option><option value="other">Other</option></select> : <input name={key} required type={numeric.has(key) ? 'number' : 'text'}
            placeholder={key === 'vehicle' ? 'Motorcycle or Car' : undefined}
            min={numeric.has(key) ? (key.toLowerCase().includes('kg') ? '0.01' : '0') : undefined} step={numeric.has(key) ? 'any' : undefined}/>}
          </label>)}{kind === 'customers' && <><label>Fulfillment<select name="fulfillment" required defaultValue="delivery"><option value="delivery">Delivery (paid)</option><option value="pickup">Pickup (shipment fee at office)</option></select></label>
          <label>Arrival date<input name="arrivalDate" type="date" required /></label>
          <label>Arrival location<select name="locationId" required defaultValue=""><option value="">Choose location</option>
            {mainLocations.map(l => <option key={l.id} value={l.id}>{l.name} · {l.type}</option>)}</select></label></>}
          <button disabled={busy}>Save {kind === 'customers' ? 'customer' : kind === 'drivers' ? 'driver' : 'location'}</button></form></details>
      </section>)}</div>}
      {tab === 'Shipments' && <ShipmentWorkspace shipments={records?.shipments ?? []} customers={records?.customers ?? []} drivers={records?.drivers ?? []}
        locations={records?.locations ?? []} activity={activity} busy={busy} act={act} create={createShipment} openReset={openReset}
        initialLocation={shipmentLocation} initialFocus={shipmentFocus} />}
      {tab === 'Locations' && <LocationsWorkspace locations={mainLocations} shipments={records?.shipments ?? []}
        onOpen={id => { setShipmentLocation(id); setShipmentFocus(null); setTab('Shipments'); }}
        onSave={async (id,address) => {
          try {
            const r = await fetch('/api/records',{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({id,address})});
            if (!r.ok) throw new Error((await r.json()).error); await refresh(); setNotice('Address saved.');
          } catch (error) { setNotice(error instanceof Error ? error.message : 'Could not save address'); }
        }} />}
      {tab === 'Agent activity' && <AgentActivity activity={activity} onShipment={id => {
        setShipmentLocation('all'); setShipmentFocus(id); setTab('Shipments');
      }} />}
      {tab === 'Customers' && <section><h2>Customer directory</h2><label>Search customers<input value={directorySearch} onChange={e => setDirectorySearch(e.target.value)} placeholder="Name or phone" /></label>
        <div className="table-wrap"><table><thead><tr><th>Name</th><th>Phone</th><th>Area</th><th>Shipments</th><th>Action</th></tr></thead>
        <tbody>{records?.customers.filter(matchesDirectory).map(c => <tr key={c.id}><td>{c.name}</td><td>{c.phone || 'Missing'}</td><td>{c.area || '—'}</td><td>{records.shipments.filter(s => s.customerId === c.id).length}</td>
          <td><EditPerson kind="customers" person={c} saved={refresh} /></td></tr>)}</tbody></table></div></section>}
      {tab === 'Drivers' && <section><h2>Driver directory</h2><label>Search drivers<input value={directorySearch} onChange={e => setDirectorySearch(e.target.value)} placeholder="Name, phone or plate" /></label>
        <div className="table-wrap"><table><thead><tr><th>Name</th><th>Phone</th><th>Vehicle</th><th>Plate</th><th>Capacity</th><th>Rating</th><th>Deliveries</th><th>Availability</th><th>Action</th></tr></thead>
        <tbody>{records?.drivers.filter(matchesDirectory).map(d => { const stats = driverStats(d.id,records.shipments); return <tr key={d.id}><td>{d.name || d.id}</td><td>{d.phone || 'Missing'}</td><td>{d.vehicle}</td><td>{d.plate || '—'}</td><td>{d.maxKg} kg</td>
          <td>{stats.average == null ? '—' : `${stats.average.toFixed(1)} / 5`} <small>({stats.ratingCount})</small></td><td>{stats.deliveries}</td>
          <td><span className={'status-pill ' + (d.free ? '' : 'muted-pill')}>{d.free ? 'Free' : 'Busy'}</span></td><td><EditPerson kind="drivers" person={d} saved={refresh} /></td></tr>; })}</tbody></table></div></section>}
    </>
    <dialog ref={resetDialog} className="timeline-dialog reset-dialog"><div className="dialog-heading"><div><p className="eyebrow">Testing tools</p><h2>Reset demo data?</h2></div></div>
      <div className="reset-content"><p>This restores Nasriin, drivers Cayto (car) and a motorcycle driver, and five demo shipments to Expected at Central warehouse. Demo activity is cleared and the demo drivers are freed. Other records are kept.</p>
        {resetError && <p className="attention-note" role="alert">{resetError}</p>}
        <div className="actions"><button className="secondary" disabled={busy} onClick={() => resetDialog.current?.close()}>Cancel</button>
          <button disabled={busy} onClick={resetDemo}>{busy ? 'Restoring…' : 'Restore demo data'}</button></div></div>
    </dialog>
  </main></div>;
}
