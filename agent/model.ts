import { generateText, jsonSchema, tool } from 'ai';
import { aiModel, providerName } from './provider.ts';

export async function callModel(system: string, specs: any[], history: any[]) {
  const model = aiModel();
  const messages: any[] = [];
  for (const m of history) {
    if (m.role === 'assistant') {
      const raw = m.content.raw;
      const parts: any[] = [];
      if (raw.content) parts.push({ type: 'text', text: raw.content });
      for (const c of raw.tool_calls ?? []) parts.push({ type: 'tool-call', toolCallId: c.id, toolName: c.name, input: c.input });
      messages.push({ role: 'assistant', content: parts });
    } else if (typeof m.content === 'string') messages.push(m);
    else messages.push({ role: 'tool', content: m.content.map((r: any) => ({
      type: 'tool-result', toolCallId: r.tool_use_id, toolName: r.tool_name, output: { type: 'text', value: r.content },
    })) });
  }
  const result = await generateText({
    model, system, messages,
    tools: Object.fromEntries(specs.map(s => [s.name, tool({ description: s.description, inputSchema: jsonSchema(s.input_schema) })])),
  }).catch((error: any) => {
    const inner = error.lastError ?? error.cause;
    const status = error.statusCode ?? error.status ?? inner?.statusCode ?? inner?.status;
    if (status === 429) throw new Error(providerName('OpenRouter rate limit reached (HTTP 429). Wait a moment, then try again.'));
    if (status === 401) throw new Error(providerName('OpenRouter returned HTTP 401 (User not found). The configured OpenRouter account or key was rejected.'));
    const name = inner?.name ?? error.name ?? 'Unknown error';
    throw new Error(providerName(status ? `OpenRouter request failed (HTTP ${status}, ${name}).` : `OpenRouter request failed (${name}).`));
  });
  const calls: any = result.toolCalls.map((c: any) => ({ type: 'tool_use', id: c.toolCallId, name: c.toolName, input: c.input }));
  calls.raw = { content: result.text, tool_calls: calls.map((c: any) => ({ id: c.id, name: c.name, input: c.input })) };
  return calls;
}
