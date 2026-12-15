import { test } from "node:test";
import assert from "node:assert/strict";
import { INFO_KEY, infoSections, rememberedInfo } from "../src/info-panel.js";

const t = (sv) => sv;

test("an item's sections: attributes, type attributes, then its sets in order", () => {
  const item = {
    attributes: [{ name: "Name", value: "D01" }],
    typeAttributes: [{ name: "Tag", value: "123" }],
    groups: [
      { name: "Pset_DoorCommon", origin: "instance", properties: [{ name: "FireRating", value: "EI30" }] },
      { name: "Tom", origin: "instance", properties: [] },
      { name: "Pset_DoorCommon", origin: "type", properties: [{ name: "IsExternal", value: "FALSE" }] },
    ],
  };
  const sections = infoSections(item, t);
  assert.deepEqual(sections.map((s) => s.key), ["attributes", "type-attributes", "instance:Pset_DoorCommon", "type:Pset_DoorCommon"]);
  assert.equal(sections[0].open, true);
  assert.equal(sections[2].open, undefined);
  assert.equal(sections[3].origin, "type");
});

test("the GlobalId comes first among the attributes, once", () => {
  const [attributes] = infoSections({ guid: "1abc", attributes: [{ name: "Name", value: "D01" }, { name: "GlobalId", value: "1abc" }], groups: [] }, t);
  assert.deepEqual(attributes.rows.map((r) => r.name), ["GlobalId", "Name"]);
});

test("nothing picked, nothing to show", () => {
  assert.deepEqual(infoSections(null, t), []);
  assert.deepEqual(infoSections({ attributes: [], groups: [] }, t), []);
});

test("the remembered on or off: on, off, nothing, and storage that throws", () => {
  const store = (value) => ({ getItem: (key) => (key === INFO_KEY ? value : null) });
  assert.equal(rememberedInfo(store("on")), true);
  assert.equal(rememberedInfo(store("off")), false);
  assert.equal(rememberedInfo(store(null)), null);
  assert.equal(rememberedInfo({ getItem() { throw new Error("SecurityError"); } }), null);
});
