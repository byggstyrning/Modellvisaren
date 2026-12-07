import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BIP_GROUP, BIP_VERSION, CATEGORY_COLUMN, SUBCATEGORY_COLUMN, bipIndex, classify, typeIdFits,
} from "../src/sheet/bip.js";
import { ATTRIBUTES, buildTable, columnKey } from "../src/sheet/rows.js";
import { attributeOf } from "../src/sheet/ifccsv.js";

/** A small list in bip-data.json's form: [discipline, category, subcategory, typeId, bsabe]. */
const LIST = [
  ["Bygg", "Bärverk", "Pelare, stål", "PSxx", "27.D/34"],
  ["Bygg", "Bärverk", "Balk, stål", "BSxx", "27.E/34"],
  ["Bygg", "Bärverk", "Innervägg, bärande", "IVBxx", "27.B"],
  ["Bygg", "Inre rumsbildande byggdelar", "Innervägg", "IVxx", "43.CB"],
  ["Bygg", "Inre rumsbildande byggdelar", "Innervägg, väggskikt för installationer", "IVIxx", "43.CB"],
  ["Bygg", "Inre rumsbildande byggdelar", "Nät och gallerväggar", "IVGxx", "43.CB"],
  ["Bygg", "Rumskomplettering", "Skåpbänk", "SBxx", "46.Z"],
];
const index = bipIndex(LIST);

test("a code BIP lists is its category and subcategory", () => {
  assert.deepEqual(classify(index, "27.D/34"), {
    discipline: "Bygg", category: "Bärverk", subcategory: "Pelare, stål", typeId: "PSxx", match: "exact",
  });
  assert.equal(classify(index, " 27.d/34 ").subcategory, "Pelare, stål", "spaces and case do not matter");
});

test("a code with a material BIP does not list is looked up without it", () => {
  const found = classify(index, "27.B/21");
  assert.equal(found.subcategory, "Innervägg, bärande");
  assert.equal(found.match, "base");
});

test("a code BIP does not list, nor without its material, is null", () => {
  assert.equal(classify(index, "45"), null);
  assert.equal(classify(index, "99.X/34"), null);
  assert.equal(classify(index, ""), null);
});

test("where a code is several types, the TypeID picks among them, and only among them", () => {
  const picked = classify(index, "43.CB", "IVG02");
  assert.equal(picked.subcategory, "Nät och gallerväggar");
  assert.equal(picked.match, "exact+typeid");
  // SB05 is BIP's SBxx (46.Z), but the element's code is a steel beam: the code decides.
  assert.equal(classify(index, "27.E/34", "SB05").subcategory, "Balk, stål");
});

test("several types the TypeID cannot tell apart give what they agree on", () => {
  const found = classify(index, "43.CB", "X1");
  assert.equal(found.category, "Inre rumsbildande byggdelar");
  assert.equal(found.subcategory, "Innervägg / Innervägg, väggskikt för installationer / Nät och gallerväggar");
  assert.equal(found.typeId, "");
});

test("a TypeID fits BIP's syntax by its letters, which must end where the pattern's do", () => {
  assert.ok(typeIdFits("IVG02", "IVGxx"));
  assert.ok(typeIdFits("KA012", "KA0xx"));
  assert.ok(typeIdFits("PS-01", "PSxx"));
  assert.ok(!typeIdFits("IVG02", "IVxx"), "IV is not IVG");
  assert.ok(!typeIdFits("D12", "DAxx"));
  assert.ok(!typeIdFits("KA112", "KA0xx"));
});

test("the bundled list is BIP's, with the codes the test models use", () => {
  assert.match(BIP_VERSION.version, /^\d+\.\d+/);
  const bundled = bipIndex();
  assert.equal(classify(bundled, "27.D/34").subcategory, "Pelare, stål");
  assert.equal(classify(bundled, "27.E/34").subcategory, "Balk, stål");
  assert.equal(classify(bundled, "27.F/11").subcategory, "Bjälklag");
});

const element = (guid, bsabe, typeId, length) => ({
  guid, model: 1, file: "k.ifc",
  attributes: [{ name: "Name", value: guid }],
  groups: [
    { name: "BIP", origin: "instance", properties: [{ name: "BSABe", value: bsabe }, ...(typeId ? [{ name: "TypeID", value: typeId }] : [])] },
    { name: "BaseQuantities", origin: "instance", properties: [{ name: "Length", value: length, number: true }] },
    { name: "Pset_ColumnCommon", origin: "instance", properties: [{ name: "IsExternal", value: "FALSE" }] },
    { name: "Material", origin: "instance", kind: "material", properties: [{ name: "Material", value: "Stål" }] },
  ],
});

test("a table with BSABe has the BIP categories, first of all its columns (Uppslag), then the BIP set and the quantities", () => {
  const { columns, rows } = buildTable([
    element("p1", "27.D/34", "PS02", "3.5"),
    element("b1", "27.E/34", "SB05", "6"),
    element("x1", "", "", "1"),
  ]);
  const category = columnKey(BIP_GROUP, CATEGORY_COLUMN);
  const sub = columnKey(BIP_GROUP, SUBCATEGORY_COLUMN);
  assert.equal(rows[0].values[category], "Bärverk");
  assert.equal(rows[0].values[sub], "Pelare, stål");
  assert.equal(rows[1].values[sub], "Balk, stål");
  assert.ok(!(sub in rows[2].values), "no code, no category");
  // A lookup's columns stand before every other, the element's attributes too (user, 2026-11-16).
  assert.deepEqual(columns.slice(0, 4).map((c) => `${c.group}/${c.name}`), [
    "bipkoder.se/Kategori", "bipkoder.se/Underkategori", "bipkoder.se/Disciplin", "bipkoder.se/Typbeteckning",
  ]);
  const sets = columns.filter((c) => c.group !== ATTRIBUTES).map((c) => `${c.group}/${c.name}`);
  assert.deepEqual(sets.slice(0, 7), [
    "bipkoder.se/Kategori", "bipkoder.se/Underkategori", "bipkoder.se/Disciplin", "bipkoder.se/Typbeteckning",
    "BIP/BSABe", "BIP/TypeID",
    "BaseQuantities/Length",
  ]);
  assert.equal(sets[7], "Material/Material");
  assert.equal(sets[8], "Pset_ColumnCommon/IsExternal");
});

test("a table without BSABe has no BIP columns, and a BIP column is no IFC attribute to export", () => {
  const { columns } = buildTable([{ guid: "a", model: 1, file: "a.ifc", attributes: [{ name: "Name", value: "a" }], groups: [] }]);
  assert.ok(!columns.some((c) => c.kind === "bip"));
  assert.deepEqual(attributeOf({ group: BIP_GROUP, name: CATEGORY_COLUMN, kind: "bip" }), { attribute: null, from: "bip" });
});
