import { test } from "node:test";
import assert from "node:assert/strict";
import { classesUnder } from "../src/engine/schema.js";
import { associationIds, associationNode, describe } from "../src/engine/props.js";
import { ATTRIBUTES, buildTable, columnKey } from "../src/sheet/rows.js";
import { attributeOf } from "../src/sheet/ifccsv.js";

const attr = (value) => ({ value });

test("the classes of a kind are read off the schema, whichever schema has them", () => {
  const types = classesUnder(["IfcTypeObject"]);
  // An IFC2x3 door's type and a window's are styles; IFC4's are types. Both are types of the schema.
  for (const name of ["IFCDOORSTYLE", "IFCWINDOWSTYLE", "IFCDOORTYPE", "IFCWALLTYPE", "IFCTYPEPRODUCT"]) {
    assert.ok(types.has(name), name);
  }
  assert.ok(!types.has("IFCWALL") && !types.has("IFCPROPERTYSET"));
  const properties = classesUnder(["IfcProperty", "IfcPhysicalQuantity", "IfcPropertyDefinition"]);
  for (const name of ["IFCPROPERTYSINGLEVALUE", "IFCPROPERTYENUMERATEDVALUE", "IFCPROPERTYLISTVALUE", "IFCPROPERTYBOUNDEDVALUE", "IFCCOMPLEXPROPERTY",
    "IFCQUANTITYAREA", "IFCPHYSICALCOMPLEXQUANTITY", "IFCPROPERTYSET", "IFCELEMENTQUANTITY", "IFCDOORLININGPROPERTIES", "IFCWINDOWPANELPROPERTIES"]) {
    assert.ok(properties.has(name), name);
  }
  assert.ok(classesUnder(["IfcGroup"]).has("IFCZONE") && classesUnder(["IfcClassificationReference"]).has("IFCCLASSIFICATIONREFERENCE"));
  assert.equal(classesUnder(["IfcNoSuchThing"]).size, 0);
});

/** A wall as fragments gives it: classified in two systems, of a layer set, in a group; its type classified too, and of a material. */
const WALL = {
  _category: attr("IFCWALL"), _guid: attr("g1"), Name: attr("Vägg 1"),
  IsDefinedBy: [{
    _category: attr("IFCWALLTYPE"), _localId: attr(50), Name: attr("IV 70"),
    HasAssociations: [{ _category: attr("IFCCLASSIFICATIONREFERENCE"), _localId: attr(13) }, { _category: attr("IFCMATERIAL"), _localId: attr(34) }],
  }],
  HasAssociations: [
    { _category: attr("IFCCLASSIFICATIONREFERENCE"), _localId: attr(11) },
    { _category: attr("IFCCLASSIFICATIONREFERENCE"), _localId: attr(12) },
    { _category: attr("IFCMATERIALLAYERSETUSAGE"), _localId: attr(20) },
  ],
  HasAssignments: [{ _category: attr("IFCZONE"), _localId: attr(40), Name: attr("Brandcell 3") }],
};
const layer = (id, material) => [id, associationNode({ _category: attr("IFCMATERIALLAYER"), Material: [{ _category: attr("IFCMATERIAL"), _localId: attr(material) }] })];
const reference = (id, code, name, source) => [id, associationNode({
  _category: attr("IFCCLASSIFICATIONREFERENCE"), ...code, Name: attr(name),
  ReferencedSource: [{ _category: attr("IFCCLASSIFICATION"), _localId: attr(source) }],
  // The elements that have it: never followed.
  ClassificationForObjects: [{ _category: attr("IFCWALL"), _localId: attr(900) }],
})];
/** What was read of each of them, as model.js keeps it. */
const NODES = new Map([
  reference(11, { ItemReference: attr("B") }, "Väggsystem", 1),
  reference(12, { Identification: attr("AD") }, "Väggkonstruktion", 2),
  reference(13, { ItemReference: attr("X") }, "Typens", 1),
  [1, associationNode({ _category: attr("IFCCLASSIFICATION"), Name: attr("CoClass_FS") })],
  [2, associationNode({ _category: attr("IFCCLASSIFICATION"), Name: attr("CoClass_KS") })],
  [20, associationNode({ _category: attr("IFCMATERIALLAYERSETUSAGE"), ForLayerSet: [{ _category: attr("IFCMATERIALLAYERSET"), _localId: attr(21) }] })],
  [21, associationNode({
    _category: attr("IFCMATERIALLAYERSET"), LayerSetName: attr("IV 70"),
    MaterialLayers: [22, 23, 24].map((id) => ({ _category: attr("IFCMATERIALLAYER"), _localId: attr(id) })),
  })],
  layer(22, 31), layer(23, 32), layer(24, 31),
  [31, associationNode({ _category: attr("IFCMATERIAL"), Name: attr("Gips") })],
  [32, associationNode({ _category: attr("IFCMATERIAL"), Name: attr("Stålregel") })],
  [34, associationNode({ _category: attr("IFCMATERIAL"), Name: attr("Typens material") })],
]);

test("what is read of a classification or a material is what it says and what it leads on to, not the elements that have it", () => {
  assert.deepEqual(NODES.get(11), { category: "IFCCLASSIFICATIONREFERENCE", attributes: { ItemReference: "B", Name: "Väggsystem" }, children: [1] });
  assert.deepEqual(NODES.get(21).children, [22, 23, 24]);
  // Every one an element and its type point at is asked for.
  assert.deepEqual(associationIds(WALL), [11, 12, 20, 40, 13, 34]);
});

test("an element says what it is classified as, a system a property; what it is made of, layer by layer; and the groups it is in", () => {
  const out = describe(WALL, 7, NODES);
  assert.equal(out.type, "IV 70");
  assert.deepEqual(out.groups.filter((g) => g.kind), [
    // The element's own class of a system counts over its type's (B, not X).
    { name: "Klassificering", origin: "instance", kind: "classification", properties: [{ name: "CoClass_FS", value: "B Väggsystem" }, { name: "CoClass_KS", value: "AD Väggkonstruktion" }] },
    // The layers in their order, a material as often as it is a layer: as IfcCSV's materials.Name has them.
    { name: "Material", origin: "instance", kind: "material", properties: [{ name: "Material", value: "Gips, Stålregel, Gips" }] },
    { name: "Grupp", origin: "instance", kind: "group", properties: [{ name: "Grupp", value: "Brandcell 3" }] },
  ]);
  // Without what was read of them there is nothing to say, and nothing is said.
  assert.deepEqual(describe(WALL, 7).groups.filter((g) => g.kind).map((g) => g.name), ["Grupp"]);
  // An element that says no material itself has its type's.
  const bare = { ...WALL, HasAssociations: [] };
  assert.deepEqual(describe(bare, 7, NODES).groups.filter((g) => g.kind).map((g) => g.properties[0].value), ["X Typens", "Typens material", "Brandcell 3"]);
});

test("they are columns of the table, and IfcCSV is asked for the material in its own word", () => {
  const item = { ...describe(WALL, 7, NODES), file: "a.ifc", model: 1 };
  const { columns, rows } = buildTable([item]);
  const material = columns.find((c) => c.kind === "material");
  assert.deepEqual(material, { key: columnKey("Material", "Material"), group: "Material", name: "Material", kind: "material" });
  assert.equal(rows[0].values[material.key], "Gips, Stålregel, Gips");
  assert.equal(rows[0].values[columnKey("Klassificering", "CoClass_FS")], "B Väggsystem");
  assert.deepEqual(attributeOf(material), { attribute: "materials.Name", from: "material" });
  // A system a column is not something IfcCSV gives: it has an element's classes as one list.
  assert.deepEqual(attributeOf(columns.find((c) => c.kind === "classification")), { attribute: null, from: "classification" });
  assert.deepEqual(attributeOf(columns.find((c) => c.kind === "group")), { attribute: null, from: "group" });
  // A property set that happens to be called Material is a set like any other.
  assert.deepEqual(attributeOf({ key: columnKey("Material", "Finish"), group: "Material", name: "Finish" }), { attribute: "Material.Finish", from: "set" });
  assert.ok(columns.some((c) => c.group === ATTRIBUTES && c.name === "Typ"));
});

test("a quantity made of others says what it is made of: a wall's layer is its width", () => {
  const out = describe({
    _category: attr("IFCWALL"),
    IsDefinedBy: [{
      _category: attr("IFCELEMENTQUANTITY"), Name: attr("Qto_WallBaseQuantities"),
      Quantities: [
        { _category: attr("IFCQUANTITYLENGTH"), Name: attr("Length"), LengthValue: attr(4200) },
        { _category: attr("IFCPHYSICALCOMPLEXQUANTITY"), Name: attr("Gips"), Discrimination: attr("Layer"),
          HasQuantities: [{ _category: attr("IFCQUANTITYLENGTH"), Name: attr("Width"), LengthValue: attr(13.000000000000002) }] },
        { _category: attr("IFCPHYSICALCOMPLEXQUANTITY"), Name: attr("Regel"), Discrimination: attr("Layer"),
          HasQuantities: [{ _category: attr("IFCQUANTITYLENGTH"), Name: attr("Width"), LengthValue: attr(45) }, { _category: attr("IFCQUANTITYAREA"), Name: attr("Area"), AreaValue: attr(2.5) }] },
      ],
    }],
  }, 1);
  assert.deepEqual(out.groups[0].properties, [
    // One member: its value, still a number. Not the word that says what kind of part it is (Layer).
    { name: "Gips", value: "13", number: true, complex: true },
    { name: "Length", value: "4200", number: true },
    { name: "Regel", value: "Width: 45, Area: 2.5", complex: true },
  ]);
  const { columns, rows } = buildTable([{ ...out, guid: "g", file: "a.ifc", model: 1 }]);
  const layer = columns.find((c) => c.name === "Gips");
  assert.equal(layer.kind, "complex");
  assert.equal(rows[0].values[layer.key], 13);
  // IfcCSV has only a dump of its insides for it: the column is the app's own, and not in a mall.
  assert.deepEqual(attributeOf(layer), { attribute: null, from: "complex" });
  assert.deepEqual(attributeOf(columns.find((c) => c.name === "Length")), { attribute: "Qto_WallBaseQuantities.Length", from: "set" });
});
