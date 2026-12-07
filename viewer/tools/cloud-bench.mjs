/**
 * How smooth the view is, measured in the dev copy (or any page on a DevTools
 * port): a scripted camera path over what is open, and the time between the
 * frames drawn on the way.
 *
 *   node tools/cloud-bench.mjs [--port 9339] [--page index] [--seconds 10] [--path orbit|fly]
 *
 * Every drawn frame is timed in the page (the engine's before-frame hook), so
 * the numbers are what the person sees: the median, p95 and p99 interval, the
 * longest gap, and the points drawn. The camera is moved once per animation
 * frame, like a drag that never stops. Nothing is clicked: the app can stay
 * behind other windows (but must be visible: a hidden WebView2 draws nothing).
 */

import { chromium } from "playwright-core";

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at < 0 ? fallback : args[at + 1];
};
const port = Number(option("port", 9339));
const wanted = option("page", "index");
const seconds = Number(option("seconds", 10));
const path = option("path", "orbit");

const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
try {
  const page = browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes(`/${wanted}.html`));
  if (!page) {
    throw new Error(`no ${wanted}.html page on port ${port}`);
  }
  const result = await page.evaluate(async ({ seconds, path }) => {
    const { engine } = window.bench;
    const box = window.bench.box();
    const centre = box.getCenter(box.min.clone());
    const size = box.getSize(box.min.clone());
    const radius = Math.max(size.x, size.z) * 0.6;
    const times = [];
    const points = [];
    const stop = engine.onBeforeFrame(() => {
      times.push(performance.now());
      points.push(window.bench.pointClouds?.stats.points ?? 0);
    });
    const start = performance.now();
    await new Promise((done) => {
      const step = () => {
        const t = (performance.now() - start) / 1000;
        if (t > seconds) {
          done();
          return;
        }
        const a = t * 0.6;
        if (path === "fly") {
          // Through the building at eye height, looking ahead.
          const x = centre.x + Math.cos(a) * radius * 0.5;
          const z = centre.z + Math.sin(a) * radius * 0.5;
          engine.lookAt([x, centre.y, z], [x - Math.sin(a) * 5, centre.y, z + Math.cos(a) * 5]);
        } else {
          engine.lookAt([centre.x + Math.cos(a) * radius, centre.y + size.y * 1.5, centre.z + Math.sin(a) * radius], centre.toArray());
        }
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    stop();
    const gaps = times.slice(1).map((t, i) => t - times[i]).sort((a, b) => a - b);
    const at = (q) => gaps[Math.min(gaps.length - 1, Math.floor(q * gaps.length))];
    return {
      frames: times.length,
      median: +at(0.5).toFixed(1),
      p95: +at(0.95).toFixed(1),
      p99: +at(0.99).toFixed(1),
      max: +gaps[gaps.length - 1].toFixed(1),
      over50: gaps.filter((g) => g > 50).length,
      pointsMedian: [...points].sort((a, b) => a - b)[Math.floor(points.length / 2)],
      budget: window.bench.pointClouds?.budget.value,
      period: +(window.bench.pointClouds?.budget.period ?? 0).toFixed(1),
      size: engine.drawingSize().toArray(),
    };
  }, { seconds, path });
  console.log(JSON.stringify(result));
} finally {
  await browser.close().catch(() => {});
}
