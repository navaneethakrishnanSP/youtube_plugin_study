// @ts-check
// Answers one question per port: route it, ask the panel for context sized to
// the tier, then walk the provider chain until one answers. Progress lines go
// back to the panel as they happen. Closing the port cancels the request.
import { route, HINT } from '../router/route.js';
import { BUDGETS, chainFor } from '../router/chains.js';
import { buildPrompt } from '../router/prompt.js';
import { getProvider } from '../providers/config.js';
import { ProviderError } from '../providers/errors.js';

export const PORT_NAME = 'study-ask';

const LIMITS = { titleChars: 300, frameB64Chars: 3_000_000, lines: 1000, lineChars: 2000, labelChars: 120 };

const SHORT_REASON = {
  rate: 'is busy',
  quota: 'is out of free allowance',
  auth: 'rejected the key',
  model: "doesn't offer the model",
  timeout: 'was too slow',
  network: "couldn't be reached",
  transient: 'had a server error',
  'bad-request': 'rejected the request',
};

/**
 * @typedef {{ postMessage(m: any): void, onMessage: { addListener(fn: (m: any) => void): void },
 *   onDisconnect: { addListener(fn: () => void): void }, disconnect?(): void }} PortLike
 * @typedef {{ keys: Record<string, string>, settings: Record<string, { enabled?: boolean }> }} Setup
 */

/** @param {any} c @returns {null | { meta: any, frame: any, transcript: any }} */
export function validateContext(c) {
  if (!c || typeof c !== 'object') return null;
  const m = c.meta;
  if (!m || !Number.isFinite(m.time) || m.time < 0) return null;
  const meta = {
    time: m.time,
    title: typeof m.title === 'string' ? m.title.slice(0, LIMITS.titleChars) : '',
    chapter: typeof m.chapter === 'string' ? m.chapter.slice(0, LIMITS.titleChars) : null,
  };
  let frame = null;
  if (c.frame) {
    const f = c.frame;
    if (f.mime !== 'image/jpeg' || typeof f.imageB64 !== 'string' || f.imageB64.length > LIMITS.frameB64Chars) return null;
    if (!/^[A-Za-z0-9+/]+=*$/.test(f.imageB64)) return null;
    frame = { mime: f.mime, imageB64: f.imageB64 };
  }
  let transcript = null;
  if (c.transcript) {
    const t = c.transcript;
    if (!Array.isArray(t.lines) || t.lines.length > LIMITS.lines) return null;
    const lines = [];
    for (const l of t.lines) {
      if (!l || !Number.isFinite(l.start) || typeof l.text !== 'string') return null;
      lines.push({ start: l.start, text: l.text.slice(0, LIMITS.lineChars) });
    }
    transcript = { label: typeof t.label === 'string' ? t.label.slice(0, LIMITS.labelChars) : 'Captions', lines };
  }
  return { meta, frame, transcript };
}

/** @param {{ label: string, kind: string }[]} failures */
export function allFailedMessage(failures) {
  if (failures.every((f) => f.kind === 'quota' || f.kind === 'rate')) {
    return "Quota out: every provider you've set up is busy or out of free allowance. Try again in a minute, or add another free key in settings.";
  }
  const parts = failures.map((f) => `${f.label} ${SHORT_REASON[/** @type {keyof typeof SHORT_REASON} */ (f.kind)] || 'failed'}`);
  return `No provider could answer: ${parts.join('; ')}.`;
}

/**
 * @param {{
 *   loadSetup: () => Promise<Setup>,
 *   generate: (req: any) => Promise<{ text: string, model: string, usage: any }>,
 *   waitTickMs?: number,
 * }} deps
 */
export function createAskHandler(deps) {
  /**
   * @param {PortLike} port
   * @param {() => Promise<boolean>} [isAllowed] checked before any work (study mode still on)
   */
  return function handle(port, isAllowed) {
    const abort = new AbortController();
    /** @type {null | { tier: 'quick' | 'standard' | 'deep', question: string, setup: Setup }} */
    let pending = null;
    let done = false;
    const send = (/** @type {any} */ m) => {
      if (!done && !abort.signal.aborted) port.postMessage(m);
    };
    const finish = (/** @type {any} */ m) => {
      send(m);
      done = true;
    };
    port.onDisconnect.addListener(() => abort.abort());

    port.onMessage.addListener((msg) => {
      if (done || !msg || typeof msg !== 'object') return;
      if (msg.type === 'ask' && !pending) onAsk(msg).catch(fail);
      else if (msg.type === 'context' && pending) onContext(msg, pending).catch(fail);
    });

    /** @param {unknown} err */
    function fail(err) {
      finish({ type: 'error', code: 'internal', message: `Something went wrong: ${err instanceof Error ? err.message : String(err)}` });
    }

    /** @param {any} msg */
    async function onAsk(msg) {
      if (isAllowed && !(await isAllowed())) {
        done = true;
        port.disconnect?.();
        return;
      }
      const r = route(typeof msg.question === 'string' ? msg.question : '', { forceDeep: msg.forceDeep === true });
      if (r.tier === 'none') {
        finish({ type: 'hint', text: HINT });
        return;
      }
      const setup = await deps.loadSetup();
      if (!chainFor(r.tier, setup).length) {
        finish({ type: 'error', code: 'no-providers', message: 'Add a free key in settings to get answers.' });
        return;
      }
      pending = { tier: r.tier, question: r.question, setup };
      send({ type: 'need-context', tier: r.tier, frameEdge: BUDGETS[r.tier].frameEdge });
    }

    /** @param {any} msg @param {NonNullable<typeof pending>} p */
    async function onContext(msg, p) {
      const ctx = validateContext(msg);
      if (!ctx) {
        finish({ type: 'error', code: 'bad-input', message: "Couldn't read this moment of the video. Try pausing again." });
        return;
      }
      const prompt = buildPrompt({ tier: p.tier, question: p.question, ...ctx });
      const budget = BUDGETS[p.tier];
      const chain = chainFor(p.tier, p.setup);
      /** @type {{ label: string, kind: string }[]} */
      const failures = [];
      for (const step of chain) {
        if (abort.signal.aborted) return;
        const prev = failures.at(-1);
        send({
          type: 'progress',
          note: prev ? `${prev.label} ${SHORT_REASON[/** @type {keyof typeof SHORT_REASON} */ (prev.kind)] || 'failed'}; trying ${step.label}…` : `Asking ${step.label}…`,
        });
        const provider = getProvider(step.providerId);
        // Cloud providers get the tier's limit; a local model keeps its longer cold-load time.
        const limitMs = provider.needsKey ? budget.timeoutMs : Math.max(budget.timeoutMs, provider.timeoutMs);
        // A slow provider must not look like a frozen panel: say how long it has been.
        const startedAt = Date.now();
        const ticker = setInterval(() => {
          const secs = Math.round((Date.now() - startedAt) / 1000);
          send({ type: 'progress', note: `Still waiting for ${step.label}… ${secs} s (moves on after ${Math.round(limitMs / 1000)} s)` });
        }, deps.waitTickMs ?? 5000);
        try {
          const out = await deps.generate({
            providerId: step.providerId,
            tier: step.modelTier,
            apiKey: p.setup.keys[step.providerId] || null,
            system: prompt.system,
            parts: prompt.parts,
            maxOutputTokens: budget.maxOutputTokens,
            thinking: provider.kind === 'gemini' ? budget.thinking : null,
            signal: AbortSignal.any([abort.signal, AbortSignal.timeout(limitMs)]),
          });
          finish({
            type: 'answer',
            text: out.text,
            model: out.model,
            provider: step.providerId,
            providerLabel: provider.label.split(' (')[0],
            usage: out.usage,
            tier: p.tier,
            caution: step.caution,
            pausedAt: ctx.meta.time,
            switched: failures.map((f) => ({ label: f.label, kind: f.kind, reason: SHORT_REASON[/** @type {keyof typeof SHORT_REASON} */ (f.kind)] || 'failed' })),
          });
          return;
        } catch (err) {
          if (abort.signal.aborted) return;
          failures.push({ label: step.label, kind: err instanceof ProviderError ? err.kind : 'network' });
        } finally {
          clearInterval(ticker);
        }
      }
      finish({ type: 'error', code: 'all-failed', message: allFailedMessage(failures) });
    }
  };
}
