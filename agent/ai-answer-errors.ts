// Return only actionable messages. Provider errors can contain request details.
export function modelAnswerError(error: unknown): { message: string; status: number } {
  const e = error as any;
  const inner = e?.lastError ?? e?.cause;
  const status = e?.statusCode ?? e?.status ?? inner?.statusCode ?? inner?.status;
  if (status === 401 || status === 403) return {
    status: 502,
    message: 'OpenRouter rejected the configured API key. Update OPENROUTER_API_KEY in .env.local and restart the dashboard.',
  };
  if (status === 402) return { status: 502, message: 'OpenRouter has insufficient credits for this model. Check your OpenRouter balance.' };
  if (status === 429) return { status: 429, message: 'OpenRouter is rate limiting requests. Please try again shortly.' };
  if (status === 404) return { status: 502, message: 'OpenRouter could not find the configured model. Check OPENROUTER_MODEL in .env.local and restart the dashboard.' };
  return { status: 502, message: 'The OpenRouter request failed. Check the model configuration and connection, then try again.' };
}
