// Distribution of panel-open latency (click -> frame rendered) at 10 points in one lecture.
import { test, expect, toggleStudy, waitForPlayableVideo } from './fixtures.js';

const LECTURE = 'https://www.youtube.com/watch?v=Ub3GoFaUcds';
const POINTS_SEC = [300, 900, 1500, 2100, 2700, 3300, 3900, 4500, 5100, 5700];

test('stage 1 timing: panel open latency', async ({ context, serviceWorker }) => {
  test.setTimeout(420_000);
  const page = await context.newPage();
  await page.goto(`${LECTURE}&t=60s`);
  await page.evaluate(() => { document.querySelector('#movie_player video').muted = true; });
  await waitForPlayableVideo(page);
  await toggleStudy(serviceWorker, LECTURE);
  const button = page.locator('#yt-study-toggle-btn');
  const host = page.locator('#yt-study-panel-host');
  const img = host.locator('img');

  const samples = [];
  for (const sec of POINTS_SEC) {
    // Seek and play so each open starts from a playing video, as in real use.
    // A seek can make YouTube swap the media source, which rejects play(); waitForPlayableVideo retries it.
    await page.evaluate((s) => { const v = document.querySelector('#movie_player video'); v.currentTime = s; v.play().catch(() => undefined); }, sec);
    await waitForPlayableVideo(page);
    await page.waitForTimeout(1500);
    await page.evaluate(() => {
      const i = document.querySelector('#yt-study-panel-host')?.shadowRoot?.querySelector('img');
      if (i) delete i.dataset.brightness;
    });
    const t0 = Date.now();
    await button.click();
    await expect(img).toHaveAttribute('data-brightness', /\d+/, { timeout: 5000 });
    samples.push(Date.now() - t0);
    await host.locator('.close').click();
  }

  const sorted = [...samples].sort((a, b) => a - b);
  const median = (sorted[4] + sorted[5]) / 2;
  console.info(`n=${samples.length} samples(ms)=${samples.join(',')} median=${median} min=${sorted[0]} max=${sorted[sorted.length - 1]}`);
  expect(sorted[sorted.length - 1]).toBeLessThan(1000);
});
