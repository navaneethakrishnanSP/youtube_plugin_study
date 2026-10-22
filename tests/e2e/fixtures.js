import { test as base, chromium } from '@playwright/test';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const EXTENSION_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CAPTIONS = JSON.parse(readFileSync(path.join(EXTENSION_DIR, 'tests', 'e2e', 'fixtures', 'captions.json'), 'utf8'));

// Extensions need a persistent context and the bundled Chromium (branded Chrome
// removed the side-load flags).
export const test = base.extend({
  context: async ({}, use) => {
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      headless: process.env.HEADED ? false : true,
      // SLOWMO=600 slows every action so a person can follow along.
      slowMo: Number(process.env.SLOWMO || 0),
      viewport: { width: 1400, height: 900 },
      args: [`--disable-extensions-except=${EXTENSION_DIR}`, `--load-extension=${EXTENSION_DIR}`, '--autoplay-policy=no-user-gesture-required'],
    });
    await use(context);
    await context.close();
  },
  // Serves the local copy of the watch page at the real YouTube URL, so the
  // extension's host permission and URL checks behave as on YouTube.
  fakeYouTube: async ({ context }, use) => {
    const fixtures = path.join(EXTENSION_DIR, 'tests', 'e2e', 'fixtures');
    await context.route('https://www.youtube.com/**', (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === '/watch') return route.fulfill({ path: path.join(fixtures, 'watch.html'), contentType: 'text/html' });
      if (url.pathname === '/__fixture/slides.webm') return route.fulfill({ path: path.join(fixtures, 'slides.webm'), contentType: 'video/webm' });
      if (url.pathname === '/api/timedtext') {
        const v = url.searchParams.get('v');
        // fixtureD: a dense 1 s-per-line transcript, long enough that the list must scroll.
        const lines = v === 'fixtureD' ? Array.from({ length: 120 }, (_, i) => `dense line ${i}`) : CAPTIONS[v] || [];
        const stepMs = v === 'fixtureD' ? 1000 : 3000;
        const events = lines.map((text, i) => ({ tStartMs: i * stepMs, dDurationMs: stepMs - 100, segs: [{ utf8: text }] }));
        return route.fulfill({ body: JSON.stringify({ events }), contentType: 'application/json' });
      }
      return route.abort();
    });
    await use(true);
  },
  serviceWorker: async ({ context }, use) => {
    const sw = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker'));
    await use(sw);
  },
});

export const expect = test.expect;

/** Toggle study mode for the tab showing `url`, the way a toolbar click would. */
export async function toggleStudy(serviceWorker, urlPrefix) {
  return serviceWorker.evaluate(async (prefix) => {
    const [tab] = await chrome.tabs.query({ url: `${prefix}*` });
    return { on: await globalThis.__study.toggleTab(tab.id, tab.url), tabId: tab.id };
  }, urlPrefix);
}

export async function badgeText(serviceWorker, tabId) {
  return serviceWorker.evaluate((id) => chrome.action.getBadgeText({ tabId: id }), tabId);
}

/** Wait out pre-roll ads and until the video has decoded a frame. */
export async function waitForPlayableVideo(page, timeoutMs = 90_000) {
  const state = () =>
    page.evaluate(() => {
      const v = document.querySelector('#movie_player video');
      return {
        hasVideo: Boolean(v),
        ad: Boolean(document.querySelector('#movie_player.ad-showing')),
        w: v ? v.videoWidth : 0,
        readyState: v ? v.readyState : -1,
        paused: v ? v.paused : null,
        t: v ? Math.round(v.currentTime) : null,
        playerClass: (document.querySelector('#movie_player')?.className || '').split(' ').filter((c) => /mode|ad-|unstarted|ended|error/.test(c)),
        errorText: document.querySelector('.ytp-error-content-wrap-reason')?.textContent?.trim() || null,
      };
    });
  const deadline = Date.now() + timeoutMs;
  let s = await state();
  let lastNudge = 0;
  while (Date.now() < deadline) {
    if (s.hasVideo && !s.ad && s.w > 0 && s.readyState >= 2) return s;
    // play() can stay pending while buffering, so fire it without awaiting; retry every 5 s.
    if (s.hasVideo && s.paused && !s.ad && Date.now() - lastNudge > 5000) {
      await page.evaluate(() => { document.querySelector('#movie_player video').play().catch(() => undefined); });
      lastNudge = Date.now();
    }
    await page.waitForTimeout(1000);
    s = await state();
  }
  throw new Error(`video never became playable: ${JSON.stringify(s)}`);
}
