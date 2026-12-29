// An unpacked extension's service worker is read once at load, but content-script
// files are read from disk on every injection. A worker from an older build can
// therefore inject new files with an old file list (Stage 1's list had no
// captions.js). main.js must not half-start in that state.
import { test, expect, waitForPlayableVideo } from './fixtures.js';

const URL = 'https://www.youtube.com/watch?v=fixtureA';
const STAGE1_FILES = ['src/content/util.js', 'src/content/capture.js', 'src/content/panel.js', 'src/content/main.js'];

test('new content files injected with an old file list fail safe, then a correct injection works', async ({ context, fakeYouTube, serviceWorker }) => {
  const logs = [];
  const page = await context.newPage();
  page.on('console', (m) => logs.push(`${m.type()}: ${m.text()}`));
  page.on('pageerror', (e) => logs.push(`pageerror: ${e.message}`));
  await page.goto(URL);
  await waitForPlayableVideo(page);
  const inject = (files) =>
    serviceWorker.evaluate(async ({ prefix, files }) => {
      const [tab] = await chrome.tabs.query({ url: `${prefix}*` });
      const results = await chrome.scripting.executeScript({ target: { tabId: tab.id }, files });
      const [shape] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => ({ started: Boolean(globalThis.__ytStudy?.started) }),
      });
      return { injected: results.length, ...shape.result };
    }, { prefix: URL, files });

  const stale = await inject(STAGE1_FILES);
  // Old list: main.js must refuse to start, not register half its listeners.
  expect(stale.started).toBe(false);
  await page.waitForTimeout(300);
  expect(logs.filter((l) => /is not a function/.test(l))).toEqual([]);
  expect(logs.some((l) => /reload the extension/i.test(l))).toBe(true);
  await expect(page.locator('#yt-study-toggle-btn')).toHaveCount(0);

  // The current worker's full injection then starts cleanly.
  await serviceWorker.evaluate((p) => chrome.tabs.query({ url: `${p}*` }).then(([t]) => globalThis.__study.toggleTab(t.id, t.url)), URL);
  await expect(page.locator('#yt-study-toggle-btn')).toHaveCount(1);
  await page.locator('#yt-study-toggle-btn').click();
  await expect(page.locator('#yt-study-panel-host')).toHaveAttribute('data-transcript', 'ok', { timeout: 8000 });
});
