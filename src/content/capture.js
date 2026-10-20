// @ts-check
// Reads what is on screen: paused frame, title, chapter, time.
// Runs in the isolated world, so only DOM and native element properties are used.
(function (root) {
  const ns = root.__ytStudy;
  const FRAME_WAIT_MS = 2000;

  ns.getPlayer = () => document.querySelector('#movie_player');
  ns.getVideo = () =>
    /** @type {HTMLVideoElement | null} */ (document.querySelector('#movie_player video'));

  ns.readMeta = function () {
    const video = ns.getVideo();
    const titleEl = document.querySelector('ytd-watch-metadata h1, #title h1');
    return {
      videoId: ns.videoIdFromUrl(location.href),
      title: (titleEl?.textContent || document.title.replace(/ - YouTube$/, '')).trim(),
      chapter: document.querySelector('.ytp-chapter-title-content')?.textContent?.trim() || null,
      time: video ? video.currentTime : 0,
      isAd: Boolean(document.querySelector('#movie_player.ad-showing')),
    };
  };

  /** Right after a seek or load the element has no decoded frame yet (videoWidth 0). */
  /** @param {HTMLVideoElement} video */
  async function waitForFrame(video) {
    const start = performance.now();
    while (performance.now() - start < FRAME_WAIT_MS) {
      if (video.videoWidth > 0 && video.readyState >= 2) return true;
      await new Promise((r) => setTimeout(r, 50));
    }
    return false;
  }

  /** @param {CanvasRenderingContext2D} ctx @param {number} w @param {number} h */
  function sampleBrightness(ctx, w, h) {
    const px = ctx.getImageData(0, 0, w, h).data;
    let sum = 0;
    let n = 0;
    for (let i = 0; i < px.length; i += 400) {
      sum += px[i] + px[i + 1] + px[i + 2];
      n += 1;
    }
    return n ? Math.round(sum / n / 3) : 0;
  }

  /**
   * @param {number} maxEdge
   * @param {number} quality
   * @returns {Promise<{ dataUrl: string, width: number, height: number, brightness: number } | { error: string }>}
   */
  ns.captureFrame = async function (maxEdge = 768, quality = 0.7) {
    const video = ns.getVideo();
    if (!video) return { error: 'no-video' };
    if (!(await waitForFrame(video))) return { error: 'no-frame-yet' };
    const scale = Math.min(1, maxEdge / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return { error: 'no-canvas' };
    try {
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      return {
        dataUrl: canvas.toDataURL('image/jpeg', quality),
        width: canvas.width,
        height: canvas.height,
        brightness: sampleBrightness(ctx, canvas.width, canvas.height),
      };
    } catch (err) {
      return { error: err instanceof Error ? err.name : 'capture-failed' };
    }
  };

  ns.capture = async function () {
    const meta = ns.readMeta();
    const frame = meta.isAd ? { error: 'ad' } : await ns.captureFrame();
    return { ...meta, frame, capturedAt: Date.now() };
  };
})(globalThis);
