/**
 * Puts a build (web/dist) into the folder the server serves the site from, without
 * pulling anything from under a page that is open:
 *
 *   - the version's folder a/<version>/ is added beside the ones already there;
 *   - the files at the top (index.html, site.json, ...) are replaced one by one, each by
 *     a rename, so a request gets the old file or the new one, never half of either;
 *   - the five newest versions are kept, older ones removed.
 *
 *   node publish-site.mjs <dist> <site folder>
 */

import { cp, mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";

const [dist, site] = process.argv.slice(2);
if (!dist || !site) {
  console.error("node publish-site.mjs <dist> <site folder>");
  process.exit(2);
}
const KEEP = 5;

await mkdir(join(site, "a"), { recursive: true });
for (const version of await readdir(join(dist, "a"))) {
  const target = join(site, "a", version);
  const exists = await stat(target).then(() => true, () => false);
  if (!exists) {
    const tmp = `${target}.tmp`;
    await rm(tmp, { recursive: true, force: true });
    await cp(join(dist, "a", version), tmp, { recursive: true });
    await rename(tmp, target);
    console.log(`added a/${version}`);
  }
}
for (const entry of await readdir(dist, { withFileTypes: true })) {
  if (entry.name === "a") {
    continue;
  }
  const from = join(dist, entry.name);
  const target = join(site, entry.name);
  const tmp = `${target}.tmp`;
  await rm(tmp, { recursive: true, force: true });
  await cp(from, tmp, { recursive: true });
  if (entry.isDirectory()) {
    // A folder cannot be renamed over another: the old one goes first (icons only).
    await rm(target, { recursive: true, force: true });
  }
  await rename(tmp, target);
}
const versions = [];
for (const name of await readdir(join(site, "a"))) {
  if (!name.endsWith(".tmp")) {
    versions.push({ name, time: (await stat(join(site, "a", name))).mtimeMs });
  }
}
versions.sort((a, b) => b.time - a.time);
for (const old of versions.slice(KEEP)) {
  await rm(join(site, "a", old.name), { recursive: true, force: true });
  console.log(`removed a/${old.name}`);
}
console.log(`site: ${versions.slice(0, KEEP).map((v) => v.name).join(", ")}`);
