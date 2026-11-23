/**
 * The self-test (diag.html): what this device and its browser can do with the viewer,
 * run step by step on the page, and sent to the server (api/diag) so the results can be
 * read there - on a phone there is no console to look at.
 *
 * It needs nothing on the server but the site: the model it opens is the viewer's own
 * small test model (viewer/test/fixtures/canary.ifc, copied in by web/build.mjs),
 * converted here and opened again from its conversion, the way a phone opens a model
 * from the server. Inside the iPhone app it also reports the app's status and log.
 */

import { createViewer, FORMAT } from "../lib/index.js";
import { environment, detectApp } from "./env.js";
import { listModels, modelReader, health, postDiag } from "./api.js";
import { lang, t, formatBytes } from "./i18n.js";
import { h, fill } from "./ui.js";

const ASSETS = new URL("../lib/assets/", import.meta.url).href;
const CANARY = new URL("../diag/canary.ifc", import.meta.url).href;
const WALL = "1Canary0000000000000WA";
const STEP_LIMIT_MS = 60000;

const list = document.getElementById("results");
const status = document.getElementById("status");
const errors = [];
addEventListener("error", (event) => errors.push(String(event.error?.stack ?? event.message).slice(0, 2000)));
addEventListener("unhandledrejection", (event) => errors.push(String(event.reason?.stack ?? event.reason).slice(0, 2000)));

/** Runs `work`, at most STEP_LIMIT_MS, and lists how it went. */
async function step(results, name, work) {
  const row = h("li", { class: "running" }, h("span", { class: "mark" }, "…"), h("span", { class: "name" }, name), h("span", { class: "detail" }));
  list.append(row);
  const started = performance.now();
  let result;
  try {
    const detail = await Promise.race([
      work(),
      new Promise((_, reject) => setTimeout(() => reject(new Error(t(`inget svar på ${STEP_LIMIT_MS / 1000} s`, `no answer in ${STEP_LIMIT_MS / 1000} s`))), STEP_LIMIT_MS)),
    ]);
    result = { name, ok: true, ms: Math.round(performance.now() - started), detail: detail ?? "" };
  } catch (error) {
    result = { name, ok: false, ms: Math.round(performance.now() - started), detail: String(error?.message ?? error), stack: String(error?.stack ?? "").slice(0, 2000) };
  }
  results.push(result);
  row.className = result.ok ? "ok" : "failed";
  row.querySelector(".mark").textContent = result.ok ? "✓" : "✗";
  row.querySelector(".detail").textContent = `${typeof result.detail === "string" ? result.detail : JSON.stringify(result.detail)} · ${result.ms} ms`;
  return result;
}

const expect = (condition, message) => {
  if (!condition) {
    throw new Error(message);
  }
};

function workerAnswer(worker) {
  return new Promise((resolve, reject) => {
    worker.onmessage = (event) => {
      worker.terminate();
      resolve(event.data);
    };
    worker.onerror = (event) => {
      worker.terminate();
      reject(new Error(event.message || "the worker failed to start"));
    };
    worker.postMessage("ping");
  });
}

/**
 * The next frame the viewer draws, copied while it is still there: the canvas keeps its
 * picture only until the browser shows it, so the copy is made in the same task as the
 * drawing. Resolves to `{ jpeg, drawn }`: drawn is the share of pixels the frame painted.
 */
function captureFrame(viewer) {
  return new Promise((resolve, reject) => {
    const engine = viewer.debug.engine;
    const timer = setTimeout(() => reject(new Error("no frame was drawn")), 10000);
    const stop = engine.onBeforeFrame(() => {
      stop();
      queueMicrotask(() => {
        clearTimeout(timer);
        try {
          const source = viewer.canvas;
          const scale = Math.min(1, 480 / source.width);
          const width = Math.max(1, Math.round(source.width * scale));
          const height = Math.max(1, Math.round(source.height * scale));
          const raw = document.createElement("canvas");
          raw.width = width;
          raw.height = height;
          const rawContext = raw.getContext("2d");
          rawContext.drawImage(source, 0, 0, width, height);
          const pixels = rawContext.getImageData(0, 0, width, height).data;
          let painted = 0;
          for (let i = 3; i < pixels.length; i += 4) {
            if (pixels[i] > 0) {
              painted++;
            }
          }
          const shown = document.createElement("canvas");
          shown.width = width;
          shown.height = height;
          const context = shown.getContext("2d");
          context.fillStyle = "#202020";
          context.fillRect(0, 0, width, height);
          context.drawImage(raw, 0, 0);
          resolve({ jpeg: shown.toDataURL("image/jpeg", 0.75), drawn: painted / (width * height) });
        } catch (error) {
          reject(error);
        }
      });
    });
    engine.requestRender();
  });
}

async function run() {
  const results = [];
  fill(list);
  errors.length = 0;
  status.textContent = t("Kör…", "Running…");
  const app = await detectApp();
  const report = {
    kind: "self-test",
    at: new Date().toISOString(),
    site: document.documentElement.dataset.version,
    format: FORMAT,
    lang,
    env: environment(),
    app,
    results,
    errors,
  };

  await step(results, t("Säker kontext", "Secure context"), async () => {
    expect(window.isSecureContext, `${location.protocol} is not a secure context`);
    return location.protocol;
  });

  await step(results, "WebGL2", async () => {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2");
    expect(gl, "no WebGL2 context");
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    const detail = {
      renderer: info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
      vendor: info ? gl.getParameter(info.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
      maxTexture: gl.getParameter(gl.MAX_TEXTURE_SIZE),
      maxRenderbuffer: gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),
      samples: gl.getParameter(gl.MAX_SAMPLES),
      extensions: gl.getSupportedExtensions()?.length ?? 0,
    };
    report.webgl = detail;
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return `${detail.renderer} · ${t("textur", "texture")} ${detail.maxTexture}`;
  });

  await step(results, t("WebAssembly från adressen (web-ifc)", "WebAssembly streamed (web-ifc)"), async () => {
    const response = await fetch(new URL("web-ifc.wasm", ASSETS));
    expect(response.ok, `${response.status} for web-ifc.wasm`);
    const type = response.headers.get("Content-Type");
    const module = await WebAssembly.compileStreaming(response);
    return `${type}, ${WebAssembly.Module.imports(module).length} imports`;
  });

  await step(results, t("Worker (klassisk, importScripts)", "Worker (classic, importScripts)"), async () => {
    const answer = await workerAnswer(new Worker(new URL("./diag/classic.js", import.meta.url)));
    expect(answer.ok && answer.helper, `answered ${JSON.stringify(answer)}`);
    return t("svarar", "answers");
  });

  await step(results, t("Worker (modul, import)", "Worker (module, import)"), async () => {
    const answer = await workerAnswer(new Worker(new URL("./diag/module.mjs", import.meta.url), { type: "module" }));
    expect(answer.ok && answer.helper, `answered ${JSON.stringify(answer)}`);
    return t("svarar", "answers");
  });

  await step(results, t("Worker från blob:", "Worker from blob:"), async () => {
    const url = URL.createObjectURL(new Blob(["onmessage = (e) => postMessage({ ok: true, echo: e.data, helper: true })"], { type: "text/javascript" }));
    try {
      const answer = await workerAnswer(new Worker(url));
      expect(answer.ok, `answered ${JSON.stringify(answer)}`);
      return t("svarar", "answers");
    } finally {
      URL.revokeObjectURL(url);
    }
  });

  let serverModels = [];
  await step(results, t("Servern", "The server"), async () => {
    const started = performance.now();
    const alive = await health({ timeout: 8000 });
    const ping = Math.round(performance.now() - started);
    const listed = await listModels({ timeout: 8000 });
    serverModels = listed.models;
    report.server = { version: alive.version, models: listed.models.length, source: listed.source, pingMs: ping };
    if (listed.models.length > 0) {
      const first = listed.models[0];
      const length = Math.min(1024 * 1024, first.bytes);
      const begun = performance.now();
      const bytes = await modelReader(first).read(0, length);
      const ms = performance.now() - begun;
      expect(bytes.byteLength === length, `${bytes.byteLength} of ${length} bytes`);
      report.server.sliceMBps = Math.round((length / (1024 * 1024)) / (ms / 1000) * 10) / 10;
    }
    return `${alive.version} · ${listed.models.length} ${t("modeller", "models")} · ${ping} ms${report.server.sliceMBps ? ` · ${report.server.sliceMBps} MB/s` : ""}`;
  });

  // The viewer, on its own test model: converted here, then opened again from its conversion.
  const box = document.getElementById("view");
  let viewer = null;
  let converted = null;
  const cache = {
    get: async () => null,
    put: async (key, bytes) => {
      converted = bytes.slice();
    },
  };
  await step(results, t("Visaren startar", "The viewer starts"), async () => {
    viewer = createViewer(box, { assets: ASSETS, lang, theme: "dark", cache, progress: false });
    viewer.on("failed", ({ message }) => errors.push(`viewer: ${message}`));
    await viewer.ready;
    return viewer.format;
  });
  if (viewer) {
    await step(results, t("Konverterar en IFC här", "Converts an IFC here"), async () => {
      const opened = await viewer.open({ name: "canary.ifc", url: CANARY, cacheKey: `${FORMAT}|diag` });
      expect(opened?.from === "ifc", `opened from ${opened?.from}`);
      expect(converted?.byteLength > 0, "nothing was handed to the cache");
      return `${formatBytes(converted.byteLength)} ${t("konverterat", "converted")}`;
    });
    await step(results, t("Väljer ett element", "Selects an element"), async () => {
      const item = await viewer.selectGuid(WALL);
      expect(item?.name === "Wall A", `picked ${item?.name}`);
      await viewer.clearSelection();
      return `${item.name}: ${item.groups.length} ${t("grupper", "groups")}`;
    });
    await step(results, t("Öppnar en konverterad modell", "Opens a converted model"), async () => {
      expect(converted, "no conversion to open");
      await viewer.close();
      const opened = await viewer.open({ id: "again", name: "canary.ifc", fragments: { bytes: converted } });
      expect(opened?.from === "fragments", `opened from ${opened?.from}`);
      // The annotations come from the bundle's tail, not from the .frag (BESLUT 16).
      const annotations = viewer.debug.annotations?.annotations?.length ?? 0;
      expect(annotations === 1, `${annotations} annotations, expected the model's 1`);
      return `${viewer.getClasses().map((c) => c.name).join(", ")} + ${annotations} IfcAnnotation`;
    });
    await step(results, t("Snitt (box)", "Section (box)"), async () => {
      expect(await viewer.sectionBox([WALL]), "sectionBox found nothing");
      expect(viewer.sectionBoxOn, "the box is not on");
      viewer.clearSectionBox();
      return t("på och av", "on and off");
    });
    await step(results, t("Lager", "Layers"), async () => {
      const [model] = viewer.getModels();
      viewer.setModelVisible(model.id, false);
      const hidden = viewer.getModels()[0].shown === false;
      viewer.setModelVisible(model.id, true);
      expect(hidden && viewer.getModels()[0].shown, "hide and show did not hold");
      return t("dold och visad", "hidden and shown");
    });
    await step(results, t("Titta runt", "Look around"), async () => {
      expect((await viewer.setNavigationMode("look")) === "look", "did not enter look");
      expect((await viewer.setNavigationMode("orbit")) === "orbit", "did not leave look");
      return t("in och ut", "in and out");
    });
    await step(results, t("Bild av modellen", "Picture of the model"), async () => {
      viewer.fit();
      await new Promise((resolve) => setTimeout(resolve, 600));
      const { jpeg, drawn } = await captureFrame(viewer);
      report.picture = jpeg;
      report.renderStats = viewer.debug.engine.renderStats?.() ?? null;
      fill(document.getElementById("picture"), h("img", { src: jpeg, alt: "" }));
      expect(drawn > 0.01, `only ${(drawn * 100).toFixed(1)} % of the frame was drawn`);
      return `${(drawn * 100).toFixed(0)} % ${t("ritat", "drawn")}`;
    });
  }

  if (app) {
    report.appLog = await fetch("app/log", { cache: "no-store" }).then((r) => (r.ok ? r.text() : null)).catch(() => null);
  }
  await send(report);
  offerServerModel(serverModels, viewer, report);
}

async function send(report) {
  const failed = report.results.filter((r) => !r.ok).length;
  try {
    const id = await postDiag(report);
    status.textContent = `${failed === 0 ? t("Allt gick bra.", "All passed.") : t(`${failed} steg misslyckades.`, `${failed} steps failed.`)} ${t("Skickat till servern", "Sent to the server")} (${id}).`;
  } catch (error) {
    status.textContent = `${t("Kunde inte skicka till servern", "Could not send to the server")}: ${error.message}`;
  }
}

/** Times opening a model from the server, the way the phone will (a separate report). */
function offerServerModel(models, viewer, base) {
  const area = document.getElementById("server-model");
  if (!viewer || models.length === 0) {
    fill(area);
    return;
  }
  const select = h("select", {}, models.map((m) => h("option", { value: m.id }, `${m.project} · ${m.name} (${formatBytes(m.bytes)})`)));
  const result = h("p", { class: "detail" });
  const button = h("button", {
    type: "button",
    onclick: async () => {
      const entry = models.find((m) => m.id === select.value);
      button.disabled = true;
      result.textContent = t("Öppnar…", "Opening…");
      const started = performance.now();
      const report = { kind: "server-model", at: new Date().toISOString(), site: base.site, env: base.env, app: base.app, model: { name: entry.name, bytes: entry.bytes, format: entry.format }, errors };
      try {
        await viewer.close();
        const opened = await viewer.open({ id: entry.id, name: entry.name, slice: 8 * 1024 * 1024, fragments: modelReader(entry) });
        report.ms = Math.round(performance.now() - started);
        report.from = opened?.from;
        report.classes = viewer.getClasses().length;
        viewer.fit();
        await new Promise((resolve) => setTimeout(resolve, 800));
        const { jpeg, drawn } = await captureFrame(viewer);
        report.picture = jpeg;
        report.drawn = drawn;
        fill(document.getElementById("picture"), h("img", { src: jpeg, alt: "" }));
        result.textContent = `${t("Öppnad på", "Opened in")} ${(report.ms / 1000).toFixed(1)} s, ${report.classes} ${t("klasser", "classes")}.`;
      } catch (error) {
        report.error = String(error?.stack ?? error).slice(0, 2000);
        result.textContent = `${t("Misslyckades", "Failed")}: ${error.message}`;
      }
      await postDiag(report).catch(() => {});
      button.disabled = false;
    },
  }, t("Öppna och mät", "Open and time"));
  fill(area, h("h2", {}, t("En modell från servern", "A model from the server")), select, button, result);
}

document.title = `Modellvisaren · ${t("Självtest", "Self-test")}`;
document.querySelector(".page-head h1").textContent = t("Självtest", "Self-test");
document.querySelector(".intro").textContent = t(
  "Vad den här enheten klarar av med visaren. Resultatet skickas till servern.",
  "What this device can do with the viewer. The result is sent to the server.");
const again = document.getElementById("again");
again.textContent = t("Kör igen", "Run again");
again.addEventListener("click", () => location.reload());
run().catch((error) => {
  status.textContent = `${t("Självtestet stannade", "The self-test stopped")}: ${error.message}`;
});
