/**
 * Inside the iPhone app: what the app keeps on the device, through its own addresses
 * (app/..., answered by the app's native layer, ios/Modellvisaren.swiftpm/Core/Router.swift).
 * In a browser there is no device side and this is not used.
 */

async function call(path, options = {}) {
  const response = await fetch(path, { cache: "no-store", headers: { Accept: "application/json" }, ...options });
  if (!response.ok) {
    let message = `${response.status}`;
    try {
      message = (await response.json()).message ?? message;
    } catch {
      // The status says it.
    }
    throw new Error(message);
  }
  return response.status === 204 ? null : response.json();
}

export const device = {
  /** { models: [{ id, project, name, stored, storedBytes, fetching, received, bytes, error }], bytes } */
  models: () => call("app/models"),
  /** Starts fetching a model from the server to the device (the app keeps the list it last read). */
  download: (id) => call(`app/models/${id}/download`, { method: "POST" }),
  cancel: (id) => call(`app/models/${id}/cancel`, { method: "POST" }),
  /** Removes the device's copy (the server's stays). */
  remove: (id) => call(`app/models/${id}/delete`, { method: "POST" }),
  removeAll: () => call("app/models/delete-all", { method: "POST" }),
  status: () => call("app/status"),
  /** Sets the server's address; resolves to the address as the app keeps it. */
  setServer: (address) => call(`app/settings?server=${encodeURIComponent(address)}`),
  /** Asks the app to look for a newer version of the site now. */
  checkSite: () => call("app/site/refresh", { method: "POST" }),
};

/**
 * Waits until the device holds model `id` at revision `rev`, calling `progress(share)` as it
 * arrives; throws when the fetch stops. Polls app/models twice a second: the fetch is the
 * app's, so it goes on and is found again after the page is reloaded or stopped.
 *
 * A row of app/models: { id, project, name, stored, storedBytes, fetching, received, bytes, error }
 * - `stored` the revision kept on the device (or null), `fetching` the one on its way.
 */
export async function untilStored(id, rev, { progress, signal } = {}) {
  for (;;) {
    signal?.throwIfAborted();
    const { models } = await device.models();
    const model = models.find((m) => m.id === id);
    if (model?.stored && (!rev || model.stored === rev) && !model.fetching) {
      progress?.(1);
      return model;
    }
    // An error means the fetch stopped (its part is kept, so asking again goes on from there).
    if (!model || model.error) {
      throw new Error(model?.error || "the app is not fetching this model");
    }
    progress?.(model.bytes > 0 ? model.received / model.bytes : 0);
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}
