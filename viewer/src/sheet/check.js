/**
 * Model check (user, 2026-11-19: "sätta upp regler och visualisera vad som
 * saknas i modellen") and the project's global filter, both said in the
 * query language of the table's filter (IfcOpenShell's selector, selector.js).
 *
 * A rule is one query. Its classes are what is checked - every element of
 * them, as the query's groups name them (none: every element) - and the whole
 * query is what an element must be to pass: `IfcElement, BIP.BSABe != NULL`
 * checks every element and fails those without a BSABe. An element of the
 * rule's classes that the query does not select fails it.
 *
 * The global filter is a query too: what it selects is left out of every
 * table and the model (`BIP.OP_Skuggobjekt = "Yes"`).
 *
 * Pure: no DOM.
 */

import { readQuery, selectRows } from "./selector.js";
import { facetText } from "./query-edit.js";

/** The rules a project starts with (user, 2026-11-19): BIP.BSABe and BIP.TypeID filled in on every element. */
export const DEFAULT_RULES = [
  { id: "bip-bsabe", name: "BIP.BSABe ifylld", query: "IfcElement, BIP.BSABe != NULL", on: true },
  { id: "bip-typeid", name: "BIP.TypeID ifylld", query: "IfcElement, BIP.TypeID != NULL", on: true },
];

/** The kept rules as they can be used: each with an id, a name and a query; the defaults where none were kept. */
export function keptRules(value) {
  if (!Array.isArray(value)) {
    return DEFAULT_RULES.map((rule) => ({ ...rule }));
  }
  return value
    .filter((rule) => rule && typeof rule.query === "string")
    .map((rule, i) => ({ id: String(rule.id ?? `rule-${i}`), name: String(rule.name ?? rule.query), query: rule.query, on: rule.on !== false }));
}

/** A new rule's id, apart from those of `rules`. */
export function newRuleId(rules) {
  let n = rules.length + 1;
  while (rules.some((rule) => rule.id === `rule-${n}`)) {
    n++;
  }
  return `rule-${n}`;
}

/**
 * A rule that the field `field` (query-edit.js fieldOf: a property, an
 * attribute, the type or the material) is filled in, on every element.
 * `label`: how the field is named ("BIP.BSABe").
 */
export function filledRule(field, label, rules = []) {
  const condition = facetText({ ...field, cmp: "!=", value: { special: null } });
  return { id: newRuleId(rules), name: `${label} ifylld`, query: `IfcElement, ${condition}`, on: true };
}

/** What a rule checks: each group's classes (and GlobalIds) alone; a group naming none checks every element. */
function scopeOf(parsed, rows, ctx) {
  const scope = new Set();
  for (const list of parsed.lists) {
    const named = list.facets.filter((facet) => facet.kind === "entity" || facet.kind === "instance");
    const chosen = named.length === 0 ? rows : selectRows({ lists: [{ facets: named }] }, rows, ctx);
    for (const row of chosen) {
      scope.add(row);
    }
  }
  return scope;
}

/**
 * A rule (its `query`) over the rows: `{ checked, failing }`, the rows it
 * checks and those of them that fail it, in the rows' order. Throws where the
 * query does not read, or asks for what the rows cannot say.
 */
export function checkRule(query, rows, ctx) {
  const parsed = readQuery(query);
  const scope = scopeOf(parsed, rows, ctx);
  const passing = new Set(selectRows(parsed, rows, ctx));
  const checked = rows.filter((row) => scope.has(row));
  return { checked, failing: checked.filter((row) => !passing.has(row)) };
}

/**
 * Every rule that is on, over the rows: `[{ rule, checked, failing, error }]`,
 * a rule that cannot be followed with its `error` and nothing else.
 */
export function checkRules(rules, rows, ctx) {
  return rules.filter((rule) => rule.on !== false).map((rule) => {
    try {
      return { rule, ...checkRule(rule.query, rows, ctx), error: null };
    } catch (error) {
      return { rule, checked: [], failing: [], error: String(error?.message ?? error) };
    }
  });
}

/**
 * What each failing row fails: GlobalId -> the names of its rules, in the
 * rules' order. Of the result `result` (`checkRules`), or of one rule of it
 * where `only` names its id.
 */
export function failuresOf(results, only = null) {
  const out = new Map();
  for (const { rule, failing } of results) {
    if (only && rule.id !== only) {
      continue;
    }
    for (const row of failing) {
      const list = out.get(row.guid) ?? [];
      list.push(rule.name);
      out.set(row.guid, list);
    }
  }
  return out;
}

/**
 * The rows without what the global filter `query` selects: `{ rows, left }`,
 * `left` how many it took out. No query, or one that does not read here,
 * takes nothing (`error` says why for the latter).
 */
export function withoutGlobal(query, rows, ctx) {
  if (!String(query ?? "").trim()) {
    return { rows, left: 0, error: null };
  }
  try {
    const out = new Set(selectRows(readQuery(query), rows, ctx));
    return { rows: out.size === 0 ? rows : rows.filter((row) => !out.has(row)), left: out.size, error: null };
  } catch (error) {
    return { rows, left: 0, error: String(error?.message ?? error) };
  }
}
