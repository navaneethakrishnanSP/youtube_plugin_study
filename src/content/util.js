// @ts-check
// Pure helpers shared by the content scripts. Injected as a classic script,
// so everything hangs off one namespace object.
(function (root) {
  const ns = (root.__ytStudy = root.__ytStudy || {});

  /** @param {number} sec */
  ns.formatTime = function (sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    const pad = (/** @type {number} */ n) => String(n).padStart(2, '0');
    return h ? `${h}:${pad(m)}:${pad(r)}` : `${m}:${pad(r)}`;
  };

  /**
   * Where the panel goes. The right column is hidden in theatre and fullscreen,
   * so the panel floats over the player there.
   * @param {{ theater: boolean, fullscreen: boolean, hasColumn: boolean }} s
   * @returns {'column' | 'overlay'}
   */
  ns.choosePlacement = function (s) {
    return s.fullscreen || s.theater || !s.hasColumn ? 'overlay' : 'column';
  };

  /** @param {string} url */
  ns.videoIdFromUrl = function (url) {
    try {
      const u = new URL(url);
      return u.pathname === '/watch' ? u.searchParams.get('v') : null;
    } catch {
      return null;
    }
  };

  /** Open-book icon for the player button, built with DOM calls (no markup strings). */
  ns.bookIcon = function () {
    const SVG = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '24');
    svg.setAttribute('height', '24');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('fill', '#fff');
    path.setAttribute(
      'd',
      'M12 6.5C10.3 5.2 7.9 4.5 5 4.5H3v13h2c2.6 0 4.8.6 6.5 1.8l.5.4.5-.4c1.7-1.2 3.9-1.8 6.5-1.8h2v-13h-2c-2.9 0-5.3.7-7 2zM11 17.2c-1.6-.8-3.5-1.2-5.5-1.2H5V6.5c2.4.1 4.4.7 6 1.8v8.9zm8-1.2h-.5c-2 0-3.9.4-5.5 1.2V8.3c1.6-1.1 3.6-1.7 6-1.8V16z',
    );
    svg.append(path);
    return svg;
  };

  // Events that must not reach YouTube while the panel has focus
  // (k/j/l/f/space/arrows would control the player, a click on the overlay would toggle play).
  ns.ISOLATED_EVENTS = ['keydown', 'keypress', 'keyup', 'click', 'dblclick', 'mousedown', 'mouseup'];
})(globalThis);
