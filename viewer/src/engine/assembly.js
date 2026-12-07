/**
 * Curtain walls as the whole they are (user, 2026-12-01: "enbart hanteras som
 * stora segment ... aldrig att de enskilda rutorna kommer i listan"). In IFC a
 * curtain wall is an IfcCurtainWall decomposed (IfcRelAggregates) into its
 * mullions (IfcMember) and panels (IfcPlate); the wall itself has no geometry
 * of its own. Here the wall is the element - listed, counted, picked, lit and
 * shown - and its parts only what draws it. A door or a window in it is an
 * element of its own, as it is to anyone taking off quantities, and so is
 * what is under it.
 *
 * Fragments' spatial structure (model.getSpatialStructure) follows
 * IsDecomposedBy, so a curtain wall's parts are under it there: an item node
 * with category nodes under it, and the items under those.
 *
 * Pure: no fragments, no three.
 */

/** The classes whose decomposition is one element: their parts are not elements of their own. */
export const ASSEMBLIES = new Set(["IFCCURTAINWALL"]);
/** What stays an element of its own inside one of those. */
export const APART = new Set(["IFCDOOR", "IFCWINDOW", "IFCDOORSTANDARDCASE", "IFCWINDOWSTANDARDCASE"]);

/**
 * The assemblies of the spatial tree `tree`: `{ partsOf, assemblyOf }`,
 * `partsOf` an assembly's local id -> its parts' local ids (at every depth),
 * `assemblyOf` a part -> its assembly (the outermost, where one is in another).
 */
export function foldOf(tree) {
  const partsOf = new Map();
  const assemblyOf = new Map();
  const walk = (node, category, assembly) => {
    const isItem = node?.localId !== null && node?.localId !== undefined;
    let inside = assembly;
    if (isItem) {
      if (assembly !== null && !APART.has(category)) {
        assemblyOf.set(node.localId, assembly);
        partsOf.get(assembly).push(node.localId);
      } else if (APART.has(category)) {
        // A door in a curtain wall: its own element, and what is under it its own.
        inside = null;
      } else if (ASSEMBLIES.has(category)) {
        partsOf.set(node.localId, []);
        inside = node.localId;
      }
    }
    // An item's children are listed under category nodes; those name what is under them.
    const under = isItem ? category : String(node?.category ?? "").toUpperCase();
    for (const child of node?.children ?? []) {
      walk(child, under, inside);
    }
  };
  walk(tree, "", null);
  // An assembly with no parts is left alone: it is drawn, or not, as any element.
  for (const [id, parts] of partsOf) {
    if (parts.length === 0) {
      partsOf.delete(id);
    }
  }
  return { partsOf, assemblyOf };
}

/**
 * The drawn classes (filter.drawnClasses: key -> `{ name, ids }`) with the
 * parts of assemblies taken out, and each assembly with a drawn part put in
 * under its own class - which has no geometry of its own, so is not among
 * them. `found`: fragments' getItemsOfCategories, category -> ids. `drawn`:
 * the items with geometry. A new Map.
 */
export function foldClasses(classes, found, fold, drawn) {
  const out = new Map();
  for (const [key, { name, ids }] of classes) {
    const kept = ids.filter((id) => !fold.assemblyOf.has(id));
    if (kept.length > 0) {
      out.set(key, { name, ids: kept });
    }
  }
  const has = drawn instanceof Set ? drawn : new Set(drawn);
  for (const [category, ids] of Object.entries(found ?? {})) {
    const key = String(category).toUpperCase();
    const assemblies = ids.filter((id) => fold.partsOf.get(id)?.some((part) => has.has(part)) && !has.has(id));
    if (assemblies.length === 0) {
      continue;
    }
    const known = out.get(key);
    if (known) {
      known.ids.push(...assemblies.filter((id) => !known.ids.includes(id)));
    } else {
      out.set(key, { name: category, ids: assemblies });
    }
  }
  return out;
}
