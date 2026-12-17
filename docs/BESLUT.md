# Beslut — Modellvisaren

The decisions behind the app, numbered so the rest of the repository can point at them (`BESLUT 5`). A
decision that is changed gets a *Revisited* note under it rather than being rewritten.

## 1 · Same shell, build and deployment as the sister apps

The WinUI 3 shell (Windows App SDK 1.8, MSIX, CommunityToolkit SettingsControls), the build scripts, the
sideload zip with `Install.cmd`, the self-signed certificate, the release script and the in-app updater are
copied from Koordinatverktyget and Taggverktyget, not re-decided. They are proven on two apps already, and
three apps that install, update and release the same way are three apps one person can keep running.

## 2 · No Python engine

The sister apps start a PyInstaller-built Python engine for their IFC work. Modellvisaren has none: That Open
Engine (`@thatopen/components`, `@thatopen/fragments`) with web-ifc, in the WebView2, does both the geometry
and the properties. An engine process would add about 100 MB, a second runtime and a protocol, for nothing
the page cannot already do.

**Held 2026-11-10 (decision 24).** The Ritning tab needed what the sister apps' engine does with sheet PDFs. It
is read in the page too, with pdf.js, and measured against that engine.

## 3 · Several models side by side, added one open at a time

Every open adds a model to the view; *Stäng modell* empties it (decided 2026-10-06, replacing "one model at a
time": the disciplines of a project are looked at together). There is no per-model toggling or removal: one
button empties all, which keeps the state simple. The opens are queued in the page and run one after another,
so only one conversion holds web-ifc's memory at a time. Each `open` carries the app's `id`, and the page's
progress, opened and failed say which open they are about.

The models are placed by fragments' `autoCoordinate`: the first model is moved to the origin and every later
one is moved by the difference between its coordination offset and the first one's. That lines up models of
one coordinate system, and only those. A model in SWEREF 99 and one in a local project system end up as far
apart as their systems are (seen with Friedländers gata 20, R-510 from Civil 3D against A-400 from Revit:
6 400 km). The viewer does not try to bridge them: IFC2X3 has no IfcMapConversion, and a guessed shift
would put the models wrong without saying so.

## 4 · The properties are the viewer's own panel; the page still sends plain JSON

The page renders the model and handles picking. When an element is clicked it reads the element's attributes,
property sets, quantity sets and type property sets and posts them to the app as plain JSON (`select`).

**Changed 2026-12-15, the release after 1.0.72.** Until 1.0.72 a native WinUI pane on the right showed them. 1.0.72 gave the
viewer its own panel (the rail's *i*, top left), so every host of `@byggstyrning/viewer` has one, and the app
then showed the same properties twice. At the user's word the WinUI pane is gone: the app's page starts the
viewer's panel open (`info: "open"`), and the app shows no properties of its own. The JSON still goes to the
app; the app knows nothing of IFC.

## 5 · Offline: one origin, served by the app

The app serves the built viewer itself, from `Assets\viewer\` inside the package, through WebView2's
`WebResourceRequested` on one origin; the model file is served the same way. Nothing is fetched from a CDN: the
web-ifc WASM and the fragments worker (which That Open would otherwise load from unpkg.com) are copied into the
build output by `viewer/build.mjs`. Models never leave the machine.

## 6 · `version.txt` is the one version source

`version.txt` at the repository root (`x.y.z`). The csproj reads it, the release script bumps it and makes the
tag from it, and the manifest is stamped from it — never the other way round, so no release can be named after
a version that exists in no file.

## 7 · The update channel is a releases-only repository

Installed apps ask `VilhelmH-git/Modellvisaren-releases` for the latest release and install its signed
package. No personal token is involved: none in a package (the release refuses `Assets\update-token.txt`).
Private work stays in `byggstyrning/Modellvisaren`.

**Amended 2026-10-21: the channel is private, read through a GitHub App.** The user made every releases
repository private. The app now asks openly first and, when refused, through the GitHub App *Byggstyrning
Releases* (Contents read-only, installed only on the catalog and the `*-releases` repositories), whose key the
release build embeds (`app/Services/GitHubApp.cs`, the same code as BoomerHubb's `GitHubAccess`). The key ships in
every sideloaded package, the same exposure BoomerHubb already has; it reads releases and nothing else.
`packaging/new_release.ps1` refuses to release without the credentials and checks the signed package carries
them. A Store upload must be built without it (`-p:GitHubAppFile=none`).

**Amended 2026-11-11: the channel is public again** (user: "Öppna Modellvisaren release-sidan så den är
public"). Put to the user before it was done: every package on the channel carries the GitHub App's read-only
key, and with it anyone who downloads one can read what the App is installed on - the catalog and every other
`*-releases` repository, the private ones too. The user chose "public as it is" over making new releases without
the key, removing the old packages and replacing the App's key. Checked after: without a login the release page
answered 200 and `releases/latest` gave v1.0.50 with its zip and signed package. Nothing in the app changed: it
asks openly first, which is now answered, and the App is there for a channel that refuses.

## 8 · The shared OneDrive folder is on by default

Like Koordinatverktyget, every release copies the zip into the OneDrive folder `Modellvisaren`
(`$env:OneDriveCommercial\Modellvisaren`) as `Modellvisaren-latest.zip`, newest five versioned copies kept.
New machines install from there. `-NoShare` skips it for one release.

**Revisited 2026-11-03 (user): no copy in OneDrive any more.** The folder was taken away and a release no longer
makes it: the zip is on the GitHub release and on the update channel. `-NoShare` is gone; `-ShareFolder <folder>`
copies the zip somewhere for a release that needs it.

## 9 · Sections are one renderer clipping plane, placed by preset or by a clicked face

One cut at a time, as a three.js renderer clipping plane, also handed to the model's fragments worker
(`model.getClippingPlanesEvent`) so that picking agrees with what is drawn. Presets Plan / X / Y, or a cut laid
in a clicked face and turned toward the viewer. A slider moves it; there is no metre reading, because the
loader's COORDINATE_TO_ORIGIN makes the viewer's frame differ from the project's levels. A section box (six
planes) was not built: one plane answers "look inside here", and a box is a second tool's worth of UI.
That Open's logo first moved to the bottom right to leave the corner to the tool; since 2026-12-03 it is not shown
(the user's word; `showLogo = false`, which components offers, under its MIT licence; THIRD-PARTY-NOTICES.md keeps the credit).

The cut faces are filled by colouring BACK faces flat while a clipping plane is on (`viewer/src/caps.js`): through
a cut, a back face shows exactly where the line of sight enters a closed solid, so this fills every cut solid
and leaves holes (a pipe's bore) open, with no cap geometry and no stencil passes. Every opaque fragments
material is made double-sided for it. It relies on the IFC solids being closed; an open shell shows its
inside in the cap colour. Translucent materials are excluded, since a pane shows its own back face uncut.

## 10 · A model is served in slices, never whole

The app answers the viewer's requests for a model only in slices of at most 32 MB (`?offset=&length=`); the page
fetches them, keeps them as separate buffers and feeds web-ifc through its read callback
(`OpenModelFromCallback`), and drops them once fragments has converted the model. Version 1.0.0 served the file
as one response, and a 1.3 GB IFC took the whole app down: the WebView2 code inside the app's own process aborted
with Chromium's out-of-memory code 0xe0000008 eight seconds after the open. With slices the same file opens in
97 s. The viewer's own failures are contained too: a renderer that exits is reported and reloaded, and
"unresponsive" - which a long web-ifc parse on the main thread always triggers - is logged and waited out,
because reloading on it killed an open that would have finished.

## 11 · IfcSpace is hidden by default

As in Koordinatverktyget: a space is a solid box the size of the room, so drawn it hides the building and takes
the clicks meant for the walls inside it. Off by default, on from Inställningar (`ViewerSettings.ShowSpaces`),
sent to the page in its URL and, while it runs, as a `settings` message. The model page is kept while the user
is in Inställningar, so changing the setting does not reopen the model - for a big one that is minutes.

## 12 · The cut is drawn, and dragged by its arrow

The active cut is drawn as a translucent plane fitted to the model's outline across it, with a double arrow
through its middle (`viewer/src/gizmo.js`). A press on the arrow drags the cut along its direction - the offset
is where the mouse ray passes closest to the arrow's axis, and straight along the axis (looking down on a plan
cut) the vertical mouse movement stands in. The press is taken in the window's capture phase before the camera
or picking sees it. The gizmo uses shader materials without the clipping chunks: the cut is a global clipping
plane, which would otherwise clip the gizmo that lies in it. Only the arrow is grabbable; the plane lets clicks
through to the model.

**Revisited 2026-10-23 (decision 19): the plane is an outline.** Drawn through the edge pass, the translucent
plane became an opaque red-brown sheet. The cut is now drawn in an overlay after the edges, as the plane's outline
and the arrow, and the arrow lights in the accent lightened.

## 13 · Conversions are cached as .frag; the next open skips the IFC

The same idea as the project hub viewer and the CDE's fragmenter (convert once, load the fragments model after
that), without a server. After a model is on screen the page posts the converted model's bytes (the
conversion worker's output, decision 14) to the app in slices; `Services/FragCache.cs` writes them to
`LocalState\frag-cache\{key}.frag`. The key is a hash of the fragments format (stamped into the page by
`viewer/build.mjs`), the full path, the size and the last write time, so a changed file or a new fragments
version is converted again. Capped at 4 GB, least recently used out first. A cached .frag that will not load is
deleted and the IFC is read instead. Measured in the installed app: 1.37 GB IFC 100 s → 10 s, 41 MB IFC
14 s → 2 s; the converted model reads back identical (box, item counts, a wall's GUID, name and property sets).

## 14 · The conversion runs in a Web Worker

web-ifc parses and fragments converts in one long synchronous stretch; on the page's main thread that froze the
view for the whole of it, and WebView2 reported the page unresponsive every 30 s. `viewer/src/convert-worker.js`
runs fragments' `IfcImporter` with IfcLoader's web-ifc settings (COORDINATE_TO_ORIGIN) in a worker of its own:
the page transfers the file's slices to it and gets the converted bytes back, loads them into the fragments
worker with autoCoordinate on, and hands the same bytes to the cache. One worker per conversion, terminated
afterwards, so a web-ifc abort (a model too big for 4 GB) is thrown away with it and the page needs no restart.
Measured: the converted model is identical to IfcLoader's (box, 776 walls, a wall's GUID and sets); a 41 MB
conversion in the bench kept 2 372 frames coming with the longest gap 0.3 s; the 1.37 GB Operan model opened in
the app in 100 s with no "unresponsive" reports (two per open before).

`fragments.core.load` TRANSFERS the buffer it is given to the fragments worker, emptying the page's array. The
loader is given a copy; without it the cache stored 0 bytes.

## 15 · The filter is the page's own, and reads properties on demand

The filter (the gear, top right) is drawn by the page, like the section tool, not by the app: it works the same
wherever the viewer is hosted (since decision 18, in every app that embeds the library), and adds no message to
the protocol.
Visibility is one function (`applyVisibility`), which hides the spaces unless the setting shows them plus
whatever the filter hides, so the two never fight over an element. Classes come from `getItemsOfCategories`
narrowed to `getItemsIdsWithGeometry`, because fragments lists type objects and property sets as categories too.
Properties are read through the same query and `describe` as the properties pane, only for the class chosen and
only once per element, in batches of 500: reading every element of a 1.37 GB model up front would cost more than
most uses need.

## 16 · IfcAnnotation is read from web-ifc during the conversion and drawn by the page

Fragments' importer keeps an element only for the triangles web-ifc makes of it, so an IfcAnnotation of text
and lines - the standard kind - vanished without a trace (user, 2026-10-14: "I cant seem to find the
ifcannotations"). The page now reads them itself (`src/annotations.js`) from the importer's OWN web-ifc model:
the conversion worker wraps web-ifc's `Dispose` for the length of one conversion, and the IfcAPI that streamed
the meshes is read just before it goes. So no second parse of a gigabyte, and the coordination matrix is the one
the geometry was moved by: an IFC point lands at C · (x, z, -y) · unit, checked against web-ifc's own meshes and
against fragments' boxes in the bench (leaders 0 m from their element's box). The wrap is the price of the
importer having no hook; a fragments upgrade that stops disposing that way shows as a model with no annotations,
which test/annotations.test.mjs does not catch - check the bench's `bench.annotations` after an upgrade.

They are cached with the model: the cache entry is the `.frag` with the annotations' JSON after it and a trailer
(`packCache`), and the format name carries `+annotations-1` so entries cached before are converted once more
instead of opening without annotations. The texts are canvas labels in the literal's plane, the lines one
LineSegments, both clipped by the section like the model and picked with three's raycaster ahead of fragments'
when nearer.

**Revisit when** fragments gains a curve or text path of its own, or a model with tens of thousands of texts
makes the labels slow (they stop at 20 000 per model).

## 17 · That Open is behind one folder, and an upgrade is checked in a real browser

That Open releases often (components 3.5.0, 3.5.1 and 3.6.0 came out on one day, 2026-10-22), and the
viewer leans on about ten of its behaviours that are not obvious: a buffer that `core.load` empties, a
`Dispose` wrapped to read annotations, an orbit point that has to be fenced in, a worker that has to be
told about the cut. They were spread through `main.js`. Now every call to `@thatopen/*`, camera-controls
and web-ifc is in `viewer/src/engine/` (decided 2026-10-23, with Modellvisaren's viewer to become the one
every app uses), and each behaviour has a named check in `test/canary/run.mjs`: the built viewer in the
installed Edge, headless through playwright-core, on a hand-written IFC4 fixture. The release runs them.
`viewer/UPGRADING.md` maps each check to the code it guards.

`npm run upgrade-thatopen` takes the newest components at least 7 days old, the fragments that goes with
it, and exactly the three and web-ifc that components is built with (its devDependencies), since its peer
ranges (`>=0.182.0`) name no version anyone tested. That took three from 0.185.1, the newest when the repo
began, to That Open's 0.184.0.

The first check written found a bug: a fit while the view had no size (the page opening in a pane not yet
laid out, or a minimised window) left the camera at NaN, an empty view until F. The fit now waits for a
size, and runs only after the camera has its new aspect.


## 18 · The viewer is a library every app embeds: @byggstyrning/viewer

Decided 2026-10-23 (user): Modellvisaren's viewer becomes the one viewer of every app, and Modellvisaren the
template. Before this the apps had grown their own: operan-pulse-portal had ported the section tool, the filter
and the properties by hand from Modellvisaren 1.0.10's MINIFIED bundle, nobel-project-hub and the portal shared
seventeen copied files, and the section caps had been written three times. Copies drift from the first release.

So `viewer/src/viewer.js` is a library: `createViewer(container, options)` builds its own elements inside the
container (no ids, every style under `.mv-root`, two viewers on one page work), takes models as a `File`, bytes, a
URL or a `read(offset, length)` callback (`src/sources.js`), caches through whatever `get`/`put` the host gives
it, and reports through events; `destroy()` gives everything back. Modellvisaren's page (`src/page.js`) is one
host: the app's sliced URLs are a `read`, its frag cache a `get`/`put`, its messages the events. `npm run build`
builds the library into `viewer/dist/lib/`, and the release packs it, scans it, attaches it to the release and
publishes it to the organisation's GitHub Packages registry as `@byggstyrning/viewer`, at the release's version
(decision 6: one version source).

three.js and That Open are BUNDLED, not peer dependencies: the versions are this repository's to choose and
check (decision 17), and an app gets a That Open upgrade by updating one package. A host that draws in the view
uses the `THREE` the package exports, never a second copy. The types are hand-written (`lib/index.d.ts`) and
compiled against a consumer (`test/types/consumer.ts`, `npm run typecheck`); the library's own canary checks
(`lib-*`) run the built package on a host page with two viewers.

The theme is CSS custom properties (`--mv-*`) a host sets on or around `.mv-root`. The rules read private
copies (`--_mv-*`) that fall back to the defaults: defaults declared on `.mv-root` itself beat a token set on an
element around it, which the first library canary caught.

The library carries the organisation's name (its npm scope, which GitHub Packages requires to be the owner's),
which the release gate denies in anything public. It goes to private places only, and is scanned with
`viewer/lib/gate-allow.txt` allowing that one name; the app packages are scanned without it.

The viewer zip on the update channel (`Modellvisaren-viewer-<version>.zip`, `VIEWER.json` inside) is gone. It was
for claude-kit-byggstyrning's IFC viewer, which was removed there on 2026-10-15; the library replaces it.

**Revisited 2026-10-23: the library is a git tag, not a GitHub Packages package.** The first release with the
library (1.0.12) had its `npm publish` refused: `403 ... Account has reached its billing limit` - private packages
count against the organisation's spending limit, the same one that stopped Actions in September. So, on the
user's word, every release publishes the library as the tag `viewer-v<version>` in this repository
(`packaging/publish_library.ps1`): a commit with no parent whose root is the scanned `.tgz`, unpacked (with a
`.gitattributes` of `* -text`, so no checkout converts line endings). Apps install it with
`npm install "github:byggstyrning/Modellvisaren#viewer-v<version>"`, which reads the private repository with
the git access they already have (`gh` as the HTTPS credential helper). Checked from an empty project on
2026-10-23 with both `github:` and `git+https:` specs: 1.0.12 installed, and its files were byte for byte the
`.tgz`'s. It needs no registry, scope or `.npmrc`. A pinned tag is never moved. The npm scope stays
`@byggstyrning`: it is the package's name, and the name apps import.

## 19 · Edges, a light that follows the camera, no grid, and frames on demand

Decided 2026-10-23, phase 3 of making this the viewer every app uses ("it needs to work and also look good").
Measured on an 8.6 MB structural model (school_str.ifc) at 1024 x 768, in the bench.

**Edges, by That Open's own pass.** `@thatopen/components-front`'s PostproductionRenderer, style COLOR_PEN:
every element outlined, so slabs, beams and the faces of a wall read apart instead of running into one grey.
That Open's, not a shader of ours, so it moves with their releases (the upgrade script takes the components-front
that goes with components). Its pen is mid-grey (#888), which on grey models hardly showed: ours is #262626.
0.1 ms a frame without, 0.2 ms with. Its ambient occlusion (COLOR_PEN_SHADOWS) took 31 ms a frame and showed
nothing worth it: not used. A switch on the rail and `edges: false` turn the pen off.

A trap that cost an hour: `postproduction.style` set BEFORE `postproduction.enabled = true` is dropped without a
word, because the composer it acts on is made by `enabled`. The style must be set after. The canary check
`edges-at-rest` fails if it is not.

**On demand.** `RendererMode.MANUAL`: a frame is drawn when something asks for one - the camera, a resize,
fragments finishing a view update (`model.onViewUpdated`: tiles, highlights, visibility), the viewer's own
drawing - and never otherwise. Before, the scene was drawn sixty times a second while nothing moved. While the
camera moves components-front draws without the pen, and with it 50 ms after the camera rests. The canary check
`renders-on-demand` asserts no frame is drawn in 1.5 s idle.

**Full geometry, never LOD boxes** (added 2026-10-28). Fragments' default LodMode draws an item under 2 m that
covers under ~16 px on screen as a wire box (`LodMaterial`), and decides it when the view refreshes, which on demand
means when the camera rests. A drawing placed in a model (S2-400-6-000-12.ifc: text and hatch as small triangulated
face sets) turned into boxes and orange-and-white noise the moment the camera stopped; the pen skips LOD meshes too.
Every model is set to `LodMode.ALL_GEOMETRY`, which still culls what is out of view or too small to see and only
drops the boxes. The canary check `no-lod-at-rest` walks the camera out in a small view and fails on any LOD mesh.

**The light.** components' scene had an ambient light and a fixed directional one, both at 1.5: every face lit
alike, flat grey. Now a hemisphere light (sky white, ground #8c8c8c, 1.9) and a key light (1.1) from just above
and to the left of the camera, re-aimed on every camera move, so faces turned to the viewer stand out from those
turned away, from any side.

**No grid.** components' grid drawn through the edge pass came out as thick white lines fading into a grey
haze, and excluding its material from the pass did not mend it. Without edges it was noise under the model. The
host's background is the ground.

**What must not go through the pen.** Postproduction renders into targets cleared to opaque white, then
composites, so translucency over empty background is lost, and lines take the pen's colour. Two answers:
- The viewer's TOOLS (the cut's outline and arrow) are drawn in an overlay scene after the frame, on top
  (`engine.overlay`). components-front draws the resting frame from a timer, outside the renderer's update, so
  the overlay follows `postproduction.update` as well; the canary check `tools-in-overlay` covers it.
- The ANNOTATIONS must stay hidden behind walls, so they stay in the scene and are excluded from the pen
  (`engine.drawPlain`, components-front's excludedObjectsPass), which draws them in their own colours with the
  model's depth. The pass is on only while some model has annotations (`annotations-without-pen`).

**The controls.** The section tool's buttons carry icons beside their words, Plan / X / Y as one segmented
choice. A rail top right holds the filter, fit (what F does, now findable without the keyboard) and the edges
switch. The cut and the selection take their colours from the theme's tokens (`--mv-accent`, `--mv-selection`),
re-read on a theme change. An open's progress shows top centre unless the host shows it itself
(`progress: false`; Modellvisaren's app does).

## 20 · Models by id, elements by GlobalId, and .frag files baked elsewhere

Decided 2026-10-23, so that operan-pulse-portal's 3D pages can move onto the library (phase 4). Its IFC viewer
page and Taggverktyg's 3D panel needed four things the library lacked: a model shown or hidden, a model tinted by
discipline, an element selected and framed by its IFC GlobalId (a tag clicked on the sheet), and models opened
from .frag files the portal bakes on its server (fragments 3.4.3), with the IFC as fallback. They are general,
so they are the library's, each with a canary check:

- `open({ fragments, ...ifc })`: the .frag is loaded as it is (the cache's own format already took a plain .frag),
  the IFC read only when it fails; what was downloaded goes to the cache. A 3.4.3 .frag loads in our 3.4.8
  (`test/fixtures/canary-fragments-3.4.3.frag`, baked from the canary IFC with the portal's installed fragments and
  its settings, `distanceThreshold` 100000).
- `setModelVisible(id, on)`: the model's object hidden, and skipped when picking - the fragments worker's
  raycast does not know about three's `visible`.
- `setModelTint(id, colour, strength)`: each item's OWN material colour moved 35 % toward the tint, the portal's
  look, but applied per item through fragments' `setColor` instead of on the materials: fragments shares materials
  between models, and a material tint coloured every model using it (the portal's viewer-tint.ts says so). A
  selection now clears only its own item (`resetHighlight([id])`) and puts the tint back on it; it used to clear
  the whole model, which would have taken every tint off.
- `selectGuid(guid)` and `frameGuids(guids)`: fragments' `getLocalIdsByGuids` and `getMergedBox`; the camera is
  turned onto the box without resetting the zoom limits the models set (`engine.frame`, unlike `fit`).


## 21 · No edge pen, and the section tool has Plan and Klicka yta only

Decided 2026-10-30 by the user, after seeing 1.0.16: the outlines were not wanted ("delete that function"), nor
the X and Y cuts. This takes back the edges part of 19; its light, the missing grid and the frames on demand stay.

- **The pen is gone, and with it `@thatopen/components-front`.** The engine uses components' own
  `SimpleRenderer`. Going with it: the rail's edges switch, the `edges` option, `engine.setEdges`, and
  `engine.drawPlain` (the annotations were kept out of the pen through `excludedObjectsPass`; with no pen they
  need nothing). The overlay stays: the cut's outline and arrow are still drawn after the frame, over a cleared
  depth buffer, so the model never hides them. The canary checks `edges-at-rest` and `annotations-without-pen`
  went with what they guarded; `tools-in-overlay` now checks the plain renderer's `onAfterUpdate`.
- **The section tool: Plan and Klicka yta.** X and Y are gone from the markup and from `section.js`'s presets. A
  face cut still goes in any direction, so the arithmetic's tests keep their X and -Z cases as literal directions.

## 23 · The section box

Decided 2026-11-03 (user), for the portal's Rumsdata: a tool beside Plan and Klicka yta that shows a room and a little
outside it, with the full models around it for context. It is six renderer clipping planes (`boxPlanes`, section.js), so caps
and picking work as for one cut, and one of the tool's cuts: choosing another takes it away. For the context, `showOnlyGuids` and
`setGuidColours` take `models`, a group takes `opacity` so the room itself can stay see-through among real walls, and an open
takes `keepView` and `showSpaces: false`. It goes around the selection unless the host names something (`setBoxTarget`).

The room a box goes around is not cut, and has dashed edges (user, same day): `setUncutGuids` draws it with
shaders that have no clipping chunks, from fragments' own geometry (`src/uncut.js`), and the host hides it in the model.
Both its fill and its edges are in the model's scene, tested against the model's depth: in the overlay the fill tinted every wall in front of the room and the
edges showed through them, and the walls are to look as in the IFC (user, same day).

A cap stays what it is, the far face in the element's own colour, darker, though walls can read as hollow where elements meet.
One colour on the caps, real flat faces on the box from a stencil count, and each element's cross-section as a lid behind a Solid
button were all built and tried in the portal, and the user dropped all three (same day). None is in the code.

X, Y and Z each put arrows on two sides of the box to drag it, any of them at once (user, same day). They only move the planes: what is selected and what
the host shows do not change. Y is scene Z and Z scene Y, so the names agree with the IFC, where Z is up.

## 22 · Only these elements, and these colours, by GlobalId

**Added 2026-11-03: only what changes, and no frame half way.** Every selection in the portal rewrote every colour and all
visibility, and a selected room went orange, grey, orange. `paint` and `setHidden` now touch only the items that change,
and `engine.whole` draws no frame until a change is done (`lib-repaint-only-what-changes`).

**Added 2026-11-03: after a reset, fragments updates before the next highlight** (`clearHighlight`, `engine/model.js`).
On the Operan rooms model, room 13970 stayed grey on its mesh while `getHighlight` already answered amber: the worker
said the new colour, the meshes never got it. It came back on every run on the real page and went only with the
update in between. The canary models are too small to show it, so `lib-repaint-reaches-the-meshes` guards the mesh
colours but did not fail before the fix.

**Added 2026-11-03: `drawSelection: false`.** A host with its own colours for what is selected had to clear the viewer's
selection after each click, and that clearing raced the host's colours. Now it asks for none to be drawn.

**Added 2026-11-03: any CSS colour** (`engine/colour.js`). `new THREE.Color("hsl(222 47% 11%)")` warns and stays white,
and that form is what this README's own `--mv-accent: hsl(var(--primary))` computes to, so the portal's cut was drawn
white. The browser reads the colour now, by painting a pixel, wherever a host's colour reaches three.js.

Decided 2026-11-03, for operan-pulse-portal's Rumsdata 3D view, the first page moved onto the library. It shows a
model's elements only as far as a table lists them, in the colours the sheet gives them, so the page can never
state more than its data does.

- `showOnlyGuids(guids)` hides the rest through the same `setHidden` as the filter (`applyVisibility`), so the filter,
  the IfcSpace setting and the host's list add up, and what is hidden is not picked. An empty list draws nothing.
  It does not mean "no restriction": the portal's own viewer gave the whole model back when an isolation had no hits,
  and a page then had to cover that with an overlay. Null is what shows everything.
- `setGuidColours(groups)` paints through fragments' `highlight`, solid, as a selection is drawn, and not through
  `setColor` as a tint is: a colour here is the host's statement about the element, so a translucent material
  (glazing, or a space the IFC styles see-through; BESLUT 33) must not water it down. `resetHighlight` also takes a tint off, so whatever lets go of an item redraws
  tint, then colour. The selection is drawn last.
- Both are kept by GlobalId, not local id, so they hold for models opened later, and a `close()` forgets them, as it
  forgets the filter. Calls run one at a time: each is several worker calls on the same model.

## 24 · The Ritning tab: sheet, model and table joined by ElementId, read in the page

Decided 2026-11-10 (user): the portal's Rumsdata view (operan-pulse-portal, `src/pages/RumsdataPage.tsx`: a
sheet, the model and a table) as a tab of this app, on local files, and with the IFC class chosen freely in
place of the portal's five fixed layers (Rum, Golv, Vägg, Undertak, Areor).

**The sheet is optional** (user, same day): with no sheet open the page is the model and the table, and the
sheet's pane is not there. The table of a class is useful by itself, and not every model has its sheets as
Revit PDFs.

**Each view can be closed, and "3D-modell" is a choice beside the sheets** (user, 2026-11-10: "click 3D, tabell
and ritning to close down the different views", and "where you choose pdfs you choose like 3d model instead, and
the ritning view goes away", to "watch the entire model instead of only one plane"). The bar is the app's, in
WinUI: three switches, and a list of *3D-modell (hela modellen)* and every open sheet. The page is told
(`panes`, and `sheets` with `current` null) and decides nothing. With no sheet chosen the table and the model
hold every element of the class in the whole model. One view always stays: the switch turned off last comes
back. A closed view has no size, so the sheet view frames what was asked for when it gets one, and the camera is
turned when the model's view opens.

**Several models and several sheets together** (user, same day). All the open IFCs are one table and one model.
An element two files hold (the same GlobalId: two exports of one Revit model) is ONE row, the first file's
values and the next file's where the first has none, and a *Modell* column names the files; as two rows it
doubled every count. One sheet is shown at a time. A sheet is one Revit file's, so with several models open
each is fitted to a view by itself (`fitModels`): the view takes the fit of the model with the most pairs, and
a model whose pairs mostly lie elsewhere (`foreignModels`: another Revit file's numbers) is not joined by number
at all; its elements are laid in from the model. Tried on the SBUF project with A-40-V-01 and A-40-V-02
together, the two house bodies: sheet 110-00 shows the rooms of both, 106 laid in, where one model gave 53.

**No "inpassad" text** (user, same day, seeing 1.0.38: "Jag vill ej ha inpassad texten"). How the sheet fitted
and how many rows were laid in are tooltips, on the line above the sheet and on the count.

The chooser's items are rebuilt only when the sheets change, never from its own SelectionChanged: rebuilt
there, the app went down a few seconds after the second choice (COMException 0x8000FFFF in Microsoft.UI.Xaml,
no stack). It was caught in the dev copy (`tools/dev_copy.ps1`), which is how the tab is tried on a machine
that has the release: a second app beside it, driven without the mouse (`tools/dev_drive.ps1`).

**No engine, still (decision 2).** The portal's page is fed by published runs of Taggverktyget's Python engine,
and the Rumsdata app carries that engine: 203 MB unpacked, a 137 MB package, a second runtime and a PyInstaller
step in the release. What the tab needs from a sheet is what each element draws on it, and pdf.js gives that in
the page: its operator list keeps Revit's `/Element<id>` marks (`sheet/pdf-elements.js`). Measured against
Taggverktyget's reader (`pdfsheet.py`) on the SBUF sheets A-40-1-110-00 and A-40-1-160-00, 2026-11-10: the same
1 516 and 69 elements with geometry, every bounding box within 0.001 pt, every filled area within 2 %, in 0.25 s.
On the elevation sheet A-40-3-000-01 the two differ on 21 of 1 338 elements (12 the page finds and Python does
not, 9 with another box); why was not looked into, and plans are what the tab is for.

**The join is the ElementId, exact.** The sheet's mark and the model's `Tag` are the same number, so a row
knows its outline and its body with nothing fitted (`sheet/rows.js` `elementIdOf`: the Tag, else the type
object's Tag, which is where a Revit IFC2x3 room keeps it, else a property named ElementId). The outline is
what the sheet draws, so it lies on the linework. This is Taggverktyget's own rule for tags (match only to
what the sheet draws, by ElementId), kept here.

**What the sheet does not draw is laid on it from the model** (user, 2026-11-10, the day 1.0.37 came out
without it: "what we got in the table be able to be visualised inside the pdf view", and not as a function for
rooms or undertak). An element the sheet does not draw under its id (a room without a fill, an undertak on a
floor plan) is in the table and in the model, and now on the sheet, whichever class (`sheet/fit.js`):

- **The fit comes from the sheet itself.** Every element the sheet draws and the model knows is a pair: the
  centre of what is drawn, the centre of its box in the model. The pairs of one view give its scale (the median
  of sheet distance over model distance), which of the eight ways a plan can be turned and mirrored, and its
  offset (medians again), so a legend's elements or a door's swing do not move it. Nothing is read from the PDF's
  `/VP` and nothing is assumed about the project's coordinates, which is what Taggverktyget's `roomfit.py` leans
  on; a view the pairs do not agree on within 0.35 m (a section, an elevation) gets no fit. On A-40-1-110-00
  against A-40-V-02: 56.693 points a metre, which is 1:50, not turned, and 0 cm median over 500 pairs.
- **What belongs to the view**: an element whose middle lies within the heights of the view's own elements
  (their boxes' 10th and 90th percentiles: the storey) and whose centre, on the sheet, lies within the view's
  crop. The portal knows the storey from the engine; here the elements say it.
- **The footprint is the element's upward faces**, projected and filled nonzero, all wound one way: seen from
  above they cover a plain solid once, so no polygon is ever united (there is no shapely here). Its outline is
  the edges only one face has. An element with nothing facing up, or more than 20 000 triangles, is its box.
- Drawn dashed, with no stroke on the fill, so what the sheet draws and what the model says can be told apart.
- The library got `readAttributes`, a batched `boxesOfGuids` and `trianglesOfGuids` for it.

A read of the model while it was still being put up left its open standing at its last step (seen in the
bench), so the fit waits until no model is opening.

A footprint is the whole element seen from above, not cut at the view's height, and an element reaching
through several storeys is on the plan its middle lies in, and on no other.

**One page, in the viewer's bundle.** `sheet.html` (`src/sheet/sheet-page.js`) holds the sheet view, the
viewer and the table, so the three are in step without a message between them, and the app hosts it in the same
control as the model page (`ModelViewer.PageFile`). The sheet view and the table are written for this page, in
plain JavaScript like the rest of the viewer:

- The sheet view (`sheet/sheet-view.js`) draws the page as Taggverktyget's viewer does: a base raster moved by
  CSS, a sharper detail when the view rests. It is not Taggverktyget's viewer embedded, as Rumsdata does:
  that one's rooms layer says "rum" throughout and takes its outlines from the engine's SheetModel.
- The table (`sheet/table.js`, `sheet/rows.js`) is the portal's in what it does (grouping with sums, a click on
  a cell lights every row with that value, the eye, the checkmarks), drawn by hand and only the rows in view:
  a class of this app's choosing can hold tens of thousands of elements. Not the portal's React table: that
  would have brought React, Tailwind and a second build into an app that has neither. The label of a group's
  row, and of the total's, reaches up to the first summed column, so the sums stand in their columns; where
  the first column shown is itself the summed one, the label and its sum share that column's cell, which is
  made a column wider (`table.js` `lineLayout`). That is from 1.0.43: until then the label stood where that sum
  was to stand, and a table of quantities alone - the set-up a mall is made from (25) - showed no area on any
  group, though the file written from it had every one.
- The library got the two calls the table needs, for any host: `getClasses()` and `readClass(key)`.
- **What the IFC holds about an element is read** (user, 2026-11-11: "what the IFC got we should be able to
  read", of the doors and windows of an IFC2x3 file that had no type). Fragments' importer takes the classes on
  its own lists and passes over the rest in silence. Its lists lack IfcDoorStyle and IfcWindowStyle (an IFC2x3
  door's and window's type), every property that is not a single value (IfcPropertyEnumeratedValue: 294 in the
  SBUF file), the door and window lining and panel sets, classifications and groups. The conversion now fills
  the lists from the schema by KIND, not by name (`engine/convert.js` `takeEverything`, `schema.js`
  `classesUnder`): every class under IfcTypeObject, IfcProperty, IfcPhysicalQuantity, IfcPropertyDefinition,
  IfcClassification, IfcClassificationReference, IfcGroup and the materials, in every schema web-ifc knows, and
  the two relations that tie a classification and a group to an element. What an element is classified as,
  made of and grouped in is shown as three groups of its properties (`props.js`): *Klassificering* (a system a
  property), *Material* (the names, a layer set's layer by layer) and *Grupp*. Each of those is read once a
  model and not through every element that has it, and never asked for beside what leads to it: fragments then
  answers without what it leads on to (a wall's layer set, asked for beside its usage, had no layers). The
  format of a converted model has a new name (`+every-kind-1`), so a cached one is converted again.
- **Box and Isolera are of what is lit** (user, 2026-11-11: "Box-verktyget verkar ej funka nu", and "ett isolera
  verktyg jämte boxen som gör bara det jag klickat på visuellt i vyn"). The Box was off in this tab unless an
  element had been clicked in the model itself: the page lights elements itself (`drawSelection: false`) and
  never told the viewer what its Box was to go around. Now every pick - a row, a group of the table, an element
  on the sheet - is the Box's target (`setBoxTarget`). *Isolera* stands beside it in the viewer's own bar, so
  the Modell tab and every host of the library have it too (`isolate(guids)`, the `isolate` event): it draws
  only that, on top of `showOnlyGuids` and the filter, until it is pressed again.
  **While it is on it follows the pick** (user, 2026-11-19, from 1.0.54: "when i then press a new row and i got
  isolera pressed i want it to then isolate that table row"): a new non-empty target - another row or group of the
  table, an element on the sheet - is isolated instead (`setBoxTarget`, `isolationFor` in `section.js`). The pick
  cleared (Esc, nothing lit) leaves the isolation as it is, and so does a click in the model (`follow: false`): it
  can only hit what is isolated, and must not narrow a group to the one element clicked.
- **A Box around a room is the room's own** (user, 2026-11-11: "Jag vill att box-verktyget för IfcSpaces ska
  funka lite annorlunda än för de andra objekten ... det med streckade linjer och de ej påverkas av section.
  Endast för spaces", pointing at how the Operan portal's Rumsdata does it). A room is a solid that fills the
  box it is cut to: cut like a wall it shows nothing of what stands in it, and in a table of rooms alone
  there was nothing around it to see either. So while the Box is on, the rooms among what it is around are
  drawn whole - see-through, with dashed edges, whatever the Box cuts (`setUncutGuids`, the same drawing the
  portal uses) - and not as elements; and where the table is of IfcSpace, the model draws the building,
  cut to the Box, in place of the other rooms (`sheet-page.js` `showModel`). The Box holds its rooms while
  nothing is lit, as the portal does, and the table's own view is back when the Box is off. Every other class
  is boxed as before. `setShowSpaces` now takes its turn among the host's calls: beside a `showOnlyGuids` on
  its way, the one that ended last decided what was drawn, and the building around the room was not.
- **The whole building is a table too** (user, 2026-11-11: "I want to be able to see the entire building,
  IfcBuilding etc., and then group for IFC objects etc., so I got the entire building in my view"). First in
  the class list, *Hela byggnaden* is every class at once: the page reads the classes in turn into one table
  (`rows.js` `tableBuilder`), each row with its class in a column *Klass*, and the model shows all of it. It
  starts out grouped on the class, which is the overview that was asked for, and with only the columns at least
  half of its rows have a value in (`wholeLayout`): each class brings its own properties and quantities, and
  an SBUF export's 19 classes are 98 columns side by side. That start is not kept as a choice of the person's;
  what they then arrange is. A class is still chosen as before. And the table is never of nothing (user, the
  same day, of the empty table with "Välj en IFC-klass ovan": "so it's never like this, so IfcBuilding is always
  standard"): with a model open the list has no "choose", and what was last chosen - or the whole building - is
  read at once. That is 6 052 elements in 1.5 s for the SBUF model; a larger one shows its count as it reads.
- **Where an element stands is a column of every table**: *Våning*, the Name of its IfcBuildingStorey, and
  *Byggnad*, the Name of its IfcBuilding - the latter only where the table's elements are in more than one,
  like *Modell*: a column that says the same on every row says nothing. `readClass` gives both with each Item
  (`engine/model.js` `placesOf`), read once a model from fragments' spatial structure: a tree where a level of
  classes alternates with a level of items, and what stands in a room or is a part of a stair hangs under it,
  so an element's storey is the nearest item above it listed under IFCBUILDINGSTOREY. Not from a property
  (`BIP.StoreyName` says it in some models and nothing does in others), and not left to the pipeline alone:
  IfcCSV has the same two as `storey.Name` and `building.Name`, so a table grouped on them is made again from
  an IFC (25). Rooms are rows of the whole building, and drawn in the model only when IfcSpace is what was
  chosen, as before: they would hide the building.

Both pages now start WebView2 with `--disable-accelerated-2d-canvas` (they share one browser process, so one
set of options): on the GPU, pdf.js's render of a sheet froze the page in batches (claude-kit,
`patterns/webview2-canvas-gpu-stalls.md`). The model is WebGL, which the flag does not touch.

With nothing open the app's own "Inget öppet" stands over the page, and the app makes the view see-through
(`Opacity`) rather than the page hiding itself: a page whose root started `visibility: hidden` stayed blank in
the WebView2 after the class came off, though it drew in a browser (1.0.35's test build; not explained).

The page's state (checkmarks, the class, each class's grouping and columns) is a file of the app's,
`LocalState\state\sheet.json`, not the browser's storage: an update closes the app hard.

**Not built:** closing one model or one sheet (Stäng empties all), several sheets on screen at once, fitting
sections and elevations, the section box drawn on the sheet, draggable column widths, the portal's default columns, a
sheet opened by a click on a row another sheet draws (the other sheets are not read until shown).

## 25 · The table written out as it is set up, in IfcCSV's terms, and a mall a pipeline makes it from

**Added 2026-11-11, later the same day: only the columns shown are written out** (user, on 1.0.48: "you give me
st and GlobalId as a column and I don't have that inside Modellvisaren, so either you need to be able to add
them [in the column list] or we don't export them at all. I think being able to add that"). The GlobalId was
added to every table of elements and the count to every grouped one because the template needs them to say "a
row an element" and "how many": the table written out held columns the table on screen did not have. Both are
columns of every table now (`rows.js` `ID_COLUMN`, `COUNT_COLUMN`: *Attribut GlobalId*, *Attribut Antal*),
marked `opt`: shown when chosen with the gear and not before, also in a layout kept from an earlier version
(`table.js` keeps them as `chosen`, apart from the hidden ones) and in how the whole building starts out.
*Antal* is 1 a row and summed like a length, so a group's row and *Totalt* say how many they hold; to the
template it is `COUNT` under the heading `st`, wherever the table has it. `designOf` adds nothing. What it
costs: a table of elements WITHOUT the GlobalId has a mall that says less than the table - every column
`GROUP`, so what reads it makes one row of the elements that are alike. The app's own files stay a row an
element (`designOf`'s `grouped`, `tableOf`), and the README says to show the GlobalId for such a mall. The
rows folded in under a group have the GlobalId when the table shows it, like a name. *Visa alla* shows every
column of the model's and leaves the two as they are.

**Added 2026-11-11: what the eye has put out is not written out, and a grouped workbook folds out** (user: "om
jag släcker en rad eller en hel grupp ... att de ej kommer med i excel-exporten? Och hur hade vi skapat en mall
för detta? ... kan den exporterade filen ha utfällningsfunktionen som vi har i vår tabell").

- *Hidden rows are in no export.* Until now the eye only took an element from the sheet and the model. The
  table written out is of the rows that are not hidden (`mall.js` `gather`), sums and counts too.
- *The mall's query leaves them out* (`ifccsv.js` `exclusionOf`), in three ways, the first that fits: a class
  of the whole building with every row hidden is not asked for; a value of a column the table is grouped on,
  with every row of it hidden, is left out by a facet (`query:"type.Name" != "..."`, a property's
  `Set.Property != "..."`, an attribute's `Name != "..."`); every other row by its GlobalId (`! <id>`). The
  first two hold for any model, the third for the one model: a mall "is for every model", and the way to keep
  it so is to hide whole groups. All three were put to IfcOpenShell's selector on the SBUF export before they
  were written: `! id` took one door of 171, also in a union of classes and beside `query:class=`;
  `query:"storey.Name" != "Plan 11"` left 140. THE PATH AFTER `query:` MUST BE IN QUOTES: bare
  (`query:storey.Name != ...`) its dot ends the key, and the facet leaves out nothing and says nothing.
  `!= "TRUE"` does not leave out a property that is true (its value is no text), so text that reads as yes
  and no or as a number is not trusted to a facet and goes by GlobalId, as does a value with a quote or a
  backslash and the group without a value. A query longer than a cell of Excel holds is refused as a mall
  with the reason, and the workbook is then the table without its Mall sheet.
- *A grouped workbook folds out* (`ifccsv.js` `foldedOf`, `xlsx.js` `levels`): Excel's own outline, each
  group's row in bold with its elements at level 1 under it, closed, `summaryBelow="0"` so the + stands by the
  group. The rows at level 0 are the table of groups cell for cell, which is what the CSV and
  `tools/table_from_mall.py` give and what `tools/check_ifccsv.py` compares (`group_rows`, which also holds
  each group's count and sums to the rows under it). The elements' rows add the columns a grouped table
  leaves out for having a value each, and the GlobalId: without a name the rows under a group say little.
  No filter on such a sheet: sorting through it tears a group from its elements. NOT done: the pipeline's
  table does not fold; its template has no word for it.
- Checked: on the SBUF IFC2x3 export five tables with rows put out (three doors by GlobalId; a type, a
  storey, a property's value as whole groups; part of a group) were the same as the tables
  `table_from_mall.py` made from their malls, cell for cell; `check_ifccsv.py` holds seven set-ups of it on
  its own model; the folded workbook has no error against the Open XML schema (Open XML SDK validator,
  Microsoft 365) and reads back in openpyxl with its levels. Not opened in Excel itself.

Decided 2026-11-10 (user): "export the table to an excel or a csv", with IfcCSV
(https://docs.ifcopenshell.org/ifccsv.html: "use this"), and "export like a mall that explains for somebody that
receives the mall that this is the IFC values, so they can then automatically generate this Excel just from the
IFC". And the same day, on seeing 1.0.40, where the mall was a zip (an explanation, a JSON for Bonsai, a script,
a note): "The zip file is not what I want. I want an Excel mall exactly of the design but in IfcCSV style, so the
table with grouping etc. we can rebuild and put into a pipeline. So it basically shows columns, rows, what IFC
schema. We put up exactly how we want it in Modellvisaren to be exported and then we get a mall of that but not
the values." And on 2026-11-11, on seeing 1.0.41 (a sheet of its own making: settings by their word, a row a
column), with a template of the quantity pipeline, `Template 4401 Gipsväggar.xlsx`, and the script that reads
it: "Så som Template 4401 Gipsväggar ser ut här vill jag att den ska vara. Du kan skippa StreamBIM-raden." The
mall is to look as that template does; its StreamBIM link is left out.

**The mall is a template in the pipeline's own layout** (from 1.0.42). One sheet and nothing else: `IFC Query:`
in A1 and the query beside it in B1; `IFC Excel Table:` in A3; then a column of the sheet for every column of
the table - row 4 its type (what it is to a group), row 5 its name, which is its IfcCSV attribute and its
heading at once, row 6 a format for its values. The looks are the template's too: the query and the types in
italics, the names bold, centred and boxed. The file is named `Template <class>.xlsx`, because the pipeline's
script finds its templates by `Template ` in the name and names the table it makes by the rest. That script
reads the sheet the workbook opens on, B1, and rows 4 to 6 across the sheet's WHOLE width, and joins the names
with spaces: so the mall is one sheet, nothing stands to the right of the last column, and no column is
without a name. The sheet the 1.0.41 mall had (settings by their word, a row a column, explanations in the
app's language) is gone, and with it what the layout has no place for: a heading other than the attribute, a
sort, a last row of sums, the words that said what the table leaves out. One design
(`viewer/src/sheet/ifccsv.js` `designOf`) still gives all three exports - the rows (`tableOf`), the table's
workbook, which carries the mall as its second sheet, and the mall alone - so the mall cannot say another table
than the one written.

**Grouped, a row is a group**, because that is what IfcCSV's grouping makes and what a pipeline can make
again: IfcCSV has no table of groups with their elements under them. The columns grouped on are `GROUP`; then
the other columns shown: `SUM` where the table sums, `MAX` for any other column of numbers (as the pipeline's
template has a height), and `CONCAT` - the group's values, each once - for the rest; and last `COUNT`, how many
the group holds, under the heading `st` (`count` in English). `COUNT` is the pipeline's word and not IfcCSV's,
whose way is its attribute `count`, summed. Not `VARIES`, which 1.0.41 wrote: IfcCSV's needs a `varies_value`
beside the type, and the pipeline's script hands over a type and a name and no more. And `MAX` only where every
group of the table has a number: IfcCSV's own is `max()` of the group's numbers and stops on a group that has
none (seen on a real table, a column some types of covering lack), and a mall is not to stop the pipeline on
the very model it was set up with; such a column is `CONCAT`. A column in which every element has a value of
its own (a name, a Tag) is left out of a grouped table and its mall (from 1.0.44; 1.0.42 said to hide it
first): gathered it is every element's value in one cell - the names of 2 109 coverings outgrew what an Excel
cell holds - and `VARIES`, which said "these differ" in one word, is not the pipeline's. The whole building made
it pressing: its table starts out grouped, with the names shown. The column stays where no group holds more
than one of its values, and a mall can have it typed in. A cell that still outgrows Excel is cut at 32 767
characters in the workbook (the CSV has it whole, and the script cuts where the app does).

**The whole building's query names its classes** (`IfcCovering, IfcDoor, IfcSlab, IfcWall, …`, in the order
of their names): several classes in one query are every element of any of them, each with the classes under it
(put to IfcOpenShell: doors and windows, 171 + 198 = 369). Not `IfcElement` or `IfcProduct`, which would be
shorter and fit any model: of an SBUF export's 7 784 IfcProduct, 1 030 are openings and 683 ports, which no
table of a building lists, and its 304 rooms are no IfcElement. So a mall of the whole building is of the
classes the model it was set up with has; a class only another model has is added to B1 by hand. The table's
sheet and its files are named *Alla klasser*, not after a class, and `table_from_mall.py` names its sheet after
the mall for the same reason. The columns *Klass*, *Våning* and *Byggnad* are IfcCSV's own words `class`,
`storey.Name` and `building.Name`.

**Not grouped, a row is an element, said as groups**: every column shown is `GROUP` and the GlobalId is added
last, `GROUP` too, so each element is a group of its own. Not columns without a type: handed columns that have
none and no `GROUP`, IfcCSV's grouping makes one row of the whole table, and what the pipeline's own IfcCSV
makes of a missing type is not known, while `GROUP` is a word its template uses. The GlobalId is last, where
the pipeline's template has its own (the link column that was left out), and taking it away by hand gives the
rows that are alike as one.

**The rows are ordered by their cells from the left**, in the one order of values. The template has no place
for an order, and a table ordered one way in the app's file and another from the pipeline is two tables; so
the table's own sort is not written out (1.0.41 wrote it, into a sheet that could say it). The table's "Totalt"
row is not written either: it is always there, so it is no part of what the person set up, and as IfcCSV writes
a summary (a last row of texts, `Sum: 12.5`) it is in the way of every program that reads the table. The
pipeline's script hands its IfcCSV one, for the last `SUM` column; `table_from_mall.py` writes none.

**What of the pipeline is known, and what is not.** Its script was read: it finds `Template *.xlsx`, reads
the cells above with openpyxl, and for each template runs an IfcCSV of its own - not IfcOpenShell's, a changed
copy with `--groups`, `--summaries` and `--formatting` on its command line. That copy was not at hand. So
`COUNT`, the format `scale({{value}}, factor, decimals)` and the type `Link` are read here as the template
reads - how many; the number times the factor, to so many decimals, still a number; and for `Link`, as for any
word that is no type, the value of the group's first element (by GlobalId) - and none of it is held against the
pipeline's own. Its template's query writes a text in single quotes (`BIP.ContractID = '4401 Gipsväggar'`: the
query goes through a command line, inside double quotes); IfcOpenShell 0.9.0 reads only double quotes there,
so `table_from_mall.py` tries a query it cannot read once more with them, and says that it did. With that the
pipeline's own template runs through the script unchanged (2026-11-11, on a model made for it: four of five
walls by the query, two groups, the length in metres to one decimal). One thing the mall cannot do for that
pipeline: its script puts the names on a command line as they are, so a name with a space in it - written in
IfcCSV's double quotes, `"Brand (BBR)".Klass` - does not get through there. `table_from_mall.py` hands nothing
to a command line and reads it right. `tools/check_ifccsv.py` reads every mall the app's code writes with the
pipeline script's own lines, and gets a type and a name for every column.

**IfcCSV fetches; the script groups and orders.** IfcCSV's own grouping was the first choice and does not
hold: it groups on `str(value)`, so on a number as it is printed - 1010.0 and 1009.9999999999957, one door
width in a Revit export, are two groups (three door widths gave eight rows, seven window sizes twenty); its
`VARIES` says "varies" for the same reason; a group's row is its LAST element's, whichever that is, for every
column without a grouping; `CONCAT` joins a Python set, in another order every run; and a sort of a column that
mixes numbers with the text of a missing value stops with a TypeError, as does its default order by the first
column. So `table_from_mall.py` asks IfcCSV for what only it can do - the query, the attribute paths, a row an
element (`export` with no output: the values are in `results`) - rounds every number to twelve digits as the
app has it, and groups, sums and orders by rules written out twice, in `ifccsv.js` and in the script. Where
the groups are texts IfcCSV's own grouping gives the same groups: on eleven such tables the same number of
rows and 94 to 100 % of the cells (measured with 1.0.41's malls, which wrote `VARIES`), the cells apart being
numbers whose noise it takes for varying. So a mall's `GROUP`, `SUM`, `MAX` and `CONCAT` mean in IfcCSV's own
tools what they mean here; `COUNT` is the pipeline's, and the order of the rows is the script's.

**One order of values, written out** (`rows.js` `compareValues`): a number before a text, numbers by size,
texts with case apart, runs of digits as numbers and å ä ö after z, and nothing last. It replaces the browser's
Swedish collation for the table on screen too. The browser's order cannot be made again in Python (it puts `_`
before `-` and both before the digits, and no library the pipeline has knows it), and a table that is ordered
one way on screen, another in its file and a third from the pipeline is three tables.

**The table the script makes is the table the app writes, and that is checked** (`tools/check_ifccsv.py`,
2026-11-11, IfcCSV 0.9.0): on the SBUF model A-40-V-02, 18 set-ups as IFC2x3 and 10 as IFC4 - a row an
element, grouped on a text, on a number with noise in it, on two columns - every workbook the same cells in
the same order and every CSV the same bytes. Getting to the same bytes took two
things: a group's numbers are added from the least up on both sides (the app meets the elements in the
model's order, the script in another), and the script adds them one after the other and not with Python's
`sum`, which since 3.12 carries the rounding along and differed in the twelfth digit in four tables of
eighteen. The release does not run the check (no Python there); `npm test` holds the code to its fixtures, and
UPGRADING says when to run it.

**How a name is spelled** (verified, each spelling, 74 names as a set and as a property): as it stands when it
holds nothing the grammar splits on or skips; in double quotes with a space, a dot, `=` or `/` in it; and as a
pattern (`/^count$/`) where neither reads right. That is the case for the words IfcCSV reads as its own - a
property named `count` came out as 1, one named `type` stopped the export with an error, quoted or not - for a
backslash together with a space (in quotes the grammar drops every backslash), and for a set named like an
attribute (IfcCSV looks for an attribute first; a pattern is only looked for among the sets). A property named
`id` cannot be reached at all: IfcCSV keeps the set's own id under that name and deletes it. Such a column is
written last in the app's table and is not in the mall.

**One class means one class.** IfcCSV's `IfcWall` is every kind of wall. The table is of the class chosen and no
other, so where the schema has classes under it the query is `IfcWall, query:class=IfcWall` (which classes:
web-ifc's own, derived from one another as the schema's are - `engine/schema.js` `hasSubclasses`).

**A number is what the model holds as a number** (`engine/props.js`, `number` on an Item's values; the
library's `Property` has it too). Until 1.0.40 the table took anything that looked like a number for one, so a
littera `0101` was shown and summed as 101. An attribute the model holds as a number (a door's OverallHeight)
is a number in the table where it was text.

**The workbook and its zip are written by hand** (`sheet/xlsx.js`, `sheet/zip.js`): the XML parts Excel asks
for, deflated by the browser's own CompressionStream. No library: the package is offline and read at every
release, and what a table needs of the format is small. A cell is a number or a text and never a formula, so a
value that begins with `=` is the text it is. A carriage return inside a value is written as `&#13;`, not as
Excel's `_x000D_`: openpyxl and pandas hand the latter back as seven characters (a two-line BSAB code differed
in 268 cells until then). The app's workbooks pass Microsoft's Open XML validator (DocumentFormat.OpenXml
3.1.0) with no error. The workbook the script writes is openpyxl's, and the validator remarks on the order of a
font's parts in it, as it does for every workbook openpyxl writes. None was opened in Excel itself: the machine
this was built on has none.

**The CSV is IfcCSV's**: a comma, UTF-8 without a byte order mark, CRLF. That is a file for programs. A Swedish
Excel puts it all in one column on a double-click, and a semicolon in its place would make Excel read `1.5` as
the first of May; the Excel file is what is meant for Excel.

**What the app's table and the one made from an IFC differ in** (the README says it; the mall has no place
to): the app lists what is
drawn, IfcCSV every element of the class (four IfcCovering of 2 113 in the SBUF model have a shape definition
that holds no shape; `Representation != NULL` does not tell them apart, so the query cannot ask for it); the
*Modell* column is no part of an IFC; and a table held to a sheet or a search is only those rows.

**The file goes through the app, not through a download.** The page POSTs it to `./export/{name}` on its own
origin and the app asks where to save it (`ModelViewer.SaveExport`, `Pickers.SaveFileAsync`); the name is a
suggestion, the person chooses the place, and only `.xlsx` and `.csv` are taken. *Visa i mappen* shows
the file just saved and no other: the page names no path.

**Tried in the real app without the mouse.** A Debug build listens for the DevTools protocol on a port named in
`LocalState\devtools-port.txt` (this machine only; not compiled into a release), which is how the page inside
the dev copy is driven (`viewer/tools/dev-page.mjs`); the app's file dialogs are answered with window messages
(`tools/dev_drive.ps1` `Complete-MvFileDialog`; UI Automation sees their file name box as a bare pane), and
`Get-MvFileDialogName` reads what a save dialog suggests, which is how the mall's name was seen to reach the
person as `Template <class>.xlsx`. So tried 2026-11-11: the walls of the SBUF model grouped on two BIP
properties, three quantities shown; the mall, the table and its CSV saved through the app's own dialog; the mall
read with the pipeline script's lines; and the table made again from it by `table_from_mall.py`, the same 13
rows and as CSV the same bytes.

**Gone with the zip (1.0.40 only):** Bonsai's JSON template and the script that read it; a file Bonsai loads
is not written any more, since nobody asked for Bonsai. **Gone with 1.0.41's sheet:** its settings (what is
written for a missing value, for yes and no), a heading other than the attribute, a sort, a summary row,
`VARIES` with a word of one's own, and the words that said where in the IFC each column stands.

**Not built:** grouping the screen's table on a number to more than the two decimals it shows (the file groups
on the whole number, so 2.131 and 2.133 are one group on screen and two in the file); reading a changed table
back into the IFC (IfcCSV's import would take an ungrouped file, its headings being the attributes; not
tried). (Built since this list was written: the workbook's groups fold out with their elements under them, 1.0.4x,
`foldedOf`; IFC2x3 door and window styles are read as types, 1.0.45; a format, set in the gear or brought by a
mall, is written by the app into row 6 - section 26.)

## 26 · A mall read back: the table set up from it, IfcOpenShell's selector and format language in the page

**Asked for** (user, 2026-11-11): IfcCSV's own language - its Lark grammars - in the app, so that a table set up
once is easily used again and its set-up follows into the export. Chosen with the user: a column's format (row 6),
a mall opened into the table, and the query following from the mall into B1 - not typed in the app ("I dont want
to type this query but this query should follow to the mall"), and no columns typed as paths either.

**Ported, not bundled.** IfcOpenShell is Python and its grammars are Lark's; the page has neither (section 2). So
the three grammars of `ifcopenshell.util.selector` 0.9.0.post1 - the query (`filter_elements_grammar`), the
attribute path (`get_element_grammar`) and the format (`format_grammar`) - are hand-written readers in the page
(`sheet/selector.js`, `sheet/format.js`), and what IfcOpenShell does with each (`FacetTransformer`,
`_get_element_value`, `FormatTransformer`) is ported with its Python ways kept: a float printed as Python prints it,
`round` a Decimal's half to even, a quoted name in a path losing every backslash and in a facet only `\"`, a bool
being an int to `compare`, `!=` over a list being the list's (0.9.0). Where Lark reads a text two ways the first of
the grammar's alternatives is taken, which is what IfcOpenShell was seen to do: `IsExternal != TRUE` compares a
truth (so the viewer's Items say which values are truths: `boolean: true`, engine/props.js). No dependency is added.
`tools/check_ifccsv.py` holds every part to the real one (README, *A mall opened in the table*, has the last run).

**Over the table's rows, not an IFC file.** The selector's elements are the rows the viewer read (rows.js); a facet
or a path is answered from them. What a row does not hold is **refused by name** - the facets `material`,
`classification`, `location`, `group`, `parent`, and path keys such as `container`, `space`, `site`, `parent`,
`x` - and such a mall is not opened: a query the table only half followed would write out a table that is not the
mall's. Three known differences, each from what a row is: numbers are the table's twelve digits (and all floats),
a pattern over several properties of a set meets them in the order of their names, and a property holding a list
is one joined text. A row now carries `typed`, `predefined` (IfcOpenShell's `get_predefined_type`, the type's
first) and `bools` for the selector.

**A mall in the list, kept.** A mall opened is an entry of the class list (`mall:<name>`), stored in the page's
state (`kept.malls`, in `sheet.json` with the rest), not as a file of the app's: the page is what knows it, and
keeping it there needs nothing of the app. Its rows are the classes its query names (or, where a list narrows
before naming one, every class) read as the whole building is, then chosen by the query. Its columns are the
model's columns of the same IfcCSV path - the spelling `attributeOf` writes, then what the path means - else a
column of its own worked out per row (group `IfcCSV`, `kind: "mall"`); one that cannot be worked out stays, empty,
and is said. The mall's words stay with the columns (`types` in the layout; `designOf` keeps them and the mall's
order of columns), as do its formats and its count's heading, so the mall written out again says what it said.
`GROUP` in every column is opened as a row an element - which is what the app writes for such a table - and not
grouped on every column in turn.

**The query follows.** The export of a table set up from a mall writes the mall's query as it was written (single
quotes and comments kept), with the eye's exclusions added to every `+` list of it, each facet narrowing only the
list it stands in. A mall's classes are not dropped from its query; its rows go by value or by GlobalId.

**Formats are the gear's.** A column's format is typed in the gear (with a few offered), shown in the cells, and
written into row 6 and through it into the CSV and the workbook - after the grouping and the order, as the script
does. The screen sorts, groups and searches the values themselves.

**Not built:** a query box, and columns typed as paths (asked against, above); the five facets the table has
nothing for; dropping a workbook on the table in the app - the page takes a drop, but the app's own window takes
files dropped on it (`SheetPage.OnDrop`, .pdf and .ifc) and that was not tried; *Mall…* is the way in.

## 27 · E57 point clouds: an octree built once in the app, streamed by the page against a point budget

Decided 2026-11-18 (user: "Jag vill kunna läsa in denna typen av filer i modelvisaren och det ska flytta på riktigt
bra"), on the eight E57s of Fresenius Kabi Hus 22: 84 MB to 7.2 GB each, 2.7 to 378 million points, 1.27 billion
together, from two writers (Leica: 32-bit scaled integers, CloudCompare/libE57Format 3.1.1: single floats around
a pose). The page cannot read these as it reads an IFC (BESLUT 10, 14): it holds the whole file in memory, and a
WebView2 page has a few GB.

**The app builds each scan once into an octree file of its own** (`app/Services/PointClouds/`, plain C# in the
app's own process: no engine and no second runtime, so BESLUT 2 holds). The reader is written from the
standard and checked against libE57Format: E57s that library writes (bit-packed fields of 11, 13 and 17 bits,
spherical coordinates, invalid points, a constant field, poses, two scans) read back exactly, and the real
samples give libE57's counts, bounds and first points (`tools/PointCloudCheck`). Two passes over the E57: the
first counts (bounds, a grid of counts, the intensities' spread, a sample), the second puts every point as a
16-byte record (a 63-bit Morton key and its colour) into memory in rounds that fit, and each task (at most 24
million points, at most 6 levels down) is sorted and built top down on threads below normal priority: a node
keeps one point per cell of a 64³ grid over it, the rest go to its children. No temporary copy of the E57: the
only disk a build needs is its output (`LocalState\pointcloud-cache\`, 12 bytes a point). The sample becomes a
preview file after the first pass. Measured on the development machine (Ryzen 7 9800X3D, NVMe), Release:
378 million points in 32 s in one round (preview at 12 s, 6.5 GB of memory at most, 4.5 GB out) and in 44 s in two;
all eight one after another in 139 s. In the Debug dev copy, beside the running app, all eight took ten minutes.

**The page streams it** (`viewer/src/pointcloud/`, three.js only; the engine gained a before-frame hook and near
and far planes that follow the scene). A node's points are GPU-ready in the file (u16 position in the node's cube
and intensity, u8 colour), drawn by one RawShaderMaterial per cloud, placed by the node object's matrix so the
large coordinates stay in doubles. Before each frame the nodes are chosen against ONE point budget for all clouds,
largest on screen first; what is missing is fetched in merged ranges (the app serves them from the open file, no
buffer per request); what is not drawn for longest goes past 32 million points. Point size follows the deepest
node drawn under the point (Potree's adaptive size), so there are no holes close up. The section's planes reach
the points as the viewer's own uniforms: three's clipping discards per fragment, recompiles on the first cut, and
does not update a RawShaderMaterial's plane count.

**What drew the line on the GPU, measured first** (ANGLE D3D11, RTX 5070 Ti, 2560 × 1440): points with a
`gl_PointSize` cost about 0.65 ms per million (ANGLE draws them through a geometry shader), one-pixel points 0.06
ms, instanced quads more than sized points. Vulkan would make sized points nearly free, but is a different GPU
backend for the whole app; not taken. So the budget: about 4 million points while the camera moves (adjusted to
the frames' own pace) and up to 10 million once it has rested 150 ms.

**Measured in the app**, all eight scans and A-40.ifc open, a 1 900 × 1 280 view on a 240 Hz display: a scripted
orbit drew 10 million points a frame, a frame every 4.7 ms (median), p99 6 ms, the longest gap 10 ms, none over
50 ms; with indexing running beside it, median 4.3 ms and p99 9.7 ms. The floors of all eight scans lie within
2.5 cm of A-40's levels.

**Placement** is BESLUT 3's: a scan's coordinates are its project's, placed by the first IFC's own coordinates
(`model.frame()`: its place times the coordination matrix fragments keeps); with no IFC, the first scan's middle is
the origin. Nothing bridges two coordinate systems.

**The library** opens the same files: `openPointCloud`, a `cloud-opened` event of its own (so a host that reads
`opened`'s `from` is not handed a kind it does not know), `kind` in `getModels`, `setPointCloudStyle`. The file
format (MVPC v1) is documented in `viewer/src/pointcloud/format.js` and `viewer/lib/README.md`.

**Not built:** measuring, and colouring the scan by its distance to the model; eye-dome lighting; LAS/LAZ; scans on
the Ritning page; a setting for the cache's folder; compressing the cache; a first-person (walk) mode.

## 28 · Navigation as StreamBIM's, a right-click menu, every cut with its arrow

Decided 2026-11-24 by the project hub's user, who wants Modellvisaren's camera to behave like StreamBIM's (the hub's
viewer is to move onto this library). Behaviour only: StreamBIM's code was read for its numbers, none of it is copied.

- **Titta runt turns the way it is dragged.** A drag up looks up, a drag right looks right. This undoes the inverted
  vertical of 2026-11-19 ("a drag up looks down"). The speed is StreamBIM's: a drag across the whole view turns
  2.2 rad (about 126°), sideways for its width, up and down for its height (`look.js` `LOOK_TURN`, `lookSpeeds`).
  Before, a drag the view's width turned about 320° on a wide screen.
- **The wheel in Titta runt** goes a fifth of the way to what is under the cursor, and a notch back undoes it
  (`wheelStepToward`). It slows down near a wall and never goes through it. With nothing under the cursor it
  keeps the model-sized step.
- **Orbit turns about the point under the press**, with a ring there while the drag lasts. camera-controls' own left
  drag is off: its orbit point must not change during a drag. The viewer raycasts on the press, sets the point
  with `setOrbitPoint` (a focal offset, the camera does not move), and turns with `rotate`. Once the camera is
  still, the offset is folded back in (`engine.settleOrbit`) with the view unchanged, before anything sets the
  camera by eye and target. Touch keeps camera-controls' one-finger orbit.
- **A right click** (a press and release in one place; a right drag still pans) selects what is under it and
  opens a menu: Snitt här, Snittbox runt, Isolera, Dölj, Zooma till, then Visa allt and Zooma till allt. Dölj is a
  new hidden set by GlobalId, under the filter and Isolera (`hidden` event, `clearHidden()`, `hiddenGuids`).
  `contextMenu: false` turns the menu off.
- **A face cut's arrow stands where the face was clicked**, slid along the cut as it moves, not in the middle of
  the outline. A plan cut keeps the middle.
- **Every cut has its arrow.** The cuts kept by "+" keep their outline and arrow. A press on one of those arrows
  makes that cut the active one (the slider and the flip follow it), and the cut that was active is kept in its place.
- **The section box comes with arrows on all six sides.** X, Y and Z still take an axis's arrows off and back
  (decision 21 otherwise stands).

- **The keys move the camera, in either mode** (user, same day: "add keybindings"). This undoes "no key moves
  it". `W` `A` `S` `D` and the arrows go forward, left, back and right. Up and down are `E` / `Page Up` and `Q` /
  `Page Down`; StreamBIM has R and F there, but F stays "fit". All of these move in the camera's own frame. The
  speed is StreamBIM's: the distance to what is straight ahead, a second, never under 0.3 m/s. `Shift` makes it
  2.2 times as fast. `1` is Titta runt and `2` Orbit, as in StreamBIM; `G` still switches. Keys are read by
  their place (`KeyboardEvent.code`), so a Swedish layout moves the same.

- **A home view the host sets** (user, same day: "should be able to accept a set home position"). `setHome` /
  the `home` option, `getView`, `setView`, `goHome`, a house on the rail (shown only with a home) and `H`. A fresh
  open fits, then goes home. Views can be in the scene's frame or in the "model" frame: the IFC placement
  turned Y up, which is scene minus the fragments base coordinates (the first model's own). That is the frame
  of the project hub's saved `viewer_home`, so its homes work unchanged. Saving one stays the host's (who may save
  is the host's rule).

- **No camera smoothing on what the user does** (user, same day: "remove the camera smoothing, attempt to match
  streambims smoothing"). StreamBIM moves the camera on the frame a drag, a wheel notch or a key comes in, and
  only its fly-to glides (500 ms). camera-controls' `smoothTime` (0.2 s from components) and
  `draggingSmoothTime` (0.125 s) are now 0; a fit, a frame, home and `setView` glide with a smooth time of 0.12 s
  (about half a second to land), and the smoothing goes back to none once the camera is still.

- **Fragments streams in small steps while the camera moves, with a margin round the view** (user, 2026-11-25:
  "laggy when it loads in new stuff"; the project portal's viewer was smooth). With no smoothing, camera-controls
  fires `rest` on nearly every mouse move (57 in a 60-move drag, against 1 with smoothing), and the viewer forced a
  full fragments update on each: a re-cull of about 100 ms on the A1-400 models, 20 a second, frames of 75-155 ms.
  Now (`engine/index.js`): `maxUpdateRate` 16 ms (fragments' default 100), an unforced update on every camera
  update, and ONE forced update 120 ms after the last `rest`, as the portal does. Fragments culls with a camera of
  its own that stands where the real one does with twice its field of view (at most 140°), so what lies beside
  the view is loaded before it is turned to; its size culling keeps the real field of view. Loading everything
  instead (no camera for fragments) drew 18 M triangles at 28 ms a frame on an RTX 5070 Ti and was dropped.
  Measured on a scripted fly-around (orbit, fly-over, dive, a fast turn; each frame waiting for the GPU), against
  the forced update on every `rest`: frames over 50 ms 38 → 9, p99 of the orbit 46 → 21 ms and of the dive
  75 → 34 ms, about the same frame rate. A 360° turn in 3 s still pops in (52 % of the settled view drawn while
  turning, against 61 %).

- **Annotations are drawn in front of what they lie on** (user, same day: only some fills showed, looking straight
  at a sheet). The ostskivor exporter puts a sheet's drawing on its own body's face (body −3..−1 mm, fills at
  −1 mm), and the fills were pushed BACK in depth, so the plate won in patches. They are pulled forward now:
  fills a little, lines more, text most (`annotation-view.js` `DEPTH`).

- **Annotations are drawn in chunks, cheaply, with a level of detail** (user, same day: model elements are fast,
  annotations are not; then "needs to be faster still"). The 154 MB Ostskiva facade drawings (33,727 annotations,
  3,958 texts, 855,000 line segments) drew 16,170 draw calls a frame against a model's 45. Now (`annotation-view.js`):
  - annotations go into chunks by place and SIZE: the cell of their box's middle on a grid as coarse as they are
    big (`CELL` 16 m, 32 m, ...), so a crop frame round a sheet no longer swells a detail's chunk and it is culled;
  - a chunk draws in few calls: one mesh for its fills, one line object per line width, one mesh per atlas page of
    text, colours in the vertices, materials shared;
  - lines are plain GL lines until wider than `FAT_PIXELS` on screen; three's fat lines (a quad a segment) are built
    only for chunks seen that close. All 855,000 fat was most of the cost;
  - `LOD` by the drawing's scale on screen: lines from 8 px a metre, text once a line of it is 4 px high, nothing
    for a chunk under 2 px. By the chunk's size, big chunks drew fine lines from far; by the size of what is in
    it, a readable sheet lost its hatching.
  Measured headless (SwiftShader), the published S2 model with three of the drawing files: 1.0 s and 417 draw calls a
  frame at a fit (the model alone 0.6 s and 128), against 12.8 s at the start. Opening an IFC is the conversion.
- **A sheet's drawing goes with the sheet.** The reader records each annotation's `host`, the element that
  aggregates (or nests) it - an ostskiva's sheet - and the cache format is `annotations-3`. Isolera, the filter,
  Dölj and showOnlyGuids hide the drawing of every element they hide: the chunks holding it are drawn again without it.
- **Ink, as a PDF viewer replaces a document's colours** (user, same day: text black instead of white; white lines
  too). `annotationInk` / `setAnnotationInk(colour)` draws every label and the black, white and grey lines in one
  colour; coloured lines and fills keep theirs. "auto" (the default) is the file's colours on the theme.

- **Line weights everywhere, right at any angle, and the drawings inside the view** (user, same day, as done in
  thin-ifc's studio viewer):
  - a line whose IfcCurveStyle gives no CurveWidth (a filled region's boundary and hatching), or that has no
    style, is drawn `DEFAULT_WIDTH` = 0.018 m wide in the model, a 0.18 mm pen at 1:100 (the converter's
    fallback pen), not as a 1-pixel hairline;
  - a fat line's width on screen is worked out per vertex in the shader from its own depth, 1..24 px; one width
    per object from its middle was only right looking straight at the drawing;
  - the fit and the near and far planes take the drawings' box with the elements' (`annotations.box()`): with
    few elements, text and lines beyond the elements' box were cut off.

- **What a host needs to run its own viewers on this one** (user, same day: the project hub moves all its 3D
  viewers onto the library). `origin` fixes the world origin (MV-1: `[0, 0, 0]` makes the scene the IFC frame
  turned Y up, as the hub keeps its homes and BCF points); `isolate(guids, { ghost })` draws the rest see-through
  (MV-3; the button and every other path isolate plainly and clear the ghost); `onRender` / `requestRender`,
  `onCameraMove` / `onCameraRest` (MV-4, for a host's markers); `itemsOfGuids`, `pickAt`, `cutThrough`,
  `sectionBoxAround`, `clearSections` / `sectionCount`; the open's id on a selected item; and, marked advanced,
  `getFragmentsModel`, `renderer` and `controls`. An open with `keepView` shows the tools too (a host that
  places the camera opens everything that way).

- **Measuring** (MV-13; the hub's "Mät", which its viewers had): `setMeasureMode(on)`, then two clicks on the
  model give a length - a line drawn over the model and its value in metres beside it - and a `measure` event;
  Esc drops a half-made one, `clearMeasurements()` and a close take them away. Points only on surfaces, no snapping yet.

- **Cuts by id and a snapshot, for BCF** (the hub's BCF tab moves onto the library): `addCut({ normal, point })`
  puts a cut exactly where given - the side the normal points to is cut away, as a BCF clipping plane and
  That Open's Clipper have it - `getCuts()` reads them back by id, `removeCut(id)` takes one off; `capture()`
  draws a frame and reads it as a PNG in the same task.

Not done: StreamBIM's third, aerial mode.

## 29 · IfcSpatialZone is drawn, always

Decided 2026-12-03 (user, of a takt-zone model where only the slabs showed: "fix it", then "just turn it on straight
away. no setting ... always"). Fragments 3.4.8's importer draws only the classes on its own list, which has IFCSPACE
but not IFCSPATIALZONE, so zones were dropped geometry and all. `convertIfc` adds IFCSPATIALZONE to
`importer.classes.elements`, and `FORMAT` gained `+spatial-zones-1` so models cached without zones are converted
again. Unlike IfcSpace (BESLUT 11) there is no setting: zones are drawn for everyone,
and the filter's IfcSpatialZone row hides them like any other class.

## 30 · A quantity take-off in the Ritning table: BIP first, BIP's categories, dragged columns and coloured groups

**Asked for** (user, 2026-11-15): a QTO tool on Modellvisaren, as Solibri's information take-off: one or more IFCs
in, properties dragged into a list, the rows grouped; starting from Pset BIP, then BaseQuantities, and the
materials; and the element's BSABe (an AMA code) looked up on bipkoder.se so the material is grouped by BIP's
Kategori and Underkategori. Export to Excel/CSV, a set-up kept for reuse, groups coloured in 3D and a row lighting
its elements were asked for too.

**In the Ritning table, not a panel of its own.** First proposed as a panel docked in the Modell tab's view. The
Ritning table (24-26) already had most of it - several IFCs, the whole building or a class, grouping and sums,
materials, Excel/CSV, the mall, a row lighting its elements - and a second table would be a second copy of all of
it to keep in step. Chosen with the user: build the take-off into that table. What was added:

- **The sets a take-off starts from stand first** (rows.js `SET_ORDER`): BIP, bipkoder.se, BaseQuantities,
  Material, then the others by name, in the gear and in the table.
- **BIP's categories as columns** (sheet/bip.js, kind `bip`): Kategori, Underkategori, Disciplin, Typbeteckning,
  from BSABe; README *A quantity take-off* says how a code is looked up. The TypeID only picks among the types of
  the element's own code: tried against the test models, `SB05` (a steel beam, 27.E/34) is BIP's `SBxx` of
  Rumskomplettering (46.Z), so a TypeID matched across codes would call beams furniture.
- **BIP's list travels in the bundle** (`sheet/bip-data.json`, `tools/update-bip.mjs`), not fetched: the app is
  offline (5). It is read from the JSON bipkoder.se itself reads (its *Visa API*), and the file says the version.
- **Columns dragged** (table.js): the gear's list is a tree of the sets, docked at the table's left so the header
  stays in view (it was a popup over the header's right end, where a drop would land); a property is dragged by
  its grip onto the header or onto Gruppera, a header along the header, onto Gruppera or back to the list. HTML
  drag and drop, with a type of its own, so the page's drop of a workbook (Files) is not disturbed. The order is
  a new part of the kept layout (`order`); a layout without one, and a mall, keep the columns as given.
- **Färga** colours every innermost group (`groupColours`), the page drawing them under what is lit and checked
  (`setGuidColours` paints the later over the earlier). Innermost, because that is what a row of a take-off is.

**Not built:** the BIP columns in a mall (no IFC holds them, and the quantity pipeline reads the mall as IfcCSV
paths); a colour column in the export; colours chosen by hand.

## 31 · Grouping merges rows, from an icon in each header

**Asked (2026-11-16):** no *Gruppera* bar; an icon in every column's header to group on it, and grouping that
merges the rows with the same value into one, the other columns showing all their values in one cell and the
quantities summed, as Solibri's take-off does.

**Decided.** The icon toggles the column in the grouping; several make a row one combination of their values,
a flat list (rows.js `mergedList` over the innermost groups), not a tree of headings. A merged row shows, per
column, the sum where the table sums the column (summedColumns: lengths, areas, volumes, the count) and else the
distinct values (`distinctOf`), the first four and how many more. That is the export's rule for a grouped table
(ifccsv.js designOf: SUM and CONCAT), so what is seen is what is written. The grouping is kept as before
(`groupBy` in the layout), so malls, Färga and the export are unchanged. *Färga*, the search and the gear moved
into the table pane's bar (`toolbar`); *Fäll ut alla*/*Fäll ihop alla* went with the bar.

**Not done.** A value written as text with its unit (`163.91 kg`) is not a number, so it is listed, not summed.

## 32 · Grid lines (IfcGrid): read from the axes by the schema, placed by web-ifc, on in the app and off in the library

**Asked (2026-12-16):** the model's grid lines (rutnät) in the app and in the embeddable viewer, each axis with its
name at both ends, an on/off switch, and above all the right IFC structure.

**What That Open has, and why it is not the reader.** `@thatopen/fragments` reads grids itself (since
`feat: implement grids`, 2025-11; in 3.4.3, the portals' baker, and in our 3.4.8): its importer's `GridReader` stores
each IfcGrid in the .frag as a `ThatOpenGrid` item (JSON: `transform` into the viewer's frame, coordination included,
and per axis `tag` and `curve` in the grid's metres), keeps the IfcGrid itself as an `IFCGRID` item, and
`FragmentsModel.getGrids()` draws them. But in 3.4.8 (and 3.6.2, the latest, read 2026-12-16) it keeps only
IfcPolyline and point-list IfcIndexedPolyCurve axes: IfcTrimmedCurve (Revit's arcs and trimmed lines), IfcCircle and
IfcLine are left out (`unsupportedAxes`), IfcIndexedPolyCurve arc segments are drawn straight, SameSense is ignored, a
grid placed by an IfcAxis2Placement2D throws and is lost whole, a grid with no ObjectPlacement goes to the identity,
and `getGrids()`'s dispose throws on a model with grids (engine_fragment #364, fixed in 3.6.x). So **our reader is
the source** (`src/grids.js` `readGrids`, from the importer's own web-ifc model in the annotations' Dispose hook,
BESLUT 16, carried in the cache entry as `annotations.grids`), and fragments' stored items are its **detector and
fallback** (below). Not upgraded for this: the upgrade to 3.6.2 was not needed by anything here.

**Old cache entries: no mass reconversion.** An entry made before the grids were read has no `grids` part. Its .frag
says whether that matters (`model.storedGrids()`, the IFCGRID and ThatOpenGrid items; every entry the cache can load
is from the same fragments version, `FORMAT` carries it): no grid items, no grid, nothing to do; grid items and the
IFC at hand (the app, a host with a url or a reader), that one model is converted again; grid items and no IFC, the straight axes fragments stored are drawn (`gridsFromStored`) and the
console says so and names what fragments left out, and how many grids it stored of how many there are.

**A .frag the host hands over is drawn from what it stores, never by converting the IFC (T21, 2026-12-16).** The
portals open server-built .frag files (bim-pipeline's frag-converter, fragments 3.4.3) with the IFC beside them as a
fallback for loading. 1.0.74 took "the IFC is at hand" as leave to convert it for grids: Operan's portal then
downloaded and converted a 259 MB IFC (26.5 s) for each gridded model, the very cost the server bakes to spare. Now a
`fragments` open (and that .frag kept in the cache as it came: an entry with no annotations part) draws its grids
from the .frag; the IFC is fetched for them only with `gridsFromIfc` (`open` or `createViewer`, default false). The
viewer's own cache entries keep the rule above. Canary `lib-grids-host-frag`: no request for the IFC, fresh or from
the cache; with `gridsFromIfc`, converted.

**What the fallback reads, per fragments version.** The `ThatOpenGrid` item's `curve` is flat numbers in the grid's
own metres, `transform` takes them into the viewer's frame with the coordination shift. How the numbers make points
depends on the writer (read from the packed npm builds of 3.4.3 to 3.6.2, review T22 M1). The .frag's metadata names it
from 3.4.8 on (`version`); 3.4.3, 3.4.5, 3.4.6 and 3.4.7 stamp nothing (there is no 3.4.4):
- **3.4.8 to 3.6.2** (stamped): always x, y, z (a 2D point gets z 0); the data also has `guid` and `unsupportedAxes`.
- **3.4.5 to 3.4.7** (unstamped): also always x, y, z, with the same keys as 3.4.3 and no `unsupportedAxes`.
- **3.4.3**: each point's coordinates as the file has them: x, y for a 2D point (IfcGridAxis WR1, Dim = 2, and what
  Revit writes: IfcIndexedPolyCurve over an IfcCartesianPointList2D), x, y, z for a 3D one. 1.0.74 read every curve
  as triples, so a Revit grid from the server came out as one point an axis and was dropped without a word, while the
  # showed: the portals' bug (T21).
- **How the reader decides** (`grids.js` `pointLayout`, once per .frag, since one writer wrote every curve): a stamp
  from 3.4.8 to 3.6.2 → triples. No stamp: a curve count that is not a multiple of 3 cannot come from a triple writer,
  so it is 3.4.3, read curve by curve (even → pairs, else triples); every count a multiple of 3 with every third number
  0 (the z of a 2D point) → triples (3.4.5 to 3.4.7; a 3.4.3 .frag whose only axes are 3D 2-point polylines at z 0 reads the same either way); every count
  a multiple of 3 with some z not 0 → every grid refused, "cannot tell how fragments wrote its points", not
  guessed (the two cases it still gets wrong are below). A stamp newer than 3.6.2 is read as triples only when its numbers pass the same test, else refused. 1.0.75's
  first cut (a281e1c) took every unstamped .frag as 3.4.3, which drew every axis of a 3.4.7 bake 190 to 390 m off.
- All keep only IfcPolyline and IfcIndexedPolyCurve, through their points (Segments' arcs drawn straight). No writer
  before 3.4.8 records what it skipped, so for an unstamped .frag `gridReport()` says `complete: false` (with a
  `note`) and the console line ends "the list may be incomplete" (review T22 S1). In 3.4.3 a single untagged axis (or
  any trouble) also makes it store no grid at all for the model; 3.4.3 and 3.4.8 both take an inch written in millimetres as millimetres (the curve unscaled).
- **Limits, not knowable from the stored data:** a grid without an ObjectPlacement (fragments puts it at the
  identity), the axes an unstamped writer skipped, and a 3.4.3 .frag whose every curve count is a multiple of 3 with
  some z not 0 (refused, as above).
- **Drawn wrong, not refused** (both readings fit the numbers; review T26, both rare):
  - L1: a 3.4.3 .frag with no 2-point axis anywhere, every curve count a multiple of 6 and every third number 0
    (3-point axes with x2 = y3 = 0, say) reads as triples. Revit writes 2-point axes, whose 4 numbers force pairs.
  - L2: a 3D axis in a 3.4.3 .frag beside a 2D one reads as pairs (its 6 numbers as 3 wrong points, z 0 or not):
    the 2D axis's 4 numbers mark the .frag as 3.4.3, and every even count is then pairs. A 3D axis breaks
    IfcGridAxis WR1 (Dim = 2).
- **Never "a grid" with nothing drawn:** an axis that does not come out as two points is refused, a grid with no axis
  drawn is refused and not counted; `gridReport()` counts drawn `grids` and `axes`. With nothing drawn the model gets
  no #, and the report and console say why (canary: a 3.4.3 .frag that stored 0 of its 2 grids).
- Checked: `test/grids.test.mjs` compares every point of every axis of `grids-revit-ifc4.ifc` baked by 3.4.3 and by
  3.4.8 (one grid per storey, Revit's 2D curves, a 3D polyline) with the IFC path, to 1e-5 m, and the copies and the
  storey rule on that path; the canary does the same in the scene. No grid of a
model without one costs a conversion. **Grids off costs nothing** (review S2): while they are off (the library's
default) such an entry is put up as it is, with no grid work at all; turning them on (`setShowGrids`, the #) finds
out then, and converts the IFC again in the background, in the opens' queue, for the grids alone - the model on
screen stays - and re-caches it. With the # on the rail, its .frag's grid items are counted at once (no conversion),
so the # shows for a model that has a grid to turn on. Canary `lib-grids-cache-cases`, all four cases, the fallback's
axis against ours in the scene (2e-8 m), and grids off: no conversion until turned on.

**Copies of one grid count once.** Revit writes one grid per storey, every axis repeated (UK0040208: 11 x 23).
Grids with the same tags on the same lists and the same axes in plan within 1 mm (`gridCopies`) are one set: with no
level cut the lowest is drawn, at its own elevation; under a level cut (the Plan cut, a box's top: a clipping plane
facing down) the copy of the storey in view: the highest at least 1 mm BELOW the cut (`hiddenCopies`), never one the
cut clips away (review S1: a cut 3 cm under Level 1 had chosen Level 1 and showed no grid). Grids that are not
copies are all drawn. Decided by the orchestrator for the user (2026-12-16: "decide, do not ask").

**What the schema says and what is done** (IFC2X3, IFC4, IFC4X3_ADD2, checked against IfcOpenShell 0.8.5's
compiled schemas and WHERE rules; buildingSMART's pages refuse automated fetches):

- The geometry is the axes' (`IfcGridAxis.AxisCurve`, 2D in the grid's own xy-plane, WR1), placed by the grid's
  `ObjectPlacement`; the grid's own Representation (FootPrint, GeometricCurveSet) repeats them and is not read.
  Attributes are read by name: IfcGrid has 10 in IFC2X3, 11 in IFC4 (`PredefinedType`), and in IFC4X3 sits under
  IfcPositioningElement.
- The placement is required in all three (IFC2X3 `IfcGrid.WR41`, IFC4 `IfcGrid.HasPlacement`, IFC4X3
  `IfcPositioningElement.HasPlacement`): a grid without one is **refused**, not drawn at the origin. Only
  IfcLocalPlacement chains are followed, by web-ifc's own `GetWorldTransformMatrix` (the transform its geometry is
  placed with; it handles IfcAxis2Placement2D), then the length unit and web-ifc's coordination matrix exactly as for
  the annotations. A chain holding an IfcGridPlacement or an IfcLinearPlacement is refused (web-ifc itself logs
  "unexpected placement type" for IfcGridPlacement and places nothing by it).
- `SameSense = .F.` reverses the axis's points. Curves read: IfcPolyline, IfcIndexedPolyCurve (line and arc
  segments), IfcTrimmedCurve on an IfcLine or IfcCircle (by point or parameter as MasterRepresentation prefers,
  SenseAgreement honoured, circle parameters in the file's plane angle unit), a whole IfcCircle, IfcCompositeCurve,
  IfcOffsetCurve2D (positive Distance to the left of its basis, corners mitred). Others (IfcEllipse, B-splines, 3D
  offset curves) are refused per axis, with the reason, in the console and in `gridReport()` / the `grids` event.
- IfcLine is unbounded. It is drawn over the span of the grid's other axes projected on it, plus a tenth at each end;
  with no bounded axis in its grid it is refused.
- IfcMapConversion and the context's WorldCoordinateSystem / TrueNorth are not applied, as web-ifc does not apply
  them to the geometry: grid and model stay together, also beside another model. Checked on the reviewer's t2, whose
  WCS is at (500, 200) m: web-ifc's columns stand at the positions without it, and so do the grids.
- Containment (IfcRelContainedInSpatialStructure) is reported, not used for position. Revit 2027 (IFC4X3) writes one
  grid per storey, placed relative to the building: those copies are drawn once (above).

**Checked**: `test/grids.test.mjs` on three hand-made files (IFC2X3 mm, IFC4 m and degrees, IFC4X3 feet), each axis's
end points written out by hand, and web-ifc's own column meshes standing on the drawn intersections with and
without COORDINATE_TO_ORIGIN; on the reviewer's four (`test/fixtures/grids-review`, each with its `expected.json`:
a 4-level chain turned 135°, SameSense, a missing tag, a radial grid in degrees, an unbounded IfcLine, an
IfcVector magnitude, an offset curve, a non-identity WCS, feet with one grid per storey, a triangular W family, a
grid with no placement, a 2D absolute placement, a full ring); fragments' stored axes against ours where both read
them; `node viewer/tools/grids.mjs <ifc>` matched IfcOpenShell's placement on all 506 axis end points of a real Revit
model to 0.4 µm.

**Arcs** are cut into chords no further than 2 mm from the true curve (`ARC_SAG_M`), and never fewer than 64 a full
circle (review N1: 64 alone sagged 1.8 cm at r = 15 m). **Units**: a conversion-based unit's factor is taken in
its UnitComponent, prefix included (review N4, shared with the annotations: an inch written as 25.4 MILLI METRE is
0.0254 m), which is how web-ifc places the geometry (checked: such a column at 100 in stood at 2.54 m).
**Composite axes**: IfcCompositeCurve segments in order, each by its SameSense; an IFC4X3 IfcCurveSegment (a placed
stretch of its parent) is refused with that reason, not drawn from its ParentCurve (review N5). **Console**:
fragments' own grid reader warns about every axis it cannot draw on each conversion; those lines are held back in
the conversion and summed up in one of ours (review N3).

**Shown**: every axis as a teal chain line (readable on both backgrounds; black would follow the theme's inversion
and blue is the selection's), its tag bold in a circle just past each end, lying level and reading along world X (an end that another tagged
axis shares, a radial grid's centre, is left untagged: review N2), drawn by the
annotations' own drawing (`gridsToViewer` -> `drawAnnotations`) and never asked by a click (no hit), so picking,
measuring and snapping are untouched. A grid follows its model (hidden, closed) and the section cut (global clipping
planes).

**On and off**: the app passes `grids: "on"`: the rail's # is lit and shows only while an open model has a grid, and
a person's own on or off is kept (localStorage `mv-grids`) like the i's. The library's default is `false`, no #
and nothing drawn, so a portal that upgrades gets nothing new unasked; `grids: true | "on"` and `setShowGrids(on)`
turn them on.

**Not done.** IfcGridPlacement and IfcLinearPlacement are refused rather than computed. A bare `.frag` (no IFC, no
section of ours) shows only fragments' straight axes, and a grid fragments put at the identity for want of a
placement cannot be told from the stored data.

## 33 · IfcSpace is drawn solid, and cut solid

Decided 2026-12-17 (user: "all the spaces for now are solid objects, so I can cut through them and they stay
solid"). Fragments 3.4.8's importer writes every opaque IfcSpace at alpha 0.5 into the .frag
(`geometryProcessSettings.forceTransparentSpaces`, on by default), and the section cap (BESLUT 9, `engine/caps.js`)
leaves translucent materials alone, so a cut room was an empty shell: on the Operan rooms model (1507 spaces) a Plan
cut capped 0 materials. `convertIfc` turns the flag off (`solidSpaces`): a space keeps the IFC's colour at the IFC's
own opacity - a space styled see-through stays so - and a cut fills it. Rendered on that model before and after.
`FORMAT` gained `+solid-spaces-1`, so models cached with see-through spaces are converted again. Whether spaces are
shown at all is still BESLUT 11. No see-through toggle: the alpha is written at conversion, so one would mean
converting again or painting over every space.

**Not done.** A `.frag` the viewer did not convert (a host's, a server's) carries whatever its writer chose; one made
with fragments' default still has its spaces at alpha 0.5, and they are not capped.
