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
  headless: Boolean(process.env.HEADLESS),
  slowMo: 250,
  viewport: { width: 1400, height: 820 },
  args: [`--disable-extensions-except=${ROOT}`, `--load-extension=${ROOT}`, '--autoplay-policy=no-user-gesture-required'],
});
const sw = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker'));
const page = context.pages()[0] || (await context.newPage());
page.on('pageerror', (err) => console.info(`  [pageerror] ${err.message}`));
page.on('console', (msg) => {
  if (msg.type() === 'error' || msg.type() === 'warning' || /study/i.test(msg.text())) {
    console.info(`  [console.${msg.type()}] ${msg.text().slice(0, 300)}`);
  }
});
const shot = async (name) => {
  await page.screenshot({ path: path.join(OUT, `${name}.png`) });
  console.info(`step: ${name}`);
  await page.waitForTimeout(2500); // time for a person watching to see each step
};
const ccState = () =>
  page.evaluate(() => {
    const p = document.getElementById('movie_player');
    let track = null;
    try {
      track = p.getOption('captions', 'track');
    } catch (e) {
      track = `error: ${e.message}`;
    }
    return {
      pressed: document.querySelector('.ytp-subtitles-button')?.getAttribute('aria-pressed'),
      track,
      hasUnloadModule: typeof p.unloadModule === 'function',
    };
  });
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
  console.info(`  CC before: ${JSON.stringify(await ccState())}`);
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
  await page.locator('#yt-study-panel-host img[data-brightness]').waitFor({ state: 'attached', timeout: 5000 });
  console.info(`  after open: ${JSON.stringify(await videoState())}`);
  const t0 = Date.now();
  await page.waitForFunction(() => /^(ok|none|error)$/.test(document.getElementById('yt-study-panel-host')?.dataset.transcript || ''), null, { timeout: 10_000 });
  const transcript = await page.evaluate(() => {
    const host = document.getElementById('yt-study-panel-host');
    const sr = host.shadowRoot;
    const count = (sel) => sr.querySelectorAll(sel).length;
    return {
      status: host.dataset.transcript,
      meta: sr.querySelector('.tmeta').textContent,
      note: sr.querySelector('.tnote').textContent,
      current: sr.querySelector('li.current')?.textContent || null,
      past: count('li.past'),
      upcoming: count('li.upcoming'),
    };
  });
  console.info(`  transcript (${Date.now() - t0} ms after frame): ${JSON.stringify(transcript)}`);
  await page.waitForTimeout(1500);
  console.info(`  CC after capture: ${JSON.stringify(await ccState())}`);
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
  await page.locator('#yt-study-panel-host img[data-brightness]').waitFor({ state: 'attached', timeout: 5000 });
  await page.waitForTimeout(500);
  console.info(`  theatre mode: ${await page.evaluate(() => document.getElementById('yt-study-panel-host').dataset.mode)}`);
  await shot('5-theatre-overlay');
  await page.waitForTimeout(3000);
} finally {
  await context.close();
}
