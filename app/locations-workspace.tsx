'use client';

import { useState, type FormEvent } from 'react';
import { shipmentStage } from '../agent/shipments';

type Props = {
  locations: any[];
  shipments: any[];
  onOpen: (id: string) => void;
  onSave: (id: string, address: string) => void | Promise<void>;
};

type Counts = { action: number; waiting: number; done: number };

function group(stage: string): keyof Counts {
  if (['collected','delivered','cancelled'].includes(stage)) return 'done';
  if (['expected','warehouse','ready','pickup','handover','driver_problem','code_problem','return_pending','assigned','time_problem'].includes(stage)) return 'action';
  return 'waiting';
}

function LocationCard({ location, total, counts, onOpen, onSave }: {
  location: any; total: number; counts: Counts;
  onOpen: Props['onOpen']; onSave: Props['onSave'];
}) {
  const [saving, setSaving] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const address = String(new FormData(e.currentTarget).get('address') ?? '').trim();
    if (!address) return;
    setSaving(true);
    try { await onSave(location.id, address); }
    finally { setSaving(false); }
  }
  const typeLabel = location.type === 'warehouse' ? 'Warehouse' : location.type === 'office' ? 'Office' : location.type || 'Location';
  return <article className={'location-panel location-card' + (location.type === 'warehouse' ? ' warehouse' : '')}>
    <span className="location-kicker">{typeLabel}</span>
    <strong className="location-title">{location.name}</strong>
    <span className="location-total">{total} {total === 1 ? 'shipment' : 'shipments'}</span>
    {location.hours && <p className="muted">{location.hours}</p>}
    <div className="location-stats">
      <span className={counts.action ? 'attention-stat' : undefined}><small>Needs action</small><b>{counts.action}</b></span>
      <span><small>Waiting</small><b>{counts.waiting}</b></span>
      <span><small>Done</small><b>{counts.done}</b></span>
    </div>
    <form className="location-address" onSubmit={submit}>
      <label>Address or directions<input name="address" defaultValue={location.address ?? ''} placeholder="Street, area or landmark" required maxLength={300} /></label>
      <button className="secondary" disabled={saving}>{saving ? 'Saving…' : 'Save address'}</button>
    </form>
    <button type="button" className="secondary location-open-button" onClick={() => onOpen(location.id)}>View shipments →</button>
  </article>;
}

export default function LocationsWorkspace({ locations, shipments, onOpen, onSave }: Props) {
  if (!locations.length) return <section><p className="muted">No main office or warehouse locations yet.</p></section>;
  return <div className="location-split">
    {locations.map(l => {
      const items = shipments.filter(s => s.locationId === l.id);
      const counts: Counts = { action: 0, waiting: 0, done: 0 };
      for (const s of items) counts[group(shipmentStage(s, locations))]++;
      return <LocationCard key={l.id} location={l} total={items.length} counts={counts} onOpen={onOpen} onSave={onSave} />;
    })}
  </div>;
}
