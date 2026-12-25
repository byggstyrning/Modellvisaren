# Handoff: grid lines (rutnät, IfcGrid)

Written 2026-12-16 on the machine `DATOR`, because the work moves to another PC. This note and
`docs/grids-review/` hold what otherwise existed only in that machine's scratch folders.

## Where it stands

- **Released: Modellvisaren 1.0.74** (`main` at 670b02c). The model's grid lines are read from
  the IFC by our own reader during conversion and drawn with each axis's tag at both ends. The
  rail has a `#` switch. On by default in the app, off by default in `@byggstyrning/viewer`.
  `docs/BESLUT.md` entry 32 has the decisions.
- **Portals, pushed but NOT published on Lovable** (publishing is the user's step):
  - operan-pulse-portal `main` 978ec6c8: viewer 1.0.74, grids on in IFC-modeller and Rumsdata.
  - fresenius-project-portal `main` 56bc0be (local folder `fresenius-kabi-portal`): viewer
    1.0.74, grids on on the start page; off in Taktzoner and the Dörrproj door window.
- **Two defects in 1.0.74**, found when the path the live portals use was tested. Neither shows
  today, because none of the present models has a grid:
  1. A `.frag` baked on the server (bim-pipeline `services/frag-converter`, fragments 3.4.3)
     shows the `#` but draws no grid for a Revit model: 3.4.3 stores an axis's 2D points as x,y
     pairs and the fallback read them as x,y,z triples. This is the only path the Fresenius
     portal has.
  2. Operan hands the viewer the server-built `.frag` with the IFC beside it; 1.0.74 then
     downloads and converts the whole IFC in the browser for the sake of grids (0.2 to 1.4 GB
     per model).
- **The fix is on this branch, `fix/grids-bare-frag`** (a281e1c, then the review fixes of
  2026-12-17, T25): the fallback decides pairs or triples once per `.frag`, by the version
  stamp (3.4.8 to 3.6.2) or, unstamped, by the numbers (3.4.3 pairs, 3.4.5 to 3.4.7 triples),
  and refuses every grid when they cannot tell (`grids.js` `pointLayout`, BESLUT 32);
  `gridReport()` has `complete: false` and a `note` for an unstamped writer, which lists
  none of the axes it dropped;
  `gridReport()` and the `#` are honest when axes drop out; a `.frag` handed over by a host
  never fetches the IFC for grids; the new option `gridsFromIfc` (off by default) asks for
  the IFC reading; `viewer/UPGRADING.md` names the host change. Checks after T25: `npm test`
  263/263, typecheck clean, build clean, canary 88/88 (`lib-grids-host-frag` now with a 3.4.7
  bake); the reviewer's `bare-check.mjs` on the 3.4.3 / 3.4.7 / 3.4.8 / 3.6.2 bakes of
  UK0040208, t1 to t4: 0 axes wrong anywhere, UK0040208 253/253 for every writer.

## What is next, in order

1. Reviewed (T22, verdict "release after fixes"); the fixes are in (T25). See "State of the review".
2. **Merge `fix/grids-bare-frag` into `main`, push, release as 1.0.75**
   (`.\packaging\new_release.ps1 -DryRun`, then without the switch). The user approved this
   release on 2026-12-16: *"Yes, it may release a fix."* Before merging, drop this note and
   `docs/grids-review/` from the branch (T25's recommendation, see the end).
3. **Vendor 1.0.75 in both portals** (`node scripts/update-viewer.mjs 1.0.75` in each), test
   the server-built `.frag` path there, push to each portal's `main`. Approved in the same
   message. In operan-pulse-portal: never run `scripts/sync-ritning.mjs` or
   `sync-taggviewer.mjs`, never touch `public/ritning/`, and Autodesk sign-in works only from
   `http://localhost:8080`. The portal brief is
   `docs/grids-review/briefs/T17-T18-portal-viewer-1.0.74-grids.md`.
4. **The user publishes on Lovable.** Not before step 3, or the portals get the two defects.

## Open decisions (the user's; nothing has been done)

- **That Open:** the builder proposes sending them a fix so fragments' own grid reader also
  takes trimmed-curve, circle and line axes, `SameSense` and 2D placements. Not decided. No
  issue or pull request has been opened.
- **Nobel hub** also vendors the viewer. It was not named by the user and is not updated.

## Rules the user set for this work

- **Never touch anything under `C:\Users\vilhe\Byggstyrning\`, any OneDrive folder or
  `C:\Users\vilhe\DC\`, and never a `.rvt`.** Reading there makes OneDrive download the files.
  Local copies only. The full rule: `docs/grids-review/briefs/RULE-no-cloud-folders.md`.
- **No exports and nothing in bim-pipeline.** *"None of our models right now have that … Don't
  try to export it or try it either, just make it work."*
- Windows that a session drives, and screen captures: the second monitor only.
- Lovable Publish and production deploys stay with the user.

## What is in `docs/grids-review/`

- `checklist.md`: the grid rules for IFC2x3, IFC4 and IFC4.3 with their sources, and how
  Revit's exporter writes grids.
- `oracle.py`, `compare_reader.py`: IfcOpenShell as a second opinion on where every axis lies.
- `tests/gen_tests.py`, `tests/check_expected.py`: how the four review fixtures in
  `viewer/test/fixtures/grids-review/` were made and checked.
- `bake-any.mjs`: bakes an IFC to a `.frag` with a chosen fragments install, the way the
  server's converter does. `bench-check.mjs`, `copies-edges.mjs`, `app-review.ps1`: the
  reviewer's checks in the bench and the app.
- `findings.md`, `findings-recheck.md`: the first review and its re-check (1.0.74).
- `survey.md`: which local models have a grid (one: a Revit IFC4X3 model). `thatopen-check.md`:
  what fragments itself offers for grids, and why our reader is the primary source.
- `app-test-howto.md`: running a development build of the app without disturbing the
  installed one.
- `briefs/`: the task briefs. `ledger.md`: the orchestrator's task list as it stood.

## Only on `DATOR`, not in git

- `C:\Users\vilhe\Documents\UK0040208.ifc` (259 MB): the one real model with a grid, used as
  the real test case. On another machine, use the fixtures in `viewer/test/fixtures/`
  (`grids-revit-ifc4.ifc` is written the way Revit writes it).
- `C:\rbp-scratch\T20`: a rebuild of the server's frag-converter from its lockfile (fragments
  3.4.3). It can be rebuilt from `bim-pipeline/services/frag-converter` (read-only there).
- Screenshots under `Modellvisaren\.orchestrator\grids\shots\` and `…\portals\`.

## State of the review

- **T22 (2026-12-16): "release after fixes".** Findings in
  `Modellvisaren/.orchestrator/grids/review/findings-fallback-fix.md` (not in git). Must fix: an
  unstamped `.frag` from fragments 3.4.5 to 3.4.7 (they write triples) was read as 3.4.3 pairs,
  every axis drawn wrong with nothing said. Should fix: an unstamped writer's list of dropped
  axes is not complete, and `UPGRADING.md` lacked the host change.
- **T25 (2026-12-17): all three fixed** on this branch (see "Where it stands").
- **T26 (2026-12-17): re-review of c9000fe, "MERGE"** (`findings-recheck-c9000fe.md` beside the
  first). Two low doc findings, both added to BESLUT 32 *Limits*, the lib README and UPGRADING: an
  unstamped 3.4.3 .frag with no 2-point axis, every count a multiple of 6 and every third number 0
  reads as triples (L1); a 3.4.3 3D axis beside 2D ones reads as pairs (L2). Both drawn wrong.
- **For `main`:** this note and `docs/grids-review/` are working material of this task (briefs,
  ledger, review scripts, findings), not documentation of the shipped code, and parts of them
  describe states that no longer hold; they should not be merged. Worth keeping elsewhere:
  `docs/grids-review/checklist.md` (the grid rules per schema, with sources), e.g. as a
  `docs/` page or in the claude-kit library. The review fixtures the tests use stay
  (`viewer/test/fixtures/grids-review/`).
