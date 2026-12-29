// @ts-check
// Turns model text into a small, safe block structure for the panel: paragraphs,
// bullet and numbered lists, code blocks, headings, and inline bold / code /
// [mm:ss] times. Nothing here produces HTML; the panel builds DOM with textContent.
(function (root) {
  const ns = (root.__ytStudy = root.__ytStudy || {});
  const MAX_CHARS = 20_000;

  /** "12:34" or "1:02:03" -> seconds, else null */
  /** @param {string} s */
  ns.parseClock = function (s) {
    const m = /^(?:(\d{1,2}):)?(\d{1,3}):([0-5]\d)$/.exec(s);
    if (!m) return null;
    return Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  };

  /**
   * Inline spans: **bold**, `code`, [mm:ss].
   * @param {string} text
   * @returns {({ t: 'text' | 'b' | 'code', v: string } | { t: 'time', v: number, label: string })[]}
   */
  ns.parseInline = function (text) {
    /** @type {any[]} */
    const out = [];
    const re = /\*\*([^*]+)\*\*|`([^`]+)`|\[((?:\d{1,2}:)?\d{1,3}:[0-5]\d)\]/g;
    let last = 0;
    let m;
    while ((m = re.exec(text))) {
      if (m.index > last) out.push({ t: 'text', v: text.slice(last, m.index) });
      if (m[1] !== undefined) out.push({ t: 'b', v: m[1] });
      else if (m[2] !== undefined) out.push({ t: 'code', v: m[2] });
      else {
        const sec = ns.parseClock(m[3]);
        out.push(sec === null ? { t: 'text', v: m[0] } : { t: 'time', v: sec, label: m[3] });
      }
      last = re.lastIndex;
    }
    if (last < text.length) out.push({ t: 'text', v: text.slice(last) });
    return out;
  };

  /**
   * @param {string} raw
   * @returns {{ type: 'p' | 'h' | 'ul' | 'ol' | 'pre', spans?: any[], items?: any[][], text?: string }[]}
   */
  ns.parseAnswer = function (raw) {
    const lines = String(raw ?? '').slice(0, MAX_CHARS).replace(/\r\n?/g, '\n').split('\n');
    /** @type {any[]} */
    const blocks = [];
    /** @type {string[]} */
    let para = [];
    const flush = () => {
      if (para.length) blocks.push({ type: 'p', spans: ns.parseInline(para.join(' ')) });
      para = [];
    };
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/^\s*```/.test(line)) {
        flush();
        const code = [];
        for (i += 1; i < lines.length && !/^\s*```/.test(lines[i]); i++) code.push(lines[i]);
        blocks.push({ type: 'pre', text: code.join('\n') });
        continue;
      }
      const bullet = /^\s*[-*•]\s+(.*)$/.exec(line);
      const numbered = /^\s*\d{1,3}[.)]\s+(.*)$/.exec(line);
      const heading = /^\s*#{1,6}\s+(.*)$/.exec(line);
      if (bullet || numbered) {
        flush();
        const type = bullet ? 'ul' : 'ol';
        const prev = blocks.at(-1);
        const spans = ns.parseInline(/** @type {RegExpExecArray} */ (bullet || numbered)[1]);
        if (prev && prev.type === type) prev.items.push(spans);
        else blocks.push({ type, items: [spans] });
      } else if (heading) {
        flush();
        blocks.push({ type: 'h', spans: ns.parseInline(heading[1]) });
      } else if (!line.trim()) {
        flush();
      } else {
        para.push(line.trim());
      }
    }
    flush();
    return blocks;
  };

  /**
   * Times cited in the answer that come after the pause, in order, without repeats:
   * the "explained at mm:ss" jump links.
   * @param {ReturnType<typeof ns.parseAnswer>} blocks
   * @param {number} pausedAt
   */
  ns.laterTimes = function (blocks, pausedAt) {
    const seen = new Set();
    /** @type {{ v: number, label: string }[]} */
    const out = [];
    const visit = (/** @type {any[]} */ spans) => {
      for (const s of spans) {
        if (s.t === 'time' && s.v > pausedAt && !seen.has(s.v)) {
          seen.add(s.v);
          out.push({ v: s.v, label: s.label });
        }
      }
    };
    for (const b of blocks) {
      if (b.spans) visit(b.spans);
      if (b.items) b.items.forEach(visit);
    }
    return out.sort((a, b) => a.v - b.v);
  };
})(globalThis);
