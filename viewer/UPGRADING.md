# Upgrading That Open

That Open (`@thatopen/components`, `@thatopen/fragments`) releases often, and three.js and web-ifc move
with it. An upgrade here is one command and, when it goes well, one commit:

```powershell
cd viewer
npm run upgrade-thatopen -- --check     # what is out and what it would move to; changes nothing
npm run upgrade-thatopen                # upgrade, test, build, run the canary checks
```

`tools/upgrade-thatopen.mjs` picks the newest components release at least 7 days old (`--min-age`, or
`--to x.y.z` for one in particular), the fragments release that goes with it, and **exactly the three and
web-ifc versions That Open itself builds components with** (its devDependencies). Its peer ranges are
open-ended (`three >=0.182.0`), so "the newest that satisfies" would be a version nobody at That Open ran.
Then it installs them, runs `npm test`, builds, runs `npm run canary`, updates the versions in
`THIRD-PARTY-NOTICES.md`, and says what to do next. It commits nothing.

## Where That Open is used

Only in `src/engine/`. Nothing else in `src/` imports `@thatopen/*`, `camera-controls` or `web-ifc`; the
section tool, the filter, the annotations and the messages talk to the engine's own small API. three.js is
used freely: it is the scene the viewer draws in.

| File | What |
|---|---|
| `src/engine/index.js` | the scene, camera, lights, renderer (components' SimpleRenderer, on demand) and fragments; loading and disposing models; fitting; the cut; the overlay |
| `src/engine/model.js` | one model: raycast, highlight, visibility, its items' properties, its IFC classes |
| `src/engine/props.js` | fragments' item data turned into the properties pane's JSON |
| `src/engine/caps.js` | the section caps: a chunk spliced into three's mesh shader |
| `src/engine/convert.js` | the conversion in the worker: IfcImporter, and the IfcAnnotations read from web-ifc |
| `src/engine/schema.js` | the IFC class names as web-ifc lists them, and which class has classes under it (`hasSubclasses`: web-ifc's classes are derived from one another as the schema's are) |
| `src/annotations.js` | reads IfcAnnotation through web-ifc's IfcAPI (handed in; tested in Node with the real web-ifc) |

## What the viewer leans on, and the check that watches it

`npm run canary` runs the built viewer in the installed Edge (headless, through playwright-core) on
`test/fixtures/canary.ifc`, a hand-written IFC4 file: two walls, a slab, a room, a wall type, property and
quantity sets, and an IfcAnnotation. Each check is named after the behaviour it guards. When one fails
after an upgrade, this table says where to look.

| Check | The behaviour it relies on | Handled in |
|---|---|---|
| `converts-in-worker` | `IfcImporter.process` with a read callback, and IfcLoader's web-ifc settings, gives the same model IfcLoader would (BESLUT 14) | `engine/convert.js`, `engine/index.js` (`webIfcSettings`) |
| `load-keeps-bytes` | `fragments.core.load` TRANSFERS the buffer it is given, emptying it; the engine hands it a copy so the cache gets the bytes | `engine/index.js` (`load`) |
| `spatial-zones-drawn` | `IfcImporter.classes.elements` is a Set the importer reads in `process()`; adding IFCSPATIALZONE draws zones, always shown (3.4.8 and 3.6.2 leave it out; BESLUT 29) | `engine/convert.js` (`drawSpatialZones`) |
| `annotations-from-dispose` | fragments drops IfcAnnotation (no triangles); web-ifc's `IfcAPI.Dispose` and `StreamMeshes` are wrapped to read them from the importer's own model before it goes (BESLUT 16) | `engine/convert.js` (`withAnnotations`) |
| `grids-drawn` | the same Dispose hook reads IfcGrid (`grids.js` readGrids) with web-ifc's `GetWorldTransformMatrix` and `GetCoordinationMatrix`; fragments' own `GridReader` (3.4.8, and 3.6.2) is NOT used: it keeps only point-list axes, ignores SameSense, draws IfcIndexedPolyCurve arcs straight (3.4.8) or leaves the axis out (3.6.2), throws on an IfcAxis2Placement2D and puts a grid without a placement at the origin (BESLUT 32). If a later fragments reads grids fully, compare before switching | `engine/convert.js` (`withAnnotations`), `grids.js` |
| `lib-grids-host-frag` | a host's .frag is drawn from its `ThatOpenGrid` items (3.4.3 pairs, 3.4.5 on triples, told by the metadata `version` or, unstamped, by the numbers; refused when they cannot tell), every point where the IFC path puts it, with no request for the IFC beside it; `gridsFromIfc` converts it (BESLUT 32) | `grids.js` (`pointLayout`, `gridsFromStored`), `engine/model.js` (`storedGrids`), `viewer.js` (`gridsOfCached`) |
| `lib-grids-cache-cases` | fragments' importer stores each grid as a `ThatOpenGrid` item (JSON `data`: `transform`, `uAxes`/`vAxes`/`wAxes` `{ tag, curve }`, `unsupportedAxes`) and the IfcGrid as an `IFCGRID` item; read with `getItemsOfCategories` / `getItemsData`, NOT `getGrids()` (its dispose threw in 3.4.8, #364, fixed in 3.6.2). An old cache entry is reconverted only when they are there, and a bare .frag is drawn from them (BESLUT 32) | `engine/model.js` (`storedGrids`), `viewer.js` (`gridsOfCached`), `grids.js` (`gridsFromStored`) |
| `textures-drawn` | fragments and web-ifc carry no texture (a body is positions and normals, a style its colour), so the same Dispose hook reads `IfcIndexedTriangleTextureMap` on `IfcTriangulatedFaceSet` itself (`textures.js` readTextures): the face set's own coordinates placed by `GetFlatMesh`'s `flatTransformation` after web-ifc's move of the body to its centre, and an `IfcBlobTexture`'s bytes from the file, because web-ifc 0.0.77 cuts an `IfcBinary` short (`"089504E470D0A..."` comes back `"089504E470"`). The image is drawn over fragments' colour with a polygon offset, and steps aside where fragments draws the item in another colour. If a later web-ifc reads binaries whole or keeps texture coordinates, compare before switching | `textures.js`, `texture-view.js`, `engine/convert.js` (`withAnnotations`), `engine/model.js` (`attachTextures`) |
| `camera-fits` | `fitToSphere` frames the model | `engine/index.js` (`fit`) |
| `look-mode` | camera-controls turns in place when its orbit point is held a millimetre in front of the camera (distance limits at the camera, infinityDolly off, positive rotate speeds turn the way the mouse goes); `truck` pans; fragments' `raycast` takes any camera, so a narrow one at the camera finds what is straight ahead | `engine/index.js` (`enterLook`, `leaveLook`, `pan`, `step`), `engine/model.js` (`raycastAlong`) |
| `zoom-out-bounded` | components turns on camera-controls' infinityDolly, so `maxDistance` alone does not stop the zoom; `setBoundary` fences the orbit point | `engine/index.js` (`fit`) |
| `spaces-hidden-by-class` | `getItemsOfCategories` lists categories in two spellings (IfcSpace, IFCSPACE); `setVisible(false)` also keeps an item from being picked (BESLUT 11, 15) | `engine/model.js` (`classes`, `setHidden`), `filter.js` (`classKey`) |
| `properties-walk` | `getItemsData` with `ITEM_QUERY`: `IsDefinedBy` holds BOTH the property sets and the type object | `engine/props.js` |
| `section-clips-picking` | `model.getClippingPlanesEvent` hands the cut to the fragments worker, which raycasts with it (BESLUT 9) | `engine/index.js` (`load`) |
| `section-caps` | three's mesh fragment shader has `#include <opaque_fragment>`, and every fragments material passes through `materials.list.onItemSet` | `engine/caps.js`, `engine/index.js` |
| `offline` | the fragments worker and web-ifc's WASM are served beside the bundle: never `FragmentsManager.getWorker()` or `autoSetWasm`, which fetch from unpkg (BESLUT 5) | `engine/index.js`, `build.mjs` (`RUNTIME_FILES`) |
| `no-page-errors` | nothing above logged an error | - |
| `cache-roundtrip` | a cached `.frag` (with the annotations after it) loads instead of the IFC (BESLUT 13) | `engine/index.js` (`load`), `annotations.js` (`packCache`) |
| `renders-on-demand` | `RendererMode.MANUAL`: components draws nothing unless `needsUpdate` is set; the engine sets it on camera, resize and `model.onViewUpdated` (BESLUT 19) | `engine/index.js` (`requestRender`) |
| `tools-in-overlay` | `renderer.onAfterUpdate` fires after every frame; the engine draws its overlay there over a cleared depth buffer | `engine/index.js` (`overlay`) |
| `lib-fragments-baked-elsewhere` | a .frag baked by fragments 3.4.3 (`test/fixtures/canary-fragments-3.4.3.frag`, operan-pulse-portal's bake) loads in the fragments we ship | `viewer.js` (`open`, `fragments`) |
| `lib-model-visible` | a fragments model's `object.visible` hides it from the screen; picking skips it ourselves (the worker's raycast does not know) | `engine/model.js` (`setShown`), `viewer.js` (`pick`) |
| `lib-model-tint` | `getItemsMaterialDefinition` gives each item's own colour (structured-cloned: `isColor` and r/g/b survive, methods do not); `setColor` per item; `resetHighlight([id])` touches only that item | `engine/model.js` (`setTint`, `unselect`) |
| `lib-see-through` | a highlight with `transparent` and an opacity is drawn INSTEAD of the item's own material (fragments 3.5.0 on, engine_fragment #318); 3.4.8 drew the opaque original too, so ghosts and see-through colours came out solid. Read as the captured frame's alpha | `engine/model.js` (`solid`, `applyPainted`), `viewer.js` (`isolate`, `setGuidColours`) |
| `lib-select-and-frame-guid` | `getLocalIdsByGuids` and `getMergedBox` | `engine/model.js` (`localIdsOf`, `boxOf`), `engine/index.js` (`frame`) |
| `lib-offline-and-clean` (after `destroy`) | `components.dispose()` lets go of everything; nothing logs an error afterwards | `engine/index.js` (`destroy`) |
| `fit-in-zero-size-view` | a fit while the view has no size waits for one; the renderer hears of a resize before the camera does | `engine/index.js` (`fit`, `onResize`) |
| `stage-fills-host` | `SimpleRenderer.setupLogo()` writes an inline `position: relative` on a container it finds `static`; `viewer.css` overrides it with `!important` | `viewer.css` (`.mv-stage`) |
| `cloud-opens` | a `RawShaderMaterial` (GLSL3) with a non-normalised `Uint16Array` vec4 `position` draws (three binds it with `vertexAttribPointer`, as floats); an integer `DataTexture` (`RGBAIntegerFormat`, `RGBA8UI`) reaches a `usampler2D` | `pointcloud/material.js`, `pointcloud/clouds.js` |
| `cloud-on-model` | fragments' `getCoordinationMatrix` is web-ifc's coordination matrix, so `matrixWorld × it` takes the IFC's own coordinates (Y up) to the scene | `engine/model.js` (`frame`), `viewer.js` (`placeClouds`) |
| `cloud-cut-by-section`, `cloud-picked-in-front` | the engine's `clippingPlanes()` are components' global planes, which the clouds pass to their own shader uniforms and their pick | `pointcloud/clouds.js` (`frame`, `pick`) |
| `cloud-idle` | components' `renderer.onBeforeUpdate` fires once per drawn frame, after `needsUpdate` is cleared, so a request from inside it is the next frame and an idle view draws nothing | `engine/index.js` (`onBeforeFrame`) |
| `planes-follow-scene` | components' camera keeps near 1 and far 1000 unless told; the engine sets them per frame | `engine/index.js` (`followScene`) |
| `cloud-preview-replaced`, `cloud-close`, `lib-cloud` | the viewer's own cloud bookkeeping | `viewer.js`, `pointcloud/clouds.js` |
| `lib-section-box-arrows-hidden` | nothing of a dependency's: `setBoxArrows` hides the arrows (no hit) and keeps the box's planes; `pixels` scales them on screen | `viewer.js` (`setBoxArrows`, `showExtent`), `gizmo.js` (`createBoxHandles` `pixels`) |
| `lib-section-box-turned` | `getItemsGeometry` gives an element's vertices (`positions` and a `transform` per part), which `orient: "auto"` reads its heading from; three's `Quaternion.setFromAxisAngle` turns Y the way `section.js` `toWorld` does (makeRotationY), so planes, outline and arrows agree; `Ray.intersectBox` in the box's own frame for shift-drag | `viewer.js` (`orientedOf`, `boxTo`, `showExtent`, `shiftGrab`), `gizmo.js` (`createBoxHandles`, `createBoxOutline`), `section.js` (`planHeading`, `boxPlanes`) |

A behaviour that moved is fixed in the file named, and the check stays. A new workaround gets a check of
its own and a row here.

### pdf.js (the Ritning page)

pdf.js is pinned (`pdfjs-dist` in `package.json`) and not part of `npm run upgrade-thatopen`: take a new one by
hand, then build and run the canary checks. The page reads the sheet's elements from pdf.js's OPERATOR LIST,
whose shape is not a public promise and changed between major versions (the path encoding below is 6.x's).

| Check | What it leans on | Where |
|---|---|---|
| `sheet-reads-element-marks` | `BMC /Element<id>` arrives as `beginMarkedContent` with `[{ name }]`, a BDC's tag as a string; a path is one `constructPath` `[paintOp, [Float32Array], minMax]` with draw codes 0-4; `endPath` is a clip; the CTM follows `save`, `restore`, `transform` and the forms | `sheet/pdf-elements.js` |
| `sheet-joins-by-element-id` | fragments keeps `Tag` among an item's attributes, and `getClasses` / `readClass` list a class | `viewer.js`, `sheet/rows.js` (`elementIdOf`) |
| `sheet-click-lights-all-three` | `page.render` takes a `canvas`, a `viewport` and a `transform`; the outlines sit on what was rendered | `sheet/sheet-view.js`, `sheet/sheet-page.js` |
| `sheet-model-on-the-sheet` | `getItemsData` with `attributesDefault: false, attributes: [...]` gives the named attributes alone; `getBoxes(localIds)` gives each item's own box in the scene, as `getMergedBox` of one does; `getItemsGeometry` gives `positions`, `indices` and a `transform` per part | `engine/model.js` (`attributesOf`, `boxesOf`, `geometryOf`), `viewer.js` (`readAttributes`, `boxesOfGuids`, `trianglesOfGuids`), `sheet/fit.js` |
| `sheet-views-open-and-close` | a view whose pane is `display: none` has no size: the viewer's fit and frame wait for one, and the sheet view frames what was asked for when it gets one | `sheet/sheet-page.js` (`layout`, `setPanes`), `sheet/sheet-view.js` (`wanted`) |
| `sheet-whole-model` | nothing of a dependency's: no sheet chosen is the whole model | `sheet/sheet-page.js` (`showSheet`) |
| `sheet-several-models` | the same file opened twice is two models with the same GlobalIds; `readClass` gives each its `model` | `sheet/rows.js` (`buildTable`), `sheet/fit.js` (`fitModels`, `foreignModels`) |
| `sheet-optional` | nothing of a dependency's: without a sheet the page is the model and the table | `sheet/sheet-page.js`, `sheet.css` (`sp-no-sheet`) |
| `sheet-as-the-app` | nothing of a dependency's: the page's messages with the app, played by a stand-in `chrome.webview` (`test/canary/as-app.mjs`), which the bench's own way in does not exercise | `sheet/sheet-page.js`, `host.js`, `app/Views/ModelViewer.xaml.cs` |
| `sheet-table-groups-and-checks` | nothing of a dependency's: the table and the kept state | `sheet/table.js` |
| `sheet-whole-building` | fragments' `getSpatialStructure()` still gives a tree in which a level of classes (a `category`, no `localId`) alternates with a level of items (a `localId`), a storey's elements under it - which is how an element's storey is read; and nothing of a dependency's: the whole building as the page's first choice, every class in one table, grouped on the class to begin with, written out with the classes as its query | `engine/model.js` (`placesOf`), `viewer.js` (`readClass`), `sheet/rows.js` (`tableBuilder`, `wholeLayout`), `sheet/sheet-page.js` (`choices`, `readClass`), `sheet/ifccsv.js` (`queryOf`) |
| (no check: the canary's model is IFC4 and has no classification) | the importer's lists (`classes.abstract`, `relations`) are still where a class and a relation are added, `getItemsData` still gives a followed relation as an array of items with `_category` and `_localId`, and an item asked for beside the one that leads to it still comes back without its own relations - or no longer does, which is as good. Seen in the table: an IFC2x3 door has a *Typ*, a wall a *Material* | `engine/convert.js` (`takeEverything`), `engine/schema.js` (`classesUnder`), `engine/model.js` (`readAssociations`), `engine/props.js` |
| `sheet-box-and-isolate` | nothing of a dependency's: the section tool's Box and Isolera follow what is lit in the QTO tab, and Isolera draws that alone, following another row picked (not a click in the model), until pressed again | `viewer.js` (`isolate`, `setBoxTarget`, `applyVisibility`), `section.js` (`isolationFor`), `markup.js`, `sheet/sheet-page.js` (`applyStates`, `pickFrom`) |
| `sheet-room-box` | nothing of a dependency's: a Box around rooms draws them whole and dashed (`setUncutGuids`) and not as elements, with the building around them cut to the Box, held with nothing lit until the Box is off; a Box around a wall draws nothing whole | `sheet/sheet-page.js` (`showModel`, `roomsOfBox`), `viewer.js` (`setShowSpaces` in its turn, `setUncutGuids`), `sheet/rows.js` (a row's `category`) |
| (in `sheet-export-files`) | nothing of a dependency's: only the columns shown are written out - no GlobalId and no count until *GlobalId* and *Antal* are ticked under the gear, and none again when they are put away | `sheet/rows.js` (`ID_COLUMN`, `COUNT_COLUMN`, `opt`, `summedColumns`), `sheet/table.js` (`chosen`, `columnTotal`), `sheet/ifccsv.js` (`designOf`, `tableOf`) |
| (in `sheet-export-files`) | nothing of a dependency's: a grouped workbook's elements are rows at outline level 1, closed, under their group's; a row put out with the eye is in no export and the mall's query leaves it out (`! <GlobalId>`); shown again it is on the sheet as it was | `sheet/ifccsv.js` (`exclusionOf`, `foldedOf`, `queryOf`), `sheet/mall.js` (`gather`, `tableSheet`), `sheet/xlsx.js` (`levels`), `sheet/sheet-page.js` (`hideRows`, `exportInput`) |
| `sheet-table-fills-its-view` | nothing of a dependency's: the columns are widened to the table's right edge when they are fewer than its width, again when the view is resized (a `ResizeObserver` on `.tb-scroll`), and scroll sideways when they are more | `sheet/table.js` (`lineLayout`'s `room`, `laidFor`) |
| `sheet-table-first-column-sum` | nothing of a dependency's: with a summed column shown first, a group's row and the total's show its sum beside their label, over the elements' numbers (flex and text-overflow in one cell) | `sheet/table.js` (`lineLayout`, `labelCell`), `sheet.css` (`tb-with-sum`) |
| `sheet-export-files` | the browser's `CompressionStream("deflate-raw")` packs the workbook (a zip that reads back); web-ifc's `IfcWall` is still the class `IfcWallStandardCase` is derived from after minifying, which is how the mall's query knows to ask for the class alone; nothing of a dependency's, but of the pipeline's: the mall is its template's cells (the query in B1, types in row 4, names in row 5, row 6 empty where no column has a format, and nothing under it), named `Template <class>.xlsx`; the table's own grouping control is what the export groups on; a blob with a `download` name is handed over as a download | `sheet/zip.js`, `sheet/xlsx.js`, `sheet/mall.js`, `sheet/ifccsv.js` (`designOf`), `engine/schema.js` (`hasSubclasses`), `host.js` (`saveFile`) |
| `sheet-export-as-the-app` | nothing of a dependency's: in the app the file is POSTed to `./export/{name}` and the answer says where it was saved; `reveal` asks the app to show it | `host.js` (`saveFile`), `sheet/sheet-page.js` (`exportTable`), `app/Views/ModelViewer.xaml.cs` (`SaveExport`) |
| `sheet-mall-opened` | the browser's `DecompressionStream("deflate-raw")` unpacks a workbook, and a page's `<input type="file">` hands it over; nothing else of a dependency's: a format typed in the gear is in the cells and row 6, and the mall opened again through the file input is an entry of the class list, kept in the state, and writes the same CSV and mall | `sheet/zip.js` (`unzip`), `sheet/xlsx.js` (`readXlsx`), `sheet/mall.js` (`readMall`, `tableFromMall`), `sheet/selector.js`, `sheet/format.js`, `sheet/table.js`, `sheet/sheet-page.js` (`openMall`) |
| `sheet-offline-and-clean` | pdf.js fetches its worker, character maps, fonts and decoders from `pdfjs/` beside the page, and nothing else | `build.mjs` (`PDFJS_FILES`, `PDFJS_FOLDERS`), `sheet/sheet-view.js` (`pdfOptions`) |

### IfcCSV (the Ritning page's export)

Not a dependency: nothing of IfcCSV or IfcOpenShell is in the bundle. The page writes its table in IfcCSV's
terms and a mall from which `tools/table_from_mall.py` makes the same table from an IFC, with IfcCSV
(`sheet/ifccsv.js`, `sheet/mall.js`; BESLUT 25). What that leans on is IfcCSV's and IfcOpenShell's BEHAVIOUR,
which no check in the release can see, because the release has no Python:

- how the selector reads an attribute path (`get_element_grammar`, `_get_element_value`): which characters a
  name can hold as it stands, that a quoted name loses its backslashes, the words it reads as its own (`type`,
  `count`, `class` ...), that a property named `id` is thrown away, and that `count` is 1 for an element;
- the `query:` facet, which is how the mall asks for one class without its subclasses; that several classes
  in one query (`IfcDoor, IfcWindow`) are every element of any of them, which is the whole building's query;
  and the selector's words `class`, `storey` and `building`, which are the columns *Klass*, *Våning* and
  *Byggnad* (`storey.Name` must be the storey fragments' spatial structure gives the same element, or the two
  tables differ);
- `IfcCsv.export` with `output=None, format=None`: the values are then in `results`, a row an element with the
  GlobalId first, and what it writes for a missing value, yes and no, and a list;
- IfcCSV's own grouping (`group_results`), for what a mall may ask of a pipeline built on it: `MAX`, `MIN` and
  `AVERAGE` stop on a group without a number, `VARIES` needs a `varies_value` beside the type, and columns with
  no `GROUP` among them make one row of the whole table. So `designOf` writes `MAX` only where every group has a
  number, never `VARIES`, and a table of elements as `GROUP` on every column and the GlobalId;
- the selector's format language (`ifcopenshell.util.selector.format`), which the script hands a format of row
  6 to when it is not the pipeline's own `scale`;
- and since the page READS the language too (BESLUT 26): the three Lark grammars of `ifcopenshell/util/selector.py`
  (`filter_elements_grammar`, `get_element_grammar`, `format_grammar`) and what is done with them
  (`FacetTransformer`, notably `compare`; `_get_element_value`; `FormatTransformer`), which `sheet/selector.js` and
  `sheet/format.js` are ports of, from 0.9.0.post1. 0.9.0 added decimal values, `/* comments */` and a last `+`,
  `round` handing back a text that is no number, and `!=` over a list being the list's; a new IfcOpenShell is
  diffed there first, and the port follows;
- Python's own arithmetic: the script adds a group's numbers one after the other, from the least up, because
  the page does (`sum` carries the rounding along since Python 3.12, and the two then differ in the twelfth
  digit now and then).

`python tools/check_ifccsv.py` checks all of it against whatever IfcCSV is installed (it needs
`pip install ifcopenshell ifccsv openpyxl`, and node): the spellings of `test/fixtures/ifccsv-names.json`
(`npm test` holds the code to that file, the script holds the file to IfcCSV), and the page's own code against
`tools/table_from_mall.py` on a model it makes - the CSV byte for byte; the page's selector against
`filter_elements` and `get_element_value`, its formats against the script's, and every mall it writes opened again
in the page's table against the script's table from the IFC. With a model and an exported table it
compares a real export the same way. **Run it when IfcCSV or IfcOpenShell has a new version**, and when
`ifccsv.js`, `mall.js`, `selector.js`, `format.js`, `rows.js` (`compareValues`) or the script changes; then write the version it passed with
into `CHECKED_WITH` (`sheet/ifccsv.js`). Last passed: IfcCSV 0.9.0, IfcOpenShell 0.9.0.post1, Python 3.12,
2026-11-11.

**The page and the script say the same rules twice**, in JavaScript and in Python: how a group's values are
gathered (`gather`), the one order of values (`compareValues`), how a number is printed (`String(n)` there,
`js_number` here), the cut of a text an Excel cell cannot hold (`MAX_TEXT`), and where a mall says what (`ROWS`,
`PREFIX` and `TYPES` there; `QUERY_CELL`, `TYPES_ROW`, `NAMES_ROW`, `FORMATS_ROW`, `PREFIX` and `TYPES` here). A
change to one is a change to the other. The mall's layout is not this repository's to change at all: it is the
layout of the quantity pipeline's own templates, which that pipeline's script reads cell by cell (BESLUT 25).

## After an upgrade

- **A new fragments version may write grids differently.** The bare-.frag fallback reads `ThatOpenGrid` curves by
  the writer (`grids.js` `pointLayout`): a stamp from 3.4.8 to 3.6.2 (`READ_WRITERS`) as triples; no stamp by the
  numbers (3.4.3 pairs, 3.4.5 to 3.4.7 triples); a newer stamp as triples only when its numbers look like 2D points
  with z 0, else refused. Not decidable, and drawn wrong: a 3.4.3 .frag with no 2-point axis whose every count is a
  multiple of 6 with every third number 0, and a 3.4.3 3D axis beside 2D ones (BESLUT 32, *Limits*). After reading how
  the new version writes grid curves, widen `READ_WRITERS`. Canary
  `lib-grids-host-frag` and `test/grids.test.mjs` hold the 3.4.3, 3.4.7, 3.4.8 and 3.6.2 fixtures
  (`grids-revit-ifc4-*.frag`, `grids-review/t2_*`/`t3_*-3.4.7.frag` and `-3.6.2.frag`) to the IFC path; bake one with the new version
  (`IfcImporter` defaults) and add it there.
- **Hosts, after 1.0.74: a `.frag` you hand over no longer converts its IFC for grids.** 1.0.74 downloaded and
  converted the IFC beside a host's `.frag` whenever the .frag held a grid; from 1.0.75 the grids are drawn from what
  the `.frag` stores and the IFC is not fetched. A host that wants the IFC's reading passes `gridsFromIfc: true` to
  `open` or `createViewer` (lib README, *Grids*; BESLUT 32). `gridReport()` gained `axes`, `complete` and `note`.

- **A new fragments version converts every cached model once more.** The cache key carries the fragments
  version (`build.mjs` stamps it in), so an old `.frag` is never handed to a new reader (BESLUT 13).
- **Read `app/Assets/viewer/REMOTE-REFERENCES.txt` if the upgrade says it grew.** A new address there can mean
  a dependency started fetching something, which an offline app hangs on.
- **`build.mjs` copies files out of the packages** (`web-ifc.wasm`, fragments' `dist/Worker/worker.min.mjs`). A
  package that moves one fails the build, saying which.
- Then commit `viewer/package.json`, `viewer/package-lock.json` and `THIRD-PARTY-NOTICES.md`, push, and release
  (`.claude/CLAUDE.md`).
