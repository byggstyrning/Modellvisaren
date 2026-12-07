import { test } from "node:test";
import assert from "node:assert/strict";
import { tableBuilder } from "../src/sheet/rows.js";
import {
  QueryError, classesOf, compare, contextOf, parsePath, parseQuery, pyRegex, readQuery, selectRows, unreadOf, valueAt, withFacets,
} from "../src/sheet/selector.js";

// What the viewer reads of five elements (engine/props.js describe): two walls with a type, a wall of a class
// under IfcWall, a slab, and a door with a truth and a quantity. tools/check_ifccsv.py holds the same port
// to IfcOpenShell itself; these hold it still.
const text = (name, value) => ({ name, value });
const num = (name, value) => ({ name, value: String(value), number: true });
const bool = (name, value) => ({ name, value: value ? "TRUE" : "FALSE", boolean: true });
const ITEMS = [
  {
    guid: "0wall1aaaaaaaaaaaaaaaa", category: "IFCWALL", type: "IV 70", storey: "Plan 1", building: "Hus A",
    attributes: [text("Name", "Vägg 9"), text("Tag", "0101"), text("PredefinedType", "PARTITIONING")],
    typeAttributes: [text("Name", "IV 70"), text("PredefinedType", "SOLIDWALL")],
    groups: [{ name: "Kinds", origin: "instance", properties: [num("Width", 1010), bool("IsExternal", true), text("Fire Rating", "EI30")] }],
  },
  {
    guid: "1wall2aaaaaaaaaaaaaaaa", category: "IFCWALL", type: "YV 200", storey: "Plan 2", building: "Hus A",
    attributes: [text("Name", "Ångvägg"), text("PredefinedType", "USERDEFINED"), text("ObjectType", "Special")],
    typeAttributes: [text("Name", "YV 200"), text("PredefinedType", "NOTDEFINED")],
    groups: [{ name: "Kinds", origin: "instance", properties: [num("Width", 2500), bool("IsExternal", false), text("Fire Rating", "EI60")] }],
  },
  {
    guid: "2std3aaaaaaaaaaaaaaaaa", category: "IFCWALLSTANDARDCASE", attributes: [text("Name", "Another class")], typeAttributes: [], groups: [],
  },
  {
    guid: "3slab4aaaaaaaaaaaaaaaa", category: "IFCSLAB", storey: "Plan 1", building: "Hus B", attributes: [text("Name", "Platta")], typeAttributes: [],
    groups: [{ name: "Kinds", origin: "instance", properties: [num("Width", 250), num("Area", 20.5)] }],
  },
  {
    guid: "0door5aaaaaaaaaaaaaaaa", category: "IFCDOOR", type: "D10", storey: "Plan 1", building: "Hus A",
    attributes: [text("Name", "Dörr 1")], typeAttributes: [text("Name", "D10")],
    groups: [
      { name: "Pset_DoorCommon", origin: "type", properties: [text("FireRating", "EI30"), bool("IsExternal", false)] },
      { name: "Pset_DoorCommon", origin: "instance", properties: [bool("IsExternal", true)] },
      { name: "Material", origin: "instance", kind: "material", properties: [text("Material", "Trä, Stål")] },
    ],
  },
].map((item) => ({ ...item, model: 1, file: "a.ifc" }));

const NAMES = new Map([["IFCWALL", "IfcWall"], ["IFCWALLSTANDARDCASE", "IfcWallStandardCase"], ["IFCSLAB", "IfcSlab"], ["IFCDOOR", "IfcDoor"]]);
const built = tableBuilder({ classes: NAMES }).add(ITEMS).table();
const ctx = contextOf(built.columns, { classNames: NAMES });
const names = (query) => selectRows(readQuery(query), built.rows, ctx).map((row) => row.values["Attribut\u2063Name"]);

test("classes take the classes under them; one class alone is asked for by name; lists are a union", () => {
  assert.deepEqual(names("IfcWall"), ["Vägg 9", "Ångvägg", "Another class"]);
  assert.deepEqual(names("IfcWall, query:class=IfcWall"), ["Vägg 9", "Ångvägg"]);
  assert.deepEqual(names("IfcWALL, ! IfcWallStandardCase"), ["Vägg 9", "Ångvägg"]);
  assert.deepEqual(names("IfcSlab + IfcDoor +"), ["Platta", "Dörr 1"]);
  assert.deepEqual(names("! IfcWall"), []);
  assert.deepEqual(names("IfcWall, ! 0wall1aaaaaaaaaaaaaaaa"), ["Ångvägg", "Another class"]);
  assert.deepEqual(names("3slab4aaaaaaaaaaaaaaaa"), ["Platta"]);
});

test("a facet before any class narrows every element, as IfcOpenShell starts from every product", () => {
  assert.deepEqual(names("Kinds.Width > 1000"), ["Vägg 9", "Ångvägg"]);
  assert.deepEqual(names("Name *= vägg, IfcSlab"), ["Ångvägg", "Platta"]);
  assert.deepEqual(classesOf(readQuery("Kinds.Width > 1000"), [{ key: "IFCWALL" }, { key: "IFCDOOR" }]).all, true);
  const asked = classesOf(readQuery("IfcWall, Name = x + IfcDoor"), [{ key: "IFCWALL" }, { key: "IFCWALLSTANDARDCASE" }, { key: "IFCSLAB" }, { key: "IFCDOOR" }]);
  assert.deepEqual([asked.all, [...asked.keys]], [false, ["IFCWALL", "IFCWALLSTANDARDCASE", "IFCDOOR"]]);
});

test("TRUE is a truth and \"TRUE\" a word, a number is compared as a number, and != keeps what has no value", () => {
  assert.deepEqual(names("IfcWall, Kinds.IsExternal = TRUE"), ["Vägg 9"]);
  assert.deepEqual(names('IfcWall, Kinds.IsExternal = "TRUE"'), []);
  assert.deepEqual(names('IfcWall, Kinds.IsExternal != "TRUE"'), ["Vägg 9", "Ångvägg", "Another class"]);
  // A truth is an int to Python.
  assert.deepEqual(names("IfcWall, Kinds.IsExternal = 1"), ["Vägg 9"]);
  assert.deepEqual(names("IfcWall, Kinds.Width >= 1010.0"), ["Vägg 9", "Ångvägg"]);
  assert.deepEqual(names("IfcWall, Kinds.Width = abc"), []);
  assert.deepEqual(names('IfcWall, Kinds."Fire Rating" != EI30'), ["Ångvägg", "Another class"]);
  assert.deepEqual(names('IfcWall, Kinds."Fire Rating" = NULL'), ["Another class"]);
  // > of two texts is "is" to Python.
  assert.deepEqual(names('IfcWall, Kinds."Fire Rating" > EI30'), ["Vägg 9"]);
});

test("the element's own value over its type's, and the predefined type as IfcOpenShell has it", () => {
  assert.deepEqual(names("IfcDoor, Pset_DoorCommon.IsExternal = TRUE"), ["Dörr 1"]);
  assert.deepEqual(names("IfcDoor, Pset_DoorCommon.FireRating = EI30"), ["Dörr 1"]);
  assert.deepEqual(names("IfcWall, PredefinedType = SOLIDWALL"), ["Vägg 9"]);
  assert.deepEqual(names("IfcWall, PredefinedType = Special"), ["Ångvägg"]);
  assert.deepEqual(names('IfcWall, type = "YV 200"'), ["Ångvägg"]);
  // A type's GlobalId is not its Name either: every wall with a type is not "YV 200" by one of the two.
  assert.deepEqual(names('IfcWall, type != "YV 200"'), ["Vägg 9", "Ångvägg", "Another class"]);
});

test("patterns are Python's, matched from the start: Unicode \\w, a set's or a property's name", () => {
  assert.deepEqual(names("IfcWall, Name = /\\w+ \\d/"), ["Vägg 9"]);
  assert.deepEqual(names("IfcWall, Name = /Å/"), ["Ångvägg"]);
  assert.deepEqual(names("IfcWall, Name = /vägg/"), []);
  assert.deepEqual(names("/Kin.*/.Width > 2000"), ["Ångvägg"]);
  assert.deepEqual(names("IfcDoor, /Pset_.*Common/./Fire.*/ = EI30"), ["Dörr 1"]);
  assert.equal(pyRegex("^a$").test("a\n"), true, "$ before a last line feed");
  assert.equal(pyRegex("a.b").test("a\nb"), false);
  assert.equal(pyRegex("(?i)VÄGG").test("vägg"), true);
  // A pattern against a number stops IfcOpenShell (re.match of a float): it stops here too.
  assert.throws(() => names("IfcWall, Kinds.Width = /1.*/"), QueryError);
});

test("a path after query: is read in quotes; bare, its dot ends the key and it is a set named query:storey", () => {
  assert.deepEqual(names('IfcWall, query:"storey.Name" = "Plan 2"'), ["Ångvägg"]);
  assert.deepEqual(names('IfcWall, query:storey.Name = "Plan 2"'), []);
  assert.deepEqual(names('IfcWall, query:storey.Name != "Plan 2"'), ["Vägg 9", "Ångvägg", "Another class"]);
  assert.deepEqual(names('IfcDoor, query:"materials.Name" = Stål'), ["Dörr 1"]);
  assert.deepEqual(names('IfcDoor, query:"materials.Name" != Stål'), []);
});

test("the material facet holds where any of the element's materials is it, and is not where none is", () => {
  // Dörr 1 is of Trä and Stål (a set, layer by layer).
  assert.deepEqual(names('IfcDoor, material = "Stål"'), ["Dörr 1"]);
  assert.deepEqual(names('IfcDoor, material = "Trä"'), ["Dörr 1"]);
  assert.deepEqual(names('IfcDoor, material = "Betong"'), []);
  assert.deepEqual(names('IfcDoor, material *= "Gips"'), []);
  assert.deepEqual(names('IfcDoor, material *= "St"'), ["Dörr 1"]);
  assert.deepEqual(names('IfcDoor, material != "Stål"'), []);
  assert.deepEqual(names('IfcDoor, material = /(?i)stå.*/'), ["Dörr 1"]);
  // An element without a material is none of them.
  assert.deepEqual(names('IfcWall, material = "Stål"'), []);
  assert.ok(names('IfcWall, material != "Stål"').length > 0);
});

test("the pipeline's single quotes are read as double ones when the query reads no other way", () => {
  const read = readQuery("IfcProduct, query:\"storey.Name\" = 'Plan 2'");
  assert.equal(read.swapped, true);
  assert.deepEqual(selectRows(read, built.rows, ctx).map((r) => r.guid), ["1wall2aaaaaaaaaaaaaaaa"]);
  // Without a space it reads as it stands, quotes and all, and matches nothing - as in IfcOpenShell.
  assert.equal(readQuery("IfcWall, Name = 'Zeta'").swapped, false);
  assert.throws(() => readQuery("IfcWall, Name = Vägg 9"), QueryError);
  assert.throws(() => readQuery(""), QueryError);
});

test("comments are skipped, and facets can be added to every list of a query as it was written", () => {
  const parsed = readQuery("IfcWall /* walls */, Name != x + IfcDoor");
  assert.equal(parsed.lists.length, 2);
  assert.equal(withFacets(parsed, ["! 0wall1aaaaaaaaaaaaaaaa"]), "IfcWall /* walls */, Name != x, ! 0wall1aaaaaaaaaaaaaaaa + IfcDoor, ! 0wall1aaaaaaaaaaaaaaaa");
  assert.equal(withFacets(parsed, []), "IfcWall /* walls */, Name != x + IfcDoor");
  const swapped = readQuery("IfcProduct, BIP.ContractID = '4401 Gipsväggar'");
  assert.equal(withFacets(swapped, ['Name != "x"'], "IfcProduct, BIP.ContractID = '4401 Gipsväggar'"), "IfcProduct, BIP.ContractID = '4401 Gipsväggar', Name != \"x\"");
});

test("what a row cannot say is refused by name, not half done", () => {
  // Material is read now (the names a row holds of the element's materials): location still is not.
  assert.deepEqual(unreadOf(parseQuery('IfcWall, material = "Gips", location = "Plan 1"')), ["location = ..."]);
  assert.deepEqual(unreadOf(parseQuery('IfcWall, query:"container.Name" = x')), ['query:container.Name']);
  assert.deepEqual(unreadOf(parseQuery('IfcWall, query:"storey.Name" = x')), []);
});

test("an attribute path reads as get_element_value does", () => {
  const door = built.rows.find((r) => r.guid === "0door5aaaaaaaaaaaaaaaa");
  const wall = built.rows.find((r) => r.guid === "0wall1aaaaaaaaaaaaaaaa");
  assert.deepEqual(parsePath('Kinds."Fire Rating"'), ["Kinds", "Fire Rating"]);
  assert.deepEqual(parsePath("/Pset_.*/ . FireRating"), [{ regex: "Pset_.*" }, "FireRating"]);
  assert.equal(valueAt(wall, parsePath("type.Name"), ctx), "IV 70");
  assert.equal(valueAt(wall, parsePath("storey.Name"), ctx), "Plan 1");
  assert.equal(valueAt(wall, parsePath("class"), ctx), "IfcWall");
  assert.equal(valueAt(wall, parsePath("predefined_type"), ctx), "SOLIDWALL");
  assert.equal(valueAt(wall, parsePath("Kinds.IsExternal"), ctx), true);
  assert.equal(valueAt(wall, parsePath("Kinds.Width"), ctx), 1010);
  // A text with a key after it is the text: Python's loop leaves it as it is.
  assert.equal(valueAt(wall, parsePath("Name.Foo"), ctx), "Vägg 9");
  assert.deepEqual(valueAt(door, parsePath("materials.Name"), ctx), ["Trä", "Stål"]);
  assert.equal(valueAt(door, parsePath("materials.1.Name"), ctx), "Stål");
  assert.equal(valueAt(door, parsePath("materials.5.Name"), ctx), null);
  assert.equal(valueAt(door, parsePath("count"), ctx), 1);
  assert.equal(valueAt(door, parsePath("materials.count"), ctx), 2);
  assert.equal(valueAt(wall, parsePath("Nothing.Width"), ctx), null);
  assert.throws(() => valueAt(wall, parsePath("container.Name"), ctx), QueryError);
  assert.throws(() => valueAt(wall, parsePath("type.Kinds.Width"), ctx), QueryError);
});

test("compare: a list matches where an item does, and ! is the list's", () => {
  assert.equal(compare(["a", "b"], "=", { str: "b" }), true);
  assert.equal(compare(["a", "b"], "!=", { str: "b" }), false);
  assert.equal(compare([], "!=", { str: "b" }), true);
  assert.equal(compare(null, "=", { special: null }), true);
  assert.equal(compare(1, "=", { special: true }), false);
});
