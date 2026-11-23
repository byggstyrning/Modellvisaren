/**
 * The server's API (web/server/server.mjs), as the pages use it. Every address is
 * relative: in a browser it reaches the server, inside the iPhone app the app's native
 * layer answers it (from the device, or by asking the server itself).
 */

export const MiB = 1024 * 1024;
/** Bytes per upload slice: small enough to retry cheaply over a phone's link. */
export const UPLOAD_SLICE = 8 * MiB;

export class ApiError extends Error {
  constructor(status, body, fallback) {
    super(body?.message || fallback || `${status}`);
    this.status = status;
    this.code = body?.error ?? null;
    this.body = body ?? null;
  }
}

async function failure(response) {
  let body = null;
  try {
    body = await response.json();
  } catch {
    // Not JSON: the status says it.
  }
  return new ApiError(response.status, body, `${response.status} ${response.statusText}`);
}

async function json(path, { timeout = 15000, ...options } = {}) {
  const response = await fetch(path, { cache: "no-store", signal: AbortSignal.timeout(timeout), ...options });
  if (!response.ok) {
    throw await failure(response);
  }
  return response.status === 204 ? null : response.json();
}

/** `{ ok, version, models, bytes, ... }` */
export const health = (options) => json("api/health", options);

/**
 * `{ models, store, source }`. Each model: id, project, name, bytes, rev, ifcSize,
 * ifcModified, format, uploaded; inside the app also `device` (what is on the phone).
 * `source` is "server", or "device" when the app answered without the server.
 */
export async function listModels(options) {
  const response = await fetch("api/models", { cache: "no-store", signal: AbortSignal.timeout(options?.timeout ?? 15000) });
  if (!response.ok) {
    throw await failure(response);
  }
  const body = await response.json();
  return { ...body, source: response.headers.get("X-MV-Source") ?? "server" };
}

/**
 * A model's bytes as the viewer reads a source: `{ size, read(offset, length) }`. The
 * revision is named, so a model replaced on the server while it is read fails cleanly
 * (412) instead of mixing two revisions.
 */
export function modelReader(entry) {
  return {
    size: entry.bytes,
    async read(offset, length) {
      const response = await fetch(`api/models/${entry.id}?offset=${offset}&length=${length}&rev=${entry.rev}`);
      if (!response.ok) {
        throw await failure(response);
      }
      return new Uint8Array(await response.arrayBuffer());
    },
  };
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Uploads a converted model in slices. `meta`: project, name, ifcSize, ifcModified, format.
 * A slice that fails on the way (the network, the server restarting) is sent again, up to
 * four times; a refusal (full, too large, not a bundle) is not. Resolves to the entry.
 */
export async function uploadModel(meta, bytes, { onProgress, signal } = {}) {
  let id = null;
  let upload = null;
  let offset = 0;
  onProgress?.(0);
  while (offset < bytes.byteLength) {
    const end = Math.min(offset + UPLOAD_SLICE, bytes.byteLength);
    const query = offset === 0
      ? new URLSearchParams({ ...meta, total: bytes.byteLength, offset: 0 })
      : new URLSearchParams({ id, upload, offset });
    let answer = null;
    for (let attempt = 0; ; attempt++) {
      signal?.throwIfAborted();
      try {
        const response = await fetch(`api/models/upload?${query}`, {
          method: "POST",
          headers: { "Content-Type": "application/octet-stream" },
          body: bytes.subarray(offset, end),
          signal,
        });
        if (response.ok) {
          answer = await response.json();
          break;
        }
        const error = await failure(response);
        if (error.code === "out-of-order" && Number.isFinite(error.body?.received)) {
          // The server has a different amount than this side thinks: go on from there.
          answer = { id, upload, received: error.body.received };
          break;
        }
        if (response.status < 500 || attempt >= 4) {
          throw error;
        }
      } catch (error) {
        if (error instanceof ApiError || signal?.aborted || attempt >= 4) {
          throw error;
        }
      }
      await pause(500 * 2 ** attempt);
    }
    if (answer.model) {
      onProgress?.(1);
      return answer.model;
    }
    id = answer.id ?? id;
    upload = answer.upload ?? upload;
    offset = answer.received;
    onProgress?.(offset / bytes.byteLength);
  }
  throw new Error("the upload ended without the server taking the model");
}

export const deleteModel = (id) => json(`api/models/${id}`, { method: "DELETE" });

/** Sends a report (the self-test's, an error's) to the server; the id it was kept under. */
export async function postDiag(report) {
  const answer = await json("api/diag", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(report),
    timeout: 30000,
  });
  return answer?.id ?? null;
}
