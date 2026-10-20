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
      <form>
        <textarea rows="2" placeholder="Ask about this moment"></textarea>
        <button class="ask" type="submit">Ask</button>
      </form>
      <div class="status" aria-live="polite"></div>
    </section>`;

  const FRAME_NOTICES = {
    ad: 'An ad is playing, so the frame was skipped.',
    'no-video': 'No video found on this page.',
    'no-frame-yet': "The video hasn't shown a frame yet. Let it play a moment, then pause again.",
  };

  /** @param {{ onClose: () => void }} opts */
  ns.createPanel = function ({ onClose }) {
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

    $('.close').addEventListener('click', onClose);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
    });
    // Enter asks, Shift+Enter is a new line.
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
      e.preventDefault();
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
    setAskState({ enabled: false, note: 'Answers arrive in the next update. You can type your question now.' });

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
