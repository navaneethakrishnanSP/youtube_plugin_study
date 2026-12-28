// @ts-check
// The in-page study panel. Shadow DOM keeps YouTube's CSS out and ours in.
// Only static markup goes through innerHTML; page and model data use textContent.
(function (root) {
  const ns = root.__ytStudy;

  const CSS = `
    :host { all: initial; display: block; font-family: Roboto, Arial, sans-serif; }
    :host([hidden]) { display: none; }
    :host([data-mode="column"]) { margin: 0 0 12px; }
    :host([data-mode="overlay"]) {
      position: absolute; top: 12px; right: 12px; width: 360px; z-index: 70;
      max-height: calc(100% - 80px); overflow: auto;
    }
    .panel {
      --bg: #ffffff; --fg: #0f0f0f; --muted: #606060; --line: #e5e5e5; --accent: #1a73e8;
      background: var(--bg); color: var(--fg); border: 1px solid var(--line);
      border-radius: 12px; padding: 12px; box-sizing: border-box; font-size: 14px; line-height: 1.4;
    }
    @media (prefers-color-scheme: dark) {
      .panel { --bg: #212121; --fg: #f1f1f1; --muted: #aaaaaa; --line: #3f3f3f; --accent: #8ab4f8; }
    }
    :host([data-mode="overlay"]) .panel { box-shadow: 0 4px 24px rgba(0,0,0,.4); }
    /* Floating over the paused video: the video itself is the frame, so skip the thumbnail. */
    :host([data-mode="overlay"]) figure img { display: none; }
    header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; }
    .label { font-weight: 500; font-size: 15px; }
    .close {
      background: none; border: 0; color: var(--muted); font-size: 20px; line-height: 1;
      cursor: pointer; padding: 4px 8px; border-radius: 6px;
    }
    .close:hover { background: var(--line); }
    .vtitle { font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .where { color: var(--muted); font-size: 13px; margin-top: 2px; }
    figure { margin: 10px 0; }
    img { width: 100%; border-radius: 8px; display: block; background: #000; min-height: 40px; }
    img:not([src]) { display: none; }
    .notice { color: var(--muted); font-size: 12px; margin-top: 6px; }
    form { display: flex; gap: 8px; align-items: flex-end; }
    textarea {
      flex: 1; resize: vertical; min-height: 40px; font: inherit; color: var(--fg); background: transparent;
      border: 1px solid var(--line); border-radius: 8px; padding: 8px; box-sizing: border-box;
    }
    textarea:focus { outline: 2px solid var(--accent); outline-offset: -1px; }
    button.ask {
      background: var(--accent); color: #fff; border: 0; border-radius: 18px; padding: 8px 14px;
      font: inherit; font-weight: 500; cursor: pointer;
    }
    button.ask:disabled { background: var(--line); color: var(--muted); cursor: not-allowed; }
    .status { color: var(--muted); font-size: 12px; margin-top: 8px; min-height: 1em; }
    details.transcript { margin: 0 0 10px; border: 1px solid var(--line); border-radius: 8px; }
    details.transcript summary {
      cursor: pointer; padding: 6px 8px; font-size: 13px; font-weight: 500; list-style-position: inside;
    }
    .tmeta { color: var(--muted); font-weight: 400; }
    /* position: relative makes the list the lines' offsetParent, which the scroll-to-current maths relies on. */
    ol.lines { position: relative; list-style: none; margin: 0; padding: 0 8px 6px; max-height: 180px; overflow-y: auto; font-size: 13px; }
    :host([data-mode="overlay"]) ol.lines { max-height: 120px; }
    ol.lines li { display: flex; gap: 8px; padding: 2px 4px; border-radius: 4px; }
    ol.lines li .ts { color: var(--muted); font-variant-numeric: tabular-nums; flex: none; }
    ol.lines li.current { background: color-mix(in srgb, var(--accent) 16%, transparent); }
    ol.lines li.upcoming { color: var(--muted); }
    .tnote { color: var(--muted); font-size: 12px; padding: 0 8px 6px; }
    .tnote:empty { display: none; }
    .answer { margin-top: 10px; border-top: 1px solid var(--line); padding-top: 10px; }
    .answer[hidden], .err[hidden], .settings[hidden] { display: none; }
    .q { color: var(--muted); font-size: 13px; margin-bottom: 6px; }
    .later { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; font-size: 13px; margin-bottom: 6px; }
    .later:empty { display: none; }
    .body p, .body ul, .body ol, .body pre, .body h4 { margin: 0 0 8px; }
    .body ul, .body ol { padding-left: 20px; }
    .body h4 { font-size: 14px; }
    .body code { font-family: Consolas, Menlo, monospace; font-size: 12.5px; background: var(--line); padding: 0 3px; border-radius: 3px; }
    .body pre { font-family: Consolas, Menlo, monospace; font-size: 12.5px; background: var(--line); padding: 8px; border-radius: 6px; overflow-x: auto; white-space: pre; }
    button.time {
      font: inherit; color: var(--accent); background: none; border: 0; padding: 0; cursor: pointer;
      text-decoration: underline; font-variant-numeric: tabular-nums;
    }
    .later button.time { border: 1px solid var(--accent); border-radius: 12px; padding: 1px 8px; text-decoration: none; }
    .caution { color: #b06000; font-size: 12px; margin-bottom: 4px; }
    .caution:empty, .switched:empty { display: none; }
    .switched { color: var(--muted); font-size: 12px; margin-bottom: 4px; }
    .foot { color: var(--muted); font-size: 12px; }
    .err { margin-top: 8px; color: #c5221f; font-size: 13px; }
    .err.hint { color: var(--muted); }
    @media (prefers-color-scheme: dark) { .err { color: #f28b82; } .caution { color: #fdd663; } }
    button.settings {
      margin-left: 6px; font: inherit; font-size: 12px; border: 1px solid var(--line); background: none;
      color: var(--fg); border-radius: 12px; padding: 2px 10px; cursor: pointer;
    }
  `;

  const MARKUP = `
    <section class="panel" role="complementary" aria-label="Study panel">
      <header>
        <span class="label">Study assistant</span>
        <button class="close" type="button" aria-label="Close study panel">×</button>
      </header>
      <div class="vtitle"></div>
      <div class="where"></div>
      <figure>
        <img alt="Paused video frame">
        <figcaption class="notice" hidden></figcaption>
      </figure>
      <details class="transcript" open>
        <summary>Transcript <span class="tmeta"></span></summary>
        <ol class="lines"></ol>
        <div class="tnote"></div>
      </details>
      <form>
        <textarea rows="2" placeholder="Ask about this moment"></textarea>
        <button class="ask" type="submit">Ask</button>
      </form>
      <div class="status" aria-live="polite"></div>
      <div class="err" role="alert" hidden><span class="emsg"></span><button class="settings" type="button" hidden>Open settings</button></div>
      <div class="answer" hidden>
        <div class="q"></div>
        <div class="later"></div>
        <div class="body"></div>
        <div class="caution"></div>
        <div class="switched"></div>
        <div class="foot"></div>
      </div>
    </section>`;

  const FRAME_NOTICES = {
    ad: 'An ad is playing, so the frame was skipped.',
    'no-video': 'No video found on this page.',
    'no-frame-yet': "The video hasn't shown a frame yet. Let it play a moment, then pause again.",
  };

  const TRANSCRIPT_NOTES = {
    loading: 'Loading captions…',
    none: "This video has no captions. Answers will use what's on screen only.",
    error: "Couldn't load captions this time. Answers will use what's on screen only.",
  };

  const READY_NOTE = 'Enter to ask · Shift+Enter for a new line · Ctrl+Enter for a deeper answer';
  const TIER_LABEL = { quick: 'Quick', standard: 'Standard', deep: 'Deep' };

  /** @param {number} sec @param {string} label @param {(sec: number) => void} onJump */
  function timeButton(sec, label, onJump) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'time';
    b.textContent = label;
    b.title = `Jump to ${label}`;
    b.addEventListener('click', () => onJump(sec));
    return b;
  }

  /**
   * DOM for parsed answer spans. Text only ever goes in through textContent.
   * @param {any[]} spans @param {(sec: number) => void} onJump
   */
  function spansToNodes(spans, onJump) {
    return spans.map((s) => {
      if (s.t === 'time') return timeButton(s.v, s.label, onJump);
      const el = s.t === 'b' ? document.createElement('strong') : s.t === 'code' ? document.createElement('code') : null;
      if (!el) return document.createTextNode(s.v);
      el.textContent = s.v;
      return el;
    });
  }

  /** @param {any[]} blocks @param {(sec: number) => void} onJump */
  function blocksToNodes(blocks, onJump) {
    return blocks.map((b) => {
      if (b.type === 'pre') {
        const pre = document.createElement('pre');
        pre.textContent = b.text;
        return pre;
      }
      if (b.type === 'ul' || b.type === 'ol') {
        const list = document.createElement(b.type);
        for (const item of b.items) {
          const li = document.createElement('li');
          li.append(...spansToNodes(item, onJump));
          list.append(li);
        }
        return list;
      }
      const el = document.createElement(b.type === 'h' ? 'h4' : 'p');
      el.append(...spansToNodes(b.spans, onJump));
      return el;
    });
  }

  /** @param {any} usage */
  function tokensText(usage) {
    const n = (/** @type {number | null | undefined} */ x) => (typeof x === 'number' ? x.toLocaleString('en') : '?');
    const thinking = usage && usage.thinking ? ` + ${n(usage.thinking)} thinking` : '';
    return `${n(usage && usage.in)} in / ${n(usage && usage.out)} out${thinking} tokens`;
  }

  /**
   * @param {{
   *   onClose: () => void,
   *   onAsk?: (q: { question: string, forceDeep: boolean }) => void,
   *   onJump?: (sec: number) => void,
   *   onOpenSettings?: () => void,
   * }} opts
   */
  ns.createPanel = function ({ onClose, onAsk = () => undefined, onJump = () => undefined, onOpenSettings = () => undefined }) {
    const host = document.createElement('div');
    host.id = 'yt-study-panel-host';
    for (const type of ns.ISOLATED_EVENTS) host.addEventListener(type, (e) => e.stopPropagation());

    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `<style>${CSS}</style>${MARKUP}`;
    const $ = (/** @type {string} */ sel) => /** @type {HTMLElement} */ (shadow.querySelector(sel));
    const img = /** @type {HTMLImageElement} */ ($('img'));
    const notice = $('.notice');
    const status = $('.status');
    const input = /** @type {HTMLTextAreaElement} */ ($('textarea'));

    const askButton = /** @type {HTMLButtonElement} */ ($('button.ask'));
    const form = /** @type {HTMLFormElement} */ ($('form'));

    const answer = $('.answer');
    const err = $('.err');
    const settingsButton = /** @type {HTMLButtonElement} */ ($('button.settings'));
    let forceDeep = false;

    $('.close').addEventListener('click', onClose);
    settingsButton.addEventListener('click', () => onOpenSettings());
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const deep = forceDeep;
      forceDeep = false;
      if (askButton.disabled) return;
      onAsk({ question: input.value.trim(), forceDeep: deep });
    });
    // Enter asks, Shift+Enter is a new line, Ctrl+Enter (Cmd+Enter) asks for a deeper answer.
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
      e.preventDefault();
      forceDeep = e.ctrlKey || e.metaKey;
      if (!askButton.disabled) form.requestSubmit();
    });

    /**
     * Ask button state plus the line under it. The button is disabled, never hidden,
     * whenever an answer can't be produced, and the note always says why.
     * @param {{ enabled: boolean, note: string }} s
     */
    function setAskState(s) {
      askButton.disabled = !s.enabled;
      status.textContent = s.note;
    }
    setAskState({ enabled: true, note: READY_NOTE });

    function clearResult() {
      answer.hidden = true;
      err.hidden = true;
      settingsButton.hidden = true;
      delete host.dataset.answer;
    }

    /** @param {string} text @param {boolean} isHint @param {boolean} settings */
    function showLine(text, isHint, settings) {
      clearResult();
      err.hidden = false;
      err.classList.toggle('hint', isHint);
      err.setAttribute('role', isHint ? 'status' : 'alert');
      $('.emsg').textContent = text;
      settingsButton.hidden = !settings;
      host.dataset.answer = isHint ? 'hint' : 'error';
      setAskState({ enabled: true, note: READY_NOTE });
    }

    /** @param {string} text */
    function setNotice(text) {
      notice.textContent = text;
      notice.hidden = !text;
    }

    return {
      host,
      isOpen: () => host.isConnected && !host.hidden,
      show() {
        host.hidden = false;
      },
      hide() {
        host.hidden = true;
      },
      destroy() {
        host.remove();
      },
      focusInput() {
        input.focus({ preventScroll: true });
      },
      setAskState,
      /**
       * A question is in flight: Ask stays visible but disabled, and the line says what is happening.
       * @param {string} question @param {string} note
       */
      setBusy(question, note) {
        clearResult();
        $('.q').textContent = question;
        host.dataset.answer = 'busy';
        setAskState({ enabled: false, note });
      },
      /** @param {string} note */
      setProgress(note) {
        if (host.dataset.answer === 'busy') status.textContent = note;
      },
      /** Back to idle without a result (e.g. the request was cancelled). */
      ready() {
        if (host.dataset.answer === 'busy') delete host.dataset.answer;
        setAskState({ enabled: true, note: READY_NOTE });
      },
      /** @param {string} text */
      showHint(text) {
        showLine(text, true, false);
      },
      /** @param {string} message @param {{ settings?: boolean }} [opts] */
      showError(message, opts = {}) {
        showLine(message, false, Boolean(opts.settings));
      },
      /**
       * @param {{ question: string, text: string, model: string, providerLabel: string, usage: any,
       *   tier: 'quick' | 'standard' | 'deep', caution: string | null, pausedAt: number,
       *   switched: { label: string, kind: string, reason?: string }[] }} a
       */
      showAnswer(a) {
        clearResult();
        const blocks = ns.parseAnswer(a.text);
        $('.q').textContent = a.question;
        const later = $('.later');
        const times = ns.laterTimes(blocks, a.pausedAt);
        later.replaceChildren(...(times.length ? [document.createTextNode('Explained at'), ...times.map((t) => timeButton(t.v, t.label, onJump))] : []));
        $('.body').replaceChildren(...blocksToNodes(blocks, onJump));
        $('.caution').textContent = a.caution || '';
        // Name the models when two from the same provider are involved.
        const sameProvider = a.switched.some((x) => x.label.split(' (')[0] === a.providerLabel);
        const name = (/** @type {string} */ label) => (sameProvider ? label : label.split(' (')[0]);
        $('.switched').textContent = a.switched.length
          ? `${a.switched.map((x) => `${name(x.label)} ${x.reason || "couldn't answer"}`).join('; ')}, so ${name(`${a.providerLabel} (${a.model})`)} answered.`
          : '';
        $('.foot').textContent = `${a.providerLabel} · ${a.model} · ${TIER_LABEL[a.tier]} · ${tokensText(a.usage)}`;
        answer.hidden = false;
        host.dataset.answer = 'ok';
        input.value = '';
        setAskState({ enabled: true, note: READY_NOTE });
      },
      /**
       * @param {{ status: 'loading' | 'none' | 'error' }
       *   | { status: 'ok', label: string, window: { from: number, to: number, lines: { start: number, text: string, role: string }[] } }} t
       */
      renderTranscript(t) {
        const ol = /** @type {HTMLOListElement} */ ($('ol.lines'));
        const meta = $('.tmeta');
        const note = $('.tnote');
        ol.replaceChildren();
        if (t.status !== 'ok') {
          meta.textContent = '';
          note.textContent = TRANSCRIPT_NOTES[t.status];
          host.dataset.transcript = t.status;
          return;
        }
        const { window: win, label } = t;
        meta.textContent = `· ${label} · ${ns.formatTime(win.from)}–${ns.formatTime(win.to)}`;
        note.textContent = win.lines.length ? '' : 'No captions near this point.';
        for (const line of win.lines) {
          const li = document.createElement('li');
          li.className = line.role;
          const ts = document.createElement('span');
          ts.className = 'ts';
          ts.textContent = ns.formatTime(line.start);
          const text = document.createElement('span');
          text.textContent = line.text;
          li.append(ts, text);
          ol.append(li);
        }
        host.dataset.transcript = 'ok';
        // Keep the current line in view inside the list without scrolling the page.
        const current = /** @type {HTMLElement | null} */ (ol.querySelector('li.current'));
        if (current) ol.scrollTop = Math.max(0, current.offsetTop - ol.clientHeight / 3);
      },
      /** @param {{ title: string, chapter: string | null, time: number, frame?: any }} cap */
      render(cap) {
        $('.vtitle').textContent = cap.title || 'Untitled video';
        $('.vtitle').title = cap.title || '';
        $('.where').textContent =
          `Paused at ${ns.formatTime(cap.time)}` + (cap.chapter ? ` · ${cap.chapter}` : '');
        const frame = cap.frame;
        if (frame && frame.dataUrl) {
          img.src = frame.dataUrl;
          img.dataset.brightness = String(frame.brightness);
          setNotice(frame.brightness < 8 ? 'The frame looks black.' : '');
        } else {
          img.removeAttribute('src');
          delete img.dataset.brightness;
          setNotice(frame ? FRAME_NOTICES[frame.error] || "Couldn't capture the frame." : '');
        }
      },
    };
  };
})(globalThis);
