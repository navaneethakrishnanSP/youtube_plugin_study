// @ts-check
// Wires the panel to the page: player button, hotkey message, SPA navigation,
// layout changes, and on/off for this tab. Safe to inject more than once.
(function (root) {
  const ns = root.__ytStudy;
  // Content files are read from disk on every injection, the service worker only
  // when the extension loads: an older worker can inject this file without its
  // newer siblings. Starting half-wired breaks the panel, so refuse instead.
  const NEEDS = ['bookIcon', 'choosePlacement', 'windowAround', 'capture', 'getTranscript', 'setCaptureEnabled', 'parseAnswer', 'createPanel'];
  const missing = NEEDS.filter((k) => typeof ns?.[k] !== 'function');
  if (missing.length) {
    console.warn(`[study] incomplete install (missing ${missing.join(', ')}). Reload the extension at chrome://extensions.`);
    return;
  }
  if (ns.started) {
    ns.enable();
    return;
  }
  ns.started = true;

  const BUTTON_ID = 'yt-study-toggle-btn';
  /** @type {ReturnType<typeof ns.createPanel> | null} */
  let panel = null;
  let enabled = false;
  /** @type {HTMLVideoElement | null} */
  let attachedVideo = null;
  /** @type {MutationObserver | null} */
  let layoutObserver = null;

  const isWatch = () => location.pathname === '/watch';
  const flexy = () => document.querySelector('ytd-watch-flexy');

  function placement() {
    const f = flexy();
    return ns.choosePlacement({
      theater: Boolean(f && f.hasAttribute('theater')),
      fullscreen: Boolean(document.fullscreenElement) || Boolean(f && f.hasAttribute('fullscreen')),
      hasColumn: Boolean(document.querySelector('#secondary-inner, #secondary')),
    });
  }

  function mountPanel() {
    if (!panel) {
      panel = ns.createPanel({
        onClose: closePanel,
        onAsk: ask,
        onJump: jumpTo,
        onOpenSettings: () => chrome.runtime.sendMessage({ type: 'study:open-settings' }).catch(() => undefined),
      });
    }
    const mode = placement();
    const target =
      mode === 'column'
        ? document.querySelector('#secondary-inner') || document.querySelector('#secondary')
        : ns.getPlayer();
    if (target && panel.host.parentElement !== target) target.prepend(panel.host);
    panel.host.dataset.mode = mode;
    return panel;
  }

  // Pause and seek can fire back to back; only the newest refresh may render.
  let refreshSeq = 0;

  async function refresh() {
    if (!panel || !panel.isOpen()) return;
    const seq = ++refreshSeq;
    const cap = await ns.capture();
    if (seq !== refreshSeq || !panel) return;
    panel.render(cap);
    if (!cap.videoId) return;
    panel.renderTranscript({ status: 'loading' });
    /** @type {any} */
    let t;
    try {
      t = await ns.getTranscript(cap.videoId);
    } catch (err) {
      // Never leave the panel stuck on "Loading": any failure becomes the error note.
      console.warn('[study] transcript failed', err);
      t = { status: 'error' };
    }
    if (seq !== refreshSeq || !panel) return;
    if (t.status === 'ok') {
      panel.renderTranscript({ status: 'ok', label: t.label, window: ns.windowAround(t.lines, cap.time) });
    } else {
      panel.renderTranscript({ status: t.status === 'none' ? 'none' : 'error' });
    }
  }

  async function openPanel() {
    if (!isWatch()) return;
    const video = ns.getVideo();
    if (video && !video.paused) video.pause();
    const p = mountPanel();
    p.show();
    p.render({ ...ns.readMeta(), frame: undefined });
    p.focusInput();
    await refresh();
  }

  // One question at a time; asking again or closing the panel cancels the last one.
  /** @type {chrome.runtime.Port | null} */
  let askPort = null;

  function cancelAsk() {
    if (!askPort) return;
    const port = askPort;
    askPort = null;
    port.disconnect();
  }

  /** Jump links seek but keep the video paused; the user presses play. */
  /** @param {number} sec */
  function jumpTo(sec) {
    const video = ns.getVideo();
    if (!video || !Number.isFinite(sec) || sec < 0) return;
    video.currentTime = Number.isFinite(video.duration) ? Math.min(sec, video.duration) : sec;
  }

  const CAPTURE_NOTE = {
    quick: 'Quick question. Capturing the frame…',
    standard: 'Capturing the frame and transcript…',
    deep: 'Deep question. Capturing a sharper frame and the transcript…',
  };

  /** The moment as it is now, with the frame sized for the tier. */
  /** @param {number} frameEdge */
  async function gatherContext(frameEdge) {
    const meta = ns.readMeta();
    const shot = meta.isAd ? null : await ns.captureFrame(frameEdge);
    const frame = shot && 'dataUrl' in shot ? { mime: 'image/jpeg', imageB64: shot.dataUrl.slice(shot.dataUrl.indexOf(',') + 1) } : null;
    let transcript = null;
    if (meta.videoId) {
      try {
        const t = await ns.getTranscript(meta.videoId);
        if (t.status === 'ok') {
          const win = ns.windowAround(t.lines, meta.time);
          transcript = { label: t.label, lines: win.lines.map((/** @type {any} */ l) => ({ start: l.start, text: l.text })) };
        }
      } catch (err) {
        // Answer from the frame alone rather than fail the question.
        console.warn('[study] transcript for question failed', err);
      }
    }
    return { type: 'context', meta: { title: meta.title, chapter: meta.chapter, time: meta.time }, frame, transcript };
  }

  /** @param {{ question: string, forceDeep: boolean }} q */
  function ask({ question, forceDeep }) {
    if (!panel) return;
    cancelAsk();
    const p = panel;
    const video = ns.getVideo();
    if (video && !video.paused) video.pause();
    p.setBusy(question, 'Reading your question…');
    const port = chrome.runtime.connect({ name: 'study-ask' });
    askPort = port;
    const settle = () => {
      if (askPort === port) askPort = null;
      port.disconnect();
    };
    port.onMessage.addListener(async (/** @type {any} */ msg) => {
      if (askPort !== port || !msg) return;
      if (msg.type === 'need-context') {
        p.setProgress(CAPTURE_NOTE[/** @type {keyof typeof CAPTURE_NOTE} */ (msg.tier)] || CAPTURE_NOTE.standard);
        const ctx = await gatherContext(msg.frameEdge);
        if (askPort === port) port.postMessage(ctx);
      } else if (msg.type === 'progress') {
        p.setProgress(String(msg.note));
      } else if (msg.type === 'answer') {
        settle();
        p.showAnswer({ ...msg, question });
      } else if (msg.type === 'hint') {
        settle();
        p.showHint(String(msg.text));
      } else if (msg.type === 'error') {
        settle();
        p.showError(String(msg.message), { settings: msg.code === 'no-providers' });
      }
    });
    port.onDisconnect.addListener(() => {
      if (askPort !== port) return;
      askPort = null;
      p.showError("The extension didn't answer. Reload it at chrome://extensions, then try again.");
    });
    port.postMessage({ type: 'ask', question, forceDeep });
  }

  // Closing never resumes playback; the user presses play when ready.
  function closePanel() {
    cancelAsk();
    if (panel) {
      panel.ready();
      panel.hide();
    }
  }

  function togglePanel() {
    if (panel && panel.isOpen()) closePanel();
    else openPanel();
  }

  function onPausedOrSeeked() {
    const video = ns.getVideo();
    if (video && video.paused) refresh();
  }

  function attachVideo() {
    const video = ns.getVideo();
    if (video === attachedVideo) return;
    detachVideo();
    if (!video) return;
    video.addEventListener('pause', onPausedOrSeeked);
    video.addEventListener('seeked', onPausedOrSeeked);
    attachedVideo = video;
  }

  function detachVideo() {
    if (!attachedVideo) return;
    attachedVideo.removeEventListener('pause', onPausedOrSeeked);
    attachedVideo.removeEventListener('seeked', onPausedOrSeeked);
    attachedVideo = null;
  }

  function ensureButton() {
    if (document.getElementById(BUTTON_ID)) return;
    const bar = document.querySelector('#movie_player .ytp-right-controls');
    if (!bar) return;
    const b = document.createElement('button');
    b.id = BUTTON_ID;
    b.className = 'ytp-button';
    b.type = 'button';
    b.title = 'Study assistant (Alt+Q)';
    b.setAttribute('aria-label', 'Toggle study assistant');
    b.append(ns.bookIcon());
    Object.assign(b.style, { display: 'inline-flex', alignItems: 'center', justifyContent: 'center' });
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      togglePanel();
    });
    bar.prepend(b);
  }

  function onLayoutChange() {
    if (panel && panel.isOpen()) mountPanel();
  }

  function observeLayout() {
    const f = flexy();
    if (!f || layoutObserver) return;
    layoutObserver = new MutationObserver(onLayoutChange);
    layoutObserver.observe(f, { attributes: true, attributeFilter: ['theater', 'fullscreen'] });
  }

  function onNavigate() {
    if (!isWatch()) {
      closePanel();
      return;
    }
    ensureButton();
    attachVideo();
    observeLayout();
    if (panel && panel.isOpen()) {
      mountPanel();
      refresh();
    }
  }

  ns.enable = function () {
    if (enabled) return;
    enabled = true;
    ns.setCaptureEnabled(true);
    document.addEventListener('yt-navigate-finish', onNavigate);
    document.addEventListener('fullscreenchange', onLayoutChange);
    onNavigate();
  };

  ns.disable = function () {
    if (!enabled) return;
    enabled = false;
    cancelAsk();
    ns.setCaptureEnabled(false);
    document.removeEventListener('yt-navigate-finish', onNavigate);
    document.removeEventListener('fullscreenchange', onLayoutChange);
    if (layoutObserver) layoutObserver.disconnect();
    layoutObserver = null;
    detachVideo();
    if (panel) panel.destroy();
    panel = null;
    document.getElementById(BUTTON_ID)?.remove();
  };

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type === 'study:off') ns.disable();
    else if (msg?.type === 'study:toggle-panel' && enabled) togglePanel();
  });

  ns.enable();
})(globalThis);
