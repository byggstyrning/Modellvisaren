import { test } from "node:test";
import assert from "node:assert/strict";
import { classesOf, conditionsOf, fieldOf, groupsOf, queryOf, valueOfInput, valueText, withClass } from "../src/sheet/query-edit.js";
import { contextOf, readQuery, selectRows } from "../src/sheet/selector.js";
import { ATTRIBUTES, FILE_COLUMN } from "../src/sheet/rows.js";

test("a query read into groups and written again is the same query", () => {
  for (const text of [
    'IfcWall, BIP.OP_Skuggobjekt != "Yes"',
    'IfcElement, BIP.Workset *= "Brandinklädnad", BIP.OP_Skuggobjekt != "Yes"',
    'IfcBeam + IfcColumn, BIP."System Length" > 3000',
    'IfcWall, Name = "Wall A", type != /.*200/, ! IfcWallStandardCase',
    'IfcSlab, Pset_SlabCommon.IsExternal = TRUE',
    'IfcBeam, material *= "Stål"',
  ]) {
    const { groups, editable } = groupsOf(text);
    assert.equal(editable, true, text);
    const again = queryOf(groups);
    // The same facets read from both (spacing may differ).
    assert.deepEqual(readQuery(again).lists.map((l) => l.facets), readQuery(text).lists.map((l) => l.facets), text);
  }
});

test("a group's classes are apart from its conditions; empty groups write nothing", () => {
  const { groups } = groupsOf('IfcWall, IfcSlab, BIP.Husdel = "A" + IfcBeam');
  assert.deepEqual(groups.map((g) => [classesOf(g).map((c) => c.cls), conditionsOf(g).length]), [[["IfcWall", "IfcSlab"], 1], [["IfcBeam"], 0]]);
  assert.equal(queryOf([...groups, { facets: [] }]), 'IfcWall, IfcSlab, BIP.Husdel = "A" + IfcBeam');
  // A class added goes after the group's classes, before its conditions.
  assert.equal(queryOf([withClass(groups[0], "IfcRoof")]), 'IfcWall, IfcSlab, IfcRoof, BIP.Husdel = "A"');
  assert.deepEqual(groupsOf("  "), { groups: [], editable: true });
});

test("values are written as the grammar reads them back: numbers and TRUE bare, the rest quoted, patterns in slashes", () => {
  assert.equal(valueText({ str: "3000" }), "3000");
  assert.equal(valueText({ str: "4,84" }), '"4,84"');
  assert.equal(valueText({ str: 'a "b"' }), '"a \\"b\\""');
  assert.equal(valueText({ special: true }), "TRUE");
  assert.equal(valueText(valueOfInput("/Plan 0.*/")), "/Plan 0.*/");
  assert.equal(valueText(valueOfInput("Stål")), '"Stål"');
});

test("a table column is a condition the query can say - a property, an attribute, the type, the class - or none", () => {
  assert.deepEqual(fieldOf({ group: "BIP", name: "BSABe" }), { kind: "property", pset: { str: "BIP" }, prop: { str: "BSABe" } });
  assert.deepEqual(fieldOf({ group: "Attribut", name: "Name" }), { kind: "attribute", name: "Name" });
  assert.deepEqual(fieldOf({ group: "Attribut", name: "Typ" }), { kind: "type" });
  assert.deepEqual(fieldOf({ group: "Attribut", name: "Klass" }), { kind: "entity" });
  assert.equal(fieldOf({ group: "Attribut", name: "Våning" }), null);
  assert.equal(fieldOf({ group: "bipkoder.se", name: "Kategori", kind: "bip" }), null);
  assert.deepEqual(fieldOf({ group: "Material", name: "Material", kind: "material" }), { kind: "material" });
});

test("a mall's own column is a condition where its path is a set and a name", () => {
  assert.deepEqual(fieldOf({ group: "IfcCSV", name: "BIP.BSAB83", kind: "mall", attribute: "BIP.BSAB83" }),
    { kind: "property", pset: { str: "BIP" }, prop: { str: "BSAB83" } });
  assert.deepEqual(fieldOf({ kind: "mall", attribute: 'BIP."System Length"' }).prop, { str: "System Length" });
  assert.equal(fieldOf({ kind: "mall", attribute: "storey.Name" }), null);
  assert.equal(fieldOf({ kind: "mall", attribute: "class" }), null);
});

test("a condition on a lookup's column is said on its key: the keys with that value, as a pattern the selector reads", async () => {
  const { lookupCondition, keysPattern } = await import("../src/sheet/query-edit.js");
  const { compare } = await import("../src/sheet/selector.js");
  const entries = [["27.E", "Balkstommar"], ["27.E/34", "Balkstommar - element av stål"], ["27.C", "Stomytterväggar"]];
  const steel = lookupCondition(entries, "=", "Balkstommar - element av stål", true);
  assert.deepEqual(steel.keys, ["27.E/34"]);
  assert.equal(steel.cmp, "=");
  const facet = groupsOf(`IfcBeam, BIP.BSABe = /${steel.value.regex}/`).groups[0].facets[1];
  assert.equal(compare("27.E/34", facet.cmp, facet.value), true);
  assert.equal(compare("27.e/34", facet.cmp, facet.value), true);
  assert.equal(compare("27.E/21", facet.cmp, facet.value), false);
  // Contains, and the base: 27.E is 27.E/21 too where the lookup tries without the material - and never 27.EB.
  const frames = lookupCondition(entries, "*=", "balkstommar", true);
  assert.deepEqual(frames.keys, ["27.E", "27.E/34"]);
  assert.equal(compare("27.E/21", "=", frames.value), true);
  assert.equal(compare("27.EB", "=", frames.value), false);
  assert.equal(compare("27.C", "=", frames.value), false);
  // Is not: the same keys, the comparison turned.
  assert.equal(lookupCondition(entries, "!=", "Stomytterväggar").cmp, "!=");
  assert.ok(lookupCondition(entries, "=", "Finns inte").error);
  assert.ok(lookupCondition(entries, ">", "x").error);
  assert.equal(keysPattern(["27.E/34"]), String.raw`(?i)(?:27\.E\W34)$`);
});

test("a condition is added as \"or\": a group of its own with the same classes, unless its group has none yet", async () => {
  const { withCondition, splitAt, joinUp } = await import("../src/sheet/query-edit.js");
  const a = { kind: "property", pset: { str: "BIP" }, prop: { str: "OP_Infill" }, cmp: "=", value: { str: "Yes" } };
  const b = { kind: "property", pset: { str: "BIP" }, prop: { str: "Workset" }, cmp: "=", value: { str: "A1" } };
  let { groups, at } = withCondition([], 0, a);
  assert.equal(queryOf(groups), 'BIP.OP_Infill = "Yes"');
  ({ groups, at } = withCondition(groups, 0, b));
  assert.equal(at, 1);
  assert.equal(queryOf(groups), 'BIP.OP_Infill = "Yes" + BIP.Workset = "A1"');
  // With classes: the new group has them too; a group of classes alone takes the condition.
  const walls = groupsOf("IfcWall").groups;
  assert.equal(queryOf(withCondition(walls, 0, a).groups), 'IfcWall, BIP.OP_Infill = "Yes"');
  assert.equal(queryOf(withCondition(groupsOf('IfcWall, BIP.OP_Infill = "Yes"').groups, 0, b).groups), 'IfcWall, BIP.OP_Infill = "Yes" + IfcWall, BIP.Workset = "A1"');
  // "och" and "eller" turned, both ways.
  const anded = groupsOf('IfcWall, BIP.OP_Infill = "Yes", BIP.Workset = "A1"').groups;
  const ored = splitAt(anded, 0, 2);
  assert.equal(queryOf(ored), 'IfcWall, BIP.OP_Infill = "Yes" + IfcWall, BIP.Workset = "A1"');
  assert.equal(queryOf(joinUp(ored, 1)), 'IfcWall, BIP.OP_Infill = "Yes", BIP.Workset = "A1"');
});

test("Modell is a condition of its own, on the file an element is in (ours, not IfcOpenShell's)", () => {
  assert.deepEqual(fieldOf({ key: "k", group: ATTRIBUTES, name: FILE_COLUMN }), { kind: "model" });
  const text = 'IfcWall, BIP.Husdel = "A", model = "K1-200.ifc"';
  const { groups, editable } = groupsOf(text);
  assert.equal(editable, true);
  assert.deepEqual(readQuery(queryOf(groups)).lists.map((l) => l.facets), readQuery(text).lists.map((l) => l.facets));
  const rows = [
    { guid: "a", category: "IFCWALL", file: "A1-400.ifc", files: ["A1-400.ifc"], values: {} },
    { guid: "b", category: "IFCWALL", file: "K1-200.ifc", files: ["K1-200.ifc"], values: {} },
    { guid: "c", category: "IFCWALL", file: "A1-400.ifc", files: ["A1-400.ifc", "K1-200.ifc"], values: {} },
  ];
  const ctx = contextOf([], { classNames: new Map([["IFCWALL", "IfcWall"]]) });
  const pick = (query) => selectRows(readQuery(query), rows, ctx).map((row) => row.guid);
  assert.deepEqual(pick('IfcWall, model = "K1-200.ifc"'), ["b", "c"]);
  assert.deepEqual(pick('IfcWall, model != "K1-200.ifc"'), ["a"]);
  assert.deepEqual(pick('IfcWall, model *= "A1"'), ["a", "c"]);
});
