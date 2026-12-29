// @ts-check
// Isolated-world side of caption capture: receives captions from hook-main.js,
// validates and caches them per video, and asks the page hook to load a track
// when nothing is cached. Page events are untrusted: size-capped, shape-checked,
// and only ever rendered as text.
(function (root) {
  const ns = root.__ytStudy;
  const TO_PAGE = 'ytstudy:to-page';
  const FROM_PAGE = 'ytstudy:from-page';
  const TRACKS_TIMEOUT_MS = 1500;
  const LOAD_TIMEOUT_MS = 6000;
  const CACHE_MAX = 3;

  /** @type {Map<string, { lines: { start: number, end: number, text: string }[], lang: string | null }>} */
  const cache = new Map();
  /** @type {Map<string, Promise<any>>} */
  const inflight = new Map();
  /** @type {Set<(msg: any) => void>} */
  const listeners = new Set();

  /** @param {Record<string, any>} msg */
  function toPage(msg) {
    document.dispatchEvent(new CustomEvent(TO_PAGE, { detail: JSON.stringify(msg) }));
  }

  /** @param {string} videoId @param {string | null} lang @param {string} body */
  function store(videoId, lang, body) {
    let json;
    try {
      json = JSON.parse(body);
    } catch {
      return;
    }
    const lines = ns.parseJson3(json);
    if (!lines.length) return;
    cache.delete(videoId);
    cache.set(videoId, { lines, lang });
    while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
  }

  document.addEventListener(FROM_PAGE, (e) => {
    const detail = /** @type {CustomEvent} */ (e).detail;
    if (typeof detail !== 'string' || detail.length > ns.MAX_CAPTION_BYTES) return;
    let msg;
    try {
      msg = JSON.parse(detail);
    } catch {
      return;
    }
    if (!msg || typeof msg.type !== 'string') return;
    if (msg.type === 'captions' && typeof msg.videoId === 'string' && typeof msg.body === 'string') {
      store(msg.videoId, typeof msg.lang === 'string' ? msg.lang : null, msg.body);
    }
    for (const fn of listeners) fn(msg);
  });

  /**
   * Resolve with the first page message matching `pred`, or null after `ms`.
   * @param {(msg: any) => boolean} pred
   * @param {number} ms
   */
  function waitForMessage(pred, ms) {
    return new Promise((resolve) => {
      const done = (/** @type {any} */ value) => {
        listeners.delete(fn);
        clearTimeout(timer);
        resolve(value);
      };
      const fn = (/** @type {any} */ msg) => {
        if (pred(msg)) done(msg);
      };
      const timer = setTimeout(() => done(null), ms);
      listeners.add(fn);
    });
  }

  /** @param {string} videoId */
  async function fetchTranscript(videoId) {
    const tracksMsg = waitForMessage((m) => m.type === 'tracks', TRACKS_TIMEOUT_MS);
    toPage({ type: 'tracks' });
    const info = await tracksMsg;
    if (!info) return { status: 'error', reason: 'player-not-reachable' };
    const tracks = Array.isArray(info.tracks) ? info.tracks : [];
    if (cache.has(videoId)) return found(videoId, tracks);
    if (!tracks.length) return { status: 'none' };
    const track = ns.pickTrack(tracks, info.currentLang);
    const loaded = waitForMessage((m) => m.type === 'load-done', LOAD_TIMEOUT_MS);
    toPage({ type: 'load', languageCode: track.languageCode });
    await loaded;
    return cache.has(videoId) ? found(videoId, tracks) : { status: 'error', reason: 'no-caption-response' };
  }

  /** @param {string} videoId @param {any[]} tracks */
  function found(videoId, tracks) {
    const entry = /** @type {NonNullable<ReturnType<typeof cache.get>>} */ (cache.get(videoId));
    const track = tracks.find((t) => t.languageCode === entry.lang) || { languageCode: entry.lang || 'unknown' };
    return { status: 'ok', lines: entry.lines, label: ns.trackLabel(track) };
  }

  /**
   * Transcript for a video: from cache, or by asking the page hook to load captions.
   * @param {string} videoId
   * @returns {Promise<{ status: 'ok', lines: any[], label: string } | { status: 'none' } | { status: 'error', reason: string }>}
   */
  ns.getTranscript = function (videoId) {
    if (!inflight.has(videoId)) {
      inflight.set(
        videoId,
        fetchTranscript(videoId).finally(() => inflight.delete(videoId)),
      );
    }
    return /** @type {Promise<any>} */ (inflight.get(videoId));
  };

  ns.setCaptureEnabled = (/** @type {boolean} */ on) => toPage({ type: on ? 'enable' : 'disable' });
})(globalThis);
