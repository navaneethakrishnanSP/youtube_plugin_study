// @ts-check
// Settings page: one card per free provider. Keys go straight to
// chrome.storage.local; the full key is never written back into the page.
import { PROVIDERS } from '../providers/config.js';
import { testProvider } from '../providers/index.js';
import { getKeys, getSettings, maskKey, removeKey, setKey, setSettings } from '../background/keys.js';

const area = chrome.storage.local;
const root = /** @type {HTMLElement} */ (document.getElementById('providers'));
const tpl = /** @type {HTMLTemplateElement} */ (document.getElementById('card'));

/** @param {HTMLElement} card @param {string} sel */
const $ = (card, sel) => /** @type {any} */ (card.querySelector(sel));

/** @param {HTMLElement} el @param {string} text @param {'ok' | 'bad' | 'warn' | 'busy' | ''} tone */
function setResult(el, text, tone) {
  el.textContent = text;
  el.className = `result ${tone}`;
}

/** @param {import('../providers/config.js').ProviderConfig} p */
function buildCard(p) {
  const card = /** @type {HTMLElement} */ (tpl.content.firstElementChild?.cloneNode(true));
  card.dataset.provider = p.id;
  $(card, '.name').textContent = p.label;
  $(card, '.note').textContent = p.note;
  const link = $(card, '.getkey');
  link.href = p.keyUrl;
  link.textContent = p.needsKey ? `Get a free ${p.label.split(' (')[0]} key ↗` : 'Download Ollama ↗';
  if (!p.needsKey) {
    $(card, '.keyform').hidden = true;
    $(card, '.remove').hidden = true;
    $(card, '.enable').hidden = false;
  }
  return card;
}

// Refreshes are async; an older one finishing late must not overwrite a newer one
// (e.g. the initial load landing after the user already saved a key).
/** @type {WeakMap<HTMLElement, number>} */
const refreshSeq = new WeakMap();

/** @param {HTMLElement} card @param {import('../providers/config.js').ProviderConfig} p */
async function refreshCard(card, p) {
  const seq = (refreshSeq.get(card) || 0) + 1;
  refreshSeq.set(card, seq);
  const keys = await getKeys(area);
  const settings = await getSettings(area);
  if (refreshSeq.get(card) !== seq) return;
  const state = $(card, '.state');
  const input = $(card, '.key');
  if (p.needsKey) {
    const saved = Boolean(keys[p.id]);
    state.textContent = saved ? `Key saved ${maskKey(keys[p.id])}` : 'No key yet';
    state.classList.toggle('saved', saved);
    input.placeholder = saved ? 'Paste a new key to replace it' : 'Paste your key here';
    $(card, '.save').disabled = false;
    $(card, '.test').disabled = !saved;
    $(card, '.remove').disabled = !saved;
  } else {
    $(card, '.test').disabled = false;
    const on = Boolean(settings[p.id]?.enabled);
    $(card, '.enabled').checked = on;
    state.textContent = on ? 'On' : 'Off';
    state.classList.toggle('saved', on);
  }
}

/** @param {HTMLElement} card @param {import('../providers/config.js').ProviderConfig} p */
function wireCard(card, p) {
  const result = $(card, '.result');
  $(card, '.keyform').addEventListener('submit', async (/** @type {Event} */ e) => {
    e.preventDefault();
    const input = $(card, '.key');
    // No testing or removing while a save is in flight; refreshCard re-enables them.
    for (const sel of ['.save', '.test', '.remove']) $(card, sel).disabled = true;
    try {
      await setKey(area, p.id, input.value);
      // Clear only after a successful save, so the full key never stays on the page.
      input.value = '';
      setResult(result, 'Saved. Press Test to check it works.', 'ok');
    } catch (err) {
      setResult(result, err instanceof Error && /spaces/.test(err.message) ? 'That key has spaces or line breaks in it. Copy it again.' : 'Paste a key first.', 'bad');
    }
    await refreshCard(card, p);
  });
  $(card, '.remove').addEventListener('click', async () => {
    await removeKey(area, p.id);
    setResult(result, 'Key removed.', '');
    await refreshCard(card, p);
  });
  $(card, '.enabled').addEventListener('change', async (/** @type {Event} */ e) => {
    await setSettings(area, p.id, { enabled: /** @type {HTMLInputElement} */ (e.target).checked });
    await refreshCard(card, p);
  });
  $(card, '.test').addEventListener('click', async () => {
    const button = $(card, '.test');
    button.disabled = true;
    setResult(result, `Testing ${p.label}… (sending a tiny image)`, 'busy');
    const keys = await getKeys(area);
    const r = await testProvider({ providerId: p.id, apiKey: keys[p.id] || null });
    if (r.ok && r.sawImage) setResult(result, `Works. ${r.model} answered in ${(r.latencyMs / 1000).toFixed(1)} s and can read slides.`, 'ok');
    else if (r.ok) setResult(result, `Works, but ${r.model} didn't describe the test image correctly ("${r.reply}"), so it may not read slides.`, 'warn');
    else setResult(result, `${r.message}${r.detail ? ` (${r.detail})` : ''}`, 'bad');
    button.disabled = false;
    await refreshCard(card, p);
  });
}

const initial = PROVIDERS.map((p) => {
  const card = buildCard(p);
  root.append(card);
  wireCard(card, p);
  return refreshCard(card, p);
});
// Marks the page as loaded (used by tests; harmless otherwise).
Promise.all(initial).then(() => {
  document.body.dataset.ready = 'true';
});
