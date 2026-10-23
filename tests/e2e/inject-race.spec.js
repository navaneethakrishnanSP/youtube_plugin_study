// The study namespace must always be complete: overlapping injections (toolbar
// toggle plus page-load restore) must not leave main.js running against a
// namespace missing caption functions. An extension reload can't be tested here:
// Chrome drops --load-extension extensions on chrome.runtime.reload().
import { test, expect, waitForPlayableVideo } from './fixtures.js';

const URL = 'https://www.youtube.com/watch?v=fixtureA';

/** Reads the isolated-world namespace from inside that world. */
function nsShape(serviceWorker) {
  return serviceWorker.evaluate(async (prefix) => {
    const [tab] = await chrome.tabs.query({ url: `${prefix}*` });
    const [r] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        const ns = /** @type {any} */ (globalThis).__ytStudy;
        return ns ? ['getTranscript', 'setCaptureEnabled', 'createPanel', 'enable', 'capture'].map((k) => `${k}:${typeof ns[k]}`) : null;
      },
    });
    return r.result;
  }, URL);
}

const COMPLETE = ['getTranscript:function', 'setCaptureEnabled:function', 'createPanel:function', 'enable:function', 'capture:function'];

async function openAndCheck(page) {
  await expect(page.locator('#yt-study-toggle-btn')).toHaveCount(1);
  await page.locator('#yt-study-toggle-btn').click();
  const host = page.locator('#yt-study-panel-host');
  await expect(host).toHaveAttribute('data-transcript', 'ok', { timeout: 8000 });
  await expect(host).toHaveCount(1);
}

test('overlapping injections leave one complete, working instance', async ({ context, fakeYouTube, serviceWorker }) => {
  const page = await context.newPage();
  await page.goto(URL);
  await waitForPlayableVideo(page);
  await serviceWorker.evaluate(async (prefix) => {
    const [tab] = await chrome.tabs.query({ url: `${prefix}*` });
    const s = globalThis.__study;
    for (let i = 0; i < 5; i++) {
      await Promise.all([s.injectFresh(tab.id), s.inject(tab.id), s.injectFresh(tab.id), s.inject(tab.id)]);
    }
  }, URL);
  expect(await nsShape(serviceWorker)).toEqual(COMPLETE);
  await openAndCheck(page);
});

