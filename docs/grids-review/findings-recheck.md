# T16 — re-check of the fixes (546646d), 2026-12-16

Clean checkout `.claude/worktrees/ifc-grids-review` at 546646d:
- `npm ci`, `npm test`, `npm run build`, `npm run canary`;
- `dotnet build` (Debug x64), with `app/Package.appxmanifest` restored afterwards; `git status` is clean.

**Verdict: merge.** Every finding is fixed or answered. Nothing new needs fixing.

## Numbers
- **`npm test`: 254/254**, from the clean checkout with no file added. Before the fix it was 248/252.
- **Canary: 87/87.** `lib-grids-cache-cases` now reports: "… axis "0" 1.9e-8 m from ours; off: no conversion until
  turned on, then ours and re-cached".
- **`compare_reader.py`:**
  - t1…t4 against `expected.json`: missing 0, extra 0, end deviation **0.0 m**.
  - UK0040208 against the oracle: **253/253**, end deviation 0.0 m, curve 0.0 m.
  - Arc curve deviation is now ≤ **1.98 mm** everywhere (t2, t4, grids-ifc4). It was 17.8 mm.
- **Fixtures tracked:** all four t1…t4 `.ifc` are tracked (`git ls-files`) and byte-identical to mine (`cmp`), with
  the `.gitignore` exception `!viewer/test/fixtures/grids-review/*.ifc`.

## Findings
| | Status | Evidence |
|---|---|---|
| M1 fixtures | **fixed** | tracked, byte-identical, 254/254 from a clean checkout |
| S1 cut just below a copy | **fixed** | below |
| S2 grids off → no conversion | **fixed** | `viewer.js` DEFER / `resolveDeferredGrids`; canary: `off.from === "cache"`, no converter; after `setShowGrids(true)` our grids appear, no fallback, re-cached with `"grids"` |
| S3 typings | **fixed** | `index.d.ts:121-124` now names the bare-`.frag` fallback and the deferral; lib README and BESLUT 32 agree |
| S4 fallback position | **fixed** | canary compares case 4's axis "0" with ours in the scene: 1.9e-8 m |
| N1 arc sag | **fixed** | `segmentsFor` (ARC_SAG_M 2 mm, ≥ 64 a circle, ≤ 4096); measured ≤ 1.98 mm |
| N2 piled-up tags | **fixed** | t2 Radiellt: 7 tags for 5 axes (R1–R3 at their outer end only, arcs both ends); grids-ifc4 likewise; a closed ring keeps one |
| N3 console | **fixed** | bench, t2: one line, "fragments' own grid reader warned 2 time(s) … 2 grid(s) read, 0 … not drawn"; t1 the same with 1 |
| N4 unit prefix | **fixed** | `annotations.js:829-835` multiplies by the UnitComponent's SI prefix. `grids-composite-ifc4.ifc` (inch = 25.4 MILLI METRE) matches the oracle (ifcopenshell `calculate_unit_scale`) at 0.0 m end deviation |
| N5 composite / IfcCurveSegment | **fixed** | composite (3 segments, one SameSense .F.) matches the oracle. `grids-curvesegment-ifc4x3.ifc` axis S refused: "IfcCompositeCurve whose segment is an IfcCurveSegment is not read" |
| N6 label comment | **fixed** | comment and BESLUT now say "level, reading along world X" |
| N7 copy edges | no change needed | unchanged |
| N8 speed | still not measured | as before; not a merge blocker |

## S1 on screen
The Plan cut's plane was set to exact heights in the bench (UK0040208). Results below are for a cut 3 cm below,
1 mm below, at, 1 mm above, 3 cm above and 1.2 m above each copy's elevation (`bench-out/s1-recheck.json`).
- **Level 1, 2, RF and H6 Mezzanine:** at every one of those heights the chosen copy lies at or below the cut, so
  it is visible.
  - Up to "at + 1 mm" the copy chosen is the next one down; from 3 cm above, the storey's own.
  - The cut 3 cm below Level 1, where S1 showed nothing, now draws H6 Ground's copy:
    `shots/recheck-UK0040208-cut-3cm-below-Level1.png`, and the same in the app.
- **Level 0 (the lowest):** a cut below its elevation draws nothing, since there is no copy below it. At and above
  it, Level 0 is drawn. This is the documented "all copies above the cut" case; there is nothing to show there.

## What the fixes could have broken
- **`units()` feeds the annotations.** The change only touches IfcConversionBasedUnit, and only multiplies by the
  UnitComponent's prefix.
  - A DEGREE's component is RADIAN, with no prefix, so it is unchanged.
  - A FOOT given in METRE is unchanged: t3 still has 0 deviation.
  - The annotation canary checks pass (87/87), and the unit tests (254) include the annotation tests.
  - No annotation fixture uses a prefixed conversion unit, so for annotations the fix itself is covered only by the
    grid fixture.
- **Columns against crossings in the built viewer:**
  - t2: within 6 µm, so the WCS case still holds.
  - t1: within 5 µm, and the off-grid column at 0.144 m.
- **The new fixtures against the schema:** `ifcopenshell.validate --rules` (the claude-kit validate venv, EXPRESS
  where rules), "No validation issues found" for both files.
  - `grids-composite-ifc4.ifc`: IFCCOMPOSITECURVESEGMENT(.CONTINUOUS., SameSense, ParentCurve) × 3, one `.F.`.
  - `grids-curvesegment-ifc4x3.ifc`: IFCCURVESEGMENT(.CONTINUOUS., Placement, SegmentStart, SegmentLength,
    ParentCurve) in an IFCCOMPOSITECURVE. That matches IFC4X3_ADD2's attribute order.

## App (final build, second monitor only)
- **Setup:**
  - Rebuilt with `dotnet build` and checked that the layout carries the fixes (`convert-worker.js` holds the
    summary line).
  - Registered as `Modellvisaren.GridsReview` (`app-review.ps1`): fresh LocalState holding only
    `devtools-port.txt` (9342).
  - Started on `C:\Users\vilhe\Documents\UK0040208.ifc` only, window on `\\.\DISPLAY1` (2560,5), captured with
    PrintWindow.
- **First start:** `from: "ifc"`, 11 grids, 0 refused, the # shown and on, Level 0's copy drawn
  (`shots/recheck-app-UK-on.png`).
  - The # off: `mv-grids` = off, the group hidden (`recheck-app-UK-off.png`).
- **Restart:** `from: "cache"`, our 11 grids, no fallback, still off.
- **# on, Plan cut around Level 1:**
  - At −3 cm and at the elevation: H6 Ground's copy. At +3 cm and +1.2 m: Level 1's.
  - The capture at −3 cm shows the grid on its floor with the rows of posts on the lines
    (`recheck-app-UK-cut-3cm-below-Level1.png`).
- **Clean-up:** `-Remove`. The package folder is gone; `Get-AppxPackage` lists only `Modellvisaren.Dev 1.0.59.0` and
  `Modellvisaren 1.0.73.0`. No cloud path was opened.

## New
- Note only: a Plan cut within 1 mm above a copy draws the copy below it (the `clear` margin). Copies are the same
  in plan, so only the height differs. Harmless.
