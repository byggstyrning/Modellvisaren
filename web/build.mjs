/**
 * Builds the web version into web/dist/ from web/site/ and the viewer library
 * (viewer/dist/lib, `node build.mjs --lib` in viewer/ first):
 *
 *   index.html, diag.html          the pages, pointing at this version's folder
 *   manifest.webmanifest, icons/   for the Home Screen
 *   site.json                      { version, pack, bytes, sha256 }: what the iPhone app asks
 *   a/<version>/                   everything else, never changed once deployed:
 *     src/                         the page's modules, as written (no bundler)
 *     app.css
 *     lib/                         the viewer library: index.js, viewer.css, assets/, licences
 *     diag/canary.ifc              the self-test's model
 *     site.pack                    all of the above in one file, for the app (format below)
 *
 * The version is version.txt and the commit (MV_COMMIT), so every deploy has a folder of
 * its own and a page that is open keeps loading its own files.
 *
 * site.pack: "MVSITE1\n", the index's length (u64, little-endian), the index (JSON:
 * { version, files: { path: [offset, length] } }, offsets counted from the end of the
 * index), then the files' bytes. The app serves the site from it (ios/, SitePack.swift).
 *
 * Text files also get a .br and a .gz beside them; the server sends those to a browser
 * that takes them. The pack holds the plain files.
 *
 *   node build.mjs          (web/deploy/build.sh runs it in the Node image)
 */

import { createHash } from "node:crypto";
import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, extname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";

const here = dirname(fileURLToPath(import.meta.url));
const site = join(here, "site");
const lib = join(here, "..", "viewer", "dist", "lib");
const out = join(here, "dist");

const base = (await readFile(join(here, "..", "version.txt"), "utf8")).trim();
const commit = (process.env.MV_COMMIT ?? "dev").replace(/[^0-9A-Za-z.-]/g, "");
export const version = `${base}-${commit}`;
const assets = `a/${version}`;

try {
  await stat(join(lib, "index.js"));
} catch {
  console.error(`No viewer library in ${lib}: run "node build.mjs --lib" in viewer/ first (web/deploy/build.sh does).`);
  process.exit(1);
}

async function* walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      yield* walk(path);
    } else {
      yield path;
    }
  }
}

const slash = (path) => path.split(sep).join("/");

await rm(out, { recursive: true, force: true });
await mkdir(join(out, assets), { recursive: true });

// The pages, pointing at this version.
for (const page of ["index.html", "diag.html"]) {
  const html = (await readFile(join(site, page), "utf8"))
    .replaceAll("%ASSETS%", assets)
    .replaceAll("%VERSION%", version);
  await writeFile(join(out, page), html);
}
await cp(join(site, "manifest.webmanifest"), join(out, "manifest.webmanifest"));
await cp(join(site, "icons"), join(out, "icons"), { recursive: true });

// This version's folder.
await cp(join(site, "src"), join(out, assets, "src"), { recursive: true });
await cp(join(site, "app.css"), join(out, assets, "app.css"));
await cp(lib, join(out, assets, "lib"), { recursive: true });
await rm(join(out, assets, "lib", "index.d.ts"), { force: true });
await rm(join(out, assets, "lib", "package.json"), { force: true });
await rm(join(out, assets, "lib", "README.md"), { force: true });
await mkdir(join(out, assets, "diag"), { recursive: true });
await cp(join(here, "..", "viewer", "test", "fixtures", "canary.ifc"), join(out, assets, "diag", "canary.ifc"));

// Nothing may be fetched from anywhere else: the site works offline in the app.
const remote = [];
for await (const file of walk(out)) {
  if (/\.(html|js|mjs|css)$/.test(file)) {
    const text = await readFile(file, "utf8");
    for (const match of text.matchAll(/\b(?:src|href)\s*=\s*["'](https?:)?\/\//g)) {
      remote.push(`${slash(relative(out, file))}: ${match[0]}`);
    }
  }
}
if (remote.length > 0) {
  console.error(`The site would load from elsewhere:\n${remote.join("\n")}`);
  process.exit(1);
}

// The pack: every file of the site, the pages included, in one file.
const packed = [];
for await (const file of walk(out)) {
  packed.push(slash(relative(out, file)));
}
packed.sort();
const files = {};
const parts = [];
let offset = 0;
for (const path of packed) {
  const bytes = await readFile(join(out, path));
  files[path] = [offset, bytes.length];
  parts.push(bytes);
  offset += bytes.length;
}
const index = Buffer.from(JSON.stringify({ version, files }));
const head = Buffer.alloc(16);
head.write("MVSITE1\n", 0, "latin1");
head.writeBigUInt64LE(BigInt(index.length), 8);
const pack = Buffer.concat([head, index, ...parts]);
const packPath = `${assets}/site.pack`;
await writeFile(join(out, packPath), pack);
const sha256 = createHash("sha256").update(pack).digest("hex");
await writeFile(join(out, "site.json"), `${JSON.stringify({ version, pack: packPath, bytes: pack.length, sha256 }, null, 2)}\n`);

// Compressed copies for browsers; the pack and pictures are left as they are.
let compressed = 0;
for await (const file of walk(out)) {
  if (![".html", ".js", ".mjs", ".css", ".json", ".webmanifest", ".wasm", ".txt", ".svg"].includes(extname(file))) {
    continue;
  }
  const bytes = await readFile(file);
  if (bytes.length < 1024) {
    continue;
  }
  await writeFile(`${file}.gz`, gzipSync(bytes, { level: 9 }));
  await writeFile(`${file}.br`, brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: bytes.length } }));
  compressed++;
}

console.log(`web ${version} -> ${out}`);
console.log(`  ${packed.length} files, pack ${(pack.length / 1024 / 1024).toFixed(1)} MB (${sha256.slice(0, 12)}), ${compressed} compressed`);
