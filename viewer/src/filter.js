/**
 * The arithmetic of the filter panel (the gear, top right): which IFC classes
 * there are, which properties the elements of a class carry, which values
 * those properties take, and which elements a choice keeps.
 *
 * Pure: no scene, no DOM, no library. Its input is what src/props.js makes of
 * an item (`describe`), so it reads the same attributes and property sets the
 * properties pane shows, and test/filter.test.mjs asserts on it with
 * hand-written data.
 */

/** The group the element's own attributes (Name, ObjectType, Tag ...) are listed under. */
export const ATTRIBUTES = "";

/** Between a group's name and a property's name in a key: never in either. */
const SEP = "\u0000";

/** The value of an element that does not have the property at all. */
export const MISSING = null;

/** One property's key: its group (a pset, a qto, or ATTRIBUTES) and its name. */
export const keyOf = (group, name) => `${group}${SEP}${name}`;

/** A key back into `{ group, name }`. */
export function splitKey(key) {
  const at = key.indexOf(SEP);
  return { group: key.slice(0, at), name: key.slice(at + 1) };
}

/**
 * A class's key. Fragments writes a category as the schema does in one place
 * (`IfcWall`) and upper-case in another (`IFCWALL`); the filter keys on the
 * upper-case one so the two are one class.
 */
export const classKey = (category) => String(category).toUpperCase();

/**
 * The classes worth a row in the panel: those with elements that are DRAWN.
 * Fragments lists the IFC*TYPE objects, property sets, relations and so on as
 * categories of their own (claude-kit, ifc.md); none of them has geometry, so
 * a class is kept only for the ids it has among `withGeometry`.
 *
 * `found` is getItemsOfCategories' answer, `{ category: localIds }`. Returns
 * a Map from class key to `{ name, ids }`, the name as fragments gave it.
 */
export function drawnClasses(found, withGeometry) {
  const drawn = withGeometry instanceof Set ? withGeometry : new Set(withGeometry);
  const classes = new Map();
  for (const [category, ids] of Object.entries(found ?? {})) {
    const kept = ids.filter((id) => drawn.has(id));
    if (kept.length === 0) {
      continue;
    }
    const key = classKey(category);
    const known = classes.get(key);
    if (known) {
      known.ids.push(...kept);
    } else {
      classes.set(key, { name: category, ids: kept });
    }
  }
  return classes;
}

/**
 * One element's properties as a flat Map from key to value text: its
 * attributes, then its type's sets, then its own sets - so where an instance
 * and its type both carry a set of the same name, the instance's value is the
 * one that counts, as it is in IFC.
 */
export function flatten(described) {
  const row = new Map();
  for (const { name, value } of described.attributes ?? []) {
    row.set(keyOf(ATTRIBUTES, name), value);
  }
  for (const origin of ["type", "instance"]) {
    for (const group of described.groups ?? []) {
      if (group.origin !== origin) {
        continue;
      }
      for (const { name, value } of group.properties) {
        row.set(keyOf(group.name, name), value);
      }
    }
  }
  return row;
}

/**
 * Every property the rows carry, with how many rows carry it:
 * `[{ key, group, name, count }]`, the attributes first, then by group and
 * name.
 */
export function properties(rows) {
  const counts = new Map();
  for (const row of rows) {
    for (const key of row.keys()) {
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return [...counts]
    .map(([key, count]) => ({ key, ...splitKey(key), count }))
    .sort((a, b) => {
      if ((a.group === ATTRIBUTES) !== (b.group === ATTRIBUTES)) {
        return a.group === ATTRIBUTES ? -1 : 1;
      }
      return a.group.localeCompare(b.group) || a.name.localeCompare(b.name);
    });
}

/**
 * The values one property takes across the rows, with how many rows take each:
 * `[{ value, count }]`, the commonest first. Rows without the property count
 * under MISSING, which comes last.
 */
export function values(rows, key) {
  const counts = new Map();
  for (const row of rows) {
    const value = row.has(key) ? row.get(key) : MISSING;
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return [...counts]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => {
      if ((a.value === MISSING) !== (b.value === MISSING)) {
        return a.value === MISSING ? 1 : -1;
      }
      return b.count - a.count || a.value.localeCompare(b.value, undefined, { numeric: true });
    });
}

/** Whether a row is kept by a choice of values (MISSING among them keeps the rows without it). */
export function keeps(row, key, chosen) {
  return chosen.has(row?.has(key) ? row.get(key) : MISSING);
}
