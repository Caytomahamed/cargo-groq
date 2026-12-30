'use client';
import { useState, type FormEvent } from 'react';

export default function EditPerson({ kind, person, saved }: { kind: 'customers' | 'drivers'; person: any; saved: () => Promise<void> }) {
  const [error, setError] = useState('');
  const fields = kind === 'customers' ? ['name', 'phone', 'area'] : ['name', 'phone', 'vehicle', 'plate', 'maxKg'];
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const details = e.currentTarget.closest('details');
    const data = Object.fromEntries(new FormData(e.currentTarget));
    const r = await fetch('/api/records', { method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind, id: person.id, data }) });
    if (!r.ok) return setError((await r.json()).error);
    setError('');
    details?.removeAttribute('open');
    await saved();
  }
  return <details><summary>Edit</summary><form onSubmit={save}>
    {fields.map((f) => <label key={f}>{f}<input name={f} required defaultValue={person[f] ?? ''} /></label>)}
    <button>Save</button>{error && <p role="alert">{error}</p>}
  </form></details>;
}
