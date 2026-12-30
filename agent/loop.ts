import { callModel } from './model.ts';
import { instructions } from './instructions.ts';
import { tools } from './tools/index.ts';

export type LoopEvent = { step: number; kind: string; detail: string };

export async function runAgent(event: string, model: typeof callModel = callModel) {
  const messages: any[] = [{ role: 'user', content: event }];
  const events: LoopEvent[] = [];
  for (let step = 1; step <= 8; step++) {
    events.push({ step, kind: 'model', detail: 'Calling model' });
    let content: Awaited<ReturnType<typeof callModel>>;
    try {
      content = await model(instructions, tools.map(t => t.spec), messages);
    } catch (error) {
      if (!events.some(e => !['model'].includes(e.kind))) throw error;
      events.push({ step, kind: 'staff', detail: error instanceof Error ? error.message : 'Model request failed. Staff review required.' });
      return events;
    }
    messages.push({ role: 'assistant', content });
    if (!content.length) {
      events.push({ step, kind: 'done', detail: 'Loop finished' });
      return events;
    }
    messages.push({ role: 'user', content: content.map((c: any) => {
      const result = tools.find(t => t.spec.name === c.name)?.run(c.input) ?? 'Unknown tool';
      events.push({ step, kind: c.name, detail: JSON.stringify({ input: c.input, result }) });
      return { type: 'tool_result', tool_use_id: c.id, tool_name: c.name, content: JSON.stringify(result) };
    }) });
  }
  events.push({ step: 8, kind: 'staff', detail: 'Loop limit reached. Staff review required.' });
  return events;
}
