// Opens one model from the Modellvisaren server in the web page (headless Edge) and samples the memory of
// that browser's processes until it is open. Prints the peak and the settled numbers.
//   node memprobe.mjs <url> <model name>
import { chromium } from "../../viewer/node_modules/playwright-core/index.mjs";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [url, name] = process.argv.slice(2);
const marker = mkdtempSync(join(tmpdir(), "mvprobe-"));
const context = await chromium.launchPersistentContext(marker, {
  channel: "msedge", headless: true, viewport: { width: 1180, height: 820 }, deviceScaleFactor: 2,
  args: ["--ignore-gpu-blocklist", "--enable-precise-memory-info"],
});
const page = context.pages()[0] ?? (await context.newPage());
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));

function sample() {
  const ps = `Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | ? { $_.CommandLine -like '*${marker.split("\\").pop()}*' } | % { '{0};{1};{2}' -f ($_.CommandLine -replace '.*--type=([a-z-]+).*','$1'), $_.PrivatePageCount, $_.WorkingSetSize }`;
  const out = execFileSync("powershell", ["-NoProfile", "-Command", ps], { encoding: "utf8" });
  const by = {};
  for (const line of out.trim().split(/\r?\n/).filter(Boolean)) {
    const [type, priv] = line.split(";");
    const key = type.startsWith("msedge") || type.includes(" ") ? "browser" : type;
    by[key] = (by[key] ?? 0) + Number(priv) / 2 ** 20;
  }
  return by;
}

await page.goto(url);
await page.waitForFunction(() => window.modellvisaren?.viewer, null, { timeout: 60000 });
await page.evaluate(() => window.modellvisaren.viewer.ready);
const base = sample();
await page.evaluate(() => document.querySelector("#library").hidden && document.querySelector(".bar-button").click());
const started = Date.now();
await page.locator("#library .model-name", { hasText: name }).first().click();
let peak = {}; let peakTotal = 0; let heapPeak = 0; const history = [];
for (;;) {
  const s = sample();
  const total = Object.values(s).reduce((a, b) => a + b, 0);
  if (total > peakTotal) { peakTotal = total; peak = s; }
  const heap = await page.evaluate(() => performance.memory?.usedJSHeapSize ?? 0).catch(() => 0);
  heapPeak = Math.max(heapPeak, heap / 2 ** 20);
  history.push(total);
  const recent = history.slice(-8);
  const stable = recent.length === 8 && Math.max(...recent) - Math.min(...recent) < 25;
  if ((stable && Date.now() - started > 30000) || Date.now() - started > 600000) break;
  await new Promise((r) => setTimeout(r, 1500));
}
await new Promise((r) => setTimeout(r, 4000));
const settled = sample();
const fmt = (o) => Object.entries(o).map(([k, v]) => `${k} ${Math.round(v)}`).join(", ");
console.log(JSON.stringify({ name, seconds: Math.round((Date.now() - started) / 1000) }));
console.log("  baseline MB:", fmt(base));
console.log("  peak MB:    ", fmt(peak), "| total", Math.round(peakTotal), "| JS heap peak", Math.round(heapPeak));
console.log("  settled MB: ", fmt(settled));
if (errors.length) console.log("  errors:", errors.slice(0, 3));
await context.close();
