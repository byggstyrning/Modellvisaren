import { test } from "node:test";
import assert from "node:assert/strict";
import { tableBuilder } from "../src/sheet/rows.js";
import { contextOf } from "../src/sheet/selector.js";
import { DEFAULT_RULES, checkRule, checkRules, failuresOf, filledRule, keptRules, withoutGlobal } from "../src/sheet/check.js";

const text = (name, value) => ({ name, value });
const bip = (props) => ({ name: "BIP", origin: "instance", properties: props });
const ITEMS = [
  { guid: "wall1", category: "IFCWALL", attributes: [text("Name", "V1")], typeAttributes: [], groups: [bip([text("BSABe", "27.C"), text("TypeID", "1")])] },
  { guid: "wall2", category: "IFCWALL", attributes: [text("Name", "V2")], typeAttributes: [], groups: [bip([text("TypeID", "2")])] },
  { guid: "slab1", category: "IFCSLAB", attributes: [text("Name", "P1")], typeAttributes: [], groups: [bip([text("BSABe", ""), text("OP_Skuggobjekt", "Yes")])] },
  { guid: "door1", category: "IFCDOOR", attributes: [text("Name", "D1")], typeAttributes: [], groups: [] },
  { guid: "room1", category: "IFCSPACE", attributes: [text("Name", "R1")], typeAttributes: [], groups: [] },
].map((item) => ({ ...item, model: 1, file: "a.ifc" }));
const NAMES = new Map([["IFCWALL", "IfcWall"], ["IFCSLAB", "IfcSlab"], ["IFCDOOR", "IfcDoor"], ["IFCSPACE", "IfcSpace"]]);
const built = tableBuilder({ classes: NAMES }).add(ITEMS).table();
const ctx = contextOf(built.columns, { classNames: NAMES });
const guids = (rows) => rows.map((row) => row.guid);

test("a rule checks the elements of its classes and fails those its whole query does not select", () => {
  const { checked, failing } = checkRule("IfcElement, BIP.BSABe != NULL", built.rows, ctx);
  // A room is no element: not checked. An empty value is no value.
  assert.deepEqual(guids(checked), ["wall1", "wall2", "slab1", "door1"]);
  assert.deepEqual(guids(failing), ["wall2", "slab1", "door1"]);
  assert.deepEqual(guids(checkRule("IfcWall, BIP.TypeID != NULL", built.rows, ctx).failing), []);
  // A rule without a class checks every element there is.
  assert.equal(checkRule("BIP.BSABe != NULL", built.rows, ctx).checked.length, 5);
  // Groups are "or": a wall passes on either.
  assert.deepEqual(guids(checkRule('IfcWall, BIP.BSABe = "27.C" + IfcWall, BIP.TypeID = "2"', built.rows, ctx).failing), []);
});

test("the rules that are on, each its failing elements, one that cannot be read said and nothing failed", () => {
  const rules = [...keptRules(undefined), { id: "x", name: "Trasig", query: "IfcWall, BIP.", on: true }, { id: "off", name: "Av", query: "IfcElement, Name = Z", on: false }];
  const results = checkRules(rules, built.rows, ctx);
  assert.deepEqual(results.map((r) => r.rule.id), ["bip-bsabe", "bip-typeid", "x"]);
  assert.deepEqual(guids(results[1].failing), ["slab1", "door1"]);
  assert.ok(results[2].error);
  const failures = failuresOf(results);
  assert.deepEqual(failures.get("door1"), ["BIP.BSABe ifylld", "BIP.TypeID ifylld"]);
  assert.deepEqual(failures.get("wall2"), ["BIP.BSABe ifylld"]);
  assert.equal(failures.has("wall1"), false);
  assert.deepEqual([...failuresOf(results, "bip-typeid").keys()], ["slab1", "door1"]);
});

test("kept rules: the defaults where none were kept, an empty list kept as empty", () => {
  assert.deepEqual(keptRules(undefined).map((r) => r.id), DEFAULT_RULES.map((r) => r.id));
  assert.deepEqual(keptRules([]), []);
  assert.deepEqual(keptRules([{ query: "IfcWall", on: false }, null]), [{ id: "rule-0", name: "IfcWall", query: "IfcWall", on: false }]);
});

test("a filled-in rule from a field", () => {
  const rule = filledRule({ kind: "property", pset: { str: "BIP" }, prop: { str: "System Length" } }, "BIP.System Length", DEFAULT_RULES);
  assert.equal(rule.query, 'IfcElement, BIP."System Length" != NULL');
  assert.equal(rule.name, "BIP.System Length ifylld");
  assert.equal(rule.id, "rule-3");
  assert.equal(filledRule({ kind: "material" }, "Material").query, "IfcElement, material != NULL");
});

test("the global filter leaves out what it selects; none, or one that does not read, leaves out nothing", () => {
  const out = withoutGlobal('BIP.OP_Skuggobjekt = "Yes"', built.rows, ctx);
  assert.equal(out.left, 1);
  assert.deepEqual(guids(out.rows), ["wall1", "wall2", "door1", "room1"]);
  assert.equal(withoutGlobal("", built.rows, ctx).rows, built.rows);
  const broken = withoutGlobal("BIP.", built.rows, ctx);
  assert.equal(broken.rows, built.rows);
  assert.ok(broken.error);
});
