// Telegram <-> cargo app. Keep the app running (npm run dashboard), then:
//   node --env-file=.env telegram.mjs
// The bot calls the app's own local API, so the workflow rules stay in the app.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const token = process.env.TELEGRAM_BOT_TOKEN;
if (!token) throw new Error('TELEGRAM_BOT_TOKEN is missing');
const APP = process.env.APP_URL || 'http://127.0.0.1:3000';
const DIR = process.env.DATA_DIR || 'data';
const FILE = `${DIR}/telegram-links.json`;
const SENT = `${DIR}/telegram-sent.json`;
const links = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : {}; // chatId -> {phone, role}
const persist = () => writeFileSync(FILE, JSON.stringify(links, null, 2));

async function api(method, body) {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!data.ok) throw new Error(data.description);
  return data.result;
}
async function app(path, body) {
  const res = await fetch(
    APP + path,
    body
      ? {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-bot-key': process.env.BOT_API_KEY ?? '' },
          body: JSON.stringify(body),
        }
      : { headers: { 'x-bot-key': process.env.BOT_API_KEY ?? '' } },
  );
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'App error');
  return data;
}
// Show ISO times as local time and drop the *...* marks around codes.
const readable = (t) =>
  t
    .replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, (d) =>
      new Date(d).toLocaleString('en-GB', {
        dateStyle: 'medium',
        timeStyle: 'short',
      }),
    )
    .replace(/\*/g, '');
const say = (chat_id, text, rows) =>
  api('sendMessage', {
    chat_id,
    text: readable(text),
    ...(rows ? { reply_markup: { inline_keyboard: rows } } : {}),
  });
const MENU = { keyboard: [[{ text: '📦 Rarkayga' }, { text: '❓ Caawimo' }], [{ text: '🔄 Beddel doorka' }]],
  resize_keyboard: true, is_persistent: true };
const btn = (text, ...data) => ({ text, callback_data: data.join('|') });
const key = (s) => s.id ?? s.customerId;
const money = (n) => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
const shipmentFeeOf = (s) => Number(s.shipment_fee ?? s.fee ?? 0);
const deliveryFeeOf = (s) => Number(s.delivery_fee ?? s.quotedDeliveryPrice ?? s.deliveryPrice ?? 0);
const fulfillmentOf = (s) =>
  s.fulfillment ?? (['pickup', 'handover', 'collected'].includes(s.status) || s.pickupFallbackNotified ? 'pickup' : 'delivery');
const feeLine = (s) =>
  fulfillmentOf(s) === 'pickup'
    ? `Xamuul ${money(shipmentFeeOf(s))} SOS`
    : `Xamuul ${money(shipmentFeeOf(s))} + Gaadiid ${money(deliveryFeeOf(s))} = ${money(shipmentFeeOf(s) + deliveryFeeOf(s))} SOS`;
const norm = (p) =>
  String(p ?? '')
    .replace(/\D/g, '')
    .replace(/^(00)?252|^0/, '');

// Who is this chat? One phone can be a customer and a driver; /macmiil and /darawal switch.
function person(chat, db) {
  const link = links[chat];
  if (!link) return null;
  const find = (rows) => rows.find((r) => norm(r.phone) === norm(link.phone));
  const c = find(db.customers),
    d = find(db.drivers);
  const role =
    c && d ? link.role || 'customer' : c ? 'customer' : d ? 'driver' : null;
  return (
    role && {
      role,
      id: role === 'customer' ? c.id : d.id,
      customer: c,
      driver: d,
    }
  );
}
const mine = (who, s) =>
  (who.role === 'customer' ? s.customerId : s.driver) === who.id;

// What this person must do now (null = nothing, only wait).
function todo(who, s) {
  const price = Number(s.deliveryPrice || 0);
  if (who.role === 'driver') {
    if (s.status === 'offered' && !(price > 0)) return 'Qor qiimaha aad ku heshiiyay.';
    if (s.status === 'assigned')
      return s.officePickupCode ? `Xafiiska tag oo u sheeg koodhka ${s.officePickupCode}.` : null;
    if (s.status === 'picked_up') return 'Alaabta gaarsiiso, kadibna qor koodhka macmiilka.';
    return null;
  }
  if (s.status === 'notified') return 'Dooro: Soo qaadasho ama Gaarsiin.';
  if (s.status === 'combine_choice') return 'Ma rabtaa in laguu wada keeno?';
  if (s.status === 'offered' && price > 0) return 'Aqbal ama dooro darawal kale.';
  if (s.status === 'delivery_time') return 'Dooro waqtiga gaarsiinta.';
  if (s.status === 'pickup')
    return `Ready for pickup. Lacagta xamuulka bixi: ${feeLine(s)}. Xafiiska ayaa xaqiijinaya.`;
  if (s.status === 'handover')
    return `Ready for pickup. Xafiiska ka qaado, koodhkaaga: ${s.handoverCode}.`;
  if (s.status === 'picked_up')
    return `Darawalka sii koodhka ${s.handoverCode} markaad alaabta hesho.`;
  if (['delivered', 'collected'].includes(s.status) && s.rating == null)
    return 'Fadlan qiimee adeegga (1-5).';
  return null;
}

function summary(who, own) {
  const open = own.filter(
    (s) => !['delivered', 'collected', 'cancelled'].includes(s.status),
  );
  const actions = own
    .filter((s) => todo(who, s))
    .map((s) => `• ${key(s)} ${s.item}: ${todo(who, s)}`);
  const waiting = open
    .filter((s) => !todo(who, s))
    .map((s) => `• ${key(s)} ${s.item}: sug, waan ku soo ogeysiin doonaa.`);
  const lines = actions.length
    ? ['Waxa lagaa rabo:', ...actions]
    : [
        'Waxba kama walwalaysid, hawl kaa sugaysa ma jirto. Maalin wanaagsan! 😊',
      ];
  if (waiting.length) lines.push('', 'Weli socda:', ...waiting);
  return lines.join('\n');
}

// Buttons for whatever this person must do next.
function prompt(who, s) {
  const id = key(s),
    t = `Rarka ${id} (${s.item})`,
    price = Number(s.deliveryPrice || 0);
  if (who.role === 'customer') {
    if (s.status === 'combine_choice')
      return [
        'Ma rabtaa in laguu wada keeno? ' + (s.combineCandidates ?? []).join(', '),
        [[btn('Haa, wada keen', id, 'combine_yes'), btn('Maya, kala saar', id, 'combine_no')]],
      ];
    if (s.status === 'notified')
      return [
        t + ': Dooro: Soo qaadasho ama Gaarsiin.',
        [[btn('Soo qaadasho', id, 'pickup'), btn('Gaarsiin', id, 'delivery')]],
      ];
    if (s.status === 'offered' && price > 0)
      return [
        `${t}: Darawalku wuxuu ku heshiiyay qiimaha ${money(price)} SOS. Ma aqbashaa?`,
        [[btn('Accept offer', id, 'accept_offer'), btn('Another driver', id, 'another_driver')]],
      ];
    if (s.status === 'delivery_time')
      return [
        t + ': dooro waqtiga, ama qor sidan: 2026-12-30 15:00',
        [
          [btn('Maanta +2 saac', id, 'time', 'soon')],
          [btn('Berri 10:00', id, 'time', '10'), btn('Berri 15:00', id, 'time', '15')],
        ],
      ];
    if (s.status === 'pickup')
      return [`${t}: Ready for pickup. ${feeLine(s)}. Xafiiska ayaa xaqiijinaya lacagta.`, [[btn('🔄 Cusboonaysii', id, 'menu')]]];
    if (s.status === 'handover')
      return [`${t}: Ready for pickup. Xafiiska ka qaado, koodhkaaga: ${s.handoverCode}.`, [[btn('🔄 Cusboonaysii', id, 'menu')]]];
    if (s.status === 'picked_up')
      return [`${t}: darawalka sii koodhka ${s.handoverCode} markaad alaabta hesho.`, [[btn('🔄 Cusboonaysii', id, 'menu')]]];
    if (['delivered', 'collected'].includes(s.status) && !s.combinedOwner && s.rating == null)
      return [t + ': fadlan qiimee', [[1, 2, 3, 4, 5].map((n) => btn(String(n), id, 'rate', n))]];
  } else {
    if (s.status === 'assigned' && s.officePickupCode)
      return [`${t}: tag xafiiska, koodhkaaga: ${s.officePickupCode}.`, [[btn('🔑 Cusboonaysii', id, 'menu')]]];
    if (s.status === 'offered' && !(price > 0))
      return [`${t}: qor qiimaha aad ku heshiiyay (lambar SOS).`, [[btn('Reject', id, 'reject')]]];
    if (s.status === 'offered')
      return [
        `${t}: Qiimaha ${money(price)} SOS waa la diray. Sug aqbalista macmiilka.`,
        [[btn('Reject', id, 'reject')]],
      ];
    if (s.status === 'picked_up')
      return [t + ': markaad gaarsiiso, qor koodhka macmiilka (4 lambar).'];
  }
}

const sentPrompts = new Set(existsSync(SENT) ? JSON.parse(readFileSync(SENT, 'utf8')) : []);

// The list of work, then each open job again with its buttons.
async function showJobs(chat, who, db) {
  const own = db.shipments.filter((s) => !s.combinedOwner && mine(who, s));
  await say(chat, summary(who, own));
  for (const s of own) {
    const p = prompt(who, s);
    if (p) await say(chat, ...p);
  }
}
let seen = null; // activity entries already forwarded

function recipient(to, db) {
  if (db.drivers.some((d) => d.id === to)) return { role: 'driver', id: to };
  if (db.customers.some((c) => c.id === to))
    return { role: 'customer', id: to };
  const s = db.shipments.find((x) => key(x) === to);
  return s && { role: 'customer', id: s.customerId };
}

async function flush() {
  const [db, log] = await Promise.all([app('/api/records'), app('/api/actions')]);
  const entryKey = (e) => `${e.time}|${e.id}|${e.action}`;
  if (!seen) seen = new Set(log.map(entryKey)); // don't resend old history
  for (const entry of [...log].reverse()) {
    if (seen.has(entryKey(entry))) continue;
    seen.add(entryKey(entry));
    for (const ev of entry.events ?? []) {
      if (ev.kind !== 'send_message') continue;
      const detail = JSON.parse(ev.detail);
      const { to, message } = detail.input ?? detail;
      const target = recipient(to, db);
      if (!target) continue;
      for (const chat of Object.keys(links)) {
        const who = person(chat, db);
        const match =
          who &&
          (target.role === 'customer' ? who.customer?.id : who.driver?.id) === target.id;
        if (match)
          await say(chat, (target.role === 'driver' ? '[Darawal] ' : '') + message,
            [[btn('📦 Rarkayga', 'all', 'menu')]]).catch((e) =>
            console.log('Send failed:', e.message),
          );
      }
    }
  }
  for (const chat of Object.keys(links)) {
    const who = person(chat, db);
    if (!who) continue;
    for (const s of db.shipments.filter((x) => !x.combinedOwner && mine(who, x))) {
      const p = prompt(who, s);
      const k = `${chat}|${who.role}|${key(s)}|${s.status}|${s.driver ?? ''}|${s.deliveryPrice ?? ''}|${s.deliveryTime ?? ''}|${s.remindedAt ?? ''}`;
      if (!p || sentPrompts.has(k)) continue;
      sentPrompts.add(k);
      await say(chat, ...p);
      writeFileSync(SENT, JSON.stringify([...sentPrompts].slice(-500)));
    }
  }
}

function timeFor(choice) {
  const d = new Date();
  if (choice === 'soon') d.setHours(d.getHours() + 2);
  else {
    d.setDate(d.getDate() + 1);
    d.setHours(Number(choice), 0, 0, 0);
  }
  return d.toISOString();
}
function parsePriceText(text) {
  if (!/^\d[\d,]*(\.\d+)?$/.test(text)) return null;
  const n = Number(text.replace(/,/g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
}

async function onButton(q) {
  const chat = q.message.chat.id;
  const [id, what, value] = q.data.split('|');
  const db = await app('/api/records');
  const who = person(chat, db),
    s = db.shipments.find((x) => key(x) === id);
  await api('answerCallbackQuery', { callback_query_id: q.id });
  if (who && what === 'menu') return showJobs(chat, who, db);
  if (!who || !s || !mine(who, s))
    return say(chat, 'Dalabkan adiga kuma khuseeyo hadda.');
  const me = { id, role: who.role, actorId: who.id };
  const customer = who.role === 'customer';
  let body;
  if (customer && ['pickup', 'delivery'].includes(what))
    body = { action: 'choice', answer: what };
  else if (customer && ['combine_yes', 'combine_no'].includes(what))
    body = { action: 'combine_choice', answer: what === 'combine_yes' ? 'yes' : 'no' };
  else if (customer && what === 'time')
    body = { action: 'delivery_time', answer: timeFor(value) };
  else if (customer && what === 'accept_offer')
    body = { action: 'accept_offer', answer: 'accept' };
  else if (customer && what === 'another_driver')
    body = { action: 'another_driver', answer: 'another' };
  else if (customer && what === 'rate')
    body = { action: 'rate_delivery', answer: value };
  else if (!customer && what === 'reject')
    body = { action: 'driver', answer: 'reject' };
  else return;
  await app('/api/actions', { ...me, ...body });
}

async function onMessage(msg) {
  const chat = msg.chat.id;
  if (msg.contact) {
    if (msg.contact.user_id !== msg.from.id)
      return say(chat, 'Fadlan dir lambarkaaga.');
    links[chat] = { phone: msg.contact.phone_number };
    persist();
    const who = person(chat, await app('/api/records'));
    console.log(
      `Linked chat ${chat}: ${who ? who.role + ' ' + who.id : 'unknown number'}`,
    );
    return api('sendMessage', {
      chat_id: chat,
      reply_markup: who ? MENU : { remove_keyboard: true },
      text: who
        ? `Waad ku xidhantahay (${who.role}).`
        : 'Lambarkan kuma jiro diiwaanka. La xiriir xafiiska.',
    });
  }
  const text = (msg.text ?? '').trim();
  if (text === '/start')
    return api('sendMessage', {
      chat_id: chat,
      text: 'Salaan! La wadaag lambarkaaga.',
      reply_markup: {
        keyboard: [[{ text: 'Wadaag lambarka', request_contact: true }]],
        resize_keyboard: true,
      },
    });
  const db = await app('/api/records');
  let who = person(chat, db);
  if (!who) return say(chat, 'Fadlan qor /start oo wadaag lambarkaaga.');
  if (['/darawal', '/macmiil', '🔄 Beddel doorka'].includes(text)) {
    links[chat].role = text === '/darawal' ? 'driver' : text === '/macmiil' ? 'customer'
      : who.role === 'driver' ? 'customer' : 'driver';
    persist();
    who = person(chat, db);
    await api('sendMessage', { chat_id: chat, text: `Hadda waxaad tahay: ${who.role}`, reply_markup: MENU });
    return showJobs(chat, who, db);
  }
  if (['📦 Rarkayga', '/summary', 'summary'].includes(text)) return showJobs(chat, who, db);
  if (text === '❓ Caawimo')
    return api('sendMessage', { chat_id: chat, reply_markup: MENU,
      text: 'Taabo "Rarkayga" si aad u aragto waxa lagaa rabo. Su\'aal waad qori kartaa.' });
  const own = db.shipments.filter((s) => !s.combinedOwner && mine(who, s));
  if (who.role === 'driver') {
    const job = own.find((s) => s.status === 'picked_up');
    if (job && /^\d{4}$/.test(text))
      return app('/api/actions', {
        action: 'driver_complete',
        id: key(job),
        role: 'driver',
        actorId: who.id,
        code: text,
      });
    const offer = own.find((s) => s.status === 'offered' && !(Number(s.deliveryPrice) > 0));
    const price = offer ? parsePriceText(text) : null;
    if (offer && price != null)
      return app('/api/actions', {
        action: 'driver_price',
        id: key(offer),
        role: 'driver',
        actorId: who.id,
        price,
      });
    return say(chat, summary(who, own));
  }
  const waiting = own.find((s) => s.status === 'delivery_time');
  if (waiting && /^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(text)) {
    const time = new Date(text.replace(' ', 'T'));
    if (!Number.isFinite(time.getTime()))
      return say(chat, 'Taariikhda sax ma aha. Qor sidan: 2026-12-30 15:00');
    return app('/api/actions', {
      action: 'delivery_time',
      id: key(waiting),
      role: 'customer',
      actorId: who.id,
      answer: time.toISOString(),
    });
  }
  const open = own.filter((s) =>
    [
      'notified',
      'combine_choice',
      'pickup',
      'delivery',
      'waiting_driver',
      'driver_problem',
      'offered',
      'delivery_time',
      'assigned',
      'handover',
      'picked_up',
    ].includes(s.status),
  );
  if (!open.length || /^(summary|\/summary)$/i.test(text))
    return say(chat, summary(who, own));
  const named = open.find((s) =>
    text.toUpperCase().includes(String(key(s)).toUpperCase()),
  );
  if (!named && open.length > 1)
    return say(chat, `Qor lambarka rarka: ${open.map(key).join(', ')}`);
  return app('/api/actions', {
    action: 'reply',
    id: key(named ?? open[0]),
    role: 'customer',
    actorId: who.id,
    message: text,
  }); // the AI agent
}

let offset = 0;
console.log('Bot is running... (app must be open at ' + APP + ')');
async function outbox() {
  try {
    await flush();
  } catch (e) {
    console.log('Waiting for app:', e.message);
  }
  setTimeout(outbox, 3000);
}
outbox();
for (;;) {
  try {
    for (const u of await api('getUpdates', { offset, timeout: 30 })) {
      offset = u.update_id + 1;
      const chat = u.callback_query?.message?.chat ?? u.message?.chat;
      if (chat?.type !== 'private') continue;
      try {
        if (u.callback_query) await onButton(u.callback_query);
        else await onMessage(u.message);
      } catch (e) {
        await say(chat.id, 'Ma suurtoobin: ' + e.message);
      }
    }
  } catch (e) {
    console.log('Error:', e.message);
    await new Promise((r) => setTimeout(r, 3000));
  }
}
