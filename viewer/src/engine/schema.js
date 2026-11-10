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
