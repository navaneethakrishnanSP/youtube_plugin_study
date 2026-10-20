// Live test against real YouTube. Checks the Stage 1 "done" criterion.
import { test, expect, toggleStudy, badgeText, waitForPlayableVideo } from './fixtures.js';

const LECTURE = 'https://www.youtube.com/watch?v=Ub3GoFaUcds';
const START = `${LECTURE}&t=2700s`;
const MUSIC = 'https://www.youtube.com/watch?v=jNQXAC9IVRw';

test('stage 1: per-tab toggle, panel with frame/title/time, shortcuts isolated, SPA nav', async ({ context, serviceWorker }) => {
  const page = await context.newPage();
  await page.goto(START);
  await page.evaluate(() => { document.querySelector('#movie_player video').muted = true; });
  await waitForPlayableVideo(page);

  // Off by default: no player button, no badge.
  await expect(page.locator('#yt-study-toggle-btn')).toHaveCount(0);

  const { on, tabId } = await toggleStudy(serviceWorker, LECTURE);
  expect(on).toBe(true);
  expect(await badgeText(serviceWorker, tabId)).toBe('ON');
  const button = page.locator('#yt-study-toggle-btn');
  await expect(button).toBeVisible();

  // Make sure it is playing, then open the panel and time it.
  await page.evaluate(() => document.querySelector('#movie_player video').play());
  await page.waitForFunction(() => !document.querySelector('#movie_player video').paused);
  const t0 = Date.now();
  await button.click();
  const img = page.locator('#yt-study-panel-host img');
  await expect(img).toHaveAttribute('data-brightness', /\d+/, { timeout: 3000 });
  const openMs = Date.now() - t0;
  console.info(`panel open -> frame rendered: ${openMs} ms`);
  expect(openMs).toBeLessThan(1000);

  const video = () => page.evaluate(() => {
    const v = document.querySelector('#movie_player video');
    return { paused: v.paused, t: v.currentTime };
  });
  expect((await video()).paused).toBe(true);

  const host = page.locator('#yt-study-panel-host');
  await expect(host.locator('.vtitle')).toContainText('Lecture 1');
  await expect(host.locator('.where')).toHaveText(/^Paused at \d+:\d\d/);
  expect(Number(await img.getAttribute('data-brightness'))).toBeGreaterThan(8);

  // YouTube shortcuts must not fire while typing in the panel.
  const before = await video();
  await host.locator('textarea').fill('');
  await host.locator('textarea').pressSequentially('k j l f what is a token');
  await page.waitForTimeout(500);
  const after = await video();
  expect(after.paused).toBe(true);
  expect(Math.abs(after.t - before.t)).toBeLessThan(0.5);
  expect(await page.evaluate(() => Boolean(document.fullscreenElement))).toBe(false);
  await expect(host.locator('textarea')).toHaveValue('k j l f what is a token');

  // Close leaves the video paused.
  await host.locator('.close').click();
  await expect(host).toBeHidden();
  expect((await video()).paused).toBe(true);

  // SPA navigation to another video in the same tab: still on, panel shows the new video.
  const firstTitle = await page.title();
  await page.evaluate(() => { document.querySelector('#movie_player video').play(); });
  // The next button is often not "visible" to Playwright, so click it from script.
  // The marker survives only an in-page (SPA) navigation, not a full reload.
  await page.evaluate(() => { window.__spaMarker = true; document.querySelector('.ytp-next-button').click(); });
  await page.waitForFunction((t) => document.title !== t && location.pathname === '/watch', firstTitle, { timeout: 30_000 });
  console.info(`navigation kind: ${(await page.evaluate(() => window.__spaMarker === true)) ? 'SPA' : 'full reload'}`);
  await waitForPlayableVideo(page);
  await expect(button).toBeVisible();
  await button.click();
  await expect(img).toHaveAttribute('data-brightness', /\d+/, { timeout: 5000 });
  const newTitle = (await host.locator('.vtitle').textContent()).trim();
  expect(newTitle.length).toBeGreaterThan(0);
  expect(firstTitle).not.toContain(newTitle);
  console.info(`after SPA nav, panel shows: "${newTitle}"`);

  // A second YouTube tab starts off and is unaffected.
  const music = await context.newPage();
  await music.goto(MUSIC);
  await music.waitForSelector('#movie_player video');
  await music.waitForTimeout(2000);
  await expect(music.locator('#yt-study-toggle-btn')).toHaveCount(0);
  const musicTabId = await serviceWorker.evaluate(async (u) => (await chrome.tabs.query({ url: `${u}*` }))[0].id, MUSIC);
  expect(await badgeText(serviceWorker, musicTabId)).toBe('');
  expect(await badgeText(serviceWorker, tabId)).toBe('ON');

  // Turning the study tab off removes everything from it.
  const offResult = await serviceWorker.evaluate(async (id) => {
    const tab = await chrome.tabs.get(id);
    return globalThis.__study.toggleTab(id, tab.url);
  }, tabId);
  expect(offResult).toBe(false);
  await expect(page.locator('#yt-study-toggle-btn')).toHaveCount(0);
  await expect(page.locator('#yt-study-panel-host')).toHaveCount(0);
  expect(await badgeText(serviceWorker, tabId)).toBe('');
});
