/**
 * Uploading from a computer: the IFC is opened in the viewer here, which converts it, and
 * the viewer hands the conversion to its cache - this one, which uploads it to the server.
 * There is no conversion code of the page's own (viewer/src/viewer.js, openNow: a cache's
 * `put` gets the packed bytes once the model is on screen).
 *
 * The cache's `get` answers with the server's copy when the server already holds this very
 * file (same project, name, size and date, converted by this viewer's format): the model is
 * then loaded from there instead of being converted again.
 *
 * `put` does not wait for the upload: the viewer goes on to the next model while this one
 * travels. Each upload is a job the library shows: reading, converting, uploading, done.
 */

import { modelReader, uploadModel } from "./api.js";

/**
 * The cache key of a file in a project: what says it is the same file, converted the same
 * way (`format`: the viewer's FORMAT).
 */
export const keyOf = (format, project, file) => `${format}|${project}|${file.name}|${file.size}|${file.lastModified}`;

/** A server entry that holds `meta`'s file, converted in `format`, or null. */
export function sameOnServer(models, meta, format) {
  return models.find((m) => m.project === meta.project && m.name === meta.name && m.ifcSize === meta.ifcSize
    && m.ifcModified === meta.ifcModified && m.format === format) ?? null;
}

/**
 * The uploads and the viewer's cache that starts them. `models()` gives the server's list
 * as last read; `changed()` is called whenever a job moves; `uploaded(entry)` when the
 * server has taken one. `upload` is api.js's uploadModel (a test passes its own).
 */
export function createUploads({ format, models, changed, uploaded, upload = uploadModel }) {
  /** By cache key: what each open said about its file. */
  const offered = new Map();
  const jobs = [];

  function startJob(meta) {
    const job = { ...meta, state: "reading", share: 0, error: null, entry: null, bytes: null };
    jobs.push(job);
    changed();
    return job;
  }

  async function send(job) {
    job.state = "uploading";
    job.share = 0;
    job.error = null;
    changed();
    try {
      job.entry = await upload({
        project: job.project,
        name: job.name,
        ifcSize: job.ifcSize,
        ifcModified: job.ifcModified,
        format,
      }, job.bytes, {
        onProgress: (share) => {
          job.share = share;
          changed();
        },
      });
      job.state = "done";
      job.bytes = null;
      uploaded(job.entry);
    } catch (error) {
      job.state = "failed";
      job.error = error;
    }
    changed();
  }

  const cache = {
    async get(key) {
      const meta = offered.get(key);
      const entry = meta && sameOnServer(models(), meta, format);
      if (!entry) {
        return null;
      }
      meta.job.state = "exists";
      meta.job.entry = entry;
      changed();
      return modelReader(entry);
    },
    async put(key, bytes) {
      const meta = offered.get(key);
      if (!meta) {
        return;
      }
      meta.job.bytes = bytes;
      // Not awaited: the viewer opens the next model while this one is sent.
      send(meta.job);
    },
    // A server copy that would not load is not deleted from here: the IFC is converted and
    // uploaded again, which replaces it.
    drop() {},
  };

  return {
    cache,
    jobs,
    /** Registers a file about to be opened for upload; returns its job and its cache key. */
    offer(project, file) {
      const meta = { project, name: file.name, ifcSize: file.size, ifcModified: file.lastModified };
      const key = keyOf(format, project, file);
      const job = startJob(meta);
      offered.set(key, { ...meta, job });
      return { job, key };
    },
    /** The viewer's progress for that open: reading the file, then converting it. */
    progress(job, share) {
      if (job.state === "reading" || job.state === "converting") {
        job.state = share < 1 / 3 ? "reading" : "converting";
        job.share = share;
        changed();
      }
    },
    failed(job, error) {
      job.state = "failed";
      job.error = error;
      changed();
    },
    retry(job) {
      if (job.state === "failed" && job.bytes) {
        send(job);
      }
    },
    /** Forgets the jobs that are over. */
    clearFinished() {
      for (let i = jobs.length - 1; i >= 0; i--) {
        if (jobs[i].state === "done" || jobs[i].state === "exists" || (jobs[i].state === "failed" && !jobs[i].bytes)) {
          jobs.splice(i, 1);
        }
      }
      changed();
    },
  };
}
