// @ts-check
// Provider keys in chrome.storage.local (this computer only, never synced).
// Callers pass the storage area so this stays testable outside Chrome.

const KEYS = 'providerKeys';
const SETTINGS = 'providerSettings';

/** @typedef {{ get(key: string): Promise<Record<string, any>>, set(items: Record<string, any>): Promise<void> }} Area */

/** @param {Area} area @returns {Promise<Record<string, string>>} */
export async function getKeys(area) {
  return (await area.get(KEYS))[KEYS] || {};
}

/** @param {Area} area @param {string} id @param {string} key */
export async function setKey(area, id, key) {
  const clean = key.trim();
  if (!clean) throw new Error('empty key');
  if (/\s/.test(clean)) throw new Error('key contains spaces or line breaks');
  await area.set({ [KEYS]: { ...(await getKeys(area)), [id]: clean } });
}

/** @param {Area} area @param {string} id */
export async function removeKey(area, id) {
  const next = { ...(await getKeys(area)) };
  delete next[id];
  await area.set({ [KEYS]: next });
}

/** @param {Area} area @returns {Promise<Record<string, { enabled?: boolean }>>} */
export async function getSettings(area) {
  return (await area.get(SETTINGS))[SETTINGS] || {};
}

/** @param {Area} area @param {string} id @param {{ enabled?: boolean }} patch */
export async function setSettings(area, id, patch) {
  const all = await getSettings(area);
  await area.set({ [SETTINGS]: { ...all, [id]: { ...(all[id] || {}), ...patch } } });
}

/** Last 4 characters only, for showing that a key is saved. */
/** @param {string | undefined} key */
export function maskKey(key) {
  if (!key) return '';
  return key.length <= 8 ? '••••' : `••••${key.slice(-4)}`;
}
