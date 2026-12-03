/**
 * IfcOpenShell's selector, read by the table: the query a mall says its
 * elements with (B1), and the attribute paths its columns are (row 5)
 * (docs/BESLUT.md 25).
 *
 * The app writes this language (ifccsv.js); here it is READ, so that a mall
 * made once - by the app, by hand, by the quantity pipeline - sets the table up
 * again on any model, and what the table then writes out is the mall's. It is
 * a port of `ifcopenshell.util.selector` 0.9.0.post1: its two grammars
 * (`filter_elements_grammar`, `get_element_grammar`, both Lark) and what it
 * does with them (`FacetTransformer`, `_get_element_value`), with the
 * elements being the table's rows (rows.js) and not an IFC file's.
 *
 * What a row holds is what the viewer read of an element, so some of the
 * language has nothing to go on, and is REFUSED by name rather than half done:
 * the facets classification, location, group and parent, and in a
 * path the keys that reach what a row does not hold (a type's own sets, the
 * container, a placement). A mall that asks for those is said to be one the
 * table cannot follow. The material facet is read on the names of the
 * element's materials, which a row holds (user, 2026-11-17).
 * tools/check_ifccsv.py holds the rest to the real one.
 *
 * Pure: no DOM.
 */

import {
  ATTRIBUTES, BUILDING_COLUMN, CLASS_COLUMN, COUNT_COLUMN, FILE_COLUMN, ID_COLUMN, STOREY_COLUMN, TYPE_COLUMN, columnKey,
} from "./rows.js";
import { classesUnder, schemaName } from "../engine/schema.js";

/** A query or path the language does not read, or the table cannot follow. */
export class QueryError extends Error {}

const refuse = (message) => {
  throw new QueryError(message);
};

// ---------------------------------------------------------------- Python's regular expressions

/** Python's \w, \d and \s for a text: Unicode letters and digits, as `re` has them. */
const WORD = "\\p{L}\\p{N}_";
const SPACE = "\\s\\x1c-\\x1f\\x85";
const LETTER_ESCAPES = {
  a: "\\x07", f: "\\f", n: "\\n", r: "\\r", t: "\\t", v: "\\v",
};

/**
 * A pattern of Python's `re` as a JavaScript RegExp that matches as
 * `re.compile(source).match` does: from the start of the text, Unicode \w \d
 * \s \b, `.` all but a line feed, `$` at the end or before a last line feed.
 */
export function pyRegex(source) {
  let flags = "u";
  let text = source;
  const inline = /^\(\?([aiLmsux]+)\)/.exec(text);
  if (inline) {
    for (const flag of inline[1]) {
      if (flag === "i" || flag === "m" || flag === "s") {
        flags += flag;
      } else if (flag !== "u") {
        refuse(`the pattern /${source}/ asks for (?${flag}), which is not read here`);
      }
    }
    text = text.slice(inline[0].length);
  }
  const dotAll = flags.includes("s");
  const multi = flags.includes("m");
  let out = "";
  let inClass = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\\") {
      const next = text[i + 1];
      if (next === undefined) {
        refuse(`the pattern /${source}/ ends in a backslash`);
      }
      i++;
      if (/[0-9]/.test(next)) {
        if (next === "0" || (inClass && /[0-7]/.test(next))) {
          const octal = /^[0-7]{1,3}/.exec(text.slice(i))[0];
          out += `\\u{${parseInt(octal, 8).toString(16)}}`;
          i += octal.length - 1;
        } else {
          const digits = /^[0-9]{1,2}/.exec(text.slice(i))[0];
          out += `\\${digits}`;
          i += digits.length - 1;
        }
      } else if (next === "w") {
        out += inClass ? WORD : `[${WORD}]`;
      } else if (next === "W") {
        out += inClass ? refuse(`the pattern /${source}/ has \\W in a set, which is not read here`) : `[^${WORD}]`;
      } else if (next === "d") {
        out += "\\p{Nd}";
      } else if (next === "D") {
        out += "\\P{Nd}";
      } else if (next === "s") {
        out += inClass ? SPACE : `[${SPACE}]`;
      } else if (next === "S") {
        out += inClass ? refuse(`the pattern /${source}/ has \\S in a set, which is not read here`) : `[^${SPACE}]`;
      } else if (next === "b" && !inClass) {
        out += `(?:(?<=[${WORD}])(?![${WORD}])|(?<![${WORD}])(?=[${WORD}]))`;
      } else if (next === "B" && !inClass) {
        out += `(?:(?<=[${WORD}])(?=[${WORD}])|(?<![${WORD}])(?![${WORD}]))`;
      } else if (next === "b") {
        out += "\\x08";
      } else if (next === "A") {
        out += "^";
      } else if (next === "Z") {
        out += "(?![\\s\\S])";
      } else if (next === "x") {
        const hex = /^[0-9a-fA-F]{2}/.exec(text.slice(i + 1));
        hex || refuse(`the pattern /${source}/ has a \\x without two hex digits`);
        out += `\\x${hex[0]}`;
        i += 2;
      } else if (next === "u" || next === "U") {
        const length = next === "u" ? 4 : 8;
        const hex = new RegExp(`^[0-9a-fA-F]{${length}}`).exec(text.slice(i + 1));
        hex || refuse(`the pattern /${source}/ has a \\${next} without ${length} hex digits`);
        out += `\\u{${parseInt(hex[0], 16).toString(16)}}`;
        i += length;
      } else if (LETTER_ESCAPES[next]) {
        out += LETTER_ESCAPES[next];
      } else if (/[A-Za-z]/.test(next)) {
        refuse(`the pattern /${source}/ has \\${next}, which Python does not read either`);
      } else {
        // Any other character after a backslash is itself.
        out += `\\u{${next.codePointAt(0).toString(16)}}`;
        if (next.codePointAt(0) > 0xffff) {
          i++;
        }
      }
      continue;
    }
    if (inClass) {
      if (ch === "]" && !out.endsWith("[") && !out.endsWith("[^")) {
        inClass = false;
      }
      out += ch === "[" ? "\\[" : ch;
      continue;
    }
    if (ch === "[") {
      inClass = true;
      out += ch;
      if (text[i + 1] === "^") {
        out += "^";
        i++;
      }
      if (text[i + 1] === "]") {
        // A ] first in a set is itself.
        out += "\\]";
        i++;
      }
      continue;
    }
    if (ch === "(" && text.startsWith("(?P<", i)) {
      out += "(?<";
      i += 3;
      continue;
    }
    if (ch === "(" && text.startsWith("(?P=", i)) {
      const end = text.indexOf(")", i);
      out += `\\k<${text.slice(i + 4, end)}>`;
      i = end;
      continue;
    }
    if (ch === "(" && text.startsWith("(?#", i)) {
      i = text.indexOf(")", i);
      continue;
    }
    if (ch === ".") {
      out += dotAll ? "[\\s\\S]" : "[^\\n]";
      continue;
    }
    if (ch === "$" && !multi) {
      out += "(?=\\n?(?![\\s\\S]))";
      continue;
    }
    if (ch === "{" && !/^\{\d*(,\d*)?\}/.test(text.slice(i))) {
      out += "\\{";
      continue;
    }
    if (ch === "}" && !/\{\d*(,\d*)?$/.test(text.slice(0, i))) {
      out += "\\}";
      continue;
    }
    out += ch;
  }
  try {
    return new RegExp(`^(?:${out})`, flags);
  } catch (error) {
    return refuse(`the pattern /${source}/ is not read here: ${error.message}`);
  }
}

// ---------------------------------------------------------------- the grammars

/** White space and comments, which the query grammar skips (`%ignore WS`, `%ignore COMMENT`). */
const IGNORED = /(?:[ \t\f\r\n]+|\/\*[\s\S]*?\*\/)+/y;
const PATH_IGNORED = /[ \t\f\r\n]+/y;
const ESCAPED = /"([^\n]*?(?<!\\)(?:\\\\)*?)"/y;
const GLOBAL_ID = /[0-3][a-zA-Z0-9_$]{21}/y;
const IFC_CLASS = /Ifc[\p{L}\p{N}_]+/uy;
const ATTRIBUTE_NAME = /[A-Z][\p{L}\p{N}_]+/uy;
const UNQUOTED = /[^,.=><*!\s]+/y;
const PATH_UNQUOTED = /[^.=/\s]+/y;
const REGEX = /\/([^/]+)\//y;
const DECIMAL = /[+-]?(?:\d+\.\d+|\.\d+)/y;
const COMPARISONS = [["!*=", "!*="], ["*=", "*="], ["!=", "!="], [">=", ">="], ["<=", "<="], ["=", "="], [">", ">"], ["<", "<"]];
/** The facets of the grammar that compare one value, by their word. */
const WORDED = ["type", "material", "classification", "location", "group", "parent"];

/** A reader of `text` from `at`: what the grammars are made of. */
function reader(text, ignored) {
  return {
    text,
    skip(at) {
      ignored.lastIndex = at;
      return ignored.exec(text) ? ignored.lastIndex : at;
    },
    /** `pattern` at `at` (after what is skipped): `{ match, end }` or null. */
    take(pattern, at) {
      const from = this.skip(at);
      pattern.lastIndex = from;
      const found = pattern.exec(text);
      return found ? { match: found, end: pattern.lastIndex } : null;
    },
    word(word, at) {
      const from = this.skip(at);
      return text.startsWith(word, from) ? from + word.length : -1;
    },
  };
}

/** A comparison of the grammar at `at`: `{ cmp, end }` or null. "! =" is "!=": they are two tokens. */
function comparison(r, at) {
  const bang = r.word("!", at);
  const from = bang >= 0 ? bang : at;
  for (const [word, cmp] of COMPARISONS) {
    if (word.startsWith("!")) {
      continue;
    }
    const end = r.word(word, from);
    if (end >= 0) {
      if (bang >= 0 && word !== "=" && word !== "*=") {
        return null;
      }
      return { cmp: bang >= 0 ? `!${cmp}` : cmp, end };
    }
  }
  return null;
}

/** A name of the query grammar (pset, prop, keys): quoted, a pattern (not for keys), or as it stands. */
function name(r, at, { pattern = true } = {}) {
  const out = [];
  const quoted = r.take(ESCAPED, at);
  if (quoted) {
    // FacetTransformer.value: the quotes off, and \" is a quote. Nothing else is unescaped.
    out.push({ value: { str: quoted.match[1].replace(/\\"/g, '"') }, end: quoted.end });
  }
  if (pattern) {
    const regex = r.take(REGEX, at);
    if (regex) {
      out.push({ value: { regex: regex.match[1] }, end: regex.end });
    }
  }
  const bare = r.take(UNQUOTED, at);
  if (bare) {
    out.push({ value: { str: bare.match[0] }, end: bare.end });
  }
  return out;
}

/** A value of the query grammar, every way it can be read, in the grammar's order: NULL TRUE FALSE first. */
function values(r, at) {
  const out = [];
  for (const [word, special] of [["NULL", null], ["TRUE", true], ["FALSE", false]]) {
    const end = r.word(word, at);
    if (end >= 0) {
      out.push({ value: { special }, end });
    }
  }
  const quoted = r.take(ESCAPED, at);
  if (quoted) {
    out.push({ value: { str: quoted.match[1].replace(/\\"/g, '"') }, end: quoted.end });
  }
  const regex = r.take(REGEX, at);
  if (regex) {
    out.push({ value: { regex: regex.match[1] }, end: regex.end });
  }
  const decimal = r.take(DECIMAL, at);
  if (decimal) {
    out.push({ value: { str: decimal.match[0] }, end: decimal.end });
  }
  const bare = r.take(UNQUOTED, at);
  if (bare) {
    out.push({ value: { str: bare.match[0] }, end: bare.end });
  }
  return out;
}

/** `then(cmp, end)` for each comparison and value after `at`: every reading. */
function compared(r, at, make) {
  const cmp = comparison(r, at);
  return cmp ? values(r, cmp.end).map((v) => ({ facet: make(cmp.cmp, v.value), end: v.end })) : [];
}

/** Every way the facet at `at` reads, in the grammar's order of facets. */
function facets(r, at) {
  const out = [];
  const bang = r.word("!", at);
  const id = r.take(GLOBAL_ID, bang >= 0 ? bang : at);
  if (id) {
    out.push({ facet: { kind: "instance", not: bang >= 0, guid: id.match[0] }, end: id.end });
  }
  const cls = r.take(IFC_CLASS, bang >= 0 ? bang : at);
  if (cls) {
    out.push({ facet: { kind: "entity", not: bang >= 0, cls: cls.match[0] }, end: cls.end });
  }
  const attribute = r.take(ATTRIBUTE_NAME, at);
  if (attribute) {
    out.push(...compared(r, attribute.end, (cmp, value) => ({ kind: "attribute", name: attribute.match[0], cmp, value })));
  }
  // `model`: ours, not IfcOpenShell's - the file an element is in (user, 2026-12-03: "Modell" dragged to the filter).
  for (const word of ["type", "material", "model"]) {
    const end = r.word(word, at);
    if (end >= 0) {
      out.push(...compared(r, end, (cmp, value) => ({ kind: word, cmp, value })));
    }
  }
  const query = r.word("query:", at);
  if (query >= 0) {
    for (const keys of name(r, query, { pattern: false })) {
      out.push(...compared(r, keys.end, (cmp, value) => ({ kind: "query", keys: keys.value.str, cmp, value })));
    }
  }
  for (const word of ["classification", "location"]) {
    const end = r.word(word, at);
    if (end >= 0) {
      out.push(...compared(r, end, (cmp, value) => ({ kind: word, cmp, value })));
    }
  }
  for (const pset of name(r, at)) {
    const dot = r.word(".", pset.end);
    if (dot < 0) {
      continue;
    }
    for (const prop of name(r, dot)) {
      out.push(...compared(r, prop.end, (cmp, value) => ({ kind: "property", pset: pset.value, prop: prop.value, cmp, value })));
    }
  }
  for (const word of ["group", "parent"]) {
    const end = r.word(word, at);
    if (end >= 0) {
      out.push(...compared(r, end, (cmp, value) => ({ kind: word, cmp, value })));
    }
  }
  return out;
}

/**
 * The query `text` as the grammar reads it: `{ text, lists: [{ facets, start, end }] }`,
 * a list for each part between "+" (each a union of its own), and in each the
 * facets in their order. `start` and `end` are where the list stands in the
 * text. Where the grammar reads a text two ways, the first of its facets and
 * values wins, as Lark's resolves it: `IsExternal = TRUE` is the truth, not
 * the word. Throws a QueryError where it does not read.
 */
export function parseQuery(text) {
  const r = reader(String(text), IGNORED);
  const end = r.text.length;
  const list = (at) => {
    for (const one of facets(r, at)) {
      const next = r.skip(one.end);
      if (r.text[next] === ",") {
        const rest = list(next + 1);
        if (rest) {
          return { facets: [one.facet, ...rest.facets], end: rest.end };
        }
      } else if (next === end || r.text[next] === "+") {
        return { facets: [one.facet], end: one.end };
      }
    }
    return null;
  };
  const lists = [];
  let at = 0;
  for (;;) {
    const start = r.skip(at);
    const found = list(start);
    if (!found) {
      const where = r.skip(at);
      return refuse(`IfcOpenShell's selector does not read the query at ${where + 1}: ${JSON.stringify(r.text.slice(where, where + 30))}`);
    }
    lists.push({ facets: found.facets, start, end: found.end });
    const next = r.skip(found.end);
    if (next === end) {
      break;
    }
    // "+" between two lists, and one more at the end is let be.
    at = next + 1;
    if (r.skip(at) === end) {
      break;
    }
  }
  return { text: r.text, lists };
}

/**
 * A query as the quantity pipeline's templates write one is read too: one the
 * grammar does not read is tried again with its single quotes as double ones
 * (tools/table_from_mall.py `elements_of`). `{ ...parseQuery, swapped }`.
 */
export function readQuery(text) {
  try {
    return { ...parseQuery(text), swapped: false };
  } catch (error) {
    if (error instanceof QueryError && String(text).includes("'")) {
      try {
        return { ...parseQuery(String(text).replace(/'/g, '"')), swapped: true };
      } catch {
        // Not that either: what was wrong with it as it stands is what is said.
      }
    }
    throw error;
  }
}

/**
 * An attribute path as `get_element_value` reads it: its keys, each a text or
 * `{ regex }`. A quoted key loses every backslash (GetElementTransformer).
 */
export function parsePath(text) {
  const r = reader(String(text), PATH_IGNORED);
  const keys = [];
  let at = 0;
  for (;;) {
    const quoted = r.take(ESCAPED, at);
    const regex = quoted ? null : r.take(REGEX, at);
    const bare = quoted || regex ? null : r.take(PATH_UNQUOTED, at);
    const found = quoted ?? regex ?? bare;
    if (!found) {
      return refuse(`IfcOpenShell does not read the path ${JSON.stringify(text)} at ${r.skip(at) + 1}`);
    }
    keys.push(quoted ? quoted.match[1].replace(/\\/g, "") : regex ? { regex: regex.match[1] } : bare.match[0]);
    const dot = r.word(".", found.end);
    if (dot < 0) {
      if (r.skip(found.end) !== r.text.length) {
        return refuse(`IfcOpenShell does not read the path ${JSON.stringify(text)} at ${r.skip(found.end) + 1}`);
      }
      return keys;
    }
    at = dot;
  }
}

/**
 * The text of a query with `more` facets added to every list of it: each facet
 * narrows the list it stands in. `text`: the query as it was written, where it
 * was read with its quotes swapped (readQuery) - it is kept so.
 */
export function withFacets(parsed, more, text = parsed.text) {
  if (more.length === 0) {
    return text;
  }
  return parsed.lists.map((list) => [text.slice(list.start, list.end), ...more].join(", ")).join(" + ");
}

// ---------------------------------------------------------------- what a row holds

/** What the selector would get and the table does not know the insides of: an entity, a set as a whole. */
const OPAQUE = Object.freeze({ opaque: true });
/** A type's GlobalId: there, and nothing a row holds says what it is. */
const UNKNOWN_TEXT = Object.freeze({ unknownText: true });

/** The keys of a path that reach what a row does not hold. */
const UNREAD_KEYS = new Set([
  "material", "mat", "profiles", "styles", "item", "i", "container", "space", "site", "parent", "types", "occurrences", "id",
  "classification", "group", "system", "zone", "x", "y", "z", "easting", "northing", "elevation", "rotation_x", "rotation_y",
  "rotation_z",
]);

/** The facets that compare what a row does not hold. */
export const UNREAD_FACETS = ["classification", "location", "group", "parent"];

const PSEUDO = new Set([TYPE_COLUMN, FILE_COLUMN, CLASS_COLUMN, STOREY_COLUMN, BUILDING_COLUMN, ID_COLUMN, COUNT_COLUMN]);

/**
 * What the selector is to look for in a table's rows, from its columns:
 * the element's attributes by name, its sets by name (each its properties, in
 * the table's order), and where the type, class, storey and material are.
 * `classNames`: the class in upper case -> as the schema writes it.
 */
export function contextOf(columns, { classNames = new Map() } = {}) {
  const attributes = new Map();
  const sets = new Map();
  let material = null;
  for (const column of columns) {
    if (column.group === ATTRIBUTES) {
      if (!PSEUDO.has(column.name) && !column.opt) {
        attributes.set(column.name, column.key);
      }
    } else if (column.kind === "material") {
      material = column.key;
    } else if (column.kind !== "classification" && column.kind !== "group" && column.kind !== "mall" && column.kind !== "bip" && column.kind !== "lookup") {
      const list = sets.get(column.group) ?? [];
      list.push({ name: column.name, key: column.key, complex: column.kind === "complex" });
      sets.set(column.group, list);
    }
  }
  return {
    attributes,
    sets,
    material,
    type: columnKey(ATTRIBUTES, TYPE_COLUMN),
    klass: columnKey(ATTRIBUTES, CLASS_COLUMN),
    storey: columnKey(ATTRIBUTES, STOREY_COLUMN),
    classNames,
    under: new Map(),
  };
}

/** A cell as the selector has it: true or false where the model holds a boolean, the number or text else, null for none. */
function cellOf(row, key) {
  const value = row.values[key];
  if (value === undefined || value === null || value === "") {
    return null;
  }
  if (row.bools?.has(key)) {
    return value === "TRUE";
  }
  return value;
}

/** An attribute of the element, as `getattr(element, name, None)`. */
function elementAttribute(row, name, ctx) {
  if (name === "GlobalId") {
    return row.guid ?? null;
  }
  if (name === "OwnerHistory" || name === "ObjectPlacement" || name === "Representation") {
    // An entity: there on what is drawn, and nothing to compare a text with.
    return OPAQUE;
  }
  if (name === "CompositionType") {
    return refuse("CompositionType is not read by the table");
  }
  const key = ctx.attributes.get(name);
  return key ? cellOf(row, key) : null;
}

/** A set of the element as `get_pset` gives it: `[[name, value]]` in the table's order, or null where it has none. */
function setOf(row, name, ctx) {
  const props = ctx.sets.get(name);
  if (!props) {
    return null;
  }
  const entries = props.filter((p) => row.values[p.key] !== undefined).map((p) => [p.name, p.complex ? OPAQUE : cellOf(row, p.key)]);
  return entries.length > 0 ? { dict: entries } : null;
}

/** Every set of the element whose name the pattern matches: `[[setName, dict]]`. */
function setsMatching(row, regex, ctx) {
  const out = [];
  for (const name of ctx.sets.keys()) {
    if (regex.test(name)) {
      const set = setOf(row, name, ctx);
      if (set) {
        out.push([name, set]);
      }
    }
  }
  return out;
}

const isNumeric = (key) => typeof key === "string" && key.length > 0 && /^\p{N}+$/u.test(key);

/** What a key past the end of a list gives: None for the whole path (`return` in Python's loop). */
const STOP = Symbol("stop");

const keyText = (key) => (typeof key === "string" ? key : `/${key.regex}/`);

/** One key of a path, from `value`. */
function step(value, key, row, ctx) {
  const text = typeof key === "string" ? key : null;
  const element = Boolean(value?.element);
  const only = (what) => (element ? what() : refuse(`${keyText(key)} of what is not an element is not read by the table`));
  switch (text) {
    case "type":
      return only(() => (row.typed ? { type: row } : null));
    case "materials":
    case "mats":
      return only(() => {
        const names = ctx.material && typeof row.values[ctx.material] === "string" ? row.values[ctx.material].split(", ").filter(Boolean) : [];
        return names.map((n) => ({ material: n }));
      });
    case "storey":
      return only(() => (row.values[ctx.storey] ? { place: row.values[ctx.storey] } : null));
    case "building":
      return only(() => (row.building ? { place: row.building } : null));
    case "count":
      return Array.isArray(value) ? value.length : 1;
    case "class":
      return only(() => row.values[ctx.klass] ?? ctx.classNames.get(String(row.category ?? "").toUpperCase()) ?? refuse("the class of a row is not known"));
    case "predefined_type":
      return only(() => row.predefined ?? null);
    default:
      break;
  }
  if (text !== null && UNREAD_KEYS.has(text) && !value?.dict && !Array.isArray(value)) {
    return refuse(`${text} is not read by the table`);
  }
  if (element) {
    if (text !== null) {
      const attribute = elementAttribute(row, text, ctx);
      return attribute !== null ? attribute : setOf(row, text, ctx);
    }
    const found = setsMatching(row, pyRegex(key.regex), ctx).map(([, set]) => set);
    return found.length === 0 ? null : found.length === 1 ? found[0] : found;
  }
  if (value?.type || value?.place || value?.material) {
    if (text !== "Name") {
      return refuse(`${keyText(key)} of a type, a storey, a building or a material is not read by the table`);
    }
    return value.type ? cellOf(row, ctx.type) : value.place ?? value.material;
  }
  if (value?.dict) {
    if (text !== null) {
      const found = value.dict.find(([n]) => n === text);
      return found ? found[1] : null;
    }
    const regex = pyRegex(key.regex);
    const found = value.dict.filter(([n]) => regex.test(n)).flatMap(([, v]) => (Array.isArray(v) ? v : [v]));
    return found.length === 0 ? null : found.length === 1 ? found[0] : found;
  }
  if (Array.isArray(value)) {
    if (isNumeric(text)) {
      const index = Number(text);
      return index < value.length ? value[index] : STOP;
    }
    const results = [];
    for (const one of value) {
      const sub = walk(one, [key], row, ctx);
      results.push(...(Array.isArray(sub) ? sub : [sub]));
    }
    return results;
  }
  if (value === OPAQUE) {
    return refuse("the insides of an entity are not read by the table");
  }
  // A text, a number or a truth with a key after it: Python's code leaves it as it is.
  return value;
}

function walk(start, keys, row, ctx) {
  let value = start;
  for (const key of keys) {
    if (value === null || value === undefined) {
      return null;
    }
    value = step(value, key, row, ctx);
    if (value === STOP) {
      return null;
    }
  }
  return value;
}

/**
 * `_get_element_value(element, keys)` for a row: the value, null for None, a
 * list for several. Throws a QueryError for what a row cannot say.
 */
export function valueAt(row, keys, ctx) {
  return walk({ element: row }, keys, row, ctx);
}

// ---------------------------------------------------------------- comparing

/** Python's float() and int() of a facet's value, or null where they raise. */
function pyNumber(text, whole) {
  const t = text.trim();
  if (whole) {
    return /^[+-]?\d(?:_?\d)*$/.test(t) ? Number(t.replace(/_/g, "")) : null;
  }
  if (/^[+-]?(inf|infinity)$/i.test(t)) {
    return t.startsWith("-") ? -Infinity : Infinity;
  }
  if (/^[+-]?nan$/i.test(t)) {
    return NaN;
  }
  return /^[+-]?(?:\d(?:_?\d)*(?:\.(?:\d(?:_?\d)*)?)?|\.\d(?:_?\d)*)(?:[eE][+-]?\d(?:_?\d)*)?$/.test(t) ? Number(t.replace(/_/g, "")) : null;
}

/**
 * `FacetTransformer.compare`: the element's value against the facet's. A list
 * matches where an item does, and `!` is the list's (0.9.0). A number is
 * compared as a number (a bool as 1 or 0, as Python's are ints), `*=` is "holds"
 * for a text and "is" for a number; a pattern matches from the start.
 */
export function compare(given, cmp, value) {
  if (Array.isArray(given)) {
    const any = given.some((one) => compare(one, cmp.replace(/^!/, ""), value));
    return cmp.startsWith("!") ? !any : any;
  }
  let result;
  if ("str" in value) {
    const op = cmp.replace(/^!/, "");
    if (typeof given === "boolean" || typeof given === "number") {
      // A bool is an int to Python: int(value), else float(value).
      const other = pyNumber(value.str, typeof given === "boolean");
      if (other === null) {
        result = false;
      } else {
        const x = Number(given);
        result = op === ">=" ? x >= other : op === "<=" ? x <= other : op === ">" ? x > other : op === "<" ? x < other : x === other;
      }
    } else if (typeof given === "string") {
      result = op === "*=" ? given.includes(value.str) : given === value.str;
    } else {
      // None, an entity, a set: never the text.
      result = false;
    }
  } else if ("regex" in value) {
    if (given === null || given === undefined) {
      result = false;
    } else if (typeof given !== "string") {
      return refuse(`a pattern compared with what is no text (${typeof given === "object" ? "an entity" : given}): IfcOpenShell stops there`);
    } else {
      result = pyRegex(value.regex).test(given);
    }
  } else {
    // NULL, TRUE, FALSE: `is`.
    const unknown = given === OPAQUE || given === UNKNOWN_TEXT;
    result = !unknown && (given ?? null) === value.special;
  }
  return cmp.startsWith("!") ? !result : result;
}

/** compare for a type's GlobalId: there, and equal to no text a facet says, holding none. */
function compareUnknownText(cmp) {
  return cmp.startsWith("!");
}

// ---------------------------------------------------------------- a query over the rows

/** The classes at or under `cls`, in upper case, as a row's `category` is. Found whatever its case after Ifc. */
function under(cls, ctx) {
  let found = ctx.under.get(cls);
  if (!found) {
    found = classesUnder([schemaName(cls) ?? cls]);
    ctx.under.set(cls, found);
  }
  return found;
}

/** Whether the facet keeps the row: a facet that narrows. */
function keeps(facet, row, ctx) {
  switch (facet.kind) {
    case "attribute": {
      const given = facet.name === "PredefinedType" ? row.predefined ?? null : elementAttribute(row, facet.name, ctx);
      return compare(given, facet.cmp, facet.value);
    }
    case "type": {
      // The type's Name, or its GlobalId: either will do.
      const name = row.typed ? cellOf(row, ctx.type) : null;
      return compare(name, facet.cmp, facet.value) || (row.typed ? compareUnknownText(facet.cmp) : compare(null, facet.cmp, facet.value));
    }
    case "property":
      return compare(propertyOf(row, facet.pset, facet.prop, ctx), facet.cmp, facet.value);
    case "query":
      return compare(valueAt(row, parsePath(facet.keys), ctx), facet.cmp, facet.value);
    case "material": {
      // The element's materials, by name (props.js: every IfcMaterial of its material, a set's layer by
      // layer): `material = "Stål"` holds where any of them is it, `!=` where none is (user, 2026-11-17).
      const names = ctx.material && typeof row.values[ctx.material] === "string"
        ? row.values[ctx.material].split(", ").map((name) => name.trim()).filter(Boolean) : [];
      // None at all is None, as `material = NULL` asks (a filled-in rule, check.js).
      return compare(names.length > 0 ? names : null, facet.cmp, facet.value);
    }
    case "model": {
      // The file, or files, the element is in, by name: `model = "K1.ifc"` holds where any of them is it.
      const files = [...new Set(row.files ?? (row.file ? [row.file] : []))];
      return compare(files.length > 0 ? files : null, facet.cmp, facet.value);
    }
    default:
      return refuse(`the facet ${facet.kind} is not read by the table`);
  }
}

/** A property facet's value: `get_pset(element, pset, prop)`, or the first that matches where either is a pattern. */
function propertyOf(row, pset, prop, ctx) {
  if ("str" in pset) {
    const set = setOf(row, pset.str, ctx);
    if (!set) {
      return null;
    }
    if ("str" in prop) {
      return set.dict.find(([n]) => n === prop.str)?.[1] ?? null;
    }
    const regex = pyRegex(prop.regex);
    const found = set.dict.find(([n]) => regex.test(n));
    return found ? found[1] : null;
  }
  const regex = pyRegex(pset.regex);
  for (const [, set] of setsMatching(row, regex, ctx)) {
    if ("str" in prop) {
      const found = set.dict.find(([n]) => n === prop.str);
      if (found && found[1] !== null) {
        return found[1];
      }
    } else {
      const inner = pyRegex(prop.regex);
      const found = set.dict.find(([n]) => inner.test(n));
      if (found) {
        return found[1];
      }
    }
  }
  return null;
}

/** What of `parsed` the table cannot follow: `[text]`, empty where it follows all of it. */
export function unreadOf(parsed) {
  const out = [];
  for (const list of parsed.lists) {
    for (const facet of list.facets) {
      if (UNREAD_FACETS.includes(facet.kind)) {
        out.push(`${facet.kind} ${facet.cmp} ...`);
      } else if (facet.kind === "query") {
        try {
          for (const key of parsePath(facet.keys)) {
            if (typeof key === "string" && UNREAD_KEYS.has(key)) {
              out.push(`query:${facet.keys}`);
              break;
            }
          }
        } catch (error) {
          out.push(error.message);
        }
      } else if (facet.kind === "attribute" && facet.name === "CompositionType") {
        out.push("CompositionType");
      }
    }
  }
  return out;
}

/**
 * The classes a query asks for, of `available` (`[{ key, name }]`, the
 * viewer's classes): `{ all, keys }`. `all` where a list narrows before it has
 * named a class (IfcOpenShell then starts from every product) or names an
 * element by its GlobalId: every class is to be read.
 */
export function classesOf(parsed, available) {
  const keys = new Set();
  let all = false;
  const ctx = { under: new Map() };
  for (const list of parsed.lists) {
    const first = list.facets[0];
    if (first && first.kind !== "entity" && first.kind !== "instance") {
      all = true;
    }
    for (const facet of list.facets) {
      if (facet.kind === "instance" && !facet.not) {
        all = true;
      }
      if (facet.kind === "entity" && !facet.not) {
        const set = under(facet.cls, ctx);
        for (const one of available) {
          if (set.has(String(one.key).toUpperCase())) {
            keys.add(one.key);
          }
        }
      }
    }
  }
  return { all, keys: all ? new Set(available.map((one) => one.key)) : keys };
}

/**
 * The rows the query selects, in their order: `filter_elements` with the rows
 * for the file. A list starts from nothing; a class or a GlobalId adds, a `!`
 * one takes away, and any other facet narrows - what has been added, or, where
 * nothing has, every row. The lists are a union.
 */
export function selectRows(parsed, rows, ctx) {
  const chosen = new Set();
  for (const list of parsed.lists) {
    let elements = new Set();
    let added = false;
    for (const facet of list.facets) {
      if (facet.kind === "instance") {
        added = true;
        for (const row of rows) {
          if (row.guid === facet.guid) {
            if (facet.not) {
              elements.delete(row);
            } else {
              elements.add(row);
            }
          }
        }
      } else if (facet.kind === "entity") {
        added = true;
        const set = under(facet.cls, ctx);
        for (const row of rows) {
          if (set.has(String(row.category ?? "").toUpperCase())) {
            if (facet.not) {
              elements.delete(row);
            } else {
              elements.add(row);
            }
          }
        }
      } else {
        if (!added) {
          elements = new Set(rows);
          added = true;
        }
        elements = new Set([...elements].filter((row) => keeps(facet, row, ctx)));
      }
    }
    for (const row of elements) {
      chosen.add(row);
    }
  }
  return rows.filter((row) => chosen.has(row));
}
