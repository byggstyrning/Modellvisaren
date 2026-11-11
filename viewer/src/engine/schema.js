/**
 * The IFC schemas' class names, as web-ifc lists them (IfcWall, IfcSpace ...),
 * for showing fragments' upper-case categories (IFCWALL) the way the schema
 * writes them. web-ifc is in the bundle already, through fragments.
 */

import { IFC2X3, IFC4, IFC4X3 } from "web-ifc";

export { IFC2X3, IFC4, IFC4X3 };

/**
 * Whether any of the schemas has a class under the class `name` (IfcWall has
 * IfcWallStandardCase; IfcSpace has none). web-ifc's classes are derived from
 * one another as the schema's are, so the answer is read off them.
 */
/**
 * Every class of any of the schemas that is one of `bases` or is under one, in
 * upper case (IFCDOORSTYLE), which is how web-ifc names a class's number. Read
 * off web-ifc's classes, as above: nothing is listed by hand, so a class a
 * schema has is found whichever schema it is.
 */
export function classesUnder(bases) {
  const found = new Set();
  for (const schema of [IFC2X3, IFC4, IFC4X3]) {
    const roots = bases.map((name) => schema?.[name]).filter((cls) => typeof cls === "function");
    for (const [name, candidate] of Object.entries(schema ?? {})) {
      if (typeof candidate !== "function") {
        continue;
      }
      for (let cls = candidate; typeof cls === "function" && cls !== Function.prototype; cls = Object.getPrototypeOf(cls)) {
        if (roots.includes(cls)) {
          found.add(name.toUpperCase());
          break;
        }
      }
    }
  }
  return found;
}

/**
 * A class's name as the schemas write it (IfcWallStandardCase), given in any
 * case (IFCWALLSTANDARDCASE, IfcWALL...), or null for no class of theirs.
 */
let spellings = null;
export function schemaName(name) {
  if (!spellings) {
    spellings = new Map();
    for (const schema of [IFC4X3, IFC4, IFC2X3]) {
      for (const [key, value] of Object.entries(schema ?? {})) {
        if (typeof value === "function" && /^Ifc/.test(key) && !spellings.has(key.toUpperCase())) {
          spellings.set(key.toUpperCase(), key);
        }
      }
    }
  }
  return spellings.get(String(name).toUpperCase()) ?? null;
}

export function hasSubclasses(name) {
  for (const schema of [IFC2X3, IFC4, IFC4X3]) {
    const base = schema?.[name];
    if (typeof base !== "function") {
      continue;
    }
    for (const candidate of Object.values(schema)) {
      if (typeof candidate === "function" && Object.getPrototypeOf(candidate) === base) {
        return true;
      }
    }
  }
  return false;
}
