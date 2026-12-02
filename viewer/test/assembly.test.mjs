import { test } from "node:test";
import assert from "node:assert/strict";
import { foldClasses, foldOf } from "../src/engine/assembly.js";
import { drawnClasses } from "../src/filter.js";

// Fragments' spatial structure: a level of classes (category, no id) under every item, items under each class.
const items = (category, ...nodes) => ({ category, children: nodes });
const item = (localId, ...children) => ({ localId, children });
const TREE = item(1,
  items("IFCBUILDINGSTOREY", item(2,
    items("IFCCURTAINWALL",
      item(10, items("IFCMEMBER", item(11), item(12)), items("IFCPLATE", item(13)), items("IFCDOOR", item(14, items("IFCMEMBER", item(15))))),
      item(20)),
    items("IFCWALL", item(30, items("IFCBUILDINGELEMENTPART", item(31)))),
    items("IFCDOOR", item(40)))));

test("a curtain wall's mullions and panels are its parts; a door in it and what is under the door are not", () => {
  const fold = foldOf(TREE);
  assert.deepEqual([...fold.partsOf], [[10, [11, 12, 13]]]);
  assert.deepEqual([...fold.assemblyOf.keys()], [11, 12, 13]);
  assert.equal(fold.assemblyOf.get(13), 10);
  // A wall's parts are not folded: only curtain walls are one element.
  assert.equal(fold.assemblyOf.has(31), false);
  // A curtain wall without parts is left alone.
  assert.equal(fold.partsOf.has(20), false);
  assert.deepEqual(foldOf(null), { partsOf: new Map(), assemblyOf: new Map() });
});

test("the classes: the curtain wall listed in its parts' stead, the door apart", () => {
  const found = { IFCCURTAINWALL: [10, 20], IFCMEMBER: [11, 12, 15], IFCPLATE: [13], IFCDOOR: [14, 40], IFCWALL: [30], IFCBUILDINGELEMENTPART: [31] };
  const drawn = [11, 12, 13, 14, 15, 30, 31, 40];
  const classes = foldClasses(drawnClasses(found, drawn), found, foldOf(TREE), drawn);
  assert.deepEqual(Object.fromEntries([...classes].map(([k, { ids }]) => [k, ids])), {
    IFCMEMBER: [15], IFCDOOR: [14, 40], IFCWALL: [30], IFCBUILDINGELEMENTPART: [31], IFCCURTAINWALL: [10],
  });
  assert.equal(classes.get("IFCCURTAINWALL").name, "IFCCURTAINWALL");
});
