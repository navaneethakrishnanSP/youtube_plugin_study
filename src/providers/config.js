// @ts-check
// Free providers only. Model IDs change often: check provider docs before editing.
// Last checked 2026-10-22 (Gemini models list on our key, Groq vision docs,
// OpenRouter live model list).

/**
 * @typedef {{
 *   id: 'gemini' | 'groq' | 'openrouter' | 'ollama',
 *   label: string,
 *   kind: 'gemini' | 'openai',
 *   baseUrl: string,
 *   needsKey: boolean,
 *   keyUrl: string | null,
 *   note: string,
 *   models: { quick: string, standard: string, deep: string },
 *   fallbacks?: string[],
 *   timeoutMs: number,
 * }} ProviderConfig
 */

/** @type {ProviderConfig[]} */
export const PROVIDERS = [
  {
    id: 'gemini',
    label: 'Google Gemini',
    kind: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    needsKey: true,
    keyUrl: 'https://aistudio.google.com/apikey',
    note: 'Free, no card. Reads slides. About 15 requests a minute per model.',
    models: { quick: 'gemini-3.5-flash-lite', standard: 'gemini-3.8-flash', deep: 'gemini-3.8-flash' },
    timeoutMs: 30_000,
  },
  {
    id: 'groq',
    label: 'Groq',
    kind: 'openai',
    baseUrl: 'https://api.groq.com/openai/v1',
    needsKey: true,
    keyUrl: 'https://console.groq.com/keys',
    note: 'Free plan. Very fast. Reads slides.',
    models: { quick: 'qwen/qwen3.8-27b', standard: 'qwen/qwen3.8-27b', deep: 'qwen/qwen3.8-27b' },
    timeoutMs: 30_000,
  },
  {
    id: 'openrouter',
    label: 'OpenRouter (free models)',
    kind: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    needsKey: true,
    keyUrl: 'https://openrouter.ai/keys',
    note: 'Free models only. About 50 requests a day without credits. Reads slides.',
    models: { quick: 'google/gemma-4-31b-it:free', standard: 'google/gemma-4-31b-it:free', deep: 'google/gemma-4-31b-it:free' },
    // Free models are often busy upstream; OpenRouter tries these next, in order.
    // Free vision models only: OpenRouter bills whichever model answers.
    fallbacks: ['google/gemma-4-26b-a4b-it:free', 'nvidia/nemotron-3.5-super-vl:free'],
    timeoutMs: 45_000,
  },
  {
    id: 'ollama',
    label: 'Ollama (optional, on this computer)',
    kind: 'openai',
    baseUrl: 'http://localhost:11434/v1',
    needsKey: false,
    keyUrl: 'https://ollama.com/download',
    note: 'Free and offline. Needs Ollama installed and a vision model pulled.',
    models: { quick: 'qwen3-vl:4b-instruct', standard: 'qwen3-vl:4b-instruct', deep: 'qwen3-vl:4b-instruct' },
    // The first call loads the model into memory (15 s measured from a shell, longer with Chrome busy).
    timeoutMs: 120_000,
  },
];

/** @param {string} id */
export function getProvider(id) {
  const p = PROVIDERS.find((x) => x.id === id);
  if (!p) throw new Error(`unknown provider: ${id}`);
  return p;
}
