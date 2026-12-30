'use client';

import { useEffect, useRef, useState } from 'react';
import { shipmentKey } from '../agent/shipments';
import { driverJobsFor, inboxSlots } from './inbox-order';
import { deliveryLabel } from '../agent/combined-delivery';
import DriverPerformance from './driver-performance';

type Props = {
  role: 'customer' | 'driver'; people: any[]; person: any; shipments: any[]; activity: any[];
  select: (id: string) => void; exit: () => void; busy: boolean;
  respond: (action: string, id: string, answer: string) => void;
};
type Message = { text: string; outgoing: boolean; time: string; shipment: string };
function MessageText({ text }: { text: string }) {
  const localText = text.replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/g, value => new Date(value).toLocaleString());
  return <>{localText.split(/(\*\d{4}\*)/g).map((part,i) => /^\*\d{4}\*$/.test(part)
    ? <strong className="handover-code" key={i}>{part.slice(1,-1)}</strong> : part)}</>;
}

export default function ConversationPreview({ role, people, person, shipments, activity, select, exit, busy, respond }: Props) {
  const historyRef = useRef<HTMLDivElement>(null);
  function initialSlots() { return inboxSlots(people, person?.id, role); }
  const [slotIds, setSlotIds] = useState<string[]>(initialSlots);
  useEffect(() => { if (!slotIds.length && people.length) setSlotIds(initialSlots()); }, [people, slotIds.length]);
  const assigned = role === 'driver' ? driverJobsFor(shipments, person?.id) : shipments.filter(s => s.customerId === person?.id);
  const isPending = (s: any) => role === 'customer'
    ? ['notified','combine_choice','offered','delivery_time'].includes(s.status)
    : s.status === 'offered' && s.driver === person?.id;
  const pending = assigned.filter(isPending);
  const visiblePeople = slotIds.map(id => people.find(p => p.id === id)).filter(Boolean);
  function needsReply(p: any) {
    return shipments.some(s => role === 'customer'
      ? s.customerId === p.id && ['notified','combine_choice','offered','delivery_time'].includes(s.status)
      : s.driver === p.id && s.status === 'offered');
  }
  const messages: Message[] = [];
  const answerLabels: Record<string,string> = {
    pickup:'Soo qaadasho', delivery:'Gaarsiin', yes:'Yes, deliver', no:'No, pickup',
    accept_offer:'Accept offer', another_driver:'Another driver', reject:'Reject',
  };
  for (const entry of [...activity].reverse()) {
    if (!assigned.some(s => shipmentKey(s) === entry.id)) continue;
    if (role === 'customer' && ['reply','choice','confirm_delivery','accept_offer','another_driver','delivery_time'].includes(entry.action) && entry.message) {
      const text = entry.action === 'delivery_time' ? `Waqtiga: ${new Date(entry.message).toLocaleString()}`
        : answerLabels[entry.action] ?? entry.message;
      messages.push({ text, outgoing:false, time:entry.time, shipment:entry.id });
    }
    if (role === 'driver' && ['driver_price','driver'].includes(entry.action) && entry.message) {
      const text = entry.action === 'driver_price' ? `Qiimaha: ${Number(entry.message).toLocaleString('en-US')} SOS`
        : answerLabels[entry.message] ?? entry.message;
      messages.push({ text, outgoing:false, time:entry.time, shipment:entry.id });
    }
    if (entry.action === role + '_chat' && entry.message)
      messages.push({ text:entry.message, outgoing:false, time:entry.time, shipment:entry.id });
    for (const event of entry.events ?? []) {
      if (event.kind !== 'send_message') continue;
      try {
        const detail = JSON.parse(event.detail);
        const msg = detail.input ?? detail;
        if (msg.to === person?.id && typeof msg.message === 'string')
          messages.push({ text:msg.message, outgoing:true, time:entry.time, shipment:entry.id });
      } catch { /* Older activity may not contain a message. */ }
    }
  }
  // A seeded or older pending offer may have no chat history yet.
  for (const s of pending) {
    if (!messages.some(m => m.outgoing && m.shipment === shipmentKey(s)))
      messages.push({ shipment:shipmentKey(s), outgoing:true, time:s.statusSince ?? s.createdAt ?? '',
        text: role === 'driver'
          ? `${s.item} · ${s.kg} kg. Fadlan qor qiimaha aad ku heshiiyay.`
          : s.status === 'delivery_time' ? 'Waa la aqbalay. Fadlan dooro taariikhda iyo waqtiga gaarsiinta.'
          : s.status === 'offered' ? (Number(s.deliveryPrice) > 0
            ? `Darawalka ayaa kuu soo baxay. Qiimaha: ${Number(s.deliveryPrice).toLocaleString('en-US')} SOS. Ma aqbashaa?`
            : 'Darawalka ayaa kuu soo baxay. Sug qiimaha uu soo dirayo.')
          : s.status === 'pickup' || s.status === 'handover' ? `Ready for pickup. Xamuul ${Number(s.shipment_fee ?? s.fee ?? 0).toLocaleString('en-US')} SOS.`
          : 'Dooro: Soo qaadasho ama Gaarsiin.' });
  }
  const lastOutgoing = new Map<string,number>();
  messages.forEach((m,i) => { if (m.outgoing) lastOutgoing.set(m.shipment,i); });
  useEffect(() => { if (historyRef.current) historyRef.current.scrollTop = historyRef.current.scrollHeight; }, [person?.id]);

  function buttons(s: any) {
    const id = shipmentKey(s);
    if (role === 'customer') {
      if (s.status === 'combine_choice') return <><button disabled={busy} onClick={() => respond('combine_choice',id,'yes')}>Haa, wada keen</button>
        <button className="secondary" disabled={busy} onClick={() => respond('combine_choice',id,'no')}>Maya, kala saar</button></>;
      if (s.status === 'offered') return <>
        {Number(s.deliveryPrice) > 0
          ? <button disabled={busy} onClick={() => respond('accept_offer',id,'accept')}>Accept offer</button>
          : <span className="muted">Waiting for the driver to enter a price.</span>}
        <button className="secondary" disabled={busy} onClick={() => respond('another_driver',id,'another')}>Another driver</button></>;
      if (s.status === 'delivery_time') return <form className="time-suggest" onSubmit={e => {
        e.preventDefault(); const value = new FormData(e.currentTarget).get('time') as string;
        const date = new Date(value); if (Number.isFinite(date.getTime())) respond('delivery_time',id,date.toISOString());
      }}><label>Delivery date and time<input type="datetime-local" name="time" required /></label><button disabled={busy}>Set delivery time</button></form>;
      if (s.status === 'notified') return <><button disabled={busy} onClick={() => respond('choice',id,'pickup')}>Soo qaadasho</button>
        <button className="secondary" disabled={busy} onClick={() => respond('choice',id,'delivery')}>Gaarsiin</button></>;
      return null;
    }
    if (s.status === 'offered' && s.driver === person?.id) {
      return <>
        {!(Number(s.deliveryPrice) > 0) && <form className="time-suggest" onSubmit={e => {
          e.preventDefault(); const value = new FormData(e.currentTarget).get('price') as string;
          if (value.trim()) respond('driver_price',id,value.trim());
        }}><label>Agreed price (SOS)<input type="number" name="price" min="1" step="any" required /></label><button disabled={busy}>Send price</button></form>}
        {Number(s.deliveryPrice) > 0 && <p className="muted">Price sent: {Number(s.deliveryPrice).toLocaleString('en-US')} SOS. Waiting for the customer.</p>}
        <button className="secondary" disabled={busy} onClick={() => respond('driver',id,'reject')}>Reject</button>
      </>;
    }
    return null;
  }
  return <>
    <div className="view-heading"><div><p className="eyebrow">Conversation workspace</p>
      <h1>{role === 'customer' ? 'Customer' : 'Driver'} inbox</h1><p className="muted">Local conversation preview</p></div>
      <button className="secondary" onClick={exit}>Exit preview</button></div>
    <div className={'chat-layout ' + (role === 'driver' ? 'driver-layout' : '')}><div className="chat-list"><h2>Conversations</h2>
      {visiblePeople.map(p => <button key={p.id} className={'chat-person ' + (p.id === person?.id ? 'chosen' : '')} onClick={() => select(p.id)}>
        <span className="avatar">{(p.name || p.id).slice(0,1).toUpperCase()}</span><span className="person-label"><strong>{p.name || p.id}</strong>
          <small>{p.phone || 'No phone'}</small>{needsReply(p) && <span className="reply-indicator">Reply needed</span>}</span>
      </button>)}
      {!visiblePeople.length && <p className="muted">No conversations available.</p>}
    </div><div className="chat-panel"><header className="chat-header"><span className="avatar">{(person?.name || '?').slice(0,1).toUpperCase()}</span>
      <div><strong>{person?.name || 'Select a record'}{role === 'driver' && person ? ` · ${person.id}` : ''}</strong><small>{person?.phone || 'No phone'}</small></div></header>
      {role === 'driver' && person && <DriverPerformance driverId={person.id} shipments={shipments} />}
      {role === 'driver' && assigned.length > 0 && <div className="driver-jobs" aria-label="Driver jobs">
        {assigned.map(s => <div className="driver-job" key={shipmentKey(s)}><strong>{s.deliveryId ?? shipmentKey(s)} · {s.item}</strong>
          {s.combinedShipmentIds && <pre>{deliveryLabel(s,shipments)}</pre>}
          <small>{(s.rejectedDrivers ?? []).includes(person?.id) ? 'Rejected' : s.status}{s.deliveryTime ? ` · ${s.deliveryTime}` : ''}</small></div>)}
      </div>}
      <div className="chat-history" ref={historyRef}><span className="chat-date">Conversation</span>
        {role === 'customer' && assigned.filter(s => !s.combinedOwner && ['delivered','collected'].includes(s.status) && !lastOutgoing.has(shipmentKey(s))).map(s => <div className="agreement-summary" key={'rating-' + shipmentKey(s)}>
          <strong>{shipmentKey(s)} · Order rating</strong>{s.rating != null ? <small>Rated {s.rating}/5</small> : <>
            <small>How was your order?</small><div className="quick-replies">{[1,2,3,4,5].map(n => <button key={n} disabled={busy}
              onClick={() => respond('rate_delivery',shipmentKey(s),String(n))}>{n}</button>)}</div></>}</div>)}
        {assigned.filter(s => (role === 'driver'
          ? s.driver === person?.id && s.status === 'assigned' && s.officePickupCode
          : ['handover','picked_up'].includes(s.status) && s.handoverCode && !s.combinedOwner)).map(s =>
          <div className="agreement-summary" key={'code-' + shipmentKey(s)}>
            <small>{shipmentKey(s)} · {s.item}</small>
            <strong>{role === 'driver' ? 'Driver’s office code' : 'Customer handover code'}</strong>
            <strong className="handover-code">{role === 'driver' ? s.officePickupCode : s.handoverCode}</strong>
            {role === 'driver' && <small>Give this shipment ID and office code to staff when collecting the cargo.</small>}
          </div>)}
        {role === 'driver' && assigned.filter(s => s.driver === person?.id && s.status === 'picked_up').map(s => <form key={shipmentKey(s)}
          className="detail-action-form" onSubmit={e => { e.preventDefault(); const code = new FormData(e.currentTarget).get('code') as string;
            respond('driver_complete',shipmentKey(s),code); }}><strong>{shipmentKey(s)} · {s.item}</strong>
          <label>Customer’s handover code<input name="code" inputMode="numeric" required /></label>
          <small>Ask the customer for their handover code after delivering {shipmentKey(s)}. The customer pays the agreed price directly to you on delivery.</small>
          <button disabled={busy}>Done</button></form>)}
        {messages.length ? messages.map((m,i) => {
          const action = pending.find(s => shipmentKey(s) === m.shipment && lastOutgoing.get(m.shipment) === i);
          const controls = action ? buttons(action) : null;
          return <div key={i} className={'bubble ' + (m.outgoing ? 'from-office' : 'from-person')}>
            <div><MessageText text={m.text} /></div>{m.time && <time>{new Date(m.time).toLocaleTimeString([], { hour:'2-digit', minute:'2-digit' })}</time>}
            {controls && <div className="quick-replies">{controls}</div>}
          </div>;
        }) : <p className="chat-empty">No simulated messages yet.</p>}
        {role === 'customer' && assigned.filter(s => s.status === 'waiting_driver').map(s =>
          <p className="chat-date" key={shipmentKey(s)}>{s.item} · Waiting for a free driver</p>)}
      </div>
      <div className="chat-footer">Local preview · Messages are simulated</div>
    </div></div>
  </>;
}
