// Stage 2: transcript window in the panel, against the local watch-page copy.
import { test, expect, toggleStudy, waitForPlayableVideo } from './fixtures.js';

const url = (id) => `https://www.youtube.com/watch?v=${id}`;

/** Page-world view of the fake player's caption state. */
const ccState = (page) =>
  page.evaluate(() => ({
    track: document.getElementById('movie_player').getOption('captions', 'track'),
    pressed: document.querySelector('.ytp-subtitles-button').getAttribute('aria-pressed'),
    requests: window.__timedtextRequests,
  }));

async function setup(context, serviceWorker, id, { ccLang = null, playSeconds = 0 } = {}) {
  const page = await context.newPage();
  await page.goto(url(id));
  await waitForPlayableVideo(page);
  if (ccLang) await page.evaluate((l) => document.getElementById('movie_player').setOption('captions', 'track', { languageCode: l }), ccLang);
  await toggleStudy(serviceWorker, url(id));
  if (playSeconds) await page.waitForTimeout(playSeconds * 1000);
  return page;
}

async function openPanel(page) {
  await page.locator('#yt-study-toggle-btn').click();
  const host = page.locator('#yt-study-panel-host');
  await expect(host).toHaveAttribute('data-transcript', /^(ok|none|error)$/, { timeout: 8000 });
  return host;
}

test('captions off: loads the best track, shows window with current/upcoming, restores CC off', async ({ context, fakeYouTube, serviceWorker }) => {
  const page = await setup(context, serviceWorker, 'fixtureA', { playSeconds: 13 });
  expect((await ccState(page)).pressed).toBe('false');

  const host = await openPanel(page);
  await expect(host).toHaveAttribute('data-transcript', 'ok');
  // Human-made English is preferred over auto-generated.
  await expect(host.locator('.tmeta')).toContainText('English (United States)');
  const t = await page.evaluate(() => document.querySelector('#movie_player video').currentTime);
  // Lines are every 3 s; the current one is the last that started at or before t.
  const expectedIdx = Math.floor(t / 3);
  await expect(host.locator('li.current')).toHaveCount(1);
  await expect(host.locator('li.current')).toContainText(
    ['Today we look', 'The loss surface', 'The gradient points', 'That update rule', 'The learning rate', 'Too small', 'Too large', 'Momentum', 'To sum up', 'Next time'][expectedIdx],
  );
  await expect(host.locator('li.past')).toHaveCount(expectedIdx);
  await expect(host.locator('li.upcoming')).toHaveCount(9 - expectedIdx);

  // The user's caption setting is back to off.
  const cc = await ccState(page);
  expect(cc.track).toEqual({});
  expect(cc.pressed).toBe('false');
  expect(cc.requests).toBe(1);
});

test('captions already on: keeps the user\'s track and leaves CC on', async ({ context, fakeYouTube, serviceWorker }) => {
  const page = await setup(context, serviceWorker, 'fixtureA', { ccLang: 'en', playSeconds: 4 });
  const host = await openPanel(page);
  await expect(host).toHaveAttribute('data-transcript', 'ok');
  await expect(host.locator('.tmeta')).toContainText('English (auto-generated)');
  const cc = await ccState(page);
  expect(cc.track).toEqual({ languageCode: 'en' });
  expect(cc.pressed).toBe('true');
});

test('auto-generated only: labelled as such', async ({ context, fakeYouTube, serviceWorker }) => {
  const page = await setup(context, serviceWorker, 'fixtureB', { playSeconds: 4 });
  const host = await openPanel(page);
  await expect(host).toHaveAttribute('data-transcript', 'ok');
  await expect(host.locator('.tmeta')).toContainText('English (auto-generated)');
  await expect(host.locator('.tmeta')).not.toContainText('(auto-generated) (auto-generated)');
  await expect(host.locator('li.current')).toContainText('Early on the loss drops quickly.');
});

test('no captions: clear note, CC untouched, no caption requests', async ({ context, fakeYouTube, serviceWorker }) => {
  const page = await setup(context, serviceWorker, 'fixtureC', { playSeconds: 2 });
  const host = await openPanel(page);
  await expect(host).toHaveAttribute('data-transcript', 'none');
  await expect(host.locator('.tnote')).toHaveText(/no captions.*on screen only/);
  await expect(host.locator('li')).toHaveCount(0);
  const cc = await ccState(page);
  expect(cc.pressed).toBe('false');
  expect(cc.requests).toBe(0);
});

test('in-page navigation: transcript follows the new video; cached video does not re-request', async ({ context, fakeYouTube, serviceWorker }) => {
  const page = await setup(context, serviceWorker, 'fixtureA', { playSeconds: 2 });
  let host = await openPanel(page);
  await expect(host.locator('li').first()).toContainText('Today we look');
  // Reopen on the same video: served from cache.
  await host.locator('.close').click();
  host = await openPanel(page);
  expect((await ccState(page)).requests).toBe(1);

  await host.locator('.close').click();
  await page.locator('.ytp-next-button').click();
  await waitForPlayableVideo(page);
  await page.waitForTimeout(2000);
  host = await openPanel(page);
  await expect(host).toHaveAttribute('data-transcript', 'ok');
  await expect(host.locator('li').first()).toContainText('In this session we watch');
  await expect(host.locator('.vtitle')).toHaveText('Fixture Lecture B: Training Dynamics');
});

test('long transcript: the list scrolls so the current line is in view', async ({ context, fakeYouTube, serviceWorker }) => {
  const page = await setup(context, serviceWorker, 'fixtureD', { playSeconds: 20 });
  const host = await openPanel(page);
  await expect(host).toHaveAttribute('data-transcript', 'ok');
  const view = await page.evaluate(() => {
    const sr = document.getElementById('yt-study-panel-host').shadowRoot;
    const ol = sr.querySelector('ol.lines');
    const cur = sr.querySelector('li.current');
    const a = ol.getBoundingClientRect();
    const b = cur.getBoundingClientRect();
    return { scrollable: ol.scrollHeight > ol.clientHeight, scrolled: ol.scrollTop > 0, visible: b.top >= a.top && b.bottom <= a.bottom };
  });
  expect(view.scrollable, 'test needs a list taller than its box').toBe(true);
  expect(view.scrolled).toBe(true);
  expect(view.visible).toBe(true);
});

test('page-world spoofing: oversized or malformed caption events are ignored', async ({ context, fakeYouTube, serviceWorker }) => {
  const page = await setup(context, serviceWorker, 'fixtureC', { playSeconds: 1 });
  await page.evaluate(() => {
    const send = (detail) => document.dispatchEvent(new CustomEvent('ytstudy:from-page', { detail }));
    send('not json');
    send(JSON.stringify({ type: 'captions', videoId: 'fixtureC', body: '{"events":"nope"}' }));
    send(JSON.stringify({ type: 'captions', videoId: 'fixtureC', body: 'x'.repeat(9 * 1024 * 1024) }));
  });
  const host = await openPanel(page);
  await expect(host).toHaveAttribute('data-transcript', 'none');
});
