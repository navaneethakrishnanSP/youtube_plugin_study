// @ts-check
// Pure transcript logic: parse YouTube json3 captions, pick a track, cut the
// window around the paused time. Classic script (content scripts can't import);
// unit-tested in Node through a vm sandbox.
(function (root) {
  const ns = (root.__ytStudy = root.__ytStudy || {});

  ns.WINDOW_BACK_SEC = 150;
  ns.WINDOW_AHEAD_SEC = 60;
  ns.MAX_CAPTION_BYTES = 8 * 1024 * 1024;

  /**
   * json3 -> [{ start, end, text }] sorted by start. Auto-generated tracks include
   * newline-only "append" events and per-word segments; both collapse into lines.
   * @param {any} json
   * @returns {{ start: number, end: number, text: string }[]}
   */
  ns.parseJson3 = function (json) {
    const events = json && Array.isArray(json.events) ? json.events : [];
    const out = [];
    for (const e of events) {
      if (!Array.isArray(e.segs) || typeof e.tStartMs !== 'number') continue;
      const text = e.segs
        .map((/** @type {any} */ s) => (typeof s.utf8 === 'string' ? s.utf8 : ''))
        .join('')
        .replace(/\s+/g, ' ')
        .trim();
      if (!text) continue;
      const start = e.tStartMs / 1000;
      const dur = typeof e.dDurationMs === 'number' ? e.dDurationMs / 1000 : 0;
      out.push({ start, end: start + dur, text });
    }
    return out.sort((a, b) => a.start - b.start);
  };

  /**
   * Which caption track to load. Keep what the user already has on; otherwise
   * prefer a human-made English track, then auto-generated English, then any
   * human-made track, then anything.
   * @param {{ languageCode: string, kind?: string }[]} tracks
   * @param {string | null} currentLang language of the track currently shown, if any
   */
  ns.pickTrack = function (tracks, currentLang) {
    if (!Array.isArray(tracks) || tracks.length === 0) return null;
    const isAsr = (/** @type {any} */ t) => t.kind === 'asr';
    const isEn = (/** @type {any} */ t) => /^en\b/i.test(t.languageCode || '');
    return (
      (currentLang && tracks.find((t) => t.languageCode === currentLang)) ||
      tracks.find((t) => isEn(t) && !isAsr(t)) ||
      tracks.find((t) => isEn(t) && isAsr(t)) ||
      tracks.find((t) => !isAsr(t)) ||
      tracks[0]
    );
  };

  /** @param {{ languageCode: string, kind?: string, name?: string }} track */
  ns.trackLabel = function (track) {
    const name = track.name || track.languageCode;
    // YouTube usually names auto tracks "English (auto-generated)" already.
    return track.kind === 'asr' && !/auto-generated/i.test(name) ? `${name} (auto-generated)` : name;
  };

  /**
   * Lines from `back` seconds before `t` to `ahead` seconds after, each tagged
   * past / current / upcoming relative to `t`.
   * @param {{ start: number, end: number, text: string }[]} lines
   * @param {number} t
   * @param {number} [back]
   * @param {number} [ahead]
   */
  ns.windowAround = function (lines, t, back = ns.WINDOW_BACK_SEC, ahead = ns.WINDOW_AHEAD_SEC) {
    const from = Math.max(0, t - back);
    const to = t + ahead;
    const picked = lines.filter((l) => l.start >= from && l.start <= to);
    // Current = the last line that started at or before t.
    let currentIdx = -1;
    picked.forEach((l, i) => {
      if (l.start <= t) currentIdx = i;
    });
    return {
      from,
      to: picked.length ? Math.max(t, picked[picked.length - 1].start) : t,
      lines: picked.map((l, i) => ({
        ...l,
        role: i === currentIdx ? 'current' : i < currentIdx || l.start <= t ? 'past' : 'upcoming',
      })),
    };
  };

  /** Rough token estimate for budgeting (~4 characters per token). */
  /** @param {string} text */
  ns.estimateTokens = function (text) {
    return Math.ceil((text || '').length / 4);
  };
})(globalThis);
