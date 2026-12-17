# Modellvisaren

A simple IFC viewer for Windows. Open an `.ifc`, orbit, pan and zoom around it or look around inside it, click an element, and its
properties appear in a native pane beside the model: the attributes, the property sets, the quantity sets and
the property sets of its type. Laser scans open beside the models: E57 point clouds of hundreds of millions of
points, streamed so the view stays smooth ([below](#point-clouds)).

A second tab, *QTO* (quantity take-off; *Ritning* until 1.0.70), puts a sheet PDF exported from Revit beside the model and a table of its elements,
joined by the Revit ElementId ([below](#the-ritning-tab)). The table is written out as Excel or CSV as it is set
up there, in IfcCSV's terms, and so is its mall: a template that says the same set-up without the values, in the
layout the quantity pipeline's own templates have, from which a pipeline makes the table again from an IFC file.

It is a WinUI 3 app (Windows App SDK 1.8, packaged as MSIX) with the model view in a WebView2. The view is
[That Open Engine](https://github.com/ThatOpen) (`@thatopen/components`, `@thatopen/fragments`) on three.js,
reading the IFC with web-ifc (WebAssembly). The same shell, build and deployment as the sister apps
Koordinatverktyget and Taggverktyget. The decisions behind it are in [`docs/BESLUT.md`](docs/BESLUT.md).

**Offline.** Models never leave the machine. The page is served by the app itself, from files inside the
package, and has nothing to fetch from anywhere. The only network call the app makes is the update check
against GitHub (below).

## Using it

| To | Do |
|---|---|
| Open a model or a scan | the *Öppna* button (several files at once), drag `.ifc` and `.e57` files onto the window, or double-click one in Explorer (the app registers both file types) |
| Lay in a drawing | *Öppna* or drag a `.dwg` or `.dxf` onto the window: its model space is drawn in the 3D view by its own coordinates, as a scan is (below) |
| Add another model | *Lägg till* (the open button says so once a model is in the view), or drag in the next one: it is added beside the ones already in the view |
| Orbit / pan / zoom | left drag / middle or right drag / wheel |
| Look around a room (*Titta runt*) | `G`, or the globe button on the rail, top right. The globe is lit in orbit (the default) and goes dark in *Titta runt*; `G` again or the button goes back to orbit. A drag turns the camera where it stands, the wheel moves it toward the cursor and back, right or middle drag pans. Switching moves nothing: back in orbit the camera turns about what is straight ahead. `F` fits and goes back to orbit. |
| See an element's properties | click it — attributes, property sets, quantity sets and type property sets show in the panel top left (below) |
| Clear the selection | `Esc`, wherever the focus is (the model, the pane or the bar) |
| Fit the model to the view | `F`, or the frame button on the rail, top right |
| Empty the viewer | *Stäng modell* — every model goes, also one that is still opening |
| Cut a section | the *Snitt* tool, bottom left of the view (below) |
| Filter on IFC class or property | the gear, at the top of the rail (below) |
| An element's properties | the panel top left, open from the start: a click on an element shows its GlobalId and attributes, then its property sets, each folded until clicked. A set left open stays open for the next element. The *i* at the bottom of the rail, or the panel's ×, closes it, and the *i* opens it again. A panel closed that way stays closed at the next start, until the *i* opens it. |
| See annotations (IfcAnnotation) | they are drawn as their text, lines and fills, in their styles; on and off as the class IfcAnnotation in the filter (below) |
| See the grid lines (IfcGrid) | drawn from the start when a model has them: each axis a teal chain line, its name in a circle at both ends, at the grid's own height. A grid repeated on every storey (as Revit writes it) is drawn once, at the lowest storey, and under a *Plan* cut at the storey in view. The *#* on the rail turns them off and on; it is there only while an open model has a grid, and a choice made with it is kept at the next start. They cannot be clicked, and the *Snitt* cuts them like the model. |
| Hide or show a whole model or point cloud; colour and size the points | the layers button (stacked sheets) on the rail, top right (below) |
| See a sheet beside the model | the *QTO* tab (below) |

**Several models side by side.** Every open adds a model to the view; only *Stäng modell* empties it. A file
that is already open is not opened twice, and several files dropped at once open one after another. Fragments
places each model after the first in the first one's coordinates, so the disciplines of one project line up
(Friedländers gata 20: A-400 and K-150, both from Revit, stand exactly on each other). Models made in
different coordinate systems land as far apart as those systems are: the R-510 model of the same project,
from Civil 3D in SWEREF 99, opens 6 400 km from A-400, which is in a local project system. IFC2X3 carries
no IfcMapConversion to bridge the two, and the viewer does not guess one. With several models open, the
properties panel names the file the element is from; a click picks the nearest element in any model.

**Spaces (IfcSpace) are hidden** unless *Inställningar → Visa rum (IfcSpace)* is on: a room is a solid box that
hides the building and takes the clicks meant for its walls. Hidden spaces cannot be clicked either. Ticking
IfcSpace in the filter shows them all the same, and a model of rooms only (nothing but IfcSpace on screen) shows
them without either. Shown, a space is **solid**, in the colour the IFC gives it (see-through only if the IFC styles
it so), and *Snitt* fills its cut face like any other solid.
**Zones (IfcSpatialZone)** - takt zones, fire compartments - are always drawn; untick the class in the
filter to hide them.

**The second open is fast.** Every conversion is kept in a cache (`LocalState\frag-cache`, at most 4 GB, the
least recently used models go first), keyed by the file's path, size and last write time and the fragments
version (and the format of the cache entry: the converted model with its annotations after it). The next open of the same, unchanged file loads the converted model instead of the IFC: the Operan A1
model (1.37 GB) in 10 s instead of 100 s, a 41 MB model in 2 s instead of 14 s. A changed file is converted
again. The cached models are about a sixth of their IFC (85 MB for the 1.37 GB file).

**Big models open, slowly the first time.** The Operan A1 model (1.37 GB, IFC2X3) opens in about 100 s on the
development machine the first time, and the progress line says *läser* (reading) and then *bearbetar*
(processing) with a percentage. The conversion runs in a background worker, so the window stays responsive while
it works. The ceiling is web-ifc's: it runs in 32-bit WebAssembly with 4 GB of memory. A model too big for that
is reported as too large; the worker is thrown away and the app carries on.

### How it looks

The light comes from the sky and from just beside the camera wherever it is, so faces turned to you are lighter
than those turned away. Elements are not outlined: the edge pen went in 1.0.17 (docs/BESLUT.md 21). There is no
grid: the app's own background is the ground. The view is drawn ON DEMAND - only when something changes, never
while it stands still - so an open model costs nothing while you read its properties (docs/BESLUT.md 19).

### The filter

The gear at the top of the rail (top right) opens the filter beside it. A dot on the gear says a filter is on while
the panel is closed.

- **IFC-klasser** lists every IFC class that has drawn elements, with how many, across all the models open.
  Untick a class to hide it; *Alla* / *Inga* switch them all. IfcSpace starts as *Inställningar → Visa rum* says
  (unticked while that is off, unless the models are rooms only); tick it to show the spaces anyway.
- **Egenskap** narrows one class, or *Alla synliga klasser*, by a property. Choose the class, then the property:
  the element's attributes (Name, ObjectType, Tag …) and every property and quantity in its own sets and its
  type's, grouped by set; where an instance and its type both carry a set of the same name the instance's value
  counts. The values are listed with how many elements take each, the commonest first (at most 500), and
  *(saknas)* for elements that do not have the property. Tick the values to show; the elements of the class
  with any other value are hidden. Classes outside the chosen scope are not touched.
- *Återställ* shows everything again; *Stäng modell* clears the filter. `Esc` closes the panel.

A property is read when a class is chosen, not when the model opens: the 763 walls of a 39 MB model in 0.5 s,
all 5 748 of its elements in 3.5 s. A hidden element cannot be clicked, and a selected one that is filtered
away is let go.

### Annotations

An IfcAnnotation is drawn as the standard means it: the text of its `IfcTextLiteral`s, lying in the plane its
placement gives (plan text flat, elevation text upright), its curves as lines and its fill areas filled, each as
its presentation styles say. `IfcCurveStyle` gives a line its colour, its width (a length in the model, so it is
as wide as on the drawing at the zoom shown, never thinner than a pixel) and its dashes (`IfcCurveStyleFont`);
`IfcFillAreaStyle` fills an `IfcAnnotationFillArea` (holes kept) in its colour and draws its
`IfcFillAreaStyleHatching` lines clipped to it; `IfcTextStyle` gives a text its colour, font, weight, slant and
size (one line's height: the font size, else the extent's, else 0.25 m). What no style is given for is orange.
On the dark theme black and white of the file change places, as in a CAD program. Read: text literals with or
without extent, polylines, indexed poly curves (line and arc segments), composite curves, circles and trimmed
lines and arcs, curve and geometric sets, and fill areas; anything else is left out. A click on a text or a
line selects the annotation: its attributes and property sets, and its text, show in the pane. In the filter it
is the class IfcAnnotation, on or off as a whole (a property filter does not narrow the drawn texts).

Fragments alone shows none of this: it keeps only what web-ifc turns into triangles, and text and lines have
none. The page reads them itself while the model converts (docs/BESLUT.md 16). Measured on Taggverktyget's tag
IFC (244 MB, 409 annotations at their elements): all 409 drawn, each leader starting on its element's box.

### The section tool

One cut at a time, or several faces with **+** (below). *Plan* cuts horizontally and keeps what is below, as a plan drawing does. *Klicka yta* (pick face) waits for a click on any face in the model and lays the
cut in that face, turned toward you, so what is in front of the face is cut away — click a façade and drag
into the building. The cut is drawn in the model as the outline of a plane with a double arrow through it: grab
the arrow and drag it back and forth to move the cut (the slider follows). The arrow keeps its size on screen
as you zoom in, and never gets bigger than a tenth of the model as you zoom out. The slider moves the cut too, ⇅ keeps the other side, pressing the active button again turns
the cut off, and `Esc` cancels a *Klicka yta* that is still waiting for its click. A click on the model while
a cut is on picks what is visible, never what is cut away.

Several faces at once: while a *Klicka yta* cut is on, a **+** shows beside it. Press it and click another face:
that face gets a cut of its own and the one before stays where it was, so what is in front of any of the faces
is cut away (two façades, a façade and a slab). The arrow and the slider move the newest cut; the **+** shows how
many cuts are on. `Esc` (or a click on nothing) after **+** adds nothing; *Klicka yta* pressed again, *Plan* or
*Box* takes every cut off.

Whatever the cut goes through is drawn filled, in a darker shade of the element's own colour, so a cut wall,
slab or insulation layer reads as solid material rather than an empty shell. Only the material is filled: a
pipe cut across shows its wall and an open bore. Translucent elements (glazing) are not filled.

The slider has no metre reading on purpose: the loader moves the model to the origin, so a number there would
be the viewer's own frame rather than the project's levels.

### Point clouds

An E57 (`.e57`, ASTM E2807: Leica, Faro, Trimble, NavVis, CloudCompare and the rest export it) opens like a model:
*Öppna*, a drop or a double-click, beside the IFCs and other scans. A scan is placed by its own coordinates, as a
second IFC is: with an IFC open, in that model's coordinates; scans of the same project stand on each other and
on the model (the eight scans of Fresenius Kabi Hus 22, placed for A-40.ifc: every floor within 2.5 cm of its
level). Nothing bridges two coordinate systems.

**The first open builds the scan into a file of its own**, an octree with levels of detail, kept in
`LocalState\pointcloud-cache\` (12 bytes a point: a 7 GB E57 gives 4.5 GB). The bar says *läser punktmolnet* and
then *bygger punktmolnet*; after the first pass a preview (1.5 million of its points) is on screen, and the whole
scan takes its place when it is built. Several scans build one after another, the smallest first, while the view
stays in use. Measured on the development machine (Release): 378 million points in 32 to 44 s; the eight scans of Hus 22
(1.27 billion points, 23.5 GB) one after another in 139 s. The next open of an unchanged file takes seconds. *Inställningar
→ Punktmoln* shows the cache's size and empties it; when a build needs room on the disk the oldest scans go first,
never one that is open.

**Only what is seen is drawn.** The points are read from the cache as the camera asks for them, the largest on
screen first, up to a budget of points that keeps the frames coming: lower while the camera moves, more when it
stops. Measured in the app with all eight scans and the IFC open (1 900 × 1 280 view): 10 million points drawn
while orbiting, a frame every 4.7 ms (the 240 Hz display's own pace), the longest gap 10 ms. A point's size follows
how dense the scan is where it lies, so there are no holes close up and no blobs far off.

The layers button on the rail (stacked sheets, shown once a model or a scan is open) opens the *Lager* panel:
each IFC model under *Modeller* and each scan under *Punktmoln*, shown or hidden with its checkbox, and for the
scans the colour by *Auto* (the scanner's colour where a point has one, its intensity elsewhere), *Färg*,
*Intensitet* or *Höjd*, and the point size. A model hidden there is hidden whole: it is not picked, *Fit* leaves it
out, and the filter does not bring it back. The
section tool cuts the points as it cuts the model, and a click on a point shows its file and its coordinates
(the scan's own, metres) in the pane; *Klicka yta* works on a scan's surface too.

### DWG and DXF

A `.dwg` or `.dxf` opens beside the models and scans: its MODEL SPACE, read by the app with ACadSharp
(`app/Services/Drawings/DrawingReader.cs`) and drawn by the same renderer as IfcAnnotation - lines in their
colours and line types (as hairlines, one pixel wide at any zoom, as CAD shows model space), text, solid fills and hatch patterns, blocks, attributes and dimensions; layers that are
off or frozen are left out. It is placed by its own coordinates, in metres from `$INSUNITS` (a unitless drawing is
taken as millimetres), the way a scan is: in the first IFC's coordinates when one is open. A plan in SWEREF and a
model in a local system land far apart; nothing bridges them. A click on a line or a text shows its type, layer,
block and handle. It is shown and hidden in the *Lager* panel under *Modeller*. Text is drawn as CAD and a print
draw it: its height is the capitals', it stands on its baseline, at every zoom, stretched by its width factor, and
its edges stay sharp however far you zoom in (each character is drawn from a distance field of its glyph, made in
the viewer from the installed font: nothing is fetched); an
MTEXT takes the colour, height and width its inline format (`\C`, `\c`, `\H`, `\W`) gives its first character. The
font is the one the text style names when Windows has it, else Segoe UI. Not read: paper space, xrefs, MLEADER, points, 3D
solids, raster images (a logo in a namnruta). Measured: the Operan A-40 plans (2-11 MB DWG) read in 0.4-1.3 s.

### The DWG tab

*DWG* in the menu shows a DWG or DXF flat, from above, as a CAD program does: *Öppna* or drag one in (several lie
on each other in their own coordinates). Drag to pan, the wheel zooms at the cursor, `F` or a double-click shows
the visible drawings. The panel at the right of the drawing lists, under *Ritningar*, each open drawing with how many
objects it holds: tick one off and the whole drawing goes, whatever its layers say (it is not fitted to or clicked on
while off, and its layers keep their ticks for when it comes back), and its ✕ closes that drawing alone. Under
*Lager* are the layers of all the drawings, merged by name (one tick switches a layer in every drawing that has it),
with how many objects each holds in the drawings shown: tick them off and on, *Alla* / *Inga*, or search. A layer
only hidden drawings have is greyed, and with several drawings open a layer's tooltip says which drawings it is in
and how many objects in each. A click on a line or a text shows its type, layer, block and handle in the
pane. The moon button at the top left switches the background between dark and white (the file's black and white
lines follow), and the choice is kept for next time. It is its own page (`drawing.html`, `src/drawing-page.js`): no IFC engine is loaded for it.

## The QTO tab

A table beside the model, and a sheet beside both. Open an IFC and choose an IFC class: its elements are shown
alone in the model and listed in a table. Open a sheet PDF exported from the same Revit file as well, and the
elements the sheet draws are outlined on it, the three in step.

**The sheet is optional, and so is each view.** At the right end of the bar are three switches, *Ritning*,
*3D* and *Tabell*: each closes or opens its view, and the others take its room (one always stays). With a sheet
open, the list in the bar chooses what is shown: one of the sheets, or *3D-modell (hela modellen)* - no sheet,
and the table and the model hold every element of the class in the whole model, not only what one sheet shows.

**Several models and several sheets are open together.** The table and the model are of all the open IFCs. An
element that two of them hold (two exports of one Revit model) is one row, and a *Modell* column says which file
or files a row is from. One sheet is shown at a time; each is fitted to the model when it is chosen.

**The whole building is a table too, and it is what the tab starts with.** *Hela byggnaden*, first in the class
list, is every element of every class at once, and with a model open the table is never of nothing: it shows
what was last chosen, or the whole building. the model shows all of it, and each row says which class it is of (*Klass*). The table starts
out grouped on the class - the building at a glance, a row a class with how many - and with the columns at
least half of the elements have a value in; the others are under the gear, and the bar says how many are shown
(*14 av 98 kolumner*). And every table says where an element stands: *Våning*, the name of its storey, from the
IFC's own structure (what stands in a room, or is a part of a stair, has the room's or the stair's storey), and
*Byggnad* where the open models hold more than one building. They are grouped on as any column is: the
building, the storey, the class, the type. Rooms are rows of the whole building too, but the model draws them
only when IfcSpace itself is chosen: they would hide the building.

| To | Do |
|---|---|
| Open sheets and models | *Öppna ritning* and *Öppna IFC* (several files at once work, and more can be added: *Lägg till …*), or drag `.pdf` and `.ifc` files onto the page. They are opened again the next time the app starts, as they were left. |
| Choose the sheet, or the whole model | the list in the bar: every open sheet, and *3D-modell (hela modellen)* for no sheet |
| Close or open a view | the switches *Ritning*, *3D* and *Tabell* at the right end of the bar |
| Choose what to look at | the list above the table: *Hela byggnaden* first (every class at once), then every IFC class the open models have elements of, with how many (walls, doors, coverings, rooms, anything) |
| See only what is on the sheet | *Bara … på ritningen* (on by default, there while a sheet is chosen). Off, the table and the model hold every element of the class. |
| Find an element | click it on the sheet, in the model or in the table: it is lit amber in all three, and the other two bring it into view |
| Light everything with the same value | click a cell: every row with that value in that column is lit (Alt+click: that row only, Ctrl+click: add or remove a row). *Rensa* or `Esc` lets go. |
| Group and sum (a take-off) | the icon at the left of a column's header: the rows with the same value merge into one, as in Solibri's take-off. Click more headers' icons to merge on the combination (a small number says the order); click a lit icon to stop. In a merged row a length, area, volume or count is summed, and any other column lists every value its elements have in one cell (the first four, then how many more; all of them in its hover), as the export writes a grouped table. Its chevron, or a double-click, folds out its elements; a click lights them. |
| Sort, search, choose columns | a click on a column header; the search box; the gear. A few columns are widened to fill the table's width; more than it holds, and it scrolls sideways. |
| Set up a take-off by dragging | the gear opens the properties at the table's left, set by set: *BIP* first, then *bipkoder.se*, *BaseQuantities* and *Material*, then the others. Drag a property by its grip (⠿) onto the header to put it there. Drag a header along the header to move it, or back to the properties to hide it. The order is kept with the rest of how the table is set up. (below) |
| Group by what an element is, from BIP | the columns *bipkoder.se · Kategori*, *Underkategori*, *Disciplin* and *Typbeteckning*, there wherever the elements have a *BIP · BSABe*. Group on them as on any column. (below) |
| Colour the groups in the model | *Färga*, in the table's bar, while the table is grouped: every merged row gets a colour of its own, in the model and at its start, as the rows of a take-off in Solibri. What is lit or checked is drawn over it. |
| Have the GlobalId, or how many, as a column | the gear: *Attribut GlobalId* and *Attribut Antal*. Every table has the two, and shows them when they are ticked. *Antal* is 1 on a row, and a group's row and *Totalt* say how many they hold. Written out, the table has them when it shows them (*Antal* under the heading `st`). |
| Write the table out, or its mall | *Exportera…* at the right end of the bar above the table: *Excel (.xlsx)*, *CSV (.csv)* or *Mall (.xlsx)* (below) |
| Format a column | the gear: the narrow **ƒ** field beside a column. `scale({{value}}, 0.001, 2)`, `upper({{value}})`, `round({{value}}, 0.01)` … (the list offers some): the cells are shown through it, and it is row 6 of the mall and goes into every export. Sorting, grouping and the search stay on the values themselves. |
| Use a set-up again, on any model | *Mall…*: open a `Template *.xlsx` (or a table exported from here). The table is set up as it says - its query, its columns, their grouping and formats - and it stays in the list above the table, under *Mallar*, for the next model and the next start. *Ta bort mall* takes it out again. (below) |
| Hide an element | the eye on its row or its group: it goes from the sheet and the model, and it is in no export (below) |
| See only what is lit, or cut a box around it | *Isolera* and *Box* in the model's *Snitt* bar. Light something first - a row, a group of the table, an element on the sheet or in the model - and *Isolera* draws that alone in the model until it is pressed again. While it is on, lighting another row, group or element on the sheet isolates that instead; a click in the model, or nothing lit, leaves it as it is; *Box* cuts the model to a box around it. With nothing lit both are off. |
| See a room in the building around it | Light a room (a row of *IfcSpace*, or a room's row in *Hela byggnaden*) and press *Box*. A room is not cut like other elements: it is drawn whole, see-through with dashed edges, and the building around it is drawn cut to the box - also where the table is of rooms alone. The box keeps its room when nothing is lit, and the table's own view is back when *Box* is pressed again. |
| Check elements off | the checkbox on a row or a group (Shift+click ranges). Checked elements are green on the sheet and in the model, and the checkmarks are kept between sessions. |
| Move on the sheet | drag to pan, wheel to zoom, double-click or *Hela bladet* for the whole sheet |

**The join is the Revit ElementId, and nothing is fitted.** Revit's PDF export writes everything an element
draws inside a mark that names its ElementId, and its IFC export writes the same number as the element's `Tag`.
So an element's outline on the sheet is what the sheet itself draws for it: its filled areas, or its lines when
it fills nothing. Both files must come from the same Revit model, or the numbers mean other elements.

- **A PDF without ids gives an empty table**, and the page says so: a sheet that was printed, or has been
  through Bluebeam, carries no marks. The export must be Revit's own (`Document.Export` with `PDFExportOptions`,
  or *Export → PDF*).
- **What the sheet does not draw is laid on it from the model, dashed.** A sheet draws far from everything
  that lies within it: a room without a fill, an undertak on a floor plan, a slab. Whatever the table lists,
  of any class, is put on the sheet when it lies within one of the sheet's plan views: the elements the sheet
  DOES draw say where the model lies on it (each plan view gets its scale, turn and offset from them, and the
  storey it shows), and the element's footprint, seen from above, goes through that. A solid outline is what
  the sheet draws; a dashed one comes from the model. How well the view fitted, and how many rows were laid
  in, is said when the pointer rests on the line above the sheet and on the count above the table.
  Measured on the SBUF sheet A-40-1-110-00 against A-40-V-02: the view fitted at 56.693 points a metre (1:50),
  not turned, ±0 cm over 500 elements; drawn by the sheet 131 of 729 walls, 390 of 2 109 coverings, 31 of 171
  doors and 0 of 304 rooms, and 53 rooms laid in from the model.
- **Only plan views are fitted.** A section, an elevation or a 3D view on the sheet does not agree with the
  model seen from above, gets no fit, and shows only what it draws. So does a view with fewer than eight
  elements the model knows. A footprint is the element seen from above, whole: not cut at the view's height.
  A class with more than 1 500 rows to lay in gets boxes for the rest.
- **A sheet's ids are one Revit file's.** With several IFCs open, the sheet's ElementIds are taken to mean
  only the models whose elements lie where the sheet draws them. A model of another Revit file (the structure
  beside the architecture) can hold the same numbers for other things: it is not joined by number, and its
  elements are laid in from the model like anything else the sheet does not draw.
- The first page of a PDF is the sheet. Several PDFs are several sheets, chosen in the list in the bar.
- *Stäng* closes every sheet and model; one file cannot be closed by itself.

The page reads the sheet with pdf.js, in the page: there is no engine beside the app (docs/BESLUT.md 2, 24).
Its own viewer is apart from the Modell tab's: a model open in one is not open in the other.

### A quantity take-off: BIP, BaseQuantities and Material

The table is a take-off as it stands: open the IFCs (several at once), choose *Hela byggnaden* or a class, drag
the properties the take-off needs onto the header, group on what it is to be summed by, and write it out. The
sets a take-off starts from stand first in the gear and in the table: the project's own *BIP*, then what BIP says
its codes mean (*bipkoder.se*), then *BaseQuantities* and *Material* (docs/BESLUT.md 27).

**What a BSABe code is, from BIP.** An element's *BIP · BSABe* (an AMA code: `27.D/34`) is looked up in BIP's
list of type designations (bipkoder.se, *Typbeteckningar*), and the table gets four columns from it:
*Kategori* (BIP's Huvudkategori: *Bärverk*), *Underkategori* (*Pelare, stål*), *Disciplin* (*Bygg*) and
*Typbeteckning* (the BIP type it matched: `PSxx`). How a code is looked up:

1. As it stands: `27.D/34` is *Bärverk › Pelare, stål*.
2. Without what follows its `/`, which is the material (`/34` steel, `/21` brick, `/11` concrete) and which BIP
   leaves out for most parts: `27.B/21` is *Bärverk › Innervägg, bärande*, `27.F/11` *Bärverk › Bjälklag*.

Where BIP lists several types for one code (`43.CB`: three kinds of inner wall), the element's *BIP · TypeID* picks
among them by BIP's syntax (`IV06` is `IVxx`, *Innervägg*). It never picks a type of another code: a TypeID is the
project's own name, and `SB05` for a steel beam is BIP's `SBxx` of *Rumskomplettering*. When it cannot pick, the
column says what they agree on and lists the rest (*Innervägg / Innervägg, väggskikt för installationer / Nät och
gallerväggar*), or *(flera)* for more than three; the table does not guess. A code BIP does not list (`45`) gets no
category. Measured on three test IFCs together (264 elements, 2026-11-15): 174 to one Underkategori, 44 to a
short list (36 inner walls `43.CB` and 8 ceilings `43.E` without a TypeID), 15 to *(flera)*, and 31 to none (no
code, or one BIP does not list).

**The list travels with the app.** The app is offline (docs/BESLUT.md 5): BIP's list is `viewer/src/sheet/bip-data.json`,
the 239 types that name a BSABe code, as of BIP 3.0.2 (packaged 2026-02-22). `node tools/update-bip.mjs` in
`viewer\` fetches it again from where bipkoder.se reads it; look at the diff and commit it.

**No IFC holds the BIP columns**, so the IfcCSV export writes them as it writes *Modell*: last, with their values,
under `BIP Kategori` and so on, and a *Mall* cannot ask for them. A table grouped on them keeps that grouping in
the app (it is kept with the table's set-up), but a mall made from it is grouped on its other columns only.

### The table as a file, and its mall

Set the table up as it is to be - the class, the columns shown (the gear), what it is grouped on - and
*Exportera…* writes it out that way. The app asks where to save the file, and says where it went; *Visa i mappen*
shows it.

| Choice | What it is |
|---|---|
| *Excel (.xlsx)* | the table with its values, and a second sheet, *Mall*, that is its mall. A grouped table's groups fold out in Excel as they do in the app (below). |
| *CSV (.csv)* | the table alone, as IfcCSV writes a CSV: comma between the cells, UTF-8. For other programs. A Swedish Excel does not open it right by double-click (the comma is its decimal sign): there, take the Excel file. |
| *Mall (.xlsx)* | `Template <class>.xlsx`: one sheet that says what the table is and holds **none of its values**. From it the table is made again from an IFC file. |

**The mall is a template in the layout the quantity pipeline's own templates have** (user, 2026-11-11: as
`Template 4401 Gipsväggar.xlsx` looks, without its StreamBIM link), so what reads those reads this. For walls
grouped on their type:

|   | A | B | C | D |
|---|---|---|---|---|
| **1** | IFC Query: | *IfcWall, query:class=IfcWall* | | |
| **2** | | | | |
| **3** | IFC Excel Table: | | | |
| **4** | *GROUP* | *MAX* | *SUM* | *COUNT* |
| **5** | **type.Name** | **BIP.Height** | **BIP.Area** | **st** |
| **6** | | | | |

- **B1 is the query**: which elements are rows, in IfcOpenShell's selector. `IfcDoor`, or
  `IfcWall, query:class=IfcWall` for a class the schema has classes under (`IfcWall` alone takes
  IfcWallStandardCase with it; the table is of one class). The whole building's query names its classes,
  `IfcCovering, IfcDoor, IfcSlab, IfcWall, …`: every element of any of them.
- **Row 5 names the columns**, each by its [IfcCSV](https://docs.ifcopenshell.org/ifccsv.html) attribute, the
  path to the value in the IFC file: `Name`, `type.Name`, `Pset_DoorCommon.FireRating`, `"Brand (BBR)".Klass`.
  It is the column's heading in the table too. *Klass*, *Våning* and *Byggnad* are IfcCSV's `class`,
  `storey.Name` and `building.Name`.
- **Row 4 says what each column is to a group.** `GROUP`, `SUM`, `MAX`, `CONCAT` and `COUNT` are what the app
  writes; `AVERAGE`, `MIN` and `VARIES` can be typed in. Excel offers the words in those cells.
- **Row 6 is a format** for the column's values: the one set in the gear (**ƒ**), or brought by a mall the table
  was set up from. Empty where a column has none.

What the app writes into it:

- **Grouped, a row is a group**, which is what the table shows with its groups closed: the columns it is grouped
  on (`GROUP`), then the other columns shown - `SUM` where the table sums (a length, an area, a volume), `MAX`
  for any other column of numbers, `CONCAT` (the group's values, each once) for the rest - and `COUNT`, how
  many the group holds, under the heading `st`, where the table shows its column *Antal*. A column of numbers
  that a whole group lacks is `CONCAT` and not `MAX`: IfcCSV's `MAX` stops on a group without a number.
- **Not grouped, a row is an element**: every column shown is `GROUP`. With the column *GlobalId* shown each
  element is a group of its own, and what reads the mall makes the table the app writes. **Without it the mall
  says something else than the table**: the app's own files stay a row an element, but what reads the mall
  makes one row of the elements that are alike in every column. For a mall of a table of elements, show the
  GlobalId.
- **Only the columns shown are written out** (user, 2026-11-11). Until 1.0.48 the GlobalId was added to every
  table of elements and the count to every grouped one, shown or not. Both are columns now, under the gear.
- **The rows are ordered by their cells from the left**: numbers by size, texts as people read them, a row
  without a value last. The template has no place for an order, so the table's own sort is not written out.
- **A number is a number and a text is a text, as the model holds them.** A littera `0101` is text and keeps its
  zero; a count of 101 is a number. Yes and no are `TRUE` and `FALSE`, and a value that is not there is an empty
  cell. The table on screen follows the same rule since 1.0.40.
- **A column in which every element has a value of its own** (a name, a Tag) is not in a grouped table or its
  mall: gathered, it would be every element's value in one cell. It stays where every group is a single
  element, and in a table that is not grouped. A `CONCAT` cell that still outgrows Excel's 32 767 characters
  is cut there in the workbook (the CSV has it whole).

**What the eye has put out is not written out.** A row or a whole group hidden with its eye is in no export:
not as a row, and not in its group's sum or count. The mall says so in its query, so the table made from it
leaves the same elements out:

| What is hidden | What the query says | Holds for |
|---|---|---|
| every row of a class, in *Hela byggnaden* | the class is not in the list of classes | any model |
| every row with one value of a column the table is grouped on (a type, a våning, a property) | that value is left out: `query:"type.Name" != "D9/21"`, `query:"storey.Name" != "Plan 11"`, `BIP.StoreyName != "Plan 10"`, `Name != "..."` | any model |
| any other row | its GlobalId is left out: `! 0UzbBx4f59PhCb2U_Q_csg` | that model alone |

A value is left out by name only where the query can be trusted with it: text, and not text that reads as a
number or as yes and no (`!= "TRUE"` does not leave out a property that is true), nor one with a quote in it,
nor the group of elements without a value. Those rows go by GlobalId. So to make a mall that fits every model,
group on what tells the elements apart and hide whole groups. A query that would not fit a cell of Excel
(32 767 characters, some 1 300 rows hidden one by one) is no mall: *Mall* says so, and the Excel file is then
written without its *Mall* sheet.

**In the Excel file a grouped table folds out.** Each group is a row in bold, as before, and under it are its
elements, closed to begin with: the **+** in Excel's margin opens one group, the **1** and **2** at the top
left all of them. An element's row has its own value in every column of the group's (and 1 where the group
counts), and after those the columns shown that a group cannot show - *Name*, *Tag*, the *GlobalId*, whatever
each element has its own of. A sheet that folds has no filter arrows in its heading: sorted through them, a group
and its elements come apart. A program that reads the sheet meets both kinds of row; the rows that are not
folded in (outline level 0) are the table of groups. The CSV is that table alone, and so is the table
`tools\table_from_mall.py` makes.

**The mall goes into a pipeline.** The quantity pipeline's own script finds a mall by `Template ` in its name
and reads B1 and rows 4 to 6. `tools\table_from_mall.py` reads the same cells, fetches the values from an IFC
file with IfcCSV, and writes the table:

```
pip install ifcopenshell ifccsv openpyxl
python tools\table_from_mall.py "Template IfcDoor.xlsx" modell.ifc
python tools\table_from_mall.py mallar modell.ifc
```

The table is written beside the mall under the mall's name without `Template ` (`IfcDoor.xlsx`), which is where
the pipeline puts its tables: the table, and after it the mall it was made from. A third argument says
otherwise: an `.xlsx`, a `.csv` (the table alone) or a folder. Given a folder in place of a mall, the script
makes every `Template *.xlsx` in it. A table written with its values carries its mall as its second sheet, and
the script takes that as a mall too.

The sheet can be changed in Excel before it is used - another query, a column more or less, another type, a
format - and the script follows what it says:

| In row 6 | Gives |
|---|---|
| `scale({{value}}, 0.001, 1)` | the number times 0.001, to one decimal (millimetres as metres); still a number |
| `upper({{value}})`, `round({{value}}, 2)` ... | anything IfcCSV's format language takes; a text |
| anything else with `{{value}}` in it | the value put there, as text (a web address) |

- **The table the script makes is the table the app writes**: the same rows in the same order, and as CSV the
  same file byte for byte. `tools\check_ifccsv.py` holds the two to one another. Last run 2026-11-11 (IfcCSV
  0.9.0) on the SBUF models: 18 set-ups of the tables of A-40-V-02 as IFC2x3 and 10 of it as IFC4, a row an
  element and grouped on one and two columns, and the whole building four ways in each: every CSV the same
  bytes, every workbook the same cells in the same order - the class, the storey, the type and the materials
  of each of 6 052 elements among them; and 74 awkward set and property names each read back right by IfcCSV.
- **What the IFC holds about an element is read** (from 1.0.45), whatever kind it is: a type of any class (an
  IFC2x3 door's and window's is an IfcDoorStyle, an IfcWindowStyle, which the viewer's importer passes over by
  itself: 369 elements of the SBUF file had no *Typ* until then), a property of any kind (a choice from a list,
  a list, a range), the door and window lining and panel sets, and what the element is classified as, made of
  and grouped in. Those three are columns too: *Klassificering*, a system a column (`CoClass_KO`: *QQC Dörr*),
  *Material* (the materials' names, a layer set's layer by layer; IfcCSV's `materials.Name`) and *Grupp*. A
  classification system a column is not something IfcCSV gives, so those columns are written last and are not
  in the mall. The same goes for a quantity made of others (IFC4: a wall's layers, each with its width): the
  table shows what it is made of, and IfcCSV has only a dump of its insides for it. A model opened before 1.0.45 is converted once more the next time it is opened.
- **The mall is read as the pipeline reads it.** The same check reads every mall with the pipeline script's own
  lines - the sheet the workbook opens on, B1, rows 4 to 6 across the sheet's whole width - and gets a type and
  a name for every column and nothing else. And the pipeline's own template runs through
  `table_from_mall.py` unchanged (2026-11-11, on a model made for it).
- **What is not held against the pipeline** is its own IfcCSV, a changed copy that was not at hand. `COUNT`,
  `scale` and its `Link` columns are that copy's words, and what they do here is how its template reads: how
  many; times the factor, to so many decimals; and for `Link`, as for any word that is no type, the value of the
  group's first element. Its script also hands on the last `SUM` column as a summary, which in IfcCSV is a last
  row with that column's total; this script writes no such row. Its template's query has a text in single quotes
  (`BIP.ContractID = '4401 Gipsväggar'`), which IfcOpenShell 0.9.0 does not read: this script tries such a query
  once more with double quotes, and says so. And its script puts the names on a command line as they are, so a
  name with a space in it - in IfcCSV's quotes, `"Brand (BBR)".Klass` - does not get through there;
  `table_from_mall.py` reads it right.
- **Grouping and order are the script's, with IfcCSV's meanings.** IfcCSV itself groups on a number as it is
  printed, so 1010.0 and 1009.9999999999957 - one door width in a Revit export - are two groups (three door
  widths came out as eight rows); it stops on a sort of a column that mixes numbers and missing values; and its
  `CONCAT` comes in another order every run. So the script takes the values from IfcCSV ungrouped, rounds every
  number to twelve digits as the app shows it, and groups and orders them by the rules the app's table follows.
  Where the groups are texts, IfcCSV's own grouping makes the same groups.
- **What the app's table and the one made from an IFC differ in.** The mall has no place to say it, so it is
  said here: the app lists the elements that are drawn, IfcCSV every element of the class (4 of 2 113
  IfcCovering in the SBUF model have no shape, and are a group of their own in the script's table). With several
  IFCs open the app's table has a *Modell* column, written last: no IFC says its own file name, so it is not in
  the mall, and the mall is run on each file. A property named `id` cannot be read by IfcCSV at all; it too is
  written last and is not in the mall. And a table held to a sheet (*Bara … på ritningen*) or to a search is
  those rows only; the mall is of every element of the class.
- **No Python in the app** (docs/BESLUT.md 2, 25): the page writes the files itself, the workbook and its zip
  included. The workbooks pass Microsoft's Open XML validator; they were not opened in Excel itself on the
  machine they were built on, which has none.

### A mall opened in the table

The other way round: **a mall sets the table up**, so that a table set up once - in the app, by hand in Excel,
or one of the quantity pipeline's own templates - is the same table on every model after it, and goes out again
as it came in. *Mall…* (beside *Exportera…*) opens a `Template *.xlsx`, or a table the app wrote (its *Mall*
sheet). It is read as `tools\table_from_mall.py` reads one: the sheet whose A1 is `IFC Query:` (else the one the
workbook opens on), the query in B1, and a type, a name and a format for each column in rows 4 to 6.

- **It is an entry of the list above the table**, under *Mallar*, named as the file is without `Template `, with
  how many elements of the classes its query asks for the open models have. The page keeps it (with the rest of
  its state), so it is there for the next model and the next start. A mall opened again under the same name takes
  the place of the one before. *Ta bort mall* takes the one on screen out of the list.
- **Its query chooses the rows.** IfcOpenShell's selector is read by the app itself (`viewer\src\sheet\selector.js`,
  a port of `ifcopenshell.util.selector` 0.9.0): classes with the classes under them, `query:class=IfcWall`, `!`,
  GlobalIds, `+` between lists, attributes, `type`, properties and quantities by name or by a pattern
  (`/Pset_.*Common/.FireRating`), `query:"storey.Name"` and other paths, `= != > >= < <= *=`, `NULL`, `TRUE`,
  `FALSE`, `/* comments */`. A text in single quotes, as the pipeline's templates write one, is read as the
  script reads it: once more with double quotes. The elements it chooses from are those the models draw.
- **What the table has nothing to go on for is refused, by name**, and the mall is not opened: the facets
  `material`, `classification`, `location`, `group` and `parent` (they compare what a row of the table does not
  hold - a material's category, the containers above an element, a group's GlobalId), and paths through
  `container`, `space`, `site`, `parent`, a placement and the like. A query the table only half followed would
  write out a table that is not the mall's.
- **Its columns are the table's**, in its order: each the model's own column of that IfcCSV path (`type.Name` is
  *Typ*, `Pset_WallCommon.FireRating` is that property), `COUNT` the table's *Antal* under the mall's heading,
  `GlobalId` its GlobalId. A path that is no column of the model's - a pattern, a value inside a value - is worked
  out for every row and is a column of its own, in the group *IfcCSV*. One the table cannot work out stays, empty,
  and the bar says so (*n av mallens kolumner kan inte läsas här*; the reason on hover): a mall loses no column by
  being used on a model that lacks it. The model's other columns are there, hidden, under the gear.
- **Grouped as it says**: on its `GROUP` columns where another column has a word of its own (`SUM`, `MAX`,
  `COUNT` …). `GROUP` in every column, or with the GlobalId among them, is a row an element - as the app writes
  such a table. Every column keeps its word (`AVERAGE`, `MIN`, `sum` in small letters, the pipeline's `Link`, none
  at all), its format and its place, and the export writes them back as they were.
- **It goes out as it came in.** *Exportera…* names the files by the mall (*Mall* is `Template <name>.xlsx`) and
  writes the mall's own query in B1, as it was written, and what the eye has put out added to every list of it (`! <GlobalId>`,
  or a value of a column grouped on, as for any table). Change the table - a column more, another grouping, a format -
  and the mall written out says so.

**Held to IfcOpenShell.** `tools\check_ifccsv.py` puts the port to the real one. Last run 2026-11-11 (IfcOpenShell
0.9.0.post1): 76 queries selected the same elements as `filter_elements` on a model made for it, and 192 path values
were those of `get_element_value`; on the SBUF model A-40-V-02, IFC2x3 and IFC4, 17 queries each selected the same
elements (171 doors, 140 of them not on Plan 11, 677 walls that are not external …), there from the elements as
IfcOpenShell reads them. Each of the 41 formats gave what the script's gives, value for value. And every mall
the app writes, one changed by hand and one as the pipeline writes them - 20 in all - opened in the app's table
gave the script's table from the IFC, the CSV byte for byte, and wrote a mall again that says what it said.

Where it parts from IfcOpenShell, and why:

- **A number is the table's, to twelve digits** (as every number of the table is): a width of 1009.9999999999957 is
  1010 to the table, so `Width >= 1010` takes that door, where IfcOpenShell does not. And every number is compared
  as a float: an integer property is `= 2.0` to the table, and to IfcOpenShell (which reads `2.0` as an int) never.
- **A pattern that matches several properties of one set takes them in the order of their names**, the order the
  table has them in; IfcOpenShell takes them in the model's. The same values; the first of them can differ.
- **A list of values in one property** (a choice of several) is one text to the table, its values joined by ", ";
  IfcOpenShell compares each.

## Building

Requires the .NET SDK (8 or 10) and Node on PATH.

```powershell
# the model view, built into app\Assets\viewer\ (and the library into viewer\dist\lib\)
cd viewer
npm ci && npm run build
cd ..

# the app
dotnet build app\Modellvisaren.csproj -c Debug -p:Platform=x64
```

`dotnet run --project tools\PointCloudCheck -c Release` checks the point cloud indexer
(`app\Services\PointClouds\`): E57s written by libE57Format (`tools\PointCloudCheck\fixtures\`, made by
`make_e57_fixtures.py`) must read back exactly, and the octrees built from them must be whole and the same every
time. `... -- scan <e57s>` reports what is in real files, `... -- build <e57> <out.mvpc>` indexes one with time and
memory. The release runs the first form. `node viewer\tools\cloud-bench.mjs` measures the frame intervals of a
scripted orbit in the dev copy (below).

`npm ci` (not `npm install`) so the versions are the ones in `viewer/package-lock.json`. `npm test` in
`viewer\` runs the viewer's tests; `npm run canary`, after a build, runs the built viewer in the installed Edge
on a test IFC and checks every That Open behaviour it leans on, each by name (the release runs both).

Everything the viewer asks of That Open is in `viewer\src\engine\`. Upgrading That Open is
`npm run upgrade-thatopen` in `viewer\`: it picks the versions, installs them, tests, builds and runs the
canary checks. [`viewer/UPGRADING.md`](viewer/UPGRADING.md) has how it chooses and what each check guards.

The app only runs packaged: the loose exe has no package identity. On a machine with developer mode
(Settings → System → For developers), register the Debug layout and start it from the Start menu:

```powershell
Add-AppxPackage -Register app\bin\x64\Debug\net8.0-windows10.0.26100.0\win-x64\AppxManifest.xml
```

**On a machine that has a release installed** the Debug layout cannot be registered: Windows refuses a loose
registration over a packaged install (`0x80073CFB`). `.\tools\dev_copy.ps1 -Start` registers the Debug build as
a second app instead, *Modellvisaren (dev)*, under an identity of its own (`Modellvisaren.Dev`): it runs beside
the release with its own data, and the release is neither closed nor replaced. Run it again after a change;
`-Remove` takes the copy away. `tools\dev_drive.ps1` drives the copy through UI Automation, answers its file
dialogs (and reads the name a save dialog suggests) and captures its own window, so a change can be tried
without taking the mouse, the keyboard or the foreground from whoever is at the machine. The page inside the copy is reached through the DevTools protocol:
`Set-MvPagePort` names a port a Debug build listens on (this machine only; a release has none), and
`node viewer\tools\dev-page.mjs` chooses, clicks and reads in the page through it.

`python tools\check_ifccsv.py` holds the QTO tab's export and `tools\table_from_mall.py` to one another and
to the real IfcCSV: the spellings of awkward names, the class queries, and the app's own code against the script
on a model it makes, every mall read the way the pipeline's own script reads a template; and with a model and an
exported table it compares the export with what the script makes from the model. It needs `pip install ifcopenshell ifccsv openpyxl` and node, and is run when IfcCSV has a new
version or `viewer\src\sheet\ifccsv.js`, `mall.js` or the script changes; the release does not run it.

### The bench

The built viewer can be run without the app, served the same way the app serves it:

```powershell
node viewer\harness.mjs path\to\model.ifc
```

It prints a URL (`http://127.0.0.1:5180/index.html?model=/model/<file>`); open it in a browser and the page
loads that model as if the app had told it to. What the page would send to the app is logged to the console
and kept in `window.bench.sent`; `window.bench.receive` plays the app's side. Build the viewer first — the bench
serves `app\Assets\viewer\`. It never ships.

A point cloud's cache file (`.mvpc`) among them opens as a point cloud (`bench.add("/model/<file>.mvpc")`).

It also prints the URL of the Ritning page (`sheet.html?model=…&sheet=…`), which keeps its state in the
browser's localStorage there. Without any file (`node viewer\harness.mjs`) open `http://127.0.0.1:5180/sheet.html`:
in a plain browser the page has its own *Öppna IFC…* (one or more files, added to those open), takes IFC files
dropped anywhere on it, and *Stäng* closes them all. The files are read in slices straight from disk, nothing is
uploaded. In the app none of this is on the page: the app opens the files.

In a plain browser the page is laid out as Solibri lays out a take-off: the model on top (the sheet beside it when
one is open), the picked element's properties at its right, and the table under them, with a splitter between
whose place is kept. Click an element in the model or a row of the table and the properties panel lists every
attribute and property of it, set by set in the table's order (BIP, bipkoder.se, BaseQuantities, Material, then
the rest), with a search. Drag a property onto the table's header (or anywhere on its rows: last) to make it a
column (the icon in its header then groups on it); a double-click adds it last. What is a column already is marked; a
property the table has no column for (the element is of another class than the table's) is dimmed, and a drop of
it says so. `?layout=app` gives the browser the app's side-by-side layout instead (the canary checks that).

## Releasing

Nothing runs on GitHub. A release is one command on the development machine, the same as for
Koordinatverktyget:

```powershell
.\packaging\new_release.ps1 -Version 1.0.0 -CreateCertificate   # the first release only (the source is at 0.1.0)
.\packaging\new_release.ps1                                     # patch bump: 1.0.0 -> 1.0.1
.\packaging\new_release.ps1 -Bump minor -Notes .\whats-new.md
.\packaging\new_release.ps1 -DryRun                             # say what it would do, and whether this machine can
.\packaging\new_release.ps1 -Rehearse                           # every check and build; nothing committed or published
```

It refuses a dirty tree, a branch other than `main`, a `main` behind origin, a machine without the signing key,
the release gate or the GitHub App credentials (`%USERPROFILE%\keys\boomerhubb-github-app.json`), an update
channel it cannot reach, and a version that already exists — before a version number is spent. Then it runs the viewer's tests, type check and canary checks
and the updater check, bumps `version.txt` (the one version source), commits, tags and pushes, builds the package
unsigned and signed, packs the sideload zip and the library (`npm pack`), checks that neither package
carries a personal update key (`Assets\update-token.txt`) and that the signed one carries the GitHub App
(`github-app.json` in `Modellvisaren.dll`), runs the release gate over everything, and publishes:

| Where | What |
|---|---|
| `byggstyrning/Modellvisaren` (private) | the zip, the **unsigned** package (for a Store upload later) and the library's `byggstyrning-viewer-<version>.tgz`; and the tag `viewer-v<version>`, the library that apps install (below) |
| `VilhelmH-git/Modellvisaren-releases` (public since 2026-11-11) | the zip and the **signed** package — the update channel the installed apps ask (they take the `.msix` only) |

### The viewer in other apps

The viewer is also a library, **`@byggstyrning/viewer`**, published with every release at the release's version.
Every app that shows an IFC model embeds it instead of keeping a viewer of its own.
`createViewer(container, options)` puts the same view, section tool, filter and annotations in any page, and gives
the clicked element's properties as an event. Models can come from a `File`, bytes, a URL or a read callback, and
the cache is pluggable. [`viewer/lib/README.md`](viewer/lib/README.md) documents it (installing, the assets, the
cache, the events, theming), and `viewer/lib/index.d.ts` holds its types.

Modellvisaren's own pages are two hosts of the library: `viewer/src/page.js`, the model, and
`viewer/src/sheet/sheet-page.js`, the QTO tab (the sheet view and the table around it are that page's, not
the library's). The model page: it turns the app's WebView2 messages
into library calls. Outside a WebView2 (the bench), the page talks through the page itself:
`window.viewer.receive(message)` goes in and a window `viewer` CustomEvent comes out. The messages are in the table
at the top of `page.js`, versioned by `PROTOCOL` (`viewer/src/protocol.js`).

Each release publishes the library as the tag `viewer-v<version>` in this repository: a commit with no parent
that holds the scanned `.tgz`'s files at its root (`packaging/publish_library.ps1`, which can also be run by hand).
Apps install it with `npm install "github:byggstyrning/Modellvisaren#viewer-v<version>"`. It is not on GitHub
Packages, which refuses the organisation for billing (docs/BESLUT.md 18).

A release is on GitHub only. `-ShareFolder <folder>` also copies the zip into a folder (docs/BESLUT.md 8).
Every release spends a version number: two builds with the same version cannot both be installed.

## Installing

Unpack the **whole** `Modellvisaren-<version>-sidladdning.zip` (from a release in the update channel) and double-click `Install.cmd`. Windows asks once for administrator rights: the package is signed with
a self-signed certificate, which has to be trusted on the machine before Windows installs it. That is once per
machine. The app is then in the Start menu as *Modellvisaren*.

After that the app updates itself: it asks the update channel for a newer version and installs the signed
package from there. The channel is public (since 2026-11-11; private from 2026-10-21 to then), so the app's open
question is answered. It still carries the GitHub App *Byggstyrning Releases* (`app/Services/GitHubApp.cs`) for a
channel that refuses: the app asks openly first, and when GitHub refuses (401/403/404) again
with an installation token minted from the app's read-only key. The csproj embeds that key as `github-app.json`
from `%USERPROFILE%\keys\boomerhubb-github-app.json` (never in the repository); a build without it only asks
openly and finds nothing. `tools\UpdatesCheck` with `live` checks the private channel when
`BOOMERHUBB_GITHUB_APP` names the credentials file.

## The signing key

Packages are signed with the self-signed `CN=Modellvisaren` certificate, with its private key, in
`Cert:\CurrentUser\My`. The first release creates it (`-CreateCertificate`); every later release must be signed
with the same key, or the package installs on no machine that already trusts the old one and the in-app update
is refused. The release script checks this before and after signing.

The key moves between machines as a `.pfx`, protected by a password the user types. The `.pfx` is deleted on
both machines once imported, and is never committed (`*.pfx` is gitignored) or shared:

```powershell
# on the machine that has it
Export-PfxCertificate -Cert (Get-ChildItem Cert:\CurrentUser\My | Where-Object Subject -eq "CN=Modellvisaren") -FilePath modellvisaren.pfx -Password (Read-Host -AsSecureString)
# on the machine that will cut releases
Import-PfxCertificate -FilePath modellvisaren.pfx -CertStoreLocation Cert:\CurrentUser\My -Password (Read-Host -AsSecureString)
```

`.\packaging\new_release.ps1 -DryRun` reports whether the machine has the key.

## Icons

`app\Assets\` (everything except `app\Assets\viewer\`, which the viewer build writes) is drawn by
`python tools\make-icons.py` (needs Pillow). It redraws every icon at the pixel size of the file already there.

## Licence

MIT — see [`LICENSE`](LICENSE). Third-party components and their licences are in
[`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md).
