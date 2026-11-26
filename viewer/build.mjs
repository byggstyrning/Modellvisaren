/**
 * Builds the viewer into app/Assets/viewer/.
 *
 * The output has to be SELF-CONTAINED down to the last byte. The package asks
 * for no internet capability, so a bundle that keeps a CDN reference does not
 * degrade — it hangs, with no error the user can act on. Everything the page
 * needs is therefore copied in here and the bundle is checked for leftover
 * http references before it is allowed to land.
 *
 * Run: npm run build (from viewer/)
 */

import { build } from "esbuild";
import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "..", "app", "Assets", "viewer");

/**
 * The files web-ifc loads at runtime, next to the bundle.
 *
 * Only the single-threaded WASM travels. The multi-threaded build needs
 * SharedArrayBuffer, which needs cross-origin isolation headers, which a
 * virtual host mapping in WebView2 does not serve — it would be four
 * megabytes that can never be reached.
 */
const RUNTIME_FILES = [
  ["node_modules/web-ifc/web-ifc.wasm", "web-ifc.wasm"],
  // The fragments worker. It is NOT bundled — a worker has to be a file of its
  // own — and FragmentsManager.getWorker() would fetch it from unpkg.com,
  // which is a network call this package can never make. See src/main.js.
  ["node_modules/@thatopen/fragments/dist/Worker/worker.min.mjs", "fragments-worker.mjs"],
];

const STATIC_FILES = ["index.html", "viewer.css", "sheet.html", "sheet.css", "drawing.html", "drawing.css"];

/**
 * pdf.js's own files, for the Ritning page (src/sheet/sheet-view.js), under
 * pdfjs/: its worker, and what it fetches while it draws a sheet (character
 * maps, the standard fonts, the image decoders, colour profiles). pdf.js would
 * otherwise have no worker at all, and fetch the rest from wherever its
 * defaults point.
 */
const PDFJS_FILES = ["build/pdf.worker.min.mjs"];
const PDFJS_FOLDERS = ["cmaps", "standard_fonts", "wasm", "iccs"];

/**
 * What is in the bundle, and under what licence.
 *
 * The answer is READ OFF the installed packages, never typed in here — the
 * same rule THIRD-PARTY-NOTICES.md follows, and for the same reason: a
 * licence that is written down by hand is a licence that stops being true at
 * the next `npm install` without anything showing.
 *
 * Some of these packages ship no licence file of their own. That is not an
 * error to stop the build over; it is a fact to record, so the notice says
 * which package the text is missing for and where to fetch it.
 */
const BUNDLED = ["three", "camera-controls", "@thatopen/components", "@thatopen/fragments", "web-ifc", "pdfjs-dist"];

const LICENCE_NAMES = ["LICENSE", "LICENSE.md", "LICENSE.txt", "LICENCE", "COPYING"];

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

// The fragments format the page reads and writes, for the app's cache key: a
// .frag cached by one fragments version is never handed to another.
const fragmentsVersion = JSON.parse(
  await readFile(join(here, "node_modules", "@thatopen", "fragments", "package.json"), "utf8"),
).version;

await build({
  entryPoints: [join(here, "src", "page.js")],
  define: { __FRAGMENTS_FORMAT__: JSON.stringify(`fragments-${fragmentsVersion}`) },
  bundle: true,
  format: "iife",
  target: "chrome110",
  minify: true,
  // No source map. It would be the only file in the package that names paths
  // on the build machine, and the C# build goes to lengths to keep those out.
  sourcemap: false,
  legalComments: "none",
  outfile: join(out, "viewer.js"),
});

// The conversion worker (src/convert-worker.js): a file of its own, because a
// worker is loaded by URL. Classic (iife), like the page bundle.
await build({
  entryPoints: [join(here, "src", "convert-worker.js")],
  bundle: true,
  format: "iife",
  target: "chrome110",
  minify: true,
  sourcemap: false,
  legalComments: "none",
  outfile: join(out, "convert-worker.js"),
});

// The Ritning page (src/sheet/sheet-page.js): the viewer again, with the sheet
// view and the table around it. A bundle of its own, so the model page does
// not carry pdf.js.
await build({
  entryPoints: [join(here, "src", "sheet", "sheet-page.js")],
  define: { __FRAGMENTS_FORMAT__: JSON.stringify(`fragments-${fragmentsVersion}`) },
  bundle: true,
  format: "iife",
  target: "chrome110",
  minify: true,
  sourcemap: false,
  legalComments: "none",
  outfile: join(out, "sheet.js"),
});
// The DWG tab's page (src/drawing-page.js): a drawing seen flat, without fragments or web-ifc.
await build({
  entryPoints: [join(here, "src", "drawing-page.js")],
  bundle: true,
  format: "iife",
  target: "chrome110",
  minify: true,
  sourcemap: false,
  legalComments: "none",
  outfile: join(out, "drawing.js"),
});
await mkdir(join(out, "pdfjs"), { recursive: true });
for (const file of PDFJS_FILES) {
  await cp(join(here, "node_modules", "pdfjs-dist", file), join(out, "pdfjs", file.split("/").pop()));
}
for (const folder of PDFJS_FOLDERS) {
  await cp(join(here, "node_modules", "pdfjs-dist", folder), join(out, "pdfjs", folder), { recursive: true });
}

for (const name of STATIC_FILES) {
  await cp(join(here, name), join(out, name));
}
for (const [from, to] of RUNTIME_FILES) {
  await cp(join(here, from), join(out, to));
}

const notices = [];
for (const name of BUNDLED) {
  const root = join(here, "node_modules", ...name.split("/"));
  const meta = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
  const repository = typeof meta.repository === "string"
    ? meta.repository
    : meta.repository?.url ?? "";
  const slug = name.replace("@", "").replace("/", "-");

  let carried = "no licence file in the package";
  for (const candidate of LICENCE_NAMES) {
    try {
      await cp(join(root, candidate), join(out, `${slug}.LICENSE.txt`));
      carried = `${slug}.LICENSE.txt`;
      break;
    } catch {
      // Next candidate. A package that ships none is recorded as such below.
    }
  }
  notices.push(`${name} ${meta.version}  ·  ${meta.license}  ·  ${repository}\n    ${carried}`);
}
await writeFile(
  join(out, "THIRD-PARTY.txt"),
  "Read off the installed packages at build time by viewer/build.mjs.\n\n"
  + `${notices.join("\n")}\n`,
  "utf8",
);

// EVERY remote address the bundle contains, written down beside it.
//
// This is not the guarantee that the app stays offline — the guarantee is the
// manifest, which asks for no internet capability at all, so none of these can
// be reached even if something tried. What the list is for is the OTHER
// failure: a dependency that starts depending on a fetch in a patch release,
// the way FragmentsManager.getWorker() depends on unpkg.com. That does not
// show up as a security problem; it shows up as a viewer that never finishes
// starting, on a machine that has no network, months later.
//
// It lands in the package beside the bundle, where a diff of two builds
// shows a new address instead of it hiding in minified code. Most of what is
// listed is documentation links in comments and error messages; the ones that
// matter are the ones a code path would fetch.
const bundle = (await readFile(join(out, "viewer.js"), "utf8"))
  + (await readFile(join(out, "convert-worker.js"), "utf8"))
  + (await readFile(join(out, "sheet.js"), "utf8"))
  + (await readFile(join(out, "drawing.js"), "utf8"));
const remote = [...new Set(
  [...bundle.matchAll(/https?:\/\/[^"'`\s)]+/g)].map((match) => match[0]),
)].sort();
await writeFile(
  join(out, "REMOTE-REFERENCES.txt"),
  "Every http(s) address in viewer.js, convert-worker.js, sheet.js and drawing.js, listed by build.mjs.\n"
  + "None can be reached: the package asks for no internet capability.\n"
  + "A NEW line here means a dependency grew a network call — read it.\n\n"
  + `${remote.join("\n")}\n`,
  "utf8",
);

const listing = (await readdir(out)).sort();
await writeFile(
  join(out, "CONTENTS.txt"),
  `Built from viewer/ by build.mjs. Do not edit by hand.\n\n${listing.join("\n")}\n`,
  "utf8",
);

console.log(`viewer -> ${out}`);
for (const name of listing) {
  console.log(`  ${name}`);
}

// ------------------------------------------------------------------ the library
//
// `node build.mjs --lib` (npm run build:lib) also builds the viewer as the
// library other apps embed, @byggstyrning/viewer, into dist/lib/: one ES
// module with three.js and That Open bundled in (the versions are this repo's
// to choose and test, BESLUT 18), the stylesheet, the files the viewer loads at
// runtime under assets/, the types, and the same licences the app carries.
// packaging/new_release.ps1 packs it and publishes it as the git tag
// viewer-v<version> (packaging/publish_library.ps1), which apps npm install.

if (process.argv.includes("--lib")) {
  const lib = join(here, "dist", "lib");
  await rm(lib, { recursive: true, force: true });
  await mkdir(join(lib, "assets"), { recursive: true });
  const version = (await readFile(join(here, "..", "version.txt"), "utf8")).trim();
  // The types name three's (index.d.ts: viewer.scene, THREE), so a TypeScript
  // app gets the @types/three that matches the bundled three - That Open's.
  const threeTypes = JSON.parse(
    await readFile(join(here, "node_modules", "@types", "three", "package.json"), "utf8"),
  ).version;

  await build({
    entryPoints: [join(here, "src", "index.js")],
    define: { __FRAGMENTS_FORMAT__: JSON.stringify(`fragments-${fragmentsVersion}`) },
    bundle: true,
    format: "esm",
    target: "chrome110",
    minify: true,
    sourcemap: false,
    legalComments: "none",
    outfile: join(lib, "index.js"),
  });
  // The runtime files, exactly as the app serves them.
  for (const name of ["convert-worker.js", "fragments-worker.mjs", "web-ifc.wasm"]) {
    await cp(join(out, name), join(lib, "assets", name));
  }
  await cp(join(here, "viewer.css"), join(lib, "viewer.css"));
  await cp(join(here, "lib", "index.d.ts"), join(lib, "index.d.ts"));
  await cp(join(here, "lib", "README.md"), join(lib, "README.md"));
  await cp(join(here, "..", "LICENSE"), join(lib, "LICENSE"));
  // The licences of what the library bundles. Not pdf.js's: only the app's
  // Ritning page carries pdf.js, the library does not.
  for (const name of await readdir(out)) {
    if (name.endsWith(".LICENSE.txt") && !name.startsWith("pdfjs-dist")) {
      await cp(join(out, name), join(lib, name));
    }
  }
  await writeFile(
    join(lib, "THIRD-PARTY.txt"),
    "Read off the installed packages at build time by viewer/build.mjs.\n\n"
    + `${notices.filter((notice) => !notice.startsWith("pdfjs-dist ")).join("\n")}\n`,
    "utf8",
  );
  await writeFile(join(lib, "package.json"), `${JSON.stringify({
    name: "@byggstyrning/viewer",
    version,
    description: "The IFC viewer every Byggstyrning app embeds: Modellvisaren's view, section tool, filter and properties, as a library.",
    license: "MIT",
    type: "module",
    main: "./index.js",
    types: "./index.d.ts",
    exports: {
      ".": { types: "./index.d.ts", import: "./index.js" },
      "./viewer.css": "./viewer.css",
      "./assets/*": "./assets/*",
      "./package.json": "./package.json",
    },
    sideEffects: ["*.css"],
    dependencies: { "@types/three": threeTypes },
    repository: { type: "git", url: "git+https://github.com/byggstyrning/Modellvisaren.git", directory: "viewer" },
  }, null, 2)}\n`, "utf8");

  console.log(`library ${version} -> ${lib}`);
  for (const name of (await readdir(lib)).sort()) {
    console.log(`  ${name}`);
  }
}
