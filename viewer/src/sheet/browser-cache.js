/**
 * The converted models kept in the browser (IndexedDB), for the page out of
 * the app (user, 2026-12-01: "varje gång jag laddar om måste jag ladda in ny
 * IFC som tar tid"). The viewer's cache (viewer.js `cache`): `get(key)` gives
 * what `put(key, bytes)` was given - the .frag with its annotations, packed
 * as viewer.js packCache does - as a file to read in slices, `drop(key)`
 * forgets it. In the app the app keeps them (host.js createAppCache).
 *
 * Every call fails soft: no IndexedDB (a private window) is no cache.
 */

const DB = "modellvisaren-models";
const STORE = "frag";

let opening = null;
function db() {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return opening;
}

async function run(mode, work) {
  const store = (await db()).transaction(STORE, mode).objectStore(STORE);
  return new Promise((resolve, reject) => {
    const request = work(store);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export function createBrowserCache() {
  return {
    /** The model kept under `key` as `{ file }` (a Blob), or null. */
    async get(key) {
      const blob = await run("readonly", (store) => store.get(key)).catch(() => null);
      return blob instanceof Blob ? { file: blob } : null;
    },
    async put(key, bytes) {
      // Kept for good where the browser lets it: a model is worth more than what it clears first.
      navigator.storage?.persist?.().catch(() => {});
      await run("readwrite", (store) => store.put(new Blob([bytes]), key));
    },
    async has(key) {
      return (await run("readonly", (store) => store.count(key)).catch(() => 0)) > 0;
    },
    async drop(key) {
      await run("readwrite", (store) => store.delete(key)).catch(() => {});
    },
  };
}
