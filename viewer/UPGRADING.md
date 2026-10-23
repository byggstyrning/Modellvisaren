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
| `src/engine/index.js` | the scene, camera, lights, renderer (components-front's, with the edges, on demand) and fragments; loading and disposing models; fitting; the cut; the overlay |
| `src/engine/model.js` | one model: raycast, highlight, visibility, its items' properties, its IFC classes |
| `src/engine/props.js` | fragments' item data turned into the properties pane's JSON |
| `src/engine/caps.js` | the section caps: a chunk spliced into three's mesh shader |
| `src/engine/convert.js` | the conversion in the worker: IfcImporter, and the IfcAnnotations read from web-ifc |
| `src/engine/schema.js` | the IFC class names as web-ifc lists them |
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
| `annotations-from-dispose` | fragments drops IfcAnnotation (no triangles); web-ifc's `IfcAPI.Dispose` and `StreamMeshes` are wrapped to read them from the importer's own model before it goes (BESLUT 16) | `engine/convert.js` (`withAnnotations`) |
| `camera-fits` | `fitToSphere` frames the model | `engine/index.js` (`fit`) |
| `zoom-out-bounded` | components turns on camera-controls' infinityDolly, so `maxDistance` alone does not stop the zoom; `setBoundary` fences the orbit point | `engine/index.js` (`fit`) |
| `spaces-hidden-by-class` | `getItemsOfCategories` lists categories in two spellings (IfcSpace, IFCSPACE); `setVisible(false)` also keeps an item from being picked (BESLUT 11, 15) | `engine/model.js` (`classes`, `setHidden`), `filter.js` (`classKey`) |
| `properties-walk` | `getItemsData` with `ITEM_QUERY`: `IsDefinedBy` holds BOTH the property sets and the type object | `engine/props.js` |
| `section-clips-picking` | `model.getClippingPlanesEvent` hands the cut to the fragments worker, which raycasts with it (BESLUT 9) | `engine/index.js` (`load`) |
| `section-caps` | three's mesh fragment shader has `#include <opaque_fragment>`, and every fragments material passes through `materials.list.onItemSet` | `engine/caps.js`, `engine/index.js` |
| `offline` | the fragments worker and web-ifc's WASM are served beside the bundle: never `FragmentsManager.getWorker()` or `autoSetWasm`, which fetch from unpkg (BESLUT 5) | `engine/index.js`, `build.mjs` (`RUNTIME_FILES`) |
| `no-page-errors` | nothing above logged an error | - |
| `cache-roundtrip` | a cached `.frag` (with the annotations after it) loads instead of the IFC (BESLUT 13) | `engine/index.js` (`load`), `annotations.js` (`packCache`) |
| `renders-on-demand` | `RendererMode.MANUAL`: components draws nothing unless `needsUpdate` is set; the engine sets it on camera, resize and `model.onViewUpdated` (BESLUT 19) | `engine/index.js` (`requestRender`) |
| `edges-at-rest` | components-front draws the pen once the camera rests; `postproduction.style` set before `enabled` is dropped (BESLUT 19) | `engine/index.js` |
| `tools-in-overlay` | components-front draws the resting frame from a timer through `postproduction.update`, which the engine wraps to draw its overlay after it (BESLUT 19) | `engine/index.js` (`drawOverlay`) |
| `annotations-without-pen` | `postproduction.excludedObjectsPass.addExcludedMaterial` keeps a material out of the pen (BESLUT 19) | `engine/index.js` (`drawPlain`) |
| `lib-fragments-baked-elsewhere` | a .frag baked by fragments 3.4.3 (`test/fixtures/canary-fragments-3.4.3.frag`, operan-pulse-portal's bake) loads in the fragments we ship | `viewer.js` (`open`, `fragments`) |
| `lib-model-visible` | a fragments model's `object.visible` hides it from the screen; picking skips it ourselves (the worker's raycast does not know) | `engine/model.js` (`setShown`), `viewer.js` (`pick`) |
| `lib-model-tint` | `getItemsMaterialDefinition` gives each item's own colour (structured-cloned: `isColor` and r/g/b survive, methods do not); `setColor` per item; `resetHighlight([id])` touches only that item | `engine/model.js` (`setTint`, `unselect`) |
| `lib-select-and-frame-guid` | `getLocalIdsByGuids` and `getMergedBox` | `engine/model.js` (`localIdsOf`, `boxOf`), `engine/index.js` (`frame`) |
| `lib-offline-and-clean` (after `destroy`) | components-front's resting-frame timer is `renderer._timeout`, a private field the engine clears on destroy | `engine/index.js` (`destroy`) |
| `fit-in-zero-size-view` | a fit while the view has no size waits for one; the renderer hears of a resize before the camera does | `engine/index.js` (`fit`, `onResize`) |

A behaviour that moved is fixed in the file named, and the check stays. A new workaround gets a check of
its own and a row here.

## After an upgrade

- **components-front 3.6.0 asks for a new peer, `potree-core`.** npm installs peers by itself; check that the
  bundle did not grow by a point-cloud library the viewer never uses (the build's listing and
  `REMOTE-REFERENCES.txt`), and that the canary checks still pass.
- **A new fragments version converts every cached model once more.** The cache key carries the fragments
  version (`build.mjs` stamps it in), so an old `.frag` is never handed to a new reader (BESLUT 13).
- **Read `app/Assets/viewer/REMOTE-REFERENCES.txt` if the upgrade says it grew.** A new address there can mean
  a dependency started fetching something, which an offline app hangs on.
- **`build.mjs` copies files out of the packages** (`web-ifc.wasm`, fragments' `dist/Worker/worker.min.mjs`). A
  package that moves one fails the build, saying which.
- Then commit `viewer/package.json`, `viewer/package-lock.json` and `THIRD-PARTY-NOTICES.md`, push, and release
  (`.claude/CLAUDE.md`).
