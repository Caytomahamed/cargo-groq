import { getActivity, performAction } from '../../../agent/dashboard-actions.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function GET() { return Response.json(getActivity()); }
export async function POST(request: Request) {
  try { return Response.json({ events: await performAction(await request.json()) }); }
  catch (e) { return Response.json({ error: e instanceof Error ? e.message : 'Action failed' }, { status: 400 }); }
}
