import type { CargoSnapshot, StaffToolName } from './staff-assistant-data.ts';

export function isSomali(q: string) {
  return /\b(maanta|waa|yahay|tahay|imisa|immisa|mee|xagee|xaggee|fadlan|ii|ugu|iyo|ka|rarka|rarkii|darawal\w*|macmiil\w*|miisaan\w*|bakhaar\w*|shixnad\w*|gaarsiin\w*|koodh\w*|qiimeyn\w*|xafiis\w*)\b/i.test(q);
}
export function scopedRefusal(q: string) {
  return isSomali(q)
    ? 'Waxaan ka jawaabi karaa oo keliya su’aalaha ku saabsan xogta rarka, macaamiisha, darawallada iyo bakhaarrada.'
    : 'I can only answer questions about our cargo records, drivers, customers and locations.';
}

// Select the relevant evidence type before asking the model. Unknown requests stay out of scope.
export function staffIntent(question: string, data: CargoSnapshot): StaffToolName | null {
  const q = question.toLowerCase().replace(/[’`]/g,"'").replace(/\s+/g,' ').trim();
  if (/\b(capital|trivia|weather|news|programming|javascript|typescript|python|coding|source code|algorithm|translate|poem|joke|geography|caasimad|cimilo|wararka|barnaamij)\b/.test(q) ||
      /\b(write|build|create|generate|debug)\b.*\b(code|script|function|program|app)\b/.test(q) ||
      /\d\s*[+*/=]\s*\d/.test(q)) return null;
  const named = [...data.customers,...data.drivers,...data.locations].some(r =>
    typeof r.name === 'string' && r.name.trim().length > 2 && q.includes(r.name.trim().toLowerCase()));
  const shipmentId = /\b(?:s\d+|demo-s\d+|flow-s\d+|test-s\d+)\b/i.test(q);
  const driver = /\b(drivers?|driver's|driver-ka|darawal\w*)\b/.test(q);
  const customer = /\b(customers?|clients?|macaamiil\w*|macmiil\w*|macaamiish\w*)\b/.test(q);
  const location = /\b(warehouses?|locations?|offices?|branches?|depots?|sites?|bakhaar\w*|xafiis\w*|goob\w*)\b/.test(q);
  const shipment = /\b(shipments?|parcels?|packages?|cargo(?:es)?|deliver(?:y|ies|ed|ing)?|orders?|rarka|rarkii|shixnad\w*|gaarsiin\w*|handover\w*|handshake\w*|handoff|koodh\w*|payments?|unpaid|paid|lacag\w*|bixin\w*|qaadasho|waiting|pending|sugaya|sug\w*|problems?|issues?|overdue|stuck|delayed|dhib\w*)\b/.test(q);
  const activity = /\b(agent activity|activity log\w*|agent log\w*|dhaqdhaqaaq\w*)\b/.test(q);
  const overview = /\b(overview|summar\w*|statistics|stats|total|count|numbers?|report\w*|how many|how much|imisa|immisa|wadarta|guudmar|tirada)\b/.test(q);
  const statusQuery = /\b(unpaid|waiting|pending|handover_pending|handshake_pending|expected|warehouse|ready|notified|pickup|handover|collected|delivered|offered|delivery_time|time_agreement|assigned|picked_up|cancelled|delivery_confirm|waiting_driver|driver_problem|time_problem|code_problem|grouped|combine_choice|combine_pending|sugaya|lama bixin|la bixiyey|la geeyey)\b/.test(q);
  const ranking = /\b(top|best|most|highest|largest|biggest|rank\w*|leading|more|ugu|fiican)\b/.test(q);
  const byLocation = /\b(by|per|each|every|across|all)\b.*\b(warehouses?|locations?|offices?|branches?|bakhaar\w*|goob\w*|xafiis\w*)\b/.test(q) ||
    /\b(warehouses?|locations?|bakhaar\w*)\b.*\b(by|per|each|every|across|all)\b/.test(q);

  if (activity) return 'get_overview_stats';
  if (shipmentId) return 'search_shipments';
  if (location && (byLocation || (overview && !driver && !customer) || !shipment)) return 'get_warehouse_summary';
  if (driver) {
    if (shipment && !overview && !ranking && !/\b(rating\w*|deliveries|delivered|active jobs?|jobs?)\b/.test(q)) return 'search_shipments';
    return 'get_top_drivers';
  }
  if (customer) {
    if (shipment && !overview && !ranking && !/\b(kg|weight\w*|kilogram\w*|miisaan\w*)\b/.test(q)) return 'search_shipments';
    return 'get_top_customers_by_kg';
  }
  if (shipment && statusQuery && !/\b(overview|statistics|stats|all statuses|status breakdown|total kg|total weight)\b/.test(q)) return 'search_shipments';
  if (shipment && !overview) return 'search_shipments';
  if (shipment && overview) return 'get_overview_stats';
  if (named) return 'search_shipments';
  if (overview) return 'get_overview_stats';
  return null;
}

// Only structured tool results are rendered. Model prose is never returned to the caller.
const cell = (v: unknown) => String(v ?? '—').replace(/[\r\n]/g,' ').replace(/[\\|*_`#<>\[\]]/g,'\\$&');
const table = (headers: string[], rows: unknown[][]) =>
  ['| ' + headers.join(' | ') + ' |','| ' + headers.map(() => '---').join(' | ') + ' |',
    ...rows.map(row => '| ' + row.map(cell).join(' | ') + ' |')].join('\n');

export function renderGrounded(tool: StaffToolName, result: any, question: string): string {
  const so = isSomali(question);
  const empty = so ? 'Xog ku habboon lama helin.' : 'No matching records found.';
  const metric = (value: unknown) => value == null ? (so ? 'Weli lama diiwaangelin' : 'Not tracked yet') : value;
  if (tool === 'get_top_drivers' && Array.isArray(result)) {
    if (!result.length) return empty;
    return (so ? '## Qiimeynta darawallada\n\n' : '## Driver ratings\n\n') +
      table(so ? ['Darawal','Qiimeyn','Tirada qiimeynta','Gaarsiin','Shaqooyin socda'] :
        ['Driver','Avg rating','Ratings','Delivered','Active jobs'],
      result.map((d:any) => [d.name + ' (' + d.id + ')',d.avgRating == null ? metric(null) : d.avgRating.toFixed(1) + '/5',d.ratedCount,d.totalDelivered,d.activeJobs]));
  }
  if (tool === 'get_top_customers_by_kg' && Array.isArray(result)) {
    if (!result.length) return empty;
    return (so ? '## Macaamiisha marka loo eego miisaanka\n\n' : '## Customers by weight\n\n') +
      table(so ? ['Macmiil','Kg','Rar'] : ['Customer','Total kg','Shipments'],
        result.map((c:any) => [c.name + ' (' + c.id + ')',metric(c.totalKg),c.shipmentCount]));
  }
  if (tool === 'get_warehouse_summary' && Array.isArray(result)) {
    if (!result.length) return empty;
    return (so ? '## Goobaha\n\n' : '## Location summary\n\n') +
      table(so ? ['Goob','Wadar','Sugaya','La geeyey','Kg'] : ['Location','Total','Waiting','Delivered','Kg'],
        result.map((l:any) => [l.location,l.total,l.waiting,l.delivered,metric(l.totalKg)]));
  }
  if (tool === 'search_shipments' && result && Array.isArray(result.shipments)) {
    if (!result.total) return empty;
    const handshake = /handshake|handover|koodh/i.test(question);
    const payment = /unpaid|paid|payment|lacag/i.test(question);
    const money = (value: unknown) => typeof value === 'number' ? value.toLocaleString('en-US') + ' SOS' : '—';
    const headers = so ? ['ID','Alaab','Macmiil','Goob','Kg','Xaalad'] : ['ID','Item','Customer','Location','Kg','Status'];
    if (handshake) headers.push(so ? 'Wareejin' : 'Handshake');
    if (payment) headers.push(so ? 'Lacag' : 'Payment');
    return (so ? `**Rar la helay: ${result.total}**\n\n` : `**Matching shipments: ${result.total}**\n\n`) +
      table(headers,result.shipments.map((s:any) => {
        const row = [s.id,s.item,s.customer,s.location,metric(s.kg),s.status];
        if (handshake) row.push(s.handshakeStatus);
        if (payment) {
          const status = s.paid ? (so ? 'La bixiyey' : 'Paid') : (so ? 'Lama bixin' : 'Unpaid');
          const breakdown = s.fulfillment === 'pickup'
            ? `Xamuul ${money(s.shipment_fee)}`
            : `Xamuul ${money(s.shipment_fee)} + Gaadiid ${money(s.delivery_fee)}`;
          row.push(`${status}: ${breakdown}`);
        }
        return row;
      })) +
      (result.total > result.shipments.length ? (so ? '\n\nQayb ka mid ah rararka ayaa muuqata.' : '\n\nShowing the first 50 matches.') : '');
  }
  if (tool === 'get_overview_stats' && result && typeof result.totalShipments === 'number') {
    const labels = so ? ['Rar','Macaamiil','Darawallo','Kg','Sugaya','La geeyey','Wareejin sugaysa'] :
      ['Shipments','Customers','Drivers','Total kg','Waiting','Delivered','Handshake pending'];
    const values = [result.totalShipments,result.totalCustomers,result.totalDrivers,metric(result.totalKg),result.waiting,result.delivered,result.handshakePending];
    return (so ? '## Guudmar\n\n' : '## Cargo overview\n\n') +
      labels.map((label,i) => `- **${label}** · ${values[i]}`).join('\n') +
      (Object.keys(result.statuses ?? {}).length ? '\n\n' + (so ? '### Xaaladaha' : '### Shipment statuses') +
        '\n\n' + table(so ? ['Xaalad','Tiro'] : ['Status','Count'],Object.entries(result.statuses)) : '') +
      (Object.keys(result.activityCounts ?? {}).length ? '\n\n' + (so ? '### Hawlaha agent-ka' : '### Agent activity') +
        '\n\n' + table(so ? ['Hawl','Tiro'] : ['Action','Count'],Object.entries(result.activityCounts)) : '');
  }
  return scopedRefusal(question);
}
