/**
 * The canary checks: the BUILT viewer, in a real browser, on a real IFC.
 *
 * The unit tests (test/*.test.mjs) check our own arithmetic. These check the
 * places where the viewer leans on That Open, three.js and web-ifc behaving a
 * particular way - the workarounds written down in UPGRADING.md. Each check is
 * named after the one it guards, so after an upgrade a failure says which
 * assumption broke rather than "the viewer is broken".
 *
 *   npm run build && npm run canary            (or: npm run canary -- --headed)
 *
 * Runs the installed Microsoft Edge through playwright-core (no browser is
 * downloaded) against the bench (harness.mjs) serving test/fixtures/canary.ifc,
 * a hand-written IFC4 of two walls, a slab, a room, a wall type, property and
 * quantity sets and an IfcAnnotation. Exits 1 when a check fails.
 *
 * The lib-* checks do the same for the LIBRARY (dist/lib, what other apps
 * install): test/canary/library.html is a host page with two viewers on it.
 */

import { chromium } from "playwright-core";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";
import { startBench } from "../../harness.mjs";
import { unzip } from "../unzip.mjs";
import { asApp } from "./as-app.mjs";
import { readMall } from "../../src/sheet/mall.js";

const here = dirname(fileURLToPath(import.meta.url));
const FIXTURE = join(here, "..", "fixtures", "canary.ifc");
/** A hand-made sheet that draws the fixture's walls under their Tags (test/fixtures/make-sheet.mjs). */
const SHEET = join(here, "..", "fixtures", "canary-sheet.pdf");
/** A made-up scan of the fixture, in its coordinates (test/fixtures/make-cloud.mjs). */
const CLOUD = join(here, "..", "fixtures", "canary-cloud.mvpc");
const NAME = "canary.ifc";
/** Three storeys of three see-through IfcSpatialZone takt zones over a slab each (IFC4, made with ifcopenshell.api). */
const ZONES = join(here, "..", "fixtures", "canary-zones.ifc");
const ZONES_NAME = "canary-zones.ifc";
/** A radial IFC4 grid (test/fixtures/make-grids.mjs): grids-drawn. */
const GRIDS = join(here, "..", "fixtures", "grids-ifc4.ifc");
const GRIDS_NAME = "grids-ifc4.ifc";
/** IFC4 with textures stored the standard way (test/fixtures/make-textures.py): textures-drawn. */
const TEXTURES = join(here, "..", "fixtures", "textures-ifc4.ifc");
const TEXTURES_NAME = "textures-ifc4.ifc";
const headed = process.argv.includes("--headed");

// The fixture in the viewer's frame (metres, Y up, IFC Y -> -Z): wall A runs
// along X at z 0..-0.2, 3 m high; the slab's top is y 0; the room is 2.8 m
// high; the annotation lies at (5, 3.5, -3).
const WALL_A_FRONT = { eye: [5, 1.5, 10], target: [5, 1.5, 0] };
const ROOM_FROM_ABOVE = { eye: [8, 20, -4.99], target: [8, 0, -5] };
const WALL_A_FROM_ABOVE = { eye: [5, 20, -0.09], target: [5, 0, -0.1] };

const results = [];

/** A check that hangs fails by name, instead of holding up a release for as long as nobody looks (a run stood for 46 min). */
const CHECK_LIMIT_MS = 120000;

async function check(name, guards, body) {
  const started = Date.now();
  let timer;
  try {
    const detail = await Promise.race([
      body(),
      new Promise((_, stop) => {
        timer = setTimeout(() => stop(new Error(`no answer in ${CHECK_LIMIT_MS / 1000} s`)), CHECK_LIMIT_MS);
      }),
    ]);
    clearTimeout(timer);
    results.push({ name, ok: true, detail: detail ?? "", ms: Date.now() - started });
  } catch (error) {
    clearTimeout(timer);
    results.push({ name, ok: false, detail: String(error?.message ?? error), guards, ms: Date.now() - started });
  }
  // Progress as it goes (stderr): the summary comes only at the end, and a run that stalls between checks said nothing.
  const last = results.at(-1);
  process.stderr.write(`${last.ok ? "ok  " : "FAIL"} ${name} (${(last.ms / 1000).toFixed(1)} s)\n`);
}

function expect(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

const LIB = join(here, "..", "..", "dist", "lib");
const bench = await startBench({
  models: [FIXTURE, SHEET, CLOUD, ZONES, GRIDS, TEXTURES],
  port: 0,
  mounts: { "/lib/": LIB, "/fixtures/": join(here, "..", "fixtures"), "/lib-test/": here },
});
const origin = new URL(bench.url(null)).origin;
const browser = await chromium.launch({
  channel: "msedge",
  headless: !headed,
  // WebGL without a GPU: headless Edge falls back to SwiftShader only when allowed.
  args: ["--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});

/** A fresh page on the bench, with what it says and fetches recorded. */
async function newPage({ url = bench.url(NAME), before } = {}) {
  const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
  const record = { errors: [], offsite: [] };
  // With where it came from: an error after a destroy() is otherwise a riddle.
  page.on("pageerror", (error) => {
    const where = String(error.stack ?? "").split("\n").slice(1, 4).map((line) => line.trim()).join(" | ");
    record.errors.push(where ? `${error} @ ${where}` : String(error));
  });
  page.on("console", (message) => {
    // A request the checks make fail on purpose (lib-fragments-fallback) is not an error.
    if (message.type() === "error" && !/no-such\.frag|no-such-image\.png/.test(message.location()?.url ?? "")) {
      record.errors.push(message.text());
    }
  });
  await page.route("**/*", (route) => {
    const asked = new URL(route.request().url());
    if (asked.origin !== origin && asked.protocol !== "blob:" && asked.protocol !== "data:") {
      record.offsite.push(asked.href);
      return route.abort();
    }
    return route.continue();
  });
  if (before) {
    await page.addInitScript(before);
  }
  await page.goto(url);
  return { page, record };
}

/** Waits for `stage` (or a failure), at most `ms`. */
async function until(page, stage, ms = 60000) {
  await page.waitForFunction((s) => window.bench?.stage === s
    || window.bench?.sent.some((m) => m.type === "failed"), stage, { timeout: ms });
  const failed = await page.evaluate(() => window.bench.sent.filter((m) => m.type === "failed"));
  expect(failed.length === 0, `the page failed: ${failed.map((m) => m.message).join("; ")}`);
}

/** Lets the render loop and the camera settle. */
const settle = (page, ms = 300) => page.evaluate((wait) => new Promise((done) => {
  requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, wait)));
}), ms);

/** The pixels of a PNG (8-bit RGB or RGBA, not interlaced): `{ width, height, channels, data }`. */
function decodePng(png) {
  let at = 8;
  let width = 0;
  let height = 0;
  let channels = 0;
  const idat = [];
  while (at < png.length) {
    const length = png.readUInt32BE(at);
    const type = png.toString("latin1", at + 4, at + 8);
    const body = png.subarray(at + 8, at + 8 + length);
    if (type === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      channels = { 2: 3, 6: 4 }[body[9]];
      if (body[8] !== 8 || !channels || body[12] !== 0) {
        throw new Error("only 8-bit RGB(A) PNGs, not interlaced");
      }
    } else if (type === "IDAT") {
      idat.push(body);
    }
    at += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const data = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? data[y * stride + x - channels] : 0;
      const b = y > 0 ? data[(y - 1) * stride + x] : 0;
      const c = x >= channels && y > 0 ? data[(y - 1) * stride + x - channels] : 0;
      const p = a + b - c;
      const paeth = Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c)
        ? a : Math.abs(p - b) <= Math.abs(p - c) ? b : c;
      const predict = [0, a, b, (a + b) >> 1, paeth][filter];
      data[y * stride + x] = (line[x] + predict) & 255;
    }
  }
  return { width, height, channels, data };
}

/**
 * Waits until the point clouds have nothing left to load for the view as it is: a frame drawn
 * AFTER this was asked wants no node, holds none waiting to be attached and has no read on its
 * way. A scan streams in coarse to fine and its coarse points are drawn larger, so a picture
 * taken on the way is another one: the canary scan's wall is 84 654 red pixels with 1 of its 15
 * nodes, 79 070 with 3 and 53 589 with all. A fixed wait measured the second now and then
 * (cloud-alone-cut, 2026-12-25). Throws after 30 s, saying what is still missing.
 */
async function cloudsLoaded(page) {
  const left = await page.evaluate(async () => {
    const { engine, pointClouds } = window.bench;
    const nextFrame = () => new Promise((done) => requestAnimationFrame(done));
    const until = performance.now() + 30000;
    for (;;) {
      // The stats are the last drawn frame's, and frames are drawn on demand: ask for one of our own.
      const drawn = engine.renderStats().frames;
      engine.requestRender();
      while (engine.renderStats().frames === drawn && performance.now() < until) {
        await nextFrame();
      }
      const { wanted, arrived, inFlight, resting, shown } = pointClouds.stats;
      if (engine.renderStats().frames !== drawn && resting && wanted === 0 && arrived === 0 && inFlight === 0) {
        return null;
      }
      if (performance.now() >= until) {
        return `${shown} nodes shown, ${wanted} wanted, ${inFlight} reads on their way, ${arrived} not attached, resting ${resting}`;
      }
      await nextFrame();
    }
  });
  expect(left === null, `the point cloud was not loaded in 30 s: ${left}`);
}

/** How many pixels of the view are the canary scan's wall red (make-cloud.mjs: 230, 30, 30), as drawn on screen. */
async function redPixels(page) {
  // The cut's gizmo is drawn in the accent, a red too: the overlay is left out of the count (the
  // accent buttons over the canvas still give a few anti-aliased pixels: the checks allow 1 %).
  await page.evaluate(() => {
    window.bench.engine.overlay.visible = false;
    window.bench.engine.requestRender();
  });
  await cloudsLoaded(page);
  await settle(page, 400);
  const png = await page.locator(".mv-stage canvas").screenshot();
  await page.evaluate(() => {
    window.bench.engine.overlay.visible = true;
    window.bench.engine.requestRender();
  });
  const { data, channels } = decodePng(png);
  let red = 0;
  for (let i = 0; i < data.length; i += channels) {
    if (data[i] > 150 && data[i + 1] < 90 && data[i + 2] < 90) {
      red++;
    }
  }
  return red;
}

/**
 * Looks from `eye` at `target`, presses "Klicka yta" and clicks the middle of
 * the view: the face cut that click laid (the plane's normal and constant), what
 * was hit, and the fit a scan's point got (bench.lastScanFit) when that was it.
 */
async function faceCutAtCentre(page, { eye, target }) {
  await page.evaluate(([e, t]) => window.bench.lookAt(e, t), [eye, target]);
  await settle(page);
  await page.evaluate(() => {
    window.bench.lastScanFit = null;
    window.bench.section.choose("face");
  });
  expect(await page.evaluate(() => window.bench.section.armed), "Klicka yta did not arm");
  const box = await page.locator(".mv-stage canvas").boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForFunction(() => window.bench.section.mode === "face", null, { timeout: 10000 });
  return page.evaluate(() => ({
    normal: window.bench.section.plane.normal.toArray(),
    constant: window.bench.section.plane.constant,
    fit: window.bench.lastScanFit,
    hit: window.bench.lastHit,
  }));
}

/**
 * How many of the cut's planes reach the first point cloud's shader, once a frame has
 * brought them there. The uniform is set only in the frame's onBeforeFrame (viewer.js,
 * clouds.frame), and frames are drawn on demand, so right after a cut changes the
 * uniform still holds the last frame's count: read at once it said "0 planes" or
 * "1 planes" now and then (a release stopped on it, 2026-11-20). Waits up to 5 s for
 * `expected`, then gives whatever is there, so a cut that never reaches the shader
 * still fails the check.
 */
async function planesInShader(page, expected) {
  const count = () => [...window.bench.pointClouds.clouds.values()][0].material.uniforms.planeCount.value;
  await page.waitForFunction(`(${count})() === ${expected}`, null, { timeout: 5000 }).catch(() => {});
  return page.evaluate(count);
}

/** Moves the section's slider to `value` (0..1000 along the cut's range); the cut's offset then. */
const slide = (page, value) => page.evaluate((v) => {
  const slider = document.querySelector("[data-mv='section-slider']");
  slider.value = String(v);
  slider.dispatchEvent(new Event("input"));
  return window.bench.section.offset;
}, value);

/** Looks from `eye` at `target` and clicks the middle of the view; the `select` it causes. */
async function clickCentre(page, { eye, target }) {
  await page.evaluate(([e, t]) => window.bench.lookAt(e, t), [eye, target]);
  await settle(page);
  const before = await page.evaluate(() => window.bench.sent.length);
  const box = await page.locator(".mv-stage canvas").boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForFunction((n) => window.bench.sent.slice(n).some((m) => m.type === "select"), before, { timeout: 10000 });
  return page.evaluate((n) => ({
    item: window.bench.sent.slice(n).filter((m) => m.type === "select").pop().item,
    hit: window.bench.lastHit,
  }), before);
}

/**
 * Presses, drags (left and right), right-clicks and turns the wheel with the REAL
 * mouse on each of `spots` - overlay UI over the 3D view - and returns what of
 * that reached the view: a pick (the viewer's `lastHit` written), a camera move
 * (the eye or its turn), the viewer's right-click menu. `debugOf` is the page's
 * expression for the viewer's debug object (`window.bench`, a library viewer's
 * `.debug`). A spot is `{ name, selector, actions? }`; the default is every action.
 * Operan's room-compare page let a click on its Layers panel pick the element
 * behind it and a drag there orbit (2026-12-18); this is the guard for ours.
 */
async function throughPanels(page, debugOf, spots) {
  const UNTOUCHED = "untouched";
  const state = () => page.evaluate(`(() => {
    const d = ${debugOf};
    return { eye: d.engine.camera.position.toArray(), turn: d.engine.camera.quaternion.toArray(),
      picked: d.lastHit !== "${UNTOUCHED}", menu: Boolean(d.menu?.open) };
  })()`);
  const reached = [];
  for (const { name, selector, actions = ["click", "drag", "rdrag", "right", "wheel"] } of spots) {
    const box = await page.locator(selector).first().boundingBox();
    expect(box && box.width > 0, `${name} (${selector}) is not on screen`);
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    const run = {
      click: () => page.mouse.click(x, y),
      right: () => page.mouse.click(x, y, { button: "right" }),
      drag: async () => {
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + 25, y + 8, { steps: 8 });
        await page.mouse.up();
      },
      rdrag: async () => {
        await page.mouse.move(x, y);
        await page.mouse.down({ button: "right" });
        await page.mouse.move(x + 25, y + 8, { steps: 8 });
        await page.mouse.up({ button: "right" });
      },
      wheel: async () => {
        await page.mouse.move(x, y);
        await page.mouse.wheel(0, 400);
      },
    };
    for (const action of actions) {
      await page.evaluate(`(${debugOf}).lastHit = "${UNTOUCHED}"`);
      const before = await state();
      await run[action]();
      await settle(page, 500);
      const after = await state();
      const moved = Math.hypot(...after.eye.map((v, i) => v - before.eye[i])) + Math.hypot(...after.turn.map((v, i) => v - before.turn[i]));
      const what = [after.picked && "pick", moved > 1e-6 && "camera", !before.menu && after.menu && "menu"].filter(Boolean);
      if (what.length > 0) {
        reached.push(`${name} ${action}: ${what.join("+")}`);
      }
    }
  }
  return reached;
}

try {
  // ----------------------------------------------------------- first open
  const { page, record } = await newPage();

  await check("converts-in-worker", "IfcImporter in our own worker with IfcLoader's web-ifc settings (BESLUT 14)", async () => {
    await until(page, "opened");
    const state = await page.evaluate(() => ({
      from: window.bench.from,
      classes: [...window.bench.models()[0].classes.keys()].sort(),
    }));
    expect(state.from === "ifc", `opened from ${state.from}, not converted`);
    for (const k of ["IFCSLAB", "IFCSPACE", "IFCWALL"]) {
      expect(state.classes.includes(k), `no ${k} among the drawn classes (${state.classes.join(", ")})`);
    }
    return state.classes.join(", ");
  });

  await check("load-keeps-bytes", "fragments.core.load transfers its buffer, so it is given a copy (BESLUT 14)", async () => {
    await page.waitForFunction(() => window.bench.sent.some((m) => m.type === "cached"), null, { timeout: 30000 });
    const bytes = await page.evaluate(() => window.bench.sent.find((m) => m.type === "cached").bytes);
    expect(bytes > 1000, `the cache got ${bytes} bytes`);
    return `${bytes} bytes cached`;
  });

  await check("annotations-from-dispose", "web-ifc's Dispose wrapped to read IfcAnnotation from the importer's model (BESLUT 16)", async () => {
    const found = await page.evaluate(() => window.bench.annotations?.annotations ?? []);
    expect(found.length === 1, `${found.length} annotations read, expected 1`);
    expect(found[0].texts?.[0]?.text === "CANARY", `the text reads "${found[0].texts?.[0]?.text}"`);
    expect(found[0].lines?.length === 6, `${found[0].lines?.length / 6} line segments, expected 1`);
    return "1 annotation, text and line";
  });

  await check("camera-fits", "fitToSphere with the boundary and distance limits (Camera limits, thatopen.md)", async () => {
    await settle(page, 600);
    const seen = await page.evaluate(() => {
      const { min, max } = window.bench.box();
      const centre = [0, 1, 2].map((i) => (min.getComponent(i) + max.getComponent(i)) / 2);
      return { position: window.bench.camera().position, ndc: window.bench.onScreen(centre) };
    });
    expect(seen.position.every(Number.isFinite), `camera at ${seen.position}`);
    expect(Math.abs(seen.ndc[0]) < 1 && Math.abs(seen.ndc[1]) < 1, `the model's centre is off screen (${seen.ndc})`);
    return `camera at ${seen.position.map((v) => v.toFixed(1)).join(", ")}`;
  });

  await check("zoom-out-bounded", "infinityDolly pushes the orbit point outward unless setBoundary fences it (thatopen.md)", async () => {
    const box = await page.locator(".mv-stage canvas").boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    for (let i = 0; i < 40; i++) {
      await page.mouse.wheel(0, 600);
    }
    await settle(page, 800);
    const camera = await page.evaluate(() => window.bench.camera());
    expect(camera.position.every(Number.isFinite), `camera at ${camera.position}`);
    expect(camera.distance <= camera.maxDistance * 1.01, `distance ${camera.distance} beyond ${camera.maxDistance}`);
    await page.evaluate(() => window.bench.receive({ type: "fit" }));
    return `stopped at ${camera.distance.toFixed(0)} m (limit ${camera.maxDistance.toFixed(0)} m)`;
  });

  await check("spaces-hidden-by-class", "categories matched case-insensitively; setVisible hides from picking too (BESLUT 11)", async () => {
    const hidden = await clickCentre(page, ROOM_FROM_ABOVE);
    expect(hidden.item?.category?.toUpperCase() === "IFCSLAB",
      `with spaces off the click picked ${hidden.item?.category ?? "nothing"}, expected the slab under the room`);
    await page.evaluate(() => window.bench.receive({ type: "settings", spaces: true }));
    await settle(page);
    const shown = await clickCentre(page, ROOM_FROM_ABOVE);
    expect(shown.item?.category?.toUpperCase() === "IFCSPACE", `with spaces on the click picked ${shown.item?.category ?? "nothing"}`);
    await page.evaluate(() => window.bench.receive({ type: "settings", spaces: false }));
    return "slab with spaces off, room with spaces on";
  });

  await check("properties-walk", "IsDefinedBy holds both the property sets and the type (thatopen.md)", async () => {
    const { item } = await clickCentre(page, WALL_A_FRONT);
    expect(item?.name === "Wall A", `picked ${item?.name ?? "nothing"}, expected Wall A`);
    expect(item.guid === "1Canary0000000000000WA", `GUID ${item.guid}`);
    const sets = new Map(item.groups.map((g) => [g.name, g]));
    const value = (set, prop) => sets.get(set)?.properties.find((p) => p.name === prop)?.value;
    expect(String(value("Pset_WallCommon", "FireRating")) === "EI60", "Pset_WallCommon.FireRating is not EI60");
    expect(Number(value("Qto_WallBaseQuantities", "Length")) === 10000, `Qto Length is ${value("Qto_WallBaseQuantities", "Length")}`);
    expect(String(value("Canary_Type", "Manufacturer")) === "Canary AB", "the type's set Canary_Type is missing");
    return [...sets.keys()].join(", ");
  });

  await check("app-info-panel-open", "the app's page has the viewer's properties panel on from the start, GlobalId first", async () => {
    const shown = await page.evaluate(() => {
      const root = document.querySelector("[data-mv='info']");
      return {
        hidden: root.hidden,
        lit: document.querySelector("[data-mv='info-toggle']").classList.contains("on"),
        name: root.querySelector(".mv-info-name")?.textContent,
        first: root.querySelector("details.mv-info-set dt")?.textContent,
        guid: root.querySelector("details.mv-info-set dd")?.textContent,
      };
    });
    expect(!shown.hidden && shown.lit, `panel hidden ${shown.hidden}, i lit ${shown.lit}`);
    expect(shown.name === "Wall A", `the panel names ${shown.name}`);
    expect(shown.first === "GlobalId" && shown.guid === "1Canary0000000000000WA", `first row ${shown.first} = ${shown.guid}`);
    return `open, Wall A, ${shown.first} first`;
  });

  await check("app-info-panel-remembered", "a person's off (the panel's x) is kept to the next start; the i on again is kept too", async () => {
    const own = await newPage();
    const shown = () => own.page.evaluate(() => !document.querySelector("[data-mv='info']").hidden);
    const ready = () => own.page.waitForSelector("[data-mv='rail']:not([hidden])", { timeout: 60000 });
    try {
      await ready();
      expect(await shown(), "the panel was not open at the first start");
      await own.page.click("[data-mv='info-close']");
      await own.page.reload();
      await ready();
      expect(!(await shown()), "the panel closed with x was open again after a restart");
      await own.page.click("[data-mv='info-toggle']");
      await own.page.reload();
      await ready();
      expect(await shown(), "the panel opened with the i was closed after a restart");
      return "closed stays closed, opened stays open";
    } finally {
      await own.page.close();
    }
  });

  await check("section-clips-picking", "getClippingPlanesEvent hands the cut to the fragments worker's raycast (BESLUT 9)", async () => {
    await page.evaluate(() => window.bench.section.choose("plan"));
    await settle(page);
    // The height of the plane: the point on it nearest the origin.
    const cutAt = await page.evaluate(() => {
      const { normal, constant } = window.bench.section.plane;
      return -constant * normal.y;
    });
    const { hit } = await clickCentre(page, WALL_A_FROM_ABOVE);
    expect(hit?.point, "the click hit nothing");
    expect(hit.point[1] < cutAt, `the click hit y ${hit.point[1].toFixed(2)}, above the cut at ${cutAt.toFixed(2)}: the worker raycasts uncut`);
    return `cut at y ${cutAt.toFixed(2)}, hit at y ${hit.point[1].toFixed(2)}`;
  });

  await check("section-caps", "the cap chunk goes in at three's #include <opaque_fragment> (BESLUT 9)", async () => {
    await settle(page, 500);
    const capped = await page.evaluate(() => window.bench.capped());
    expect(capped > 0, "no fragments material was given a cap");
    const shaderErrors = record.errors.filter((e) => /shader|WebGLProgram|opaque_fragment|section caps/i.test(e));
    expect(shaderErrors.length === 0, shaderErrors.join("; "));
    await page.evaluate(() => window.bench.section.off());
    return `${capped} materials capped, shaders compiled`;
  });

  await check("section-more-faces", "\"+\" after Klicka yta adds a face cut and keeps the one before: two renderer clipping planes; Esc keeps them; Klicka yta again takes both off", async () => {
    const planes = () => page.evaluate(() => window.bench.engine.clippingPlanes().length);
    /** Looks from `eye` at `target` and clicks the middle: the armed pick takes it. */
    const pickFace = async ({ eye, target }) => {
      await page.evaluate(([e, t]) => window.bench.lookAt(e, t), [eye, target]);
      await settle(page);
      const box = await page.locator(".mv-stage canvas").boundingBox();
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await page.waitForFunction(() => !window.bench.section.armed, null, { timeout: 10000 });
      await settle(page);
    };
    const add = page.locator("[data-mv='section-add']");
    expect(!(await add.isVisible()), "\"+\" shows with no face cut on");
    await page.evaluate(() => window.bench.section.choose("face"));
    await pickFace(WALL_A_FRONT);
    expect(await planes() === 1, `one face picked: ${await planes()} planes`);
    expect(await add.isVisible(), "\"+\" does not show with a face cut on");
    const first = await page.evaluate(() => window.bench.section.plane.normal.toArray());
    await add.click();
    expect(await page.evaluate(() => window.bench.section.adding), "\"+\" did not arm the pick");
    await pickFace(ROOM_FROM_ABOVE);
    const after = await page.evaluate(() => ({
      kept: window.bench.section.kept, normal: window.bench.section.plane.normal.toArray(), mode: window.bench.section.mode,
    }));
    expect(await planes() === 2, `two faces picked: ${await planes()} planes`);
    expect(after.kept.length === 1 && after.kept[0].normal.every((v, i) => Math.abs(v - first[i]) < 1e-9),
      `the first cut was not kept as it was: ${JSON.stringify(after.kept)}`);
    expect(after.mode === "face" && Math.abs(after.normal[1]) > 0.99, `the second cut is not the slab's top: ${JSON.stringify(after)}`);
    expect((await add.textContent()).trim() === "2", `"+" reads "${await add.textContent()}", expected 2`);
    await add.click();
    await page.keyboard.press("Escape");
    expect(!(await page.evaluate(() => window.bench.section.armed)) && await planes() === 2, "Esc after \"+\" changed the cuts");
    await page.evaluate(() => window.bench.section.choose("face"));
    expect(await planes() === 0, `Klicka yta again left ${await planes()} planes`);
    expect(!(await add.isVisible()), "\"+\" still shows with every cut off");
    return "1 plane, 2 with \"+\", 2 after Esc, 0 after Klicka yta";
  });

  await check("renders-on-demand", "RendererMode.MANUAL: nothing is drawn while nothing changes, and a camera move draws (BESLUT 19)", async () => {
    await settle(page, 800);
    const idle = await page.evaluate(() => window.bench.engine.renderStats().frames);
    await page.waitForTimeout(1500);
    const still = await page.evaluate(() => window.bench.engine.renderStats().frames);
    expect(still === idle, `${still - idle} frames drawn in 1.5 s with nothing changing`);
    await page.evaluate(([e, t]) => window.bench.lookAt(e, t), [WALL_A_FRONT.eye, WALL_A_FRONT.target]);
    await settle(page, 300);
    const moved = await page.evaluate(() => window.bench.engine.renderStats().frames);
    expect(moved > still, "a camera move drew nothing");
    return `0 frames idle, ${moved - still} for a camera move`;
  });

  await check("no-lod-at-rest", "every model in LodMode.ALL_GEOMETRY: in DEFAULT fragments swaps items for wire boxes once they are a few pixels across (BESLUT 19)", async () => {
    // The canary's walls never get that small inside the zoom limit, so the
    // view is made small instead: on the way out each item passes the band
    // where DEFAULT draws it as a wire box, before it is too small to draw.
    const size = page.viewportSize();
    await page.setViewportSize({ width: 80, height: 60 });
    let most = 0;
    for (const distance of [10, 20, 30, 45, 60, 75, 90]) {
      await page.evaluate((d) => window.bench.lookAt([5 + d * 0.5, 1.5 + d * 0.4, d], [5, 1.5, 0]), distance);
      await settle(page, 500);
      const { lodTiles } = await page.evaluate(() => window.bench.engine.renderStats());
      most = Math.max(most, lodTiles);
    }
    await page.setViewportSize(size);
    await settle(page, 300);
    expect(most === 0, `${most} LOD mesh(es) on screen on the way out`);
    return "full geometry at every distance";
  });

  await check("tools-in-overlay", "the cut's outline and arrow are drawn in the overlay, on top of the model", async () => {
    await page.evaluate(() => window.bench.section.choose("plan"));
    const before = await page.evaluate(() => window.bench.engine.renderStats().overlayFrames);
    await page.evaluate(() => window.bench.lookAt([14, 8, 6], [4, 0, -3]));
    await settle(page, 400);
    const after = await page.evaluate(() => window.bench.engine.renderStats().overlayFrames);
    await page.evaluate(() => window.bench.section.off());
    expect(after > before, "the overlay was not drawn with the cut on");
    return `${after - before} overlay frame(s)`;
  });

  await check("look-mode", "Titta runt in camera-controls: the orbit point held at the camera, infinityDolly off, pan and wheel the viewer's own (src/look.js, engine enterLook)", async () => {
    const canvas = page.locator(".mv-stage canvas");
    const box = await canvas.boundingBox();
    const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const state = () => page.evaluate(() => {
      const { position, direction } = window.bench.engine.view();
      return {
        mode: window.bench.engine.navigation,
        position: position.toArray(),
        direction: direction.toArray(),
        ...window.bench.camera(),
        // The globe stands for Orbit: lit (and pressed) in Orbit, off in Titta runt.
        lit: document.querySelector("[data-mv='look']").classList.contains("on"),
        pressed: document.querySelector("[data-mv='look']").getAttribute("aria-pressed"),
      };
    });
    const apart = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
    // Standing in the room, looking at wall B (the slab's top is y 0; wall B is at x 0..0.2).
    await page.evaluate(() => window.bench.lookAt([7, 1.6, -3], [3, 1.4, -3]));
    await settle(page);
    const before = await state();
    // At load the camera is Orbit and the globe is lit.
    expect(before.mode === "orbit", `the camera starts in ${before.mode}, not orbit`);
    expect(before.lit && before.pressed === "true", `the globe is not lit at load (on ${before.lit}, aria-pressed ${before.pressed})`);
    await canvas.focus();
    await page.keyboard.press("g");
    await page.waitForFunction(() => window.bench.engine.navigation === "look", null, { timeout: 10000 });
    await settle(page, 600);
    const looking = await state();
    expect(!looking.lit && looking.pressed === "false", "the globe is still lit in Titta runt");
    expect(apart(looking.position, before.position) < 1e-3, `entering moved the camera ${apart(looking.position, before.position).toFixed(4)} m`);
    expect(apart(looking.direction, before.direction) < 1e-3, "entering turned the view");
    expect(looking.maxDistance < 0.01 && looking.distance < 0.01, `the orbit point is ${looking.distance} m ahead (at most ${looking.maxDistance}), not at the camera`);
    expect(looking.infinityDolly === false, "infinityDolly is still on while looking around");

    // The keys (BESLUT 28): W goes forward along the view, S comes back, D goes right, E up; the view turns nowhere.
    const hold = async (key, ms = 300) => {
      await page.keyboard.down(key);
      await page.waitForTimeout(ms);
      await page.keyboard.up(key);
      await settle(page, 300);
      return state();
    };
    const walked = await hold("w");
    const ahead = looking.direction.reduce((sum, v, i) => sum + v * (walked.position[i] - looking.position[i]), 0);
    expect(ahead > 0.1, `W went ${ahead.toFixed(3)} m forward`);
    expect(apart(walked.direction, looking.direction) < 1e-3, "W turned the view");
    const strafed = await hold("d");
    // Looking -X, right is -Z.
    expect(strafed.position[2] < walked.position[2] - 0.05, `D did not go right: z ${walked.position[2].toFixed(3)} to ${strafed.position[2].toFixed(3)}`);
    const raisedUp = await hold("e");
    expect(raisedUp.position[1] > strafed.position[1] + 0.05, "E did not go up");
    // Back where it was, near enough, for what follows.
    await page.evaluate(([e, t]) => window.bench.lookAt(e, t), [[7, 1.6, -3], [3, 1.4, -3]]);
    await settle(page);
    await canvas.focus();
    await page.keyboard.press("g");
    await page.waitForFunction(() => window.bench.engine.navigation === "look", null, { timeout: 10000 });
    await settle(page, 600);
    const keyed = await state();

    // A drag turns the camera where it stands, taking the scene along: right looks left, DOWN looks up, never past 85°.
    const drag = async (dx, dy, button = "left") => {
      await page.mouse.move(centre.x, centre.y);
      await page.mouse.down({ button });
      await page.mouse.move(centre.x + dx, centre.y + dy, { steps: 10 });
      await page.mouse.up({ button });
      await settle(page, 700);
      return state();
    };
    const turned = await drag(150, 0);
    expect(apart(turned.position, keyed.position) < 0.005, `turning moved the camera ${apart(turned.position, keyed.position).toFixed(4)} m`);
    // Looking -X, left is +Z.
    expect(turned.direction[2] > 0.1, `a drag right did not look left (direction ${turned.direction.map((v) => v.toFixed(2))})`);
    // The drag takes the scene along (StreamBIM's walk camera, user 2026-11-25): a drag down looks up.
    const raised = await drag(0, 600);
    const pitch = Math.asin(raised.direction[1]) * (180 / Math.PI);
    expect(pitch > 30 && pitch < 86, `a long drag down pitched the view to ${pitch.toFixed(1)}° (at most 85°)`);
    expect(apart(raised.position, keyed.position) < 0.005, "turning up moved the camera");

    // Look back at wall B, level, for the wheel and the pan.
    await page.keyboard.press("g");
    await page.waitForFunction(() => window.bench.engine.navigation === "orbit", null, { timeout: 10000 });
    await page.evaluate(() => window.bench.lookAt([7, 1.6, -3], [3, 1.6, -3]));
    await settle(page);
    await canvas.focus();
    await page.keyboard.press("g");
    await page.waitForFunction(() => window.bench.engine.navigation === "look", null, { timeout: 10000 });
    await settle(page);
    const facing = await state();

    // The wheel steps toward the cursor (here the middle: along the line of sight) and back, still looking the same way.
    await page.mouse.move(centre.x, centre.y);
    await page.mouse.wheel(0, -100);
    await settle(page, 800);
    const stepped = await state();
    const forward = facing.position[0] - stepped.position[0];
    expect(forward > 0.3 && forward < 6, `the wheel stepped ${forward.toFixed(2)} m toward the wall`);
    expect(apart(stepped.direction, facing.direction) < 1e-3, "the wheel turned the view");
    await page.mouse.wheel(0, 100);
    await settle(page, 800);
    const back = await state();
    expect(apart(back.position, facing.position) < 0.05, `the wheel back did not return (${apart(back.position, facing.position).toFixed(3)} m off)`);

    // Right drag pans: the camera moves across, the view keeps its direction. Dragging right moves the camera left (+Z here).
    const panned = await drag(120, 0, "right");
    expect(apart(panned.direction, back.direction) < 1e-3, "the pan turned the view");
    const across = panned.position[2] - back.position[2];
    expect(across > 0.1, `a right drag panned ${across.toFixed(3)} m across`);
    const middle = await drag(0, 120, "middle");
    expect(middle.position[1] > panned.position[1] + 0.1, "a middle drag down did not pan the camera up");

    // A click still picks while looking around.
    const sentBefore = await page.evaluate(() => window.bench.sent.length);
    await page.mouse.click(centre.x, centre.y);
    await page.waitForFunction((n) => window.bench.sent.slice(n).some((m) => m.type === "select"), sentBefore, { timeout: 10000 });
    const picked = await page.evaluate((n) => window.bench.sent.slice(n).filter((m) => m.type === "select").pop().item?.name, sentBefore);
    expect(picked === "Wall B", `a click while looking around picked ${picked}`);

    // Back to Orbit with the button: no jump, the orbit point on the wall ahead, the limits back.
    const last = await state();
    await page.locator("[data-mv='look']").click();
    await page.waitForFunction(() => window.bench.engine.navigation === "orbit", null, { timeout: 10000 });
    await settle(page, 600);
    const orbit = await state();
    expect(apart(orbit.position, last.position) < 0.01, `going back to Orbit moved the camera ${apart(orbit.position, last.position).toFixed(3)} m`);
    const toWall = last.position[0] - 0.2;
    expect(Math.abs(orbit.distance - toWall) < 0.1, `the orbit point is ${orbit.distance.toFixed(2)} m ahead, the wall ${toWall.toFixed(2)}`);
    expect(orbit.maxDistance === before.maxDistance, `maxDistance ${orbit.maxDistance}, was ${before.maxDistance}`);
    expect(orbit.infinityDolly === true, "infinityDolly did not come back");
    expect(orbit.lit && orbit.pressed === "true", "the globe is not lit back in Orbit");

    // F from Titta runt is a fit, in Orbit.
    await canvas.focus();
    await page.keyboard.press("g");
    await page.waitForFunction(() => window.bench.engine.navigation === "look", null, { timeout: 10000 });
    await page.keyboard.press("f");
    await settle(page, 900);
    const fitted = await state();
    expect(fitted.mode === "orbit" && fitted.distance > 5, `after F: ${fitted.mode}, ${fitted.distance} m out`);

    // After more than a full turn, a wheel step only moves: it never turns the view, not even
    // mid-step. camera-controls' heading grows with every turn while a smooth setLookAt aims
    // for -180°..180°, so without engine.step's normalizeRotations the step spun back through
    // every turn (the user's report, 2026-11-19).
    await page.evaluate(() => window.bench.lookAt([7, 1.6, -3], [3, 1.6, -3]));
    await settle(page);
    await canvas.focus();
    await page.keyboard.press("g");
    await page.waitForFunction(() => window.bench.engine.navigation === "look", null, { timeout: 10000 });
    await settle(page);
    const startAzimuth = (await state()).azimuth;
    for (let i = 0; i < 3; i++) {
      await page.mouse.move(box.x + 10, centre.y);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width - 10, centre.y, { steps: 20 });
      await page.mouse.up();
      await settle(page, 300);
    }
    await settle(page, 700);
    const spun = await state();
    const turns = Math.abs(spun.azimuth - startAzimuth) / (2 * Math.PI);
    expect(turns > 1, `three drags turned only ${turns.toFixed(2)} turn(s)`);
    // Every frame of the step: the camera's heading against where it looked before the wheel.
    await page.evaluate(() => {
      const camera = () => window.bench.engine.camera;
      const ahead = camera().getWorldDirection(camera().position.clone());
      const record = { frames: [], stop: false };
      const sample = () => {
        record.frames.push(camera().getWorldDirection(ahead.clone()).angleTo(ahead));
        if (!record.stop) {
          requestAnimationFrame(sample);
        }
      };
      requestAnimationFrame(sample);
      window.__swing = record;
    });
    await page.mouse.move(centre.x, centre.y);
    await page.mouse.wheel(0, -100);
    await page.waitForTimeout(1500);
    const swing = await page.evaluate(() => {
      const record = window.__swing;
      record.stop = true;
      return { frames: record.frames.length, most: Math.max(...record.frames) };
    });
    const stepped2 = await state();
    expect(apart(stepped2.position, spun.position) > 0.3, `after ${turns.toFixed(2)} turns the wheel moved ${apart(stepped2.position, spun.position).toFixed(2)} m`);
    expect(swing.most < 1e-3, `after ${turns.toFixed(2)} turns a wheel step swung the view ${swing.most.toFixed(4)} rad off its heading (${swing.frames} frames)`);
    await page.keyboard.press("g");
    await page.waitForFunction(() => window.bench.engine.navigation === "orbit", null, { timeout: 10000 });
    return `entered in place, W / D / E moved without turning, wheel ${forward.toFixed(2)} m, pan ${across.toFixed(2)} m, picked ${picked}, back to Orbit ${orbit.distance.toFixed(2)} m ahead; after ${turns.toFixed(2)} turns a step swung ${swing.most.toFixed(4)} rad`;
  });

  await check("navigation-streambim", "Orbit turns about the pressed point; a right click opens the menu; Snitt här puts the arrow at the click; a kept cut keeps its arrow (BESLUT 28)", async () => {
    const canvas = await page.locator(".mv-stage canvas").boundingBox();
    const pixel = ([x, y]) => [canvas.x + ((x + 1) / 2) * canvas.width, canvas.y + ((1 - y) / 2) * canvas.height];
    const off = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    await page.evaluate(([e, t]) => window.bench.lookAt(e, t), [WALL_A_FRONT.eye, WALL_A_FRONT.target]);
    await settle(page);
    // Press on the wall away from the middle and drag: the pressed point stays under the pointer's start.
    const press = [canvas.x + canvas.width / 2 + 120, canvas.y + canvas.height / 2 + 40];
    await page.mouse.move(...press);
    await page.mouse.down();
    await page.waitForFunction(() => window.bench.pivot.visible, null, { timeout: 10000 });
    await page.mouse.move(press[0] + 140, press[1] + 30, { steps: 12 });
    const during = await page.evaluate(() => ({ visible: window.bench.pivot.visible, point: window.bench.pivot.point }));
    await page.mouse.up();
    await settle(page, 900);
    const after = await page.evaluate((p) => window.bench.onScreen(p), during.point);
    const drift = off(pixel(after), press);
    expect(during.visible, "no ring at the orbit's point during the drag");
    expect(drift < 4, `the pressed point moved ${drift.toFixed(1)} px on screen while orbiting about it`);
    expect(!(await page.evaluate(() => window.bench.pivot.visible)), "the ring stayed after the drag");

    // A click on a wall NEARER than the orbit's least distance (6 m, from components):
    // the camera stays put. It was pushed back to 6 m on the press, a jump on every click.
    await page.evaluate(() => window.bench.lookAt([5, 1.5, 3], [5, 1.5, 0]));
    await settle(page);
    const near = await page.evaluate(() => window.bench.camera().position);
    await page.mouse.move(canvas.x + canvas.width / 2 + 60, canvas.y + canvas.height / 2 + 20);
    await page.mouse.down();
    await page.waitForTimeout(80);
    await page.mouse.up();
    await settle(page, 600);
    const afterClick = await page.evaluate(() => window.bench.camera().position);
    const jump = Math.hypot(afterClick[0] - near[0], afterClick[1] - near[1], afterClick[2] - near[2]);
    expect(jump < 0.01, `a click 3 m from a wall moved the camera ${jump.toFixed(3)} m`);

    // A right click on the wall: the menu, with the wall selected.
    await page.evaluate(([e, t]) => window.bench.lookAt(e, t), [WALL_A_FRONT.eye, WALL_A_FRONT.target]);
    await settle(page);
    const spot = [canvas.x + canvas.width / 2 - 90, canvas.y + canvas.height / 2 + 30];
    await page.mouse.click(...spot, { button: "right" });
    await page.waitForFunction(() => window.bench.menu.open, null, { timeout: 10000 });
    const labels = await page.evaluate(() => window.bench.menu.labels);
    for (const label of ["Snitt här", "Snittbox runt", "Isolera", "Dölj", "Zooma till", "Visa allt", "Zooma till allt"]) {
      expect(labels.includes(label), `the menu has no "${label}": ${labels.join(", ")}`);
    }
    // The arrows step through the menu and do not move the camera (they are the viewer's move keys).
    const eyeNow = () => page.evaluate(() => window.bench.engine.camera.position.toArray());
    const beforeKeys = await eyeNow();
    await page.keyboard.down("ArrowDown");
    await page.waitForTimeout(300);
    await page.keyboard.up("ArrowDown");
    await settle(page, 300);
    const keyMoved = Math.hypot(...(await eyeNow()).map((v, i) => v - beforeKeys[i]));
    expect(keyMoved < 1e-6, `ArrowDown in the menu moved the camera ${keyMoved.toFixed(3)} m`);
    expect(await page.evaluate(() => window.bench.menu.open), "ArrowDown closed the menu");
    await page.locator(".mv-menu button", { hasText: /^Snitt här$/ }).click();
    await settle(page);
    const cut = await page.evaluate(() => ({ mode: window.bench.section.mode, at: window.bench.onScreen(window.bench.section.gizmo.centre.toArray()) }));
    expect(cut.mode === "face", `Snitt här left the cut ${cut.mode}`);
    const arrowOff = off(pixel(cut.at), spot);
    expect(arrowOff < 4, `the cut's arrow is ${arrowOff.toFixed(1)} px from the click`);

    // SHIFT + drag on the cut's face, away from its arrow: the cut moves, the camera stays.
    const shiftFrom = await page.evaluate(() => ({ offset: window.bench.section.offset, eye: window.bench.camera().position }));
    await page.keyboard.down("Shift");
    await page.mouse.move(spot[0] + 40, spot[1] - 25);
    await page.mouse.down();
    await page.mouse.move(spot[0] + 40, spot[1] - 95, { steps: 10 });
    await page.mouse.up();
    await page.keyboard.up("Shift");
    await settle(page);
    const shiftTo = await page.evaluate(() => ({ offset: window.bench.section.offset, eye: window.bench.camera().position }));
    const eyeMoved = Math.hypot(...shiftTo.eye.map((v, i) => v - shiftFrom.eye[i]));
    expect(Math.abs(shiftTo.offset - shiftFrom.offset) > 0.05, `shift+drag on the cut's face left it at ${shiftTo.offset.toFixed(3)} (was ${shiftFrom.offset.toFixed(3)})`);
    expect(eyeMoved < 0.01, `shift+drag on the cut's face moved the camera ${eyeMoved.toFixed(3)} m`);

    // "+" and the slab from above: the wall's cut is kept, its arrow still shown.
    await page.locator("[data-mv='section-add']").click();
    await page.evaluate(([e, t]) => window.bench.lookAt(e, t), [ROOM_FROM_ABOVE.eye, ROOM_FROM_ABOVE.target]);
    await settle(page);
    await page.mouse.click(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
    await page.waitForFunction(() => window.bench.section.kept.length === 1, null, { timeout: 10000 });
    const kept = await page.evaluate(() => window.bench.section.keptGizmos.map((g) => g.visible));
    expect(kept.length === 1 && kept[0], `the kept cut's arrow is not shown: ${JSON.stringify(kept)}`);
    await page.evaluate(() => window.bench.section.choose("face"));
    expect(await page.evaluate(() => window.bench.section.keptGizmos.length) === 0, "a kept arrow stayed with every cut off");

    // Dölj, then Visa allt.
    await page.evaluate(([e, t]) => window.bench.lookAt(e, t), [WALL_A_FRONT.eye, WALL_A_FRONT.target]);
    await settle(page);
    await page.mouse.click(...spot, { button: "right" });
    await page.waitForFunction(() => window.bench.menu.open, null, { timeout: 10000 });
    await page.locator(".mv-menu button", { hasText: /^Dölj$/ }).click();
    await settle(page);
    await page.mouse.click(...spot, { button: "right" });
    await page.waitForFunction(() => window.bench.menu.open, null, { timeout: 10000 });
    const showAll = page.locator(".mv-menu button", { hasText: /^Visa allt$/ });
    expect(await showAll.isEnabled(), "Visa allt is off with a wall hidden");
    await showAll.click();
    await settle(page);
    await page.keyboard.press("Escape");
    return `the pressed point drifted ${drift.toFixed(1)} px; menu: ${labels.length} items; arrow ${arrowOff.toFixed(1)} px from the click; kept arrow shown; hidden and shown again`;
  });

  await check("offline", "the fragments worker and web-ifc's WASM are served beside the bundle, never from a CDN (BESLUT 5)", async () => {
    expect(record.offsite.length === 0, `asked outside the app: ${record.offsite.join(", ")}`);
    return "nothing fetched from outside";
  });

  await check("no-page-errors", "everything above ran without an error on the page", async () => {
    expect(record.errors.length === 0, record.errors.slice(0, 5).join("; "));
  });
  await page.close();

  // ------------------------------------------------------- second open: the cache
  const again = await newPage();
  await check("cache-roundtrip", "a cached .frag (with the annotations after it) loads instead of the IFC (BESLUT 13)", async () => {
    await until(again.page, "opened");
    const state = await again.page.evaluate(() => ({
      from: window.bench.from,
      classes: [...window.bench.models()[0].classes.keys()].sort(),
      annotations: window.bench.annotations?.annotations?.length ?? 0,
    }));
    expect(state.from === "cache", `opened from ${state.from}`);
    expect(state.classes.includes("IFCWALL"), "the cached model has no walls");
    expect(state.annotations === 1, `${state.annotations} annotations from the cache`);
    expect(again.record.errors.length === 0, again.record.errors.join("; "));
    return "from cache, with its annotation";
  });
  await again.page.close();

  // ------------------------------------------------- an open into a hidden view
  // The view has no size while the model opens (a minimised window, a pane
  // not yet laid out) and gets one afterwards.
  const hidden = await newPage({
    url: `${bench.url(NAME)}&nocache=1`,
    before: () => {
      const style = document.createElement("style");
      style.id = "canary-zero";
      style.textContent = ".mv-stage { inset: auto !important; width: 0 !important; height: 0 !important; }";
      document.addEventListener("DOMContentLoaded", () => document.head.append(style));
    },
  });
  await check("fit-in-zero-size-view", "a fit while the view is 0 x 0 must not leave the camera at NaN", async () => {
    await until(hidden.page, "opened");
    await hidden.page.evaluate(() => document.getElementById("canary-zero")?.remove());
    await settle(hidden.page, 800);
    const camera = await hidden.page.evaluate(() => window.bench.camera());
    expect(camera.position.every(Number.isFinite), `camera at ${camera.position} after the view got its size`);
    expect(hidden.record.errors.length === 0, hidden.record.errors.join("; "));
    return `camera at ${camera.position.map((v) => v.toFixed(1)).join(", ")}`;
  });
  await hidden.page.close();

  // --------------------------------------------------------- spatial zones
  const zoned = await newPage({ url: bench.url(ZONES_NAME) });
  await check("spatial-zones-drawn", "IFCSPATIALZONE added to IfcImporter.classes.elements is drawn, and shown with no setting (BESLUT 29)", async () => {
    await until(zoned.page, "opened");
    const seen = await zoned.page.evaluate(async () => {
      const entry = window.bench.models()[0];
      const zones = entry.classes?.get("IFCSPATIALZONE")?.ids ?? [];
      const shown = zones.length ? await entry.model.visibleOf(zones) : [];
      return { zones: zones.length, shown: shown.filter(Boolean).length };
    });
    expect(seen.zones === 9, `${seen.zones} zones drawn, expected the fixture's 9`);
    expect(seen.shown === 9, `${seen.shown} of 9 zones shown`);
    expect(zoned.record.errors.length === 0, zoned.record.errors.join("; "));
    return "9 zones converted and shown";
  });
  await zoned.page.close();

  // ----------------------------------------------------------------- grids
  const gridded = await newPage({ url: bench.url(GRIDS_NAME) });
  await check("grids-drawn", "IfcGrid read from the importer's model beside the annotations (Dispose wrapped, BESLUT 16 and 32), drawn and switched by the rail's #", async () => {
    await until(gridded.page, "opened");
    const seen = await gridded.page.evaluate(() => {
      const entry = window.bench.models()[0];
      const toggle = document.querySelector('[data-mv="grid-toggle"]');
      return {
        grids: window.bench.grids?.grids?.length ?? 0,
        axes: window.bench.grids?.grids?.[0]?.axes.length ?? 0,
        refused: window.bench.grids?.refused?.map((r) => r.reason) ?? [],
        group: Boolean(entry.grids?.group.parent),
        visible: entry.grids?.group.visible,
        button: toggle && !toggle.hidden,
      };
    });
    expect(seen.grids === 1 && seen.axes === 9, `${seen.grids} grids, ${seen.axes} axes; expected 1 and 9`);
    expect(seen.refused.length === 1 && /IfcGridPlacement/.test(seen.refused[0]), `refused: ${seen.refused.join("; ")}`);
    expect(seen.group && seen.visible === true, "the grid is not in the scene, or not shown (the page asks for grids: \"on\")");
    expect(seen.button, "the rail's # is not shown");
    await gridded.page.click('[data-mv="grid-toggle"]');
    const off = await gridded.page.evaluate(() => window.bench.models()[0].grids.group.visible);
    expect(off === false, "the # did not hide the grid");
    return "1 grid, 9 axes, 1 refused; # hides it";
  });
  await gridded.page.close();

  // ------------------------------------------------- textures stored in the IFC
  const textured = await newPage({ url: bench.url(TEXTURES_NAME) });
  await check("textures-drawn", "IfcIndexedTriangleTextureMap and IfcBlobTexture read from the importer's model beside the annotations (Dispose wrapped), the blob's bytes from the file (web-ifc cuts an IfcBinary short); fragments draws the colour, the viewer the image over it", async () => {
    await until(textured.page, "opened");
    await textured.page.evaluate(() => Promise.all(window.bench.models().map((e) => e.texturesReady)));
    const stats = await textured.page.evaluate(() => window.bench.models()[0].model.textures?.stats() ?? null);
    expect(stats, "no textures drawn");
    // Arrow, Mixed and Mapped share the blob; Missing's IfcImageTexture is not beside the file: its colour.
    expect(stats.images === 1 && stats.items === 3 && stats.triangles === 6, `drawn: ${JSON.stringify(stats)}`);
    expect(Object.keys(stats.skipped).some((r) => /IfcImageTexture/.test(r)), `skipped: ${JSON.stringify(stats.skipped)}`);
    // The Arrow seen from its front: the image's lower left blue, lower right white, upper left red, upper right
    // green (IFC: T up, not mirrored), twice along. Points of its face set, projected as the engine draws them.
    await textured.page.evaluate(() => {
      const entry = window.bench.models()[0];
      const arrow = window.bench.annotations.textures.meshes.find((m) => Math.max(...m.uvs) === 2);
      // The page has no three.js of its own: its classes from the model's root.
      const Vector3 = entry.model.object.position.constructor;
      const world = entry.model.object.matrixWorld.clone().multiply(new (entry.model.object.matrixWorld.constructor)().fromArray(arrow.matrix));
      const at = (x, y, z) => new Vector3(x, y, z).applyMatrix4(world);
      const centre = at(1000, 0, 500);
      // The front: the face set's local -Y.
      const front = at(1000, -1000, 500).sub(centre).normalize();
      window.bench.lookAt(centre.clone().addScaledVector(front, 3).toArray(), centre.toArray());
      window.bench.probeAt = (x, z) => window.bench.onScreen(at(x, 0, z).toArray());
    });
    // Projected once the camera has moved and a frame has been drawn.
    await settle(textured.page, 400);
    const probes = await textured.page.evaluate(() => {
      const points = { blue: [250, 250], white: [750, 250], red: [250, 750], green: [750, 750], blue2: [1250, 250], green2: [1750, 750] };
      return Object.fromEntries(Object.entries(points).map(([name, [x, z]]) => [name, window.bench.probeAt(x, z)]));
    });
    const png = await textured.page.locator(".mv-stage canvas").screenshot();
    const { width, height, channels, data } = decodePng(png);
    const colourAt = ([x, y]) => {
      const px = Math.round((x + 1) / 2 * width);
      const py = Math.round((1 - y) / 2 * height);
      const i = (py * width + px) * channels;
      return [data[i], data[i + 1], data[i + 2]];
    };
    const kind = ([r, g, b]) => (b > 150 && r < 100 && g < 100 ? "blue" : r > 150 && g < 100 && b < 100 ? "red"
      : g > 90 && r < 100 && b < 100 ? "green" : r > 170 && g > 170 && b > 170 ? "white" : `${r},${g},${b}`);
    const seen = Object.fromEntries(Object.entries(probes).map(([name, p]) => [name, kind(colourAt(p))]));
    for (const [name, got] of Object.entries(seen)) {
      expect(got === name.replace(/2$/, ""), `${name} quarter is ${got}: ${JSON.stringify(seen)}`);
    }
    // Selected, the item is drawn in the selection colour: its texture steps aside.
    const arrowId = await textured.page.evaluate(async () => {
      const entry = window.bench.models()[0];
      const guid = window.bench.annotations.textures.meshes.find((m) => Math.max(...m.uvs) === 2).guid;
      const [id] = await entry.model.localIdsOf([guid]);
      await window.bench.select(id);
      return id;
    });
    const selected = await textured.page.evaluate(() => window.bench.models()[0].model.textures.stats().triangles);
    expect(selected === 4, `selected #${arrowId}: ${selected} triangles drawn, expected 4`);
    await textured.page.evaluate(() => window.bench.select(null));
    const back = await textured.page.evaluate(() => window.bench.models()[0].model.textures.stats().triangles);
    expect(back === 6, `let go: ${back} triangles, expected 6`);
    return `1 image over 3 items; the right way up and not mirrored; steps aside while selected`;
  });
  await textured.page.close();

  // ------------------------------------------- the stage before viewer.css applied
  // components' renderer puts an inline `position: relative` on a stage it finds
  // `static`, as it does when the page's sheet has not applied yet (seen in the
  // app's WebView2). The stage then took the canvas's height, and the view
  // never grew taller than it started. The style below stands in for the late
  // sheet: the stage is static while the renderer is made, then the sheet "arrives".
  const late = await newPage({
    before: () => {
      const style = document.createElement("style");
      style.id = "canary-static";
      style.textContent = "html .mv-root .mv-stage { position: static !important; height: 300px; }";
      // Before viewer.js runs, which is before DOMContentLoaded.
      const place = () => document.documentElement && (document.documentElement.append(style), true);
      if (!place()) {
        const watch = new MutationObserver(() => place() && watch.disconnect());
        watch.observe(document, { childList: true });
      }
    },
  });
  await check("stage-fills-host", "the view fills its host after a resize, also when the stage was static while the renderer was made", async () => {
    await until(late.page, "opened");
    await late.page.evaluate(() => document.getElementById("canary-static")?.remove());
    await late.page.setViewportSize({ width: 1200, height: 900 });
    await settle(late.page, 500);
    const size = await late.page.evaluate(() => {
      const canvas = document.querySelector(".mv-stage canvas");
      return { canvas: [canvas.clientWidth, canvas.clientHeight], window: [innerWidth, innerHeight] };
    });
    expect(size.canvas[0] === size.window[0] && size.canvas[1] === size.window[1],
      `canvas ${size.canvas.join(" x ")} in a ${size.window.join(" x ")} window`);
    return `canvas ${size.canvas.join(" x ")}`;
  });
  await late.page.close();

  // ------------------------------------------------------------ point clouds
  // test/fixtures/canary-cloud.mvpc (make-cloud.mjs): red points 1 cm in front
  // of wall A and a patch of floor, in the canary IFC's own coordinates.
  const clouds = await newPage({ url: `${bench.url(NAME)}&nocache=1` });
  const cloudPage = clouds.page;
  const openCloud = async () => {
    const before = await cloudPage.evaluate(() => window.bench.sent.filter((m) => m.type === "opened").length);
    await cloudPage.evaluate(() => window.bench.add("/model/canary-cloud.mvpc"));
    await cloudPage.waitForFunction((n) => window.bench.sent.filter((m) => m.type === "opened" || m.type === "failed").length > n, before, { timeout: 30000 });
    const failed = await cloudPage.evaluate(() => window.bench.sent.filter((m) => m.type === "failed"));
    expect(failed.length === 0, `the page failed: ${failed.map((m) => m.message).join("; ")}`);
  };

  await check("cloud-opens", "an MVPC opens beside the model: its header and hierarchy read, its nodes fetched and drawn as raw-shader points (src/pointcloud/)", async () => {
    await until(cloudPage, "opened");
    await openCloud();
    await cloudsLoaded(cloudPage);
    await settle(cloudPage, 800);
    const state = await cloudPage.evaluate(() => ({
      models: window.bench.models().length,
      kinds: window.bench.pointClouds.clouds.size,
      stats: { ...window.bench.pointClouds.stats },
      opened: window.bench.sent.filter((m) => m.type === "opened").map((m) => m.from),
    }));
    expect(state.kinds === 1, `${state.kinds} clouds open`);
    expect(state.stats.points === 24000, `${state.stats.points} of the fixture's 24 000 points drawn`);
    expect(state.opened.includes("pointcloud"), `opened from ${state.opened.join(", ")}`);
    const shaders = clouds.record.errors.filter((e) => /shader|WebGLProgram|GL_INVALID/i.test(e));
    expect(shaders.length === 0, shaders.join("; "));
    return `${state.stats.points} points in ${state.stats.shown} nodes`;
  });

  await check("cloud-on-model", "a cloud in the project's coordinates lands on the IFC: model.frame() (matrixWorld x getCoordinationMatrix) times Z up -> Y up", async () => {
    const box = await cloudPage.evaluate(() => {
      const cloud = [...window.bench.pointClouds.clouds.values()][0];
      const b = window.bench.pointClouds.boxOf(cloud, { fit: false });
      return { min: b.min.toArray(), max: b.max.toArray() };
    });
    // In the viewer's frame: the wall's points at z +0.01 (IFC y -0.01), up to 2.8 m; the floor's at y 0.005, out to z 3.
    const near = (a, b, tolerance = 0.03) => Math.abs(a - b) <= tolerance;
    expect(near(box.min[1], 0.005) && near(box.max[1], 2.8, 0.05), `cloud from y ${box.min[1]} to ${box.max[1]}, expected 0.005 to 2.8`);
    expect(near(box.min[2], 0.01, 0.02) && near(box.max[2], 3, 0.05), `cloud from z ${box.min[2]} to ${box.max[2]}, expected 0.01 to 3`);
    expect(near(box.min[0], 0.5, 0.05) && near(box.max[0], 9.5, 0.05), `cloud from x ${box.min[0]} to ${box.max[0]}, expected 0.5 to 9.5`);
    return `cloud ${box.min.map((v) => v.toFixed(2)).join(", ")} .. ${box.max.map((v) => v.toFixed(2)).join(", ")}`;
  });

  await check("cloud-picked-in-front", "a click on the wall picks the scan's point 1 cm in front of it (pointclouds.pick), with its project coordinates", async () => {
    const { item } = await clickCentre(cloudPage, WALL_A_FRONT);
    expect(item?.category === "Punktmoln", `picked ${item?.category} ${item?.name}`);
    const [x, y, z] = item.point;
    expect(Math.abs(y + 0.01) < 0.01 && Math.abs(z - 1.5) < 0.3 && Math.abs(x - 5) < 0.3, `the point is at ${item.point}`);
    return `point at ${item.point.map((v) => v.toFixed(3)).join(", ")}`;
  });

  await check("cloud-cut-by-section", "the section's planes reach the points as the viewer's own uniforms: a Plan cut leaves the wall's points above it undrawn and unpicked", async () => {
    await cloudPage.evaluate(() => window.bench.section.choose("plan"));
    await settle(cloudPage, 400);
    const state = await cloudPage.evaluate(() => {
      return { offset: window.bench.section.offset };
    });
    state.planes = await planesInShader(cloudPage, 1);
    expect(state.planes === 1, `${state.planes} planes reach the points`);
    // The view from the front at 1.5 m: above a cut lower than that, no point of the wall is there to pick.
    const lowered = await cloudPage.evaluate(() => {
      const slider = document.querySelector("[data-mv='section-slider']");
      slider.value = "100";
      slider.dispatchEvent(new Event("input"));
      return window.bench.section.offset;
    });
    const { item } = await clickCentre(cloudPage, WALL_A_FRONT);
    expect(item?.category !== "Punktmoln", `a cut at ${lowered.toFixed(2)} m still lets the wall's point at 1.5 m be picked`);
    await cloudPage.evaluate(() => window.bench.section.off());
    return `cut at ${lowered.toFixed(2)} m: 1 plane in the shader, nothing picked above it`;
  });

  await check("cloud-face-cut-mixed", "Klicka yta on a scan in front of a model: the cut lies in the scan's wall (a plane fitted to its points, plumb), and it clips both the points and the IFC", async () => {
    try {
      return await faceCutMixed();
    } finally {
      // A cut left on would cut the next checks' points away too.
      await cloudPage.evaluate(() => window.bench.section.off());
    }
  });
  async function faceCutMixed() {
    await cloudPage.evaluate(([e, t]) => window.bench.lookAt(e, t), [WALL_A_FRONT.eye, WALL_A_FRONT.target]);
    const red = await redPixels(cloudPage);
    expect(red > 2000, `only ${red} red pixels of the scan's wall before the cut`);
    const cut = await faceCutAtCentre(cloudPage, WALL_A_FRONT);
    expect(cut.hit?.cloud, "the click did not hit the scan in front of the wall");
    expect(cut.fit?.fitted, "no plane fitted to the scan's points around the click");
    // Wall A's face looks toward +z (the viewer): the cut keeps z <= ~0.01, so the plane's normal is -z.
    expect(Math.abs(cut.normal[2] + 1) < 1e-6 && cut.normal[1] === 0, `cut normal ${cut.normal}`);
    // The plane keeps z <= constant: just in front of the scan's points (z 0.01), not in them.
    expect(cut.constant > 0.01 && cut.constant < 0.03, `cut at z ${cut.constant}, the scan is at 0.01`);
    const planes = await planesInShader(cloudPage, 1);
    expect(planes === 1, `${planes} planes reach the points`);
    // Behind wall A (z 0..-0.2): the scan's points and the wall are both cut away; a click goes through to what is behind.
    const at = await slide(cloudPage, 300);
    expect(at < -0.3, `the slider's 30 % is at z ${at.toFixed(2)}, not behind wall A`);
    const left = await redPixels(cloudPage);
    expect(left < red * 0.01, `${left} red pixels left with the cut at z ${at.toFixed(2)}, behind the scan`);
    // Beside the middle, where the cut's arrow is (a press on it drags the cut, it picks nothing); still on wall A.
    const before = await cloudPage.evaluate(() => window.bench.sent.length);
    const box = await cloudPage.locator(".mv-stage canvas").boundingBox();
    await cloudPage.mouse.click(box.x + box.width / 2 + 200, box.y + box.height / 2);
    await cloudPage.waitForFunction((n) => window.bench.sent.slice(n).some((m) => m.type === "select"), before, { timeout: 10000 });
    const hit = await cloudPage.evaluate(() => window.bench.lastHit);
    expect(!hit?.cloud && (!hit || hit.point[2] < at + 0.01), `a click with the cut at z ${at.toFixed(2)} hit ${JSON.stringify(hit)}`);
    return `red ${red} -> ${left}; cut at z ${at.toFixed(2)}, the click went through to ${hit ? `z ${hit.point[2].toFixed(2)}` : "nothing"}`;
  }

  await check("cloud-idle", "with a cloud open, nothing is drawn while nothing changes: the rest frame is the last (BESLUT 19)", async () => {
    await settle(cloudPage, 800);
    const idle = await cloudPage.evaluate(() => window.bench.engine.renderStats().frames);
    await cloudPage.waitForTimeout(1500);
    const still = await cloudPage.evaluate(() => window.bench.engine.renderStats().frames);
    expect(still === idle, `${still - idle} frames drawn in 1.5 s with nothing changing`);
    return "0 frames idle";
  });

  await check("planes-follow-scene", "near and far follow what is open: near 0.1 m with the eye inside it, far beyond its farthest corner", async () => {
    await cloudPage.evaluate(() => window.bench.lookAt([5, 1.5, 1.5], [5, 1.5, 0]));
    await settle(cloudPage, 300);
    const inside = await cloudPage.evaluate(() => ({ near: window.bench.engine.camera.near, far: window.bench.engine.camera.far }));
    expect(Math.abs(inside.near - 0.1) < 1e-9, `near ${inside.near} with the eye inside the scene`);
    expect(inside.far >= 1000, `far ${inside.far}`);
    await cloudPage.evaluate(() => window.bench.lookAt([5, 1.5, 400], [5, 1.5, 0]));
    await settle(cloudPage, 300);
    const outside = await cloudPage.evaluate(() => window.bench.engine.camera.near);
    expect(outside === 1, `near ${outside} with the eye 400 m away`);
    return `near ${inside.near} inside, ${outside} far off`;
  });

  await check("cloud-preview-replaced", "an open with the same id replaces a cloud in place (the app's preview, then the cloud), keeping its placement", async () => {
    // Close enough that the whole fixture is wanted (the check before left the eye 400 m off).
    await cloudPage.evaluate(([e, t]) => window.bench.lookAt(e, t), [WALL_A_FRONT.eye, WALL_A_FRONT.target]);
    const id = await cloudPage.evaluate(() => [...window.bench.pointClouds.clouds.keys()][0]);
    await cloudPage.evaluate((same) => window.bench.add("/model/canary-cloud.mvpc", { id: same, keepView: true }), id);
    await cloudPage.waitForFunction(() => window.bench.sent.filter((m) => m.type === "opened" && m.from === "pointcloud").length >= 2, null, { timeout: 30000 });
    await cloudsLoaded(cloudPage);
    await settle(cloudPage, 600);
    const state = await cloudPage.evaluate(() => ({ size: window.bench.pointClouds.clouds.size, points: window.bench.pointClouds.stats.points }));
    expect(state.size === 1, `${state.size} clouds after the replacement`);
    expect(state.points === 24000, `${state.points} points drawn after it`);
    return "one cloud, all its points";
  });

  await check("layers-panel", "the rail's layers panel lists the IFC and the scan; unticking the IFC hides the whole model (setModelVisible): Fit leaves it out, a click goes through it, a filter change keeps it hidden; ticking shows it again", async () => {
    const listed = await cloudPage.evaluate(() => ({
      toggle: !document.querySelector("[data-mv='cloud-toggle']").hidden,
      models: [...document.querySelectorAll("[data-mv='layer-model-list'] .mv-filter-name")].map((e) => e.textContent),
      clouds: [...document.querySelectorAll("[data-mv='cloud-list'] .mv-filter-name")].map((e) => e.textContent),
    }));
    expect(listed.toggle, "the layers button is hidden");
    expect(listed.models.length === 1 && listed.clouds.length === 1, `listed models ${listed.models.join(", ")}; clouds ${listed.clouds.join(", ")}`);
    const tick = (on) => cloudPage.evaluate((want) => {
      const box = document.querySelector("[data-mv='layer-model-list'] input");
      if (box.checked !== want) {
        box.click();
      }
    }, on);
    await tick(false);
    await settle(cloudPage, 300);
    const hidden = await cloudPage.evaluate(() => {
      const cloud = [...window.bench.pointClouds.clouds.values()][0];
      const box = window.bench.box();
      const only = window.bench.pointClouds.boxOf(cloud, { fit: true });
      return {
        shown: window.bench.models()[0].model.shown,
        fitIsCloud: box.min.distanceTo(only.min) < 1e-6 && box.max.distanceTo(only.max) < 1e-6,
        checked: document.querySelector("[data-mv='layer-model-list'] input").checked,
      };
    });
    expect(hidden.shown === false && hidden.checked === false, `model shown ${hidden.shown}, box ticked ${hidden.checked}`);
    expect(hidden.fitIsCloud, "Fit's box still counts the hidden model");
    // With the scan unticked too, a click on the wall finds nothing: the hidden model is not picked.
    await cloudPage.evaluate(() => window.bench.section.off());
    await cloudPage.evaluate(() => document.querySelector("[data-mv='cloud-list'] input").click());
    const { item } = await clickCentre(cloudPage, WALL_A_FRONT);
    await cloudPage.evaluate(() => document.querySelector("[data-mv='cloud-list'] input").click());
    expect(item === null, `a click picked ${item?.category} ${item?.name} with the model and the scan hidden`);
    await cloudPage.evaluate(() => document.querySelector("[data-mv='filter-reset']").click());
    await settle(cloudPage, 300);
    const afterFilter = await cloudPage.evaluate(() => window.bench.models()[0].model.shown);
    expect(afterFilter === false, "a filter change showed the hidden model again");
    await tick(true);
    await settle(cloudPage, 300);
    const back = await cloudPage.evaluate(() => window.bench.models()[0].model.shown);
    expect(back === true, "ticking did not show the model again");
    return `listed ${listed.models[0]} and ${listed.clouds[0]}; hidden, fit on the scan alone, kept hidden by a filter reset, shown again`;
  });

  await check("panels-swallow-pointer", "the viewer's panels are siblings of the stage and every window-level pointer handler asks stage.contains(target): a press, drag, right click or wheel on a panel picks nothing, moves no camera and opens no menu (Operan's Layers panel did, 2026-12-18)", async () => {
    const p = cloudPage;
    await clickCentre(p, WALL_A_FRONT);
    await p.evaluate(() => window.bench.lookAt([5, 1.5, 10], [5, 1.5, 0]));
    await settle(p);
    const click = (selector) => p.evaluate((s) => document.querySelector(s).click(), selector);
    const spots = [];
    const probe = async (more) => {
      spots.push(...more.map((spot) => spot.name));
      return throughPanels(p, "window.bench", more);
    };
    const reached = [];
    reached.push(...await probe([
      { name: "info panel head", selector: "[data-mv='info'] .mv-panel-title" },
      { name: "info panel body", selector: "[data-mv='info-body']" },
      { name: "rail", selector: "[data-mv='rail']", actions: ["drag", "rdrag", "right", "wheel"] },
      { name: "section toolbar", selector: "[data-mv='section-title']" },
    ]));
    await click("[data-mv='section'] [data-axis='plan']");
    await settle(p);
    reached.push(...await probe([{ name: "section slider", selector: "[data-mv='section-slider']" }]));
    await p.evaluate(() => window.bench.section.off());
    await click("[data-mv='cloud-toggle']");
    await settle(p);
    reached.push(...await probe([
      { name: "layers panel head", selector: "[data-mv='cloud'] .mv-panel-title" },
      { name: "layers checkbox", selector: "[data-mv='layer-model-list'] input" },
      { name: "layers point size", selector: "[data-mv='cloud-size']" },
    ]));
    // The click unticked the IFC: tick it again.
    await p.evaluate(() => {
      const box = document.querySelector("[data-mv='layer-model-list'] input");
      if (!box.checked) {
        box.click();
      }
    });
    await click("[data-mv='cloud-toggle']");
    await click("[data-mv='filter-toggle']");
    await settle(p);
    reached.push(...await probe([
      { name: "filter panel head", selector: "[data-mv='filter'] .mv-panel-title" },
      { name: "filter class list", selector: "[data-mv='filter-classes'] label" },
      { name: "filter scope", selector: "[data-mv='filter-scope']" },
    ]));
    await click("[data-mv='filter-reset']");
    await click("[data-mv='filter-toggle']");
    await settle(p);
    // The right-click menu: open, a wheel or a drag on it moves nothing (a click there is its own).
    const canvas = await p.locator(".mv-stage canvas").boundingBox();
    await p.mouse.click(canvas.x + canvas.width / 2 - 90, canvas.y + canvas.height / 2 + 30, { button: "right" });
    await p.waitForFunction(() => window.bench.menu.open, null, { timeout: 10000 });
    reached.push(...await probe([{ name: "right-click menu", selector: "[data-mv='menu']", actions: ["drag", "wheel"] }]));
    await p.keyboard.press("Escape");
    expect(reached.length === 0, `reached the 3D view through a panel: ${reached.join("; ")}`);
    // The same hands on the bare canvas DO reach it: the check can see a leak.
    const control = await throughPanels(p, "window.bench", [{ name: "canvas", selector: ".mv-stage canvas" }]);
    await p.keyboard.press("Escape");
    for (const [action, what] of [["click", "pick"], ["drag", "camera"], ["wheel", "camera"], ["right", "menu"]]) {
      expect(control.some((line) => line.startsWith(`canvas ${action}:`) && line.includes(what)), `on the bare canvas a ${action} gave no ${what}: ${control.join("; ")}`);
    }
    return `${spots.length} panels x click/drag/right/wheel: nothing reached the view; on the canvas: ${control.join("; ")}`;
  });

  await check("cloud-close", "close() takes the clouds away with the models", async () => {
    await cloudPage.evaluate(() => window.bench.receive({ type: "close" }));
    await settle(cloudPage, 300);
    const left = await cloudPage.evaluate(() => ({ clouds: window.bench.pointClouds.clouds.size, children: window.bench.engine.scene.children.filter((c) => c.name.startsWith("pointcloud:")).length }));
    expect(left.clouds === 0 && left.children === 0, `${left.clouds} clouds, ${left.children} groups left`);
    expect(clouds.record.errors.length === 0, clouds.record.errors.slice(0, 5).join("; "));
    expect(clouds.record.offsite.length === 0, `fetched off the page: ${clouds.record.offsite.join(", ")}`);
  });
  await cloudPage.close();

  await check("cloud-alone-cut", "with only a point cloud open (no IFC) the section tool works: Plan and Klicka yta cut the points, and the face cut lies in the scan's wall", async () => {
    const only = await newPage({ url: `${bench.url(null)}?nocache=1` });
    const page = only.page;
    try {
      await page.waitForFunction(() => window.bench?.add, null, { timeout: 30000 });
      await page.evaluate(() => window.bench.add("/model/canary-cloud.mvpc"));
      await page.waitForFunction(() => window.bench.sent.some((m) => m.type === "opened" || m.type === "failed"), null, { timeout: 30000 });
      const failed = await page.evaluate(() => window.bench.sent.filter((m) => m.type === "failed"));
      expect(failed.length === 0, `the page failed: ${failed.map((m) => m.message).join("; ")}`);
      expect(await page.evaluate(() => window.bench.models().length) === 0, "a model is open");
      // Without the IFC the scan is where its own coordinates put it: look at its wall from in front.
      const box = await page.evaluate(() => {
        const b = window.bench.pointClouds.boxOf([...window.bench.pointClouds.clouds.values()][0], { fit: false });
        return { min: b.min.toArray(), max: b.max.toArray() };
      });
      const mid = [(box.min[0] + box.max[0]) / 2, box.min[1] + 1.5, box.min[2]];
      const view = { eye: [mid[0], mid[1], mid[2] + 10], target: mid };
      await page.evaluate(([e, t]) => window.bench.lookAt(e, t), [view.eye, view.target]);
      const red = await redPixels(page);
      expect(red > 2000, `only ${red} red pixels of the scan's wall`);

      await page.evaluate(() => window.bench.section.choose("plan"));
      expect(await page.evaluate(() => window.bench.section.mode) === "plan", "Plan did not start with only a cloud open");
      const planAt = await slide(page, 300);
      const belowPlan = await redPixels(page);
      expect(belowPlan < red * 0.6, `a Plan cut at y ${planAt.toFixed(2)} left ${belowPlan} of ${red} red pixels`);
      await page.evaluate(() => window.bench.section.off());

      const cut = await faceCutAtCentre(page, view);
      expect(cut.hit?.cloud, "the click did not hit the scan");
      expect(cut.fit?.fitted, "no plane fitted to the scan's points around the click");
      expect(Math.abs(cut.normal[2] + 1) < 1e-6 && cut.normal[1] === 0, `cut normal ${cut.normal}, not the wall's`);
      const inFace = await redPixels(page);
      expect(inFace > red * 0.8, `the cut in the scan's wall took ${red - inFace} of its ${red} red pixels: it should lie just in front of them`);
      // The slider's start is just behind the scan's wall (the range's margin): every point of it is cut away.
      const at = await slide(page, 0);
      const behind = await redPixels(page);
      expect(behind < red * 0.01, `${behind} red pixels left with the cut behind the scan's wall (z ${at.toFixed(3)})`);
      await page.evaluate(() => document.querySelector("[data-mv='section-flip']").click());
      const flipped = await redPixels(page);
      expect(flipped > red * 0.8, `flipped, only ${flipped} of ${red} red pixels come back`);

      // "+" then a click on the scan's floor: a second face cut, level, beside the first, both in the shader.
      const floor = { eye: [mid[0], box.min[1] + 6, (box.min[2] + box.max[2]) / 2 + 0.3], target: [mid[0], box.min[1], (box.min[2] + box.max[2]) / 2 + 0.3] };
      await page.evaluate(([e, t]) => window.bench.lookAt(e, t), [floor.eye, floor.target]);
      await settle(page);
      await page.locator("[data-mv='section-add']").click();
      expect(await page.evaluate(() => window.bench.section.adding), "\"+\" did not arm the pick");
      const canvas = await page.locator(".mv-stage canvas").boundingBox();
      await page.mouse.click(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
      await page.waitForFunction(() => window.bench.section.kept.length === 1 && !window.bench.section.armed, null, { timeout: 10000 });
      const two = await page.evaluate(() => ({
        normal: window.bench.section.plane.normal.toArray(),
        kept: window.bench.section.kept,
        hit: window.bench.lastHit,
      }));
      two.planes = await planesInShader(page, 2);
      expect(two.hit?.cloud, `the "+" click did not hit the scan's floor: ${JSON.stringify(two.hit)}`);
      expect(Math.abs(two.normal[1] + 1) < 1e-6, `the floor's cut normal ${two.normal}, not level`);
      expect(Math.abs(two.kept[0].normal[2]) > 0.999, `the wall's cut was not kept: ${JSON.stringify(two.kept)}`);
      expect(two.planes === 2, `${two.planes} planes reach the points with two face cuts`);
      expect(only.record.errors.length === 0, only.record.errors.slice(0, 5).join("; "));
      return `red ${red}; plan cut ${belowPlan}; face cut ${inFace} in it, ${behind} behind it, ${flipped} flipped; "+" on the floor: ${two.planes} planes`;
    } finally {
      await page.close();
    }
  });

  // ------------------------------------------------------------ the library
  // What another app gets from npm: two viewers on one host page.
  const lib = await newPage({ url: `${origin}/lib-test/library.html` });
  const libPage = lib.page;
  const ready = () => libPage.waitForFunction(() => window.lib
    && window.lib.log.filter((e) => e.type === "ready").length === 2, null, { timeout: 30000 });

  /** Looks at the fixture in viewer `which` and clicks the middle of its canvas; that viewer's select events after it. */
  async function clickViewer(which, { eye, target }) {
    await libPage.evaluate(([w, e, t]) => window.lib.viewers[w].debug.lookAt(e, t), [which, eye, target]);
    await settle(libPage);
    const before = await libPage.evaluate(() => window.lib.log.length);
    const box = await libPage.locator(`#${which} .mv-stage canvas`).boundingBox();
    await libPage.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await libPage.waitForFunction((n) => window.lib.log.slice(n).some((e) => e.type === "select"), before, { timeout: 10000 });
    await settle(libPage, 200);
    return libPage.evaluate((n) => window.lib.log.slice(n).filter((e) => e.type === "select"), before);
  }

  await check("lib-built", "dist/lib is there: npm run build makes it", async () => {
    expect(existsSync(join(LIB, "index.js")), "no dist/lib/index.js - run npm run build first");
    await ready();
    const exported = await libPage.evaluate(() => ({
      format: window.lib.FORMAT,
      revision: window.lib.THREE.REVISION,
      create: typeof window.lib.createViewer,
    }));
    expect(/^fragments-\d/.test(exported.format), `FORMAT is ${exported.format}`);
    expect(exported.create === "function" && exported.revision, "createViewer or THREE missing");
    return `${exported.format}, three r${exported.revision}`;
  });

  await check("lib-open-url-and-cache", "open({url}) converts and hands the cache the result", async () => {
    const result = await libPage.evaluate(() => window.lib.viewers.a.open({ url: "/fixtures/canary.ifc", name: "canary.ifc", cacheKey: "k" }));
    expect(result?.from === "ifc", `opened from ${result?.from}`);
    await libPage.waitForFunction(() => window.lib.log.some((e) => e.viewer === "a" && e.type === "cached"), null, { timeout: 10000 });
    const stored = await libPage.evaluate(() => window.lib.store.get("k")?.byteLength ?? 0);
    expect(stored > 1000, `the cache holds ${stored} bytes`);
    return `${stored} bytes cached`;
  });

  await check("lib-open-file-and-from-cache", "open({file}) reads a Blob in slices; a cacheKey the cache knows skips the IFC", async () => {
    const result = await libPage.evaluate(async () => {
      const blob = await (await fetch("/fixtures/canary.ifc")).blob();
      const file = new File([blob], "canary.ifc");
      const cached = await window.lib.viewers.b.open({ file, cacheKey: "k" });
      const converted = await window.lib.viewers.b.open({ file, name: "again.ifc" });
      return { cached: cached?.from, converted: converted?.from, models: window.lib.viewers.b.debug.models().length };
    });
    expect(result.cached === "cache", `the cached open came from ${result.cached}`);
    expect(result.converted === "ifc", `the file open came from ${result.converted}`);
    expect(result.models === 2, `${result.models} models in viewer b, expected 2`);
    return "b: one from the cache, one converted from a File";
  });

  await check("lib-grids-cache-cases", "cache entries made before the grids were read: reconverted only when the .frag holds a grid; a bare .frag draws fragments' stored axes (BESLUT 32)", async () => {
    const seen = await libPage.evaluate(async () => {
      const host = document.createElement("div");
      host.style.cssText = "position:fixed;left:0;top:0;width:400px;height:300px";
      document.body.append(host);
      const c = window.lib.createViewer(host, { assets: "/lib/assets/", lang: "en", grids: "on", cache: {
        get: async (key) => (window.lib.store.has(key) ? { bytes: window.lib.store.get(key) } : null),
        put: async (key, bytes) => { window.lib.store.set(key, bytes.slice()); },
      } });
      // An entry as the viewer wrote them before the grids were read: the same, without `grids`. In case 4 fragments
      // leaves out 5 axes (trimmed curves, a circle, and since 3.6.2 R15, an IfcIndexedPolyCurve with an arc, which
      // 3.4.8 stored as straight lines through the arc's points) and the grid placed by an IfcGridPlacement: 6 said.
      const strip = (bytes) => {
        const n = bytes.byteLength;
        const length = new DataView(bytes.buffer, bytes.byteOffset).getUint32(n - 12, true);
        const start = n - 12 - length;
        const json = JSON.parse(new TextDecoder().decode(bytes.subarray(start, n - 12)));
        delete json.grids;
        const body = new TextEncoder().encode(JSON.stringify(json));
        const out = new Uint8Array(start + body.byteLength + 12);
        out.set(bytes.subarray(0, start), 0);
        out.set(body, start);
        new DataView(out.buffer).setUint32(start + body.byteLength, body.byteLength, true);
        out.set(bytes.subarray(n - 8), out.byteLength - 8);
        return out;
      };
      const state = (v = c) => ({ from: v.debug.from, grids: v.debug.grids?.grids?.length ?? 0, fallback: v.debug.grids?.fallback ?? null, refused: v.debug.grids?.refused?.length ?? 0 });
      // Where axis "0" of the radial grid starts and ends in the scene: its world points through the data's
      // coordination (viewer = C (x, z, -y)) and the grid group's own matrix (the model's place in the scene).
      const ends = (v) => {
        const entry = v.debug.models()[0];
        const data = v.debug.grids;
        const C = data.coordination ?? [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
        const m = entry.grids.group.matrixWorld.elements;
        const at = (q, p) => [0, 1, 2].map((i) => q[i] * p[0] + q[4 + i] * p[1] + q[8 + i] * p[2] + q[12 + i]);
        const axis = data.grids[0].axes.find((a) => a.tag === "0");
        return axis.points.map((p) => at(m, at(C, [p[0], p[2], -p[1]])));
      };
      const out = {};
      const grid = { url: "/fixtures/grids-ifc4.ifc", name: "grids-ifc4.ifc" };
      await c.open({ ...grid, cacheKey: "g1" });
      out.converted = state();
      await c.close();
      await c.open({ ...grid, cacheKey: "g1" });
      out.ours = state();
      out.oursEnds = ends(c);
      await c.close();
      window.lib.store.set("g2", strip(window.lib.store.get("g1")));
      await c.open({ ...grid, cacheKey: "g2" });
      out.reconverted = state();
      await c.close();
      window.lib.store.set("k2", strip(window.lib.store.get("k")));
      await c.open({ url: "/fixtures/canary.ifc", name: "canary.ifc", cacheKey: "k2" });
      out.noGrid = state();
      await c.close();
      await c.open({ fragments: { bytes: strip(window.lib.store.get("g1")) }, name: "bare.frag" });
      out.bare = state();
      out.bareEnds = ends(c);
      await c.destroy();
      // The library's default, grids off: an old entry with a grid costs nothing until they are turned on.
      const d = window.lib.createViewer(host, { assets: "/lib/assets/", lang: "en", cache: {
        get: async (key) => (window.lib.store.has(key) ? { bytes: window.lib.store.get(key) } : null),
        put: async (key, bytes) => { window.lib.store.set(key, bytes.slice()); },
      } });
      window.lib.store.set("g3", strip(window.lib.store.get("g1")));
      await d.open({ ...grid, cacheKey: "g3" });
      out.off = { ...state(d), converter: Boolean(d.debug.converter) };
      d.setShowGrids(true);
      for (let i = 0; i < 300 && !(d.debug.grids?.grids?.length > 0); i++) {
        await new Promise((r) => setTimeout(r, 100));
      }
      const g3 = window.lib.store.get("g3");
      out.turnedOn = { ...state(d), recached: new TextDecoder().decode(g3.subarray(Math.max(0, g3.byteLength - 20000))).includes('"grids"') };
      await d.destroy();
      host.remove();
      return out;
    });
    expect(seen.converted.from === "ifc" && seen.converted.grids === 1, `first open: ${JSON.stringify(seen.converted)}`);
    expect(seen.ours.from === "cache" && seen.ours.grids === 1 && seen.ours.fallback === null, `case 1, our section: ${JSON.stringify(seen.ours)}`);
    expect(seen.reconverted.from === "ifc" && seen.reconverted.grids === 1, `case 3, grid items and the IFC at hand: ${JSON.stringify(seen.reconverted)}`);
    expect(seen.noGrid.from === "cache" && seen.noGrid.grids === 0, `case 2, no grid items: ${JSON.stringify(seen.noGrid)}`);
    expect(seen.bare.from === "fragments" && seen.bare.grids === 1 && seen.bare.fallback === "fragments" && seen.bare.refused === 6,
      `case 4, a bare .frag: ${JSON.stringify(seen.bare)}`);
    // Fragments' stored axis lands where ours does in the scene (either way round: fragments ignores SameSense).
    const far = (a, b) => Math.max(...a.flatMap((p, i) => p.map((v, k) => Math.abs(v - b[i][k]))));
    const off = Math.min(far(seen.bareEnds, seen.oursEnds), far(seen.bareEnds, [...seen.oursEnds].reverse()));
    expect(off < 1e-4, `case 4's axis "0" is ${off} m from ours: ${JSON.stringify(seen.bareEnds)} vs ${JSON.stringify(seen.oursEnds)}`);
    expect(seen.off.from === "cache" && seen.off.grids === 0 && !seen.off.converter, `grids off, an old entry with a grid: ${JSON.stringify(seen.off)}`);
    expect(seen.turnedOn.grids === 1 && seen.turnedOn.fallback === null && seen.turnedOn.recached, `turned on: ${JSON.stringify(seen.turnedOn)}`);
    return `1 ours from the cache, 3 reconverted, 2 not, 4 from fragments' items (6 left out, said; axis "0" ${off.toExponential(1)} m from ours); off: no conversion until turned on, then ours and re-cached`;
  });

  await check("lib-grids-host-frag", "a .frag the host hands over draws the grids it stores (3.4.3 pairs, 3.4.8 and 3.6.2 triples), never fetching the IFC beside it; gridsFromIfc converts it on request (BESLUT 32)", async () => {
    const asked = [];
    const listen = (request) => asked.push(new URL(request.url()).pathname);
    libPage.on("request", listen);
    let seen;
    try {
      seen = await libPage.evaluate(async () => {
        const host = document.createElement("div");
        host.style.cssText = "position:fixed;left:0;top:0;width:400px;height:300px";
        document.body.append(host);
        const store = new Map();
        const cache = { get: async (k) => (store.has(k) ? { bytes: store.get(k) } : null), put: async (k, b) => { store.set(k, b.slice()); } };
        const make = (more = {}) => window.lib.createViewer(host, { assets: "/lib/assets/", lang: "en", grids: "on", cache, ...more });
        /** Every point of every drawn axis, in the scene: world points through the data's coordination and the grid group's matrix. */
        const points = (v) => {
          const entry = v.debug.models()[0];
          const data = v.debug.grids;
          const C = data.coordination ?? [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
          const m = entry.grids.group.matrixWorld.elements;
          const at = (q, p) => [0, 1, 2].map((i) => q[i] * p[0] + q[4 + i] * p[1] + q[8 + i] * p[2] + q[12 + i]);
          const out = {};
          for (const g of data.grids) {
            for (const a of g.axes) {
              out[`${g.id}/${a.list}/${a.tag}`] = a.points.map((p) => at(m, at(C, [p[0], p[2], -p[1]])));
            }
          }
          return out;
        };
        const ifc = "/fixtures/grids-revit-ifc4.ifc";
        const out = {};
        // The IFC path, for the positions.
        let v = make();
        await v.open({ url: ifc, name: "ifc" });
        out.ifc = { from: v.debug.from, points: points(v), report: v.gridReport()[0] };
        await v.destroy();
        for (const version of ["3.4.3", "3.4.7", "3.4.8", "3.6.2"]) {
          window.__mark = `host-${version}`;
          v = make();
          await v.open({ fragments: { url: `/fixtures/grids-revit-ifc4-${version}.frag` }, url: ifc, name: "host", cacheKey: `h${version}` });
          out[version] = { from: v.debug.from, points: points(v), report: v.gridReport()[0], hasGrids: v.hasGrids(), drawn: v.debug.gridChoice() };
          await v.close();
          // The same .frag again, now from the cache, kept as it came: still no IFC.
          await v.open({ fragments: { url: `/fixtures/grids-revit-ifc4-${version}.frag` }, url: ifc, name: "host", cacheKey: `h${version}` });
          out[`${version}-cached`] = { from: v.debug.from, fallback: v.debug.grids?.fallback ?? null };
          await v.destroy();
        }
        // A 3.4.3 .frag that stored none of its grids (fragments threw on the untagged axis): said, and no # offered.
        v = make();
        await v.open({ fragments: { url: "/fixtures/grids-ifc4-3.4.3.frag" }, name: "lost" });
        out.lost = { hasGrids: v.hasGrids(), report: v.gridReport()[0] ?? null, button: !host.querySelector('[data-mv="grid-toggle"]').hidden };
        await v.destroy();
        // Asked for: the IFC's reading, converted once and cached.
        v = make({ gridsFromIfc: true });
        await v.open({ fragments: { url: "/fixtures/grids-revit-ifc4-3.4.3.frag" }, url: ifc, name: "asked", cacheKey: "asked" });
        out.asked = { from: v.debug.from, fallback: v.debug.grids?.fallback ?? null, grids: v.debug.grids?.grids?.length ?? 0 };
        await v.destroy();
        host.remove();
        return out;
      });
    } finally {
      libPage.off("request", listen);
    }
    const ifcAsked = asked.filter((p) => p.endsWith("grids-revit-ifc4.ifc"));
    // One for the IFC path, one for gridsFromIfc: none for the host's .frag, fresh or from the cache.
    expect(ifcAsked.length === 2, `the IFC was requested ${ifcAsked.length} times (expected 2: the IFC path and gridsFromIfc): ${JSON.stringify(asked.filter((p) => /grids-revit/.test(p)))}`);
    let worst = 0;
    for (const version of ["3.4.3", "3.4.7", "3.4.8", "3.6.2"]) {
      const got = seen[version];
      expect(got.from === "fragments" && got.report?.fallback === "fragments" && got.hasGrids, `${version}: ${JSON.stringify({ from: got.from, report: got.report, hasGrids: got.hasGrids })}`);
      expect(got.report.grids === 4 && got.report.axes === 20 && got.report.refused.length === 0, `${version} report: ${JSON.stringify(got.report)}`);
      // Only a stamped writer (3.4.8 on) lists what it left out.
      expect(got.report.complete === (version === "3.4.8" || version === "3.6.2") && (got.report.complete || /may be missing/.test(got.report.note)), `${version} complete: ${JSON.stringify(got.report)}`);
      expect(seen[`${version}-cached`].from === "cache" && seen[`${version}-cached`].fallback === "fragments", `${version} from the cache: ${JSON.stringify(seen[`${version}-cached`])}`);
      // Every point of every axis where the IFC path puts it, in the scene.
      const keys = Object.keys(seen.ifc.points);
      expect(Object.keys(got.points).length === keys.length, `${version}: ${Object.keys(got.points).length} axes, the IFC path ${keys.length}`);
      for (const key of keys) {
        const a = seen.ifc.points[key];
        const b = got.points[key];
        expect(b && b.length === a.length, `${version} ${key}: ${b?.length} points, the IFC path ${a.length}`);
        a.forEach((p, i) => p.forEach((x, k) => { worst = Math.max(worst, Math.abs(x - b[i][k])); }));
      }
      // The copies as one, the lowest drawn.
      expect(got.drawn.drawn[0].length === 2, `${version}: drawn ${JSON.stringify(got.drawn)}`);
    }
    expect(worst < 1e-4, `largest deviation from the IFC path ${worst} m`);
    expect(!seen.lost.hasGrids && !seen.lost.button && seen.lost.report?.grids === 0 && /stored 0 of the model's 2 grids/.test(seen.lost.report.refused[0]?.reason),
      `nothing to draw: ${JSON.stringify(seen.lost)}`);
    expect(seen.asked.from === "ifc" && seen.asked.fallback === null && seen.asked.grids === 4, `gridsFromIfc: ${JSON.stringify(seen.asked)}`);
    return `3.4.3, 3.4.7 (unstamped, triples), 3.4.8 and 3.6.2: 4 grids, 20 axes each, unstamped ones said to list no dropped axes, every point within ${worst.toExponential(1)} m of the IFC path, no IFC request (fresh or cached); none stored: said, no #; gridsFromIfc: converted, ours`;
  });

  await check("lib-select-stays-in-its-viewer", "two viewers on a page: a click in one selects there only", async () => {
    const selected = await clickViewer("a", WALL_A_FRONT);
    expect(selected.length === 1 && selected[0].viewer === "a", `select events: ${JSON.stringify(selected.map((e) => e.viewer))}`);
    expect(selected[0].item?.name === "Wall A", `viewer a picked ${selected[0].item?.name}`);
    return "Wall A, in viewer a only";
  });

  await check("lib-host-panel-swallows-pointer", "a host's own panel laid over the viewer (Operan's Layers, top right) needs no stopPropagation: the viewer reacts only to presses inside its stage, and camera-controls listens on the canvas alone", async () => {
    await libPage.evaluate(([e, t]) => window.lib.viewers.a.debug.lookAt(e, t), [WALL_A_FRONT.eye, WALL_A_FRONT.target]);
    await settle(libPage);
    // As a host does it: a plain panel with a checkbox, absolutely placed in the viewer's container over the model.
    await libPage.evaluate(() => {
      const panel = document.createElement("div");
      panel.id = "host-layers";
      panel.style.cssText = "position:absolute;top:40px;left:35%;width:30%;height:45%;z-index:5;background:#fff;padding:8px";
      panel.innerHTML = `<label><input type="checkbox" checked id="host-layer-box"> Layer</label><div style="height:200px">a list</div>`;
      document.getElementById("a").appendChild(panel);
      window.hostTicks = 0;
      document.getElementById("host-layer-box").addEventListener("change", () => window.hostTicks++);
    });
    try {
      const reached = await throughPanels(libPage, "window.lib.viewers.a.debug", [
        { name: "host panel", selector: "#host-layers" },
        { name: "host checkbox", selector: "#host-layer-box" },
      ]);
      expect(reached.length === 0, `reached the 3D view through the host's panel: ${reached.join("; ")}`);
      const ticks = await libPage.evaluate(() => window.hostTicks);
      expect(ticks > 0, "the real click did not reach the host's checkbox");
    } finally {
      await libPage.evaluate(() => document.getElementById("host-layers").remove());
      await libPage.keyboard.press("Escape");
    }
    return "click, drag, right click and wheel on a host's panel and its checkbox: nothing reached viewer a";
  });

  await check("lib-info-panel", "the rail's i: a click shows the element's attributes and folded property sets top left", async () => {
    const toggle = libPage.locator("#a [data-mv='info-toggle']");
    const panel = libPage.locator("#a [data-mv='info']");
    expect(await panel.isHidden(), "the info panel shows before the i is pressed");
    // Picked first, then the i: it shows what is picked already. (Clicked before, as
    // the open panel covers the middle of this 500 px wide viewer.)
    await clickViewer("a", WALL_A_FRONT);
    await toggle.click();
    expect(await panel.isVisible(), "the i did not open the panel");
    const shown = await libPage.evaluate(() => {
      const root = document.querySelector("#a [data-mv='info']");
      const sets = [...root.querySelectorAll("details.mv-info-set")];
      const box = root.getBoundingClientRect();
      const host = document.querySelector("#a").getBoundingClientRect();
      return {
        name: root.querySelector(".mv-info-name")?.textContent,
        sets: sets.map((d) => ({ title: d.querySelector("summary span").textContent, open: d.open, rows: d.querySelectorAll("dt").length })),
        left: box.left - host.left,
      };
    });
    expect(shown.name === "Wall A", `the panel names ${shown.name}`);
    expect(shown.sets[0]?.open && shown.sets[0].rows > 0, `the attributes: ${JSON.stringify(shown.sets[0])}`);
    const psets = shown.sets.slice(1);
    expect(psets.length > 0 && psets.every((s) => !s.open && s.rows > 0), `the property sets: ${JSON.stringify(psets)}`);
    expect(shown.left < 40, `the panel is ${shown.left}px from the left`);
    // A set folds out with a click.
    const set = libPage.locator("#a details.mv-info-set", { hasText: psets[0].title }).first();
    await set.locator("summary").click();
    expect(await set.evaluate((d) => d.open), "the set did not fold out");
    if (process.env.CANARY_SHOTS) {
      await settle(libPage, 300);
      await libPage.locator("#a").screenshot({ path: join(process.env.CANARY_SHOTS, "lib-info-panel.png") });
    }
    await toggle.click();
    expect(await panel.isHidden(), "the i did not close the panel");
    return `Wall A: ${psets.length} sets, ${psets.map((s) => s.title).join(", ")}`;
  });

  await check("lib-styles-scoped-and-themable", "host styles do not leak in; --mv-* tokens re-theme one viewer", async () => {
    const styles = await libPage.evaluate(() => {
      const bg = (id) => getComputedStyle(document.querySelector(`#${id} .mv-tool`)).backgroundColor;
      const button = getComputedStyle(document.querySelector("#a .mv-tool button[data-axis='plan']")).backgroundColor;
      return { a: bg("a"), b: bg("b"), button };
    });
    expect(styles.b === "rgb(1, 2, 3)", `viewer b's tool is ${styles.b}, not its token`);
    expect(styles.a !== styles.b, "viewer a took b's token");
    expect(styles.button !== "rgb(255, 0, 0)", "the host's button style leaked into the viewer");
    return `a ${styles.a}, b ${styles.b}`;
  });

  await check("lib-fragments-baked-elsewhere", "a .frag baked by @thatopen/fragments 3.4.3 (operan-pulse-portal's bake) loads in this fragments", async () => {
    const result = await libPage.evaluate(async () => {
      const opened = await window.lib.viewers.b.open({ name: "baked.ifc", fragments: { url: "/fixtures/canary-fragments-3.4.3.frag" } });
      const entry = window.lib.viewers.b.debug.models().at(-1);
      return { from: opened?.from, classes: [...entry.classes.keys()] };
    });
    expect(result.from === "fragments", `opened from ${result.from}`);
    expect(result.classes.includes("IFCWALL"), `the baked model has ${result.classes.join(", ")}`);
    return `from the .frag: ${result.classes.join(", ")}`;
  });

  await check("lib-fragments-fallback", "a .frag that will not load gives way to the IFC beside it", async () => {
    const from = await libPage.evaluate(async () => (await window.lib.viewers.b.open({
      name: "fallback.ifc", fragments: { url: "/fixtures/no-such.frag" }, url: "/fixtures/canary.ifc",
    }))?.from);
    expect(from === "ifc", `opened from ${from}`);
    return "the IFC, after a .frag that was not there";
  });

  await check("lib-model-visible", "setModelVisible hides a model from view and from picking", async () => {
    const models = await libPage.evaluate(() => window.lib.viewers.b.getModels());
    const last = models.at(-1);
    await libPage.evaluate((keep) => {
      for (const m of window.lib.viewers.b.getModels()) {
        window.lib.viewers.b.setModelVisible(m.id, m.id === keep);
      }
    }, last.id);
    const one = await clickViewer("b", WALL_A_FRONT);
    expect(one.at(-1)?.item?.file === last.name, `picked in ${one.at(-1)?.item?.file}, the only model shown is ${last.name}`);
    await libPage.evaluate((id) => window.lib.viewers.b.setModelVisible(id, false), last.id);
    const none = await clickViewer("b", WALL_A_FRONT);
    expect(none.at(-1)?.item === null, `with every model hidden the click picked ${none.at(-1)?.item?.name}`);
    await libPage.evaluate(() => {
      for (const m of window.lib.viewers.b.getModels()) {
        window.lib.viewers.b.setModelVisible(m.id, true);
      }
    });
    return `${models.length} models; only ${last.name} picked when it alone was shown, nothing when none was`;
  });

  await check("lib-model-tint", "setModelTint colours a model per item (fragments' setColor), and a selection does not take it off", async () => {
    const colours = await libPage.evaluate(async () => {
      const b = window.lib.viewers.b;
      const first = b.debug.models()[0];
      const [wall] = await first.model.localIdsOf(["1Canary0000000000000WA"]);
      const before = (await first.model.coloursOf([wall]))[0];
      await b.setModelTint(b.getModels()[0].id, "#ff0000");
      const tinted = (await first.model.coloursOf([wall]))[0];
      await b.selectGuid("1Canary0000000000000WA");
      await b.clearSelection();
      const after = (await first.model.coloursOf([wall]))[0];
      await b.setModelTint(b.getModels()[0].id, null);
      const cleared = (await first.model.coloursOf([wall]))[0];
      return { before, tinted, after, cleared };
    });
    expect(colours.tinted && colours.tinted !== colours.before, `the wall's colour did not change (${colours.before} -> ${colours.tinted})`);
    expect(colours.after === colours.tinted, `a selection and its clearing left ${colours.after}, not the tint ${colours.tinted}`);
    expect(colours.cleared !== colours.tinted, `untinting left ${colours.cleared}`);
    return `#${colours.tinted} tinted, kept through a selection, gone when cleared`;
  });

  await check("lib-select-and-frame-guid", "selectGuid selects by GlobalId (getLocalIdsByGuids); frameGuids turns the camera onto it (getMergedBox)", async () => {
    await libPage.evaluate(() => window.lib.viewers.b.debug.lookAt([60, 60, 60], [0, 0, 0]));
    const result = await libPage.evaluate(async () => {
      const b = window.lib.viewers.b;
      const before = window.lib.log.length;
      const item = await b.selectGuid("1Canary0000000000000WB");
      const event = window.lib.log.slice(before).find((e) => e.viewer === "b" && e.type === "select");
      const framed = await b.frameGuids(["1Canary0000000000000WB"]);
      const missing = await b.frameGuids(["0000000000000000000000"]);
      return { name: item?.name, event: event?.item?.name, framed, missing };
    });
    expect(result.name === "Wall B" && result.event === "Wall B", `selected ${result.name}, the event said ${result.event}`);
    expect(result.framed === true && result.missing === false, `frameGuids said ${result.framed} and ${result.missing}`);
    await settle(libPage, 1200);
    const seen = await libPage.evaluate(() => {
      const b = window.lib.viewers.b;
      return { camera: b.debug.camera().position, wall: b.debug.onScreen([0.1, 1.5, -3]) };
    });
    expect(seen.camera.every(Number.isFinite), `camera at ${seen.camera}`);
    expect(Math.abs(seen.wall[0]) < 0.6 && Math.abs(seen.wall[1]) < 0.6, `Wall B's middle is at ${seen.wall.map((v) => v.toFixed(2))} on screen, not near the centre`);
    return "Wall B selected and framed; an unknown GUID frames nothing";
  });

  await check("lib-show-only-guids", "showOnlyGuids hides the rest from view and from picking (setVisible); an empty list draws nothing; a selected element it hides is let go", async () => {
    const result = await libPage.evaluate(async () => {
      const b = window.lib.viewers.b;
      const first = b.debug.models()[0];
      const [wa, wb] = await first.model.localIdsOf(["1Canary0000000000000WA", "1Canary0000000000000WB"]);
      const seen = async () => first.model.visibleOf([wa, wb]);
      await b.selectGuid("1Canary0000000000000WB");
      const before = window.lib.log.length;
      const found = await b.showOnlyGuids(["1Canary0000000000000WA", "0000000000000000000000"]);
      const only = await seen();
      const letGo = window.lib.log.slice(before).some((e) => e.viewer === "b" && e.type === "select" && e.item === null);
      await b.showOnlyGuids([]);
      const none = await seen();
      await b.showOnlyGuids(null);
      const all = await seen();
      return { found, models: b.getModels().length, only, none, all, letGo };
    });
    expect(result.found === result.models, `found ${result.found} in ${result.models} models`);
    expect(result.only[0] === true && result.only[1] === false, `only Wall A: ${result.only}`);
    expect(result.none.every((v) => v === false), `an empty list left ${result.none}`);
    expect(result.all.every((v) => v === true), `null left ${result.all}`);
    expect(result.letGo, "the selected wall was hidden but not let go");
    return "Wall A alone, then nothing, then all; the selected Wall B let go";
  });

  await check("lib-guid-colours", "setGuidColours paints by GlobalId (highlight) and a selection or a later list does not lose it or the tint", async () => {
    const colours = await libPage.evaluate(async () => {
      const b = window.lib.viewers.b;
      const first = b.debug.models()[0];
      const [wa, wb] = await first.model.localIdsOf(["1Canary0000000000000WA", "1Canary0000000000000WB"]);
      const of = async (id) => (await first.model.coloursOf([id]))[0];
      const own = await of(wa);
      await b.setGuidColours([{ guids: ["1Canary0000000000000WA"], colour: "#00ff00" }, { guids: ["1Canary0000000000000WB"], colour: "#0000ff" }]);
      const painted = [await of(wa), await of(wb)];
      await b.selectGuid("1Canary0000000000000WA");
      const selected = await of(wa);
      await b.clearSelection();
      const afterSelection = await of(wa);
      await b.setModelTint(b.getModels()[0].id, "#ff0000");
      const underTint = await of(wa);
      await b.setGuidColours(null);
      const tinted = await of(wa);
      await b.setModelTint(b.getModels()[0].id, null);
      const cleared = await of(wa);
      return { own, painted, selected, afterSelection, underTint, tinted, cleared };
    });
    expect(colours.painted[0] === "00ff00" && colours.painted[1] === "0000ff", `painted ${colours.painted}`);
    expect(colours.selected !== "00ff00", "the selection is not drawn over the colour");
    expect(colours.afterSelection === "00ff00", `a selection left ${colours.afterSelection}`);
    expect(colours.underTint === "00ff00", `a tint left ${colours.underTint}`);
    expect(colours.tinted && colours.tinted !== "00ff00", `taking the colours off left ${colours.tinted}, not the tint`);
    expect(colours.cleared === colours.own, `the wall ended as ${colours.cleared}, it began as ${colours.own}`);
    return "painted, kept through a selection and a tint, and back to its own colour";
  });

  await check("lib-guid-state-for-later-models", "showOnlyGuids and setGuidColours hold for a model opened after them", async () => {
    const result = await libPage.evaluate(async () => {
      const b = window.lib.viewers.b;
      await b.showOnlyGuids(["1Canary0000000000000WA"]);
      await b.setGuidColours([{ guids: ["1Canary0000000000000WA"], colour: "#00ff00" }]);
      await b.open({ name: "later.ifc", fragments: { url: "/fixtures/canary-fragments-3.4.3.frag" } });
      const later = b.debug.models().at(-1);
      const [wa, wb] = await later.model.localIdsOf(["1Canary0000000000000WA", "1Canary0000000000000WB"]);
      const shown = await later.model.visibleOf([wa, wb]);
      const colour = (await later.model.coloursOf([wa]))[0];
      await b.showOnlyGuids(null);
      await b.setGuidColours(null);
      return { shown, colour };
    });
    expect(result.shown[0] === true && result.shown[1] === false, `in the later model: ${result.shown}`);
    expect(result.colour === "00ff00", `its Wall A is ${result.colour}`);
    return "the later model opened filtered and coloured";
  });

  await check("lib-repaint-reaches-the-meshes", "a new colour over a colour reaches the meshes, not only the worker (a model too small to show the fault seen on Operan's rooms, BESLUT 22)", async () => {
    const seen = await libPage.evaluate(async () => {
      const b = window.lib.viewers.b;
      const first = b.debug.models()[0];
      const WA = "1Canary0000000000000WA";
      const drawn = () => {
        const colours = new Set();
        first.model.object.traverse((o) => {
          if (o.isMesh) {
            for (const m of [].concat(o.material)) {
              if (m.color) colours.add(m.color.getHexString());
            }
          }
        });
        return [...colours];
      };
      const settle = () => new Promise((done) => setTimeout(done, 500));
      b.debug.lookAt([20, 20, 20], [0, 0, 0]);
      await settle();
      const out = {};
      for (const [name, colour] of [["first", "#102030"], ["second", "#405060"], ["third", "#708090"]]) {
        await b.setGuidColours([{ guids: [WA], colour }]);
        await settle();
        out[name] = drawn();
      }
      await b.setGuidColours(null);
      return out;
    });
    expect(seen.first.includes("102030"), `first colour not on a mesh: ${seen.first}`);
    expect(seen.second.includes("405060"), `second colour not on a mesh: ${seen.second}`);
    expect(seen.third.includes("708090"), `third colour not on a mesh: ${seen.third}`);
    return "each new colour on a mesh";
  });

  await check("lib-repaint-only-what-changes", "the same colours or the same list again draw no frame (fragments' resetVisible and resetHighlight would show their steps: a room blinked on every selection)", async () => {
    const frames = await libPage.evaluate(async () => {
      const b = window.lib.viewers.b;
      const WA = "1Canary0000000000000WA";
      const WB = "1Canary0000000000000WB";
      const idle = () => new Promise((done) => setTimeout(done, 1500));
      const drawn = () => b.debug.engine.renderStats().frames;
      const count = async (work) => {
        await idle();
        const before = drawn();
        await work();
        await idle();
        return drawn() - before;
      };
      await b.showOnlyGuids([WA, WB]);
      await b.setGuidColours([{ guids: [WA], colour: "#00ff00" }, { guids: [WB], colour: "#0000ff" }]);
      const out = {
        sameColours: await count(() => b.setGuidColours([{ guids: [WB], colour: "#0000ff" }, { guids: [WA], colour: "#00ff00" }])),
        sameList: await count(() => b.showOnlyGuids([WB, WA])),
      };
      await b.showOnlyGuids(null);
      await b.setGuidColours(null);
      return out;
    });
    expect(frames.sameColours === 0, `the same colours drew ${frames.sameColours} frames`);
    expect(frames.sameList === 0, `the same list drew ${frames.sameList} frames`);
    return "no frame drawn for what did not change";
  });

  await check("lib-section-box", "six clipping planes around an element and its margin; the button follows the selection; another cut takes it away; a keepView open moves nothing", async () => {
    const result = await libPage.evaluate(async () => {
      const b = window.lib.viewers.b;
      const WA = "1Canary0000000000000WA";
      const root = document.querySelector("#b .mv-section");
      const button = root.querySelector("[data-mv='section-box']");
      const plan = root.querySelector("[data-axis='plan']");
      const planes = () => b.debug.engine.clippingPlanes().length;
      const wait = (ms) => new Promise((done) => setTimeout(done, ms));
      const events = [];
      const boxes = [];
      const stop = b.on("section-box", ({ on, box }) => {
        if (events.at(-1) !== on) events.push(on);
        boxes.push(box);
      });
      await b.clearSelection();
      const out = { idle: button.disabled };
      await b.selectGuid(WA);
      out.selected = button.disabled;
      button.click();
      await wait(600);
      out.on = { planes: planes(), flag: b.sectionBoxOn, cls: button.classList.contains("on") };
      // Until the smooth move onto the box has ended.
      let camera = "";
      for (let i = 0; i < 40 && camera !== b.debug.camera().position.join(); i++) {
        camera = b.debug.camera().position.join();
        await wait(250);
      }
      await b.open({ name: "context.ifc", fragments: { url: "/fixtures/canary-fragments-3.4.3.frag" }, keepView: true, showSpaces: false });
      await wait(300);
      out.keptView = camera === b.debug.camera().position.join();
      out.keptBox = planes() === 6 && b.sectionBoxOn;
      plan.click();
      await wait(200);
      out.plan = { planes: planes(), flag: b.sectionBoxOn };
      plan.click();
      await b.sectionBox([WA]);
      await b.setBoxTarget([]);
      out.target = button.disabled;
      out.miss = await b.sectionBox(["0000000000000000000000"]);
      b.clearSectionBox();
      out.cleared = planes();
      await b.setBoxTarget(null);
      out.events = events;
      out.boxReported = boxes.some((box) => box && box.min.length === 3) && boxes.at(-1) === null;
      out.boxOf = (await b.boxesOfGuids([WA, "0000000000000000000000"])).size;
      stop();
      await b.clearSelection();
      return out;
    });
    expect(result.idle === true && result.selected === false, `disabled ${result.idle} with nothing selected, ${result.selected} with`);
    expect(result.on.planes === 6 && result.on.flag && result.on.cls, `on: ${JSON.stringify(result.on)}`);
    expect(result.keptView && result.keptBox, `keepView: camera kept ${result.keptView}, box kept ${result.keptBox}`);
    expect(result.plan.planes === 1 && !result.plan.flag, `after Plan: ${JSON.stringify(result.plan)}`);
    expect(result.miss === false && result.cleared === 0, `unknown GUID ${result.miss}, planes left ${result.cleared}`);
    expect(result.events.join() === "true,false,true,false", `events ${result.events}`);
    expect(result.boxReported && result.boxOf === 1, `box reported ${result.boxReported}, boxes of elements ${result.boxOf}`);
    return "on, kept through a context model, taken away by Plan, cleared";
  });

  await check("lib-measure", "setMeasureMode: two clicks on the model give a length, a line and its label, and a measure event; clearMeasurements takes them away (MV-13)", async () => {
    const spots = await libPage.evaluate(async () => {
      const b = window.lib.viewers.b;
      b.fit();
      await new Promise((d) => setTimeout(d, 1200));
      const r = b.canvas.getBoundingClientRect();
      const hits = [];
      for (let y = 0.3; y <= 0.7 && hits.length < 2; y += 0.1) {
        for (let x = 0.2; x <= 0.8 && hits.length < 2; x += 0.1) {
          const cx = r.left + x * r.width;
          const cy = r.top + y * r.height;
          const hit = await b.pickAt(cx, cy);
          if (hit && (!hits.length || Math.hypot(...hit.point.map((v, i) => v - hits[0].point[i])) > 0.5)) {
            hits.push({ cx, cy, point: hit.point });
          }
        }
      }
      window.measured = [];
      window.stopMeasured = b.on("measure", (d) => window.measured.push(d));
      b.setMeasureMode(true);
      return hits;
    });
    expect(spots.length === 2, `found ${spots.length} points on the model to measure between`);
    for (const s of spots) {
      await libPage.mouse.click(s.cx, s.cy);
      await libPage.waitForTimeout(400);
    }
    const out = await libPage.evaluate((spots) => {
      const b = window.lib.viewers.b;
      const labels = document.querySelectorAll("#b .mv-measure-label").length;
      const event = window.measured[0] ?? null;
      const expected = Math.hypot(...spots[0].point.map((v, i) => v - spots[1].point[i]));
      b.clearMeasurements();
      b.setMeasureMode(false);
      window.stopMeasured();
      return { labels, event, expected, after: document.querySelectorAll("#b .mv-measure-label").length };
    }, spots);
    expect(out.event && Math.abs(out.event.length - out.expected) < 1e-6, `measured ${out.event?.length}, expected ${out.expected}`);
    expect(out.labels === 1 && out.after === 0, `labels ${out.labels}, after clearing ${out.after}`);
    return `${out.event.length.toFixed(3)} m between two clicks, cleared`;
  });

  await check("lib-cuts-by-id", "addCut puts a cut exactly where given (BCF planes), getCuts reads them back, removeCut takes one off; capture draws a PNG (BESLUT 28)", async () => {
    const out = await libPage.evaluate(async () => {
      const b = window.lib.viewers.b;
      b.clearSections();
      const first = b.addCut({ normal: [1, 0, 0], point: [3, 1, -2] }, { add: false });
      const second = b.addCut({ normal: [0, -1, 0], point: [0, 0.5, 0] });
      const outside = b.addCut({ normal: [0, 0, 1], point: [0, 0, 500] });
      const outsidePoint = b.getCuts().find((c) => c.id === outside)?.point;
      b.removeCut(outside);
      const bad = b.addCut({ normal: [0, 0, 0], point: [0, 0, 0] });
      const listed = b.getCuts();
      const planes = b.debug.engine.clippingPlanes().length;
      await b.hideGuids(["1Canary0000000000000WA"]);
      const hidden = b.hiddenGuids.join();
      await b.clearHidden();
      const removed = b.removeCut(first);
      const left = b.getCuts();
      const png = b.capture();
      b.clearSections();
      return { hidden, first, second, listed, planes, removed, left, png: png.slice(0, 22), pngLength: png.length, after: b.getCuts().length, outsidePoint, bad };
    });
    const byId = new Map(out.listed.map((c) => [c.id, c]));
    const a = byId.get(out.first);
    const b = byId.get(out.second);
    expect(out.listed.length === 2 && a && b, `cuts listed: ${JSON.stringify(out.listed)}`);
    expect(a.normal.join() === "1,0,0" && Math.abs(a.point[0] - 3) < 1e-9, `the first cut came back as ${JSON.stringify(a)}`);
    expect(b.normal.join() === "0,-1,0" && Math.abs(b.point[1] - 0.5) < 1e-9, `the second cut came back as ${JSON.stringify(b)}`);
    expect(out.planes === 2, `${out.planes} clipping planes with two cuts`);
    expect(out.removed && out.left.length === 1 && out.left[0].id === out.second, `after removing the first: ${JSON.stringify(out.left)}`);
    expect(out.png === "data:image/png;base64," && out.pngLength > 1000, `capture gave ${out.png} (${out.pngLength} chars)`);
    expect(out.after === 0, "clearSections left cuts");
    expect(out.outsidePoint && Math.abs(out.outsidePoint[2] - 500) < 1e-9, `a plane outside the model came back at ${out.outsidePoint}`);
    expect(out.bad === null, `a zero normal gave cut ${out.bad}`);
    expect(out.hidden === "1Canary0000000000000WA", `hideGuids hid ${out.hidden}`);
    return `two exact cuts, one removed, a ${out.pngLength}-char PNG`;
  });

  await check("lib-isolate-ghost", "isolate(guids, { ghost }) keeps the rest drawn, see-through; a plain isolate (the button) hides it again, the ghost gone (BESLUT 28)", async () => {
    const out = await libPage.evaluate(async () => {
      const b = window.lib.viewers.b;
      const WA = "1Canary0000000000000WA";
      const [first] = b.getModels().filter((m) => m.kind === "ifc");
      const model = b.getFragmentsModel(first.id);
      const all = await model.getItemsIdsWithGeometry();
      const [wa] = await model.getLocalIdsByGuids([WA]);
      const others = all.filter((id) => id !== wa);
      const visibleOthers = async () => (await model.getVisible(others)).filter(Boolean).length;
      // What is drawn before (IfcSpace is hidden by default): the baseline.
      const r = { others: await visibleOthers() };
      await b.isolate([WA], { ghost: 0.2 });
      await new Promise((d) => setTimeout(d, 300));
      r.ghosted = await visibleOthers();
      // The tool's own Isolera button: a plain isolation of the same target.
      await b.isolate(null);
      await b.isolate([WA]);
      await new Promise((d) => setTimeout(d, 300));
      r.plain = await visibleOthers();
      await b.isolate(null);
      await new Promise((d) => setTimeout(d, 300));
      r.back = await visibleOthers();
      return r;
    });
    expect(out.others > 0 && out.ghosted === out.others, `ghosted: ${out.ghosted} of ${out.others} other elements still drawn`);
    expect(out.plain === 0, `a plain isolate left ${out.plain} other elements drawn`);
    expect(out.back === out.others, `after isolate(null) ${out.back} of ${out.others} drawn`);
    return `ghosted ${out.ghosted}/${out.others} drawn, plain 0, back ${out.back}`;
  });

  await check("lib-see-through", "a ghosted isolation and a colour with opacity are see-through IN PIXELS: fragments 3.4.8 drew the opaque original under a see-through highlight, and every other check passed (engine_fragment #318)", async () => {
    const seen = await libPage.evaluate(async ({ eye, target }) => {
      const host = document.createElement("div");
      host.style.cssText = "position:fixed;left:0;top:0;width:400px;height:300px";
      document.body.append(host);
      const v = window.lib.createViewer(host, { assets: "/lib/assets/", lang: "en" });
      try {
        await v.open({ url: "/fixtures/canary.ifc", name: "see-through" });
        v.debug.lookAt(eye, target);
        // capture() is the view with no background: the middle pixel's alpha is how much of it the wall covers.
        // Nothing stands behind the wall there (the room is hidden).
        const alpha = async () => {
          await new Promise((d) => setTimeout(d, 500));
          const image = new Image();
          image.src = v.capture();
          await image.decode();
          const canvas = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height });
          const context = canvas.getContext("2d");
          context.drawImage(image, 0, 0);
          return context.getImageData(image.width >> 1, image.height >> 1, 1, 1).data[3];
        };
        const [A, B] = ["1Canary0000000000000WA", "1Canary0000000000000WB"];
        const r = { plain: await alpha() };
        await v.isolate([B], { ghost: 0.2 });
        r.ghost = await alpha();
        await v.isolate(null);
        r.back = await alpha();
        await v.setGuidColours([{ guids: [A], colour: "#ff0000", opacity: 0.3 }]);
        r.coloured = await alpha();
        await v.setGuidColours([{ guids: [A], colour: "#ff0000" }]);
        r.solid = await alpha();
        return r;
      } finally {
        await v.destroy();
        host.remove();
      }
    }, WALL_A_FRONT);
    const said = JSON.stringify(seen);
    expect(seen.plain === 255 && seen.back === 255 && seen.solid === 255, `the wall is not solid where it should be: alpha ${said}`);
    // One to a few layers of 0.2 or 0.3: seen, and seen through.
    for (const key of ["ghost", "coloured"]) {
      expect(seen[key] > 20 && seen[key] < 200, `${key} is not see-through: alpha ${said}`);
    }
    return `alpha ${said}`;
  });

  await check("lib-section-box-arrows", "X Y Z put arrows on the box's sides; dragging one moves that side and nothing else, and selects nothing", async () => {
    const before = await libPage.evaluate(async () => {
      const b = window.lib.viewers.b;
      window.boxEvents = [];
      window.stopBoxEvents = b.on("select", ({ item }) => window.boxEvents.push(item?.name ?? null));
      await b.sectionBox(["1Canary0000000000000WA"]);
      await new Promise((done) => setTimeout(done, 1500));
      const root = document.querySelector("#b .mv-section");
      const shown = getComputedStyle(root.querySelector(".mv-tool-boxaxes")).display !== "none";
      // Every side has its arrow from the start; Y (scene Z) off leaves X and Z.
      const all = b.debug.section.boxHandles.axes.join();
      root.querySelector("[data-box-axis='1']").click();
      await new Promise((done) => setTimeout(done, 300));
      const s = b.debug.section;
      const canvas = b.canvas.getBoundingClientRect();
      const to = (p) => {
        const [x, y] = b.debug.onScreen(p.toArray());
        return [canvas.left + ((x + 1) / 2) * canvas.width, canvas.top + ((1 - y) / 2) * canvas.height];
      };
      return {
        shown,
        all,
        arrows: s.boxHandles.axes.join(),
        from: to(s.boxHandles.centre(0, 1)),
        far: to(s.boxHandles.centre(0, 1).clone().setX(s.boxHandles.centre(0, 1).x + 0.5)),
        extent: [s.boxExtent.min.toArray(), s.boxExtent.max.toArray()],
      };
    });
    expect(before.all === "0,1,2", `the box came with arrows on axes ${before.all}, not all three`);
    expect(before.shown && before.arrows === "0,2", `axis buttons shown ${before.shown}, arrows on axes ${before.arrows}`);
    await libPage.mouse.move(...before.from);
    await libPage.mouse.down();
    await libPage.mouse.move(...before.far, { steps: 5 });
    await libPage.mouse.up();
    const after = await libPage.evaluate(async () => {
      const b = window.lib.viewers.b;
      const s = b.debug.section;
      const out = { extent: [s.boxExtent.min.toArray(), s.boxExtent.max.toArray()], events: window.boxEvents, planes: b.debug.engine.clippingPlanes().length };
      const root = document.querySelector("#b .mv-section");
      root.querySelector("[data-box-axis='0']").click();
      out.oneOff = s.boxHandles.axes.join();
      root.querySelector("[data-box-axis='2']").click();
      out.allOff = s.boxHandles.visible;
      window.stopBoxEvents();
      b.clearSectionBox();
      out.arrows = s.boxHandles.visible;
      return out;
    });
    expect(after.extent[1][0] !== before.extent[1][0], `the high side stayed at ${after.extent[1][0]}`);
    expect(after.extent[0].join() === before.extent[0].join(), `the low side moved: ${after.extent[0]}`);
    expect(after.extent[1][1] === before.extent[1][1] && after.extent[1][2] === before.extent[1][2], "another axis moved");
    expect(after.events.length === 0, `the drag selected: ${JSON.stringify(after.events)}`);
    expect(after.planes === 6 && after.arrows === false, `planes ${after.planes}, arrows left ${after.arrows}`);
    expect(after.oneOff === "2" && after.allOff === false, `one axis off left ${after.oneOff}, all off left arrows ${after.allOff}`);
    return `the high side from ${before.extent[1][0].toFixed(2)} to ${after.extent[1][0].toFixed(2)}, nothing selected`;
  });

  await check("lib-section-box-turned", "a box turned about Y: planes, outline and arrows in its own frame, a drag moves one side along its turned axis; orient auto on a square wall is the world box exactly", async () => {
    const before = await libPage.evaluate(async () => {
      const b = window.lib.viewers.b;
      const WA = "1Canary0000000000000WA";
      const wait = (ms) => new Promise((done) => setTimeout(done, ms));
      const r = {};
      await b.sectionBox([WA]);
      const plain = b.sectionBoxExtent;
      await b.sectionBox([WA], { orient: "auto" });
      const auto = b.sectionBoxExtent;
      r.autoSame = auto.rotation === 0 && auto.min.join() === plain.min.join() && auto.max.join() === plain.max.join();
      r.own = await b.orientedBoxOfGuids([WA]);
      // The same box turned 30°: its own frame is the scene turned back by 30° about Y.
      const turn = Math.PI / 6;
      const events = [];
      const stop = b.on("section-box", ({ box }) => events.push(box));
      b.sectionBoxAround(plain, { rotation: turn });
      stop();
      await wait(300);
      const s = b.debug.section;
      r.rotation = b.sectionBoxExtent.rotation;
      r.eventRotation = events.at(-1)?.rotation;
      r.normals = b.debug.engine.clippingPlanes().map((p) => p.normal.toArray().map((v) => Number(v.toFixed(6))));
      const centre = b.sectionBoxExtent.centre;
      r.keepsCentre = b.debug.engine.clippingPlanes().every((p) => p.distanceToPoint(new window.lib.THREE.Vector3(...centre)) >= 0);
      // A point just inside the turned box's corner in its own X, put into the scene; and one beyond it.
      const toScene = ([x, y, z]) => [x * Math.cos(turn) + z * Math.sin(turn), y, -x * Math.sin(turn) + z * Math.cos(turn)];
      const kept = (p) => b.debug.engine.clippingPlanes().every((q) => q.distanceToPoint(new window.lib.THREE.Vector3(...p)) >= 0);
      const mid = [0, 1, 2].map((i) => (plain.min[i] + plain.max[i]) / 2);
      r.inX = kept(toScene([plain.max[0] - 0.05, mid[1], mid[2]]));
      r.outX = kept(toScene([plain.max[0] + 0.05, mid[1], mid[2]]));
      // The X arrows point along the box's own X.
      const arrow = s.boxHandles.centre(0, 1);
      const low = s.boxHandles.centre(0, 0);
      const dir = arrow.clone().sub(low).normalize().toArray();
      r.arrowDir = dir.map((v) => Number(v.toFixed(6)));
      const canvas = b.canvas.getBoundingClientRect();
      const to = (p) => {
        const [x, y] = b.debug.onScreen(p);
        return [canvas.left + ((x + 1) / 2) * canvas.width, canvas.top + ((1 - y) / 2) * canvas.height];
      };
      const far = arrow.clone().addScaledVector(new window.lib.THREE.Vector3(...dir), 0.5);
      r.from = to(arrow.toArray());
      r.far = to(far.toArray());
      r.extent = [s.boxExtent.min.toArray(), s.boxExtent.max.toArray()];
      return r;
    });
    await libPage.mouse.move(...before.from);
    await libPage.mouse.down();
    await libPage.mouse.move(...before.far, { steps: 5 });
    await libPage.mouse.up();
    const after = await libPage.evaluate(async () => {
      const b = window.lib.viewers.b;
      const s = b.debug.section;
      const out = { extent: [s.boxExtent.min.toArray(), s.boxExtent.max.toArray()], rotation: s.boxRotation };
      b.clearSectionBox();
      out.planes = b.debug.engine.clippingPlanes().length;
      return out;
    });
    const c = Math.cos(Math.PI / 6);
    const sn = Math.sin(Math.PI / 6);
    const has = (n) => before.normals.some((m) => m.every((v, i) => Math.abs(v - n[i]) < 1e-5));
    expect(before.autoSame, "orient auto on an unturned wall is not exactly the world box");
    expect(before.own && before.own.rotation === 0, `orientedBoxOfGuids: ${JSON.stringify(before.own)}`);
    expect(Math.abs(before.rotation - Math.PI / 6) < 1e-12 && Math.abs(before.eventRotation - Math.PI / 6) < 1e-12, `rotation ${before.rotation}, event ${before.eventRotation}`);
    expect(has([c, 0, -sn]) && has([-c, 0, sn]) && has([sn, 0, c]) && has([-sn, 0, -c]) && has([0, 1, 0]) && has([0, -1, 0]), `normals ${JSON.stringify(before.normals)}`);
    expect(before.keepsCentre && before.inX && !before.outX, `centre kept ${before.keepsCentre}, inside X ${before.inX}, beyond X ${before.outX}`);
    expect(Math.abs(before.arrowDir[0] - c) < 1e-5 && Math.abs(before.arrowDir[2] + sn) < 1e-5, `the X arrows point ${before.arrowDir}`);
    expect(after.extent[1][0] > before.extent[1][0] + 0.2, `the turned high X side moved from ${before.extent[1][0]} to ${after.extent[1][0]}`);
    expect(after.extent[0].join() === before.extent[0].join() && after.extent[1][1] === before.extent[1][1] && after.extent[1][2] === before.extent[1][2], "another side moved");
    expect(after.planes === 0, `planes left ${after.planes}`);
    return `turned 30°: six turned planes, X arrows along the box, the X side dragged ${(after.extent[1][0] - before.extent[1][0]).toFixed(2)} m`;
  });

  await check("lib-section-box-arrows-hidden", "setBoxArrows: hidden, the box still cuts with its outline and no arrow can be grabbed; shown again, they are back; pixels sizes them on screen", async () => {
    const out = await libPage.evaluate(async () => {
      const b = window.lib.viewers.b;
      const s = b.debug.section;
      const wait = (ms) => new Promise((done) => setTimeout(done, ms));
      await b.sectionBox(["1Canary0000000000000WA"]);
      await wait(1200);
      const r = { start: { ...b.boxArrows }, shown: s.boxHandles.visible };
      const scale = () => s.boxHandles.centre(0, 1) && b.debug.engine.overlay.children.find((c) => c.visible && c.children.length === 4)?.scale.x;
      r.scale90 = scale();
      b.setBoxArrows({ pixels: 45 });
      r.scale45 = scale();
      b.setBoxArrows({ visible: false });
      r.hidden = { arrows: s.boxHandles.visible, axes: s.boxHandles.axes.length, planes: b.debug.engine.clippingPlanes().length, on: b.sectionBoxOn, state: { ...b.boxArrows } };
      // A box placed while hidden comes without arrows too.
      await b.sectionBox(["1Canary0000000000000WB"]);
      r.hiddenAfterMove = s.boxHandles.visible;
      b.setBoxArrows({ visible: true, pixels: 90 });
      r.back = s.boxHandles.visible && s.boxHandles.axes.length === 3;
      b.clearSectionBox();
      return r;
    });
    expect(out.start.visible === true && out.start.pixels === 90 && out.shown, `defaults ${JSON.stringify(out.start)}, shown ${out.shown}`);
    expect(out.scale90 > 0 && Math.abs(out.scale45 / out.scale90 - 0.5) < 1e-6, `scale at 90 px ${out.scale90}, at 45 px ${out.scale45}`);
    expect(!out.hidden.arrows && out.hidden.axes === 0 && out.hidden.planes === 6 && out.hidden.on && out.hidden.state.visible === false, `hidden: ${JSON.stringify(out.hidden)}`);
    expect(out.hiddenAfterMove === false && out.back, `after a move ${out.hiddenAfterMove}, back ${out.back}`);
    return "hidden and shown again, the box cutting throughout; 45 px is half of 90";
  });

  await check("lib-home-view", "getView / setView / setHome: a model-frame home (the project hub's viewer_home) comes back after a fit, by goHome, the house and H (BESLUT 28)", async () => {
    const out = await libPage.evaluate(async () => {
      const b = window.lib.viewers.b;
      const root = document.querySelector("#b");
      const house = root.querySelector("[data-mv='home']");
      const wait = (ms) => new Promise((done) => setTimeout(done, ms));
      const r = { hiddenBefore: house.hidden };
      // A view of our own, saved in the model's frame as the hub does.
      b.setView({ position: [12, 9, 14], target: [4, 1, -3] }, { animate: false });
      await wait(300);
      const saved = b.getView({ frame: "model" });
      const scene = b.getView();
      r.setOk = b.setHome({ position: { x: saved.position[0], y: saved.position[1], z: saved.position[2] },
        target: { x: saved.target[0], y: saved.target[1], z: saved.target[2] }, frame: "model" });
      r.shown = !house.hidden;
      const off = (v) => Math.hypot(...v.position.map((x, i) => x - scene.position[i])) + Math.hypot(...v.target.map((x, i) => x - scene.target[i]));
      b.fit();
      await wait(1200);
      r.afterFit = off(b.getView());
      r.went = b.goHome({ animate: false });
      await wait(300);
      r.byApi = off(b.getView());
      b.fit();
      await wait(1200);
      house.click();
      await wait(1500);
      r.byButton = off(b.getView());
      b.fit();
      await wait(1200);
      b.canvas.focus();
      b.canvas.dispatchEvent(new KeyboardEvent("keydown", { key: "h", bubbles: true }));
      await wait(1500);
      r.byKey = off(b.getView());
      r.badKept = b.setHome({ position: [0, 0, 0], target: [0, 0, 0] }) === false && b.home !== null;
      b.setHome(null);
      r.hiddenAfter = house.hidden;
      return r;
    });
    expect(out.hiddenBefore && out.setOk && out.shown && out.hiddenAfter, `the house: hidden ${out.hiddenBefore}, set ${out.setOk}, shown ${out.shown}, hidden again ${out.hiddenAfter}`);
    expect(out.afterFit > 0.5, `the fit did not move the camera off the home (${out.afterFit})`);
    expect(out.went && out.byApi < 1e-3, `goHome landed ${out.byApi} m off`);
    expect(out.byButton < 1e-2 && out.byKey < 1e-2, `the house landed ${out.byButton} m off, H ${out.byKey} m off`);
    expect(out.badKept, "a view of no length replaced the home");
    return `home back within ${Math.max(out.byApi, out.byButton, out.byKey).toExponential(1)} m by goHome, the house and H`;
  });

  await check("lib-uncut", "setUncutGuids draws an element from getItemsGeometry, in the model's depth, with shaders no cut reaches, also when the element is hidden", async () => {
    const result = await libPage.evaluate(async () => {
      const b = window.lib.viewers.b;
      const WA = "1Canary0000000000000WA";
      await b.sectionBox([WA]);
      await b.showOnlyGuids([]);
      await b.setUncutGuids([{ guids: [WA], colour: "#f59e0b", edge: "#b45309" }]);
      const { parts } = b.debug.uncut;
      const out = {
        count: parts.length,
        triangles: parts[0]?.geometry.getIndex().count ?? 0,
        edges: parts[1]?.geometry.getAttribute("position").count ?? 0,
        clipped: parts.some((p) => p.material.clipping),
        inDepth: parts.every((p) => p.material.depthTest),
        box: new window.lib.THREE.Box3().setFromObject(parts[0]).getSize(new window.lib.THREE.Vector3()).toArray(),
      };
      await new Promise((done) => setTimeout(done, 300));
      await b.setUncutGuids(null);
      out.cleared = b.debug.uncut.parts.length;
      await b.showOnlyGuids(null);
      b.clearSectionBox();
      return out;
    });
    expect(result.count === 2 && result.triangles > 0 && result.edges > 0, `drawn: ${JSON.stringify(result)}`);
    expect(result.clipped === false, "a cut reaches it");
    expect(result.inDepth, "it is drawn over what is in front of it");
    expect(Math.max(...result.box) > 1, `its box is ${result.box}`);
    expect(result.cleared === 0, `${result.cleared} parts left`);
    return `${result.triangles / 3} triangles, ${result.edges / 2} edges`;
  });

  await check("lib-draw-selection-off", "drawSelection: false: a selection gives its event and leaves the host's colour on the element", async () => {
    const result = await libPage.evaluate(async () => {
      const host = document.createElement("div");
      host.style.cssText = "position:fixed;left:0;top:0;width:200px;height:200px";
      document.body.appendChild(host);
      const viewer = window.lib.createViewer(host, { assets: "/lib/assets/", drawSelection: false });
      const events = [];
      viewer.on("select", ({ item }) => events.push(item?.name ?? null));
      await viewer.open({ name: "plain.ifc", fragments: { url: "/fixtures/canary-fragments-3.4.3.frag" } });
      const { model } = viewer.debug.models()[0];
      const [wa] = await model.localIdsOf(["1Canary0000000000000WA"]);
      await viewer.setGuidColours([{ guids: ["1Canary0000000000000WA"], colour: "#00ff00" }]);
      await viewer.selectGuid("1Canary0000000000000WA");
      const selected = (await model.coloursOf([wa]))[0];
      await viewer.clearSelection();
      const after = (await model.coloursOf([wa]))[0];
      await viewer.destroy();
      host.remove();
      return { events, selected, after };
    });
    expect(result.events[0] === "Wall A" && result.events[1] === null, `events ${JSON.stringify(result.events)}`);
    expect(result.selected === "00ff00" && result.after === "00ff00", `the wall was ${result.selected}, then ${result.after}`);
    return "the event came, the colour stayed";
  });

  await check("lib-css-colours","any CSS colour works: three.js alone reads `hsl(240 100% 50%)` as white, which is what shadcn's hsl(var(--x)) computes to", async () => {
    const colours = await libPage.evaluate(async () => {
      const b = window.lib.viewers.b;
      const first = b.debug.models()[0];
      const [wa] = await first.model.localIdsOf(["1Canary0000000000000WA"]);
      const of = async () => (await first.model.coloursOf([wa]))[0];
      const host = document.getElementById("b");
      await b.setGuidColours([{ guids: ["1Canary0000000000000WA"], colour: "hsl(120 100% 50%)" }]);
      const painted = await of();
      await b.setGuidColours([{ guids: ["1Canary0000000000000WA"], colour: "oklch(62.8% 0.2577 29.23)" }]);
      const modern = await of();
      await b.setGuidColours(null);
      host.style.setProperty("--mv-selection", "hsl(240 100% 50%)");
      await b.selectGuid("1Canary0000000000000WA");
      const selected = await of();
      await b.clearSelection();
      host.style.removeProperty("--mv-selection");
      return { painted, modern, selected };
    });
    expect(colours.painted === "00ff00", `hsl with spaces painted ${colours.painted}`);
    expect(/^f[ef]0{4}$/.test(colours.modern) || /^f[ef]0[0-9a-f]{3}$/.test(colours.modern), `oklch red painted ${colours.modern}`);
    expect(colours.selected === "0000ff", `--mv-selection in hsl with spaces selected in ${colours.selected}`);
    return `hsl #${colours.painted}, oklch #${colours.modern}, token #${colours.selected}`;
  });

  await check("lib-cloud", "openPointCloud({url}) in the library: a cloud-opened event, a kind in getModels, hidden by setModelVisible, the other viewer untouched", async () => {
    const opened = await libPage.evaluate(async () => {
      const v = window.lib.viewers.a;
      const result = await v.openPointCloud({ url: "/fixtures/canary-cloud.mvpc", name: "canary-cloud.mvpc", keepView: true });
      await new Promise((done) => setTimeout(done, 600));
      const models = v.getModels();
      v.setModelVisible(result.id, false);
      const hidden = v.getModels().find((m) => m.kind === "pointcloud").shown;
      v.setModelVisible(result.id, true);
      return {
        result,
        kinds: models.map((m) => m.kind),
        hidden,
        event: window.lib.log.some((e) => e.viewer === "a" && e.type === "cloud-opened" && e.from === "pointcloud"),
        other: window.lib.viewers.b.getModels().filter((m) => m.kind === "pointcloud").length,
        style: v.setPointCloudStyle({ mode: "height" }),
      };
    });
    expect(opened.result?.from === "pointcloud", `opened from ${opened.result?.from}`);
    expect(opened.kinds.includes("pointcloud") && opened.kinds.includes("ifc"), `kinds ${opened.kinds.join(", ")}`);
    expect(opened.hidden === false, "setModelVisible did not hide the cloud");
    expect(opened.event, "no cloud-opened event");
    expect(opened.other === 0, "the other viewer got the cloud too");
    expect(opened.style.mode === "height", `style ${JSON.stringify(opened.style)}`);
    return `kinds ${opened.kinds.join(", ")}`;
  });

  await check("lib-layers-panel", "with two IFCs and a scan open, the layers panel lists all three, and unticking one IFC hides that model alone", async () => {
    const state = await libPage.evaluate(async () => {
      const v = window.lib.viewers.b;
      const root = document.getElementById("b");
      const cloud = await v.openPointCloud({ url: "/fixtures/canary-cloud.mvpc", name: "canary-cloud.mvpc", keepView: true });
      const ifcs = v.getModels().filter((m) => m.kind === "ifc");
      const names = (list) => [...root.querySelectorAll(`[data-mv='${list}'] .mv-filter-name`)].map((e) => e.textContent);
      const listed = { models: names("layer-model-list"), clouds: names("cloud-list"), toggle: !root.querySelector("[data-mv='cloud-toggle']").hidden };
      root.querySelector("[data-mv='layer-model-list'] input").click();
      const after = v.getModels().filter((m) => m.kind === "ifc").map((m) => m.shown);
      root.querySelector("[data-mv='layer-model-list'] input").click();
      const again = v.getModels().every((m) => m.shown);
      v.setModelVisible(cloud.id, false);
      const cloudUnticked = root.querySelector("[data-mv='cloud-list'] input").checked === false;
      v.setModelVisible(cloud.id, true);
      return { ifcs: ifcs.length, listed, after, again, cloudUnticked };
    });
    expect(state.ifcs >= 2, `${state.ifcs} IFCs open in viewer b`);
    expect(state.listed.toggle, "the layers button is hidden");
    expect(state.listed.models.length === state.ifcs && state.listed.clouds.length === 1, `listed ${state.listed.models.join(", ")} | ${state.listed.clouds.join(", ")}`);
    expect(state.after[0] === false && state.after.slice(1).every(Boolean), `shown after unticking the first: ${state.after.join(", ")}`);
    expect(state.again, "ticking it again did not show everything");
    expect(state.cloudUnticked, "setModelVisible on the cloud left its box ticked");
    return `${state.listed.models.length} models + ${state.listed.clouds.length} cloud listed; one unticked hid that one alone`;
  });

  await check("lib-destroy", "destroy() takes one viewer away and leaves the other working", async () => {
    await libPage.evaluate(() => window.lib.viewers.a.destroy());
    const left = await libPage.evaluate(() => document.getElementById("a").childElementCount);
    expect(left === 0, `${left} elements left in a's container`);
    const selected = await clickViewer("b", WALL_A_FRONT);
    expect(selected.at(-1)?.viewer === "b" && selected.at(-1)?.item, "viewer b no longer selects");
    const late = await libPage.evaluate(() => window.lib.viewers.a.open({ url: "/fixtures/canary.ifc" }).then(() => "opened", (e) => e.message));
    expect(/destroyed/.test(late), `an open on a destroyed viewer: ${late}`);
    return "a gone, b still picks";
  });

  await check("lib-offline-and-clean", "the library fetches nothing off the page's origin and logs no error", async () => {
    expect(lib.record.offsite.length === 0, `asked outside: ${lib.record.offsite.join(", ")}`);
    const failed = await libPage.evaluate(() => window.lib.log.filter((e) => e.type === "failed"));
    expect(failed.length === 0, failed.map((e) => e.message).join("; "));
    expect(lib.record.errors.length === 0, lib.record.errors.slice(0, 5).join("; "));
  });
  await libPage.close();

  // The Ritning page (sheet.html): a sheet PDF, the model and a table of one class.
  const sheetUrl = `${origin}/sheet.html?model=/model/${NAME}&sheet=/sheet/canary-sheet.pdf&layout=app`;
  const ritning = await newPage({ url: sheetUrl });
  const sheetPage = ritning.page;
  /**
   * Until the page and the viewer have nothing in flight (bench.idle): what a click, a key or a choice started
   * goes through the fragments worker, and how long that takes depends on how busy the machine is. A fixed
   * pause of 600-900 ms read the state before it was done when it was (1.0.62's release), and the check that
   * threw left the Box on and the class changed for every check after it.
   */
  const idle = () => sheetPage.evaluate(() => window.bench.idle());
  const choose = async (key) => {
    await sheetPage.selectOption(".sp-class", key);
    await sheetPage.waitForFunction((k) => window.bench.page().class === k && window.bench.page().rows.length > 0, key, { timeout: 60000 });
    await idle();
  };

  await check("sheet-reads-element-marks", "pdf.js's operator list still gives /Element<id> marks, constructPath draw codes and the CTM the way sheet/pdf-elements.js reads them", async () => {
    await sheetPage.waitForFunction(() => window.bench?.page().sheetInfo, null, { timeout: 60000 });
    const read = await sheetPage.evaluate(() => {
      const { drawn } = window.bench.sheet.debug;
      return {
        marked: drawn.marked,
        ids: [...drawn.elements.keys()],
        wall: drawn.elements.get("1001"),
        line: drawn.elements.get("1002"),
        views: [...drawn.views.values()],
      };
    });
    expect(read.marked === 3, `marks: ${read.marked}, wanted 3`);
    expect(read.ids.join() === "1001,1002", `elements with geometry: ${read.ids.join()}`);
    expect(read.wall.box.join() === "100,100,300,140", `wall A's box: ${read.wall.box.join()}`);
    expect(read.wall.fills.length === 2 && read.line.fills.length === 0 && read.line.lines.length === 1, "wall A fills a ring with a hole, wall B strokes one line");
    expect(read.views.length === 1 && read.views[0].clip?.join() === "50,50,550,350", `the view's crop: ${JSON.stringify(read.views)}`);
    return `3 marks, 2 drawn, crop ${read.views[0].clip.join(" ")}`;
  });

  await check("sheet-joins-by-element-id", "getClasses and readClass list a class with its Tags, and the rows the sheet draws are the ones whose Tag it marks", async () => {
    await sheetPage.waitForFunction(() => [...document.querySelector(".sp-class").options].some((o) => o.value === "IFCWALL"), null, { timeout: 60000 });
    await choose("IFCWALL");
    const state = await sheetPage.evaluate(() => {
      const page = window.bench.page();
      return {
        option: [...document.querySelector(".sp-class").options].find((o) => o.value === "IFCWALL").textContent,
        rows: page.rows.map((r) => r.elementId).sort(),
        listed: page.listed.length,
        outlines: window.bench.sheet.debug.paths,
        count: document.querySelector(".sp-count").textContent,
      };
    });
    expect(state.option === "IfcWall (2)", `the class as listed: ${state.option}`);
    expect(state.rows.join() === "1001,1002", `the walls' ElementIds: ${state.rows.join()}`);
    expect(state.listed === 2 && state.outlines === 2, `listed ${state.listed}, outlined ${state.outlines}`);
    // The slab is marked on the sheet but drawn nowhere on it: not "on the sheet".
    await choose("IFCSLAB");
    const slab = await sheetPage.evaluate(() => ({ rows: window.bench.page().rows.length, listed: window.bench.page().listed.length }));
    expect(slab.rows === 1 && slab.listed === 0, `the slab: ${JSON.stringify(slab)}`);
    await choose("IFCWALL");
    return state.count;
  });

  await check("sheet-export-files", "the page writes the table out itself: CompressionStream(\"deflate-raw\") packs a workbook that reads back; web-ifc's classes still say which class has classes under it (the mall's query, after minifying); the mall is the pipeline's template (the query in B1, types in row 4, names in row 5); the table's own grouping is the export's; and the export menu hands the file over as a download", async () => {
    const exported = () => sheetPage.evaluate(async () => {
      const out = {};
      for (const kind of ["xlsx", "csv", "mall"]) {
        const file = await window.bench.export(kind);
        let binary = "";
        for (let at = 0; at < file.bytes.length; at += 0x8000) {
          binary += String.fromCharCode(...file.bytes.subarray(at, at + 0x8000));
        }
        out[kind] = { name: file.name, base64: btoa(binary) };
      }
      return out;
    });
    const bytes = (files, kind) => new Uint8Array(Buffer.from(files[kind].base64, "base64"));
    // Only the columns shown are written out. The GlobalId and Antal (the count) are columns of every table that are
    // shown when they are chosen with the gear: not to begin with, and then they are in the files.
    const choose2 = (on) => sheetPage.evaluate((want) => {
      document.querySelector(".tb-gear").click();
      for (const box of document.querySelectorAll(".tb-columns-list input[data-column-key]")) {
        if (/(GlobalId|Antal)$/.test(box.dataset.columnKey) && box.checked !== want) {
          box.click();
        }
      }
      document.querySelector(".tb-gear").click();
      return [...document.querySelectorAll(".tb-th .tb-column-name")].map((n) => n.textContent.trim());
    }, on);
    const plainHead = new TextDecoder().decode(bytes(await exported(), "csv")).split("\r\n")[0].split(",");
    expect(!plainHead.includes("GlobalId") && !plainHead.includes("st") && plainHead[0] === "Name", `the columns written out to begin with: ${plainHead.join()}`);
    const heads = await choose2(true);
    expect(heads.some((h) => h.startsWith("GlobalId")) && heads.some((h) => h.startsWith("Antal")), `the table's headings with the two chosen: ${heads.join(" | ")}`);
    const made = await exported();
    const sheets = (packed) => {
      const names = [...packed.find((f) => f.name === "xl/workbook.xml").text.matchAll(/<sheet name="([^"]*)"/g)].map((m) => m[1]);
      return Object.fromEntries(names.map((name, i) => [name, packed.find((f) => f.name === `xl/worksheets/sheet${i + 1}.xml`).text]));
    };
    const book = unzip(bytes(made, "xlsx"));
    expect(book[0].name === "[Content_Types].xml" && book.some((f) => f.method === 8), `the workbook's parts: ${book.map((f) => `${f.name}:${f.method}`).join(" ")}`);
    const table = sheets(book);
    expect(Object.keys(table).join() === "IfcWall,Mall", `the table's sheets: ${Object.keys(table).join()}`);
    // Wall A: its Tag is text, its length a number, and yes is the IFC word.
    expect(table.IfcWall.includes(">1001</t>") && table.IfcWall.includes("<v>10000</v>") && table.IfcWall.includes(">TRUE</t>"), `the table's sheet: ${table.IfcWall.slice(0, 600)}`);
    const csv = new TextDecoder().decode(bytes(made, "csv"));
    // A row an element, with its GlobalId and a count of 1 now that they are shown.
    const flatHead = csv.split("\r\n")[0].split(",");
    expect(csv.startsWith("Name,type.Name,") && flatHead.includes("GlobalId") && csv.split("\r\n")[1].split(",")[flatHead.indexOf("st")] === "1" && csv.includes("Pset_WallCommon.FireRating")
      && csv.includes("Qto_WallBaseQuantities.Length") && csv.split("\r\n").length === 4, `the CSV: ${csv.slice(0, 300)}`);
    // The mall: one sheet in the layout of the pipeline's template, named as the pipeline finds one, and no values.
    const mallParts = unzip(bytes(made, "mall"));
    const mall = sheets(mallParts);
    const cell = (ref, text) => new RegExp(`<c r="${ref}"(?: s="\\d+")? t="inlineStr"><is><t xml:space="preserve">${text}</t>`);
    expect(made.mall.name === "Template IfcWall.xlsx" && Object.keys(mall).join() === "Mall", `the mall: ${made.mall.name}, sheets ${Object.keys(mall).join()}`);
    expect(cell("A1", "IFC Query:").test(mall.Mall) && cell("B1", "IfcWall, query:class=IfcWall").test(mall.Mall),
      "the mall's query is in B1 and asks for the class alone: IfcWall has classes under it");
    expect(cell("A3", "IFC Excel Table:").test(mall.Mall) && cell("A4", "GROUP").test(mall.Mall) && cell("A5", "Name").test(mall.Mall)
      && cell("B5", "type.Name").test(mall.Mall) && mall.Mall.includes(">GlobalId</t>") && mall.Mall.includes('<row r="6"></row></sheetData>'),
      `the mall is the template's layout: types in row 4, names in row 5, the formats' row empty and nothing under it: ${mall.Mall.slice(-900)}`);
    expect(mall.Mall === table.Mall, "the table carries the very sheet that is its mall");
    expect(!mallParts.map((f) => f.text).join("").includes(">1001</t>") && !mall.Mall.includes("Canary AB"), "the mall holds none of the model's values");
    // Grouped with the table's own control (the icon in a header), the export is a row a group: the group's values, the sums, and how many.
    await sheetPage.evaluate(() => [...document.querySelectorAll(".tb-th[data-sort]")].find((th) => th.querySelector(".tb-column-name").textContent === "Typ")
      .querySelector(".tb-group-toggle").click());
    const grouped = await exported();
    const groupedCsv = new TextDecoder().decode(bytes(grouped, "csv"));
    const groupedLines = groupedCsv.split("\r\n");
    // No Name and no Tag: each wall has its own, and gathered they would be every wall's in one cell. Their storey is one.
    const groupedHead = groupedLines[0].split(",");
    expect(groupedHead[0] === "type.Name" && groupedHead.includes("st") && !groupedHead.includes("Name") && !groupedHead.includes("Tag") && !groupedHead.includes("GlobalId")
      && groupedLines.length === 3 && groupedLines[1].split(",")[groupedHead.indexOf("storey.Name")] === "Plan 1"
      && groupedLines[1].startsWith("Wall type 200,") && groupedLines[1].split(",")[groupedHead.indexOf("st")] === "2", `grouped: ${groupedCsv.slice(0, 400)}`);
    const groupedMall = sheets(unzip(bytes(grouped, "mall")));
    expect(cell("A4", "GROUP").test(groupedMall.Mall) && cell("A5", "type.Name").test(groupedMall.Mall) && groupedMall.Mall.includes(">SUM</t>")
      && groupedMall.Mall.includes(">CONCAT</t>") && groupedMall.Mall.includes(">COUNT</t>") && groupedMall.Mall.includes(">st</t>")
      && !groupedMall.Mall.includes(">GlobalId</t>"), "the grouped table's mall says the grouping in the template's words, and has no GlobalId");
    // The workbook's groups fold out, as the table's own do: under the group's row its two walls, a level in and closed.
    const folded = sheets(unzip(bytes(grouped, "xlsx"))).IfcWall;
    const rowTags = [...folded.matchAll(/<row r="(\d+)"([^>]*)>/g)].map(([, , attributes]) => attributes.trim());
    expect(folded.includes('<outlinePr summaryBelow="0"/>') && rowTags.join("|") === '|collapsed="1"|outlineLevel="1" hidden="1"|outlineLevel="1" hidden="1"'
      && folded.includes(">GlobalId</t>") && folded.includes(">1Canary0000000000000WA</t>") && !folded.includes("<autoFilter"),
    `the grouped workbook's rows: ${rowTags.join("|")}`);
    // What the eye has put out is in no export, and the mall's query leaves it out: one wall of the two.
    const wallA = "1Canary0000000000000WA";
    const outlines = () => sheetPage.evaluate(() => [...document.querySelectorAll(".sv-item")].map((item) => { const b = item.getBoundingClientRect(); return `${item.dataset.key ?? item.getAttribute("data-key")}:${Math.round(b.width)}x${Math.round(b.height)}`; }).join(" "));
    const outlinesBefore = await outlines();
    await sheetPage.evaluate((guid) => window.bench.hide([guid], true), wallA);
    const without = await exported();
    const withoutCsv = new TextDecoder().decode(bytes(without, "csv")).split("\r\n");
    const withoutMall = sheets(unzip(bytes(without, "mall"))).Mall;
    expect(withoutCsv.length === 3 && withoutCsv[1].split(",")[withoutCsv[0].split(",").indexOf("st")] === "1" && cell("B1", `IfcWall, query:class=IfcWall, ! ${wallA}`).test(withoutMall)
      && !sheets(unzip(bytes(without, "xlsx"))).IfcWall.includes(`>${wallA}</t>`),
    `with wall A hidden: ${withoutCsv.slice(0, 2).join(" / ")}; the mall's query ${/<c r="B1"[^>]*>.*?<\/c>/.exec(withoutMall)?.[0]}`);
    await sheetPage.evaluate((guid) => window.bench.hide([guid], false), wallA);
    // Shown again, it is on the sheet as it was.
    const outlinesAfter = await outlines();
    expect(outlinesAfter === outlinesBefore, `the sheet's outlines before the eye: ${outlinesBefore}; after: ${outlinesAfter}`);
    await sheetPage.click(".tb-group-toggle.tb-on");
    // The two columns put away again: the table as the checks after this one expect it, and written out as at first.
    await choose2(false);
    Object.assign(made, await exported());
    const csvNow = new TextDecoder().decode(bytes(made, "csv"));
    expect(csvNow.split("\r\n")[0] === plainHead.join(), `with the two columns put away: ${csvNow.split("\r\n")[0]}`);
    // Through the menu: out of the app, the file is a download.
    const [download] = await Promise.all([sheetPage.waitForEvent("download", { timeout: 30000 }), sheetPage.selectOption(".sp-export", "csv")]);
    const saved = await readFile(await download.path(), "utf8");
    expect(download.suggestedFilename() === made.csv.name && saved === csvNow, `downloaded ${download.suggestedFilename()}, ${saved.length} characters`);
    await sheetPage.waitForFunction(() => /Sparad/.test(document.querySelector(".sp-saved-text").textContent), null, { timeout: 10000 });
    expect(await sheetPage.evaluate(() => document.querySelector(".sp-export").value) === "", "the menu shows its heading again");
    return `${made.xlsx.name}, ${made.csv.name}, ${made.mall.name}; grouped: ${groupedCsv.split("\r\n")[1].slice(0, 40)}`;
  });

  await check("sheet-table-first-column-sum", "nothing of a dependency's: with a summed column shown first, a group's row and the total's show its sum beside their label, at the right end of a cell a column wider, over the elements' own numbers", async () => {
    const seen = await sheetPage.evaluate(async () => {
      const pause = (ms) => new Promise((done) => setTimeout(done, ms));
      const heads = () => [...document.querySelectorAll(".tb-head .tb-cell[data-sort]")];
      const before = heads().length;
      // The walls' type and length shown, grouped on the type (its header's icon), then the type put away:
      // a table of a quantity alone, grouped on a column not shown, as one is set up for a mall.
      document.querySelector(".tb-gear").click();
      await pause(50);
      const only = async (wanted) => {
        for (const box of document.querySelectorAll(".tb-columns-list input[type=checkbox]")) {
          const keep = wanted.test(box.dataset.columnKey);
          if (box.checked !== keep) {
            box.click();
            await pause(20);
          }
        }
      };
      await only(/Qto_WallBaseQuantities.Length$|^Attribut.Typ$/);
      heads().find((c) => c.querySelector(".tb-column-name").textContent === "Typ").querySelector(".tb-group-toggle").click();
      await pause(50);
      await only(/Qto_WallBaseQuantities.Length$/);
      await pause(100);
      const group = document.querySelector(".tb-group");
      const closed = {
        head: heads().map((c) => `${c.querySelector(".tb-column-name").textContent} ${c.offsetWidth}`),
        total: [document.querySelector(".tb-total .tb-label-text")?.textContent, document.querySelector(".tb-total .tb-label-sum")?.textContent],
        group: [group?.dataset.label, group?.querySelector(".tb-merged-text")?.textContent, group?.querySelector(".tb-cell")?.offsetWidth],
      };
      // Opened, the group's sum stands over its elements' numbers: the same right edge.
      group.querySelector(".tb-chevron").click();
      await pause(100);
      const right = (node) => {
        const range = document.createRange();
        range.selectNodeContents(node);
        return Math.round(range.getBoundingClientRect().right);
      };
      const rows = [...document.querySelectorAll(".tb-row[data-guid]")];
      const open = {
        numbers: rows.map((row) => row.querySelector(".tb-cell").textContent),
        // Of the rows that have a number: one of the canary's walls has no length.
        edges: [document.querySelector(".tb-group .tb-merged-text"), ...rows.map((row) => row.querySelector(".tb-cell")).filter((cell) => cell.textContent)].map(right),
      };
      // Back as it was: not grouped, every column shown, the chooser shut.
      document.querySelector(".tb-columns-all").click();
      await pause(50);
      document.querySelector(".tb-group-toggle.tb-on").click();
      await pause(50);
      document.querySelector(".tb-gear").click();
      await pause(50);
      return {
        before, closed, open,
        after: { columns: heads().length, first: heads()[0].offsetWidth, shut: document.querySelector(".tb-columns").hidden, sums: document.querySelectorAll(".tb-label-sum").length },
      };
    });
    const number = (text) => Number(String(text).replace(/\s/g, "").replace(",", "."));
    const sum = seen.open.numbers.reduce((total, text) => total + number(text), 0);
    // The label's 250 and a column's 150 - and, as every table, as wide as the view (lineLayout's room).
    expect(/^Length \d+$/.test(seen.closed.head.join()) && Number(seen.closed.head[0].split(" ")[1]) >= 400, `the head: ${seen.closed.head.join()}`);
    expect(seen.open.numbers.length === 2 && sum > 0, `the walls' lengths: ${seen.open.numbers.join(" + ")}`);
    expect(seen.closed.group[0] === "Wall type 200" && number(seen.closed.group[1]) === sum && `Length ${seen.closed.group[2]}` === seen.closed.head[0],
      `the group's row: ${JSON.stringify(seen.closed.group)}, the walls' lengths add to ${sum}`);
    expect(/^Totalt · 2 /.test(seen.closed.total[0] ?? "") && number(seen.closed.total[1]) === sum, `the total's row: ${JSON.stringify(seen.closed.total)}`);
    expect(seen.open.edges.length >= 2 && seen.open.edges.every((edge) => Math.abs(edge - seen.open.edges[0]) <= 1),
      `the right edges of the sum and of the numbers under it: ${seen.open.edges.join(", ")}`);
    expect(seen.after.columns === seen.before && seen.after.first >= 250 && seen.after.shut && seen.after.sums === 0, `put back: ${JSON.stringify(seen.after)} (${seen.before} columns before)`);
    return `Wall type 200: ${seen.closed.group[1]} = ${seen.open.numbers.join(" + ")}, under a head of ${seen.closed.head.join()} px`;
  });

  await check("sheet-table-fills-its-view", "nothing of a dependency's: the table's columns reach to its right edge when they are fewer than its width, and again when the view is resized; more than it holds, they scroll sideways", async () => {
    const measure = () => sheetPage.evaluate(() => {
      const scroll = document.querySelector(".tb-scroll");
      const head = document.querySelector(".tb-head");
      return { view: scroll.clientWidth, line: head.offsetWidth, scrolls: scroll.scrollWidth > scroll.clientWidth + 1, columns: head.querySelectorAll(".tb-cell[data-sort]").length };
    });
    await sheetPage.evaluate(async () => {
      const pause = (ms) => new Promise((done) => setTimeout(done, ms));
      document.querySelector(".tb-gear").click();
      await pause(50);
      document.querySelector(".tb-columns-none").click();
      await pause(50);
      document.querySelector(".tb-gear").click();
      await pause(100);
    });
    const one = await measure();
    expect(one.columns === 1 && one.line === one.view && !one.scrolls, `one column: ${JSON.stringify(one)}`);
    // Another width: the panes' splitter is dragged, and the line follows the view.
    const before = await sheetPage.viewportSize();
    await sheetPage.setViewportSize({ width: before.width - 180, height: before.height });
    await sheetPage.waitForTimeout(400);
    const narrower = await measure();
    expect(narrower.view < one.view && narrower.line === narrower.view && !narrower.scrolls, `narrower: ${JSON.stringify(narrower)}, from ${JSON.stringify(one)}`);
    await sheetPage.setViewportSize(before);
    await sheetPage.waitForTimeout(400);
    await sheetPage.evaluate(async () => {
      const pause = (ms) => new Promise((done) => setTimeout(done, ms));
      document.querySelector(".tb-gear").click();
      await pause(50);
      document.querySelector(".tb-columns-all").click();
      await pause(50);
      document.querySelector(".tb-gear").click();
      await pause(100);
    });
    const all = await measure();
    // Every column: wider than the view, at their own widths, and it scrolls.
    expect(all.columns > 1 && (all.scrolls ? all.line > all.view : all.line === all.view), `every column: ${JSON.stringify(all)}`);
    return `one column ${one.line} of ${one.view} px, ${narrower.line} of ${narrower.view} px narrower; ${all.columns} columns ${all.line} px in ${all.view}`;
  });

  await check("sheet-whole-building", "fragments' getSpatialStructure still gives the tree the engine reads an element's storey from (classes and items in turn, a storey's elements under it); and the page's first choice is the whole building: every class in one table, each row with its class, grouped on it to begin with, written out with the classes as its query", async () => {
    // The classes, not the malls (the standard ones are there from the start, in their optgroup).
    const options = await sheetPage.evaluate(() => [...document.querySelectorAll(".sp-class > option")].map((o) => ({ value: o.value, text: o.textContent })));
    const classes = options.filter((o) => o.value && o.value !== "*");
    const total = classes.reduce((sum, o) => sum + Number(/\((\d+)\)$/.exec(o.text)[1]), 0);
    // First in the list, and no "choose a class" before it: with a model open the table is never of nothing.
    expect(options[0].value === "*" && options[0].text === `Hela byggnaden (${total})` && classes.length > 1, `the choices begin: ${options.slice(0, 3).map((o) => o.text).join(" | ")}`);
    await choose("*");
    await sheetPage.waitForFunction(() => /kolumner/.test(document.querySelector(".sp-count").textContent), null, { timeout: 60000 });
    const seen = await sheetPage.evaluate(async () => {
      const sep = String.fromCharCode(0x2063);
      const state = window.bench.page();
      const value = (row, name) => row.values[`Attribut${sep}${name}`] ?? "";
      const tally = {};
      for (const row of state.rows) {
        tally[value(row, "Klass")] = (tally[value(row, "Klass")] ?? 0) + 1;
      }
      const file = async (kind) => {
        const made = await window.bench.export(kind);
        let binary = "";
        for (let at = 0; at < made.bytes.length; at += 0x8000) {
          binary += String.fromCharCode(...made.bytes.subarray(at, at + 0x8000));
        }
        return { name: made.name, base64: btoa(binary) };
      };
      return {
        rows: state.rows.length,
        tally,
        storeys: state.rows.map((row) => `${value(row, "Name")}: ${value(row, "Våning") || "-"}`),
        buildings: state.rows.filter((row) => value(row, "Byggnad")).length,
        count: document.querySelector(".sp-count").textContent,
        chips: [...document.querySelectorAll(".tb-group-toggle.tb-on")].map((b) => b.closest("[data-sort]").querySelector(".tb-column-name").textContent),
        groups: [...document.querySelectorAll(".tb-group")].map((e) => e.dataset.label),
        head: [...document.querySelectorAll(".tb-head .tb-cell[data-sort] .tb-column-name")].map((e) => e.textContent),
        kept: JSON.parse(localStorage.getItem("modellvisaren.sheet.state") ?? "{}").layouts?.["*"] ?? null,
        mall: await file("mall"),
        csv: await file("csv"),
      };
    });
    // The checks after this one are of the walls' table again, whatever is found here.
    await choose("IFCWALL");
    expect(seen.rows === total, `${seen.rows} rows of ${total} elements`);
    expect(seen.tally.IfcWall === 2 && seen.tally.IfcSlab === 1 && Object.keys(seen.tally).length === classes.length, `rows by class: ${JSON.stringify(seen.tally)}`);
    // The walls stand on the canary's one storey; with one building there is no column for it.
    expect(seen.storeys.filter((s) => /^Wall [AB]: Plan 1$/.test(s)).length === 2 && seen.buildings === 0, `where they stand: ${seen.storeys.join(", ")}; ${seen.buildings} rows with a building`);
    expect(seen.chips.join() === "Klass" && seen.head[0] === "Klass" && seen.head.includes("Våning") && seen.groups.length > 0 && seen.groups.every((g) => g in seen.tally),
      `grouped on ${seen.chips.join()}, columns ${seen.head.join()}, groups ${seen.groups.join()}`);
    // How it starts out is not kept as a choice of the person's.
    expect(seen.kept === null, `kept for the whole building: ${JSON.stringify(seen.kept)}`);
    const parts = unzip(new Uint8Array(Buffer.from(seen.mall.base64, "base64")));
    const mall = parts.find((f) => f.name === "xl/worksheets/sheet1.xml").text;
    const cell = (ref, text) => new RegExp(`<c r="${ref}"(?: s="\\d+")? t="inlineStr"><is><t xml:space="preserve">${text}</t>`);
    const query = Object.keys(seen.tally).sort().join(", ");
    expect(seen.mall.name === "Template Alla klasser.xlsx" && cell("B1", query).test(mall), `the mall ${seen.mall.name} asks for: ${/<c r="B1"[^>]*>.*?<t[^>]*>(.*?)<\/t>/.exec(mall)?.[1]}, wanted ${query}`);
    expect(cell("A4", "GROUP").test(mall) && cell("A5", "class").test(mall) && mall.includes(">storey.Name</t>") && !mall.includes(">COUNT</t>") && !mall.includes(">GlobalId</t>"),
    "the mall groups on the class, has the storey as a column, and neither a count nor a GlobalId: the table does not show them");
    // What is written out is what the table lists: with the sheet open and its box ticked, the classes the sheet draws.
    const csv = Buffer.from(seen.csv.base64, "base64").toString("utf8").split("\r\n");
    expect(seen.csv.name === "canary - Alla klasser.csv" && csv[0].startsWith("class,") && !csv[0].split(",").includes("st")
      && csv.slice(1, -1).map((line) => line.split(",")[0]).join() === seen.groups.join(), `the CSV ${seen.csv.name}: ${csv.join(" / ")}; the table's groups: ${seen.groups.join()}`);
    return `${seen.count}; ${Object.entries(seen.tally).map(([name, n]) => `${name} ${n}`).join(", ")}; walls on Plan 1`;
  });

  await check("sheet-box-and-isolate", "nothing of a dependency's: the section tool's Box and Isolera are of what is lit in the Ritning tab - off with nothing lit, and Isolera draws that alone in the model, following another row picked (not a click in the model), until it is pressed again", async () => {
    const tools = () => sheetPage.evaluate(async () => {
      const button = (name) => document.querySelector(`#viewer [data-mv="section-${name}"]`);
      let drawn = 0;
      for (const entry of window.bench.models()) {
        const shown = await entry.model.visibleOf([...(await entry.model.drawnIds())]);
        drawn += Array.from(shown).filter(Boolean).length;
      }
      return {
        box: !button("box").disabled, isolate: !button("isolate").disabled, on: button("isolate").classList.contains("on"),
        label: button("isolate").textContent.trim(), drawn, lit: window.bench.page().pick?.guids.length ?? 0, alone: window.bench.viewer.isolated?.length ?? 0,
      };
    });
    const press = async () => {
      await sheetPage.click('#viewer [data-mv="section-isolate"]');
      await idle();
    };
    // Whatever fails below, the checks after this one start with nothing isolated and nothing lit.
    try {
      const before = await tools();
      expect(!before.box && !before.isolate && before.lit === 0 && before.label === "Isolera", `with nothing lit: ${JSON.stringify(before)}`);
      // One wall, lit from the table.
      await sheetPage.locator(".tb-row[data-guid] .tb-cell").first().click({ modifiers: ["Alt"] });
      await sheetPage.waitForFunction(() => window.bench.page().pick, null, { timeout: 10000 });
      await idle();
      const lit = await tools();
      expect(lit.box && lit.isolate && !lit.on && lit.lit === 1, `with a wall lit: ${JSON.stringify(lit)}`);
      await press();
      const alone = await tools();
      expect(alone.on && alone.alone === 1 && alone.drawn === 1, `isolated: ${JSON.stringify(alone)}, of ${lit.drawn} drawn before`);
      // Another row picked while it is on: that row is isolated instead of the first (reported from 1.0.54).
      const first = await sheetPage.evaluate(() => window.bench.viewer.isolated?.[0]);
      await sheetPage.locator(`.tb-row[data-guid]:not([data-guid="${first}"]) .tb-cell`).first().click({ modifiers: ["Alt"] });
      await sheetPage.waitForFunction((was) => window.bench.page().pick && window.bench.page().pick.guid !== was, first, { timeout: 10000 });
      await idle();
      const moved = await tools();
      const follows = await sheetPage.evaluate(() => ({ now: window.bench.viewer.isolated?.[0], lit: window.bench.page().pick?.guid }));
      expect(moved.on && moved.alone === 1 && moved.drawn === 1 && follows.now === follows.lit && follows.now !== first,
        `another row while isolated: ${JSON.stringify({ ...moved, ...follows, first })}`);
      // A click in the model, which can only hit what is isolated, does not narrow it to the one element clicked.
      await sheetPage.evaluate(([a, b]) => window.bench.viewer.isolate([a, b]), [follows.now, first]);
      await sheetPage.evaluate((guid) => window.bench.viewer.selectGuid(guid), first);
      await sheetPage.waitForFunction((guid) => window.bench.page().pick?.guid === guid, first, { timeout: 10000 });
      await idle();
      const clicked = await tools();
      expect(clicked.on && clicked.alone === 2 && clicked.drawn === 2 && clicked.lit === 1, `a click in the model while isolated: ${JSON.stringify(clicked)}`);
      // Lit off, the isolation stays until its button is pressed again (the model's selection let go too, so nothing is left to isolate).
      await sheetPage.evaluate(() => window.bench.viewer.clearSelection());
      await sheetPage.keyboard.press("Escape");
      await idle();
      const kept = await tools();
      expect(kept.on && kept.isolate && kept.drawn === 2 && kept.alone === 2 && kept.lit === 0, `after Esc: ${JSON.stringify(kept)}`);
      await press();
      const after = await tools();
      expect(!after.on && !after.isolate && after.drawn === lit.drawn && after.alone === 0, `pressed again: ${JSON.stringify(after)}`);
      return `1 of ${lit.drawn} drawn while isolated, followed to another row, all back after`;
    } finally {
      await sheetPage.evaluate(() => window.bench.viewer.isolated && window.bench.viewer.isolate(null));
      await sheetPage.keyboard.press("Escape");
      await idle();
    }
  });

  await check("sheet-room-box", "nothing of a dependency's: a Box around rooms is the rooms' own - they are drawn whole, see-through and dashed (setUncutGuids) and not as elements, with the building around them cut to the Box, held with nothing lit until the Box is off; a Box around a wall draws nothing whole", async () => {
    const was = await sheetPage.evaluate(() => window.bench.page().class);
    const state = () => sheetPage.evaluate(async () => {
      let rooms = 0;
      let other = 0;
      for (const entry of window.bench.models()) {
        const spaces = new Set(entry.classes?.get("IFCSPACE")?.ids ?? []);
        const ids = [...(await entry.model.drawnIds())];
        const shown = await entry.model.visibleOf(ids);
        ids.forEach((id, i) => {
          if (shown[i]) {
            spaces.has(id) ? rooms++ : other++;
          }
        });
      }
      const page = window.bench.page();
      return { rooms, other, whole: window.bench.uncut.parts.length, boxed: page.boxed, held: page.boxRooms.length, on: window.bench.viewer.sectionBoxOn, lit: page.pick?.guids.length ?? 0 };
    });
    const settle = idle;
    const box = async () => {
      await sheetPage.click('#viewer [data-mv="section-box"]');
      await settle();
    };
    const light = async () => {
      await sheetPage.locator(".tb-row[data-guid] .tb-cell").first().click({ modifiers: ["Alt"] });
      await sheetPage.waitForFunction(() => window.bench.page().pick, null, { timeout: 10000 });
      await settle();
    };
    // Whatever fails below, the checks after this one get the walls' table on the sheet back, with no Box.
    try {
      // A wall: the Box as it was.
      await choose("IFCWALL");
      await light();
      const wallBefore = await state();
      await box();
      const wall = await state();
      expect(wall.on && wall.boxed && wall.held === 0 && wall.whole === 0 && wall.other === wallBefore.other, `a Box around a wall: ${JSON.stringify(wall)}, before ${JSON.stringify(wallBefore)}`);
      await box();
      await sheetPage.keyboard.press("Escape");
      // A room. The sheet shows none: the table is of the whole model while this is tried.
      await sheetPage.uncheck(".sp-only-box");
      await choose("IFCSPACE");
      await settle();
      const before = await state();
      expect(before.rooms > 0 && before.other === 0 && before.whole === 0 && !before.boxed, `the rooms' table before: ${JSON.stringify(before)}`);
      await light();
      await box();
      const boxedNow = await state();
      expect(boxedNow.on && boxedNow.boxed && boxedNow.held === 1 && boxedNow.whole > 0 && boxedNow.rooms === 0 && boxedNow.other > 0, `a Box around a room: ${JSON.stringify(boxedNow)}`);
      // Nothing lit: the Box keeps its room.
      await sheetPage.keyboard.press("Escape");
      await settle();
      const kept = await state();
      expect(kept.lit === 0 && kept.held === 1 && kept.whole === boxedNow.whole && kept.rooms === 0 && kept.other === boxedNow.other, `after Esc: ${JSON.stringify(kept)}`);
      await box();
      const after = await state();
      expect(!after.on && !after.boxed && after.held === 0 && after.whole === 0 && after.rooms === before.rooms && after.other === 0, `the Box off: ${JSON.stringify(after)}`);
      // In the whole building's table a room is a row and not drawn: in a Box it is, whole, the building as it was.
      await choose("*");
      await settle();
      const guid = await sheetPage.evaluate(() => window.bench.page().rows.find((row) => row.category === "IFCSPACE")?.guid);
      const wholeBefore = await state();
      await sheetPage.evaluate((g) => window.bench.light(g), guid);
      await settle();
      await box();
      const both = await state();
      expect(both.boxed && both.held === 1 && both.whole > 0 && both.rooms === 0 && both.other === wholeBefore.other, `a room of the whole building in a Box: ${JSON.stringify(both)}, before ${JSON.stringify(wholeBefore)}`);
      await box();
      await sheetPage.keyboard.press("Escape");
      await sheetPage.check(".sp-only-box");
      await choose(was);
      // The table's rows are in before its outlines are laid on the sheet: the next check clicks one.
      await settle();
      return `${boxedNow.whole} parts drawn whole, ${boxedNow.other} of the building around; the same for a room of the whole building's table`;
    } finally {
      if (await sheetPage.evaluate(() => window.bench.viewer.sectionBoxOn)) {
        await box();
      }
      await sheetPage.keyboard.press("Escape");
      await sheetPage.check(".sp-only-box");
      if (await sheetPage.evaluate(() => window.bench.page().class) !== was) {
        await choose(was);
      }
      await settle();
    }
  });

  await check("sheet-click-lights-all-three", "a click on an element's outline on the sheet lights it there, in the table and in the model (setGuidColours), and Esc lets it go", async () => {
    const outline = sheetPage.locator(".sv-item").first();
    const box = await outline.boundingBox();
    await sheetPage.mouse.click(box.x + 3, box.y + box.height / 2);
    await sheetPage.waitForFunction(() => window.bench.page().pick, null, { timeout: 10000 });
    const lit = await sheetPage.evaluate(async () => {
      const page = window.bench.page();
      const [guid] = page.pick.guids;
      const model = window.bench.models()[0].model;
      const [localId] = await model.localIdsOf([guid]);
      await window.bench.idle();
      return {
        guid,
        debug: JSON.stringify({ pick: page.pick, cls: page.class, listed: page.listed.map((r) => r.guid), hidden: page.hidden, items: document.querySelectorAll(".sv-item").length, rows: document.querySelectorAll(".tb-row[data-guid]").length, boxed: page.boxed }),
        sheet: document.querySelectorAll(".sv-item.sv-lit").length,
        table: document.querySelectorAll(".tb-row.tb-lit").length,
        colour: (await model.coloursOf([localId]))[0],
      };
    });
    expect(lit.sheet === 1 && lit.table === 1, `lit on the sheet ${lit.sheet}, in the table ${lit.table} ${lit.debug}`);
    expect(lit.colour === "f59e0b", `the wall's colour in the model: ${lit.colour}`);
    await sheetPage.keyboard.press("Escape");
    const after = await sheetPage.evaluate(() => ({ pick: window.bench.page().pick, lit: document.querySelectorAll(".sv-lit, .tb-lit").length }));
    expect(after.pick === null && after.lit === 0, `after Esc: ${JSON.stringify(after)}`);
    return `${lit.guid} amber in all three`;
  });

  await check("sheet-table-groups-and-checks", "grouping gives a row per value with its count; a checkmark is drawn on the sheet and asked to be kept", async () => {
    const grouped = await sheetPage.evaluate(async () => {
      [...document.querySelectorAll(".tb-th[data-sort]")].find((th) => th.querySelector(".tb-column-name").textContent === "Name")
        .querySelector(".tb-group-toggle").click();
      await window.bench.idle();
      const groups = [...document.querySelectorAll(".tb-group")].map((e) => e.dataset.label);
      document.querySelector(".tb-group input[data-check]").click();
      await window.bench.idle();
      return {
        groups,
        checked: window.bench.page().checked.length,
        onSheet: document.querySelectorAll(".sv-item.sv-checked").length,
        kept: JSON.parse(localStorage.getItem("modellvisaren.sheet.state") ?? "{}"),
      };
    });
    expect(grouped.groups.join() === "Wall A,Wall B", `groups: ${grouped.groups.join()}`);
    expect(grouped.checked === 1 && grouped.onSheet === 1, `checked ${grouped.checked}, green on the sheet ${grouped.onSheet}`);
    expect(grouped.kept.checked?.length === 1 && grouped.kept.class === "IFCWALL", `kept: ${JSON.stringify(grouped.kept)}`);
    return "2 groups, 1 check kept";
  });

  await check("sheet-model-on-the-sheet", "what laying the model on a sheet leans on: getItemsData gives one named attribute without the sets (readAttributes), getBoxes gives each item's own box in the scene (boxesOfGuids), getItemsGeometry gives positions, indices and a transform (trianglesOfGuids)", async () => {
    const read = await sheetPage.evaluate(async () => {
      const { viewer } = window.bench;
      const tags = await viewer.readAttributes(["Tag"]);
      const walls = tags.filter((t) => ["1001", "1002"].includes(t.values.Tag)).map((t) => t.guid).sort();
      const boxes = await viewer.boxesOfGuids(walls);
      const model = window.bench.models()[0].model;
      const [localId] = await model.localIdsOf([walls[0]]);
      const single = await model.boxOf([localId]);
      const triangles = (await viewer.trianglesOfGuids([walls[0]])).get(walls[0]);
      let inside = true;
      const box = boxes.get(walls[0]);
      for (let i = 0; i < triangles.length; i += 3) {
        for (let k = 0; k < 3; k++) {
          inside &&= triangles[i + k] >= box.min[k] - 0.001 && triangles[i + k] <= box.max[k] + 0.001;
        }
      }
      return {
        tags: tags.length,
        keys: [...new Set(tags.flatMap((t) => Object.keys(t.values)))],
        walls,
        box,
        same: box.min.every((v, k) => Math.abs(v - single.min.toArray()[k]) < 1e-6) && box.max.every((v, k) => Math.abs(v - single.max.toArray()[k]) < 1e-6),
        triangles: triangles.length / 9,
        inside,
      };
    });
    expect(read.walls.join() === "1Canary0000000000000WA,1Canary0000000000000WB", `walls by Tag: ${read.walls.join()}`);
    expect(read.keys.join() === "Tag", `attributes read: ${read.keys.join()}`);
    expect(read.same, `getBoxes and getMergedBox disagree on wall A: ${JSON.stringify(read.box)}`);
    // Wall A in the scene: 10 m along x, 3 m high, 0.2 m thick toward -z.
    expect(Math.abs(read.box.max[0] - read.box.min[0] - 10) < 0.01 && Math.abs(read.box.max[1] - read.box.min[1] - 3) < 0.01, `wall A's box: ${JSON.stringify(read.box)}`);
    expect(read.triangles === 12 && read.inside, `wall A: ${read.triangles} triangles, inside its box: ${read.inside}`);
    return `${read.tags} elements' Tags, wall A 12 triangles in its box`;
  });

  await check("sheet-views-open-and-close", "the app closes and opens each of the three views (`panes`): a closed one is gone with its splitter and the others take its room; what was picked meanwhile is lit in the sheet and the model when they are back", async () => {
    const state = () => sheetPage.evaluate(() => {
      const width = (selector) => Math.round(document.querySelector(selector).getBoundingClientRect().width);
      return {
        sheet: width(".sp-sheet"), model: width(".sp-model"), table: width(".sp-table"),
        splitters: [...document.querySelectorAll(".sp-split")].filter((s) => s.getBoundingClientRect().width > 0).length,
      };
    });
    const panes = (sheet, model, table) => sheetPage.evaluate((p) => window.bench.receive({ type: "panes", ...p }), { sheet, model, table });
    const all = await state();
    expect(all.sheet > 100 && all.model > 100 && all.table > 100 && all.splitters === 2, `all three: ${JSON.stringify(all)}`);
    await panes(false, true, true);
    const noSheet = await state();
    expect(noSheet.sheet === 0 && noSheet.splitters === 1 && noSheet.model > all.model, `without the sheet: ${JSON.stringify(noSheet)}`);
    await panes(true, false, true);
    const noModel = await state();
    expect(noModel.model === 0 && noModel.splitters === 1 && noModel.sheet > 100 && noModel.table > 100, `without the model: ${JSON.stringify(noModel)}`);
    await panes(false, false, true);
    const tableOnly = await state();
    expect(tableOnly.sheet === 0 && tableOnly.model === 0 && tableOnly.splitters === 0 && tableOnly.table > all.table, `the table alone: ${JSON.stringify(tableOnly)}`);
    // Picked with both other views closed: nothing to turn or frame in, and nothing fails.
    await sheetPage.locator(".tb-group .tb-merged-text").first().click();
    await sheetPage.waitForFunction(() => window.bench.page().pick, null, { timeout: 10000 });
    await panes(true, true, true);
    await sheetPage.waitForFunction(() => window.bench.sheet.debug.view.zoom > 0 && document.querySelectorAll(".sv-item.sv-lit").length === 1, null, { timeout: 10000 });
    const back = await state();
    expect(back.sheet > 100 && back.model > 100 && back.table > 100 && back.splitters === 2, `all three again: ${JSON.stringify(back)}`);
    const lit = await sheetPage.evaluate(async () => {
      const [guid] = window.bench.page().pick.guids;
      const model = window.bench.models()[0].model;
      const [localId] = await model.localIdsOf([guid]);
      await window.bench.idle();
      const canvas = window.bench.viewer.canvas;
      return { colour: (await model.coloursOf([localId]))[0], canvas: [canvas.clientWidth, canvas.clientHeight], sheetZoom: window.bench.sheet.debug.view.zoom };
    });
    expect(lit.colour === "f59e0b" && lit.canvas[0] > 100 && lit.canvas[1] > 100, `the model, back: ${JSON.stringify(lit)}`);
    await sheetPage.keyboard.press("Escape");
    return `sheet ${back.sheet} px, model ${back.model} px, table ${back.table} px, each closed and opened`;
  });

  await check("sheet-whole-model", "with no sheet chosen (`sheets` with `current` null, the app's 3D-modell) the sheet's view is gone and the table holds every element of the class, not only the sheet's; choosing the sheet brings both back", async () => {
    // The slab is in the model and not drawn by the sheet: listed only without the sheet.
    await choose("IFCSLAB");
    const list = [{ id: "1", name: "canary-sheet.pdf", url: "/sheet/canary-sheet.pdf" }];
    const withSheet = await sheetPage.evaluate(() => window.bench.page().listed.length);
    expect(withSheet === 0, `the slab listed with the sheet chosen: ${withSheet}`);
    await sheetPage.evaluate((sheets) => window.bench.receive({ type: "sheets", sheets, current: null }), list);
    await sheetPage.waitForFunction(() => window.bench.page().sheetId === null && window.bench.page().listed.length === 1, null, { timeout: 10000 });
    const whole = await sheetPage.evaluate(() => ({
      sheet: document.querySelector(".sp-sheet").getBoundingClientRect().width,
      asked: !document.querySelector(".sp-only").hidden,
      count: document.querySelector(".sp-count").textContent,
    }));
    expect(whole.sheet === 0 && !whole.asked, `the whole model: ${JSON.stringify(whole)}`);
    await sheetPage.evaluate((sheets) => window.bench.receive({ type: "sheets", sheets, current: "1" }), list);
    await sheetPage.waitForFunction(() => window.bench.page().sheetInfo && window.bench.page().listed.length === 0
      && document.querySelector(".sp-sheet").getBoundingClientRect().width > 100, null, { timeout: 30000 });
    await choose("IFCWALL");
    return whole.count;
  });

  await check("sheet-several-models", "a second model beside the first: the classes count both, an element both hold is ONE row naming both files, and the sheet outlines it once", async () => {
    await sheetPage.evaluate(() => window.bench.add("/model/canary.ifc"));
    await sheetPage.waitForFunction(() => window.bench.models().length === 2
      && /\(4\)/.test([...document.querySelector(".sp-class").options].find((o) => o.value === "IFCWALL")?.textContent ?? "")
      && window.bench.page().rows.length === 2 && window.bench.page().rows.every((r) => r.models.length === 2), null, { timeout: 60000 });
    await sheetPage.waitForFunction(() => window.bench.sheet.debug.paths === 2, null, { timeout: 10000 });
    const state = await sheetPage.evaluate(() => {
      const page = window.bench.page();
      return { rows: page.rows.length, listed: page.listed.length, outlines: window.bench.sheet.debug.paths, foreign: page.foreign, tags: page.tags };
    });
    expect(state.rows === 2 && state.listed === 2 && state.outlines === 2, `two models, one building: ${JSON.stringify(state)}`);
    // Two walls drawn are too few to fit a view, so nothing says either model is another file's.
    expect(state.foreign.length === 0, `foreign: ${state.foreign.join()}`);
    return `2 models, 2 rows, ${state.tags} Tags read`;
  });

  await check("sheet-optional", "without a sheet the page is the model and the table: the sheet's pane is gone, every element of the class is listed, and a row still lights the model", async () => {
    const alone = await newPage({ url: `${origin}/sheet.html?model=/model/${NAME}` });
    try {
      await alone.page.waitForFunction(() => [...document.querySelector(".sp-class").options].some((o) => o.value === "IFCWALL"), null, { timeout: 60000 });
      await alone.page.selectOption(".sp-class", "IFCWALL");
      await alone.page.waitForFunction(() => window.bench.page().rows.length === 2, null, { timeout: 60000 });
      await alone.page.locator(".tb-row[data-guid] .tb-cell").first().click({ modifiers: ["Alt"] });
      await alone.page.waitForFunction(() => window.bench.page().pick, null, { timeout: 10000 });
      const state = await alone.page.evaluate(() => ({
        sheetPane: document.querySelector(".sp-sheet").getBoundingClientRect().width,
        modelPane: document.querySelector(".sp-model").getBoundingClientRect().width,
        listed: window.bench.page().listed.length,
        box: document.querySelector(".sp-only-box").disabled,
        lit: document.querySelectorAll(".tb-row.tb-lit").length,
      }));
      expect(state.sheetPane === 0 && state.modelPane > 200, `panes: sheet ${state.sheetPane}, model ${state.modelPane}`);
      expect(state.listed === 2 && state.box && state.lit === 1, JSON.stringify(state));
      expect(alone.record.errors.length === 0, alone.record.errors.slice(0, 3).join("; "));
      return "model and table, 2 walls listed";
    } finally {
      await alone.page.close();
    }
  });

  await check("sheet-embedded", "inside a host page (`?embed`, a portal's same-origin iframe) the page has no Öppna IFC of its own and opens what the host sends: an `open` carrying a viewer source (a plain URL here), heard back on the window's \"viewer\" event", async () => {
    const hosted = await newPage({ url: `${origin}/sheet.html?embed`, before: () => {
      window.heard = [];
      window.addEventListener("viewer", (event) => window.heard.push(event.detail));
    } });
    try {
      await hosted.page.waitForFunction(() => window.heard.some((m) => m.type === "ready"), null, { timeout: 60000 });
      const own = await hosted.page.evaluate(() => Boolean(document.querySelector(".sp-ifc-open, .sp-ifc-close")));
      expect(!own, "the page shows its own Öppna IFC / Stäng in embed mode");
      await hosted.page.evaluate(() => window.viewer.receive({
        type: "open", id: "embedded-1", name: "canary.ifc", source: { url: "/fixtures/canary.ifc", cacheKey: `embed-canary-${Date.now()}` },
      }));
      await hosted.page.waitForFunction(() => [...document.querySelector(".sp-class").options].some((o) => o.value === "IFCWALL"), null, { timeout: 60000 });
      await hosted.page.selectOption(".sp-class", "IFCWALL");
      await hosted.page.waitForFunction(() => window.bench.page().rows.length === 2, null, { timeout: 60000 });
      const opened = await hosted.page.evaluate(() => window.heard.filter((m) => m.type === "opened").length);
      expect(opened === 1, `"opened" heard ${opened} times`);
      expect(hosted.record.errors.length === 0, hosted.record.errors.slice(0, 3).join("; "));
      return "opened from the host, 2 walls listed";
    } finally {
      await hosted.page.close();
    }
  });

  await check("sheet-as-the-app", "with chrome.webview there the page takes open, sheets and state from the host and posts ready, opened, sheet-opened and its state, as Views/ModelViewer.xaml.cs expects", async () => {
    const hosted = await newPage({ url: `${origin}/sheet.html?lang=sv&theme=dark&spaces=0`, before: asApp });
    try {
      const said = (type) => hosted.page.waitForFunction((t) => window.host.posted.some((m) => m.type === t), type, { timeout: 60000 });
      await said("ready");
      await hosted.page.evaluate(async () => {
        const { size } = await fetch("/model/canary.ifc?size").then((r) => r.json());
        window.host.send({ type: "state", value: { class: "IFCWALL", checked: ["1Canary0000000000000WB"] } });
        window.host.send({ type: "sheets", sheets: [{ id: "7", name: "canary-sheet.pdf", url: "/sheet/canary-sheet.pdf" }], current: "7" });
        window.host.send({ type: "open", id: 1, url: "/model/canary.ifc", name: "canary.ifc", size, slice: 33554432, cacheKey: "as-the-app" });
      });
      await said("opened");
      await said("sheet-opened");
      // The class the state names is read by itself, and the kept checkmark is drawn.
      await hosted.page.waitForFunction(() => window.bench.page().listed.length === 2 && document.querySelectorAll(".sv-item.sv-checked").length === 1, null, { timeout: 60000 });
      await hosted.page.locator(".tb-row[data-guid] input[data-check]").first().click();
      await said("state");
      // The app's switches: a view closed, and opened again.
      await hosted.page.evaluate(() => window.host.send({ type: "panes", sheet: true, model: false, table: true }));
      const closed = await hosted.page.evaluate(() => document.querySelector(".sp-model").getBoundingClientRect().width);
      expect(closed === 0, `the model's view, closed by the app: ${closed} px`);
      await hosted.page.evaluate(() => window.host.send({ type: "panes", sheet: true, model: true, table: true }));
      const told = await hosted.page.evaluate(() => ({
        sheet: window.host.posted.find((m) => m.type === "sheet-opened"),
        state: window.host.posted.filter((m) => m.type === "state").at(-1).value,
        failed: window.host.posted.filter((m) => m.type === "failed" || m.type === "sheet-failed").map((m) => m.message),
        visible: getComputedStyle(document.getElementById("app")).visibility,
      }));
      expect(told.sheet.id === "7" && told.sheet.elements === 2 && told.sheet.marked === 3, `sheet-opened: ${JSON.stringify(told.sheet)}`);
      expect(told.state.class === "IFCWALL" && told.state.checked.length !== 1, `state: ${JSON.stringify(told.state)}`);
      expect(told.failed.length === 0, told.failed.join("; "));
      expect(told.visible === "visible", `the page's root is ${told.visible}`);
      expect(hosted.record.errors.length === 0, hosted.record.errors.slice(0, 3).join("; "));
      return `sheet 7 opened, state kept with ${told.state.checked.length} checks`;
    } finally {
      await hosted.page.close();
    }
  });

  await check("sheet-export-as-the-app", "in the app the page hands a file over by POSTing it to ./export/{name} and shows where the app says it was saved; its button asks the app to show the file (`reveal`), as Views/ModelViewer.xaml.cs SaveExport answers", async () => {
    const hosted = await newPage({ url: `${origin}/sheet.html?lang=sv&theme=dark&spaces=0&version=9.9.9`, before: asApp });
    try {
      const said = (type) => hosted.page.waitForFunction((t) => window.host.posted.some((m) => m.type === t), type, { timeout: 60000 });
      await said("ready");
      await hosted.page.evaluate(async () => {
        const { size } = await fetch("/model/canary.ifc?size").then((r) => r.json());
        window.host.send({ type: "state", value: { class: "IFCWALL" } });
        window.host.send({ type: "open", id: 1, url: "/model/canary.ifc", name: "canary.ifc", size, slice: 33554432, cacheKey: "export-as-the-app" });
      });
      await said("opened");
      await hosted.page.waitForFunction(() => window.bench.page().listed.length === 2 && !document.querySelector(".sp-export").disabled, null, { timeout: 60000 });
      await hosted.page.selectOption(".sp-export", "xlsx");
      await hosted.page.waitForFunction(() => /Sparad/.test(document.querySelector(".sp-saved-text").textContent), null, { timeout: 30000 });
      const told = await hosted.page.evaluate(async () => {
        const text = document.querySelector(".sp-saved-text");
        const button = document.querySelector(".sp-reveal");
        const shown = !button.hidden;
        button.click();
        const kept = await fetch(`/export/${encodeURIComponent("canary - IfcWall.xlsx")}`);
        return {
          said: text.textContent,
          path: text.title,
          shown,
          kept: kept.ok ? new Uint8Array(await kept.arrayBuffer()).length : 0,
          reveal: window.host.posted.filter((m) => m.type === "reveal").length,
          failed: window.host.posted.filter((m) => m.type === "failed").map((m) => m.message),
        };
      });
      expect(told.said === "Sparad: canary - IfcWall.xlsx" && told.path.endsWith("canary - IfcWall.xlsx"), `the page says: ${JSON.stringify(told)}`);
      expect(told.kept > 2000, `the app was handed ${told.kept} bytes`);
      expect(told.shown && told.reveal === 1, `the button: shown ${told.shown}, reveal asked ${told.reveal} times`);
      // What it was handed is the workbook, and it says which app made it.
      const book = unzip(new Uint8Array(await (await fetch(`${origin}/export/${encodeURIComponent("canary - IfcWall.xlsx")}`)).arrayBuffer()));
      expect(book.find((f) => f.name === "docProps/core.xml").text.includes("Modellvisaren 9.9.9"), "the file's made-with");
      expect(told.failed.length === 0, told.failed.join("; "));
      expect(hosted.record.errors.length === 0, hosted.record.errors.slice(0, 3).join("; "));
      return `${told.said} (${told.kept} bytes), reveal asked`;
    } finally {
      await hosted.page.close();
    }
  });

  await check("sheet-mall-opened", "a format typed in the gear shows in the cells and is row 6 of the mall; that mall opened again through the page's own file input (Mall…) is an entry of the class list, kept in the page's state, sets the table up as it was and writes the same CSV and the same mall; and it can be taken out of the list (mall.js readMall, tableFromMall; selector.js)", async () => {
    const hosted = await newPage({ url: `${origin}/sheet.html?lang=sv&theme=dark&spaces=0&version=9.9.9`, before: asApp });
    try {
      const said = (type) => hosted.page.waitForFunction((t) => window.host.posted.some((m) => m.type === t), type, { timeout: 60000 });
      await said("ready");
      await hosted.page.evaluate(async () => {
        const { size } = await fetch("/model/canary.ifc?size").then((r) => r.json());
        window.host.send({ type: "state", value: { class: "IFCWALL" } });
        window.host.send({ type: "open", id: 1, url: "/model/canary.ifc", name: "canary.ifc", size, slice: 33554432, cacheKey: "mall-opened" });
      });
      await said("opened");
      await hosted.page.waitForFunction(() => window.bench.page().listed.length === 2 && !document.querySelector(".sp-export").disabled, null, { timeout: 60000 });
      // A format for the first column, typed into its field in the gear as a person would.
      const formatted = await hosted.page.evaluate(() => {
        document.querySelector(".tb-gear").click();
        const field = document.querySelector(".tb-columns-list input.tb-format");
        field.value = "upper({{value}})";
        field.dispatchEvent(new Event("change", { bubbles: true }));
        document.querySelector(".tb-gear").click();
        const key = field.dataset.formatKey;
        return {
          key,
          raw: window.bench.page().listed.map((row) => row.values[key]),
          cells: [...document.querySelectorAll('.tb-window [data-column="0"]')].map((c) => c.textContent),
          mark: document.querySelectorAll(".tb-format-mark").length,
        };
      });
      expect(formatted.cells.length === 2 && formatted.cells.every((text, i) => text === String(formatted.raw.find((r) => String(r).toUpperCase() === text) ?? "").toUpperCase() && text !== "")
        && formatted.mark === 1, `the cells through the format: ${JSON.stringify(formatted)}`);
      const exportOf = (kind) => hosted.page.evaluate(async (k) => {
        const file = await window.bench.export(k);
        let binary = "";
        for (let at = 0; at < file.bytes.length; at += 0x8000) {
          binary += String.fromCharCode(...file.bytes.subarray(at, at + 0x8000));
        }
        return { name: file.name, bytes: binary };
      }, kind);
      const before = { csv: await exportOf("csv"), mall: await exportOf("mall") };
      const firstMall = await readMall(Buffer.from(before.mall.bytes, "latin1"), before.mall.name);
      expect(firstMall.columns[0].format === "upper({{value}})" && firstMall.columns.slice(1).every((c) => c.format === ""), `row 6 of the mall: ${JSON.stringify(firstMall.columns.slice(0, 3))}`);
      expect(before.csv.bytes.split("\r\n").slice(1, 3).every((line) => line.split(",")[0] === line.split(",")[0].toUpperCase()), `the CSV goes through the format: ${before.csv.bytes.slice(0, 200)}`);

      // Opened again, through the page's own file input, under another name.
      await hosted.page.setInputFiles(".sp-mall-file", {
        name: "Template Mina väggar.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from(before.mall.bytes, "latin1"),
      });
      await hosted.page.waitForFunction(() => window.bench.page().class === "mall:Mina väggar" && window.bench.page().listed.length === 2
        && /Mina väggar: 2 element/.test(document.querySelector(".sp-saved-text").textContent), null, { timeout: 60000 });
      const opened = await hosted.page.evaluate(() => ({
        option: document.querySelector('.sp-class optgroup option[value="mall:Mina väggar"]')?.textContent,
        chosen: document.querySelector(".sp-class").value,
        cells: [...document.querySelectorAll('.tb-window [data-column="0"]')].map((c) => c.textContent),
        heads: [...document.querySelectorAll(".tb-th .tb-column-name")].length,
        remove: !document.querySelector(".sp-mall-remove").hidden,
        note: document.querySelector(".sp-mall-note").hidden,
        groups: document.querySelectorAll(".tb-window .tb-group").length,
      }));
      expect(opened.option === "Mina väggar (2)" && opened.chosen === "mall:Mina väggar" && opened.remove && opened.note, `the list and the bar: ${JSON.stringify(opened)}`);
      // A mall that is GROUP in every column is a row an element, as the table it was written from was.
      expect(opened.groups === 0 && opened.cells.join() === formatted.cells.join(), `the cells as before: ${opened.cells.join()} / ${formatted.cells.join()}, ${opened.groups} groups`);
      await hosted.page.waitForFunction(() => window.host.posted.some((m) => m.type === "state" && m.value?.malls?.["mall:Mina väggar"]), null, { timeout: 10000 });
      const keptMall = await hosted.page.evaluate(() => [...window.host.posted].reverse().find((m) => m.type === "state").value.malls["mall:Mina väggar"]);
      expect(keptMall.query === firstMall.query && keptMall.columns.length === firstMall.columns.length, `what the page keeps: ${JSON.stringify(keptMall).slice(0, 300)}`);
      const after = { csv: await exportOf("csv"), mall: await exportOf("mall") };
      const againMall = await readMall(Buffer.from(after.mall.bytes, "latin1"), after.mall.name);
      expect(after.csv.bytes === before.csv.bytes, `the CSV set up from the mall is the one it was made from:\n${after.csv.bytes.slice(0, 300)}\n${before.csv.bytes.slice(0, 300)}`);
      expect(after.mall.name === "Template Mina väggar.xlsx" && JSON.stringify({ ...againMall, name: "" }) === JSON.stringify({ ...firstMall, name: "" }),
        `the mall written again: ${after.mall.name} ${JSON.stringify(againMall).slice(0, 300)}`);

      // Out of the list again.
      await hosted.page.click(".sp-mall-remove");
      await hosted.page.waitForFunction(() => !document.querySelector('.sp-class option[value="mall:Mina väggar"]') && window.bench.page().class !== "mall:Mina väggar", null, { timeout: 30000 });
      const failed = await hosted.page.evaluate(() => window.host.posted.filter((m) => m.type === "failed").map((m) => m.message));
      expect(failed.length === 0, failed.join("; "));
      expect(hosted.record.errors.length === 0, hosted.record.errors.slice(0, 3).join("; "));
      return `format in ${formatted.cells.length} cells and row 6; the mall opened through the file input: ${opened.heads} columns, the same CSV and mall; removed`;
    } finally {
      await hosted.page.close();
    }
  });

  await check("sheet-offline-and-clean","the Ritning page fetches nothing off its origin (pdf.js's worker, fonts and decoders are in the bundle) and logs no error", async () => {
    expect(ritning.record.offsite.length === 0, `asked outside: ${ritning.record.offsite.join(", ")}`);
    const failed = await sheetPage.evaluate(() => window.bench.sent.filter((m) => m.type === "failed" || m.type === "sheet-failed"));
    expect(failed.length === 0, failed.map((m) => m.message).join("; "));
    expect(ritning.record.errors.length === 0, ritning.record.errors.slice(0, 5).join("; "));
  });
  await sheetPage.close();
} finally {
  await browser.close();
  await bench.close();
}

const width = Math.max(...results.map((r) => r.name.length));
for (const r of results) {
  console.log(`${r.ok ? "ok  " : "FAIL"}  ${r.name.padEnd(width)}  ${r.detail}${r.ok ? "" : `\n      guards: ${r.guards}`}`);
}
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed} of ${results.length} canary checks passed`);
process.exit(failed > 0 ? 1 : 0);
