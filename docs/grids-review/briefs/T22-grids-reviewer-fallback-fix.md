# T22 · Reviewer: check the fix for grids from a server-built `.frag`

You reviewed the grid feature that went out as Modellvisaren 1.0.74. Two defects turned up
afterwards, when the portals were updated and the path the **live** portals use was tested.
The builder has fixed both. You check the fix before it is released as 1.0.75. The user has
already said that a tested and reviewed fix may be released and put into both portals.

## What went wrong in 1.0.74

1. **Fresenius portal:** it never converts an IFC in the browser. It opens `.frag` files baked
   on a server by bim-pipeline's `services/frag-converter` with **fragments 3.4.3** (web-ifc
   0.0.77). So every grid there comes through the bare-`.frag` fallback. With
   `UK0040208.ifc` baked that way: `gridReport()` said 11 grids, the `#` showed and was lit,
   and nothing was drawn. Cause: 3.4.3 stores an axis's points as the file has them (Revit's
   2D points as x,y pairs), 3.4.8 stores x,y,z; the fallback read everything as triples.
   Our own review missed it: the fallback was compared with the IFC path for one axis of one
   fixture, baked by 3.4.8.
2. **Operan portal:** it hands the viewer the server-built `.frag` with the IFC beside it.
   With grids on and a model that has a grid, 1.0.74 ignored the `.frag`, downloaded the IFC
   and converted it in the browser (the orchestrator's own cache rule, in a place it was not
   meant for). Operan's IFCs are 0.2 to 1.4 GB.

## What the builder changed (commit a281e1c on `fix/grids-bare-frag`, on top of 1.0.74 = 670b02c)

- `viewer/src/grids.js`: the fallback reads pairs or triples **by the version of fragments
  that wrote the `.frag`**, and reports every axis or grid it cannot draw.
- `viewer/src/engine/model.js`: reads the writer's version from the `.frag` (a 3.4.8 file
  carries it in its metadata; a 3.4.3 file carries none).
- `viewer/src/viewer.js`: a `.frag` handed over by the host, with or without an IFC beside it,
  draws its stored grids and never fetches the IFC for them. New option `gridsFromIfc` (on
  `open` or `createViewer`, off by default) asks for the IFC reading. The viewer's own cache
  entries keep the old rule (an entry without our grids section whose model has grid items is
  converted again).
- `gridReport()` counts what is actually drawn; with nothing drawn, no `#` is offered.
- Fixtures: `grids-revit-ifc4.ifc` (Revit-style, a grid per storey), its bakes
  `-3.4.3.frag` and `-3.4.8.frag`, `grids-ifc4-3.4.3.frag`. Tests and canary checks; docs
  (BESLUT 32, lib README, `index.d.ts`, UPGRADING).
- The builder reports: `npm test` 258/258 (the orchestrator re-ran it: true), typecheck clean,
  canary 88/88; UK0040208 baked by 3.4.3 and opened bare: all 253 axes within 7.5e-7 m of the
  IFC path.

## Where you work

A clean checkout at that commit:
`C:\Users\vilhe\source\repos\Modellvisaren\.claude\worktrees\ifc-grids-review` (detached
a281e1c). Install (`npm ci` in `viewer`), build and run there freely. **Change no source
there.** Do not use the builder's worktree. Write only to `.orchestrator\grids\review\`.

Tools already on disk: the portal worker's rebuild of the server's converter (fragments 3.4.3,
from its lockfile) in `C:\rbp-scratch\T20`; fragments 3.6.2 packed in
`C:\Users\vilhe\source\repos\Modellvisaren\.orchestrator\grids\tmp\pack362`. **Change and run
nothing in `C:\Users\vilhe\source\repos\bim-pipeline`** (reading is fine).

## What to check

1. **From the clean checkout:** `npm test`, `npm run typecheck`, `npm run canary`: the
   numbers. Every new fixture tracked.
2. **The bug itself, on your own files.** Bake t1…t4 and `C:\Users\vilhe\Documents\UK0040208.ifc`
   with fragments 3.4.3 and with 3.4.8 (into a temp folder, never the repository), open each
   bare, and compare with your expected files / the IFC path: every axis fragments stored is
   drawn where it belongs; every axis it did not store is reported with a reason; nothing is
   reported as drawn that is not; no `#` when nothing is drawn.
3. **Pairs or triples "by the writer's version": is that sound?** What does the fallback do
   with a `.frag` from a version it does not know (3.4.4 to 3.4.7, 3.5.x, 3.6.2: the server's
   converter will be upgraded one day)? A wrong guess is silently wrong geometry, which is the
   same class of bug again. Bake with 3.6.2 if you can and look. Say what a safe rule would be
   if this one is not.
4. **The host rule.** A host's `.frag` with an IFC beside it: no request for the IFC at all
   (look at the network or the reads yourself, do not only trust the canary); with
   `gridsFromIfc`: converted once and cached; the viewer's own cache entry without a grids
   section: converted again as before.
5. **The per-storey rule on the fallback path:** UK0040208's 11 copies come out as one for the
   whole model and the storey's own under a cut.
6. **The IFC path did not move:** your numbers again on t1…t4 and UK0040208.
7. **The app** (it opens IFCs and uses its own cache): one run on the second monitor with
   UK0040208: the grid shows, and still shows after a restart from the cache.
   `.orchestrator\grids\app-test-howto.md` says how to run it safely.
8. **Docs** say what the code does, `UPGRADING.md` names the change from 1.0.74 for hosts.

## Rules

Nothing under `C:\Users\vilhe\Byggstyrning\`, any OneDrive folder or `C:\Users\vilhe\DC\`; never
a `.rvt`; local copies only. Windows and captures on the second monitor only. No commits, no
source changes, no issues or pull requests anywhere.

## Report

Details in `.orchestrator\grids\review\findings-fallback-fix.md`. The reply: STATUS first, at
most ~170 words.

```
STATUS: done | partial | blocked
VERDICT: release | release after fixes | do not release
MUST FIX: <n> — <one line each>
SHOULD FIX: <n> — <one line each>
NUMBERS: <tests, typecheck, canary; bare .frag vs expected per fragments version: drawn right / reported left out / wrong>
VERSION RULE: <sound or not, and what an unknown version does>
HOST RULE: <IFC requested or not in each of the three cases>
APP: <what was run and seen>
OPEN: <what could not be checked>
```
