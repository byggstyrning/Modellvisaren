/**
 * @byggstyrning/viewer - the IFC viewer every app embeds (Modellvisaren's).
 * Hand-written; test/types/consumer.ts checks it compiles against real use.
 */

import type * as ThreeModule from "three";

export declare const THREE: typeof ThreeModule;

/** The fragments format the viewer reads and writes. Put it in your cache keys. */
export declare const FORMAT: string;

/** The version of Modellvisaren's page messages (not used by the library API). */
export declare const PROTOCOL: number;

/** Where a model comes from: exactly one of `read` + `size`, `file`, `bytes` or `url`. */
export type ModelData =
  | { read(offset: number, length: number): Promise<Uint8Array>; size: number }
  | { file: Blob }
  | { bytes: ArrayBuffer | Uint8Array }
  | { url: string };

/**
 * An open: the IFC as ModelData, and/or `fragments`, the same model already converted to a .frag
 * (baked by @thatopen/fragments' IfcImporter, 3.4.3 or later), which is loaded instead and the IFC read only
 * when it will not load.
 */
export type ModelSource = (ModelData | { fragments: ModelData }) & {
  fragments?: ModelData;
  /** Shown in the properties (`item.file`); the file's name when a File is given. */
  name?: string;
  /** Carried by this open's events. Made up when omitted. */
  id?: string | number;
  /** The cache's key for this file; include FORMAT and whatever says the file changed. */
  cacheKey?: string;
  /** With `fragments` and an IFC: read this model's grids from the IFC (converting it) rather than the .frag. Overrides the viewer's `gridsFromIfc`. */
  gridsFromIfc?: boolean;
  /** Bytes per slice the model is read in (default 32 MiB). */
  slice?: number;
  /** Leave the camera and a cut as they are when this model comes in, instead of framing them all. */
  keepView?: boolean;
  /** False: this model's IfcSpace is not drawn, whatever the viewer's `showSpaces` says. */
  showSpaces?: boolean;
  /** Where an IfcImageTexture's file is looked for (its URL resolved against this); `url` when omitted. */
  base?: string;
};

/**
 * A point cloud to open: an MVPC file (README, "Point clouds"; Modellvisaren's indexer makes them from
 * E57) as `read` + `size`, a `file` or a `url`. Only its header and hierarchy are read at the open; its
 * points are fetched as the camera asks for them, so give a big one as `read` (ranges), not `url`.
 */
export type PointCloudSource = ({ read(offset: number, length: number): Promise<Uint8Array>; size: number } | { file: Blob } | { url: string }) & {
  /** Shown in the layers panel and the properties of a picked point. */
  name?: string;
  /** Carried by its events. The id of a cloud already open REPLACES that cloud's file, where it is. */
  id?: string | number;
  /** Leave the camera and a cut as they are. */
  keepView?: boolean;
};

/** How point clouds are drawn. */
export interface PointCloudStyle {
  /** "auto": the scanner's colour where a point has one, its intensity elsewhere. */
  mode: "auto" | "rgb" | "intensity" | "height";
  /** Point size, 1 = the points' spacing on screen (0.25..4, default 1.25). */
  size: number;
}

/** A cache for converted models, keyed by the host. */
export interface ModelCache {
  /** The converted model cached under `key`, as any ModelData, or null. */
  get(key: string): Promise<ModelData | null>;
  /** Keeps a conversion. The bytes are the viewer's own format (.frag and annotations). */
  put(key: string, bytes: Uint8Array): Promise<void>;
  /** Forgets an entry that would not load. */
  drop?(key: string): Promise<void> | void;
}

export interface ViewerOptions {
  /** URL of the folder holding the package's assets/ files, on the page's own origin. Default "./". */
  assets?: string;
  /** "sv" (default) or "en". */
  lang?: "sv" | "en";
  /** "dark" (default) or "light": the default colours of the viewer's tools. */
  theme?: "dark" | "light";
  /** Draw IfcSpace. Default false. */
  showSpaces?: boolean;
  cache?: ModelCache;
  /** Bytes per slice (default 32 MiB). */
  slice?: number;
  /** How far a section box reaches outside what it goes around, in metres (default 1). */
  boxMargin?: number;
  /** How far above what it goes around its top starts, in metres (default `boxMargin`). Negative is below its top, but never lower than halfway down. */
  boxTop?: number;
  /** How far below what it goes around its bottom lies, in metres (default `boxMargin`). */
  boxBottom?: number;
  /**
   * How a section box around elements is turned (the Box button, "Snittbox runt", sectionBox without `orient`):
   * 0 (default) on the world's axes; "auto" to the elements' own heading in plan; a number, radians about scene Y.
   * See {@link BoxOrient}.
   */
  boxOrient?: BoxOrient;
  /**
   * The section box's drag arrows: `visible` (default true) and `pixels`, their length on screen in CSS pixels
   * (default 90, whatever the size of the view or the box). Changed later with `setBoxArrows`.
   */
  boxArrows?: { visible?: boolean; pixels?: number };
  /** Draw the selected element in the selection colour (default true). Off when you colour it yourself: "select" still follows a click. */
  drawSelection?: boolean;
  /** Show an open's progress in the view (default true). Off when you show it yourself. */
  progress?: boolean;
  /**
   * The rail's "i" (default true): while it is on, a click shows the element's attributes and
   * property sets (folded) in a panel top left. "open" starts it on; false leaves the button out.
   * A person's own on or off (the i, the panel's ×) is remembered per origin (localStorage "mv-info")
   * and wins over this default at the next start.
   */
  info?: boolean | "open";
  /**
   * The model's grid lines (IfcGrid: every axis as a chain line, its AxisTag in a circle at both ends) and the
   * rail's # that turns them on and off. false (default): neither, nothing new is drawn. true: the # with the
   * lines off; "on": the # with them on. The # shows only while an open model has a grid. A person's own on or off
   * (the #) is remembered per origin (localStorage "mv-grids") and wins over this default at the next start.
   * `setShowGrids` draws them or not whatever this says. Read from the IFC while it converts. A .frag the host
   * hands over (`fragments`, with or without an IFC beside it) draws the straight axes fragments stored in it, read
   * as its writer wrote them (x, y from 3.4.3; x, y, z from 3.4.5 on, told by the version stamp or, for the unstamped
   * 3.4.5 to 3.4.7, by the numbers; refused, not guessed, when they cannot tell), and says in the console and in
   * `gridReport()` which axes and grids it could not draw (`complete: false` when the writer, being older than 3.4.8,
   * does not list the axes it left out); the IFC beside it is NOT fetched for grids unless `gridsFromIfc`. A cache entry of the
   * viewer's own made before grids were read is converted again for them only once grids are on, and only if its
   * .frag holds a grid.
   */
  grids?: boolean | "on";
  /**
   * For a .frag the host hands over with its IFC beside it: read the grids from the IFC (that model is converted
   * once, in the browser, and cached) instead of drawing what the .frag stores. Default false: a .frag is never
   * converted for its grids. `open({ gridsFromIfc })` says it for one model. 1.0.74 converted the IFC.
   */
  gridsFromIfc?: boolean;
  /**
   * The home view: a fresh open goes there instead of staying fitted, and the house on the rail
   * (shown only with a home) and H go back to it. See {@link CameraView}.
   */
  home?: CameraView | null;
  /**
   * The drawings' ink: every annotation label and the black, white and grey lines in this CSS colour
   * ("#000000" for black), as a PDF viewer replaces a document's colours; coloured lines and fills keep
   * theirs. "auto" (the default): the file's colours, black and white swapped on the dark theme.
   */
  annotationInk?: string;
  /**
   * A FIXED world origin, `[x, y, z]` metres (Y up): every model is placed at its IFC placement
   * turned Y up, N(X, Y, Z) = (X, Z, -Y), plus this, whatever opens first. `[0, 0, 0]` makes the scene
   * the IFC placement frame. Without it the first model's own coordinates are the origin.
   */
  origin?: readonly [number, number, number];
  /**
   * The light: "default", a sky light and a key light that follows the camera; "classic", an even
   * light (0.55) and a fixed sun from above (1.0), darker, as a host's own viewer had it.
   */
  lighting?: "default" | "classic";
  /** A right click opens the viewer's menu: section here, box, isolate, hide, zoom, show all (default true). */
  contextMenu?: boolean;
}

/** A point as `[x, y, z]`, or `{ x, y, z }` (the project hub's `viewer_home` form). Metres, Y up. */
export type ViewPoint = readonly [number, number, number] | { x: number; y: number; z: number };

/**
 * A camera view: where the eye is and what it looks at. `frame` "scene" (the default) is the viewer's
 * own scene, where the first model opened sits at the origin; "model" is the IFC placement frame turned
 * Y up, N(X, Y, Z) = (X, Z, -Y), the same whatever opens first (the project hub's `viewer_home` with
 * `frame: "model"`). Views come out with arrays.
 */
export interface CameraView {
  position: ViewPoint;
  target: ViewPoint;
  frame?: "scene" | "model";
}

export interface Property {
  name: string;
  /** Always text: a number as it reads (4.2), yes and no as TRUE and FALSE, a list joined with ", ". */
  value: string;
  /**
   * There, and true, when the MODEL holds the value as a number. The text cannot say: "101" is a
   * room's name in one property and a count in the next, and "0101" read as a number has lost its zero.
   */
  number?: true;
  /** There, and true, when the MODEL holds the value as a truth: `value` is then TRUE or FALSE. */
  boolean?: true;
}

export interface PropertyGroup {
  name: string;
  /** "instance" for the element's own sets, "type" for its type's. */
  origin: string;
  properties: Property[];
}

/** A picked element's properties, as the viewer reads them. */
export interface Item {
  /** The id of the open it is in (as given to open), on a "select" event. */
  model?: string | number | null;
  localId: number;
  /** The IFC class, upper case (IFCWALL). */
  category: string;
  guid: string;
  name: string;
  /** The name of its type object, if it has one. */
  type: string | null;
  attributes: Property[];
  /** The attributes of its type object (a Revit IFC2x3 room's ElementId is its IfcSpaceType's Tag). */
  typeAttributes?: Property[];
  groups: PropertyGroup[];
  /** The `name` of the model it is from. */
  file: string;
}

/**
 * How a section box is turned about scene Y (up): 0 on the world's axes, "auto" to the elements' own heading in plan
 * (the smallest rectangle around their vertices, so a slanted wall or a door in one gets the wall's heading; more
 * than 64 elements, or nothing turned by it, is the world-axis box), or a rotation in radians. Seen from above in the
 * IFC's plan, a positive rotation turns the box's X axis counter-clockwise from IFC X.
 */
export type BoxOrient = 0 | "auto" | number;

/**
 * A section box: `min` and `max` in its own frame, which is the scene turned `rotation` radians about Y through the
 * origin (a scene point p is at (p.x cos r - p.z sin r, p.y, p.x sin r + p.z cos r) in it); `centre` in the scene,
 * `halfSize` along its own axes. Rotation 0: min and max are the scene's.
 */
export interface SectionBoxExtent {
  min: [number, number, number];
  max: [number, number, number];
  rotation: number;
  centre: [number, number, number];
  halfSize: [number, number, number];
}

/** An axis or a grid not drawn, and why (an unread curve type, no placement, a placement on another grid ...). */
export interface GridRefusal {
  id: number | null;
  grid?: number | null;
  name?: string;
  tag?: string | null;
  list?: "U" | "V" | "W" | null;
  reason: string;
}

export interface GridReport {
  id: string | number;
  /** The grids DRAWN: a grid none of whose axes could be drawn is not counted (it is among `refused`). */
  grids: number;
  /** The axes drawn. 0 means nothing is on screen for this model, and no # is offered for it. */
  axes: number;
  refused: GridRefusal[];
  /** "fragments" when the grids are drawn from what a host's .frag stores (fragments' straight axes), not read from the IFC. */
  fallback: "fragments" | null;
  /**
   * False when `refused` may not name every axis left out: a .frag written before fragments 3.4.8 (no version stamp)
   * does not list the axes it dropped (curved, trimmed, offset). True for grids read from the IFC and for a stamped .frag.
   */
  complete: boolean;
  /** Why `complete` is false, in words; null when it is true. */
  note: string | null;
}

export interface ViewerEvents {
  ready: { format: string };
  /** A model with grids was put up: how many, what was not drawn and why (see {@link GridReport}). */
  grids: GridReport;
  /** The section box was turned on, moved, resized or turned off. `box` is where it is (min and max in its own frame, see {@link SectionBoxExtent}). */
  "section-box": { on: boolean; box: SectionBoxExtent | null };
  /** Isolera was pressed, or isolate() called: the elements that alone are drawn, or null. */
  isolate: { guids: string[] | null };
  /** The right-click menu's Dölj hid elements, or "Visa allt" / clearHidden() drew them again: every element hidden so, by GlobalId. */
  hidden: { guids: string[] };
  /** A length measured (setMeasureMode): metres, and its two ends in the scene. */
  measure: { length: number; from: [number, number, number]; to: [number, number, number] };
  /** Referens turned on or off (the section tool, or setReference). */
  reference: { on: boolean };
  progress: { id: string | number; share: number };
  opened: { id: string | number; name: string; from: "ifc" | "cache" | "fragments" };
  /** A point cloud is on screen (openPointCloud): its preview, or the cloud itself. */
  "cloud-opened": { id: string | number; name: string; from: "pointcloud" | "pointcloud-preview" };
  failed: { id?: string | number; message: string };
  select: { item: Item | null };
  cached: { key: string; bytes: number };
  "cache-bad": { key: string };
  /** Orbit or Titta runt (look): the rail's globe button (lit in Orbit, off in Titta runt), G, setNavigationMode(), or a fit / frameGuids going back to Orbit. */
  navigation: { mode: NavigationMode };
}

/** "orbit": turn about a point, pan, zoom. "look" (Titta runt): a drag turns the camera where it stands, the wheel moves toward the cursor and back, right or middle drag pans. In both, W A S D / the arrows, E / Q (Page Up / Down) move the camera, Shift faster; 1 and 2 switch to look and orbit. */
export type NavigationMode = "orbit" | "look";

export interface Viewer {
  /** Settles when models can be opened (opens before that are queued). */
  readonly ready: Promise<void>;
  readonly format: string;
  /** Adds a model. Null when close() cancelled it; rejects when it fails. */
  open(source: ModelSource): Promise<{ id: string | number; name: string; from: "ifc" | "cache" | "fragments" } | null>;
  /** Empties the view, cancelling opens on their way. */
  close(): Promise<void>;
  /** Frames every model; from Titta runt, back to Orbit. */
  fit(): void;
  /**
   * Orbit or look around. Switching does not move the camera: into "look" it stays where it is, looking the same way
   * (tipped back to 85° from a plan); back to Orbit the orbit point goes onto what is straight ahead. Resolves to the mode now.
   */
  setNavigationMode(mode: NavigationMode): Promise<NavigationMode>;
  readonly navigationMode: NavigationMode;
  /**
   * Adds a point cloud (in a queue of its own: it never waits for an IFC's conversion). It is placed
   * by its project coordinates (metres, Z up): on the first IFC's own coordinates when one is open,
   * else around the first cloud's middle. Null when close() cancelled it; rejects when it fails.
   */
  openPointCloud(source: PointCloudSource): Promise<{ id: string | number; name: string; from: "pointcloud" | "pointcloud-preview" } | null>;
  /** Adds a DWG/DXF drawing as Modellvisaren's reader gives it (JSON): `url` of it, or `data` itself. Placed with the point clouds. */
  openDrawing(source: { id?: string | number; name?: string; url?: string; data?: unknown; keepView?: boolean }): Promise<{ id: string | number; name: string; from: "drawing" } | null>;
  /** How the point clouds are drawn; what is not given stays. The style now. */
  setPointCloudStyle(style: Partial<PointCloudStyle>): PointCloudStyle;
  /** The models and point clouds in the view: the models first, each in the order opened. */
  getModels(): { id: string | number; name: string; shown: boolean; kind: "ifc" | "pointcloud" | "drawing" }[];
  /** Shows a model or point cloud (by its open's id) or hides it; what is hidden is not picked. */
  setModelVisible(id: string | number, on: boolean): void;
  /** Tints a model toward `colour` (CSS colour), each material moved `strength` (default 0.35) of the way; null untints. */
  setModelTint(id: string | number, colour: string | null, strength?: number): Promise<void>;
  /** Selects the element with this IFC GlobalId, as a click would. The item, or null when no shown model holds it. */
  selectGuid(guid: string): Promise<Item | null>;
  /** The IFC classes with drawn elements, across the models or the opens `models` names, the largest first. `key` is upper case (IFCWALL), `name` as the schema writes it (IfcWall). */
  getClasses(options?: { models?: readonly (string | number)[] }): { key: string; name: string; count: number }[];
  /** Every drawn element of a class, read as a click reads one, 500 at a time; `model` is the id of the open it is from. */
  readClass(key: string, options?: { progress?(done: number, total: number): void; models?: readonly (string | number)[] }): Promise<(Item & {
    model: string | number;
    /** The Name of the IfcBuildingStorey it stands on, from the model's spatial structure; "" where it is on none. */
    storey: string;
    /** The Name of the IfcBuilding it is in; "" where it is in none. */
    building: string;
  })[]>;
  /** The named attributes of every drawn element, without its property sets (one attribute of a whole model: its Tags). */
  readAttributes(names: readonly string[], options?: { progress?(done: number, total: number): void; models?: readonly (string | number)[] }): Promise<{ guid: string; model: string | number; values: Record<string, string> }[]>;
  /** The elements' geometry in the scene, by GlobalId: triangles, nine numbers each (three corners, x y z, metres, Y up). */
  trianglesOfGuids(guids: readonly string[]): Promise<Map<string, Float32Array>>;
  /** Turns the camera onto these elements. False when no shown model holds any of them. */
  frameGuids(guids: string[]): Promise<boolean>;
  /** The camera's view; null for `frame: "model"` with nothing open. */
  getView(options?: { frame?: "scene" | "model" }): { position: [number, number, number]; target: [number, number, number]; frame: "scene" | "model" } | null;
  /** Moves the camera to a view (smoothly unless `animate` is false), in orbit. False when it is not a view, or a model view with nothing open. */
  setView(view: CameraView, options?: { animate?: boolean }): boolean;
  /** The home view, or null for none. False (the old home kept) for something that is not a view. */
  setHome(view: CameraView | null): boolean;
  /** The home view, or null. */
  readonly home: { position: [number, number, number]; target: [number, number, number]; frame: "scene" | "model" } | null;
  /** Goes to the home view: false when there is none, or a model-frame home with nothing open. */
  goHome(options?: { animate?: boolean }): boolean;
  /** The drawings' ink (see `annotationInk`): a CSS colour, or null / "auto" for the file's colours on the theme. */
  setAnnotationInk(colour: string | null): void;
  /** Calls `listener` just before each frame is drawn, for a host's overlays that follow the camera. Returns a function that stops it. */
  onRender(listener: () => void): () => void;
  /** Asks for a frame after the host changed something in the scene. */
  requestRender(): void;
  /** The elements as the properties pane shows them, by GlobalId (the first shown model holding each). Selects nothing. */
  itemsOfGuids(guids: readonly string[]): Promise<Map<string, Item>>;
  /** Calls `listener` on every camera move. Returns a function that stops it. */
  onCameraMove(listener: () => void): () => void;
  /** Calls `listener` when the camera comes to rest after a move. Returns a function that stops it. */
  onCameraRest(listener: () => void): () => void;
  /** @thatopen/fragments' own model of an open, for queries this API does not make. Advanced. */
  getFragmentsModel(id: string | number): unknown | null;
  /** What is under the client pixel (x, y): point and normal (scene), GlobalId, the open's id. Selects nothing. */
  pickAt(clientX: number, clientY: number): Promise<{ point: [number, number, number]; normal: [number, number, number] | null; guid: string; model: string | number | null; localId: number | null } | null>;
  /** A face cut through `point`, square to `normal` (scene), its arrow there; `add` keeps the cuts already on. */
  cutThrough(hit: { point: readonly [number, number, number]; normal: readonly [number, number, number] | null }, options?: { add?: boolean }): void;
  /**
   * The section box at an extent, as given; `frame` also moves the view onto it. `rotation` (radians about scene Y,
   * default 0) turns it, and min and max are then in the box's own frame (see {@link SectionBoxExtent}).
   */
  sectionBoxAround(extent: { min: readonly [number, number, number]; max: readonly [number, number, number] }, options?: { frame?: boolean; rotation?: number }): boolean;
  /** Measuring on or off (MV-13): while on, two clicks on the model give a length, drawn with its value, and a "measure" event. Esc drops a half-made one. */
  setMeasureMode(on: boolean): void;
  readonly measureMode: boolean;
  /** Takes away every length measured. */
  clearMeasurements(): void;
  /** A cut exactly where given, also beyond the model: what lies on the side `normal` points to from `point` (scene) is cut away. `add` (default true) keeps the cuts on. Its id, or null for a zero or non-finite plane or nothing open. */
  addCut(plane: { normal: readonly [number, number, number]; point: readonly [number, number, number] }, options?: { add?: boolean }): string | null;
  /** Takes one cut off by id. */
  removeCut(id: string): boolean;
  /** The cuts on, as addCut takes them, the active one first (not the section box). */
  getCuts(): { id: string; normal: [number, number, number]; point: [number, number, number] }[];
  /** The view as a PNG data URL, drawn now; `tools` (default false) keeps the cut's arrows and measurements in it. */
  capture(options?: { tools?: boolean }): string;
  /** Hides these elements (as the right-click menu's Dölj) until clearHidden(). */
  hideGuids(guids: readonly string[]): Promise<void>;
  /** Takes every cut off (not the section box). */
  clearSections(): void;
  /** How many cuts are on (the active one and those kept by "+"). */
  readonly sectionCount: number;
  /** Draws again what the right-click menu's Dölj hid. */
  clearHidden(): Promise<void>;
  /** What the right-click menu's Dölj hid, by GlobalId. A close() forgets it. */
  readonly hiddenGuids: string[];
  /**
   * Draws only these elements, in every model and in models opened later; the rest are hidden and not picked.
   * An empty list draws nothing, null shows everything again. The filter and `showSpaces` still apply on top.
   * Resolves to how many of them are in the models.
   */
  showOnlyGuids(guids: readonly string[] | null, options?: { models?: readonly (string | number)[] }): Promise<number>;
  /** Colours elements by GlobalId, drawn solid, replacing the last colours; null or [] takes them off. The selection is drawn over them. */
  setGuidColours(groups: readonly { guids: readonly string[]; colour: string; opacity?: number }[] | null, options?: { models?: readonly (string | number)[] }): Promise<void>;
  /** Draws elements whole, whatever is cut: see-through with dashed edges, behind what is in front of them. Null takes them away. Hide the element itself with showOnlyGuids. */
  setUncutGuids(groups: readonly { guids: readonly string[]; colour: string; edge?: string; opacity?: number }[] | null): Promise<void>;
  /**
   * What the section tool's Box goes around, by GlobalId; null: the selected element. A box that is on moves there.
   * While Isolera is on, a new non-empty target is isolated instead of what was; null or [] leaves the isolation alone,
   * and so does `follow: false` (a pick clicked in the 3D view, which is already inside what is isolated).
   */
  setBoxTarget(guids: readonly string[] | null, options?: { follow?: boolean }): Promise<boolean>;
  /** Referens: what showOnlyGuids leaves out drawn as it is, as reference, instead of hidden; what it names marked in blue. */
  setReference(on: boolean): Promise<void>;
  /** Referens is on. */
  readonly reference: boolean;
  /**
   * Puts the section box around these elements. False when no model holds any. `orient` (default the `boxOrient`
   * option, else 0) turns it; `margin`, `top`, `bottom` replace boxMargin, boxTop, boxBottom for this box (a `margin`
   * alone is also its top and bottom), along the box's own axes; `frame: false` leaves the camera where it is.
   */
  sectionBox(guids: readonly string[], options?: { orient?: BoxOrient; margin?: number; top?: number; bottom?: number; frame?: boolean }): Promise<boolean>;
  /**
   * The elements' box, unpadded, turned by `orient` (default "auto"): min and max in the box's own frame, and its
   * rotation. Null when no model holds any. For a box of your own margins and camera, with sectionBoxAround.
   */
  orientedBoxOfGuids(guids: readonly string[], options?: { orient?: BoxOrient }): Promise<{ min: [number, number, number]; max: [number, number, number]; rotation: number } | null>;
  /** The section box on now, or null. */
  readonly sectionBoxExtent: SectionBoxExtent | null;
  /** Shows or hides the section box's drag arrows (the box still cuts and is outlined), or sets their length on screen in CSS pixels. A box that is on follows at once. */
  setBoxArrows(arrows: { visible?: boolean; pixels?: number }): void;
  /** The section box's arrows now. */
  readonly boxArrows: { visible: boolean; pixels: number };
  clearSectionBox(): void;
  /** The elements' boxes in the scene, by GlobalId, from every model. */
  boxesOfGuids(guids: readonly string[]): Promise<Map<string, { min: [number, number, number]; max: [number, number, number] }>>;
  readonly sectionBoxOn: boolean;
  /**
   * Draws only these elements (the tool's Isolera, from code), on top of showOnlyGuids and the filter; null draws
   * the rest again. `ghost` (0..1): the rest is drawn see-through at that opacity, as context, instead of hidden.
   */
  isolate(guids: readonly string[] | null, options?: { ghost?: number | null }): Promise<void>;
  /** The isolated elements, by GlobalId, or null. */
  readonly isolated: readonly string[] | null;
  clearSelection(): Promise<void>;
  setTheme(theme: "dark" | "light"): void;
  setShowSpaces(on: boolean): void;
  /** Draws the open models' grid lines (IfcGrid), or not, with or without the rail's # (`grids`). Not remembered. */
  setShowGrids(on: boolean): void;
  /** Whether an open model has a grid to draw. */
  hasGrids(): boolean;
  /** Per open model with grids: how many, the axes or grids not drawn and why, and `fallback: "fragments"` when only fragments' stored axes were at hand. */
  gridReport(): GridReport[];
  /** Listens; returns the function that stops listening. */
  on<K extends keyof ViewerEvents>(type: K, listener: (detail: ViewerEvents[K]) => void): () => void;
  /** For drawing things of your own in the view, with the exported THREE. */
  readonly scene: ThreeModule.Scene;
  readonly camera: ThreeModule.Camera;
  readonly canvas: HTMLCanvasElement;
  /** three's WebGLRenderer. Advanced: the viewer sets its clipping planes and draws on demand (requestRender). */
  readonly renderer: ThreeModule.WebGLRenderer;
  /** camera-controls. Advanced: the viewer changes its buttons and limits by navigation mode. */
  readonly controls: unknown;
  /**
   * Call after moving the container into another window of the same origin, or back (a pop-out): drags, keys and
   * the context menu are heard on that window from then on. Models, camera and WebGL context stay.
   */
  moved(): void;
  /** Frees the WebGL context and the workers and removes the viewer from its container. */
  destroy(): Promise<void>;
  /** Unstable internals for tests. Not part of the API. */
  readonly debug: unknown;
}

/** Puts a viewer in `container`, which it fills. */
export declare function createViewer(container: HTMLElement, options?: ViewerOptions): Viewer;
