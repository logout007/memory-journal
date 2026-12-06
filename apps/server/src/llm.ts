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
      body: JSON.stringify({
        model,
        messages: recallMessages(r),
        temperature: 0.2,
        // gpt-oss models think before answering; keep that short and leave room for the answer.
        ...(model.startsWith('openai/gpt-oss') ? { reasoning_effort: 'low', include_reasoning: false, max_completion_tokens: 1200 } : { max_tokens: 400 }),
      }),
      signal: AbortSignal.timeout(timeoutMs),
    }).catch((e: unknown) => {
      throw new LlmError(504, e instanceof Error && e.name === 'TimeoutError' ? 'LLM timed out' : 'LLM unreachable');
    });
    if (res.status === 429) throw new LlmError(429, 'LLM rate limit reached, try again in a minute');
    if (!res.ok) {
      // Groq's error text (e.g. "model decommissioned", "invalid API key") never contains
      // journal content, and without it a failure is impossible to diagnose.
      const detail = await res
        .json()
        .then((b: { error?: { message?: string } }) => b.error?.message ?? '')
        .catch(() => '');
      throw new LlmError(502, `LLM error ${res.status}${detail ? `: ${String(detail).slice(0, 200)}` : ''}`);
    }
    const body = (await res.json()) as { choices?: { message?: { content?: string } }[]; model?: string };
    const answer = body.choices?.[0]?.message?.content?.trim();
    if (!answer) throw new LlmError(502, 'LLM returned no answer');
    return { answer, model: body.model ?? model };
  };
}
