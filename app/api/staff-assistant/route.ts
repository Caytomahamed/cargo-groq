import { load } from '../../../agent/memory/store.ts';
import { askStaffAssistant, AssistantError } from '../../../agent/staff-assistant-groq.ts';
import type { CargoSnapshot } from '../../../agent/staff-assistant-data.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  let body: any;
  try { body = await request.json(); }
  catch { return Response.json({error:'Enter a valid question.'},{status:400}); }
  if (typeof body?.question !== 'string' || !body.question.trim() || body.question.length > 3000)
    return Response.json({error:'Enter a question up to 3000 characters.'},{status:400});
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) return Response.json({error:'Set GROQ_API_KEY in .env.local and restart the dashboard.'},{status:503});
  let snapshot: CargoSnapshot;
  try {
    let activity: any[] = [];
    try { activity = load('activity.json'); } catch (e:any) { if (e.code !== 'ENOENT') throw e; }
    snapshot = {shipments:load('shipments.json'),customers:load('customers.json'),drivers:load('drivers.json'),
      locations:load('locations.json'),activity};
  } catch { return Response.json({error:'Could not read the cargo records.'},{status:500}); }
  try {
    return Response.json(await askStaffAssistant(body.question.trim(),snapshot,{
      apiKey,model:process.env.GROQ_MODEL || 'openai/gpt-oss-120b',
    }));
  } catch (e) {
    return Response.json({error:e instanceof AssistantError ? e.message : 'The assistant could not answer right now.'},
      {status:e instanceof AssistantError ? e.status : 502});
  }
}
