# T11 — review of the IFC grid feature (af7b7ee), 2026-12-16

Reviewed in the clean checkout `.claude/worktrees/ifc-grids-review` (detached af7b7ee): `npm ci`, `npm run build`,
`dotnet build` (Debug x64). Yardstick: `checklist.md`, `tests/*.expected.json`, `oracle.py` (phase 1).
Verdict: **merge after fixes** — 1 must-fix (test fixtures missing from the commit), 4 should-fix, notes.
The reader itself is schema-true and matches the reference values exactly.

## Must fix before merge

### M1 · The reviewer's four test IFCs are not in the commit: a clean checkout fails 4 tests
- `test/grids.test.mjs:272-274` opens `test/fixtures/grids-review/t1…t4.ifc`. Only the four `*.expected.json` are
  committed. The `.ifc` files are git-ignored: `.gitignore:13` `*.ifc`, and the exception `.gitignore:27`
  `!viewer/test/fixtures/*.ifc` does not reach the sub-folder (`git check-ignore -v` names line 13).
- `npm test` from the clean checkout: **248/252, 4 fail with ENOENT** (`/tmp/rv-test.log`). The 252/252 reported
  earlier was in the builder's worktree, where the files lie untracked.
- Fix: add `!viewer/test/fixtures/grids-review/*.ifc` (hand-made, no project data; same as the other fixtures) and
  commit the four files. Byte-identical copies are in `.orchestrator/grids/review/tests/`.
- After copying them in (untracked, removed again): **252/252**.

## Should fix

### S1 · A Plan cut just below a copy's elevation shows no grid at all
- `src/grids.js:656-670` `hiddenCopies(sets, cut, slack = 0.05)` keeps the highest copy with
  `elevation <= cut + 0.05`. A copy up to 5 cm ABOVE the cut is chosen, and the section's clipping then removes it.
  The copy that belongs to the storey in view (the one below) is hidden.
- Seen on UK0040208 in the bench: the cut 3 cm below Level 1 (scene y 3.40, Level 1 at 3.433) drew nothing, while
  `gridChoice()` said Level 1. Screenshot `shots/UK0040208-cut-just-below-Level1.png`, against
  `UK0040208-cut-above-Level1.png`. Also logged: the cut at H6 Ground + 1.2 m = 3.387 chose Level 1 (3.433), which
  lies above the cut.
- Fix: choose by `elevation <= cut` (a small slack downward only), or skip a copy the cut clips.

### S2 · The library's default "off" still reconverts every cached model that has a grid
- `src/viewer.js:858` `gridsOfCached` returns null (convert again) for any old entry with grid items and an IFC at
  hand. `options.grids` is never consulted, and `gridsButton` (`viewer.js:270`) only governs the #.
- So a portal on the library default (`grids` false: nothing drawn, no #) that opens with url + cache pays one
  conversion per cached gridded model after the upgrade, for nothing on screen. The grids are also read and the
  hidden group is built.
- The direction's case 3 was meant to buy a grid the person can see. Fix: with `grids` false, treat case 3 like
  case 2 or 4, and reconvert when `setShowGrids(true)` / `grids` asks. Or write in BESLUT 32 / the lib README that
  the cost is paid anyway.

### S3 · The typings contradict the code on a bare `.frag`
- `viewer/lib/index.d.ts:121`: "Read from the IFC while it converts: a model opened from a bare .frag has none."
- The code (`gridsOfCached` → `gridsFromStored`), BESLUT 32, the lib README and canary `lib-grids-cache-cases`
  all say a bare `.frag` draws fragments' stored straight axes. Make the typings say the same.

### S4 · Case 4 (bare `.frag`) is checked for counts, not for position
- `test/canary/run.mjs:1296` asserts `grids === 1` and `refused === 5` only. Nothing checks that the
  fragments-stored axes land where ours do (`gridsFromStored` converts fragments' viewer-frame transform back to
  Z-up and draws with an identity coordination).
- Offline, fragments' stored axes match the expected world points where it keeps them (t3: 9 of 10, 1 reversed).
  The in-viewer placement of the fallback was not run.
- Add one assertion: an axis end of case 4 equal to the same axis of case 1 in the scene.

## Notes

- N1 **Arc tessellation:** 64 segments per full circle give a 1.8 cm chord sag at r = 15 m (`grids-ifc4.ifc`
  Radiellt; `compare_reader.py`, curve deviation 0.0178 m against the oracle's points). That is fine to look at,
  but not to measure from.
- N2 **Radial grids:** every U axis starts at the centre, so all their tags (and the first V tag) pile up there
  (`shots/t2_ifc4_m_radial_line_wcs_map-top-dark-on.png`). Consider one tag per axis where several axes share an end.
- N3 **Console noise:** fragments' own importer logs "has axes with unsupported curve types that will not be
  displayed" and "skipping IFCGRID … TypeError" on every conversion of such a model, although our reader draws
  them. That misleads whoever reads the console. Say it once in ours, or explain it in BESLUT 32.
- N4 **Conversion-based length unit (pre-existing, `annotations.js:829`, shared):** `ValueComponent` is taken as
  metres whatever its `UnitComponent` is. An inch written as 25.4 MILLI METRE would come out 1000× off. Feet
  defined in METRE (t3) are right.
- N5 **Curve coverage:** IfcEllipse is refused, with the reason given. The schema allows any IfcCurve, so that is
  acceptable. IfcCompositeCurve has no fixture, so that path is untested. IFC4X3 composite segments that are
  IfcCurveSegment (no ParentCurve) are refused with the misleading reason "AxisCurve missing" (`grids.js:219`).
- N6 **Label orientation:** labels read along world X in the world XY plane (`grids.js:559-566`). The comment says
  "flat in the grid's plane", which holds only for level grids. Harmless.
- N7 **Copy rule edges** (`copies-edges.mjs`):
  - 0.9 mm apart → copies; 2 mm → both drawn, stacked.
  - An extra axis on one storey → both drawn.
  - A reversed axis (SameSense) → still copies.
  - Swapped U/V lists → not copies.
  - Untagged axes → still copies.
  - A cut below every copy → the lowest (then clipped).
  - Sound as specified. Copies are compared with the first of a set only, so a chain of 0.9 mm drifts is not
    transitive. Negligible.
- N8 **Speed:** not measured. The headless frame-time loop hung and was stopped. One drawn copy of UK0040208 is
  5 526 line vertices in one group, small against the model.

## 1. Checklist (phase 1) against the code

| Rule | Result | Where |
|---|---|---|
| Attributes by name, not position (2X3 10 / IFC4 11 / 4X3 under IfcPositioningElement) | pass | `grids.js:430-460` (web-ifc typed lines: `Name`, `ObjectPlacement`, `UAxes`…, `PredefinedType?.value`) |
| UAxes/VAxes required, WAxes optional | pass | `grids.js:454-455` (`list()` of a missing W is []) |
| No ObjectPlacement → refused and reported, not drawn at origin | pass | `grids.js:431-434`; t4 'Utan placering' |
| IfcLocalPlacement chain, 2D and 3D, absolute | pass | `grids.js:403-419`, web-ifc `GetWorldTransformMatrix` `:441`; t1 (2D, 4 levels), t4 (2D absolute) exact |
| IfcGridPlacement / IfcLinearPlacement refused, not drawn at origin | pass | `grids.js:407-409`; builder fixtures 'På rutnät', 'Längs linje' refused |
| Length unit (SI prefix, conversion-based) | pass (N4) | `grids.js:164,442`; t1 mm, t3 ft, t4 mm exact |
| Plane angle unit for circle trims | pass | `grids.js:388-390`; t2 'a' (DEGREE) exact |
| SameSense `.F.` | pass | `grids.js:496`; t1 B, t3 W1 exact |
| IfcPolyline | pass | `:205` |
| IfcIndexedPolyCurve incl. IfcArcIndex | pass | `:268-285`; t2 Y3, t3 V2, builder's indexed arc |
| IfcTrimmedCurve on IfcLine, magnitude, parameter/point | pass | `:356-376`, `lineOf :333-338`; t2 X2 ends at 12 |
| IfcTrimmedCurve on IfcCircle, SenseAgreement, cartesian | pass | `:377-396`; t2 'a', 'b' |
| IfcCircle (full), one tag | pass | `:211`, `gridsToViewer :546-547`; t4 Ring |
| IfcOffsetCurve2D, positive = left | pass | `:228-263`; t2 X3 at x = 16 |
| Unbounded IfcLine: sensible extent, not lost | pass | `:470-491` (span of the bounded axes + 10 %); t2 X1 covers 0..12 |
| Representation (FootPrint) not drawn; axes are | pass | not read anywhere |
| IfcMapConversion not applied, passed on | pass | `:167-178` |
| Context WCS / TrueNorth not applied, same as geometry | pass | verified on screen, §2 |
| Containment reported, not used for position | pass | `:181-191,443-449` |
| IfcRelPositions ignored | pass | not read |
| Several grids per file, grid per storey | pass | t2 (2 grids), t3 (2 storeys), UK0040208 (11) |
| IfcEllipse / B-spline | refused, reported | `:236-237` (N5) |

## 2. The WorldCoordinateSystem claim — true in this viewer
- t2 has its WCS at (500, 200, 0) m. In the BUILT viewer (bench, headless Edge), every column's box centre lies
  **0 to 6 µm** in plan from the oracle's grid crossing, mapped through the grid group's own transform
  (`bench-check.mjs`, `bench-out/` t2).
- So fragments' geometry ignores the WCS exactly as `readGrids` does. My expected file assumes the same:
  `start/end` and `origin` are without the WCS, `*_wcs` are with it. The unit test checks web-ifc's column meshes
  against `origin` (`grids.test.mjs:312-317`).
- With two models open (t2, then t1 beside it, the second moved by (86.0, -1, -43.5) in the scene), each grid
  stays on its own model's columns (≤ 6 µm, and t1's off-grid column at the expected 0.144 m;
  `two-models.mjs`).

## 3. Numbers
- **`compare_reader.py`** (`node tools/grids.mjs` against the reference):
  - Against `expected.json`, t1…t4: missing 0, extra 0, **largest end deviation 0.0 m**, curve 1.8e-15 m. In t4,
    'Utan placering' is refused as intended.
  - Against `oracle.py`, UK0040208: 253/253 axes, deviation **0.0 m** (6 decimals).
  - Against the oracle, the builder's three fixtures: every drawn axis matches. The missing ones are deliberate
    refusals: no placement, IfcGridPlacement, IfcLinearPlacement, IfcEllipse. Arc sag as in N1.
- **The copies in the repository:** `test/fixtures/grids-review/*.expected.json` are byte-identical to mine
  (`cmp`). The test asserts against them as they stand: start/end 1e-5, curve points 1e-4, unbounded lines through
  `must_cover`, the no-placement grid refused, the columns at `origin`. Nothing is regenerated. The `.ifc` files are
  missing (M1).

## 4. On screen (bench, headless Edge; `shots/`)
- **Lines through columns:** every t1…t4 column sits on its crossing, at 0 to 6 µm, and t1's K4 at the expected
  0.144 m. Each grid's Y equals its storey's floor in the scene.
- **Shots** (`*-top-*`, `*-iso-*`, `*-zoom*`, `*-off.png`):
  - Tags sit at both ends, one for a closed ring, none for an untagged axis.
  - They are readable on dark and light (`UK0040208-zoom-G_-1-3d-light.png`, `t2…-iso-light-on.png`).
  - With the grid off, none is drawn.
- **UK0040208:**
  - With the grid on and no cut, only Level 0's copy is drawn (`gridChoice`).
  - In the zooms of G/-1, E/-2 and C/-1, Level 0's grid runs under the ground slab.
  - Under the cut above Level 1, the rows of posts stand on the dashed lines (`UK0040208-cut-above-Level1.png`).
  - The 4 IfcColumns in the file are about 200 m outside the grid, so the distances there are meaningless (oracle
    and bench agree: 198.58 to 201.59 m).
- **Click through a grid line:** a click on axis G (top-down) selected the roof under it
  (`UK0040208-click-through-grid.png`). Grids are not in the hit path: `viewer.js` asks only `entry.annotations`,
  never `entry.grids`.

## 5. The per-storey rule
- **On UK0040208, with Plan cuts at every storey + 1.2 m**, each cut draws the highest copy at or below the cut,
  which is the storey's own grid or a copy within 0.15 m of it:
  - Level 0 → Level 0; H6 Ground → Level 1 (S1); Level 1 → Level 1.
  - Rear Ext → Level 2; Mezzanine and Level 2 → Level 2.
  - Original RF → Original RF; H6 Second → Level 3; Level 3 → Level 3.
  - H6 RF → H6 RF; RF → RF.
- **On t3** (two different grids, not copies), both are drawn under every cut, as specified.
- **Copy test:** sound (N7). Its one defect is S1.

## 6. The cache rule
- **Read in `viewer.js:765-800,858-885`:**
  - Case 1: our section → used. In the app the second start came `from: "cache"` with 11 grids, no fallback.
  - Case 2: no IFCGRID and no ThatOpenGrid item → nothing, no conversion.
  - Case 3: items and the IFC at hand → this one model is disposed and converted again, and the new entry is
    `put` under the same key (`viewer.js:837-845`).
  - Case 4: items and no IFC → `gridsFromStored`, the fallback, said in the console.
- **Canary `lib-grids-cache-cases` passes** all four (cases 1, 3, 2 and 4, in that order).
- **No old-format gap:** `FORMAT` carries the fragments version (`build.mjs:76`), so every entry that can load was
  made by 3.4.8. 3.4.8 keeps an IFCGRID item even for a grid its GridReader throws on (t1: IFCGRID 1, no
  ThatOpenGrid data). So the detector also catches those.
- **Gaps:** S2, S4.

## 7. The decision: own reader primary — justified
Fragments' own importer was run in Node on each file and its stored `ThatOpenGrid` axes compared with the
references (`frag-check.mjs`):

| | right | reversed | wrong | dropped |
|---|---|---|---|---|
| t1 (IFC2X3, 2D placement) | 0 | 0 | 0 | 6, whole grid: "skipping IFCGRID … TypeError" |
| t2 | 6 | 0 | 0 | 5: trimmed arcs ×2, IfcLine, trimmed line, offset |
| t3 | 9 | 1 (SameSense ignored) | 0 | 0 |
| t4 | 0 | 0 | 2 (the no-placement grid, put at the identity) | 2: the 2D-placed grid, lost whole |
| **t1…t4** | **15 / 31** | 1 | 2 | 13 |
| UK0040208 (Revit IFC4X3, all IfcIndexedPolyCurve) | **253 / 253** | 0 | 0 | 0 |

- **3.6.2** (packed, run from a scratch `node_modules`) gives **identical** counts on all five.
- For the one real model, fragments would have been enough. But Revit writes its arc grids as IfcTrimmedCurve
  (revit-ifc `GridExporter.cs`: `Use2DPolyLineOrTrim`). Those, unbounded lines, offset curves and every grid placed
  by an IfcAxis2Placement2D are lost in both versions, and a placement-less grid lands at the origin.
- **"Fragments' reader cannot be the primary source" is true, and stays true with 3.6.2.** The orchestrator's
  decision is right.

## 8. The app (Debug build from the review checkout, second monitor only)
- **Run:** `app-review.ps1`, a copy of the builder's `app-test.ps1` pointed at this checkout. It used its own
  identity `Modellvisaren.GridsReview` (fresh LocalState, settings.dat empty, no `.ifc` association) and DevTools
  port 9342. Windows went to `\\.\DISPLAY1` (2560,5); captures were PrintWindow of the app's own window only; clicks
  went through DevTools. The release 1.0.73 and `Modellvisaren.Dev` were not touched.
- **No cloud file:** each start got one explicit local file (`Documents\UK0040208.ifc`, then the canary fixture
  in the checkout); `bench.models()` held only that file.
- **UK0040208:**
  - It opened from `ifc` with 11 grids, 0 refused, the # shown and on, and Level 0's copy drawn
    (`app-UK0040208-G1-on.png`).
  - The # off → `mv-grids` = off, group hidden (`…-G1-off.png`).
  - **After a restart:** `from: "cache"`, our grids, still off (`…-after-restart.png`).
  - **# on again, Plan cut above Level 2:** the cut is 8.39 and Level 2's copy (15.505) is drawn on its floor, with
    the posts on the lines (`app-UK0040208-plan-cut-level2.png`).
- **canary.ifc** (no grid): the # is hidden (`app-canary-no-grid.png`).
- **Clean-up:** `-Remove` unregistered the identity and its package folder is gone. `Get-AppxPackage` lists only
  `Modellvisaren.Dev 1.0.59.0` and `Modellvisaren 1.0.73.0`.
- **Left in the checkout, all git-ignored:** `app\bin`, `dist\grids-review-copy`, `app\Assets\viewer`, `dist\lib`.
  `app/Package.appxmanifest` was restored after the build.

## 9. Library and docs
- **Off by default: yes.** No #, the group stays invisible (`viewer.js:270-271`, the frame loop `:1231-1234`).
  Data is still read, and old entries are still reconverted (S2).
- **Names agree** across `index.d.ts`, the lib README, README, UPGRADING and BESLUT 32: `grids` option (false /
  true / "on"), `setShowGrids`, `hasGrids`, `gridReport()`, the `grids` event (`{ id, grids, refused, fallback }`),
  `mv-grids`.
- **One contradiction:** S3.
- **BESLUT 32's claims about fragments** hold on what I ran: point-list curves only, SameSense ignored, a 2D
  placement throws, no placement goes to the identity, the same in 3.6.2. The dispose bug #364 was not run.

## 10. Nothing else broke
- `npm test`: 252/252 (with M1's files present); `npm run build` then `npm run canary`: **87/87**.
- Picking through a grid works (§4). Measuring and snapping use the same raycast path, which never includes the
  grids. I read that in the code; it was not run.
- Speed: N8.

## Files of this review
- `compare_reader.py`, `frag-check.mjs`, `bench-check.mjs`, `uk-focus.mjs`, `two-models.mjs`, `copies-edges.mjs`.
- `app-review.ps1`; the outputs in `bench-out/`, `oracle-out/`; screenshots in `shots/`.
- `fr362/` is a scratch `node_modules` with fragments 3.6.2.
