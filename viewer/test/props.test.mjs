import { test } from "node:test";
import assert from "node:assert/strict";
import { describe, show } from "../src/engine/props.js";

const v = (value, type) => ({ value, type });

test("attributes, instance sets and type sets come out grouped and in order", () => {
  const item = {
    _localId: v(12),
    _category: v("IFCWALL"),
    _guid: v("2O2Fr$t4X7Zf8NOew3FLOH"),
    Name: v("Basic Wall:Innervägg 70"),
    Tag: v("348201"),
    IsDefinedBy: [
      {
        _category: v("IFCELEMENTQUANTITY"),
        Name: v("Qto_WallBaseQuantities"),
        Quantities: [
          { Name: v("Length"), LengthValue: v(4.199999999999999) },
          { Name: v("GrossSideArea"), AreaValue: v(11.34) },
        ],
      },
      {
        _category: v("IFCPROPERTYSET"),
        Name: v("Pset_WallCommon"),
        HasProperties: [
          { Name: v("LoadBearing"), NominalValue: v(false) },
          { Name: v("IsExternal"), NominalValue: v(true) },
        ],
      },
      { _category: v("IFCRELDEFINESBYTYPE"), Name: v("not a set") },
    ],
    IsTypedBy: [
      {
        Name: v("Innervägg 70"),
        HasPropertySets: [
          { Name: v("Pset_WallCommon"), HasProperties: [{ Name: v("Reference"), NominalValue: v("IV70") }] },
        ],
      },
    ],
  };

  const out = describe(item, 12);
  assert.equal(out.category, "IFCWALL");
  assert.equal(out.guid, "2O2Fr$t4X7Zf8NOew3FLOH");
  assert.equal(out.name, "Basic Wall:Innervägg 70");
  assert.equal(out.type, "Innervägg 70");
  assert.deepEqual(out.attributes, [
    { name: "Name", value: "Basic Wall:Innervägg 70" },
    { name: "Tag", value: "348201" },
  ]);
  assert.deepEqual(out.groups.map((g) => [g.origin, g.name]), [
    ["instance", "Pset_WallCommon"],
    ["instance", "Qto_WallBaseQuantities"],
    ["type", "Pset_WallCommon"],
  ]);
  assert.deepEqual(out.groups[0].properties, [
    { name: "IsExternal", value: "TRUE" },
    { name: "LoadBearing", value: "FALSE" },
  ]);
  assert.deepEqual(out.groups[1].properties, [
    { name: "GrossSideArea", value: "11.34" },
    { name: "Length", value: "4.2" },
  ]);
});

test("a type filed under IsDefinedBy (fragments' default import) is read as the type", () => {
  const out = describe({
    IsDefinedBy: [
      { _category: v("IFCWALLTYPE"), Name: v("IV70"), HasPropertySets: [{ Name: v("Pset_WallCommon"), HasProperties: [{ Name: v("FireRating"), NominalValue: v("EI30") }] }] },
    ],
  }, 5);
  assert.equal(out.type, "IV70");
  assert.deepEqual(out.groups, [{ name: "Pset_WallCommon", origin: "type", properties: [{ name: "FireRating", value: "EI30" }] }]);
});

test("an item with no sets still describes", () => {
  const out = describe({ _category: v("IFCSLAB"), GlobalId: v("abc") }, 3);
  assert.equal(out.guid, "abc");
  assert.deepEqual(out.groups, []);
});

test("show handles lists and nulls; an unknown property kind keeps its value", () => {
  assert.equal(show(null), "");
  assert.equal(show([v("A"), v("B")]), "A, B");
  const out = describe({ IsDefinedBy: [{ Name: v("X"), HasProperties: [{ Name: v("Odd"), Whatever: v(7) }] }] }, 1);
  assert.deepEqual(out.groups[0].properties, [{ name: "Odd", value: "7" }]);
});
