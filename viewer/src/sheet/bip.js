/**
 * An element's BIP category, from its BSABe code: what bipkoder.se's list of
 * type designations (Typbeteckningar) says a code is - Huvudkategori and
 * Underkategori - so a table of quantities can be grouped on what the
 * elements ARE (Bärverk > Pelare, stål) and not only on a code.
 *
 * Pure: no DOM, no network. The list is bip-data.json, which travels in the
 * bundle (the app is offline, docs/BESLUT.md 5) and is refreshed by
 * tools/update-bip.mjs; test/bip.test.mjs asserts on it.
 *
 * How a code is looked up, most certain first:
 *   1. The code as it stands: 27.D/34 is Bärverk > Pelare, stål.
 *   2. Without what follows its "/": that part is the material (/34 steel,
 *      /21 brick, /11 concrete), and BIP lists most parts without one, so
 *      27.B/21 is Bärverk > Innervägg, bärande.
 * Where BIP lists several types for one code (43.CB: three kinds of inner
 * wall), the element's TypeID picks among THOSE by BIP's syntax (IVGxx); it
 * never picks a type of another code: a TypeID is the project's own name, and
 * SB05 for a steel beam is BIP's SBxx of Rumskomplettering. When it cannot
 * pick, the parts the candidates agree on are given and the rest is left out
 * rather than guessed.
 */

import data from "./bip-data.json" with { type: "json" };

/** The column group the BIP categories are listed under, and their columns. */
export const BIP_GROUP = "bipkoder.se";
export const CATEGORY_COLUMN = "Kategori";
export const SUBCATEGORY_COLUMN = "Underkategori";
export const DISCIPLINE_COLUMN = "Disciplin";
export const BIP_TYPE_COLUMN = "Typbeteckning";

/** Which version of BIP the list in the bundle is: `{ version, packagedAt, source }`. */
export const BIP_VERSION = { version: data.version, packagedAt: data.packagedAt, source: data.source };

/** Several underkategorier for one code are listed together up to this many; more are "(flera)". */
const MAX_LISTED = 3;
const SEVERAL = "(flera)";

/** A code as it is compared: no spaces, upper case (27.e/34 is 27.E/34). */
const norm = (code) => String(code ?? "").replace(/\s+/g, "").toUpperCase();

/**
 * The list by code: Map from code to `[{ discipline, category, subcategory, typeId }]`.
 * `rows` defaults to the bundled list; tests give their own.
 */
export function bipIndex(rows = data.types) {
  const byCode = new Map();
  for (const [discipline, category, subcategory, typeId, bsabe] of rows) {
    const key = norm(bsabe);
    if (!byCode.has(key)) {
      byCode.set(key, []);
    }
    byCode.get(key).push({ discipline, category, subcategory, typeId });
  }
  return byCode;
}

/**
 * Whether a project TypeID (IVG02, PS-01) is of BIP's syntax `pattern` (IVGxx,
 * KA0xx): the pattern's letters and digits before its x's, and then only
 * digits or nothing. The letters must END where the pattern's do, so D12 is
 * not of DAxx.
 */
export function typeIdFits(typeId, pattern) {
  const head = String(pattern ?? "").replace(/x+[a-z]*$/i, "");
  if (!head || head === pattern) {
    return false;
  }
  const id = norm(typeId).replace(/[-_]/g, "");
  return id.startsWith(head.toUpperCase()) && /^\d*[A-Z]?$/.test(id.slice(head.length));
}

/** What several candidates agree on: the value they share, a short list, or "(flera)". */
function agreed(values) {
  const unique = [...new Set(values.filter(Boolean))];
  if (unique.length <= 1) {
    return unique[0] ?? "";
  }
  return unique.length <= MAX_LISTED ? unique.sort((a, b) => a.localeCompare(b, "sv")).join(" / ") : SEVERAL;
}

/**
 * What BIP says the element with code `bsabe` (and TypeID `typeId`, if it has
 * one) is: `{ discipline, category, subcategory, typeId, match }`, or null for
 * a code BIP does not list. `match` says how: "exact", "base" (without the
 * material after "/"); each with "+typeid" when the TypeID picked one of
 * several.
 */
export function classify(index, bsabe, typeId = "") {
  const code = norm(bsabe);
  if (!code) {
    return null;
  }
  const tries = [[code, "exact"]];
  const slash = code.indexOf("/");
  if (slash > 0) {
    tries.push([code.slice(0, slash), "base"]);
  }
  for (const [key, match] of tries) {
    const found = index.get(key);
    if (!found) {
      continue;
    }
    let candidates = found;
    let how = match;
    if (found.length > 1 && typeId) {
      const fitting = found.filter((c) => typeIdFits(typeId, c.typeId));
      if (fitting.length > 0) {
        candidates = fitting;
        how = `${match}+typeid`;
      }
    }
    return {
      discipline: agreed(candidates.map((c) => c.discipline)),
      category: agreed(candidates.map((c) => c.category)),
      subcategory: agreed(candidates.map((c) => c.subcategory)),
      typeId: candidates.length === 1 ? candidates[0].typeId : "",
      match: how,
    };
  }
  return null;
}

/** The pset BIP's BSABe and TypeID columns among `columns`, or null where the table has no BSABe. */
export function bipSource(columns) {
  const find = (name) => columns.find((c) => !c.kind && /^BIP$/i.test(c.group) && c.name.toUpperCase() === name.toUpperCase())
    // A model that keeps the code in another set (Pset BIP named otherwise by an exporter) still has it by name.
    ?? columns.find((c) => !c.kind && c.name.toUpperCase() === name.toUpperCase());
  const bsabe = find("BSABe");
  return bsabe ? { bsabe: bsabe.key, typeId: find("TypeID")?.key ?? null } : null;
}

/**
 * The columns the BIP categories add to a table: `[{ name, field }]`, in the
 * order they stand. Disciplin is there for a table of more than building parts
 * (installations, fittings); Typbeteckning shows which BIP type was matched.
 */
export const BIP_COLUMNS = [
  { name: CATEGORY_COLUMN, field: "category" },
  { name: SUBCATEGORY_COLUMN, field: "subcategory" },
  { name: DISCIPLINE_COLUMN, field: "discipline" },
  { name: BIP_TYPE_COLUMN, field: "typeId" },
];
