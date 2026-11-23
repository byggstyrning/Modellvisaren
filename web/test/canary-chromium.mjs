/**
 * Preload that makes the viewer's canary (viewer/test/canary/run.mjs) run on Playwright's own
 * Chromium instead of Microsoft Edge, so it runs on Linux in the Playwright image:
 *
 *   node --import ../web/test/canary-chromium.mjs test/canary/run.mjs      (from viewer/)
 *
 * run.mjs keeps channel "msedge": that is what the Windows release runs. `chromium` is one
 * shared object in playwright-core, so changing its launch here changes it for run.mjs too.
 */
import { chromium } from "../../viewer/node_modules/playwright-core/index.mjs";

const launch = chromium.launch.bind(chromium);
chromium.launch = (options = {}) => launch({ ...options, channel: "chromium" });
