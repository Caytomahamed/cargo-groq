'use client';

type ActivityEvent = { step?: number; kind?: string; detail?: unknown };
type ActivityEntry = { id?: string; action?: string; time?: string; events?: ActivityEvent[] };

function cleanDetail(detail: unknown) {
  const text = typeof detail === 'string' ? detail : JSON.stringify(detail ?? '');
  return text.replace(/\*\d{4}\*/g, '[code hidden]');
}

export default function AgentActivity({ activity, onShipment }: {
  activity: ActivityEntry[];
  onShipment?: (id: string) => void;
}) {
  const entries = Array.isArray(activity) ? activity : [];
  return <section>
    <h2>Loop history</h2>
    <p className="muted">Loop steps and simulated messages appear here.</p>
    {entries.length ? entries.map((entry, i) => <article key={`${entry.id ?? 'entry'}-${entry.time ?? i}-${i}`} className="shipment">
      <div className="card-heading">
        <strong>Shipment {entry.id ?? '—'} · {entry.action ?? 'action'}</strong>
        {onShipment && entry.id && <button className="secondary compact" onClick={() => onShipment(String(entry.id))}>Open shipment</button>}
      </div>
      <p className="muted">{entry.time ? new Date(entry.time).toLocaleString() : ''}</p>
      {(entry.events ?? []).map((event, j) => <pre key={j}>Step {event.step ?? 0} · {event.kind ?? 'event'} · {cleanDetail(event.detail)}</pre>)}
    </article>) : <p>No actions yet.</p>}
  </section>;
}
