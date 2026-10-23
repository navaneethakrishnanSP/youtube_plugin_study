// @ts-check
// Turns provider failures into a small set of kinds the router can act on.
//   rate        per-minute limit; retry after a delay or use the next model
//   quota       daily/monthly free allowance used up (or credits exhausted)
//   auth        key missing, wrong, or revoked
//   model       model ID not found / not available to this key
//   bad-request request rejected (e.g. image too large)
//   transient   provider-side 5xx
//   timeout     no answer in time (e.g. Ollama loading the model)
//   network     no response at all (offline, DNS, Ollama not running)

export class ProviderError extends Error {
  /**
   * @param {string} kind
   * @param {string} message
   * @param {{ status?: number, retryAfterMs?: number | null, provider?: string, model?: string }} [extra]
   */
  constructor(kind, message, extra = {}) {
    super(message);
    this.name = 'ProviderError';
    this.kind = kind;
    this.status = extra.status ?? null;
    this.retryAfterMs = extra.retryAfterMs ?? null;
    this.provider = extra.provider ?? null;
    this.model = extra.model ?? null;
  }
}

/** "52s" / "1.5s" -> ms */
/** @param {unknown} v */
function parseDuration(v) {
  const m = typeof v === 'string' ? /^([\d.]+)s$/.exec(v) : null;
  return m ? Math.round(Number(m[1]) * 1000) : null;
}

/** @param {string} body */
function parseJson(body) {
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

/** Short, key-free message from an error body. */
/** @param {any} json @param {string} body */
function messageOf(json, body) {
  const top = json?.error?.message || json?.message || (typeof json?.error === 'string' ? json.error : '') || body || '';
  // OpenRouter puts the upstream reason in metadata.raw behind "Provider returned error".
  const upstream = json?.error?.metadata?.raw;
  const raw = typeof upstream === 'string' && upstream ? `${top}: ${upstream}` : top;
  return String(raw).replace(/(AIza|gsk_|sk-or-|AQ\.)[\w.-]+/g, '[key]').slice(0, 300);
}

/**
 * @param {number} status
 * @param {string} body
 * @param {{ get(name: string): string | null } | null} headers
 * @returns {{ kind: string, retryAfterMs: number | null, message: string }}
 */
export function classify(status, body, headers) {
  const json = parseJson(body);
  const message = messageOf(json, body);
  const details = Array.isArray(json?.error?.details) ? json.error.details : [];
  const quotaIds = details
    .flatMap((/** @type {any} */ d) => (Array.isArray(d.violations) ? d.violations : []))
    .map((/** @type {any} */ v) => String(v.quotaId || ''));
  const retryInfo = details.find((/** @type {any} */ d) => String(d['@type'] || '').endsWith('RetryInfo'));
  const headerRetry = headers?.get('retry-after');
  const retryAfterMs =
    parseDuration(retryInfo?.retryDelay) ?? (headerRetry && /^\d+$/.test(headerRetry) ? Number(headerRetry) * 1000 : null);

  if (status === 429) {
    // Gemini says which limit in QuotaFailure.quotaId; others only say "rate limit".
    const daily = quotaIds.some((q) => /PerDay/i.test(q)) || /per[- ]day|daily|\bTPD\b|\bRPD\b/i.test(message);
    return { kind: daily ? 'quota' : 'rate', retryAfterMs, message };
  }
  if (status === 402) return { kind: 'quota', retryAfterMs: null, message };
  if (status === 401 || status === 403) return { kind: 'auth', retryAfterMs: null, message };
  if (status === 400 && /api key|API_KEY_INVALID|invalid.*key/i.test(message)) return { kind: 'auth', retryAfterMs: null, message };
  if (status === 404) return { kind: 'model', retryAfterMs: null, message };
  if (status === 400 || status === 413 || status === 422) {
    if (/model.*(not found|does not exist|decommissioned|not supported)/i.test(message)) return { kind: 'model', retryAfterMs: null, message };
    return { kind: 'bad-request', retryAfterMs: null, message };
  }
  if (status >= 500) return { kind: 'transient', retryAfterMs, message };
  return { kind: 'bad-request', retryAfterMs: null, message };
}

/** Plain-language line for the user. */
/** @param {string} kind @param {string} label */
export function explain(kind, label) {
  switch (kind) {
    case 'rate':
      return `${label} is busy (per-minute limit). Try again shortly.`;
    case 'quota':
      return `${label}'s free allowance is used up for now.`;
    case 'auth':
      return `${label} rejected the key. Check it was copied fully.`;
    case 'model':
      return `${label} doesn't offer the configured model to this key.`;
    case 'timeout':
      return label.startsWith('Ollama')
        ? `${label} didn't answer in time. The first use loads the model, which can take a minute. Try again.`
        : `${label} took too long to answer. Try again.`;
    case 'network':
      return label.startsWith('Ollama')
        ? `Couldn't reach ${label}. Check that Ollama is running.`
        : `Couldn't reach ${label}. Check your connection.`;
    case 'transient':
      return `${label} had a server error. Try again.`;
    default:
      return `${label} rejected the request.`;
  }
}
