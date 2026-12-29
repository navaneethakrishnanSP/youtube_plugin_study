// Settings page against fake provider endpoints (no real keys, no network).
import { test, expect } from './fixtures.js';

const FAKE_KEY = 'gsk_FAKEFAKEFAKE1234567890wxyz';

async function openSettings(context, serviceWorker) {
  const id = new URL(serviceWorker.url()).host;
  const page = await context.newPage();
  await page.goto(`chrome-extension://${id}/src/options/options.html`);
  await expect(page.locator('.card')).toHaveCount(4);
  return page;
}

/** Fake chat-completions endpoint for one provider host. */
async function fakeProvider(context, hostGlob, handler) {
  await context.route(hostGlob, (route) => route.fulfill(handler(route.request())));
}

test('cards, save masks the key, test reports success and image reading, remove clears it', async ({ context, serviceWorker }) => {
  let seenAuth = null;
  let sawImage = false;
  await fakeProvider(context, 'https://api.groq.com/**', (req) => {
    seenAuth = req.headers().authorization;
    sawImage = JSON.stringify(req.postDataJSON()).includes('data:image/png;base64,');
    return { status: 200, contentType: 'application/json', body: JSON.stringify({ choices: [{ message: { content: 'Red' } }] }) };
  });
  const page = await openSettings(context, serviceWorker);
  const groq = page.locator('.card[data-provider="groq"]');
  await expect(groq.locator('.state')).toHaveText('No key yet');
  await expect(groq.locator('.test')).toBeDisabled();
  await expect(groq.locator('.getkey')).toHaveAttribute('href', 'https://console.groq.com/keys');
  // The Ollama-only switch must not appear on key-based providers.
  await expect(groq.locator('.enable')).toBeHidden();

  await groq.locator('.key').fill(FAKE_KEY);
  await groq.locator('.save').click();
  await expect(groq.locator('.state')).toHaveText('Key saved ••••wxyz');
  await expect(groq.locator('.key')).toHaveValue('');
  // The full key is never in the page after saving.
  expect(await page.content()).not.toContain(FAKE_KEY);
  const stored = await serviceWorker.evaluate(() => chrome.storage.local.get('providerKeys'));
  expect(stored.providerKeys.groq).toBe(FAKE_KEY);

  await groq.locator('.test').click();
  await expect(groq.locator('.result')).toHaveText(/^Works\. qwen\/qwen3\.8-27b answered in [\d.]+ s and can read slides\.$/);
  expect(seenAuth).toBe(`Bearer ${FAKE_KEY}`);
  expect(sawImage).toBe(true);

  await groq.locator('.remove').click();
  await expect(groq.locator('.state')).toHaveText('No key yet');
  const after = await serviceWorker.evaluate(() => chrome.storage.local.get('providerKeys'));
  expect(after.providerKeys.groq).toBeUndefined();
});

test('test failures show a plain reason: bad key, quota, model cannot see images', async ({ context, serviceWorker }) => {
  let mode = 'auth';
  await fakeProvider(context, 'https://openrouter.ai/**', () => {
    if (mode === 'auth') return { status: 401, contentType: 'application/json', body: '{"error":{"message":"No auth credentials found"}}' };
    if (mode === 'quota') return { status: 429, contentType: 'application/json', body: '{"error":{"message":"Rate limit exceeded: free-models-per-day"}}' };
    return { status: 200, contentType: 'application/json', body: JSON.stringify({ choices: [{ message: { content: 'I cannot see images.' } }] }) };
  });
  const page = await openSettings(context, serviceWorker);
  const card = page.locator('.card[data-provider="openrouter"]');
  await card.locator('.key').fill('sk-or-v1-fake');
  await card.locator('.save').click();

  await card.locator('.test').click();
  await expect(card.locator('.result')).toContainText('rejected the key');
  mode = 'quota';
  await card.locator('.test').click();
  await expect(card.locator('.result')).toContainText('free allowance is used up');
  mode = 'blind';
  await card.locator('.test').click();
  await expect(card.locator('.result')).toContainText('may not read slides');
});

test('keys with spaces are refused; empty save is refused', async ({ context, serviceWorker }) => {
  const page = await openSettings(context, serviceWorker);
  const card = page.locator('.card[data-provider="gemini"]');
  await card.locator('.key').fill('AIza abc');
  await card.locator('.save').click();
  await expect(card.locator('.result')).toContainText('spaces or line breaks');
  await card.locator('.key').fill('');
  await card.locator('.save').click();
  await expect(card.locator('.result')).toContainText('Paste a key first');
  await expect(card.locator('.state')).toHaveText('No key yet');
});

test('Ollama card: no key box, on/off switch persists, test reports when Ollama is not reachable', async ({ context, serviceWorker }) => {
  await context.route('http://localhost:11434/**', (route) => route.abort('connectionrefused'));
  const page = await openSettings(context, serviceWorker);
  const card = page.locator('.card[data-provider="ollama"]');
  await expect(card.locator('.keyform')).toBeHidden();
  await card.locator('.enabled').check();
  await expect(card.locator('.state')).toHaveText('On');
  expect((await serviceWorker.evaluate(() => chrome.storage.local.get('providerSettings'))).providerSettings.ollama.enabled).toBe(true);
  await card.locator('.test').click();
  await expect(card.locator('.result')).toContainText('Ollama is running');
});

test('content scripts on YouTube cannot read saved keys', async ({ context, fakeYouTube, serviceWorker }) => {
  await serviceWorker.evaluate(() => chrome.storage.local.set({ providerKeys: { groq: 'gsk_FAKEFAKEFAKE1234567890wxyz' } }));
  const page = await context.newPage();
  await page.goto('https://www.youtube.com/watch?v=fixtureA');
  const result = await serviceWorker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: 'https://www.youtube.com/watch*' });
    const [r] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: async () => {
        try {
          return JSON.stringify(await chrome.storage.local.get('providerKeys'));
        } catch (e) {
          return `denied: ${e instanceof Error ? e.message : e}`;
        }
      },
    });
    return r.result;
  });
  expect(result).not.toContain('gsk_');
  // The trusted settings page still reads them.
  const stored = await serviceWorker.evaluate(() => chrome.storage.local.get('providerKeys'));
  expect(stored.providerKeys.groq).toContain('gsk_');
});
