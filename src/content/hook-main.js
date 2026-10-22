// @ts-check
// Runs in the PAGE world (YouTube's own JS context). Two jobs:
// 1. Capture caption responses the player downloads (/api/timedtext). Direct
//    fetches of caption URLs return empty without the player's token, so the
//    player's own request is the only reliable source.
// 2. Use the player API (only reachable from this world) to list tracks and
//    switch captions on briefly when nothing has been captured, then restore
//    the user's caption setting.
// Talks to the isolated content script only through JSON strings on DOM events.
(function () {
  const w = /** @type {any} */ (window);
  if (w.__ytStudyHook) {
    w.__ytStudyHook.enabled = true;
    return;
  }
  const TO_PAGE = 'ytstudy:to-page';
  const FROM_PAGE = 'ytstudy:from-page';
  const LOAD_TIMEOUT_MS = 4000;
  const hook = (w.__ytStudyHook = { enabled: true, lastCaptureAt: 0 });

  /** @param {string} type @param {Record<string, any>} payload */
  function send(type, payload) {
    document.dispatchEvent(new CustomEvent(FROM_PAGE, { detail: JSON.stringify({ type, ...payload }) }));
  }

  /** @param {unknown} url */
  const isTimedtext = (url) => typeof url === 'string' && url.includes('/api/timedtext');

  /** @param {string} url @param {string} body */
  function report(url, body) {
    if (!hook.enabled || !body) return;
    let videoId = null;
    let lang = null;
    try {
      const q = new URL(url, location.href).searchParams;
      videoId = q.get('v');
      lang = q.get('lang') || q.get('tlang');
    } catch {
      return;
    }
    hook.lastCaptureAt = Date.now();
    send('captions', { videoId, lang, body });
  }

  /** @param {XMLHttpRequest} xhr */
  function xhrBody(xhr) {
    if (xhr.responseType === '' || xhr.responseType === 'text') return xhr.responseText;
    if (xhr.responseType === 'json') return JSON.stringify(xhr.response);
    if (xhr.responseType === 'arraybuffer' && xhr.response) return new TextDecoder().decode(xhr.response);
    return '';
  }

  const XP = XMLHttpRequest.prototype;
  const origOpen = XP.open;
  const origSend = XP.send;
  XP.open = /** @type {any} */ (
    function (/** @type {string} */ method, /** @type {string | URL} */ url) {
      /** @type {any} */ (this).__ytStudyUrl = String(url);
      return origOpen.apply(this, /** @type {any} */ (arguments));
    }
  );
  XP.send = function () {
    const url = /** @type {any} */ (this).__ytStudyUrl;
    if (isTimedtext(url)) {
      this.addEventListener('load', () => {
        try {
          report(url, xhrBody(this));
        } catch {
          // A body we can't read is the same as no capture; the caller times out.
        }
      });
    }
    return origSend.apply(this, /** @type {any} */ (arguments));
  };

  const origFetch = window.fetch;
  window.fetch = async function (input, init) {
    const res = await origFetch.call(this, input, init);
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (isTimedtext(url)) {
      res
        .clone()
        .text()
        .then((body) => report(url, body))
        .catch(() => undefined);
    }
    return res;
  };

  const player = () => /** @type {any} */ (document.getElementById('movie_player'));

  function trackList() {
    const p = player();
    const pr = p && typeof p.getPlayerResponse === 'function' ? p.getPlayerResponse() : null;
    const raw = pr?.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
    return {
      videoId: pr?.videoDetails?.videoId || null,
      tracks: raw.map((/** @type {any} */ t) => ({
        languageCode: String(t.languageCode || ''),
        kind: t.kind === 'asr' ? 'asr' : '',
        name: t.name?.simpleText || (t.name?.runs || []).map((/** @type {any} */ r) => r.text).join('') || '',
      })),
    };
  }

  function currentLang() {
    try {
      const t = player()?.getOption?.('captions', 'track');
      return t && t.languageCode ? String(t.languageCode) : null;
    } catch {
      return null;
    }
  }

  /** @param {string} languageCode */
  async function loadCaptions(languageCode) {
    const p = player();
    if (!p || typeof p.setOption !== 'function') {
      send('load-failed', { reason: 'no-player-api' });
      return;
    }
    const before = currentLang();
    const startedAt = Date.now();
    try {
      p.loadModule?.('captions');
    } catch {
      // Older players load the module on demand; setOption below still works.
    }
    // Same track already on (loaded before this hook existed): bounce it so the player re-requests.
    if (before === languageCode) p.setOption('captions', 'track', {});
    p.setOption('captions', 'track', { languageCode });
    while (hook.lastCaptureAt < startedAt && Date.now() - startedAt < LOAD_TIMEOUT_MS) {
      await new Promise((r) => setTimeout(r, 100));
    }
    // Put the user's caption setting back exactly as it was.
    try {
      if (!before) {
        p.setOption('captions', 'track', {});
        p.unloadModule?.('captions');
      } else if (before !== languageCode) {
        p.setOption('captions', 'track', { languageCode: before });
      }
    } catch {
      // Restoring is best effort; the user can still toggle CC themselves.
    }
    send('load-done', { captured: hook.lastCaptureAt >= startedAt, ccOnAfter: Boolean(currentLang()) });
  }

  document.addEventListener(TO_PAGE, (e) => {
    let msg;
    try {
      msg = JSON.parse(/** @type {CustomEvent} */ (e).detail);
    } catch {
      return;
    }
    if (msg?.type === 'disable') hook.enabled = false;
    else if (msg?.type === 'enable') hook.enabled = true;
    else if (msg?.type === 'tracks') send('tracks', { ...trackList(), currentLang: currentLang() });
    else if (msg?.type === 'load' && typeof msg.languageCode === 'string') loadCaptions(msg.languageCode);
  });
})();
