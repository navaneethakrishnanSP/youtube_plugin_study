// Visible walkthrough of the extension on a real lecture, with a screenshot per step.
// Run: node tests/e2e/demo.js [videoUrl]   Screenshots: test-results/demo/
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'test-results', 'demo');
const URL_ = process.argv[2] || 'https://www.youtube.com/watch?v=Ub3GoFaUcds&t=2640s';
mkdirSync(OUT, { recursive: true });

const context = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  headless: false,
  slowMo: 250,
  viewport: { width: 1400, height: 820 },
  args: [`--disable-extensions-except=${ROOT}`, `--load-extension=${ROOT}`, '--autoplay-policy=no-user-gesture-required'],
});
const sw = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker'));
const page = context.pages()[0] || (await context.newPage());
const shot = async (name) => {
  await page.screenshot({ path: path.join(OUT, `${name}.png`) });
  console.info(`step: ${name}`);
  await page.waitForTimeout(2500); // time for a person watching to see each step
};
const videoState = () =>
  page.evaluate(() => {
    const v = document.querySelector('#movie_player video');
    return { paused: v.paused, t: Math.round(v.currentTime) };
  });

try {
  await page.goto(URL_);
  await page.waitForFunction(
    () => {
      const v = document.querySelector('#movie_player video');
      return v && !document.querySelector('#movie_player.ad-showing') && v.videoWidth > 0 && v.readyState >= 2;
    },
    null,
    { timeout: 90_000 },
  );
  await page.evaluate(() => { document.querySelector('#movie_player video').muted = true; });
  await shot('1-before-switch-on');

  await sw.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: '*://www.youtube.com/watch*' });
    await globalThis.__study.toggleTab(tab.id, tab.url);
  });
  await page.locator('#yt-study-toggle-btn').waitFor();
  await page.locator('#movie_player').hover();
  await page.locator('#yt-study-toggle-btn').hover();
  await page.waitForTimeout(800);
  await shot('2-switched-on-button-tooltip');

  await page.evaluate(() => { document.querySelector('#movie_player video').play().catch(() => undefined); });
  await page.waitForTimeout(3000);
  console.info(`  playing: ${JSON.stringify(await videoState())}`);
  await page.locator('#yt-study-toggle-btn').click();
  await page.locator('#yt-study-panel-host img[data-brightness]').waitFor({ timeout: 5000 });
  console.info(`  after open: ${JSON.stringify(await videoState())}`);
  await shot('3-panel-open');

  const textarea = page.locator('#yt-study-panel-host textarea');
  await textarea.pressSequentially('what are the green circles in this network?', { delay: 40 });
  await textarea.press('Enter');
  await page.waitForTimeout(500);
  await shot('4-question-typed-enter-pressed');

  await page.locator('#yt-study-panel-host .close').click();
  await page.waitForTimeout(500);
  console.info(`  after close: ${JSON.stringify(await videoState())}`);
  await page.keyboard.press('t'); // YouTube's theatre-mode shortcut
  await page.waitForTimeout(1000);
  await page.locator('#yt-study-toggle-btn').click();
  await page.locator('#yt-study-panel-host img[data-brightness]').waitFor({ timeout: 5000 });
  await page.waitForTimeout(500);
  console.info(`  theatre mode: ${await page.evaluate(() => document.getElementById('yt-study-panel-host').dataset.mode)}`);
  await shot('5-theatre-overlay');
  await page.waitForTimeout(3000);
} finally {
  await context.close();
}
