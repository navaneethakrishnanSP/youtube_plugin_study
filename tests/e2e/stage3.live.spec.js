// Live: real providers, local slide fixture. Runs only with LIVE=1; reads keys
// from the gitignored .env.local and never prints them. Uses one call per tier.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, toggleStudy, waitForPlayableVideo } from './fixtures.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const URL = 'https://www.youtube.com/watch?v=fixtureA';

function localKeys() {
  const env = Object.fromEntries(
    readFileSync(path.join(ROOT, '.env.local'), 'utf8')
      .split(/\r?\n/)
      .filter((l) => /^\w+=\S/.test(l))
      .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]),
  );
  const keys = {};
  if (env.GEMINI_API_KEY) keys.gemini = env.GEMINI_API_KEY;
  if (env.GROQ_API_KEY) keys.groq = env.GROQ_API_KEY;
  if (env.OPENROUTER_API_KEY) keys.openrouter = env.OPENROUTER_API_KEY;
  return keys;
}

test('one real question per tier', async ({ context, fakeYouTube, serviceWorker }) => {
  test.setTimeout(240_000);
  await serviceWorker.evaluate((k) => chrome.storage.local.set({ providerKeys: k }), localKeys());
  const page = await context.newPage();
  await page.goto(URL);
  await waitForPlayableVideo(page);
  await page.waitForTimeout(7000);
  await toggleStudy(serviceWorker, URL);
  await page.locator('#yt-study-toggle-btn').click();
  const host = page.locator('#yt-study-panel-host');
  await expect(host).toHaveAttribute('data-transcript', 'ok', { timeout: 8000 });
  const textarea = host.locator('textarea');

  for (const [question, keys] of [
    ['what is SGD', 'Enter'],
    ['explain this slide', 'Enter'],
    ['why does the learning rate matter here', 'Control+Enter'],
  ]) {
    const started = Date.now();
    await textarea.fill(question);
    await textarea.press(keys);
    // Log each progress line with its time, to see where waiting goes.
    const notes = [];
    let lastNote = '';
    while (!['ok', 'error'].includes((await host.getAttribute('data-answer')) || '') && Date.now() - started < 150_000) {
      const note = (await host.locator('.status').textContent()) || '';
      if (note !== lastNote) notes.push(`${((Date.now() - started) / 1000).toFixed(1)}s ${note}`);
      lastNote = note;
      await page.waitForTimeout(250);
    }
    console.info(notes.map((n) => `    ${n}`).join('\n'));
    await expect(host).toHaveAttribute('data-answer', /^(ok|error)$/, { timeout: 1000 });
    const state = await host.getAttribute('data-answer');
    const foot = state === 'ok' ? await host.locator('.foot').textContent() : await host.locator('.emsg').textContent();
    const body = state === 'ok' ? (await host.locator('.body').innerText()).replace(/\s+/g, ' ') : '';
    const later = state === 'ok' ? await host.locator('.later').innerText() : '';
    const switched = state === 'ok' ? await host.locator('.switched').innerText() : '';
    console.info(`\n[${question}] ${state} in ${((Date.now() - started) / 1000).toFixed(1)} s\n  ${foot}\n  ${switched ? `switched: ${switched}\n  ` : ''}${later ? `${later.replace(/\s+/g, ' ')}\n  ` : ''}${body.slice(0, 400)}${body.length > 400 ? '…' : ''}`);
    expect(state).toBe('ok');
  }
});
