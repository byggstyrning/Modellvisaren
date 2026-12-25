# T21 · Fix: a server-built `.frag` shows the `#` but draws no grid

You built the grid feature (released as 1.0.74). The portals were updated to it today, and a
test of the path the **live** portal uses found a defect in the bare-`.frag` fallback. You are
back to fix it. The user's standing words for this feature: *"Very important is following the
right IFC structure"* and *"just make it work"*.

## What was found (fresenius-kabi-portal worker, verified in its harness)

- The live portal **never converts an IFC in the browser**. It opens server-built `.frag`
  files only. They are baked by bim-pipeline's `services/frag-converter` (`src/convert.js`,
  the `IfcImporter`) with **`@thatopen/fragments` 3.4.3** and web-ifc 0.0.77. So in the portals
  every grid goes through your fallback (fragments' stored grid items), never through our
  reader.
- **`UK0040208.ifc` baked that way and opened bare:** `gridReport()` gives `grids: 11,
  refused: []`, the `#` shows and is lit, and **nothing is drawn**: switching the `#` changes 0
  pixels, against about 380 on the IFC path.
- **The worker's diagnosis:** Revit writes each axis as an `IfcIndexedPolyCurve` over an
  `IfcCartesianPointList2D`; fragments stores those points as x,y **pairs**; the fallback reads
  them as x,y,z **triples**, so every axis drops out, and the report does not say so.
- `grids-ifc4.ifc` baked with 3.4.3: fragments throws on the untagged axis and stores no grid
  for the model at all; the viewer says "fragments stored 0 of the model's 2 grids" and shows
  no `#`. That part is honest and can stay, unless you find we could do better.
- The worker's rebuild of the server's converter (from its lockfile, fragments 3.4.3) is in
  `C:\rbp-scratch\T20`. Use it to bake test files. **Change and run nothing in
  `C:\Users\vilhe\source\repos\bim-pipeline`** (reading is fine). The user said: nothing in
  bim-pipeline, no exports.

## Fix

1. **Reproduce first**, with a `.frag` baked by 3.4.3 from `C:\Users\vilhe\Documents\UK0040208.ifc`
   (into a temp folder, never into the repository) and by the viewer's own 3.4.8.
2. **Read what fragments really stores**, for both versions, for each kind of axis it keeps:
   `IfcPolyline` with 2D points, with 3D points, `IfcIndexedPolyCurve` over a 2D point list
   (with and without `Segments`). Pairs or triples, in which order, in which units, local or
   placed? Then make the fallback read each correctly. The schema requires
   `AxisCurve.Dim = 2`, which may help tell the two apart; do not guess from one sample.
3. **Never say "here is a grid" and draw nothing.** `gridReport()` must count drawn and
   dropped axes on this path too, with the reason, and the `#` must not sit lit over a model
   whose every axis dropped out. Decide what the switch and the report do then, and document it.
4. **The per-storey rule on this path:** UK0040208's 11 copies must come out as one grid for
   the whole model and the storey's own under a cut, the same as on the IFC path.
5. **Tests that would have caught this:** small baked `.frag` fixtures (from a hand-made IFC
   whose axes are `IfcIndexedPolyCurve` over 2D points, as Revit writes them, with a grid per
   storey), baked by 3.4.3 and by 3.4.8, checked in next to the others. `.gitignore` line 28
   un-ignores `viewer/test/fixtures/*.frag` but not sub-folders: check with `git status
   --ignored` that every new fixture is really tracked (the last round lost four test files
   to exactly that). Unit tests and a canary check that compare **every** axis of the bare
   `.frag` with the same model's IFC path, position by position, not one axis and not counts.
6. **On the real model:** UK0040208 baked by 3.4.3, opened bare in the bench: the grid shows
   and lies where the IFC path puts it (compare positions, and a screenshot of each).
7. **Docs:** BESLUT 32 (what the fallback reads, per fragments version, and its limits),
   README / lib README / typings where they describe this path.

## Where

- **Your working tree is where you are:** `…\Modellvisaren\.claude\worktrees\ifc-grids`, made
  again for you, on the new branch `fix/grids-bare-frag`, from `main` at 670b02c (1.0.74). It
  is a fresh checkout: install its dependencies again (`npm ci` in `viewer`).
- Screenshots: `C:\Users\vilhe\source\repos\Modellvisaren\.orchestrator\grids\shots\`.

## Verify (run it, report the actual output)

`npm test`, `npm run typecheck`, `npm run canary`, with the numbers; the comparison in step 6
with its largest deviation.

## Rules and boundaries (unchanged)

- Nothing under `C:\Users\vilhe\Byggstyrning\`, any OneDrive folder or `C:\Users\vilhe\DC\`;
  never a `.rvt`; local copies only.
- Any window: the second monitor only.
- **Do not commit, push, merge, tag, release or bump the version.** The orchestrator does
  that. Stop at a verified working tree and report.
- Do not touch the portals or bim-pipeline. No issues or pull requests at That Open.

## Report, STATUS first, at most ~180 words

```
STATUS: done | partial | blocked
CAUSE: <what fragments stores, per version, and what the fallback did with it>
FIX: <what changed, one line each file>
REPORT/SWITCH: <what gridReport() and the # now do when axes drop out>
VERIFIED: <command> → <result>; <UK0040208 bare vs IFC path: largest deviation>
FIXTURES: <new files, and that git tracks them>
OPEN: <limits that remain on the bare-.frag path, anything for the user>
```
