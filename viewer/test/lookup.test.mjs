import { test } from "node:test";
import assert from "node:assert/strict";
import { BIP_LOOKUP, isLookup, lookupFromSheet, lookupRow, lookupSheets } from "../src/sheet/lookup.js";
import { buildTable, columnKey } from "../src/sheet/rows.js";

/** A workbook as xlsx.js readXlsx gives one, from rows of values. */
const sheet = (name, rows) => {
  const cells = new Map();
  rows.forEach((row, r) => row.forEach((value, c) => {
    if (value !== null && value !== undefined) {
      cells.set(`${r + 1}:${c + 1}`, value);
    }
  }));
  return { name, cells, cell: (r, c) => cells.get(`${r}:${c}`) ?? null };
};

// A few rows in the shape of BSAB Byggdelar 2.0.0 (the real table is licensed and not in the repository).
const book = {
  active: 0,
  sheets: [
    sheet("Byggdelar", [
      ["Kod", "Benämning", "Nivå", "Överordnad kod", "Huvudgrupp", "Status"],
      ["27.C", "Stomytterväggar", 3, "27", "2 - Bärverk", "Fastställd"],
      ["27.C/21", "Stomytterväggar - murverk", 4, "27.C", "2 - Bärverk", "Fastställd"],
      ["15.SB", "Pålar", 3, "15", "1 - Undergrund", "Fastställd"],
    ]),
    sheet("Info", [["Version"]]),
  ],
};

test("a workbook's sheets that can be lookups, and one made a lookup: keys in Kod, Benämning and Huvudgrupp shown", () => {
  assert.deepEqual(lookupSheets(book).map((s) => [s.name, s.rows]), [["Byggdelar", 3]]);
  const lookup = lookupFromSheet(book, "Byggdelar", "BSAB");
  assert.equal(lookup.keyColumn, 0);
  assert.deepEqual(lookup.columns, [1, 4]);
  assert.equal(lookup.base, true, "BSAB's codes have their material after /");
  assert.equal(lookup.rows.length, 3);
  assert.ok(isLookup(lookup));
  assert.ok(isLookup(BIP_LOOKUP));
  assert.ok(!isLookup({ id: "x" }));
});

test("a key looked up: as it stands, any case and spacing, else without what follows its /; never guessed", () => {
  const lookup = lookupFromSheet(book, "Byggdelar", "BSAB");
  assert.equal(lookupRow(lookup, "27.C/21")[1], "Stomytterväggar - murverk");
  assert.equal(lookupRow(lookup, " 27.c ")[1], "Stomytterväggar");
  assert.equal(lookupRow(lookup, "27.C/34")[1], "Stomytterväggar");
  assert.equal(lookupRow({ ...lookup, base: false }, "27.C/34"), null);
  assert.equal(lookupRow(lookup, "27.Q"), null);
  assert.equal(lookupRow(lookup, ""), null);
});

const item = (guid, code, storey = "") => ({
  guid, category: "IFCWALL", model: 1, file: "a.ifc", attributes: [{ name: "Name", value: guid }],
  groups: [{ name: "BIP", origin: "instance", properties: [{ name: "BSABe", value: code }, ...(storey ? [{ name: "Plan", value: storey }] : [])] }],
});

test("a lookup's chosen columns go first in the table, after bipkoder.se, keyed on BSABe unless it names its key", () => {
  const bsab = lookupFromSheet(book, "Byggdelar", "BSAB");
  const { columns, rows } = buildTable([item("w1", "27.C/21"), item("p1", "15.SB")], { lookups: [{ ...BIP_LOOKUP }, bsab] });
  const name = columnKey("BSAB", "Benämning");
  assert.deepEqual(rows.map((r) => r.values[name]), ["Stomytterväggar - murverk", "Pålar"]);
  assert.deepEqual(rows.map((r) => r.values[columnKey("BSAB", "Huvudgrupp")]), ["2 - Bärverk", "1 - Undergrund"]);
  // bipkoder.se's columns that have a value here, then BSAB's - the lookups in their order - and then the rest.
  const looked = columns.findIndex((c) => c.kind !== "bip" && c.kind !== "lookup");
  const first = columns.slice(0, looked).map((c) => `${c.group}/${c.name}`);
  assert.ok(first.length >= 3 && first.slice(0, -2).every((name) => name.startsWith("bipkoder.se/")));
  assert.deepEqual(first.slice(-2), ["BSAB/Benämning", "BSAB/Huvudgrupp"]);
  assert.ok(columns.find((c) => c.key === name).kind === "lookup");
  // Turned off, or keyed on a column the table has not: no columns.
  assert.ok(!buildTable([item("w1", "27.C")], { lookups: [{ ...bsab, enabled: false }] }).columns.some((c) => c.group === "BSAB"));
  assert.ok(!buildTable([item("w1", "27.C")], { lookups: [{ ...bsab, modelKey: columnKey("BIP", "Nothing") }] }).columns.some((c) => c.group === "BSAB"));
  // Keyed on another column: its values are the keys.
  const plan = buildTable([item("w1", "x", "27.C")], { lookups: [{ ...bsab, modelKey: columnKey("BIP", "Plan") }] });
  assert.equal(plan.rows[0].values[name], "Stomytterväggar");
});

test("bipkoder.se as a lookup: only the columns it chose, and none when it is off", () => {
  const only = buildTable([item("w1", "27.D/34")], { lookups: [{ ...BIP_LOOKUP, columns: ["Underkategori"] }] });
  assert.deepEqual(only.columns.filter((c) => c.kind === "bip").map((c) => c.name), ["Underkategori"]);
  const off = buildTable([item("w1", "27.D/34")], { lookups: [{ ...BIP_LOOKUP, enabled: false }] });
  assert.ok(!off.columns.some((c) => c.kind === "bip"));
});
