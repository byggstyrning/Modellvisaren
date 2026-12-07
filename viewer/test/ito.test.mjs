import { test } from "node:test";
import assert from "node:assert/strict";
import { plain, readJavaObjects } from "../src/sheet/javaser.js";
import { itoToMall } from "../src/sheet/ito.js";
import { readQuery, unreadOf } from "../src/sheet/selector.js";

// ---------------------------------------------------------------- a stream written by hand

const utf = (text) => {
  const bytes = new TextEncoder().encode(text);
  return [bytes.length >> 8, bytes.length & 255, ...bytes];
};
const int = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];

test("Java's serialization: an ArrayList of strings, its size a field and its elements what writeObject wrote", () => {
  const bytes = new Uint8Array([
    0xac, 0xed, 0x00, 0x05,
    0x73, 0x72, ...utf("java.util.ArrayList"), 0x78, 0x81, 0xd2, 0x1d, 0x99, 0xc7, 0x61, 0x9d, 0x03,
    0x00, 0x01, 0x49, ...utf("size"), 0x78, 0x70,
    ...int(2),
    0x77, 0x04, ...int(2), 0x74, ...utf("Väggar"), 0x71, ...int(0x7e0002), 0x78,
  ]);
  const [list] = readJavaObjects(bytes);
  assert.equal(list.class, "java.util.ArrayList");
  assert.equal(list.fields.size, 2);
  // The second element is a reference back to the first string.
  assert.deepEqual(plain(list), ["Väggar", "Väggar"]);
});

test("Java's serialization: what is not a stream of it is said to be not", () => {
  assert.throws(() => readJavaObjects(new Uint8Array([0x50, 0x4b, 3, 4])), /Not Java serialization/);
});

// ---------------------------------------------------------------- an ItoSettings, as javaser.js gives one

const javaClass = (name) => ({ javaClass: name });
const list = (items) => ({ class: "java.util.ArrayList", fields: { size: items.length }, annotations: [{ block: new Uint8Array(4) }, ...items] });
const anEnum = (name, value) => ({ class: name, enum: value });
const SUM = anEnum("com.solibri.saf.plugins.itoplugin.data.ItoColumnValueOperator", "SUM");
const column = (kind, fields) => ({ class: `com.solibri.saf.plugins.itoplugin.data.${kind}`, fields: { isAscending: true, isEditable: false, ...fields }, annotations: [] });
const pset = (set, name, grouping, type = "java.lang.String", heading = `${set}.${name}`) => column("PropertySetColumn", {
  name: heading, isGrouping: grouping, operator: SUM, columnClass: javaClass(type), propertySetName: set, propertyName: name,
});
const ident = (name, grouping) => column("IdentificationTypeColumn", { name, isGrouping: grouping, identificationType: { fields: { ordinal: 0 } } });
const filter = (cls, state, operator = null, ref = null, values = [null]) => ({
  class: "com.solibri.saf.plugins.filteringplugin.ClassAndPropertyFilter",
  fields: {
    clazz: javaClass(cls), filterState: anEnum("ClassAndPropertyFilter$FilterState", state),
    operator: operator === null ? null : { fields: { ordinal: operator } }, propertyReference: ref,
  },
  annotations: values,
});
const propRef = (set, property) => ({ class: "PropertySetPropertyReference", fields: { propertySet: set, property } });
const SWALL = "com.solibri.sae.solibri.construction.SWall";
const ENTITY = "com.solibri.sae.redox.Entity";

const walls = {
  name: "31 (Stomme väggar) - K-nytt",
  componentClasses: list([javaClass(SWALL)]),
  columns: list([
    column("ComponentTypeColumn", { name: "Component", isGrouping: true }),
    pset("BIP", "BSAB83", true),
    ident("Floor", true),
    pset("BIP", "System Length", false, "com.solibri.saf.plugins.unitsettingplugin.LengthFormat"),
    pset("BaseQuantities", "GrossSideArea", false, "com.solibri.saf.plugins.unitsettingplugin.AreaFormat"),
    pset("BaseQuantities", "GrossSideArea", false, "com.solibri.saf.plugins.unitsettingplugin.AreaFormat"),
    column("CountColumn", { name: "Count", isGrouping: false, operator: SUM }),
    ident("BATID", false),
    ident("Model", true),
    column("CustomColorColumn", { name: "Color", isGrouping: false }),
  ]),
  filters: { class: "java.util.Vector", fields: { elementCount: 2, elementData: { array: [
    filter(SWALL, "include"),
    filter(ENTITY, "exclude", 6, propRef("BIP", "OP_Skuggobjekt"), [list(["Yes"])]),
  ] } } },
};

test("an ITO template as a mall: its classes and filters the query, its columns grouped, summed and counted", () => {
  const mall = itoToMall(walls, "x.ito", (sv) => sv);
  assert.equal(mall.name, "31 (Stomme väggar) - K-nytt");
  assert.equal(mall.query, 'IfcWall, BIP.OP_Skuggobjekt != "Yes"');
  assert.deepEqual(mall.columns, [
    { type: "GROUP", name: "class", format: "" },
    { type: "GROUP", name: "BIP.BSAB83", format: "" },
    { type: "GROUP", name: "storey.Name", format: "" },
    { type: "SUM", name: 'BIP."System Length"', format: "" },
    { type: "SUM", name: "BaseQuantities.GrossSideArea", format: "" },
    { type: "COUNT", name: "st", format: "" },
  ]);
  // The twice-taken area, Solibri's BATID and the model are said, not silently dropped.
  assert.equal(mall.notes.length, 3);
  // The query is one the table reads and can follow.
  assert.deepEqual(unreadOf(readQuery(mall.query)), []);
});

test("an ITO template's included property row is a condition, Entity its component types or every element", () => {
  const cladding = {
    ...walls,
    componentClasses: list([javaClass(ENTITY)]),
    filters: { class: "java.util.Vector", fields: { elementCount: 2, elementData: { array: [
      filter(ENTITY, "exclude", 6, propRef("BIP", "OP_Skuggobjekt"), [list(["Yes"])]),
      filter(ENTITY, "include", 11, propRef("BIP", "Workset"), ["Brandinklädnad"]),
    ] } } },
  };
  const mall = itoToMall(cladding, "", (sv) => sv);
  assert.equal(mall.query, 'IfcElement, BIP.Workset *= "Brandinklädnad", BIP.OP_Skuggobjekt != "Yes"');
  assert.deepEqual(unreadOf(readQuery(mall.query)), []);
});

test("an ITO filter on Solibri's Material is the query's material facet", () => {
  const beams = {
    ...walls,
    componentClasses: list([javaClass("com.solibri.sae.solibri.construction.SBeam")]),
    filters: { class: "java.util.Vector", fields: { elementCount: 1, elementData: { array: [
      filter("com.solibri.sae.solibri.construction.SBeam", "include", 11, { class: "IdentificationPropertyReference", fields: { type: { fields: { ordinal: 35 } } } }, ["Stål"]),
    ] } } },
  };
  const mall = itoToMall(beams, "", (sv) => sv);
  assert.equal(mall.query, 'IfcBeam, material *= "Stål"');
  assert.ok(!mall.notes.some((note) => note.includes("Stål")));
  assert.deepEqual(unreadOf(readQuery(mall.query)), []);
  // Another identification than Material: left out, and said.
  const other = { ...beams, filters: { class: "java.util.Vector", fields: { elementCount: 1, elementData: { array: [
    filter("com.solibri.sae.solibri.construction.SBeam", "include", 11, { class: "IdentificationPropertyReference", fields: { type: { fields: { ordinal: 33 } } } }, ["X"]),
  ] } } } };
  const left = itoToMall(other, "", (sv) => sv);
  assert.equal(left.query, "IfcBeam");
  assert.ok(left.notes.some((note) => note.includes("nr 33")));
});
