// @ts-check
// Which providers to try, in order, for each tier, and how much to send them.
// Only providers the user has set up (key saved, or Ollama switched on) are used.
import { getProvider } from '../providers/config.js';

/**
 * @typedef {'quick' | 'standard' | 'deep'} Tier
 * @typedef {{
 *   frameEdge: number, backSec: number, aheadSec: number,
 *   maxOutputTokens: number, thinking: 'minimal' | 'low' | 'high', timeoutMs: number,
 * }} TierBudget
 * @typedef {{ providerId: string, modelTier: Tier, label: string, caution: string | null }} Step
 */

/** @type {Record<Tier, TierBudget>} */
export const BUDGETS = {
  // Thinking tokens count against the output cap on Gemini, so caps leave room for them.
  // timeoutMs is how long one cloud provider gets before the next is tried (user choice
  // 2026-10-23: an overloaded Gemini hung the full 90 s on deep while Groq took ~1 s).
  quick: { frameEdge: 512, backSec: 30, aheadSec: 15, maxOutputTokens: 512, thinking: 'minimal', timeoutMs: 30_000 },
  standard: { frameEdge: 768, backSec: 150, aheadSec: 60, maxOutputTokens: 2048, thinking: 'low', timeoutMs: 25_000 },
  deep: { frameEdge: 1024, backSec: 150, aheadSec: 60, maxOutputTokens: 8192, thinking: 'high', timeoutMs: 40_000 },
};

const LOCAL_CAUTION = 'Answered by the small local model. Double-check it.';
const LITE_CAUTION = 'Answered by a smaller, faster model. Double-check it.';

/** @type {Record<Tier, { providerId: string, modelTier: Tier, caution?: string }[]>} */
const ORDER = {
  quick: [
    { providerId: 'ollama', modelTier: 'quick' },
    { providerId: 'gemini', modelTier: 'quick' },
    { providerId: 'groq', modelTier: 'quick' },
    { providerId: 'openrouter', modelTier: 'quick' },
  ],
  standard: [
    { providerId: 'gemini', modelTier: 'standard' },
    { providerId: 'groq', modelTier: 'standard' },
    { providerId: 'openrouter', modelTier: 'standard' },
    { providerId: 'gemini', modelTier: 'quick' },
    { providerId: 'ollama', modelTier: 'standard', caution: LOCAL_CAUTION },
  ],
  deep: [
    { providerId: 'gemini', modelTier: 'deep' },
    { providerId: 'groq', modelTier: 'deep' },
    { providerId: 'openrouter', modelTier: 'deep' },
    // Last resort, so a Gemini-only setup still answers when the main model is overloaded.
    { providerId: 'gemini', modelTier: 'quick', caution: LITE_CAUTION },
  ],
};

/**
 * @param {Tier} tier
 * @param {{ keys: Record<string, string>, settings: Record<string, { enabled?: boolean }> }} setup
 * @returns {Step[]}
 */
export function chainFor(tier, { keys, settings }) {
  return ORDER[tier]
    .filter((s) => {
      const p = getProvider(s.providerId);
      return p.needsKey ? Boolean(keys[p.id]) : Boolean(settings[p.id]?.enabled);
    })
    .map((s) => {
      const p = getProvider(s.providerId);
      return { providerId: p.id, modelTier: s.modelTier, label: `${p.label.split(' (')[0]} (${p.models[s.modelTier]})`, caution: s.caution ?? null };
    });
}
