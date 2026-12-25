VERDICT: EXISTS

That Open's fragments already reads IfcGrid, stores it in the `.frag`, and draws it. That covers the
installed 3.4.8 and the latest 3.6.2. The plan's premise is out of date: "the importer skips IfcGrid"
was true once, but not since `feat: implement grids` (engine_fragment, 2025-11-19). Don't write a STEP or
web-ifc grid reader of our own.

## What exists (verified 2026-12-16)

### Import: `@thatopen/fragments` 3.4.8 (installed), `IfcImporter`
- `Importers/IfcImporter/src/geometry/grid-reader.mjs` (`GridReader`) runs on every conversion. It is
  unconditional (`ifc-file-reader.mjs:198`), with no option to set.
- For each `IFCGRID` it reads:
  - its absolute `ObjectPlacement`, through `FragmentsIfcUtils.getAbsolutePlacement`;
  - premultiplied by web-ifc's `GetCoordinationMatrix`, and scaled by the unit factor;
  - `UAxes`/`VAxes`/`WAxes`, each axis as `{ tag: AxisTag, curve: [x,y,z,…] }` in metres, local to the grid.
- `property-processor.mjs:129` stores each grid as a custom item, category `"ThatOpenGrid"` (`GRID_CATEGORY`),
  with one attribute `data` holding the JSON above. **So the grids live in the `.frag` itself.** A portal
  that only opens cached `.frag` files gets them, without the IFC.
- `IFCGRID` is also in the importer's class list (`classes.mjs:351`), so the grid also comes out as an ordinary
  item `IFCGRID` with its attributes and GUID.
- **Curve support:** only point-list curves, `IFCPOLYLINE` and `IFCINDEXEDPOLYCURVE`.
  - `IFCLINE`, `IFCTRIMMEDCURVE` and `IFCCIRCLE` axes are dropped with a console warning, and listed in
    `data.unsupportedAxes`.
  - 3.6.2 is the same: still only polyline and indexed polycurve.

### Drawing: `FragmentsModel.getGrids(config?)`, 3.4.8 (`FragmentsModels/src/model/grids-manager.mjs`)
- It asks the worker for the grids (`GridsController` reads the `ThatOpenGrid` items' JSON). It returns a
  `THREE.Group` with this structure: grid (`userData.kind="grid"`, the transform applied) › axis groups
  (`kind="axis"`, `tag`, `axis`) › `THREE.Line` (`kind="line"`).
- Labels are opt-in: `getGrids({ labels: { show: true, font: <three Font from FontLoader>, config: { size: 0.2,
  offset: 0.5, … } } })`. It then adds two `ShapeGeometry` text meshes per axis, one at each end, pushed past
  the end by `offset` and turned along the line. A typeface-JSON font has to be supplied.
- Line material: a shared `LineDashedMaterial` (white, `depthTest: false`). It can be swapped with
  `setGridMaterial`, and labels with `setGridLabelMaterial`.
- The group is **not** added to the scene for you. The caller adds it, and owns visibility (the on/off switch
  is `group.visible`) and section clipping (`material.clippingPlanes`, which is not done for you).

### Empirical check (run, not just read)
- I converted a hand-written IFC4 through the installed importer in node (`.orchestrator/grids/tmp/grid-check.mjs`,
  fixture `tmp/grid.ifc`). The fixture is canary.ifc's walls plus an `IFCGRID` placed at (1000, 2000) mm, with
  axes `A` (polyline), `1` (polyline) and `2` (`IFCTRIMMEDCURVE`).
- I then read the `.frag` back with `SingleThreadedFragmentsModel`. Result:
  - categories `{"IFCGRID":[140],"ThatOpenGrid":[158]}`;
  - data `uAxes:[{tag:"A",curve:[0,0,0,10,0,0]}]`, `vAxes:[{tag:"1",curve:[0,0,0,0,6,0]}]`;
  - transform: translation (1, 0, -2), that is three's (x, z, -y) of (1, 2) m;
  - `unsupportedAxes:[{tag:"2",curveType:"IFCTRIMMEDCURVE"}]`, plus the warning.
- **Not run:** `getGrids()` drawing in the real viewer or browser, and label placement on screen.

## Known defects in 3.4.8, fixed in 3.6.2
- **#364, `GridsManager.dispose()` throws on any model with grids.** It treats each grid Group as a Line.
  - In 3.4.8 it does `grid.geometry.dispose()` on a Group: `grids-manager.mjs:250`, called from `data-manager.mjs:15`
    on model dispose. I read this from the code and did not run it. It fires only after `getGrids()` has
    built something.
  - 3.6.2 traverses the group and disposes properly (diffed).
  - On 3.4.8: either work around it (empty the grid group's children before disposing the model), or
    upgrade first.
- **#356 / PR #358 (merged 2026-12-07):** a model with no meshes (grids only) records no coordinates, so its
  grids land off by the coordination shift.
  - 3.6.2 has a reworked coordinate-recording path (`ifc-file-reader.mjs:649`). That is consistent with the fix,
    but I did not run it.
  - Relevant only for a grids-only IFC.
- **PR #314 (2026-10-11, after 3.4.8 of 2026-10-06):** "fix reading of different models on a single api
  instance, fix ordering of points, expose the reader".
  - In 3.4.8 the reader hard-codes modelID 0.
  - 3.6.2 exports `GridReader` (constructor `(webIfc, modelId)`) and returns `errors` instead of warning.

## What I checked
- Installed versions: `@thatopen/components` 3.4.9, `@thatopen/fragments` 3.4.8, `web-ifc` 0.0.77
  (`viewer/package.json` and node_modules). There is no components-front or ui installed.
- Search hit counts in the installed dist:
  - fragments: `IFCGRID` 65 hits in 17 files, `IFCGRIDAXIS` 14, `AxisTag` 16;
  - components: 0 for all of them, and 0 for `getGrids`;
  - web-ifc: schema and typings only.
- Latest on npm: fragments 3.6.2 (2026-12-08), components 3.6.1, components-front 3.6.2, web-ifc 0.0.81.
  - I packed fragments 3.6.2 and components 3.6.1 / components-front 3.6.2 into `tmp/`.
  - I diffed the grid reader and the grids manager.
  - components and components-front: 0 hits for `getGrids`, `IFCGRID` and `ThatOpenGrid`. They do not
    wrap it; it is a fragments-model API only.
- GitHub:
  - `grid-reader.ts` history (10 commits, 2025-11-19 → 2026-10-11).
  - engine_fragment issues #161, #263, #264, #356, #364 (all closed).
  - engine_components #461 "Display IFCGRID in 3D view" (closed).
  - engine_web-ifc #386 "Display IfcGridAxis" (open): web-ifc's own geometry produces nothing for grids.
  - PR #199 "grid labels" was closed; labels came in by another route.
- Docs (docs.thatopen.com):
  - The components tutorial list has `Grids`. Its typings say it "manages grid instances. Each grid is
    associated with a unique world", backed by `SimpleGrid`. **That is the scene ground grid, not IFC grids.**
    Confirmed, and not counted.
  - The FragmentsModel API page mentions `getGrids` (9 hits).
  - `/sitemap.xml` answers 404, so I could not list the tutorials to look for a dedicated grids tutorial.
- web-ifc 0.0.77 helpers, if ever needed: `GetCoordinationMatrix`, `GetWorldTransformMatrix(modelID,
  placementId)`. Fragments exports `FragmentsIfcUtils.getAbsolutePlacement` and `getUnitsFactor`.
- Modellvisaren today:
  - `viewer/src/engine/convert.js` converts with `FRAGS.IfcImporter` 3.4.8 in the conversion worker. It only
    adds classes, so grids are already in every `.frag` it makes now.
  - Annotations are a different route (BESLUT 16): they are read from the importer's web-ifc model by wrapping
    `Dispose`, and appended after the `.frag` in the cache entry (`+annotations-1`). Grids need none of that.

## Open: not checked
- Which curve type real Revit/Archicad exports use for `IfcGridAxis.AxisCurve`. If it is `IfcTrimmedCurve`
  over `IfcLine`, fragments drops those axes, in 3.6.2 too. **Check one real delivered IFC before building:**
  - `grep -c IFCGRIDAXIS` on it, then look at the type of the curve referenced by one axis.
- Whether `.frag` files baked elsewhere (BESLUT 20) with other fragments versions carry `ThatOpenGrid`.
- `getGrids()` rendering, labels and clipping in the real viewer.

## Recommendation to the builder
1. Use `model.getGrids({ labels: { show: true, font } })` on each loaded model. Add the group to the scene,
   switch it on and off with `.visible`, and give its materials the section's `clippingPlanes`. No IFC reading
   of our own, and nothing in the cache format.
2. Upgrade fragments first to get the #364 dispose fix (3.6.x, through `npm run upgrade-thatopen`). Otherwise
   empty the grid group before disposing a model on 3.4.8.
3. First check a real delivered IFC's axis curve type. If it is `IfcTrimmedCurve`/`IfcLine`, the gap is in
   fragments' `GridReader`: add those curve types there (upstream PR), or post-process `unsupportedAxes`.
   Don't build a parallel reader.
