// @ts-check
import { createTabState, isYouTube } from './tab-state.js';

// Page world: needs the player API and the player's own network requests.
const PAGE_FILES = ['src/content/hook-main.js'];
// Isolated world, in dependency order.
const CONTENT_FILES = [
  'src/content/util.js',
  'src/content/transcript.js',
  'src/content/capture.js',
  'src/content/captions.js',
  'src/content/panel.js',
  'src/content/main.js',
];

const tabs = createTabState(chrome.storage.session);

// Provider keys live in storage.local, which content scripts can read by default.
// Ours never need them (provider calls go through this worker), so a compromised
// YouTube renderer must not be able to read them either.
chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }).catch(report);

/** @param {unknown} err */
function report(err) {
  console.warn('[study]', err);
}

/** @param {number} tabId @param {boolean} on */
async function setBadge(tabId, on) {
  await chrome.action.setBadgeText({ tabId, text: on ? 'ON' : '' });
  if (on) await chrome.action.setBadgeBackgroundColor({ tabId, color: '#1a73e8' });
  await chrome.action.setTitle({
    tabId,
    title: on
      ? 'Study mode: on for this tab (click to turn off)'
      : 'Study mode: off (click to turn on for this tab)',
  });
}

/**
 * After the extension is reloaded, an open YouTube tab still holds the previous
 * build's content scripts and DOM (old button, old panel). Tear those down so the
 * fresh injection doesn't mistake them for its own. Runs in the isolated world.
 */
function resetStaleInstance() {
  const g = /** @type {any} */ (globalThis);
  try {
    g.__ytStudy?.disable?.();
  } catch {
    // The old instance may already be dead (invalidated extension context).
  }
  delete g.__ytStudy;
  document.getElementById('yt-study-toggle-btn')?.remove();
  document.getElementById('yt-study-panel-host')?.remove();
}

/** @param {number} tabId */
async function injectFresh(tabId) {
  await chrome.scripting.executeScript({ target: { tabId }, func: resetStaleInstance });
  await inject(tabId);
}

/** @param {number} tabId */
async function inject(tabId) {
  await chrome.scripting.executeScript({ target: { tabId }, files: PAGE_FILES, world: 'MAIN' });
  await chrome.scripting.executeScript({ target: { tabId }, files: CONTENT_FILES });
}

/**
 * Flip study mode for one tab only.
 * @param {number} tabId
 * @param {string} url
 * @returns {Promise<boolean>} the new state
 */
async function toggleTab(tabId, url) {
  if (!isYouTube(url)) return false;
  const on = !(await tabs.isOn(tabId));
  await tabs.set(tabId, on);
  if (on) {
    // Switching on is an explicit user action, so start from a clean slate.
    await injectFresh(tabId);
  } else {
    // The tab may have navigated away or closed; nothing to tear down then.
    await chrome.tabs.sendMessage(tabId, { type: 'study:off' }).catch(() => undefined);
  }
  await setBadge(tabId, on);
  return on;
}

chrome.action.onClicked.addListener((tab) => {
  if (tab.id !== undefined) toggleTab(tab.id, tab.url || '').catch(report);
});

// A full page load drops injected scripts and per-tab badge text; restore both.
chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.status !== 'complete') return;
  (async () => {
    if (!(await tabs.isOn(tabId))) return;
    if (!isYouTube(tab.url)) {
      await tabs.set(tabId, false);
      return;
    }
    await inject(tabId);
    await setBadge(tabId, true);
  })().catch(report);
});

chrome.tabs.onRemoved.addListener((tabId) => {
  tabs.set(tabId, false).catch(report);
});

chrome.commands.onCommand.addListener((command, tab) => {
  if (command !== 'toggle-panel' || tab?.id === undefined) return;
  const tabId = tab.id;
  tabs
    .isOn(tabId)
    .then((on) => (on ? chrome.tabs.sendMessage(tabId, { type: 'study:toggle-panel' }) : undefined))
    .catch(report);
});

// Test hook: Playwright cannot click the toolbar icon.
/** @type {any} */ (globalThis).__study = { toggleTab, isOn: (/** @type {number} */ id) => tabs.isOn(id), inject, injectFresh };
