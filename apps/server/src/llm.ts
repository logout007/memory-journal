import { recallMessages, type RecallRequest } from '@memory-journal/core';

/** Answers a recall question from the given snippets. Stores nothing. */
export type AskLlm = (r: RecallRequest) => Promise<{ answer: string; model: string }>;

export class LlmError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Groq's OpenAI-compatible chat API. Turn on Zero Data Retention in the Groq
 * console so prompts are not kept. The API key stays on the server.
 */
export function groq(apiKey: string, model: string, fetchImpl: typeof fetch = fetch, timeoutMs = 30_000): AskLlm {
  return async (r) => {
    const res = await fetchImpl('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model, messages: recallMessages(r), temperature: 0.2, max_tokens: 400 }),
      signal: AbortSignal.timeout(timeoutMs),
    }).catch((e: unknown) => {
      throw new LlmError(504, e instanceof Error && e.name === 'TimeoutError' ? 'LLM timed out' : 'LLM unreachable');
    });
    if (res.status === 429) throw new LlmError(429, 'LLM rate limit reached, try again in a minute');
    if (!res.ok) throw new LlmError(502, `LLM error ${res.status}`);
    const body = (await res.json()) as { choices?: { message?: { content?: string } }[]; model?: string };
    const answer = body.choices?.[0]?.message?.content?.trim();
    if (!answer) throw new LlmError(502, 'LLM returned no answer');
    return { answer, model: body.model ?? model };
  };
}
