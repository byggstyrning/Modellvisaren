# IFC grid reader — review checklist (T10 phase 1)

Written 2026-12-16 before reading the builder's code. Each rule has its source; **[unverified]** marks
what could not be confirmed from one.

## Sources and how they were read

The official HTML pages (`standards.buildingsmart.org/IFC/RELEASE/IFC2x3/TC1/...`,
`.../IFC4/ADD2_TC1/...`, `ifc43-docs.standards.buildingsmart.org/...`) **answered HTTP 403 to every
automated fetch** (three fetch agents, 2026-12-16). So the same content was read from buildingSMART's own
sources instead:

| Ref | What | URL |
|---|---|---|
| **X23** | IFC2x3 TC1 EXPRESS (official) | https://github.com/buildingSMART/IFC4.3.x-development/blob/5d08761e63557bd3ded140139eede665ec31511c/reference_schemas/IFC2X3_TC1.exp |
| **X4** | IFC4 ADD2 TC1 EXPRESS (official) | https://github.com/buildingSMART/IFC4.3.x-development/blob/5d08761e63557bd3ded140139eede665ec31511c/reference_schemas/IFC4_ADD2_TC1.exp |
| **D43** | IFC4.3 spec source (the text the HTML is built from) | https://github.com/buildingSMART/IFC4.3.x-development/tree/5d08761e63557bd3ded140139eede665ec31511c/docs/schemas — `core/IfcProductExtension/Entities/IfcGrid.md`, `IfcPositioningElement.md`, `IfcRelPositions.md`, `Types/IfcGridTypeEnum.md`; `resource/IfcGeometricConstraintResource/Entities/IfcGridAxis.md`, `IfcLocalPlacement.md`, `IfcObjectPlacement.md`, `IfcGridPlacement.md`, `IfcLinearPlacement.md`; `resource/IfcGeometryResource/Entities/IfcLine.md`, `IfcTrimmedCurve.md`, `IfcOffsetCurve2D.md`; `resource/IfcRepresentationResource/Entities/IfcGeometricRepresentationContext.md`, `IfcMapConversion.md` |
| **R43** | IFC4X3_ADD2 where rules, compiled from the EXPRESS | ifcopenshell 0.8.5, `ifcopenshell/express/rules/IFC4X3_ADD2.py` (classes `IfcGridAxis_WR1/WR2`, `IfcPositioningElement_HasPlacement`, `IfcLocalPlacement_WR21`, function `IfcCorrectLocalPlacement`) |
| **S** | Attribute order/count per schema | ifcopenshell 0.8.5 `schema_by_name(...).declaration_by_name(...).all_attributes()` for IFC2X3, IFC4, IFC4X3_ADD2 |
| **RV** | Revit's exporter | https://github.com/Autodesk/revit-ifc/blob/e80e3d372f06d7fb704e250c7676e58e566b04e8/Source/Revit.IFC.Export/Exporter/GridExporter.cs |

The IFC2x3 / IFC4 **prose** (definitions, concept usage) was not read in its own version: where a rule
below quotes prose it is D43 (IFC4.3) and is marked **[prose 4.3 only]** for the older versions. The
EXPRESS (attributes, cardinalities, where rules) is verified per version.

---

## 1. IfcGrid

| | IFC2X3 | IFC4 | IFC4X3_ADD2 |
|---|---|---|---|
| Supertype chain (S, X23, X4) | IfcProduct < IfcObject < IfcObjectDefinition < IfcRoot | same | **IfcPositioningElement** < IfcProduct < IfcObject < IfcObjectDefinition < IfcRoot |
| Attribute count | **10** | **11** | **11** |
| 1–7 (inherited) | GlobalId, OwnerHistory (**mandatory** in 2x3), Name?, Description?, ObjectType?, ObjectPlacement?, Representation? | same, OwnerHistory optional | same as IFC4 |
| 8 UAxes | `LIST [1:?] OF UNIQUE IfcGridAxis` | same | same |
| 9 VAxes | `LIST [1:?] OF UNIQUE IfcGridAxis` | same | same |
| 10 WAxes | `OPTIONAL LIST [1:?] OF UNIQUE IfcGridAxis` | same | same |
| 11 PredefinedType | — (absent) | `OPTIONAL IfcGridTypeEnum` | same |
| IfcGridTypeEnum | — | RECTANGULAR, RADIAL, TRIANGULAR, IRREGULAR, USERDEFINED, NOTDEFINED | same values (order differs: IRREGULAR first) |
| Placement rule | `WR41 : EXISTS(SELF\IfcProduct.ObjectPlacement);` (X23) | `HasPlacement : EXISTS(SELF\IfcProduct.ObjectPlacement);` (X4) | `IfcPositioningElement.HasPlacement` — "The ObjectPlacement is required." (D43, R43) |
| Containment inverse | `ContainedInStructure : SET [0:1] OF IfcRelContainedInSpatialStructure` | same | on IfcPositioningElement; plus `ReferencedInStructures`, `Positions`, `PositionedRelativeTo` (S) |

Reader must:
- [ ] read positional attributes by **name/index per schema**: index 10 is WAxes in all three; PredefinedType (index 11) does not exist in IFC2X3.
- [ ] treat UAxes and VAxes as always present (≥ 1 each) and WAxes as optional.
- [ ] not crash on a grid **without ObjectPlacement**: it is invalid in all three versions (WR41 / HasPlacement) but occurs in hand-made files. Report it; identity in the world frame or skipping are both defensible (test t4).
- [ ] D43 informal propositions (not machine-checked): axes of different lists shall not be parallel; no two axes should intersect twice. A reader must not assume either (test t4 has a circle crossing a line twice).
- [ ] PredefinedType is informational: RADIAL = straight U, concentric-arc V; TRIANGULAR = U, V at 60°, W at 120°; "The instantiation of IfcGridAxis entities has to agree to the PredefinedType, if provided" (D43). Do not draw from the enum; draw the curves.

## 2. IfcGridAxis (identical in all three, X23/X4/S)

```
ENTITY IfcGridAxis;
  AxisTag   : OPTIONAL IfcLabel;
  AxisCurve : IfcCurve;
  SameSense : IfcBoolean;
 INVERSE PartOfW/PartOfV/PartOfU : SET [0:1] OF IfcGrid FOR WAxes/VAxes/UAxes;
         HasIntersections : SET [0:?] OF IfcVirtualGridIntersection FOR IntersectingAxes;
 WHERE WR1 : AxisCurve.Dim = 2;
       WR2 : (SIZEOF(PartOfU) = 1) XOR (SIZEOF(PartOfV) = 1) XOR (SIZEOF(PartOfW) = 1);
```

- [ ] **AxisTag is optional** — draw the axis, leave the label empty (tests t1, t3). Don't drop the axis.
- [ ] **AxisCurve is 2D** (WR1) and lies "within the XY plane of the position coordinate system defined by the IfcGrid" (D43 [prose 4.3 only]). Read z = 0 in grid coordinates; the grid's z comes from its placement.
- [ ] **SameSense**: "Defines whether the original sense of curve is used or whether it is reversed in the context of the grid axis." (D43) — `.F.` means the axis runs from the curve's END to its START. For a viewer drawing the tag at both ends it changes only which end is "start"; it must not move or drop anything. If tags are ever drawn at one end only, SameSense decides which.
- [ ] WR2: an axis belongs to exactly one list. (Note: an XOR of three booleans is also TRUE when all three are true — the rule as written does not exclude that; irrelevant for a reader.)
- [ ] The same IfcCurve instance may be shared by the axis and by the grid's FootPrint (D43 Fig. 32, and RV does exactly that). Don't draw it twice.

## 3. Axis curve types and boundedness

The schema allows **any IfcCurve** (`AxisCurve : IfcCurve`, X23/X4). D43: "Any curve can be used to define a grid axis, most common is the use of IfcLine for linear grids and IfcCircle for radial grids … The use of IfcOffsetCurve2D as underlying AxisCurve supports this concept." The FootPrint concept lists "IfcPolyline, IfcCircle, IfcTrimmedCurve (based on BasisCurve referencing IfcLine or IfcCircle), and IfcOffsetCurve2D" (D43).

| Curve | Bounded? | What the reader must do |
|---|---|---|
| IfcPolyline | yes | points as written; 2D. Revit writes this for straight grids (RV: `TrimCurvePreference.Use2DPolyLineOrTrim`). |
| IfcIndexedPolyCurve (IFC4+) | yes | `Points` = IfcCartesianPointList2D; honour `Segments` (IfcLineIndex / IfcArcIndex = 3-point arc). Revit writes it for Reference View (RV: `CreatePolyCurveFromCurve`). |
| IfcTrimmedCurve on IfcLine | yes | **parameter trims are scaled by IfcVector.Magnitude**: P = Pnt + t·Magnitude·Dir (D43 IfcLine: "The magnitude of the IfcVector affects the parameterization of the line"). With MasterRepresentation CARTESIAN the magnitude has no effect. Test t2 X2 (magnitude 2, trims 0..6 → ends at 12, not 6). |
| IfcTrimmedCurve on IfcCircle | yes | parameter = **angle in the file's plane angle unit** (t2 uses DEGREE); SenseAgreement TRUE = anticlockwise from Trim1 to Trim2, FALSE = clockwise (D43). Cyclic: 370° = 10°. Cartesian trims → angle via the circle's own Position. **[unverified]**: that IFC2X3 trims on conics are also in the file's plane angle unit (ifcopenshell assumes so; no 2x3 prose read). |
| IfcCircle (full) | closed | draw the whole circle; a straight axis crosses it twice (t4). |
| IfcOffsetCurve2D | as basis | "A positive value of distance defines an offset in the direction which is normal to the curve in the sense of an anti-clockwise rotation through 90 degrees from the tangent vector" (D43) = **positive is LEFT**. t2 X3: Distance −8 from (8,0)→(8,12) lies at x = 16. **ifcopenshell.geom 0.8.5 returns NO geometry for IfcOffsetCurve2D** (checked here), so a kernel-based reader silently loses these axes. |
| **IfcLine** | **NO** | "an unbounded line … The magnitude … does not bound the line" (D43). There are no end points. A viewer must choose an extent: recommended = span of the crossings with the other families' axes plus a margin (that is what `oracle.py` does), or the grid's FootPrint extent if it has one. It must never draw a fixed huge segment or skip the axis. t2 X1. |
| IFC2X3 WR43 on IfcTrimmedCurve | | `NOT('IFC2X3.IFCBOUNDEDCURVE' IN TYPEOF(BasisCurve))` (X23): in 2x3 a trimmed curve's basis is a line or conic, never a polyline. |

## 4. Where the axes live: placement

- [ ] **Axis curves are in the grid's object coordinate system**: "The XY plane of the 3D coordinate system is used to place the grid axes, which are 2D curves" (D43 IfcGrid). World = grid placement chain × (x, y, 0).
- [ ] **IfcLocalPlacement chain**: `PlacementRelTo` → parent placement, recursively (X23/X4). "If the PlacementRelTo is not given, then the IfcProduct is placed relatively to the coordinate system established by the IfcGeometricRepresentationContext of the IfcProject." (D43)
- [ ] Convention for IfcGrid: "it shall be placed relative to the local placement of its container, either IfcSite, IfcBuilding, or IfcBuildingStorey … it should be the same container element that is referenced by the IfcRelContainedInSpatialStructure" (D43 IfcLocalPlacement). Revit copies the storey's own placement onto the grid (RV: `CopyLocalPlacement(levelObjectPlacement)`), so the grid sits at the storey's elevation with the storey's full chain. A reader that drops any level of the chain (site rotation, storey elevation) puts grids in the wrong place — t1 has 4 levels with 30° + 15° + 90° rotations.
- [ ] **2D RelativePlacement** (IfcAxis2Placement2D) is legal: WR21 `IfcCorrectLocalPlacement` returns TRUE for a 2D placement under a 3D parent and TRUE with no parent; only 3D-under-2D is FALSE (X4 function text, R43 identical). A 2D placement = rotation about Z + XY shift, z offset 0 (t1 grid, t4 '2D absolut'). Axis2Placement3D defaults: Axis (0,0,1), RefDirection (1,0,0); RefDirection is projected orthogonal to Axis.
- [ ] **IfcGridPlacement** (placing *other* products on grid intersections): IFC2X3 `PlacementLocation, PlacementRefDirection?` (2 attrs); IFC4 PlacementRefDirection becomes `IfcGridPlacementDirectionSelect` (IfcDirection | IfcVirtualGridIntersection); **IFC4X3 adds `PlacementRelTo` as attribute 1** (moved up to IfcObjectPlacement) (S, D43). A grid itself is not placed with it, but a column may be; the viewer's geometry engine has to handle that, not the grid reader. [unverified] whether That Open/web-ifc supports IfcGridPlacement.
- [ ] **IfcLinearPlacement** exists only in IFC4X3 (S): `PlacementRelTo?, RelativePlacement : IfcAxis2PlacementLinear, CartesianPosition? : IfcAxis2Placement3D` — "Optional fallback … which may be used by importing applications that do not support linear placement" (D43). A grid reader that meets it should use CartesianPosition if present, else report.
- [ ] Shared placements: since IFC4 "the same instance of IfcObjectPlacement could simply be used to reduce exchange file size" (D43 PlacesObject, cardinality 0..n); in IFC2X3 `PlacesObject` is `[1:1]` (S).

## 5. The grid's Representation (FootPrint)

- [ ] **Optional** in all versions (`Representation : OPTIONAL IfcProductRepresentation`, S). A reader that only draws the representation loses every grid without one ('Plan 1 rutnät' in t3, both grids in t4, 'Radiellt' in t2).
- [ ] When present: `RepresentationIdentifier = 'FootPrint'`, `RepresentationType = 'GeometricCurveSet'`; one IfcGeometricCurveSet whose elements are the axis curves; optional IfcTextLiteral labels; curve styles via IfcStyledItem (D43 [prose 4.3 only]). Revit: one IfcGeometricCurveSet per axis, each holding **the same curve instance as the IfcGridAxis**, styled with the GridType's colour/width (RV).
- [ ] **What to draw: the IfcGridAxis curves** (always present, carry the tag and the U/V/W family). The FootPrint is a picture of them, may be absent, may carry extra/fewer curves, and has no tags. Use it at most for an IfcLine's extent and for styling.
- [ ] ifcopenshell.geom (0.8.5) produces the FootPrint only with `dimensionality = CURVES_SURFACES_AND_SOLIDS`; with default settings `create_shape` on an IfcGrid fails ("Failed to process shape").

## 6. Spatial structure

- [ ] Containment: `IfcRelContainedInSpatialStructure` (inverse `ContainedInStructure [0:1]`, all versions). Typical containers: IfcSite, IfcBuilding, IfcBuildingStorey (D43). Containment says **which storey**, not **where**: position is only from ObjectPlacement.
- [ ] IFC4X3: IfcGrid is an IfcPositioningElement. `IfcRelPositions` "does not affect the geometric representation of a product nor its geometrical placement … shall not be used to calculate the geometry of the placement" (D43). Ignore it for drawing.
- [ ] **One grid per storey is normal** (Revit: one IfcGrid per (level, grid-name override) — RV groups grids by every level whose elevation lies inside the grid's Z extent, so **one Revit grid line spanning N levels is exported into N IfcGrids, at N elevations**). A viewer showing all storeys draws the same line N times stacked; with a storey filter, it should show the grid of the storey in view. t3 has a grid per storey.
- [ ] Several grids in one file (t2, t4) must all be drawn; don't take only the first.

## 7. Context, units, georeferencing

- [ ] **Length unit**: IfcSIUnit with Prefix (MILLI → 0.001) or IfcConversionBasedUnit (e.g. FOOT 0.3048). Every coordinate (curve points, placement locations, offsets, circle radii, IfcVector.Magnitude, offset distances) scales by it. t1 mm, t3 ft, t4 mm.
- [ ] **Plane angle unit** (RADIAN or DEGREE conversion-based) governs parameter trims on circles (t2).
- [ ] **WorldCoordinateSystem**: "can be used to offset the project coordinate system from a global point of origin" (D43). Placements with no PlacementRelTo are relative to it. **ifcopenshell.geom with use-world-coords ignores it** (claude-kit ifc.md, Fresenius; reconfirmed here on t2: FootPrint came out without the (500, 200) offset). The rule for the viewer: **grids must use exactly the same choice as the model geometry**. If web-ifc/That Open ignore the WCS for elements, the grid reader must too. t2 has WCS (500, 200, 0) m; `start/end` vs `start_wcs/end_wcs` in its expected.json.
- [ ] **TrueNorth**: a 2D direction in the project XY plane; informational; "shall not be added to any transformation already applied by an IfcCoordinateOperation" (D43). It does not move geometry. A grid drawn with the model must not be rotated by it.
- [ ] **IfcMapConversion** (IFC4+; absent in IFC2X3, S): scale, then anticlockwise rotation θ = atan2(XAxisOrdinate, XAxisAbscissa), then +Eastings/Northings/OrthogonalHeight, from the engineering frame to the map CRS (D43; claude-kit ifc.md "Georeferencing"). Apply it to grids **only if** the model geometry is also map-converted. t2 has one (10°, E 150000, N 6580000).

## 8. What real exporters write

| Exporter | Fact | Source |
|---|---|---|
| Revit | One IfcGrid per (storey, name override "Default Grid"); a grid spanning several levels goes into each level's IfcGrid | RV `levelGrids` grouping |
| Revit | Grid placement = copy of the storey's IfcLocalPlacement | RV `CopyLocalPlacement` |
| Revit | Straight grids → IfcPolyline (2D), arcs → IfcTrimmedCurve; Reference View → IfcIndexedPolyCurve | RV `Use2DPolyLineOrTrim`, `CreatePolyCurveFromCurve` |
| Revit | Axes running opposite to the first axis of their family are **reversed and written with SameSense = .F.** — so `.F.` is common in Revit files | RV `sameSense` block |
| Revit | FootPrint GeometricCurveSet present, one set per axis, sharing the axis curve, styled from GridType | RV |
| Revit | Contained in the storey (or the building when no level matched) | RV `AddElement(..., levelInfo, ...)`, `gridLevelHandle` |
| ArchiCAD, Tekla | **[unverified]** — no source or real file read | — |

## 9. Test files (tests/) and what each catches

| File | Schema / units | Catches |
|---|---|---|
| t1_ifc2x3_mm_deep_chain | IFC2X3, mm | 4-level chain with rotations (site 30°, storey 15° + z 3 m, grid 2D placement 90°); SameSense .F.; untagged axis; FootPrint present (shared curves); 4 columns (one 0.144 m off-grid) and a wall on V "1" |
| t2_ifc4_m_radial_line_wcs_map | IFC4, m, DEGREE | two grids; radial grid with no representation, absolute placement, arcs trimmed by degree parameter and by Cartesian points; rectangular grid with unbounded IfcLine, magnitude-2 trimmed line, IfcOffsetCurve2D (−8), IfcIndexedPolyCurve, separate FootPrint polylines; non-identity WCS, TrueNorth, IfcMapConversion; 6 columns, 1 wall |
| t3_ifc4x3_ft_storeys_triangular | IFC4X3_ADD2, ft | grid per storey; site z 100 ft; triangular grid with W axes, rotated 45°, IfcIndexedPolyCurve, SameSense .F. on W1, untagged U axis; triple intersections; 3 columns, 1 wall |
| t4_ifc4_mm_noplacement_2d_circle | IFC4, mm | grid with no ObjectPlacement (fails HasPlacement on purpose); absolute 2D placement rotated −90°; full IfcCircle axis crossing a line twice |

Every axis in `*.expected.json` is in world metres (placement chain applied; `_wcs` variants add the
WCS), hand-computed in `gen_tests.py` and cross-checked by `check_expected.py` against
ifcopenshell.util.placement, `oracle.py` and the ifcopenshell.geom kernel (0 failures, 2026-12-16).
