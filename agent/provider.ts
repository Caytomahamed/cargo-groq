import { createGroq } from '@ai-sdk/groq';
import { createOpenRouter } from '@openrouter/ai-sdk-provider';

// Groq is used when GROQ_API_KEY is set, otherwise OpenRouter.
export function aiModel() {
  if (process.env.GROQ_API_KEY)
    return createGroq({ apiKey: process.env.GROQ_API_KEY })(process.env.GROQ_MODEL || 'openai/gpt-oss-120b');
  const apiKey = process.env.OPENROUTER_API_KEY, model = process.env.OPENROUTER_MODEL;
  if (!apiKey || !model) throw new Error('Set GROQ_API_KEY (or the OpenRouter key and model) in .env.local');
  return createOpenRouter({ apiKey }).chat(model);
}
export const providerName = (message: string) => process.env.GROQ_API_KEY
  ? message.replace(/OpenRouter/g, 'Groq').replace(/OPENROUTER_/g, 'GROQ_') : message;
