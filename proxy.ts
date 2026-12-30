import { NextResponse, type NextRequest } from 'next/server';
import { COOKIE, same, validSession } from './auth';

export const config = { matcher: ['/dashboard/:path*', '/api/:path*'] };

export function proxy(req: NextRequest) {
  const path = req.nextUrl.pathname;
  if (path === '/api/login') return NextResponse.next();
  if (same(req.headers.get('x-bot-key') ?? '', process.env.BOT_API_KEY) || validSession(req.cookies.get(COOKIE)?.value))
    return NextResponse.next();
  if (path.startsWith('/api/')) return NextResponse.json({ error: 'Login required' }, { status: 401 });
  const url = req.nextUrl.clone();
  url.pathname = '/login';
  return NextResponse.redirect(url);
}
