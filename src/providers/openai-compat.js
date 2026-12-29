// @ts-check
// OpenAI-style /chat/completions: one adapter for Groq, OpenRouter and Ollama.
import { ProviderError, classify } from './errors.js';

/**
 * @typedef {{ text: string } | { imageB64: string, mime: string }} Part
 * @typedef {{
 *   provider: string, baseUrl: string, model: string, apiKey: string | null, system: string,
 *   parts: Part[], maxOutputTokens: number, signal?: AbortSignal, fallbacks?: string[],
 * }} GenerateArgs
 */

/** @param {GenerateArgs} a */
export function buildRequest(a) {
  const content = a.parts.map((p) =>
    'imageB64' in p
      ? { type: 'image_url', image_url: { url: `data:${p.mime};base64,${p.imageB64}` } }
      : { type: 'text', text: p.text },
  );
  /** @type {Record<string, string>} */
  const headers = { 'content-type': 'application/json' };
  if (a.apiKey) headers.authorization = `Bearer ${a.apiKey}`;
  if (a.provider === 'openrouter') headers['x-title'] = 'Study Assistant for YouTube';
  const fallbacks = a.fallbacks || [];
  // OpenRouter bills the model that answers; never let a fallback be a paid one.
  if (fallbacks.some((m) => !m.endsWith(':free'))) throw new Error('fallback models must be :free');
  const pick = fallbacks.length ? { models: [a.model, ...fallbacks] } : { model: a.model };
  return {
    url: `${a.baseUrl}/chat/completions`,
    init: {
      method: 'POST',
      headers,
      body: JSON.stringify({
        ...pick,
        messages: [
          { role: 'system', content: a.system },
          { role: 'user', content },
        ],
        max_tokens: a.maxOutputTokens,
        temperature: 0.2,
        stream: false,
        // Reasoning tokens count against max_tokens; a thinking fallback model could
        // spend the whole budget and return nothing. None of ours require reasoning.
        ...(a.provider === 'openrouter' ? { reasoning: { effort: 'none' } } : {}),
      }),
      signal: a.signal,
    },
  };
}

/** @param {any} json */
export function parseResponse(json) {
  const choice = json?.choices?.[0];
  const c = choice?.message?.content;
  const text = Array.isArray(c)
    ? c.filter((/** @type {any} */ x) => typeof x?.text === 'string').map((/** @type {any} */ x) => x.text).join('')
    : typeof c === 'string'
      ? c
      : '';
  const u = json?.usage || {};
  return {
    // Some reasoning models wrap hidden thinking in <think> tags; never show it.
    text: text.replace(/<think>[\s\S]*?<\/think>/g, '').trim(),
    finishReason: choice?.finish_reason || null,
    usage: { in: u.prompt_tokens ?? null, out: u.completion_tokens ?? null, thinking: u.completion_tokens_details?.reasoning_tokens ?? 0 },
  };
}

/**
 * @param {GenerateArgs} a
 * @param {typeof fetch} [fetchImpl]
 */
export async function generate(a, fetchImpl = fetch) {
  const { url, init } = buildRequest(a);
  let res;
  try {
    res = await fetchImpl(url, init);
  } catch (err) {
    if (err instanceof Error && err.name === 'TimeoutError') {
      throw new ProviderError('timeout', err.message, { provider: a.provider, model: a.model });
    }
    throw new ProviderError('network', err instanceof Error ? err.message : 'network error', { provider: a.provider, model: a.model });
  }
  const body = await res.text();
  if (!res.ok) {
    const c = classify(res.status, body, res.headers);
    throw new ProviderError(c.kind, c.message, { status: res.status, retryAfterMs: c.retryAfterMs, provider: a.provider, model: a.model });
  }
  // OpenRouter can return 200 with an error object when the upstream model fails.
  const json = JSON.parse(body);
  if (json?.error) {
    const code = Number(json.error.code) || 500;
    const c = classify(code, JSON.stringify(json), null);
    throw new ProviderError(c.kind, c.message, { status: code, provider: a.provider, model: a.model });
  }
  const out = parseResponse(json);
  // With fallbacks, the response names the model that actually answered.
  const model = typeof json.model === 'string' && json.model ? json.model : a.model;
  if (!out.text) {
    throw new ProviderError('bad-request', `${model} returned an empty answer (finish_reason ${out.finishReason})`, { provider: a.provider, model });
  }
  return { ...out, model };
}
