// Production: prepare data, then run the website and the Telegram bot together.
import { cpSync, mkdirSync } from 'node:fs';
import { spawn } from 'node:child_process';

for (const name of ['STAFF_CODE', 'SESSION_SECRET', 'BOT_API_KEY'])
  if (!process.env[name]) throw new Error(name + ' is missing');
const DATA_DIR = process.env.DATA_DIR || 'data';
mkdirSync(DATA_DIR, { recursive: true });
cpSync('seed', DATA_DIR, { recursive: true, force: false }); // never overwrites your data

const port = process.env.PORT || '3000';
const env = { ...process.env, DATA_DIR, APP_URL: `http://127.0.0.1:${port}` };
const run = (args) => spawn(process.execPath, args, { stdio: 'inherit', env })
  .on('exit', (code) => process.exit(code ?? 1));
run(['node_modules/next/dist/bin/next', 'start', '-H', '0.0.0.0', '-p', port]);
if (env.TELEGRAM_BOT_TOKEN) run(['telegram.mjs']);
