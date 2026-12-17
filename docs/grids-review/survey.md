# Survey: which real models export grids (T8+T9, 2026-12-16)

ONLY ONE LOCAL REAL MODEL HAS GRIDS: `C:\Users\vilhe\Documents\UK0040208.ifc` (Revit 2027, IFC4X3_ADD2).
NONE OF THE BRIEF'S CANDIDATES (Operan A1, Fresenius A-40, H29) HAS A GRID IN ANY LOCAL COPY.
The Operan files (Archicad DCA split and the Revit pipeline export) carry no IfcGrid at all, so before
any colleague sees a grid on Operan, the export itself has to change: Revit's IFC export setting for grids,
and Archicad's for its split. A-40 (rvt-rs) has no local copy and was not checked.

Counted with `grep -a -c "=IFCGRID("` and `"=IFCGRIDAXIS("` over the whole file. The details for the model
with grids come from IfcOpenShell 0.8.5 (`C:\rbp-scratch\grids-tools\survey.py`, output in `uk0040208.json` beside it).

| Model (local path) | Size | Schema / exporter | IfcGrid / IfcGridAxis |
|---|---|---|---|
| `C:\rbp-scratch\T123\A1_2b_BIM_XXX_0000_00.ifc` | 107.6 MB | IFC2X3, Archicad (DCA; per ifc.md Archicad 27) | 0 / 0 |
| `C:\rbp-scratch\T123\A1_2b_BIM_XXX_0001_00.ifc` | 105.9 MB | IFC2X3, Archicad (DCA) | 0 / 0 |
| `C:\rbp-scratch\T123\A1_2b_BIM_XXX_0002_00.ifc` | 102.8 MB | IFC2X3, Archicad (DCA) | 0 / 0 |
| `C:\rbp-scratch\a1-heavy\2026-12-16\ifc\A1-400-WL-AB018000-999-01_BEVARAS.ifc` | 1408 MB | IFC2X3, Revit 2026 (26.5.10.38) | 0 / 0 |
| `C:\rbp-scratch\a1-heavy\2026-12-16\ifc\A1-400-WL-AB018000-999-02_NYTT.ifc` | 1338 MB | IFC2X3, Revit 2026 (26.5.10.38) | 0 / 0 |
| `C:\rbp-scratch\a1-heavy\2026-12-16\ifc\A1-400-WL-AB018000-999-03_RIVES.ifc` | 213 MB | IFC2X3, Revit 2026 (26.5.10.38) | 0 / 0 |
| `C:\Users\vilhe\Documents\A1-400-WL-AB018000-999-0{1,2,3}_*.ifc` | 1403 / 342 / 210 MB | IFC2X3, Revit 2026 (NYTT: 26.4.0.32; others not read) | 0 / 0 each |
| `C:\Users\vilhe\Documents\UK0040208.ifc` | 259 MB | **IFC4X3_ADD2, Autodesk Revit 27.3 (ODA SDAI 25.12)** | **11 / 253** |
| `C:\Users\vilhe\Documents\{Maskiner,NC_Mockup,cabinets,cabinets_platform}.ifc` | 0.7-7 MB | not read | 0 / 0 each |
| `C:\Users\vilhe\Desktop\H29 heavy objects\*-heavy.ifc` (A, BR, E, K, KP, L, RP, SPR, TS, V, VA) | 0.3-46 MB | extracts of the H29 models (A-heavy: IFC2X3, Revit 2025) | 0 / 0 each |
| Operan A1 pipeline export `A1-400-WL-AB018000-999-00.ifc` (cloud folder) | 1511 MB | Revit (header not read) | 0 / 0. **No local copy**: read once from the OneDrive folder before the no-cloud rule; not a test case |
| Fresenius `UK0040208-6464-WSP-XX-XX-M3-AR-0001.ifc` (cloud folder) | 82 MB | (WSP) | 0 / 0. **No local copy**: same as above; not a test case |
| Fresenius Hus 22 `A-40.ifc` (rvt-rs) | - | - | **No local copy** (`Downloads\A-40.ifc` named in diagnostik.log is gone) |
| H29 full discipline models (A, K, ...) | - | - | **No local copy**; only the heavy-object extracts above |

The H29 extracts are made by a tool that keeps only selected elements, so "0 grids" there says nothing about
the H29 exports themselves.

## UK0040208.ifc in detail (the only real test case with grids)

- **FILE_SCHEMA** `IFC4X3_ADD2`; FILE_NAME originating system `Autodesk - Revit 27.3.0.28 (ENU)`, preprocessor
  `ODA SDAI 25.12`; FILE_DESCRIPTION `ViewDefinition [ReferenceView]`, `CoordinateBase: Shared Coordinates`.
- **Length unit** millimetre (`IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.)`). **No IfcMapConversion.** One
  'Model' context, WCS identity at (0,0,0), TrueNorth `(0,1)`.
- **11 IfcGrid, all named 'Default Grid', PredefinedType NOTDEFINED; each has U 6 and V 17 axes, no WAxes**:
  the same 23 axes repeated once per storey (253 = 11 x 23).
- **AxisCurve**: `IfcIndexedPolyCurve` for all 253, over an `IfcCartesianPointList2D` of two points, no
  Segments, SelfIntersect `.F.`. No IfcPolyline, IfcLine or IfcTrimmedCurve. **SameSense always `.T.`.**
  **AxisTag always set** (letters for U, e.g. 'G', 'E', 'C').
- **Representation**: every grid has one, `FootPrint` / `GeometricCurveSet`, in sub-context #18, items
  IfcGeometricCurveSet (one per axis), repeating the axes' curves.
- **ObjectPlacement**: IfcLocalPlacement -> `PlacementRelTo` **#21 (the IfcBuilding's placement)**, not the
  storey's, -> #69 (the IfcSite's, z -7250 mm). The grid's own IfcAxis2Placement3D is (0, 0, z) with no Axis or
  RefDirection; z is the storey's height above the building (14500 ... 32090 mm), so the grid's world z is
  7250 ... 24840 mm, one per storey.
- **Containment**: each grid in exactly one IfcBuildingStorey through IfcRelContainedInSpatialStructure, one grid
  per storey: Level 0, H6 Ground, 1, Rear Ext, H6 Mezzanine, 2, Original RF, H6 Second, 3, H6 RF, RF.
  The storeys' `Elevation` attribute is unset (`$`); the elevation is in their placements only.

What that means for drawing: schema-true, the viewer draws all 11 at their own elevations. Seen from above they
coincide; in 3D they are 11 stacked copies, with a storey cut showing those at or below it. What I'd show
(not built): only the grid of the storey being looked at, once a storey is chosen. That is a UI choice for
the user, so it's listed under OPEN in the report.

## Schema facts checked (IfcOpenShell 0.8.5's compiled schemas and WHERE rules, not the web pages)

The buildingSMART pages answer 403 to WebFetch (as library/refs/bim-documentation.md says). So these come
from `ifcopenshell_wrapper.schema_by_name(...)` (attributes, supertypes) and
`ifcopenshell/express/rules/<schema>.py` (WHERE rules), which are generated from the official EXPRESS:

- IfcGrid: IFC2X3 `IfcProduct`, 10 attributes (OwnerHistory required). IFC4 adds `PredefinedType`
  (IfcGridTypeEnum) as #11. IFC4X3_ADD2 is under **IfcPositioningElement**, 11 attributes, and gets the inverses
  `PositionedRelativeTo`, `ReferencedInStructures`, `Positions`. `UAxes`, `VAxes` are `LIST [1:?]`, `WAxes` is
  optional `LIST [1:?]`.
- **Placement is REQUIRED by a WHERE rule in all three**: IFC2X3 `IfcGrid.WR41`, IFC4 `IfcGrid.HasPlacement`,
  IFC4X3 `IfcPositioningElement.HasPlacement` (`EXISTS(ObjectPlacement)`). A grid without one is invalid.
- IfcGridAxis: `AxisTag?` IfcLabel, `AxisCurve` IfcCurve, `SameSense` IfcBoolean. `WR1`: `AxisCurve.Dim = 2`.
  `WR2`: in exactly one of PartOfU / PartOfV / PartOfW.
- IfcGridPlacement: IFC2X3 `PlacementLocation`, `PlacementRefDirection?` (both IfcVirtualGridIntersection).
  IFC4: RefDirection becomes `IfcGridPlacementDirectionSelect` (IfcDirection or IfcVirtualGridIntersection).
  IFC4X3: `PlacementRelTo` moved up into IfcObjectPlacement, so IfcGridPlacement has 3 attributes.
- IfcLinearPlacement: IFC4X3 only (`PlacementRelTo?`, `RelativePlacement` IfcAxis2PlacementLinear,
  `CartesianPosition?` IfcAxis2Placement3D).
- IfcLocalPlacement.RelativePlacement: IfcAxis2Placement (2D or 3D) in all three.
- IfcIndexedPolyCurve: IFC4 and later (not IFC2X3). IfcTrimmedCurve.SenseAgreement is `BOOLEAN` in IFC2X3 and
  `IfcBoolean` in IFC4+; both are written `.T.` / `.F.`.
