/**
 * Moves the viewer to a newer That Open, and says whether it still works.
 *
 *   npm run upgrade-thatopen -- --check          what is out, what it would move to; changes nothing
 *   npm run upgrade-thatopen                     upgrade to the newest components old enough (below)
 *   npm run upgrade-thatopen -- --to 3.6.0       upgrade to that components version
 *   npm run upgrade-thatopen -- --min-age 0      take a release however new it is
 *
 * What moves together, and why:
 * - @thatopen/components: the newest release at least --min-age days old
 *   (default 7). A release a day old has had nobody try it yet, and That Open
 *   often follows one with a fix within days (3.5.0, 3.5.1, 3.6.0 in one day,
 *   2026-10-22).
 * - @thatopen/fragments: the newest release in components' peer range (it is
 *   tight: ~x.y.z). Fragments and components are released together.
 * - three, web-ifc, @types/three: EXACTLY what components itself is built and
 *   tested with (its devDependencies). @types/three is ours for the library's
 *   types (lib/index.d.ts), and the library depends on it. Its peer ranges are open-ended (">=0.182.0"), so
 *   "the newest that satisfies" would be a version nobody at That Open ran.
 * - camera-controls: the newest in components' development range.
 * - @thatopen/components-front (the edges, BESLUT 19): the newest release in
 *   components' minor line whose own dependency on components takes the
 *   components chosen. It is released with components, though not every
 *   time: 3.4.5 went with components 3.4.9.
 *
 * Then it installs them (exact versions), runs the unit tests, builds, runs the
 * canary checks (test/canary/run.mjs) and updates the versions in
 * THIRD-PARTY-NOTICES.md. A failing canary names the That Open behaviour that
 * moved; UPGRADING.md says where in src/engine/ it is handled. Nothing is
 * committed: on success, commit package.json, package-lock.json and the
 * notices; on failure, fix src/engine/ or go back with
 *   git checkout -- package.json package-lock.json ../THIRD-PARTY-NOTICES.md && npm ci
 */

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const notices = join(here, "..", "THIRD-PARTY-NOTICES.md");
const remoteList = join(here, "..", "app", "Assets", "viewer", "REMOTE-REFERENCES.txt");

const args = process.argv.slice(2);
const option = (name) => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
};
const checkOnly = args.includes("--check");
const minAgeDays = Number(option("--min-age") ?? 7);
const pinned = option("--to");

/**
 * npm itself, run by node: `npm run` says where its CLI is (npm_execpath).
 * Not npm.cmd through a shell, where cmd eats the ^ of a range like ^3.1.2.
 */
const npmCli = process.env.npm_execpath;
if (!npmCli) {
  console.error("Run this as: npm run upgrade-thatopen [-- --check | --to x.y.z | --min-age days]");
  process.exit(1);
}

/** `npm view <spec> <fields> --json`, parsed. */
function view(spec, ...fields) {
  const out = execFileSync(process.execPath, [npmCli, "view", spec, ...fields, "--json"], { cwd: here, encoding: "utf8" });
  return out.trim() ? JSON.parse(out) : null;
}

/** The newest version of `name` in `range` (npm resolves the range). */
function newestIn(name, range) {
  const found = view(`${name}@${range}`, "version");
  const list = Array.isArray(found) ? found : [found];
  return list.filter(Boolean).at(-1);
}

const PACKAGES = ["@thatopen/components", "@thatopen/components-front", "@thatopen/fragments", "three", "web-ifc", "camera-controls", "@types/three"];
/** Development only: installed with --save-dev. */
const DEV = new Set(["@types/three"]);
const manifest = JSON.parse(readFileSync(join(here, "package.json"), "utf8"));
const current = Object.fromEntries(PACKAGES.map((name) => [name, manifest.dependencies[name] ?? manifest.devDependencies[name]]));

// ------------------------------------------------------------ the target set

const released = view("@thatopen/components", "time");
const stable = Object.keys(released)
  .filter((v) => /^\d+\.\d+\.\d+$/.test(v))
  .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
const ageDays = (v) => (Date.now() - Date.parse(released[v])) / 86400000;

let components = pinned;
if (!components) {
  components = stable.filter((v) => ageDays(v) >= minAgeDays).at(-1);
}
if (!components || !released[components]) {
  console.error(`No @thatopen/components release ${pinned ? `"${pinned}"` : `older than ${minAgeDays} days`}.`);
  process.exit(1);
}
const newer = stable.slice(stable.indexOf(components) + 1);

/**
 * The newest components-front in components' minor line (x.y) whose own
 * dependency on @thatopen/components takes `version`.
 */
function frontFor(version) {
  const [major, minor] = version.split(".");
  const found = view(`@thatopen/components-front@~${major}.${minor}.0`, "version");
  const candidates = (Array.isArray(found) ? found : [found]).filter(Boolean).reverse();
  for (const candidate of candidates) {
    // A dependency in older releases, a peer dependency since.
    const declared = view(`@thatopen/components-front@${candidate}`, "dependencies", "peerDependencies") ?? {};
    const range = declared.dependencies?.["@thatopen/components"] ?? declared.peerDependencies?.["@thatopen/components"];
    const accepted = range ? view(`@thatopen/components@${range}`, "version") : null;
    if ((Array.isArray(accepted) ? accepted : [accepted]).includes(version)) {
      return candidate;
    }
  }
  return null;
}

const meta = view(`@thatopen/components@${components}`, "peerDependencies", "devDependencies");
const peer = meta.peerDependencies ?? {};
const dev = meta.devDependencies ?? {};
const target = {
  "@thatopen/components": components,
  "@thatopen/fragments": newestIn("@thatopen/fragments", peer["@thatopen/fragments"]),
  three: dev.three,
  "web-ifc": dev["web-ifc"],
  "camera-controls": newestIn("camera-controls", dev["camera-controls"] ?? peer["camera-controls"]),
  "@types/three": dev["@types/three"],
  "@thatopen/components-front": frontFor(components),
};
for (const [name, version] of Object.entries(target)) {
  if (!version || !/^\d+\.\d+\.\d+$/.test(version)) {
    console.error(`Could not settle a version for ${name} (got "${version}") from components ${components}.`);
    process.exit(1);
  }
}

console.log(`That Open: components ${components}, released ${released[components].slice(0, 10)} (${ageDays(components).toFixed(0)} days ago)`);
if (newer.length > 0) {
  console.log(`  newer, not taken: ${newer.map((v) => `${v} (${released[v].slice(0, 10)})`).join(", ")}${pinned ? "" : ` - younger than ${minAgeDays} days; --to or --min-age to take one`}`);
}
const width = Math.max(...PACKAGES.map((p) => p.length));
for (const name of PACKAGES) {
  const same = current[name] === target[name];
  console.log(`  ${name.padEnd(width)}  ${String(current[name]).padEnd(8)} ${same ? "  (unchanged)" : `-> ${target[name]}`}`);
}
const changes = PACKAGES.filter((name) => current[name] !== target[name]);
if (changes.length === 0) {
  console.log("\nNothing to upgrade.");
  process.exit(0);
}
if (checkOnly) {
  console.log("\n--check: nothing changed.");
  process.exit(0);
}

// ---------------------------------------------------------------- the upgrade

const remoteBefore = existsSync(remoteList) ? readFileSync(remoteList, "utf8") : null;

/** Runs `npm <args>` with its output shown; whether it passed. */
function npm(...rest) {
  console.log(`\n> npm ${rest.join(" ")}`);
  return spawnSync(process.execPath, [npmCli, ...rest], { cwd: here, stdio: "inherit" }).status === 0;
}

const steps = [];
const step = (name, ok) => {
  steps.push({ name, ok });
  return ok;
};

const spec = (names) => names.map((name) => `${name}@${target[name]}`);
const runtime = changes.filter((name) => !DEV.has(name));
const development = changes.filter((name) => DEV.has(name));
const installed = step("install",
  (runtime.length === 0 || npm("install", "--save-exact", "--no-audit", "--no-fund", ...spec(runtime)))
  && (development.length === 0 || npm("install", "--save-dev", "--save-exact", "--no-audit", "--no-fund", ...spec(development))));
if (installed) {
  step("unit tests (npm test)", npm("test"));
  step("library types (npm run typecheck)", npm("run", "typecheck"));
  if (step("build (npm run build)", npm("run", "build"))) {
    step("canary checks (npm run canary)", npm("run", "canary"));
  }
  // The notices name each version; they must say what ships (README, Licence).
  let text = readFileSync(notices, "utf8");
  for (const name of changes) {
    const escaped = name.replace(/[/.]/g, (c) => `\\${c}`);
    text = text.replace(new RegExp(`(\\| \\*\\*${escaped}\\*\\*[^|]*\\| )${current[name].replace(/\./g, "\\.")}( \\|)`), `$1${target[name]}$2`);
  }
  if (current["web-ifc"] !== target["web-ifc"]) {
    text = text.replaceAll(`tag for ${current["web-ifc"]}`, `tag for ${target["web-ifc"]}`);
  }
  writeFileSync(notices, text);
}

// ------------------------------------------------------------------ the verdict

console.log("\n----------------------------------------------------------------");
for (const { name, ok } of steps) {
  console.log(`${ok ? "ok  " : "FAIL"}  ${name}`);
}
const remoteAfter = existsSync(remoteList) ? readFileSync(remoteList, "utf8") : null;
if (remoteBefore !== null && remoteAfter !== null && remoteBefore !== remoteAfter) {
  // Minified template variables (${Qk}) are renamed by every build: the same
  // address with another variable in it is not a new one.
  const same = (line) => line.replace(/\$\{[^}]*\}/g, "${}");
  const before = new Set(remoteBefore.split("\n").map(same));
  const added = remoteAfter.split("\n").filter((line) => /^https?:/.test(line) && !before.has(same(line)));
  if (added.length > 0) {
    console.log("\nNEW remote addresses in the bundle - read them: a dependency may have grown a network call (build.mjs):");
    for (const line of added) {
      console.log(`  ${line}`);
    }
  }
}
if (current["@thatopen/fragments"] !== target["@thatopen/fragments"]) {
  console.log("\nThe fragments version changed: every model cached by the app will be converted once more (BESLUT 13).");
}
if (steps.every((s) => s.ok)) {
  console.log("\nUpgraded. Commit viewer/package.json, viewer/package-lock.json and THIRD-PARTY-NOTICES.md, then release.");
} else {
  console.log("\nNOT upgraded cleanly. The failing canary names what moved; UPGRADING.md says where it is handled.");
  console.log("To go back: git checkout -- package.json package-lock.json ../THIRD-PARTY-NOTICES.md && npm ci");
  process.exit(1);
}
