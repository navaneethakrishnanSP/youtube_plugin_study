// Stage 1 against the local watch-page copy: deterministic, no ads, no bot checks.
import { test, expect, toggleStudy, badgeText, waitForPlayableVideo } from './fixtures.js';

const A = 'https://www.youtube.com/watch?v=fixtureA';
const B_PATH = '/watch?v=fixtureB';
const LATENCY_SAMPLES = 15;

const videoState = (page) =>
  page.evaluate(() => {
    const v = document.querySelector('#movie_player video');
    return { paused: v.paused, t: v.currentTime };
  });

async function openStudyTab(context, serviceWorker) {
  const page = await context.newPage();
  await page.goto(A);
  await waitForPlayableVideo(page);
  const { tabId } = await toggleStudy(serviceWorker, A);
  return { page, tabId };
}

test('per-tab switch: badge, button, second tab unaffected, off removes everything', async ({ context, fakeYouTube, serviceWorker }) => {
  const page = await context.newPage();
  await page.goto(A);
  await waitForPlayableVideo(page);
  await expect(page.locator('#yt-study-toggle-btn')).toHaveCount(0);

  const { on, tabId } = await toggleStudy(serviceWorker, A);
  expect(on).toBe(true);
  expect(await badgeText(serviceWorker, tabId)).toBe('ON');
  const btn = page.locator('#yt-study-toggle-btn');
  await expect(btn).toBeVisible();
  await expect(btn).toHaveAttribute('aria-label', 'Toggle study assistant');
  await expect(btn).toHaveAttribute('title', 'Study assistant (Alt+Q)');
  await expect(btn.locator('svg')).toHaveCount(1);

  const other = await context.newPage();
  await other.goto('https://www.youtube.com/watch?v=fixtureB&other=1');
  await waitForPlayableVideo(other);
  await expect(other.locator('#yt-study-toggle-btn')).toHaveCount(0);
  const otherId = await serviceWorker.evaluate(async () => (await chrome.tabs.query({ url: '*://www.youtube.com/*other=1*' }))[0].id);
  expect(await badgeText(serviceWorker, otherId)).toBe('');
  expect(await badgeText(serviceWorker, tabId)).toBe('ON');

  await page.locator('#yt-study-toggle-btn').click();
  await expect(page.locator('#yt-study-panel-host')).toBeVisible();
  const off = await serviceWorker.evaluate(async (id) => globalThis.__study.toggleTab(id, (await chrome.tabs.get(id)).url), tabId);
  expect(off).toBe(false);
  await expect(page.locator('#yt-study-toggle-btn')).toHaveCount(0);
  await expect(page.locator('#yt-study-panel-host')).toHaveCount(0);
  expect(await badgeText(serviceWorker, tabId)).toBe('');
});

test('switching on replaces leftovers from an older build (old button and panel)', async ({ context, fakeYouTube, serviceWorker }) => {
  const page = await context.newPage();
  await page.goto(A);
  await waitForPlayableVideo(page);
  // What a tab looks like after the extension is reloaded: old DOM still present.
  await page.evaluate(() => {
    const old = document.createElement('button');
    old.id = 'yt-study-toggle-btn';
    old.textContent = '?';
    document.querySelector('.ytp-right-controls').prepend(old);
    const oldPanel = document.createElement('div');
    oldPanel.id = 'yt-study-panel-host';
    document.querySelector('#secondary-inner').prepend(oldPanel);
  });
  await toggleStudy(serviceWorker, A);
  const btn = page.locator('#yt-study-toggle-btn');
  await expect(btn).toHaveCount(1);
  await expect(btn.locator('svg')).toHaveCount(1);
  await expect(page.locator('#yt-study-panel-host')).toHaveCount(0);
  await btn.click();
  await expect(page.locator('#yt-study-panel-host img')).toHaveAttribute('data-brightness', /\d+/);
});

test('panel: pauses video, shows frame/title/time/chapter, isolates keys and clicks, close stays paused', async ({ context, fakeYouTube, serviceWorker }) => {
  const { page } = await openStudyTab(context, serviceWorker);
  await page.waitForTimeout(13_000); // into the "Learning rate" chapter
  expect((await videoState(page)).paused).toBe(false);

  await page.locator('#yt-study-toggle-btn').click();
  const host = page.locator('#yt-study-panel-host');
  const img = host.locator('img');
  await expect(img).toHaveAttribute('data-brightness', /\d+/);
  expect((await videoState(page)).paused).toBe(true);
  await expect(host.locator('.vtitle')).toHaveText('Fixture Lecture A: Optimisation Basics');
  await expect(host.locator('.where')).toHaveText(/^Paused at 0:1\d · Learning rate$/);
  expect(Number(await img.getAttribute('data-brightness'))).toBeGreaterThan(100);
  expect(await page.evaluate(() => document.getElementById('yt-study-panel-host').parentElement.id)).toBe('secondary-inner');

  // One key at a time: in a combined sequence k/space and j/l cancel each other out.
  const textarea = host.locator('textarea');
  for (const key of ['k', ' ', 'j', 'l', 'f']) {
    const before = await videoState(page);
    await textarea.press(key === ' ' ? 'Space' : key);
    await page.waitForTimeout(150);
    const after = await videoState(page);
    expect(after.paused, `"${key}" must not resume playback`).toBe(true);
    expect(Math.abs(after.t - before.t), `"${key}" must not seek`).toBeLessThan(0.2);
    expect(await page.evaluate(() => Boolean(document.fullscreenElement)), `"${key}" must not go fullscreen`).toBe(false);
  }
  await expect(textarea).toHaveValue('k jlf');

  // Ask is disabled (not hidden) until answering exists, with a note saying why.
  await expect(host.locator('button.ask')).toBeVisible();
  await expect(host.locator('button.ask')).toBeDisabled();
  await expect(host.locator('.status')).toHaveText(/Answers arrive in the next update/);
  // Enter never inserts a newline; Shift+Enter does.
  await textarea.press('Enter');
  await expect(textarea).toHaveValue('k jlf');
  await textarea.press('Shift+Enter');
  await expect(textarea).toHaveValue('k jlf\n');
  const beforeClick = await videoState(page);
  await host.locator('.panel').click();
  expect((await videoState(page)).paused).toBe(beforeClick.paused);

  await host.locator('.close').click();
  await expect(host).toBeHidden();
  expect((await videoState(page)).paused).toBe(true);
});

test('theatre mode moves the panel over the player', async ({ context, fakeYouTube, serviceWorker }) => {
  const { page } = await openStudyTab(context, serviceWorker);
  await page.locator('#yt-study-toggle-btn').click();
  await expect(page.locator('#yt-study-panel-host')).toBeVisible();
  await page.evaluate(() => document.querySelector('ytd-watch-flexy').setAttribute('theater', ''));
  await expect.poll(() => page.evaluate(() => document.getElementById('yt-study-panel-host').parentElement.id)).toBe('movie_player');
  expect(await page.evaluate(() => document.getElementById('yt-study-panel-host').dataset.mode)).toBe('overlay');
  // The thumbnail is hidden while floating (the paused video is right behind the panel).
  await expect(page.locator('#yt-study-panel-host img')).toBeHidden();
  // A click inside the overlay must not toggle playback underneath.
  const before = await videoState(page);
  await page.locator('#yt-study-panel-host .panel').click();
  expect((await videoState(page)).paused).toBe(before.paused);
});

test('SPA navigation to the next video: panel follows', async ({ context, fakeYouTube, serviceWorker }) => {
  const { page } = await openStudyTab(context, serviceWorker);
  await page.evaluate(() => { window.__spaMarker = true; });
  await page.locator('.ytp-next-button').click();
  await expect(page).toHaveURL(new RegExp(`${B_PATH.replace('?', '\\?')}$`));
  expect(await page.evaluate(() => window.__spaMarker)).toBe(true);
  await waitForPlayableVideo(page);
  await page.waitForTimeout(1500);
  await page.locator('#yt-study-toggle-btn').click();
  const host = page.locator('#yt-study-panel-host');
  await expect(host.locator('img')).toHaveAttribute('data-brightness', /\d+/);
  await expect(host.locator('.vtitle')).toHaveText('Fixture Lecture B: Training Dynamics');
});

test(`latency: panel open -> frame rendered, ${LATENCY_SAMPLES} samples, max < 1000 ms`, async ({ context, fakeYouTube, serviceWorker }) => {
  test.setTimeout(240_000);
  const { page } = await openStudyTab(context, serviceWorker);
  const host = page.locator('#yt-study-panel-host');
  const button = page.locator('#yt-study-toggle-btn');
  const samples = [];
  for (let i = 0; i < LATENCY_SAMPLES; i += 1) {
    await page.evaluate(() => {
      const v = document.querySelector('#movie_player video');
      if (v.ended) v.currentTime = 0;
      v.play().catch(() => undefined);
    });
    await page.waitForTimeout(1500);
    const t0 = Date.now();
    await button.click();
    await page.waitForFunction(() => {
      const img = document.getElementById('yt-study-panel-host')?.shadowRoot?.querySelector('img');
      return img && img.dataset.brightness && img.dataset.sample !== 'seen';
    });
    samples.push(Date.now() - t0);
    await page.evaluate(() => { document.getElementById('yt-study-panel-host').shadowRoot.querySelector('img').dataset.sample = 'seen'; });
    await host.locator('.close').click();
    await page.evaluate(() => { delete document.getElementById('yt-study-panel-host').shadowRoot.querySelector('img').dataset.sample; });
    await page.evaluate(() => { delete document.getElementById('yt-study-panel-host').shadowRoot.querySelector('img').dataset.brightness; });
  }
  const s = [...samples].sort((a, b) => a - b);
  const median = s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
  console.info(`latency n=${s.length} median=${median}ms min=${s[0]}ms max=${s[s.length - 1]}ms samples=${samples.join(',')}`);
  expect(s[s.length - 1]).toBeLessThan(1000);
});
