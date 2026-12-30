import { createServer } from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultData = fileURLToPath(new URL('./data/', import.meta.url));

export function createDashboard(dataDir = defaultData) {
  const read = (name: string): any[] => JSON.parse(readFileSync(join(dataDir, name + '.json'), 'utf8'));
  const write = (name: string, value: unknown) => writeFileSync(join(dataDir, name + '.json'), JSON.stringify(value, null, 2));
  const nextId = (rows: any[], prefix = '') => {
    let n = 1;
    while (rows.some(r => r.id === prefix + n)) n++;
    return prefix + n;
  };
  return createServer(async (req, res) => {
    const json = (status: number, value: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(value));
    };
    try {
      if (req.method === 'GET' && req.url === '/') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(page);
      } else if (req.method === 'GET' && req.url === '/data') {
        json(200, { customers: read('customers'), drivers: read('drivers'), shipments: read('shipments') });
      } else if (req.method === 'POST' && (req.url === '/customers' || req.url === '/drivers')) {
        let body = '';
        for await (const chunk of req) {
          body += chunk;
          if (body.length > 10000) { json(413, { error: 'Form too large' }); return; }
        }
        let input: Record<string, unknown>;
        try { input = JSON.parse(body); } catch { json(400, { error: 'Invalid form' }); return; }
        if (!input || typeof input !== 'object') { json(400, { error: 'Invalid form' }); return; }
        const fields = req.url === '/customers' ? ['name', 'phone', 'area', 'item'] : ['name', 'phone', 'vehicle', 'plate'];
        const strings: Record<string, string> = {};
        for (const field of fields) {
          const value = input[field];
          if (typeof value !== 'string' || !value.trim()) { json(400, { error: field + ' is required' }); return; }
          strings[field] = value.trim();
        }
        const numbers = req.url === '/customers' ? ['kg', 'fee'] : ['maxKg', 'price'];
        const values: Record<string, number> = {};
        for (const field of numbers) {
          const n = input[field];
          if (typeof n !== 'number' || !Number.isFinite(n) || (field.toLowerCase().includes('kg') ? n <= 0 : n < 0)) {
            json(400, { error: 'Invalid ' + field }); return;
          }
          values[field] = n;
        }
        if (req.url === '/customers') {
          const customers = read('customers');
          const id = nextId(customers);
          const shipments = read('shipments');
          customers.push({ id, ...strings });
          shipments.push({ customerId: id, ...values, item: strings.item, status: 'arrived' });
          write('customers', customers);
          write('shipments', shipments);
          json(201, { id });
        } else {
          const drivers = read('drivers');
          const id = nextId(drivers, 'D');
          drivers.push({ id, ...strings, ...values, free: true });
          write('drivers', drivers);
          json(201, { id });
        }
      } else json(404, { error: 'Not found' });
    } catch (error) {
      console.error(error);
      if (!res.headersSent) json(500, { error: 'Could not save or load data' });
    }
  });
}

const page = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Cargo dashboard</title><style>
body{font:16px system-ui;max-width:1050px;margin:32px auto;padding:0 18px;background:#f4f6f8;color:#182534}
section{background:white;border:1px solid #d5dde5;border-radius:10px;padding:18px;margin:16px 0}
.forms{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:16px}
label{display:block;margin:10px 0}input,button{font:inherit;padding:8px;border:1px solid #aab7c4;border-radius:5px}input{display:block;width:95%}
button{background:#145b75;color:white;cursor:pointer}pre{white-space:pre-wrap;overflow-wrap:anywhere}#notice{min-height:24px}
</style><h1>Cargo dashboard</h1><p>Local staff entry · fake data</p><div class="forms">
<section><h2>Add customer and shipment</h2><form id="customers">
<label>Name<input name="name" required></label><label>Phone<input name="phone" required></label>
<label>Area<input name="area" required></label><label>Item<input name="item" required></label>
<label>Kg<input name="kg" type="number" min="0.01" step="any" required></label>
<label>Fee ($)<input name="fee" type="number" min="0" step="0.01" required></label><button>Add customer</button></form></section>
<section><h2>Add driver</h2><form id="drivers">
<label>Name<input name="name" required></label><label>Phone<input name="phone" required></label>
<label>Vehicle<input name="vehicle" required></label><label>Plate<input name="plate" required></label>
<label>Maximum kg<input name="maxKg" type="number" min="0.01" step="any" required></label>
<label>Price ($)<input name="price" type="number" min="0" step="0.01" required></label><button>Add driver</button></form></section></div>
<p id="notice" role="status"></p><section><h2>Records</h2><pre id="records"></pre></section>
<script>
async function refresh(){const r=await fetch('/data');document.querySelector('#records').textContent=JSON.stringify(await r.json(),null,2)}
for(const kind of ['customers','drivers']) document.getElementById(kind).addEventListener('submit',async e=>{
  e.preventDefault();const form=e.currentTarget;const data=Object.fromEntries(new FormData(form));
  for(const k of ['kg','fee','maxKg','price']) if(k in data) data[k]=Number(data[k]);
  try{const r=await fetch('/'+kind,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)});
  const result=await r.json();document.querySelector('#notice').textContent=r.ok?'Added '+result.id:result.error;
  if(r.ok){form.reset();await refresh()}}catch{document.querySelector('#notice').textContent='Request failed'}
});refresh();
</script></html>`;

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  createDashboard().listen(3000, '127.0.0.1', () => console.log('Cargo dashboard: http://127.0.0.1:3000'));
}
