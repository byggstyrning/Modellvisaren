/**
 * What the page had open, kept on the device, for when iOS stops it. A phone stops a page
 * that uses too much memory, or loses its WebGL picture in the background, and the page
 * then starts over with nothing open. From this record it can:
 *
 *   - say which model was being opened when it was stopped (`loading` still set), and not
 *     open it again by itself: it is likely to stop the page again;
 *   - open again what was open, at once after a lost picture (`restore`), or on a tap.
 */

const KEY = "mv.session";

function read(storage) {
  try {
    const value = JSON.parse(storage.getItem(KEY) ?? "null");
    return value && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
}

/** The record in `storage` (localStorage; a test passes its own). */
export function createSession(storage = globalThis.localStorage) {
  const state = { open: [], loading: null, restore: false, ...read(storage) };
  const save = () => {
    try {
      storage.setItem(KEY, JSON.stringify(state));
    } catch {
      // Nothing kept: the page simply starts empty after a stop.
    }
  };

  /** How the page last ended, read once at start: { interrupted, restore, open }. */
  const start = {
    interrupted: state.loading,
    restore: state.restore ? state.open.slice() : null,
    open: state.open.slice(),
  };
  state.loading = null;
  state.restore = false;
  save();

  return {
    start,
    /** A model is about to be opened: if the page stops now, that is what it was doing. */
    loading(model) {
      state.loading = { id: model.id, project: model.project, name: model.name, bytes: model.bytes ?? null, at: Date.now() };
      save();
    },
    /** It is open (or failed cleanly): no longer the suspect. */
    settled(id) {
      if (state.loading?.id === id) {
        state.loading = null;
        save();
      }
    },
    /** What is open now, in order. */
    setOpen(models) {
      state.open = models.map((m) => ({ id: m.id, project: m.project, name: m.name }));
      save();
    },
    /** Reopen what is open at the next start, without asking (a lost picture, a language change). */
    restoreNext() {
      state.restore = true;
      save();
    },
  };
}
