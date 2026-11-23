/**
 * The web version end to end, in Chromium, against the real server (web/server/) serving
 * the built site (web/dist), and - for the iPhone app - against the app's own core
 * (ios/, built as `core-host`), which a browser can talk to over plain HTTP exactly as the
 * app's web view does over mv://localhost/:
 *
 *   computer   upload an IFC (the page converts it), it is stored; again: already there;
 *              the properties as a side panel; delete with a confirmation
 *   phone      open from the server, a tap shows the properties sheet, the viewer's tools
 *              stay above it and clear of each other, upright and on its side; a pinch
 *              selects nothing
 *   app        the page knows it is in the app, fetches a model to the device and opens it;
 *              with the server gone, the kept site and the kept model still open
 *
 *   web/deploy/test.sh e2e      (in the Playwright image; build.sh and ios/check.sh first)
 *
 * Screenshots go to web/test-results/. Exits 1 when a check fails.
 */

import { chromium } from "../../../viewer/node_modules/playwright-core/index.mjs";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "../../server/server.mjs";
import { openStore } from "../../server/store.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const web = join(here, "..", "..");
const SITE = join(web, "dist");
const SHOTS = join(web, "test-results");
const IFC = join(web, "..", "viewer", "test", "fixtures", "canary.ifc");
const CORE_HOST = join(web, "..", "ios", ".build", "release", "core-host");
const WALL = "1Canary0000000000000WA";
const WALL_A_FRONT = { eye: [5, 1.5, 10], target: [5, 1.5, 0] };

const results = [];
async function check(name, body) {
  const started = Date.now();
  try {
    const detail = await Promise.race([body(), new Promise((_, stop) => setTimeout(() => stop(new Error("no answer in 120 s")), 120000))]);
    results.push({ name, ok: true, detail: detail ?? "", ms: Date.now() - started });
  } catch (error) {
    results.push({ name, ok: false, detail: String(error?.message ?? error), ms: Date.now() - started });
  }
  const last = results.at(-1);
  console.log(`${last.ok ? "ok  " : "FAIL"}  ${name.padEnd(32)} ${last.detail}`);
}
const expect = (condition, message) => {
  if (!condition) {
    throw new Error(message);
  }
};

// ------------------------------------------------------------------ the server

await mkdir(SHOTS, { recursive: true });
const data = await mkdtemp(join(tmpdir(), "mv-e2e-"));
const store = await openStore(join(data, "store"), { reserve: 0 });
let server;
let port = 0;
async function startServer() {
  server = createServer(createApp({ store, site: SITE, diag: join(data, "diag"), info: { version: "e2e" } }));
  await new Promise((done) => server.listen(port, "127.0.0.1", done));
  port = server.address().port;
}
async function stopServer() {
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
}
await startServer();
const base = `http://127.0.0.1:${port}`;
const api = async (path) => (await fetch(`${base}/${path}`)).json();
const slice = async (entry, offset, length) => Buffer.from(await (await fetch(`${base}/api/models/${entry.id}?offset=${offset}&length=${length}`)).arrayBuffer());

const browser = await chromium.launch({ channel: "chromium", args: ["--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });

/** A page with its errors recorded; the 404 of app/status in a browser is how it knows it is no app. */
async function open(url, options = {}) {
  const page = await browser.newPage(options);
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error" && !/app\/status|404/.test(message.text())) {
      errors.push(message.text());
    }
  });
  await page.goto(url);
  await page.waitForFunction(() => window.modellvisaren?.viewer, null, { timeout: 30000 });
  await page.evaluate(() => window.modellvisaren.viewer.ready);
  return { page, errors };
}

const settle = (page, ms = 400) => page.evaluate((wait) => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, wait)))), ms);
const boxOf = (page, selector) => page.evaluate((s) => {
  const element = document.querySelector(s);
  if (!element || element.hidden || element.offsetParent === null && getComputedStyle(element).position !== "fixed") {
    return null;
  }
  const r = element.getBoundingClientRect();
  return { top: r.top, right: r.right, bottom: r.bottom, left: r.left, width: r.width, height: r.height };
}, selector);
const overlap = (a, b) => a && b && a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;

async function fingersOn(page) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type, points) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  return {
    async tap(x, y) {
      await send("touchStart", [[x, y]]);
      await send("touchEnd", []);
    },
    async gesture(from, to, steps = 8) {
      await send("touchStart", from);
      for (let step = 1; step <= steps; step++) {
        await send("touchMove", from.map(([x, y], i) => [x + ((to[i][0] - x) * step) / steps, y + ((to[i][1] - y) * step) / steps]));
      }
      await send("touchEnd", []);
    },
  };
}

async function uploadFrom(page, project) {
  await page.evaluate(() => document.querySelector("#library").hidden && document.querySelector(".bar-button").click());
  await page.fill("#upload-project", project);
  await page.setInputFiles("#library input[type=file]", IFC);
  await page.waitForFunction(() => window.modellvisaren.uploads.jobs.some((j) => ["done", "exists", "failed"].includes(j.state)), null, { timeout: 60000 });
  return page.evaluate(() => window.modellvisaren.uploads.jobs.map((j) => ({ state: j.state, error: j.error?.message ?? null })));
}

try {
  // ------------------------------------------------------------------ a computer
  const desk = await open(base, { viewport: { width: 1280, height: 800 } });

  await check("shell-loads-clean", async () => {
    expect(await desk.page.isVisible("text=Ingen modell öppen."), "no empty state");
    expect((await desk.page.textContent(".bar-title-text")) === "Modellvisaren", "the bar's title");
    expect(desk.errors.length === 0, desk.errors.join("; "));
    return "empty view, no errors";
  });

  let entry;
  await check("upload-converts-and-stores", async () => {
    const jobs = await uploadFrom(desk.page, "Testprojekt");
    expect(jobs.length === 1 && jobs[0].state === "done", `jobs ${JSON.stringify(jobs)}`);
    const { models } = await api("api/models");
    expect(models.length === 1, `${models.length} models on the server`);
    entry = models[0];
    expect(entry.project === "Testprojekt" && entry.name === "canary.ifc", `${entry.project} / ${entry.name}`);
    const head = await slice(entry, 0, 12);
    const tail = await slice(entry, entry.bytes - 8, 8);
    expect(head.toString("latin1") !== "ISO-10303-21", "the server holds the IFC itself");
    expect(tail.toString("latin1") === "MVANNOT1", `the stored bytes end with ${tail.toString("latin1")}`);
    await desk.page.waitForSelector("#library .model-name >> text=canary.ifc");
    await desk.page.screenshot({ path: join(SHOTS, "e2e-desk-uploaded.png") });
    return `${entry.bytes} bytes, ${entry.rev}`;
  });

  await check("upload-again-is-a-hit", async () => {
    const again = await open(base, { viewport: { width: 1280, height: 800 } });
    const jobs = await uploadFrom(again.page, "Testprojekt");
    const { models } = await api("api/models");
    await again.page.close();
    expect(jobs[0].state === "exists", `the second upload was ${jobs[0].state}`);
    expect(models.length === 1 && models[0].rev === entry.rev, "the server's copy changed");
    return "loaded from the server, not converted again";
  });

  await check("properties-side-panel", async () => {
    await desk.page.click("#library .panel-head button");
    await desk.page.evaluate((guid) => window.modellvisaren.viewer.selectGuid(guid), WALL);
    await desk.page.waitForSelector("#properties:not([hidden]) .properties-title");
    const pane = await boxOf(desk.page, "#properties");
    const view = await boxOf(desk.page, "#view");
    const title = await desk.page.textContent(".properties-title");
    const groups = await desk.page.$$eval(".property-group summary", (rows) => rows.map((r) => r.textContent));
    const first = await desk.page.textContent(".property-rows dt");
    expect(title === "Wall A", `title ${title}`);
    expect(first === "GlobalId", `the first attribute is ${first}`);
    expect(groups.some((g) => g.startsWith("Canary_Type") && g.includes("typ")), `groups ${groups.join(" | ")}`);
    expect(pane.width >= 300 && pane.left >= view.right - 1, "not a side panel beside the view");
    await desk.page.screenshot({ path: join(SHOTS, "e2e-desk-properties.png") });
    return `${groups.length} groups beside the view`;
  });

  await check("delete-with-confirmation", async () => {
    const other = await open(base, { viewport: { width: 1280, height: 800 } });
    await uploadFrom(other.page, "Annat projekt");
    await other.page.waitForSelector("#library .project >> text=Annat projekt");
    const row = other.page.locator(".project-group", { hasText: "Annat projekt" }).locator(".model-more");
    await row.click();
    await other.page.click("dialog.mv-dialog button.danger");
    await other.page.waitForFunction(() => !document.querySelector("#library .library-list").textContent.includes("Annat projekt"), null, { timeout: 10000 });
    const { models } = await api("api/models");
    await other.page.close();
    expect(models.length === 1 && models[0].project === "Testprojekt", `left: ${models.map((m) => m.project).join(", ")}`);
    return "deleted after the question; the other project's model stays";
  });

  await check("desk-no-page-errors", async () => {
    expect(desk.errors.length === 0, desk.errors.join("; "));
    return "";
  });
  await desk.page.close();

  // ------------------------------------------------------------------- a phone
  const phoneOptions = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true };
  const phone = await open(base, phoneOptions);
  const fingers = await fingersOn(phone.page);

  await check("phone-open-and-tap", async () => {
    await phone.page.waitForSelector("#library:not([hidden]) .model");
    await phone.page.locator("#library .model").first().tap();
    await phone.page.waitForFunction(() => window.modellvisaren.state.open.size === 1 && !document.querySelector(".bar-progress:not([hidden])"), null, { timeout: 30000 });
    await phone.page.evaluate(([e, t]) => window.modellvisaren.viewer.debug.lookAt(e, t), [WALL_A_FRONT.eye, WALL_A_FRONT.target]);
    await settle(phone.page);
    const view = await boxOf(phone.page, "#view");
    await fingers.tap(view.left + view.width / 2, view.top + view.height / 2);
    await phone.page.waitForSelector("#properties:not([hidden]) .properties-title", { timeout: 10000 });
    await settle(phone.page);
    const sheet = await boxOf(phone.page, "#properties");
    const title = await phone.page.textContent(".properties-title");
    expect(title === "Wall A", `the tap picked ${title}`);
    expect(Math.abs(sheet.bottom - 844) < 1 && sheet.width === 390, `the sheet is at ${JSON.stringify(sheet)}`);
    await phone.page.screenshot({ path: join(SHOTS, "e2e-phone-sheet.png") });
    return `a sheet of ${Math.round(sheet.height)} px from the bottom`;
  });

  await check("phone-tools-clear-of-sheet", async () => {
    const sheet = await boxOf(phone.page, "#properties");
    const tool = await boxOf(phone.page, ".mv-section");
    const rail = await boxOf(phone.page, ".mv-rail");
    const button = await boxOf(phone.page, ".mv-rail-button[data-mv='fit']");
    expect(tool.bottom <= sheet.top, `the section tool reaches ${tool.bottom}, the sheet starts at ${sheet.top}`);
    expect(!overlap(tool, rail), "the section tool and the rail overlap");
    expect(button.width >= 44 && button.height >= 44, `a rail button is ${button.width} x ${button.height}`);
    return `the tool ends ${Math.round(sheet.top - tool.bottom)} px above the sheet`;
  });

  await check("phone-pinch-selects-nothing", async () => {
    await phone.page.evaluate(() => window.modellvisaren.viewer.clearSelection());
    await settle(phone.page);
    const picks = () => phone.page.evaluate(() => (window.__picks ??= (() => {
      const list = [];
      window.modellvisaren.viewer.on("select", ({ item }) => list.push(item?.name ?? null));
      return list;
    })()).length);
    const before = await picks();
    const view = await boxOf(phone.page, "#view");
    const [cx, cy] = [view.left + view.width / 2, view.top + view.height / 3];
    await fingers.gesture([[cx - 40, cy], [cx + 40, cy]], [[cx - 100, cy], [cx + 100, cy]]);
    await settle(phone.page, 600);
    expect((await picks()) === before, "the pinch selected");
    expect(await phone.page.isHidden("#properties"), "the sheet came back");
    return "zoomed, nothing selected";
  });

  await check("phone-on-its-side", async () => {
    await phone.page.setViewportSize({ width: 844, height: 390 });
    await phone.page.evaluate((guid) => window.modellvisaren.viewer.selectGuid(guid), WALL);
    await phone.page.waitForSelector("#properties:not([hidden])");
    await settle(phone.page);
    const pane = await boxOf(phone.page, "#properties");
    const view = await boxOf(phone.page, "#view");
    const tool = await boxOf(phone.page, ".mv-section");
    const rail = await boxOf(phone.page, ".mv-rail");
    expect(pane.left >= view.right - 1 && pane.width >= 300, "the properties are not beside the view");
    expect(!overlap(tool, rail) && tool.right <= view.right && rail.right <= view.right, "the tools overlap each other or the panel");
    await phone.page.screenshot({ path: join(SHOTS, "e2e-phone-side.png") });
    await phone.page.setViewportSize({ width: 390, height: 844 });
    return `the properties beside a ${Math.round(view.width)} px view`;
  });

  await check("phone-no-page-errors", async () => {
    expect(phone.errors.length === 0, phone.errors.join("; "));
    return "";
  });
  await phone.page.close();

  // ------------------------------------------------------------------- the app
  if (!existsSync(CORE_HOST)) {
    results.push({ name: "app", ok: false, detail: `no ${CORE_HOST}: build it (ios/check.sh builds the tests; swift build -c release --static-swift-stdlib --product core-host)` });
  } else {
    const appFolder = join(data, "app");
    const host = spawn(CORE_HOST, ["0", `${base}/`, appFolder], { stdio: ["ignore", "pipe", "pipe"] });
    const appPort = await new Promise((resolve, reject) => {
      host.stdout.on("data", (chunk) => {
        const match = /core-host on :(\d+)/.exec(String(chunk));
        if (match) {
          resolve(Number(match[1]));
        }
      });
      host.on("exit", (code) => reject(new Error(`core-host stopped (${code})`)));
      setTimeout(() => reject(new Error("core-host did not start")), 15000);
    });
    const appBase = `http://127.0.0.1:${appPort}`;
    try {
      const inApp = await open(appBase, phoneOptions);

      await check("app-knows-it-is-the-app", async () => {
        await inApp.page.waitForSelector("#library:not([hidden]) .model");
        const upload = await inApp.page.$("#library .upload");
        const status = await inApp.page.evaluate(() => fetch("app/status").then((r) => r.json()));
        expect(!upload, "the app offers an upload");
        expect(status.site.active === (JSON.parse(await readFile(join(SITE, "site.json"), "utf8"))).version, `the app's site is ${status.site.active}`);
        return `site ${status.site.active} from the app's own pack`;
      });

      await check("app-fetches-and-opens", async () => {
        await inApp.page.locator("#library .model").first().tap();
        await inApp.page.waitForFunction(() => window.modellvisaren.state.open.size === 1 && !document.querySelector(".bar-progress:not([hidden])"), null, { timeout: 30000 });
        const kept = await inApp.page.evaluate(() => fetch("app/models").then((r) => r.json()));
        expect(kept.models.length === 1 && kept.models[0].stored === entry.rev, `the device keeps ${JSON.stringify(kept.models)}`);
        const item = await inApp.page.evaluate((guid) => window.modellvisaren.viewer.selectGuid(guid).then((i) => i?.name), WALL);
        expect(item === "Wall A", `selected ${item}`);
        await inApp.page.screenshot({ path: join(SHOTS, "e2e-app-open.png") });
        return `${kept.models[0].storedBytes} bytes on the device`;
      });

      await check("app-without-the-server", async () => {
        await stopServer();
        await inApp.page.reload();
        await inApp.page.waitForFunction(() => window.modellvisaren?.viewer, null, { timeout: 30000 });
        await inApp.page.evaluate(() => window.modellvisaren.viewer.ready);
        // What was open is offered again (session.js), from the device.
        await inApp.page.locator(".toast button", { hasText: "Öppna igen" }).tap();
        await inApp.page.waitForFunction(() => window.modellvisaren.state.open.size === 1 && !document.querySelector(".bar-progress:not([hidden])"), null, { timeout: 30000 });
        await inApp.page.locator(".bar .bar-button").first().tap();
        await inApp.page.waitForSelector("#library:not([hidden]) .model");
        const notice = await inApp.page.textContent("#library .notices");
        expect(/nås inte/.test(notice), `no offline notice: "${notice}"`);
        const badge = await inApp.page.textContent("#library .model");
        expect(/På enheten/.test(badge) && /Öppen/.test(badge), `the row says ${badge}`);
        await inApp.page.click("#library .panel-head button");
        const item = await inApp.page.evaluate((guid) => window.modellvisaren.viewer.selectGuid(guid).then((i) => i?.name), WALL);
        expect(item === "Wall A", `selected ${item}`);
        await inApp.page.screenshot({ path: join(SHOTS, "e2e-app-offline.png") });
        return "the kept site and the kept model, with no server";
      });

      await check("app-no-page-errors", async () => {
        // With the server gone, the page's own requests to it fail on purpose (503 from the app).
        const real = inApp.errors.filter((e) => !/503/.test(e));
        expect(real.length === 0, real.join("; "));
        return "";
      });
      await inApp.page.close();
    } finally {
      host.kill();
    }
  }
} finally {
  await browser.close();
  if (server?.listening) {
    await stopServer();
  }
  await rm(data, { recursive: true, force: true });
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length} of ${results.length} end-to-end checks passed`);
process.exit(failed.length > 0 ? 1 : 0);
