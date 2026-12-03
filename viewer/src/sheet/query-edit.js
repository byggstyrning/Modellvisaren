/**
 * A query (IfcOpenShell's selector, selector.js) as something to build with
 * buttons, and back (user, 2026-11-16: "knappar ovan som hjälper en", "dra och
 * släppa parametrar man vill filtrera på").
 *
 * As the filter builders of Airtable, Notion and Jira's basic search have it:
 * rows of field - operator - value, gathered in groups that are "or" to each
 * other. Here a group is one of the query's lists (the parts between "+"): its
 * classes, and its conditions, each of which must hold. The text stays what is
 * kept, and the builder is a view of it both ways, as Jira's basic mode is of
 * JQL: `groupsOf(text)` reads it, `queryOf(groups)` writes it again.
 *
 * Pure: no DOM.
 */

import { parsePath, readQuery } from "./selector.js";
import { ATTRIBUTES, CLASS_COLUMN, FILE_COLUMN, TYPE_COLUMN } from "./rows.js";

/** The comparisons a condition can make, in the order a menu lists them. */
export const OPERATORS = [
  { cmp: "=", sv: "är", en: "is" },
  { cmp: "!=", sv: "är inte", en: "is not" },
  { cmp: "*=", sv: "innehåller", en: "contains" },
  { cmp: "!*=", sv: "innehåller inte", en: "does not contain" },
  { cmp: ">", sv: "större än", en: "greater than" },
  { cmp: ">=", sv: "minst", en: "at least" },
  { cmp: "<", sv: "mindre än", en: "less than" },
  { cmp: "<=", sv: "högst", en: "at most" },
];

/** The attributes a condition can be on: those an IFC element has of its own (the selector's attribute facet). */
const ATTRIBUTE_FIELDS = new Set(["Name", "Description", "ObjectType", "Tag", "PredefinedType", "LongName", "GlobalId"]);

const WORD = /^[\p{L}_][\p{L}\p{N}_]*$/u;
const quote = (text) => `"${String(text).replace(/"/g, '\\"')}"`;
/** A key of a property as the grammar reads it: bare where it is a word, else quoted. */
const keyText = (key) => (WORD.test(key) ? key : quote(key));

/** A value of a condition as the query writes it: a number or NULL/TRUE/FALSE bare, a pattern in slashes, else quoted. */
export function valueText(value) {
  if (value === null || value === undefined) {
    return '""';
  }
  if (typeof value !== "object") {
    return valueText({ str: String(value) });
  }
  if ("special" in value) {
    return value.special === null ? "NULL" : value.special ? "TRUE" : "FALSE";
  }
  if (value.regex !== undefined) {
    return `/${value.regex}/`;
  }
  const str = String(value.str ?? "");
  return /^[+-]?(\d+(\.\d+)?|\.\d+)$/.test(str) ? str : quote(str);
}

/** A value as a person types it, from what the grammar read. */
export function valueInput(value) {
  if (!value) {
    return "";
  }
  if ("special" in value) {
    return value.special === null ? "NULL" : value.special ? "TRUE" : "FALSE";
  }
  return value.regex !== undefined ? `/${value.regex}/` : String(value.str ?? "");
}

/** What a person typed as a value: a pattern in slashes, NULL/TRUE/FALSE, else the text itself. */
export function valueOfInput(text) {
  const raw = String(text ?? "");
  const regex = /^\/(.*)\/$/.exec(raw);
  if (regex) {
    return { regex: regex[1] };
  }
  if (raw === "NULL") {
    return { special: null };
  }
  if (raw === "TRUE" || raw === "FALSE") {
    return { special: raw === "TRUE" };
  }
  return { str: raw };
}

/** A facet (selector.js parseQuery) as the query writes it. */
export function facetText(facet) {
  switch (facet.kind) {
    case "entity":
      return `${facet.not ? "! " : ""}${facet.cls}`;
    case "instance":
      return `${facet.not ? "! " : ""}${facet.guid}`;
    case "property":
      return `${keyText(facet.pset.str ?? facet.pset)}.${keyText(facet.prop.str ?? facet.prop)} ${facet.cmp} ${valueText(facet.value)}`;
    case "attribute":
      return `${facet.name} ${facet.cmp} ${valueText(facet.value)}`;
    case "type":
      return `type ${facet.cmp} ${valueText(facet.value)}`;
    case "material":
      return `material ${facet.cmp} ${valueText(facet.value)}`;
    case "model":
      return `model ${facet.cmp} ${valueText(facet.value)}`;
    case "query":
      return `query:${facet.keys} ${facet.cmp} ${valueText(facet.value)}`;
    default:
      return null;
  }
}

/**
 * The query `text` as groups: `{ groups: [{ facets }], editable }`, each group
 * one of its lists with its facets in their order - the order is kept, as the
 * selector reads a list from its first facet on. The builder shows a group's
 * classes (`classesOf`) apart from its conditions (`conditionsOf`). `editable`
 * is false where the text has a part the builder cannot write back (a facet
 * of a kind it does not know): then it is left as text. Throws where the text
 * does not read.
 */
export function groupsOf(text) {
  if (!String(text ?? "").trim()) {
    return { groups: [], editable: true };
  }
  const parsed = readQuery(text);
  const groups = parsed.lists.map((list) => ({ facets: [...list.facets] }));
  const editable = groups.every((group) => group.facets.every((facet) => facetText(facet) !== null));
  return { groups, editable };
}

/** A group's class facets, and the rest (its conditions). */
export const classesOf = (group) => group.facets.filter((facet) => facet.kind === "entity");
export const conditionsOf = (group) => group.facets.filter((facet) => facet.kind !== "entity");

/** A class added to a group: after its last class, so the classes it begins with stay first. */
export function withClass(group, cls) {
  const facets = [...group.facets];
  let at = -1;
  facets.forEach((facet, i) => {
    if (facet.kind === "entity") {
      at = i;
    }
  });
  facets.splice(at + 1, 0, { kind: "entity", not: false, cls });
  return { facets };
}

/** The groups as a query: each group's facets in their order, the groups joined by "+". Empty groups are left out. */
export function queryOf(groups) {
  return groups
    .map((group) => group.facets.map(facetText).filter(Boolean).join(", "))
    .filter(Boolean)
    .join(" + ");
}

/**
 * What a condition on the table's column `column` is (`{ kind, ... }` as a
 * facet without its comparison), or null where the query cannot say it: a
 * property of a set, an IFC attribute, the type's name (`type`), the
 * materials (`material`), or the class. The storey, the building, the file
 * and what a lookup or the table made
 * cannot be asked for in IfcOpenShell's selector.
 */
export function fieldOf(column) {
  if (column?.kind === "mall" && column.attribute) {
    // A mall's own column (BIP.BSAB83): a property where its path is a set and a name, as a condition can say it.
    let keys = null;
    try {
      keys = parsePath(column.attribute);
    } catch {
      return null;
    }
    return keys.length === 2 && keys.every((key) => typeof key === "string") && !/^(type|storey|building|material|materials|container)$/.test(keys[0])
      ? { kind: "property", pset: { str: keys[0] }, prop: { str: keys[1] } } : null;
  }
  if (column?.kind === "material") {
    // The element's materials, by name: the selector's material facet.
    return { kind: "material" };
  }
  if (!column || column.kind) {
    return null;
  }
  if (column.group === ATTRIBUTES) {
    if (column.name === CLASS_COLUMN) {
      return { kind: "entity" };
    }
    if (column.name === TYPE_COLUMN) {
      return { kind: "type" };
    }
    if (column.name === FILE_COLUMN) {
      return { kind: "model" };
    }
    return ATTRIBUTE_FIELDS.has(column.name) ? { kind: "attribute", name: column.name } : null;
  }
  return { kind: "property", pset: { str: column.group }, prop: { str: column.name } };
}

/** A condition's field as a person reads it: "BIP · OP_Skuggobjekt", "Name", "Typ". */
export function fieldLabel(facet) {
  switch (facet.kind) {
    case "property":
      return `${facet.pset.str ?? facet.pset} · ${facet.prop.str ?? facet.prop}`;
    case "attribute":
      return facet.name;
    case "type":
      return TYPE_COLUMN;
    case "material":
      return "Material";
    case "model":
      return FILE_COLUMN;
    case "query":
      return facet.keys;
    case "instance":
      return "GlobalId";
    default:
      return facet.kind;
  }
}

// ---------------------------------------------------------------- a condition on a lookup's column

/** Python's re: a text matched as itself. "/" cannot stand in the grammar's /pattern/, so it is \W, as any sign is. */
const reEscape = (text) => String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\//g, "\\W").replace(/\s+/g, "\\s*");

/**
 * A pattern for the keys `keys`, any case: each as it stands, and - where the
 * lookup tries a key without what follows its "/" (`base`) - with anything
 * after it, so that 27.E is 27.E/34 too. As Python's re.match reads it: from
 * the start, and to the end.
 */
export function keysPattern(keys, base = false) {
  const alternatives = [...new Set(keys)].map(reEscape).join("|");
  return `(?i)(?:${alternatives})${base ? "(?:\\W.*)?" : ""}$`;
}

/**
 * A condition on a column a lookup made (lookup.js) - which no IFC holds, and
 * IfcOpenShell's selector cannot ask for - said on the lookup's key instead
 * (user, 2026-11-16: Benämning dragged to the filter): every key whose value
 * in the column is `text` (=, !=) or holds it (*=, !*=), as a pattern on the
 * model's key column. `entries`: `[key, value]` of the lookup, every one;
 * `base` as the lookup's. `{ cmp, value: { regex }, keys }`, or `{ error }`.
 */
export function lookupCondition(entries, cmp, text, base = false) {
  if (![" =", "!=", "*=", "!*="].some((one) => one.trim() === cmp)) {
    return { error: "only is, is not, contains and does not contain can be said on a lookup's column" };
  }
  const wanted = String(text ?? "").trim().toLowerCase();
  const holds = cmp.includes("*");
  const keys = entries
    .filter(([key, value]) => key && value !== undefined && value !== null
      && (holds ? String(value).toLowerCase().includes(wanted) : String(value).trim().toLowerCase() === wanted))
    .map(([key]) => String(key).trim());
  if (keys.length === 0) {
    return { error: "no key of the lookup has that value" };
  }
  return { cmp: cmp.startsWith("!") ? "!=" : "=", value: { regex: keysPattern(keys, base) }, keys: [...new Set(keys)] };
}

/** The table's column key a condition is on, where it is one of the table's (for its values): group and name, as rows.js columnKey. */
export function columnOfFacet(facet) {
  switch (facet.kind) {
    case "property":
      return { group: facet.pset.str ?? facet.pset, name: facet.prop.str ?? facet.prop };
    case "attribute":
      return { group: ATTRIBUTES, name: facet.name };
    case "type":
      return { group: ATTRIBUTES, name: TYPE_COLUMN };
    case "material":
      return { group: "Material", name: "Material" };
    case "model":
      return { group: ATTRIBUTES, name: FILE_COLUMN };
    default:
      return null;
  }
}

// ---------------------------------------------------------------- "or" and "and" between conditions

/**
 * A condition `facet` added to the groups at group `g` (user, 2026-12-01:
 * "default när man lägger till filter ska alltid vara OR"): into the group
 * where it has no condition yet, else as a group of its own after it - "or" -
 * with the group's classes, as "or" is most often another condition on the
 * same things. `{ groups, at }`, `at` the group it is in. New groups.
 */
export function withCondition(groups, g, facet) {
  const out = groups.map((group) => ({ facets: [...group.facets] }));
  if (out.length === 0) {
    return { groups: [{ facets: [facet] }], at: 0 };
  }
  const at = Math.max(0, Math.min(g, out.length - 1));
  if (conditionsOf(out[at]).length === 0) {
    out[at].facets.push(facet);
    return { groups: out, at };
  }
  out.splice(at + 1, 0, { facets: [...classesOf(out[at]).map((one) => ({ ...one })), facet] });
  return { groups: out, at: at + 1 };
}

/**
 * "och" turned to "eller" at the condition `f` of group `g`: the group parted
 * there, the conditions from `f` on a group of their own with the same
 * classes. New groups.
 */
export function splitAt(groups, g, f) {
  const out = groups.map((group) => ({ facets: [...group.facets] }));
  const group = out[g];
  if (!group) {
    return out;
  }
  const after = group.facets.slice(f).filter((facet) => facet.kind !== "entity");
  group.facets = group.facets.filter((facet, i) => i < f || facet.kind === "entity");
  out.splice(g + 1, 0, { facets: [...classesOf(group).map((one) => ({ ...one })), ...after] });
  return out;
}

/** "eller" turned to "och" before group `g`: its conditions joined to the group before it, whose classes they keep. New groups. */
export function joinUp(groups, g) {
  const out = groups.map((group) => ({ facets: [...group.facets] }));
  if (g < 1 || !out[g]) {
    return out;
  }
  out[g - 1].facets.push(...conditionsOf(out[g]));
  out.splice(g, 1);
  return out;
}
