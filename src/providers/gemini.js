// @ts-check
// Google Gemini native generateContent. The key goes in a header, never the URL.
import { ProviderError, classify } from './errors.js';

/**
 * @typedef {{ text: string } | { imageB64: string, mime: string }} Part
 * @typedef {{
 *   baseUrl: string, model: string, apiKey: string, system: string, parts: Part[],
 *   maxOutputTokens: number, thinking?: 'minimal' | 'low' | 'high' | null, signal?: AbortSignal,
 * }} GenerateArgs
 */

/** @param {GenerateArgs} a */
export function buildRequest(a) {
  const generationConfig = /** @type {Record<string, any>} */ ({ maxOutputTokens: a.maxOutputTokens, temperature: 0.2 });
  if (a.thinking) generationConfig.thinkingConfig = { thinkingLevel: a.thinking };
  const body = {
    system_instruction: { parts: [{ text: a.system }] },
    contents: [
      {
        role: 'user',
        parts: a.parts.map((p) => ('imageB64' in p ? { inline_data: { mime_type: p.mime, data: p.imageB64 } } : { text: p.text })),
      },
    ],
    generationConfig,
  };
  return {
    url: `${a.baseUrl}/models/${encodeURIComponent(a.model)}:generateContent`,
    init: {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': a.apiKey },
      body: JSON.stringify(body),
      signal: a.signal,
    },
  };
}

/** @param {any} json */
export function parseResponse(json) {
  const cand = json?.candidates?.[0];
  const text = (cand?.content?.parts || [])
    .filter((/** @type {any} */ p) => typeof p.text === 'string' && !p.thought)
    .map((/** @type {any} */ p) => p.text)
    .join('');
  const u = json?.usageMetadata || {};
  return {
    text,
    finishReason: cand?.finishReason || null,
    usage: { in: u.promptTokenCount ?? null, out: u.candidatesTokenCount ?? null, thinking: u.thoughtsTokenCount ?? 0 },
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
      throw new ProviderError('timeout', err.message, { provider: 'gemini', model: a.model });
    }
    throw new ProviderError('network', err instanceof Error ? err.message : 'network error', { provider: 'gemini', model: a.model });
  }
  const body = await res.text();
  if (!res.ok) {
    const c = classify(res.status, body, res.headers);
    throw new ProviderError(c.kind, c.message, { status: res.status, retryAfterMs: c.retryAfterMs, provider: 'gemini', model: a.model });
  }
  const out = parseResponse(JSON.parse(body));
  if (!out.text) {
    throw new ProviderError('bad-request', `empty answer (finishReason ${out.finishReason})`, { provider: 'gemini', model: a.model });
  }
  return { ...out, model: a.model };
}
