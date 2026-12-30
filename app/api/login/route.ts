import { COOKIE, newSession, same } from '../../../auth';

export const runtime = 'nodejs';
let failures: number[] = [];
const go = (to: string, cookie?: string) => new Response(null, { status: 303,
  headers: { Location: to, ...(cookie ? { 'Set-Cookie': cookie } : {}) } });
const flags = `Path=/; HttpOnly; SameSite=Lax${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`;

export async function POST(request: Request) {
  const form = await request.formData();
  if (form.get('logout')) return go('/', `${COOKIE}=; Max-Age=0; ${flags}`);
  failures = failures.filter((t) => Date.now() - t < 10 * 60_000);
  if (failures.length >= 10) return go('/login?error=wait');
  if (!same(String(form.get('code') ?? ''), process.env.STAFF_CODE) || !process.env.SESSION_SECRET) {
    failures.push(Date.now());
    return go('/login?error=code');
  }
  return go('/dashboard', `${COOKIE}=${newSession()}; Max-Age=43200; ${flags}`);
}
