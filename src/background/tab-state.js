// @ts-check
// Per-tab on/off state. Lives in chrome.storage.session so it survives
// service-worker restarts but not a browser restart (new tabs start off).

const KEY = 'studyTabs';

/** @param {string | undefined} url */
export function isYouTube(url) {
  try {
    return new URL(url || '').hostname === 'www.youtube.com';
  } catch {
    return false;
  }
}

/**
 * @param {Record<string, boolean>} map
 * @param {number} tabId
 * @param {boolean} on
 * @returns {Record<string, boolean>}
 */
export function withTab(map, tabId, on) {
  const next = { ...map };
  if (on) next[tabId] = true;
  else delete next[tabId];
  return next;
}

/**
 * @param {{ get(key: string): Promise<Record<string, any>>, set(items: Record<string, any>): Promise<void> }} area
 */
export function createTabState(area) {
  async function read() {
    const got = await area.get(KEY);
    return /** @type {Record<string, boolean>} */ (got[KEY] || {});
  }
  return {
    /** @param {number} tabId */
    async isOn(tabId) {
      return Boolean((await read())[tabId]);
    },
    /** @param {number} tabId @param {boolean} on */
    async set(tabId, on) {
      await area.set({ [KEY]: withTab(await read(), tabId, on) });
    },
  };
}
