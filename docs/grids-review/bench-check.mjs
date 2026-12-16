// The reviewer's on-screen check, in the BUILT viewer from the review checkout, headless Edge (no monitor).
//   node bench-check.mjs <viewer dir> <model.ifc> <oracle.json> <shots dir> [--storeys] [--light]
// Prints JSON: grid state, per column the plan distance (scene frame) between the column's box centre and
// the oracle's nearest grid intersection mapped through the grid group's own transform, the axis-start
// check of that mapping, the copy choice with no cut and under Plan cuts at each storey, and timings.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const [viewerDir, ifc, oraclePath, shots, ...flags] = process.argv.slice(2);
const { startBench } = await import(pathToFileURL(path.join(viewerDir, "harness.mjs")).href);
const { chromium } = await import(pathToFileURL(path.join(viewerDir, "node_modules", "playwright-core", "index.mjs")).href);
const oracle = JSON.parse(fs.readFileSync(oraclePath, "utf8"));
const name = path.basename(ifc);
const stem = name.replace(/\.ifc$/i, "");
fs.mkdirSync(shots, { recursive: true });

const bench = await startBench({ models: [ifc], port: 0 });
const browser = await chromium.launch({ channel: "msedge", headless: true, args: ["--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => { if (/grid/i.test(m.text())) errors.push(`console: ${m.text().slice(0, 300)}`); });
const t0 = Date.now();
await page.goto(bench.url(name));
await page.waitForFunction(() => window.bench?.stage === "opened" || window.bench?.sent?.some((m) => m.type === "failed"), null, { timeout: 900000 });
const openMs = Date.now() - t0;
const settle = (ms = 400) => page.evaluate((ms) => new Promise((r) => setTimeout(r, ms)), ms);
const shot = async (file) => { await settle(600); await page.locator(".mv-stage canvas").screenshot({ path: path.join(shots, file) }); return file; };

// The mapping world (Z up, metres) -> scene, from the grid group's matrixWorld and the model's coordination.
const helpers = `
  window.__rv = {
    mul(a, b) { const r = new Array(16).fill(0); for (let c = 0; c < 4; c++) for (let rr = 0; rr < 4; rr++) for (let k = 0; k < 4; k++) r[c*4+rr] += a[k*4+rr] * b[c*4+k]; return r; },
    ap(m, p) { return [0,1,2].map((i) => m[i]*p[0] + m[4+i]*p[1] + m[8+i]*p[2] + m[12+i]); },
    toScene(entry, p) {
      const yUp = [1,0,0,0, 0,0,-1,0, 0,1,0,0, 0,0,0,1];
      const coord = entry.gridData.coordination ?? [1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
      const g = entry.grids.group.matrixWorld.elements;
      return this.ap(this.mul(g, this.mul(coord, yUp)), p);
    },
    verts(entry) { const out = []; entry.grids.group.updateMatrixWorld(true); entry.grids.group.traverse((o) => { const a = o.geometry?.attributes?.position; if (!a || !o.isLineSegments && !o.isLine) return; const e = o.matrixWorld.elements; for (let i = 0; i < a.count; i++) out.push(this.ap(e, [a.getX(i), a.getY(i), a.getZ(i)])); }); return out; },
  };`;
await page.evaluate(helpers);

const result = { model: name, openMs, from: await page.evaluate(() => window.bench.from) };
result.state = await page.evaluate(() => {
  const e = window.bench.models().find((x) => x.grids);
  const t = document.querySelector('[data-mv="grid-toggle"]');
  return { grids: window.bench.grids?.grids?.length ?? 0, refused: (window.bench.grids?.refused ?? []).map((r) => r.reason),
    button: t ? !t.hidden : null, pressed: t?.getAttribute("aria-pressed"), visible: e?.grids?.group.visible ?? null, choice: window.bench.gridChoice() };
});

// Does the mapping hit the drawn lines? Each axis's first world point vs the nearest drawn vertex.
result.mappingCheck = await page.evaluate(() => {
  const e = window.bench.models().find((x) => x.grids);
  if (!e) return null;
  const V = window.__rv.verts(e); let worst = 0;
  const hidden = e.gridHidden ?? new Set();
  for (const g of e.gridData.grids) for (const a of g.axes) {
    const s = window.__rv.toScene(e, a.points[0]);
    let best = Infinity; for (const v of V) best = Math.min(best, Math.hypot(v[0]-s[0], v[1]-s[1], v[2]-s[2]));
    worst = Math.max(worst, best);
  }
  return { axesStartToNearestVertex_max_m: worst, vertices: V.length };
});

// Columns: box centre (scene) vs the oracle's nearest intersection, mapped.
result.columns = await page.evaluate(async (cols) => {
  const e = window.bench.models()[0];
  const out = [];
  for (const c of cols) {
    if (!c.nearest) continue;
    const ids = e.model.localIdsOf([c.globalId]);
    const list = Array.isArray(ids) ? ids : await ids;
    if (!list?.length) { out.push({ name: c.name, error: "no local id" }); continue; }
    const b = await e.model.boxOf(list);
    const centre = [(b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2, (b.min.z + b.max.z) / 2];
    const p = window.__rv.toScene(window.bench.models().find((x) => x.grids) ?? e, c.nearest.point);
    out.push({ name: c.name.slice(0, 40), plan_m: Math.hypot(centre[0] - p[0], centre[2] - p[2]), oracle_m: c.nearest.dist_xy_m, columnBottomY: b.min.y, gridY: p[1] });
  }
  return out;
}, oracle.columns.slice(0, 12));

// Screenshots: whole model top-down and 3D, on and off; dark, and light if asked.
const box = await page.evaluate(() => { const b = window.bench.box(); return { min: b.min.toArray(), max: b.max.toArray() }; });
const c = box.min.map((v, i) => (v + box.max[i]) / 2);
const d = Math.max(box.max[0] - box.min[0], box.max[2] - box.min[2]) * 0.75;
const views = { top: [[c[0], c[1] + d * 1.6, c[2] + 0.001], c], iso: [[c[0] + d * 0.8, c[1] + d * 0.7, c[2] + d * 0.8], c] };
result.shots = [];
for (const theme of flags.includes("--light") ? ["dark", "light"] : ["dark"]) {
  await page.evaluate((t) => window.bench.receive({ type: "settings", theme: t }), theme);
  for (const [v, [eye, target]] of Object.entries(views)) {
    await page.evaluate(([e, t]) => window.bench.lookAt(e, t), [eye, target]);
    result.shots.push(await shot(`${stem}-${v}-${theme}-on.png`));
  }
}
await page.evaluate(() => window.bench.receive({ type: "settings", theme: "dark" }));
// Zooms on up to 3 columns: nearest and farthest from the scene origin.
const cols = result.columns.filter((x) => !x.error);
if (cols.length) {
  const zoomAt = await page.evaluate(async (cs) => {
    const e = window.bench.models()[0]; const out = [];
    for (const c of cs) { const ids = e.model.localIdsOf([c.globalId]); const b = await e.model.boxOf(Array.isArray(ids) ? ids : await ids); out.push({ name: c.name, c: [(b.min.x+b.max.x)/2, b.max.y, (b.min.z+b.max.z)/2] }); }
    return out;
  }, oracle.columns.filter((x) => x.nearest).slice(0, 12));
  zoomAt.sort((a, b) => Math.hypot(...a.c) - Math.hypot(...b.c));
  const pick = [...new Set([zoomAt[0], zoomAt[zoomAt.length - 1]])];
  let k = 0;
  for (const z of pick) {
    await page.evaluate(([e, t]) => window.bench.lookAt(e, t), [[z.c[0], z.c[1] + 6, z.c[2] + 0.001], z.c]);
    result.shots.push(await shot(`${stem}-zoom${k++}-column.png`));
  }
}
// The # off: hidden.
await page.evaluate(([e, t]) => window.bench.lookAt(e, t), views.top);
await page.click('[data-mv="grid-toggle"]').catch(() => {});
result.afterClick = await page.evaluate(() => ({ visible: window.bench.models().find((x) => x.grids)?.grids.group.visible ?? null, mem: localStorage.getItem("mv-grids") }));
result.shots.push(await shot(`${stem}-top-dark-off.png`));
await page.click('[data-mv="grid-toggle"]').catch(() => {});

// Storeys: Plan cut at each grid's elevation + 1.2 m; which copy is drawn.
if (flags.includes("--storeys")) {
  const els = await page.evaluate(() => {
    const e = window.bench.models().find((x) => x.grids);
    return e.gridData.grids.map((g) => ({ id: g.id, storey: g.container?.name, sceneY: window.__rv.toScene(e, [g.axes[0].points[0][0], g.axes[0].points[0][1], g.elevation])[1] }));
  });
  await page.evaluate(() => window.bench.section.choose("plan"));
  await settle();
  const heightAt = (v) => page.evaluate((v) => { const s = window.bench.section.slider; s.value = String(v); s.dispatchEvent(new Event("input")); const p = window.bench.section.plane; return -p.constant * p.normal.y; }, v);
  const h0 = await heightAt(0); const h1 = await heightAt(1000);
  result.storeys = [];
  for (const g of els) {
    const want = g.sceneY + 1.2;
    const v = Math.max(0, Math.min(1000, Math.round(((want - h0) / (h1 - h0)) * 1000)));
    const h = await heightAt(v);
    await settle(300);
    await page.evaluate(() => window.bench.lookAt(window.bench.camera().position ?? [0, 0, 0], window.bench.camera().target ?? [0, 0, 0])).catch(() => {});
    await settle(300);
    const ch = await page.evaluate(() => window.bench.gridChoice());
    result.storeys.push({ storey: g.storey, gridSceneY: +g.sceneY.toFixed(3), cutAt: +h.toFixed(3), drawn: ch.drawn.flat().map((x) => x.storey) });
  }
  // One shot under the cut at the middle storey, 3D.
  const mid = els[Math.floor(els.length / 2)];
  const v = Math.round((((mid.sceneY + 1.2) - h0) / (h1 - h0)) * 1000);
  await heightAt(v); await settle(300);
  await page.evaluate(([e, t]) => window.bench.lookAt(e, t), views.iso);
  result.shots.push(await shot(`${stem}-iso-cut-${(mid.storey ?? "mid").replace(/[^\w]+/g, "_")}.png`));
  await page.evaluate(() => window.bench.section.choose("plan"));
}
result.errors = errors.slice(0, 20);
console.log(JSON.stringify(result, null, 1));
await browser.close();
await bench.close();
