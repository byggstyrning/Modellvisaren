# @byggstyrning/viewer

The IFC viewer every Byggstyrning app embeds. It is Modellvisaren's view: open one or several IFC models,
orbit, pan and zoom or look around inside them, cut sections, filter on class or property, see IfcAnnotations, and click an element for
its properties. It is built from [`byggstyrning/Modellvisaren`](https://github.com/byggstyrning/Modellvisaren)
(`viewer/`) and released with every Modellvisaren release, at the same version.

three.js, That Open (`@thatopen/components`, `@thatopen/fragments`) and web-ifc are **inside** the package.
Their versions are chosen and checked in Modellvisaren (`viewer/UPGRADING.md`), so an app picks up a That Open
upgrade by updating this one package.

## Installing

Every release is a git tag in the Modellvisaren repository, `viewer-v<version>`, whose root is this package.
Install a version from git:

```
npm install "github:byggstyrning/Modellvisaren#viewer-v1.0.12"
```

That puts `"@byggstyrning/viewer": "github:byggstyrning/Modellvisaren#viewer-v1.0.12"` in the app's
`package.json`. To upgrade, change the tag and run `npm install`. The available versions are the repository's
`viewer-v*` tags (`git ls-remote --tags https://github.com/byggstyrning/Modellvisaren.git "viewer-v*"`).

The repository is private, so npm reads it with your git access. With `gh` as git's credential helper over
HTTPS (`gh auth setup-git`) that works as it is; an SSH key without access to the organisation does not. A
tag is never moved or replaced, so a pinned version stays exactly what it was. There is no registry and no
`.npmrc` to set up.

## Serving the assets

The viewer starts two workers and loads web-ifc's WebAssembly at runtime, from the package's `assets/` folder:
`convert-worker.js`, `fragments-worker.mjs` and `web-ifc.wasm`. Serve them **on the page's own origin**
(browsers start workers from the same origin only) and pass their folder as `assets`. Nothing is fetched from
a CDN: the viewer works offline.

With Vite, copy them into `public/` when you install, for example in `package.json`:

```json
"scripts": { "postinstall": "node -e \"require('fs').cpSync('node_modules/@byggstyrning/viewer/assets', 'public/viewer-assets', {recursive: true})\"" }
```

Then pass `assets: "/viewer-assets/"`.

## Using it

```js
import { createViewer } from "@byggstyrning/viewer";
import "@byggstyrning/viewer/viewer.css";

const viewer = createViewer(document.getElementById("model"), {
  assets: "/viewer-assets/",
  lang: "sv",          // or "en"
  theme: "dark",       // or "light"
});

viewer.on("select", ({ item }) => showProperties(item));   // item null: nothing selected
viewer.on("progress", ({ id, share }) => setProgress(share));
viewer.on("failed", ({ id, message }) => showError(message));

await viewer.open({ file });                         // a File from <input type=file> or a drop
await viewer.open({ url: "/models/A-40.ifc" });      // fetched whole
await viewer.open({ name: "K.ifc", bytes });         // ArrayBuffer / Uint8Array
await viewer.open({ name: "big.ifc", size, read: (offset, length) => readRange(offset, length) });

viewer.close();       // empties the view
viewer.destroy();     // when the component unmounts
```

The viewer fills its container, so give the container a size. Every `open` **adds** a model; models of one
project stand where they belong to each other. A gigabyte IFC is best given as `file` or `read`, which are
read in slices. `url` and `bytes` hold the whole file at once.

In React, create it in an effect and destroy it on cleanup:

```jsx
useEffect(() => {
  const viewer = createViewer(ref.current, { assets: "/viewer-assets/" });
  viewer.on("select", ({ item }) => setItem(item));
  viewer.open({ url });
  return () => { viewer.destroy(); };
}, [url]);
```

## Models already converted (.frag)

When the server has the model baked to fragments already (`@thatopen/fragments`' IfcImporter, 3.4.3 or later), give it as
`fragments`: it is loaded as it is, with no IFC read at all, and the IFC beside it is read only when the .frag
will not load. A .frag baked with fragments 3.4.3 or 3.4.8 loads in this library (checked, fragments 3.6.2):

```js
await viewer.open({
  name: "K-150.ifc",
  fragments: { url: signedFragUrl },   // tried first
  url: signedIfcUrl,                   // only when the .frag fails; may be left out
  cacheKey,                            // what was downloaded goes to the cache as well
});
```

`opened` then says `from: "fragments"`.

## Several models, and elements by GlobalId

Every `open` resolves to `{ id, name, from }`; the id names the model afterwards:

```js
viewer.getModels();                         // [{ id, name, shown }]
viewer.setModelVisible(id, false);          // hidden, and not picked while hidden
await viewer.setModelTint(id, "#d9822b");   // each material moved 35 % toward the colour; null untints
await viewer.selectGuid(globalId);          // selects it as a click would ("select" follows); the item, or null
await viewer.frameGuids([globalId]);        // turns the camera onto them; false when no model shown has any
await viewer.showOnlyGuids(guids);          // only these are drawn and picked; [] draws nothing, null shows all
await viewer.isolate(guids);                // the tool's Isolera from code: only these, on top of the above; null ends it
await viewer.setGuidColours([{ guids, colour: "#1f77b4" }]);   // solid colours; null takes them off
```

For a table of a model's elements, the classes and their rows:

```js
viewer.getClasses();                        // [{ key: "IFCWALL", name: "IfcWall", count: 763 }, ...], the largest first
const walls = await viewer.readClass("IFCWALL", { progress: (done, total) => {} });
// each an Item as a click gives it (attributes, typeAttributes, groups), with `model`: the id of its open,
// and `storey` and `building`: the Name of the IfcBuildingStorey and the IfcBuilding it stands in ("" for none)
```

One attribute of every element, without reading its property sets, and an element's shape for drawing it
somewhere else (Modellvisaren lays footprints on a sheet with them):

```js
const tags = await viewer.readAttributes(["Tag"]);            // [{ guid, model, values: { Tag: "348201" } }, ...]
const boxes = await viewer.boxesOfGuids(guids);                // Map guid -> { min: [x, y, z], max } in the scene
const shapes = await viewer.trianglesOfGuids(guids);           // Map guid -> Float32Array, nine numbers a triangle
```

`readClass` reads 500 elements at a time: 763 walls in about 0.5 s, 5 748 elements in 3.5 s.

`showOnlyGuids` and `setGuidColours` also hold for models opened later, and a `close()` forgets them. The filter and
`showSpaces` still apply on top, so a host showing rooms creates the viewer with `showSpaces: true`. `models: [id, ...]` as a second
argument limits either call to those opens, the others being left whole.

## The section box

The section tool has a *Box* beside *Plan* and *Klicka yta*: only what is inside a box around the selected element, plus
a metre (`boxMargin`; `boxTop` and `boxBottom` set the top and the bottom on their own, the top below the element's top if negative), is drawn or picked. `viewer.setBoxTarget(guids)` names what it goes around instead of the selection,
and moves a box that is on; while *Isolera* is on, a new non-empty target is isolated instead (null or `[]` leaves the
isolation alone, and so does `setBoxTarget(guids, { follow: false })`, for a pick that came from a click in the model); `viewer.sectionBox(guids)` and `viewer.clearSectionBox()` do it from the host, and
`section-box` says `{ on, box }` when it is turned on, moved, resized or turned off, with `box` where it is in the
scene. `viewer.boxesOfGuids(guids)` gives elements' boxes in the same frame. While a box is on, *X*, *Y* and *Z* each put arrows on two of its sides, any of them at once, to drag
it larger or smaller; that moves the cut and nothing else. It is one cut among the tool's: choosing another takes it away. `viewer.setUncutGuids([{ guids, colour, edge }])`
draws elements whole whatever is cut, see-through with dashed edges: the room a box goes around, with the walls cut around it. They lie behind what is in front of them, so the model keeps its look. `edge` defaults to `colour`. A model
brought in only for context opens with `{ keepView: true, showSpaces: false }`.

A box can be TURNED about the vertical (scene Y), so one around a slanted wall, or a door in one, lies along it
instead of being a world-axis box of mostly empty space. Its planes, outline and arrows are in its own frame, and an
arrow drags its side along the turned axis.

- `boxOrient: "auto"` (an option of `createViewer`) turns the Box button's box, "Snittbox runt" and `sectionBox` without
  `orient` to the elements' own heading. The default, 0, is the world-axis box, as before.
- `viewer.sectionBox(guids, { orient: "auto" | radians, margin, top, bottom, frame })`: "auto" takes the heading from
  the elements' vertices, the smallest rectangle around them in plan, so a door gets its wall's heading. Up to 64
  elements; more, or a heading within 1 % of the world box's area, is the world-axis box. `margin`, `top` and `bottom`
  replace the viewer's for this box, along its own axes; `frame: false` leaves the camera alone.
- `viewer.orientedBoxOfGuids(guids)` gives `{ min, max, rotation }` unpadded, for a box of your own margins:
  `viewer.sectionBoxAround({ min, max }, { rotation })`.
- In a turned box `min` and `max` are in the box's own frame: the scene turned `rotation` radians about Y through the
  origin, a scene point p being at (p.x cos r − p.z sin r, p.y, p.x sin r + p.z cos r). Seen from above in the IFC's
  plan, a positive rotation turns the box's X counter-clockwise from IFC X.
- `viewer.sectionBoxExtent` (and `section-box`'s `box`) is `{ min, max, rotation, centre, halfSize }`, `centre` in the
  scene; null with no box.

The box's drag arrows are a fixed length on screen, 90 CSS pixels by default, whatever the size of the view or of the
box. `boxArrows: { visible, pixels }` (a `createViewer` option) and `viewer.setBoxArrows({ visible, pixels })` change
that, also while a box is on. Hidden arrows leave the box cutting and outlined, with nothing to grab (a small preview
window, say, that shows them when maximized). A box placed later keeps the setting.

*Referens*, beside *Isolera*, is there while `showOnlyGuids` shows part of the models: the rest is then drawn as it is
instead of hidden, as reference, and the part marked in blue (under `setGuidColours`) - to see whether something left out should be there too. `viewer.setReference(on)`
turns it from the host, `viewer.reference` says whether it is on, and `reference` says `{ on }` when it changes.

A host that
shows the selection through its own colours creates it with `drawSelection: false`: a click still gives `select`, but
draws nothing over them.

A tint is per model and per item, so selecting and clearing an element leaves it tinted, and one model's tint
never colours another that shares its materials.

## Caching conversions

Converting a big IFC takes time: 100 s for a 1.37 GB model. Converting it once and caching the result makes the
next open take about 10 s. Give the viewer a cache, and give each open a `cacheKey` that changes when the file
changes and includes `FORMAT`:

```js
import { FORMAT } from "@byggstyrning/viewer";

const viewer = createViewer(el, {
  assets: "/viewer-assets/",
  cache: {
    get: async (key) => { const bytes = await idbGet(key); return bytes ? { bytes } : null; },
    put: (key, bytes) => idbSet(key, bytes),
    drop: (key) => idbDelete(key),
  },
});
viewer.open({ file, cacheKey: `${FORMAT}|${file.name}|${file.size}|${file.lastModified}` });
```

`get` returns the cached entry as any of the model sources above. An entry that will not load raises
`cache-bad`, is dropped, and the IFC is read instead.

## Events

| Event | Detail |
|---|---|
| `ready` | `{ format }` - the viewer can open models (opens before this are queued) |
| `progress` | `{ id, share }` - 0..1 of one open |
| `opened` | `{ id, name, from }` - on screen; `from` is `"ifc"`, `"cache"` or `"fragments"` |
| `cloud-opened` | `{ id, name, from }` - a point cloud on screen; `from` is `"pointcloud"` or `"pointcloud-preview"` |
| `failed` | `{ id?, message }` - an open that failed; without `id`, an error of the viewer's own |
| `select` | `{ item }` - the picked element's attributes, property sets, quantities and type sets, or `null` |
| `cached` | `{ key, bytes }` - a conversion handed to the cache |
| `cache-bad` | `{ key }` - a cached entry that would not load |
| `navigation` | `{ mode }` - `"orbit"` or `"look"`: the rail's button, `G`, `setNavigationMode`, or a fit going back to orbit |

`on(type, listener)` returns the function that stops listening. `index.d.ts` has the shapes.

## Matching your app's look

Everything the viewer draws is under `.mv-root`, and its colours are CSS custom properties. Set them on
`.mv-root` or on any element around it:

```css
.my-app .mv-root {
  --mv-accent: hsl(var(--primary));
  --mv-surface: hsl(var(--popover) / 0.92);
  --mv-text: hsl(var(--popover-foreground));
  --mv-font: inherit;
}
```

Any CSS colour works in them, also for `setGuidColours` and `setModelTint`. The tokens are `--mv-surface`, `--mv-border`, `--mv-text`, `--mv-muted`, `--mv-hover`, `--mv-scroll` (the panels' scrollbar thumb), `--mv-accent` (also the
section cut's colour), `--mv-on-accent`, `--mv-selection` (the picked element), `--mv-shadow`, `--mv-radius` and
`--mv-font`. `theme: "light" | "dark"` (or `setTheme`) picks their defaults. The view itself has no background
and no grid, so your page shows through: give the container the background you want behind the model.

## What it draws, and what it costs

- **No outlines.** Elements are drawn without an edge pass (removed in 1.0.17 with the `edges` option).
- **On demand.** A frame is drawn when something changes - the camera, a selection, a cut, what is hidden -
  and never otherwise: an idle viewer costs no GPU.
- **Its own controls**: the section tool bottom left (*Plan* and *Klicka yta*, with **+** for one more face cut); the rail top right with the
  filter, fit (also `F`) and the *Lager* panel (each model and point cloud shown or hidden, the same as
  `setModelVisible`); the *i*, which while lit shows the clicked element's attributes and folded property
  sets in a panel top left (the same item `select` carries; `info: "open"` starts it open, `info: false` leaves it out; a person's own on or off is
  remembered per origin, localStorage `mv-info`, and wins at the next start); the *#* for the model's grid lines, only with
  `grids: true` or `"on"` (below); and, while a model opens, its progress top centre (`progress: false` when you show
  it yourself).
- **Grid lines (IfcGrid), off unless asked for.** `grids: true` puts the *#* on the rail (lines off until it is pressed),
  `grids: "on"` the same with the lines on; the default `false` draws none and shows no button, so upgrading draws
  nothing new. `setShowGrids(on)` draws them or not from code, with or without the *#*; `hasGrids()` says whether an
  open model has one. Every IfcGridAxis is a teal chain line where the grid's placement puts it, at the grid's own
  elevation (a model with a grid per storey shows each at its storey), with its tag in a circle at both ends. They are
  never picked, measured or snapped to; they go with their model (hidden, closed) and are cut by the section like the
  model. Copies of one grid (Revit writes one per storey) are drawn once: the lowest, or under a level cut the
  storey's in view. Read from the IFC while it converts. A cache entry made before that is converted again only when
  its `.frag` holds a grid, and only once grids are on: with grids off (the default) no model is converted for them (a fresh conversion reads them anyway, at no extra cost).
- **A `.frag` you hand over draws the grids it stores, and the IFC beside it is not fetched for them.** `open({ fragments,
  url })`: the straight axes fragments wrote into the `.frag` are drawn, read as its writer wrote them (fragments 3.4.3,
  the server converters' version, writes 2D points as pairs; 3.4.5 and later as triples; an unstamped .frag whose
  numbers cannot tell which is refused, not guessed), in the same place as from the IFC. Two rare 3.4.3 cases are still
  drawn wrong without a word: a .frag with no 2-point axis whose every axis count is a multiple of 6 with every third
  number 0, and a 3D axis beside 2D ones (docs/BESLUT.md 32, *Limits*).
  What fragments left out (arcs, lines, offset curves; a grid it could not read) is not drawn and is said: the console,
  `gridReport()` (`grids` and `axes` count what is drawn; `complete: false` when the writer, older than 3.4.8, does not
  list what it left out) and the `grids` event; with nothing drawn, no *#*. To have a
  model's grids read from its IFC instead (converted once in the browser, then cached), pass `gridsFromIfc: true` to
  `open` or to `createViewer`. **Changed after 1.0.74**: 1.0.74 converted the IFC for grids whenever one was beside a `.frag`;
  a host that wants that now says `gridsFromIfc: true`. What is read and what is refused: docs/BESLUT.md 32.
- **Textures stored in the IFC.** An `IfcTriangulatedFaceSet` with an `IfcIndexedTriangleTextureMap` is drawn with
  its image, repeating by its texture coordinates, the right way up: an `IfcBlobTexture` (PNG or JPEG, inside the
  file), or an `IfcImageTexture` whose file is fetched beside the IFC (`base` on the open, else its `url`; with
  neither, or a file that will not load, the style's colour). The item stays what it was: picked, selected, hidden,
  isolated, coloured and cut as before; while it is drawn in another colour (selected, `setGuidColours`, a ghost)
  that colour shows instead of the image. One image is decoded and uploaded once however many items use it, and all
  its items are one draw call. Read from the IFC while it converts, like the grids: **a `.frag` you hand over has
  none**. `FORMAT` is unchanged, so a cache entry made by an earlier version still opens from the cache; after it is
  on screen the IFC is scanned in the background for a texture map's name (one slice at a time, no parse; 1.34 GB
  took 5.2 s), only a model that has one has its textures read (web-ifc alone, no conversion), and the answer is
  written into the entry, so it happens once. Not drawn,
  in the colour and said once in the console: `IfcTextureMap` on `IfcFace` bodies, `IfcPixelTexture`, other raster
  formats; a `TextureTransform` is not applied.

## Point clouds

```js
await viewer.openPointCloud({ name: "Plan 1", size, read: (offset, length) => readRange(offset, length) });
viewer.setPointCloudStyle({ mode: "intensity", size: 1.5 });   // "auto" | "rgb" | "intensity" | "height"
```

A point cloud is an MVPC file: an octree made once from a scan (Modellvisaren's app builds them from E57,
`app/Services/PointClouds/`). Only its header and hierarchy are read at the open; its points are fetched as the
camera asks for them, so give a big one as `read` + `size` (any range reader: HTTP `Range`, a `File`'s `slice`)
rather than `url`, which fetches it whole. The same `id` again replaces a cloud's file where it stands (a preview by
the finished file). It is placed by its own coordinates: on the first IFC's when one is open (`getModels()` lists it
with `kind: "pointcloud"`, `setModelVisible` hides it), and the section tool cuts it. All clouds share one point
budget, lower while the camera moves; a frame is still drawn only when something changes.

The file, little-endian (`src/pointcloud/format.js` reads it, `CloudFile.cs` writes it):

| Part | Layout |
|---|---|
| header, 256 B | `MVPC`, version 1, header size, flags (1 colour, 2 intensity, 4 preview), points (u64), nodes, bytes per point (8 or 12), the root cube's corner (3 × f64) and side (f64), bounds and fit box (min, max: 3 × f64 each), hierarchy offset and bytes (u64), intensity low and high (f32), spacing, source points, skipped (u64), deepest level |
| payloads | per node, 4-byte aligned: n × (u16 x, y, z in the node's cube, u16 intensity), then with colour n × (u8 r, g, b, a: 255 where the point has a colour of its own) |
| hierarchy | 24 B per node, breadth first: payload offset (u64), points (u32), child mask (u8, bit 0 = +x, 1 = +y, 2 = +z), level (u8), first child's index (u32) |

Each node samples one point per cell of a 64³ grid across it; a point is in exactly one node.

## Orbit and look around

The viewer starts in **orbit**: left drag turns about a point, middle or right drag pans, the wheel zooms.
**Look around** (*Titta runt* in Swedish) is for looking around inside a room: a left drag turns the camera
where it stands (no roll, the pitch kept within 85° of level), the wheel moves it toward the point under the
cursor and back (a metre a notch in an ordinary building, between half a metre and five), and middle or right
drag pans, as in orbit. Left drag in orbit turns about the point under the press. A right click opens a menu
(section here, section box, isolate, hide, zoom to, show all); `contextMenu: false` turns it off.

**Home and views.** `getView({ frame })` reads the camera, `setView(view)` moves it, and `setHome(view)` (or the
`home` option) gives the viewer a home: every fresh open goes there instead of staying fitted, and the house on
the rail and `H` go back. A view is `{ position, target, frame }`. `frame: "model"` is the IFC placement frame
turned Y up, the same whatever opens first, so a home saved by the project hub (`viewer_home`) works as it is;
`"scene"` (the default) is the viewer's own scene. Saving a home is the host's: read `getView({ frame: "model" })`
and keep it where you keep project settings.

**Drawings (IfcAnnotation).** Drawn in chunks with a level of detail: lines appear once the drawing is big enough
on screen, text once it is readable. A drawing hides with the element that aggregates it (an ostskiva's sheet):
Isolera, the filter, Dölj, `showOnlyGuids`. `annotationInk` / `setAnnotationInk("#000000")` draws all text and the
black, white and grey lines in one colour, as a PDF viewer can; "auto" keeps the file's colours on the theme.

**Keys**, while the focus is in the viewer (a click puts it there), in either mode: `W` `A` `S` `D` or the arrows
move forward, left, back and right, `E` / `Page Up` up and `Q` / `Page Down` down, in the camera's own frame, as
fast as the distance to what is straight ahead a second (slower toward a wall); `Shift` is 2.2 times as fast.
`1` is look around, `2` orbit, `G` switches, `F` fits, `Esc` clears the selection. Picking, the section tool, the filter, the layers and the point
clouds work the same.

```js
await viewer.setNavigationMode("look");   // resolves to the mode now
viewer.navigationMode;                     // "orbit" | "look"
viewer.on("navigation", ({ mode }) => setLookButton(mode === "look"));
```

The viewer's own rail has a globe button for it, and `G` switches while the focus is in the view (typed into an
input or a list it is a letter). Switching moves nothing: into look around the camera stays where it is,
looking the same way (a plan, looking straight down, is tipped back to 85°); back to orbit, the orbit point
goes onto what is straight ahead, or a room's depth ahead. A `fit()`, `F` and `frameGuids()` are orbit views:
they go back to orbit, and the `navigation` event says so.

## Drawing your own things in the view

`viewer.scene`, `viewer.camera` and `viewer.canvas` are the three.js scene, camera and canvas. Use the `THREE`
the package exports (`import { THREE } from "@byggstyrning/viewer"`), never a second copy of three.js. Two
copies do not share classes, and objects from one do not render in the other's scene.

## Licences

MIT for the viewer. The bundled components carry their own licences, listed in `THIRD-PARTY.txt` with their
texts beside it. web-ifc is MPL-2.0.
