import { test } from "node:test";
import assert from "node:assert/strict";
import { ATTRIBUTES, MISSING, drawnClasses, flatten, keeps, keyOf, properties, splitKey, values } from "../src/filter.js";

const wall = (isExternal, fire, typeFire) => ({
  attributes: [{ name: "Name", value: "Basic Wall" }, { name: "ObjectType", value: "Innervägg 70" }],
  groups: [
    ...(isExternal === undefined ? [] : [{
      name: "Pset_WallCommon", origin: "instance",
      properties: [{ name: "IsExternal", value: isExternal }, ...(fire ? [{ name: "FireRating", value: fire }] : [])],
    }]),
    ...(typeFire ? [{ name: "Pset_WallCommon", origin: "type", properties: [{ name: "FireRating", value: typeFire }] }] : []),
  ],
});

test("a key splits back into its group and name", () => {
  assert.deepEqual(splitKey(keyOf("Pset_WallCommon", "IsExternal")), { group: "Pset_WallCommon", name: "IsExternal" });
  assert.deepEqual(splitKey(keyOf(ATTRIBUTES, "Name")), { group: "", name: "Name" });
});

test("only classes with drawn elements are kept, IfcWall and IFCWALL as one", () => {
  const classes = drawnClasses({
    IFCWALL: [1, 2],
    IfcWall: [3],
    IFCWALLTYPE: [10],
    IFCPROPERTYSET: [20, 21],
  }, [1, 2, 3]);
  assert.deepEqual([...classes.keys()], ["IFCWALL"]);
  assert.deepEqual(classes.get("IFCWALL").ids, [1, 2, 3]);
});

test("the instance's value wins over its type's in a set of the same name", () => {
  const row = flatten(wall("TRUE", "EI60", "EI30"));
  assert.equal(row.get(keyOf("Pset_WallCommon", "FireRating")), "EI60");
  assert.equal(row.get(keyOf(ATTRIBUTES, "ObjectType")), "Innervägg 70");
  // The type's value where the instance has none.
  assert.equal(flatten(wall("TRUE", undefined, "EI30")).get(keyOf("Pset_WallCommon", "FireRating")), "EI30");
});

test("properties are counted, attributes first, then by set and name", () => {
  const rows = [flatten(wall("TRUE", "EI60")), flatten(wall("FALSE")), flatten(wall(undefined))];
  assert.deepEqual(properties(rows).map(({ group, name, count }) => [group, name, count]), [
    ["", "Name", 3],
    ["", "ObjectType", 3],
    ["Pset_WallCommon", "FireRating", 1],
    ["Pset_WallCommon", "IsExternal", 2],
  ]);
});

test("values are counted, the commonest first and the missing last", () => {
  const rows = [wall("TRUE"), wall("FALSE"), wall("TRUE"), wall(undefined)].map(flatten);
  assert.deepEqual(values(rows, keyOf("Pset_WallCommon", "IsExternal")), [
    { value: "TRUE", count: 2 },
    { value: "FALSE", count: 1 },
    { value: MISSING, count: 1 },
  ]);
});

test("a choice keeps the rows with a chosen value, and the missing only when chosen", () => {
  const key = keyOf("Pset_WallCommon", "IsExternal");
  const external = flatten(wall("TRUE"));
  const none = flatten(wall(undefined));
  assert.equal(keeps(external, key, new Set(["TRUE"])), true);
  assert.equal(keeps(external, key, new Set(["FALSE"])), false);
  assert.equal(keeps(none, key, new Set(["TRUE"])), false);
  assert.equal(keeps(none, key, new Set([MISSING])), true);
  // An element not read yet counts as one without the property.
  assert.equal(keeps(undefined, key, new Set([MISSING])), true);
});
