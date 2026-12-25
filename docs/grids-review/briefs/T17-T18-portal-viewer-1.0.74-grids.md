# Portal: vendored viewer 1.0.74, and grid lines switched on

You work in ONE portal repository; the message that started you says which. An orchestrator
session (in the Modellvisaren repository) tracks this. You know nothing of the earlier
conversation, so everything is here.

## Goal (what done looks like)

In this portal, `@byggstyrning/viewer` goes from **1.0.73 to 1.0.74**, and grid lines (rutnät)
are **turned on** where the portal shows models, so a model that has an `IfcGrid` shows its
grid, with the viewer's own `#` switch to turn it off. Done means: the repository's checks
pass, every page that mounts the viewer still works, and a model with a grid shows it on the
pages where grids are on.

The user was asked "Should the portals' viewers be updated now so they get grids too?" and
said yes. Also from the user: *"Lovable Publish and production deploys stay with the user."*

## Background

- Modellvisaren 1.0.74 was released today. New in it: the model's grid lines, each axis drawn
  with its tag at both ends. In the library, grids are **off by default**; the host turns them
  on with an option or a method. The viewer's rail gets a `#` switch, hidden when no open model
  has a grid.
- Read how to turn it on in the package itself after the update
  (`node_modules/@byggstyrning/viewer/README.md` and `index.d.ts`), or in the Modellvisaren
  checkout `C:\Users\vilhe\source\repos\Modellvisaren` (main, 670b02c): `viewer/lib/README.md`,
  `viewer/UPGRADING.md`, `docs/BESLUT.md` entry 32. Read-only there.
- **None of the user's present models has a grid**, so nothing visible changes for them today.
- With grids on, an already cached model that has a grid is converted once more in the
  background; a model without a grid is not.
- The portal vendors the library as `vendor/byggstyrning-viewer-<version>.tgz`, updated by
  `node scripts/update-viewer.mjs [version]` from the GitHub release of
  `byggstyrning/Modellvisaren`. Rule (claude-kit library,
  `tools/byggstyrning-viewer/byggstyrning-viewer.md`, first section): the viewer files in a
  portal come from Modellvisaren on GitHub and nothing else; never hand-edit or hand-copy them.

## Where

- **Your working tree** is the folder you were started in: a git worktree of the portal on the
  branch `chore/viewer-1.0.74-grids`, made from `origin/main` a moment ago. Work only there.
- **Other sessions are working in this portal right now**, in its main checkout
  (`C:\Users\vilhe\source\repos\operan-pulse-portal`, `…\fresenius-kabi-portal`) and in other
  worktrees. Do not disturb them: no edits there, no git command that changes those folders
  (no checkout, reset, pull, stash: the stash stack is shared), no installs there, do not stop,
  restart or reuse their dev servers or their ports.

## Steps

1. **Your own install** in the worktree, the way the repository does it (its CLAUDE.md,
   lockfile). No junctions or symlinks into another checkout's `node_modules`: you change a
   dependency, and a junction would write into another session's tree.
2. **Update the vendored viewer:** read `scripts/update-viewer.mjs`, then run it for 1.0.74.
   The release asset `byggstyrning-viewer-1.0.74.tgz` is 2 025 327 bytes; check that is what
   landed, that 1.0.73's tgz is gone, and that `package.json` and every lockfile the
   repository keeps agree.
3. **Find every place the portal mounts the viewer.** For each one decide and note:
   - grids **on** where the page shows the viewer's own controls (the rail), so a person can
     switch them off;
   - **off** where the viewer is embedded without its controls for one narrow purpose, unless
     a grid plainly belongs there.
   Use the library's documented option or method. Never patch the package.
4. **Upgrade notes:** apply anything `UPGRADING.md` asks of a host for 1.0.74.
5. **Docs:** where the repository records the viewer's version or options, make it match.

### Only in operan-pulse-portal

- **Do not run `scripts/sync-ritning.mjs` or `scripts/sync-taggviewer.mjs`, and do not touch
  `public/ritning/` or the tagg viewer's files.** `public/ritning/` holds a build of a
  colleague's Modellvisaren commit that is on no remote; a sync would delete its features.
  Another session is handling that.
- Autodesk sign-in works only from `http://localhost:8080`, and that port belongs to the other
  orchestrator's dev server. Start nothing on 8080 and do not stop that server. Test without
  sign-in on another free port with `--strictPort`: the claude-kit library has the way,
  `patterns/test-vite-component-without-login.md`.

### Only in fresenius-kabi-portal

- The claude-kit library entry `tools/byggstyrning-viewer/byggstyrning-viewer.md` has, for
  this portal, "Seeing the start page past the Autodesk sign-in" and "A real model in the dev
  harness: warm the portal's .frag cache from an IFC". Use them. The same rule on dev servers:
  a free port of your own, nothing of another session's stopped.

## Test (run it and report the actual output; untested means say untested)

- **The repository's own checks**: typecheck, lint, unit tests and build, with the commands
  its CLAUDE.md, `package.json` or CI workflow name. Give the numbers.
- **In a browser**, for each mount you changed:
  - a model **with** a grid:
    `C:\Users\vilhe\source\repos\Modellvisaren\viewer\test\fixtures\grids-ifc4.ifc` (tiny: a
    grid, columns on its crossings, a wall), and if practical
    `C:\Users\vilhe\Documents\UK0040208.ifc` (259 MB, a real Revit model with a grid on each
    of 11 storeys). The grid shows, tags at both ends, the `#` switch turns it off and on;
  - a model **without** a grid:
    `C:\Users\vilhe\source\repos\Modellvisaren\viewer\test\fixtures\canary.ifc`. No `#`, the
    page as before;
  - no new errors in the console.
- A page that can only be reached signed in and that you could not reach: name it as not
  seen. Do not take port 8080 to get there.
- Screenshots go to
  `C:\Users\vilhe\source\repos\Modellvisaren\.orchestrator\portals\<your repository's folder name>\`,
  not into the portal repository.

## Rules

- The attached file `RULE-no-cloud-folders.md` is a hard rule from the user: nothing under
  `C:\Users\vilhe\Byggstyrning\`, any OneDrive folder or `C:\Users\vilhe\DC\`, never a `.rvt`,
  local copies only. A model you would need from there: go without it.
- Any window you open or capture: the second monitor only. The primary is the user's.
- Requests to outside services carry no user or project names beyond what the update script
  itself needs.

## Boundaries

- **Do not commit, push or merge. The orchestrator does that.** Stop at a verified working
  tree and report.
- **No Lovable Publish, no production deploy, no edge-function deploy, no migration.** This
  change is front-end only. If you think one is needed, stop and report.
- Touch nothing outside your worktree and the screenshot folder. The exception is the
  claude-kit library: what you verify that a later session would have to rediscover goes
  there, as your standing instructions say (that repository you commit yourself, only your
  own file changes).

## Report format

STATUS line first. At most ~180 words, no code dumps.

```
STATUS: done | partial | blocked
VIEWER: 1.0.73 -> 1.0.74, tgz <bytes>, lockfiles <which>
MOUNTS: <file — page — grids on / off and why>   (one line each)
CHANGED: <file> — <one line each>
VERIFIED: <command> → <result>
SEEN: <pages seen in a browser, with which model>; NOT SEEN: <pages not reached, why>
SHOTS: <file names>
OPEN: <anything left, risks, questions for the user>
```
