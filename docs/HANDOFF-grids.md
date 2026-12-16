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
- **The fix is on this branch, `fix/grids-bare-frag`** (commit a281e1c, plus this note):
  the fallback reads pairs or triples by the fragments version that wrote the `.frag`;
  `gridReport()` and the `#` are honest when axes drop out; a `.frag` handed over by a host
  never fetches the IFC for grids; the new option `gridsFromIfc` (off by default) asks for
  the IFC reading. Builder's checks: `npm test` 258/258 (re-run by the orchestrator),
  typecheck clean, canary 88/88, `UK0040208.ifc` baked by 3.4.3 and opened bare: all 253 axes
  within 7.5e-7 m of the IFC path.
- **The review of the fix was still running when this note was written.** See "State of the
  review" at the end; if that section still says "running", the review is not done.

## What is next, in order

1. **Review a281e1c** from a clean checkout, if "State of the review" below does not give a
   verdict. The brief is `docs/grids-review/briefs/T22-grids-reviewer-fallback-fix.md`. The
   point to look at hardest: pairs or triples are chosen by the writer's fragments version, so
   what happens with a `.frag` from a version the code does not know (the server's converter
   will be upgraded one day)?
2. **Merge `fix/grids-bare-frag` into `main`, push, release as 1.0.75**
   (`.\packaging\new_release.ps1 -DryRun`, then without the switch). The user approved this
   release on 2026-12-16: *"Yes, it may release a fix."* Decide before merging whether
   `docs/grids-review/` and this note go to `main` too (they are documentation only).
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

**Running** when this note was written (2026-12-16, evening). No verdict yet.
