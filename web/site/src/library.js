/**
 * The Modeller panel: the models on the server by project, to open one or a whole
 * project; on a computer the uploads; inside the app also what is kept on the device.
 * Everything it shows comes in through `render(state)`, and everything it does goes out
 * through the actions given to `createLibrary`.
 */

import { t, formatBytes, formatDate } from "./i18n.js";
import { h, fill, icon, ICONS } from "./ui.js";

const UPLOAD_STATES = {
  reading: () => t("Läser", "Reading"),
  converting: () => t("Bearbetar", "Processing"),
  uploading: () => t("Laddar upp", "Uploading"),
  done: () => t("Klar", "Done"),
  exists: () => t("Fanns redan på servern", "Already on the server"),
  failed: () => t("Misslyckades", "Failed"),
};

/**
 * `panel`: the <section> to draw in. `actions`: open(entry), openProject(project, entries),
 * remove(entry), upload(files, project), retry(job), clearFinished(), close(),
 * and inside the app keep(entry), forget(entry).
 */
export function createLibrary(panel, { inApp, canUpload, format, actions }) {
  const project = h("input", {
    type: "text",
    id: "upload-project",
    placeholder: t("Projekt", "Project"),
    autocomplete: "off",
    autocapitalize: "sentences",
    list: "projects",
    value: (() => {
      try {
        return localStorage.getItem("mv.project") ?? "";
      } catch {
        return "";
      }
    })(),
  });
  const projects = h("datalist", { id: "projects" });
  const files = h("input", { type: "file", multiple: true, hidden: true });
  const jobsList = h("ul", { class: "jobs" });
  const notices = h("div", { class: "notices" });
  const list = h("div", { class: "library-list" });
  const footer = h("p", { class: "library-foot muted" });

  function chosenProject() {
    const name = project.value.trim();
    try {
      localStorage.setItem("mv.project", name);
    } catch {
      // Not kept: typed again next time.
    }
    return name;
  }

  function startUpload(chosen) {
    const ifcs = [...chosen].filter((file) => /\.ifc$/i.test(file.name));
    if (ifcs.length === 0) {
      return false;
    }
    const name = chosenProject();
    if (!name) {
      project.focus();
      project.reportValidity?.();
      notices.prepend(h("p", { class: "notice warning" }, t("Skriv vilket projekt modellerna hör till först.", "Type which project the models belong to first.")));
      return false;
    }
    actions.upload(ifcs, name);
    return true;
  }

  files.addEventListener("change", () => {
    startUpload(files.files);
    files.value = "";
  });

  const upload = canUpload
    ? h("section", { class: "upload" },
      h("h3", {}, t("Ladda upp", "Upload")),
      h("p", { class: "muted" }, t(
        "Välj IFC-filer eller släpp dem här. Datorn bearbetar dem och skickar resultatet till servern; telefonen och surfplattan hämtar det sedan.",
        "Choose IFC files or drop them here. This computer processes them and sends the result to the server; the phone and tablet then fetch it.")),
      h("div", { class: "upload-row" },
        project, projects,
        h("button", { type: "button", class: "primary", onclick: () => files.click() }, icon(ICONS.upload, 18), t("Välj IFC-filer…", "Choose IFC files…")),
        files),
      matchMedia("(pointer: coarse)").matches
        ? h("p", { class: "notice warning" }, t(
          "Den här enheten bearbetar själv det du laddar upp. Stora modeller (över ett par hundra MB IFC) kräver en dator.",
          "This device processes what you upload itself. Large models (over a few hundred MB of IFC) need a computer."))
        : null,
      jobsList)
    : null;

  fill(panel,
    h("header", { class: "panel-head" },
      h("h2", {}, t("Modeller", "Models")),
      h("button", { type: "button", class: "icon-button", "aria-label": t("Stäng", "Close"), onclick: actions.close }, icon(ICONS.close))),
    h("div", { class: "panel-body" }, upload, notices, list, footer));

  if (canUpload) {
    // A drop anywhere on the panel; main.js takes drops on the rest of the page.
    panel.addEventListener("dragover", (event) => {
      event.preventDefault();
      panel.classList.add("dropping");
    });
    panel.addEventListener("dragleave", () => panel.classList.remove("dropping"));
    panel.addEventListener("drop", (event) => {
      event.preventDefault();
      panel.classList.remove("dropping");
      startUpload(event.dataTransfer?.files ?? []);
    });
  }

  function jobRow(job) {
    const share = job.state === "done" || job.state === "exists" ? 1 : job.share;
    const busy = job.state === "reading" || job.state === "converting" || job.state === "uploading";
    return h("li", { class: `job ${job.state}` },
      h("div", { class: "job-text" },
        h("span", { class: "job-name" }, `${job.project} · ${job.name}`),
        h("span", { class: "job-state" }, `${UPLOAD_STATES[job.state]?.() ?? job.state}${busy ? ` ${Math.round(share * 100)} %` : ""}`),
        job.error ? h("span", { class: "job-error" }, job.error.message ?? String(job.error)) : null),
      busy ? h("span", { class: "job-bar" }, h("span", { style: `width:${Math.round(share * 100)}%` })) : null,
      job.state === "failed" && job.bytes
        ? h("button", { type: "button", onclick: () => actions.retry(job) }, t("Försök igen", "Try again"))
        : null);
  }

  /** The badges of one model: open, older format, and inside the app where its bytes are. */
  function badges(entry, state) {
    const out = [];
    if (state.openIds.has(entry.id)) {
      out.push(h("span", { class: "badge open" }, t("Öppen", "Open")));
    }
    if (entry.format && entry.format !== format) {
      out.push(h("span", { class: "badge warning", title: entry.format }, t("Äldre format: ladda upp igen", "Older format: upload again")));
    }
    const kept = entry.device;
    if (inApp && kept) {
      if (kept.state === "downloading") {
        out.push(h("span", { class: "badge" }, `${t("Hämtar", "Fetching")} ${Math.round((kept.received / Math.max(kept.bytes, 1)) * 100)} %`));
      } else if (kept.state === "failed") {
        out.push(h("span", { class: "badge warning", title: kept.error ?? "" }, t("Hämtningen misslyckades", "Fetch failed")));
      } else if (kept.state === "stored" && entry.rev && kept.rev !== entry.rev) {
        out.push(h("span", { class: "badge" }, t("Ny version på servern", "Newer on the server")));
      } else if (kept.state === "stored") {
        out.push(h("span", { class: "badge device" }, icon(ICONS.device, 14), t("På enheten", "On the device")));
      }
    }
    if (inApp && entry.onlyOnDevice && state.source === "server") {
      out.push(h("span", { class: "badge" }, t("Bara på enheten", "Only on the device")));
    }
    return out;
  }

  function modelRow(entry, state) {
    const offlineMissing = inApp && state.source === "device" && entry.device?.state !== "stored";
    const meta = [formatBytes(entry.bytes), entry.ifcModified ? formatDate(entry.ifcModified) : ""].filter(Boolean).join(" · ");
    return h("li", { class: "model-row" },
      h("button", {
        type: "button",
        class: "model",
        disabled: offlineMissing,
        onclick: () => actions.open(entry),
      },
      h("span", { class: "model-text" },
        h("span", { class: "model-name" }, entry.name),
        h("span", { class: "model-meta" }, meta, badges(entry, state)))),
      h("button", {
        type: "button",
        class: "icon-button model-more",
        "aria-label": t("Mer", "More"),
        onclick: () => actions.more(entry),
      }, icon(inApp ? ICONS.more : ICONS.trash, 18)));
  }

  return {
    /**
     * state: { models, source ("server" | "device"), store, error, loading, openIds: Set,
     * jobs, deviceBytes }
     */
    render(state) {
      fill(projects, [...new Set(state.models.map((m) => m.project))].map((name) => h("option", { value: name })));
      if (upload) {
        fill(jobsList, state.jobs.map(jobRow));
        if (state.jobs.some((job) => job.state === "done" || job.state === "exists")) {
          jobsList.append(h("li", { class: "job-clear" }, h("button", { type: "button", onclick: actions.clearFinished }, t("Rensa klara", "Clear finished"))));
        }
      }
      const notes = [];
      if (state.error) {
        notes.push(h("p", { class: "notice error" }, `${t("Servern svarar inte", "The server does not answer")}: ${state.error}`));
      }
      if (inApp && state.source === "device") {
        notes.push(h("p", { class: "notice" }, t(
          "Servern nås inte (är Tailscale på?). Det som finns på enheten går att öppna.",
          "The server cannot be reached (is Tailscale on?). What is on the device can be opened.")));
      }
      fill(notices, notes);

      if (state.loading && state.models.length === 0) {
        fill(list, h("p", { class: "muted" }, t("Hämtar listan…", "Fetching the list…")));
      } else if (state.models.length === 0) {
        fill(list, h("p", { class: "muted empty-list" }, canUpload
          ? t("Inga modeller ännu. Ladda upp en IFC-fil ovan.", "No models yet. Upload an IFC file above.")
          : t("Inga modeller på servern ännu. Ladda upp dem från en dator: öppna samma adress i en webbläsare där.",
            "No models on the server yet. Upload them from a computer: open the same address in a browser there.")));
      } else {
        const byProject = new Map();
        for (const entry of state.models) {
          byProject.set(entry.project, [...(byProject.get(entry.project) ?? []), entry]);
        }
        fill(list, [...byProject].map(([name, entries]) => h("section", { class: "project-group" },
          h("div", { class: "project-head" },
            h("h3", { class: "project" }, name),
            entries.length > 1
              ? h("button", { type: "button", class: "project-open", onclick: () => actions.openProject(name, entries) }, t("Öppna alla", "Open all"))
              : null),
          h("ul", { class: "models" }, entries.map((entry) => modelRow(entry, state))))));
      }
      const parts = [];
      if (state.store) {
        parts.push(`${t("Servern", "Server")}: ${formatBytes(state.store.bytes)} ${t("av", "of")} ${formatBytes(state.store.limit)}`);
      }
      if (inApp && Number.isFinite(state.deviceBytes)) {
        parts.push(`${t("Enheten", "Device")}: ${formatBytes(state.deviceBytes)}`);
      }
      footer.textContent = parts.join(" · ");
    },
    /** Takes files dropped elsewhere on the page. */
    drop(chosen) {
      return startUpload(chosen);
    },
  };
}
