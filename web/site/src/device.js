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
  /** { models: [{ id, project, name, bytes, rev, state, received, error }], bytes } */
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
 * Waits until the device holds model `id` at revision `rev` (or the fetch fails), calling
 * `progress(share)` as it arrives. Polls app/models twice a second: the state lives in the
 * app, so it survives the page being reloaded or stopped.
 */
export async function untilStored(id, rev, { progress, signal } = {}) {
  for (;;) {
    signal?.throwIfAborted();
    const { models } = await device.models();
    const model = models.find((m) => m.id === id);
    if (!model) {
      throw new Error("the app is not fetching this model");
    }
    if (model.state === "stored" && (!rev || model.rev === rev)) {
      progress?.(1);
      return model;
    }
    if (model.state === "failed") {
      throw new Error(model.error || "the model could not be fetched");
    }
    progress?.(model.bytes > 0 ? model.received / model.bytes : 0);
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}
