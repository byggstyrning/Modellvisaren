/**
 * Drives a page of the dev copy from outside, through the DevTools protocol.
 *
 * The Windows automation (tools\dev_drive.ps1) reaches the app's own controls
 * but sees the WebView2 as one element. A Debug build listens for the DevTools
 * protocol on the port `Set-MvPagePort` names (Views\ModelViewer.xaml.cs, Debug
 * only, this machine only), and this talks to it: no mouse, no keyboard, and
 * the window can lie behind the person's own.
 *
 *   node tools/dev-page.mjs [--port 9339] [--page sheet] <command> ...     (from viewer/)
 *
 *     eval <expression>            its value, as JSON. `bench` is the page's own handle (page(), viewer, table ...)
 *     wait <expression> [seconds]  until it is truthy (default 60 s)
 *     select <selector> <value>    chooses an option of a <select>, as a person does: its change is heard
 *     click <selector>
 *     shot <file.png>              the page alone, as the browser draws it
 *
 * `--page` is the page's file without .html: sheet (the Ritning tab, the
 * default) or index (the Modell tab). A page exists once its tab has been shown.
 */

import { chromium } from "playwright-core";

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at < 0 ? fallback : args.splice(at, 2)[1];
};
const port = Number(option("port", 9339));
const wanted = option("page", "sheet");
const [command, ...rest] = args;

let browser;
try {
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
} catch (error) {
  console.error(`No page port at 127.0.0.1:${port}: Set-MvPagePort ${port} (tools\\dev_drive.ps1), then start the copy. ${error.message.split("\n")[0]}`);
  process.exit(2);
}
try {
  const pages = browser.contexts().flatMap((context) => context.pages());
  const page = pages.find((p) => new URL(p.url()).pathname === `/${wanted}.html`);
  if (!page) {
    throw new Error(`no ${wanted}.html among the copy's pages (${pages.map((p) => p.url()).join(", ") || "none"}): show its tab first`);
  }
  switch (command) {
    case "eval":
      console.log(JSON.stringify(await page.evaluate(rest.join(" ")), null, 1));
      break;
    case "wait": {
      // Asked again and again from outside. Not Playwright's waitForFunction: that polls from inside the
      // page by evaluating the string there, which the page's own policy refuses (script-src without
      // 'unsafe-eval'), while an evaluation from the protocol's side is not the page's to refuse.
      const seconds = Number(rest[1] ?? 60);
      const until = Date.now() + seconds * 1000;
      let value = await page.evaluate(rest[0]);
      while (!value && Date.now() < until) {
        await new Promise((done) => setTimeout(done, 250));
        value = await page.evaluate(rest[0]);
      }
      if (!value) {
        throw new Error(`still not so after ${seconds} s: ${rest[0]}`);
      }
      console.log(JSON.stringify(value));
      break;
    }
    case "select":
      console.log(JSON.stringify(await page.selectOption(rest[0], rest[1])));
      break;
    case "click":
      await page.click(rest[0]);
      console.log("clicked");
      break;
    case "shot":
      await page.screenshot({ path: rest[0] });
      console.log(rest[0]);
      break;
    default:
      throw new Error("eval, wait, select, click or shot (see the top of this file)");
  }
} catch (error) {
  console.error(String(error.message ?? error).split("\n")[0]);
  process.exitCode = 1;
} finally {
  // The browser is the app's: let go of it, never close it.
  await browser.close().catch(() => {});
}
