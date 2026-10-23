// @ts-check
// One entry point for every provider: pick the adapter by kind and run it.
import { getProvider } from './config.js';
import { ProviderError, explain } from './errors.js';
import * as gemini from './gemini.js';
import * as openai from './openai-compat.js';

// 32x32 solid red PNG (99 bytes). The Test call asks for its colour, which proves
// the key works and that the model can read images.
const TEST_IMAGE_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAKklEQVR4nGO4IyJCU8QwasGoBaMWjFowasGoBaMWjFowasGoBaMWDBULAJ3LED3QqzauAAAAAElFTkSuQmCC';

/**
 * @typedef {{ text: string } | { imageB64: string, mime: string }} Part
 * @param {{
 *   providerId: string, tier: 'quick' | 'standard' | 'deep', apiKey: string | null, baseUrl?: string,
 *   model?: string, system: string, parts: Part[], maxOutputTokens: number,
 *   thinking?: 'minimal' | 'low' | 'high' | null, signal?: AbortSignal,
 * }} req
 * @param {typeof fetch} [fetchImpl]
 */
export async function generate(req, fetchImpl = fetch) {
  const p = getProvider(req.providerId);
  if (p.needsKey && !req.apiKey) throw new ProviderError('auth', 'no key saved', { provider: p.id });
  const common = {
    baseUrl: req.baseUrl || p.baseUrl,
    model: req.model || p.models[req.tier],
    system: req.system,
    parts: req.parts,
    maxOutputTokens: req.maxOutputTokens,
    signal: req.signal,
    fallbacks: req.model ? [] : p.fallbacks,
  };
  if (p.kind === 'gemini') {
    return gemini.generate({ ...common, apiKey: /** @type {string} */ (req.apiKey), thinking: req.thinking ?? null }, fetchImpl);
  }
  return openai.generate({ ...common, provider: p.id, apiKey: req.apiKey }, fetchImpl);
}

/**
 * The settings page's Test button: a real, tiny call with an image.
 * @param {{ providerId: string, apiKey: string | null, baseUrl?: string }} req
 * @param {typeof fetch} [fetchImpl]
 */
export async function testProvider(req, fetchImpl = fetch) {
  const p = getProvider(req.providerId);
  const started = Date.now();
  try {
    const out = await generate(
      {
        providerId: p.id,
        tier: 'quick',
        apiKey: req.apiKey,
        baseUrl: req.baseUrl,
        system: 'Answer with a single word.',
        parts: [{ imageB64: TEST_IMAGE_B64, mime: 'image/png' }, { text: 'What colour is this image?' }],
        maxOutputTokens: 64,
        thinking: p.kind === 'gemini' ? 'minimal' : null,
        signal: AbortSignal.timeout(p.timeoutMs),
      },
      fetchImpl,
    );
    return {
      ok: true,
      model: out.model,
      latencyMs: Date.now() - started,
      sawImage: /red/i.test(out.text),
      reply: out.text.slice(0, 80),
      usage: out.usage,
    };
  } catch (err) {
    const kind = err instanceof ProviderError ? err.kind : 'network';
    const detail = err instanceof Error ? err.message : String(err);
    return { ok: false, kind, message: explain(kind, p.label), detail: detail.slice(0, 200), latencyMs: Date.now() - started };
  }
}
