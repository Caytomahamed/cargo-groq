import { createHmac, timingSafeEqual } from 'node:crypto';

export const COOKIE = 'staff';
export const same = (a = '', b = '') => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length > 0 && x.length === y.length && timingSafeEqual(x, y);
};
const sign = (v: string) => createHmac('sha256', process.env.SESSION_SECRET || '').update(v).digest('hex');
export const newSession = () => { const exp = String(Date.now() + 12 * 3600_000); return `${exp}.${sign(exp)}`; };
export function validSession(value = '') {
  const [exp, mac] = value.split('.');
  return Boolean(process.env.SESSION_SECRET) && Number(exp) > Date.now() && same(mac, sign(exp));
}
