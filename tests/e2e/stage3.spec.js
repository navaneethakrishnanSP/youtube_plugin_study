// Stage 3: asking a question, against fake provider endpoints (no real keys, no network).
import { test, expect, toggleStudy, waitForPlayableVideo } from './fixtures.js';

const URL = 'https://www.youtube.com/watch?v=fixtureA';
const KEYS = { gemini: 'AIzaFAKEFAKEFAKEFAKEFAKE', groq: 'gsk_FAKEFAKEFAKE1234567890wxyz' };

const GEMINI_429 = JSON.stringify({
  error: {
    code: 429,
    message: 'You exceeded your current quota.',
    status: 'RESOURCE_EXHAUSTED',
    details: [{ '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaId: 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier' }] }],
  },
});

const geminiOk = (text) => ({
  status: 200,
  contentType: 'application/json',
  body: JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 1234, candidatesTokenCount: 56 } }),
});
const groqOk = (text) => ({
  status: 200,
  contentType: 'application/json',
  body: JSON.stringify({ model: 'qwen/qwen3.8-27b', choices: [{ message: { content: text }, finish_reason: 'stop' }], usage: { prompt_tokens: 900, completion_tokens: 40 } }),
});

/** Routes fake providers; returns the list of requests each one saw. */
async function fakeProviders(context, { gemini, groq, delayMs = 0 }) {
  const seen = { gemini: [], groq: [] };
  const handle = (name, impl) => async (route) => {
    const req = route.request();
    seen[name].push({ url: req.url(), body: req.postDataJSON() });
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
    await route.fulfill(impl(req, seen[name].length)).catch(() => undefined);
  };
  await context.route('https://generativelanguage.googleapis.com/**', handle('gemini', gemini || (() => ({ status: 500, body: '{}' }))));
  await context.route('https://api.groq.com/**', handle('groq', groq || (() => ({ status: 500, body: '{}' }))));
  return seen;
}

async function openPanel(context, serviceWorker, { keys = KEYS } = {}) {
  await serviceWorker.evaluate((k) => chrome.storage.local.set({ providerKeys: k }), keys);
  const page = await context.newPage();
  await page.goto(URL);
  await waitForPlayableVideo(page);
  await toggleStudy(serviceWorker, URL);
  await page.locator('#yt-study-toggle-btn').click();
  const host = page.locator('#yt-study-panel-host');
  await expect(host).toHaveAttribute('data-transcript', 'ok', { timeout: 8000 });
  return { page, host, textarea: host.locator('textarea') };
}

const videoState = (page) => page.evaluate(() => {
  const v = document.querySelector('#movie_player video');
  return { t: v.currentTime, paused: v.paused };
});

test('standard question: frame + transcript sent, answer rendered with jump link, model and tokens', async ({ context, fakeYouTube, serviceWorker }) => {
  const seen = await fakeProviders(context, {
    delayMs: 600,
    gemini: () => geminiOk('The slide shows **gradient descent** using `w - lr * g`.\n\n- It is explained at [0:12].\n- Earlier: [0:00]'),
  });
  const { page, host, textarea } = await openPanel(context, serviceWorker);
  const pausedAt = (await videoState(page)).t;
  expect(pausedAt).toBeLessThan(12);

  await textarea.fill('explain this slide');
  await textarea.press('Enter');
  // Progress is visible while waiting, and Ask is disabled, not hidden.
  await expect(host.locator('.status')).toContainText('Asking Google Gemini');
  await expect(host.locator('button.ask')).toBeDisabled();
  await expect(host).toHaveAttribute('data-answer', 'ok', { timeout: 10_000 });

  expect(seen.gemini).toHaveLength(1);
  const g = seen.gemini[0];
  expect(g.url).toContain('/models/gemini-3.8-flash:generateContent');
  expect(g.body.generationConfig.thinkingConfig.thinkingLevel).toBe('low');
  const parts = g.body.contents[0].parts;
  expect(parts[0].inline_data.mime_type).toBe('image/jpeg');
  expect(parts[0].inline_data.data.length).toBeGreaterThan(1000);
  expect(parts[1].text).toMatch(/--- paused here at \[0:0\d\]/);
  expect(parts[2].text).toBe('Question: explain this slide');

  await expect(host.locator('.q')).toHaveText('explain this slide');
  await expect(host.locator('.body strong')).toHaveText('gradient descent');
  await expect(host.locator('.body code')).toHaveText('w - lr * g');
  await expect(host.locator('.later')).toContainText('Explained at');
  await expect(host.locator('.later button.time')).toHaveText(['0:12']);
  await expect(host.locator('.foot')).toHaveText('Google Gemini · gemini-3.8-flash · Standard · 1,234 in / 56 out tokens');
  await expect(textarea).toHaveValue('');
  await expect(host.locator('button.ask')).toBeEnabled();

  if (process.env.SCREENSHOT) await page.screenshot({ path: process.env.SCREENSHOT });

  await host.locator('.later button.time').click();
  await expect.poll(async () => Math.round((await videoState(page)).t)).toBe(12);
  expect((await videoState(page)).paused).toBe(true);
});

test('fallback and Ctrl+Enter: Gemini busy at high thinking, Groq answers, the switch is shown', async ({ context, fakeYouTube, serviceWorker }) => {
  const seen = await fakeProviders(context, {
    gemini: () => ({ status: 429, contentType: 'application/json', body: GEMINI_429 }),
    groq: () => groqOk('Because momentum averages past gradients.'),
  });
  const { host, textarea } = await openPanel(context, serviceWorker);
  await textarea.fill('what is SGD');
  await textarea.press('Control+Enter');
  await expect(host).toHaveAttribute('data-answer', 'ok', { timeout: 10_000 });
  expect(seen.gemini[0].body.generationConfig.thinkingConfig.thinkingLevel).toBe('high');
  expect(seen.groq).toHaveLength(1);
  expect(seen.groq[0].body.max_tokens).toBe(8192);
  await expect(host.locator('.switched')).toHaveText('Google Gemini is busy, so Groq answered.');
  await expect(host.locator('.foot')).toHaveText('Groq · qwen/qwen3.8-27b · Deep · 900 in / 40 out tokens');
});

test('filler questions get a hint and cost no provider call', async ({ context, fakeYouTube, serviceWorker }) => {
  const seen = await fakeProviders(context, { gemini: () => geminiOk('x') });
  const { host, textarea } = await openPanel(context, serviceWorker);
  await textarea.fill('thanks');
  await textarea.press('Enter');
  await expect(host).toHaveAttribute('data-answer', 'hint');
  await expect(host.locator('.err')).toContainText("Ask about what's on screen");
  expect(seen.gemini).toHaveLength(0);
});

test('no keys: a plain message and a button that opens settings', async ({ context, fakeYouTube, serviceWorker }) => {
  const { host, textarea } = await openPanel(context, serviceWorker, { keys: {} });
  await textarea.fill('explain this slide');
  await textarea.press('Enter');
  await expect(host).toHaveAttribute('data-answer', 'error');
  await expect(host.locator('.emsg')).toHaveText('Add a free key in settings to get answers.');
  const opened = context.waitForEvent('page');
  await host.locator('button.settings').click();
  expect((await opened).url()).toContain('/src/options/options.html');
});

test('model output is never treated as HTML', async ({ context, fakeYouTube, serviceWorker }) => {
  await fakeProviders(context, { gemini: () => geminiOk('<img src=x onerror="document.title=\'pwned\'"> and <b>bold?</b>') });
  const { page, host, textarea } = await openPanel(context, serviceWorker);
  await textarea.fill('explain this slide');
  await textarea.press('Enter');
  await expect(host).toHaveAttribute('data-answer', 'ok', { timeout: 10_000 });
  await expect(host.locator('.body img, .body b')).toHaveCount(0);
  await expect(host.locator('.body')).toContainText('<img src=x onerror=');
  expect(await page.title()).not.toBe('pwned');
});

test('every provider out of quota: only the quota-out message', async ({ context, fakeYouTube, serviceWorker }) => {
  await fakeProviders(context, {
    gemini: () => ({ status: 429, contentType: 'application/json', body: GEMINI_429.replace('PerMinute', 'PerDay') }),
    groq: () => ({ status: 429, contentType: 'application/json', body: '{"error":{"message":"Rate limit reached for tokens per day (TPD)"}}' }),
  });
  const { host, textarea } = await openPanel(context, serviceWorker);
  await textarea.fill('explain this slide');
  await textarea.press('Enter');
  await expect(host).toHaveAttribute('data-answer', 'error', { timeout: 10_000 });
  await expect(host.locator('.emsg')).toHaveText(/^Quota out: every provider you've set up/);
  await expect(host.locator('button.settings')).toBeHidden();
});

test('closing the panel mid-question cancels it; reopening shows a ready panel', async ({ context, fakeYouTube, serviceWorker }) => {
  const seen = await fakeProviders(context, { delayMs: 3000, gemini: () => geminiOk('late answer') });
  const { page, host, textarea } = await openPanel(context, serviceWorker);
  await textarea.fill('explain this slide');
  await textarea.press('Enter');
  await expect.poll(() => seen.gemini.length).toBe(1);
  await host.locator('.close').click();
  await page.waitForTimeout(3500);
  await page.locator('#yt-study-toggle-btn').click();
  await expect(host).toBeVisible();
  await expect(host).not.toHaveAttribute('data-answer', /.+/);
  await expect(host.locator('.answer')).toBeHidden();
  await expect(host.locator('button.ask')).toBeEnabled();
});

test('Gemini only, deep question: the lighter model steps in, with a caution and model names', async ({ context, fakeYouTube, serviceWorker }) => {
  await fakeProviders(context, {
    gemini: (req) => (req.url().includes('flash-lite') ? geminiOk('It sets the step size.') : { status: 429, contentType: 'application/json', body: GEMINI_429 }),
  });
  const { host, textarea } = await openPanel(context, serviceWorker, { keys: { gemini: KEYS.gemini } });
  await textarea.fill('why does the learning rate matter');
  await textarea.press('Enter');
  await expect(host).toHaveAttribute('data-answer', 'ok', { timeout: 10_000 });
  await expect(host.locator('.switched')).toHaveText('Google Gemini (gemini-3.8-flash) is busy, so Google Gemini (gemini-3.5-flash-lite) answered.');
  await expect(host.locator('.caution')).toContainText('smaller, faster model');
});
