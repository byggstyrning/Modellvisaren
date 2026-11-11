import { test } from "node:test";
import assert from "node:assert/strict";
import { formatText, formatterOf, pyFixed, pyFloatRepr } from "../src/sheet/format.js";

// Every expected value here is what IfcOpenShell 0.9.0.post1 gave for the same format and value, through
// tools/table_from_mall.py `formatter` (tools/check_ifccsv.py puts all of them to it again).
const apply = (form, values) => {
  const made = formatterOf(form);
  return values.map((value) => made.apply(value));
};

test("what says nothing is no format: empty, {{value}} alone, no {{value}} at all", () => {
  assert.equal(formatterOf(""), null);
  assert.equal(formatterOf("  "), null);
  assert.equal(formatterOf("{{value}}"), null);
  assert.equal(formatterOf("{{other}}"), null);
});

test("the pipeline's scale keeps a number a number, rounded as Python rounds it", () => {
  assert.equal(formatterOf("scale({{value}},0.001, 1)").kind, "scale");
  assert.deepEqual(apply("scale({{value}},0.001, 1)", [2510, 1049.95, "x"]), [2.5, 1, "x"]);
  // 2.675 is a little less than it reads: Python's round gives 2.67, and so does this.
  assert.deepEqual(apply("scale({{value}}, 1e-3, 2)", [2675]), [2.68]);
  assert.throws(() => formatterOf("scale({{value}}, abc, 2)"), /no number/);
});

test("IfcOpenShell's format language: texts, and numbers printed as Python prints them", () => {
  assert.equal(formatterOf("upper({{value}})").kind, "ifccsv");
  assert.deepEqual(apply("upper({{value}})", ["Vägg 9", 2510, 'say "hi"', "back\\slash"]), ["VÄGG 9", "2510", 'SAY "HI"', "BACKSLASH"]);
  assert.deepEqual(apply("title({{value}})", ["hello world's 1st"]), ["Hello World'S 1St"]);
  assert.deepEqual(apply("{{value}} * 0.001", [2510, 1010.5, 0.1]), ["2.5100000000000002", "1.0105", "0.0001"]);
  assert.deepEqual(apply("{{value}}*1000", [1e-7, 123456789012345680]), ["9.999999999999999e-05", "123456789012345683968"]);
  assert.deepEqual(apply("{{value}} / 3", [10, 9]), ["3.3333333333333335", "3"]);
  assert.deepEqual(apply("{{value}} / 0", [10]), ["inf"]);
  assert.deepEqual(apply("{{value}} + 1", [1, "a", "None"]), ["2", "a1", "1"]);
  assert.deepEqual(apply("{{value}} - -2", [3]), ["5"]);
  assert.deepEqual(apply("int({{value}})", [2.9, -2.9]), ["2", "-2"]);
  assert.deepEqual(apply("concat({{value}}, \" m²\")", ["12", 3.5]), ["12 m²", "3.5 m²"]);
  assert.deepEqual(apply("substr({{value}}, -2)", ["Ångvägg"]), ["gg"]);
  assert.deepEqual(apply("join(\"-\", sort({{value}}))", ["cab"]), ["a-b-c"]);
  assert.deepEqual(apply("reverse({{value}})", ["abc"]), ["c, b, a"]);
  assert.equal(formatText("concat(\"a\", {{x}})"), "aNone");
});

test("round is a Decimal's, half to even, to the nearest given; a text is handed back", () => {
  assert.deepEqual(apply("round({{value}}, 0.01)", [2.345, 2.355, 2510.000000000012, -1.005, 0, "abc", "12.5 m"]),
    ["2.34", "2.36", "2510.00", "-1.00", "0.00", "abc", "12.5 m"]);
  assert.deepEqual(apply("round({{value}}, 5)", [12.5, 17.5, -12.5, 1e30]), ["10", "20", "-10", "1000000000000000000000000000000"]);
  assert.deepEqual(apply("round({{value}}, 0.10)", [2.345]), ["2.30"]);
});

test("number, metric_length and imperial_length as IfcOpenShell writes them", () => {
  assert.deepEqual(apply("number({{value}})", [1234567, 1234.5, 1e16]), ["1,234,567", "1,234.5", "10,000,000,000,000,000"]);
  assert.deepEqual(apply("number({{value}}, \",\", \" \")", [1234567.891, 1234567]), ["1 234 567,891", "1 234 567"]);
  assert.deepEqual(apply("metric_length({{value}}, 0.001, 3)", [2.5, 1.0005, 0.0025, -0.0004]), ["2.500", "1.000", "0.002", "0.000"]);
  assert.deepEqual(apply("metric_length({{value}}, 0.5, 1)", [1.25, 1.75]), ["1.0", "2.0"]);
  assert.deepEqual(apply("imperial_length({{value}}, 4)", [1.5, 3, 2.1, 0.03]), ["1' - 6\"", "3'", "2' - 1 1/4\"", "0' - 0 1/4\""]);
  assert.deepEqual(apply("imperial_length({{value}}, 16, \"inch\", \"inch\", false)", [17.5, 24]), ["17 1/2\"", "24\""]);
});

test("what the language does not read is the value put into the text, whole or for one value", () => {
  assert.equal(formatterOf("https://example.test/{{value}}?goto=true").kind, "text");
  assert.deepEqual(apply("https://example.test/{{value}}?goto=true", ["2O2Fr$t4X7Zf8NOew3FLOH"]), ["https://example.test/2O2Fr$t4X7Zf8NOew3FLOH?goto=true"]);
  assert.deepEqual(apply("upper ({{value}})", ["x"]), ["upper (x)"]);
  assert.deepEqual(apply("{{value}} * 0.001", ["x"]), ["x * 0.001"]);
  assert.deepEqual(apply("upper({{value}})", ["two\nlines"]), ["upper(two\nlines)"]);
});

test("Python's printing of floats", () => {
  assert.deepEqual([2, 0.1 + 0.2, 1e16, 1e-5, 0.0001, -0, 123.5].map(pyFloatRepr), ["2.0", "0.30000000000000004", "1e+16", "1e-05", "0.0001", "-0.0", "123.5"]);
  assert.deepEqual([[2.5, 0], [3.5, 0], [0.125, 2], [-0.001, 2], [1e21, 1]].map(([x, n]) => pyFixed(x, n)), ["2", "4", "0.12", "-0.00", "1000000000000000000000.0"]);
});
