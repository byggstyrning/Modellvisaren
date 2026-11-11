/**
 * Turns fragments' item data into what the properties pane shows.
 *
 * Pure: no scene, no DOM, no library. The input is what
 * `model.getItemsData([id], ITEM_QUERY)` returns for one item; the output is
 * plain JSON the app renders natively. Kept apart so it can be asserted on in
 * test/props.test.mjs with hand-written data.
 *
 * The shape fragments gives back: every attribute is `{ value, type? }`, and a
 * followed relation is an ARRAY of items of the same shape. `IsDefinedBy` comes
 * back as the related things themselves (the IfcRel in between is flattened
 * away), and fragments' importer files BOTH IfcRelDefinesByProperties and
 * IfcRelDefinesByType under that one name (IfcImporter.relations in
 * @thatopen/fragments 3.4.7). So the list holds property and quantity sets,
 * each with `HasProperties` or `Quantities`, and the type object, whose own
 * sets hang off `HasPropertySets`. `IsTypedBy` is read too, for a model
 * imported with every relation.
 */

/** What getItemsData is asked for: attributes, sets, and the type with its sets. */
export const ITEM_QUERY = {
  attributesDefault: true,
  relations: {
    IsDefinedBy: { attributes: true, relations: true },
    IsTypedBy: { attributes: true, relations: true },
    HasPropertySets: { attributes: true, relations: true },
    HasProperties: { attributes: true, relations: true },
    Quantities: { attributes: true, relations: true },
    // What it is classified as and made of, and the groups it is in: which they are. What each of them
    // says is read apart (ASSOCIATION_QUERY): followed from here, a classification would bring every
    // element that has it along, for every element read.
    HasAssociations: { attributes: true, relations: false },
    HasAssignments: { attributes: true, relations: false },
  },
  relationsDefault: { attributes: false, relations: false },
};

/**
 * What is asked of a classification reference, a material or a group itself:
 * its attributes and one step on (the classification it is of, a list's
 * materials, a layer set's layers), and not the elements that have it.
 */
export const ASSOCIATION_QUERY = {
  attributesDefault: true,
  relations: {
    ClassificationForObjects: { attributes: false, relations: false },
    AssociatedTo: { attributes: false, relations: false },
    IsGroupedBy: { attributes: false, relations: false },
  },
  relationsDefault: { attributes: true, relations: false },
};

const localIdOf = (x) => (typeof x?._localId?.value === "number" ? x._localId.value : null);
const categoryOf = (x) => show(x?._category?.value).toUpperCase();

/**
 * One classification reference, material or group as fragments gives it
 * (ASSOCIATION_QUERY), kept small: `{ category, attributes: { name: text },
 * children: [localId] }`. The children are what it leads on to that is of the
 * same matter - a classification, a material in any form - by their class and
 * not by the name of the attribute that holds them.
 */
export function associationNode(item) {
  const attributes = {};
  const children = [];
  for (const [key, value] of Object.entries(item ?? {})) {
    if (key.startsWith("_")) {
      continue;
    }
    if (isAttribute(value)) {
      attributes[key] = show(value.value);
    } else if (Array.isArray(value)) {
      for (const child of value) {
        if (localIdOf(child) !== null && /MATERIAL|CLASSIFICATION/.test(categoryOf(child))) {
          children.push(localIdOf(child));
        }
      }
    }
  }
  return { category: categoryOf(item), attributes, children };
}

/** The local ids of what an item, and its type, is classified as, made of and grouped in. */
export function associationIds(item) {
  const ids = [];
  const take = (owner) => {
    for (const key of ["HasAssociations", "HasAssignments"]) {
      for (const one of Array.isArray(owner?.[key]) ? owner[key] : []) {
        if (localIdOf(one) !== null) {
          ids.push(localIdOf(one));
        }
      }
    }
  };
  take(item);
  for (const related of [...(Array.isArray(item?.IsDefinedBy) ? item.IsDefinedBy : []), ...(Array.isArray(item?.IsTypedBy) ? item.IsTypedBy : [])]) {
    take(related);
  }
  return ids;
}

/** The names of the materials a material of any form holds, in its own order: a layer set's layers, a list's members. */
function materialNames(id, nodes, depth = 0) {
  const node = nodes.get(id);
  if (!node || depth > 6) {
    return [];
  }
  if (node.category === "IFCMATERIAL") {
    return node.attributes.Name ? [node.attributes.Name] : [];
  }
  return node.children.flatMap((child) => materialNames(child, nodes, depth + 1));
}

/**
 * The groups that say what an owner (an element, or its type) is classified
 * as, made of and grouped in, from what was read of each (`nodes`, local id ->
 * associationNode). Each group has a `kind`, so that nothing takes it for a
 * property set of the same name:
 *
 *   Klassificering   a property a classification system (CoClass_KO), its value the code and the name (QQC Dörr)
 *   Material         one property, Material: the materials' names, in their order
 *   Grupp            one property, Grupp: the names of the groups, systems and zones it is in
 */
function associationGroups(owners, nodes) {
  const classes = new Map();
  let materials = null;
  const groups = [];
  for (const owner of owners) {
    for (const one of Array.isArray(owner?.HasAssociations) ? owner.HasAssociations : []) {
      const id = localIdOf(one);
      const node = nodes.get(id);
      if (!node) {
        continue;
      }
      if (node.category.includes("CLASSIFICATION")) {
        const source = node.children.map((child) => nodes.get(child)).find((n) => n?.category === "IFCCLASSIFICATION");
        const system = source?.attributes.Name || "Klassificering";
        const value = [node.attributes.Identification || node.attributes.ItemReference, node.attributes.Name].filter(Boolean).join(" ");
        // The element's own before its type's: the first of a system is kept.
        if (value && !classes.has(system)) {
          classes.set(system, value);
        }
      } else if (node.category.includes("MATERIAL") && materials === null) {
        const names = materialNames(id, nodes);
        materials = names.length > 0 ? names.join(", ") : node.attributes.Name || node.attributes.LayerSetName || "";
      }
    }
    for (const one of Array.isArray(owner?.HasAssignments) ? owner.HasAssignments : []) {
      const name = isAttribute(one?.Name) ? show(one.Name.value) : "";
      if (name && /GROUP|SYSTEM|ZONE/.test(categoryOf(one)) && !groups.includes(name)) {
        groups.push(name);
      }
    }
  }
  const out = [];
  if (classes.size > 0) {
    out.push({
      name: "Klassificering", origin: "instance", kind: "classification",
      properties: [...classes].map(([name, value]) => ({ name, value })).sort((a, b) => a.name.localeCompare(b.name)),
    });
  }
  if (materials) {
    out.push({ name: "Material", origin: "instance", kind: "material", properties: [{ name: "Material", value: materials }] });
  }
  if (groups.length > 0) {
    out.push({ name: "Grupp", origin: "instance", kind: "group", properties: [{ name: "Grupp", value: groups.join(", ") }] });
  }
  return out;
}

/**
 * The attribute names that hold a property's VALUE, in the order they are
 * looked for: a single value, a quantity of each kind, an enumeration, a list,
 * a bounded value.
 */
const VALUE_KEYS = [
  "NominalValue",
  "LengthValue", "AreaValue", "VolumeValue", "CountValue", "WeightValue", "TimeValue",
  "EnumerationValues", "ListValues",
  "LowerBoundValue", "UpperBoundValue", "SetPointValue",
];

const isAttribute = (x) => x !== null && typeof x === "object" && !Array.isArray(x) && "value" in x;

/** An attribute's value as text. Lists join; booleans read as the IFC words. */
export function show(value) {
  if (value === null || value === undefined) {
    return "";
  }
  if (Array.isArray(value)) {
    return value.map((v) => show(isAttribute(v) ? v.value : v)).join(", ");
  }
  if (typeof value === "boolean") {
    return value ? "TRUE" : "FALSE";
  }
  if (typeof value === "number") {
    // Floating-point noise (4.199999999999999) is not information.
    return Number.isInteger(value) ? String(value) : String(Number(value.toPrecision(12)));
  }
  return String(value);
}

/**
 * A name and its value as text, with `number: true` where the MODEL holds a
 * number. The text alone cannot say: "101" is a room's name in one property
 * and a count in the next, and "0101" read as a number has lost its zero.
 */
function named(name, value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return { name, value: show(value), number: true };
  }
  // A truth reads TRUE or FALSE, and is said to be one: IfcOpenShell's `IsExternal = TRUE` is not the word.
  return typeof value === "boolean" ? { name, value: show(value), boolean: true } : { name, value: show(value) };
}

/** One property or quantity: its name and its value, wherever the value is kept. */
function property(item) {
  const name = isAttribute(item.Name) ? show(item.Name.value) : "";
  // A quantity or a property made of others (IFC4: a wall's layer, with its width): what it is made of. One
  // member is its value, as the number it is; several are said by name. `complex` marks it: IfcCSV has
  // nothing to give for such a one but a dump of its insides.
  const members = Array.isArray(item.HasQuantities) ? item.HasQuantities : Array.isArray(item.HasProperties) ? item.HasProperties : null;
  if (members) {
    const parts = members.map(property);
    if (parts.length === 1) {
      return { ...parts[0], name, complex: true };
    }
    return { name, value: parts.map((p) => `${p.name}: ${p.value}`).join(", "), complex: true };
  }
  for (const key of VALUE_KEYS) {
    if (isAttribute(item[key])) {
      return named(name, item[key].value);
    }
    if (Array.isArray(item[key])) {
      return { name, value: show(item[key]) };
    }
  }
  // A property kind not listed above: the first plain attribute that is not
  // bookkeeping. Better a value under the right name than a silent blank.
  for (const [key, attr] of Object.entries(item)) {
    if (!key.startsWith("_") && key !== "Name" && key !== "Description" && key !== "Unit" && isAttribute(attr)) {
      return named(name, attr.value);
    }
  }
  return { name, value: "" };
}

/** One property or quantity set as a group, or null for anything else. */
function group(set, origin) {
  const members = Array.isArray(set.HasProperties) ? set.HasProperties
    : Array.isArray(set.Quantities) ? set.Quantities
      : null;
  if (!members) {
    return null;
  }
  const name = isAttribute(set.Name) ? show(set.Name.value) : show(set._category?.value);
  return {
    name,
    origin,
    properties: members.map(property).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

/**
 * The pane's content for one item:
 *   { localId, category, guid, name, type, attributes: [{name, value, number?, boolean?}],
 *     typeAttributes: [{name, value, number?, boolean?}],
 *     groups: [{name, origin, properties: [{name, value, number?, boolean?}]}] }
 * A `value` is always text; `number: true` says the model holds it as a
 * number, `boolean: true` that it holds a truth (the text is TRUE or FALSE).
 * `typeAttributes` are the type object's own (its Tag is where a Revit IFC2x3
 * export keeps a room's ElementId: the IfcSpace has none, its IfcSpaceType does).
 * `origin` is "instance" or "type": a type's sets hold for every occurrence of
 * it, and the pane says which is which. `associations` is what was read of the
 * item's classifications, materials and groups (local id -> associationNode);
 * with it the groups Klassificering, Material and Grupp are there too.
 */
export function describe(item, localId, associations = new Map()) {
  const attributes = [];
  for (const [key, attr] of Object.entries(item)) {
    if (key.startsWith("_") || !isAttribute(attr)) {
      continue;
    }
    attributes.push(named(key, attr.value));
  }

  const groups = [];
  const types = [];
  for (const related of Array.isArray(item.IsDefinedBy) ? item.IsDefinedBy : []) {
    const found = group(related, "instance");
    if (found) {
      groups.push(found);
    } else if (Array.isArray(related.HasPropertySets) || /(TYPE|STYLE)$/i.test(show(related._category?.value))) {
      // STYLE: an IFC2x3 door's and window's type is an IfcDoorStyle, an IfcWindowStyle. Fragments'
      // importer does not take the two by itself; the conversion adds them (convert.js takeEverything).
      types.push(related);
    }
  }
  types.push(...(Array.isArray(item.IsTypedBy) ? item.IsTypedBy : []));
  let typeName = null;
  const typeAttributes = [];
  for (const type of types) {
    typeName = isAttribute(type.Name) ? show(type.Name.value) : typeName;
    if (typeAttributes.length === 0) {
      for (const [key, attr] of Object.entries(type)) {
        if (!key.startsWith("_") && isAttribute(attr)) {
          typeAttributes.push(named(key, attr.value));
        }
      }
    }
    for (const set of Array.isArray(type.HasPropertySets) ? type.HasPropertySets : []) {
      const found = group(set, "type");
      if (found) {
        groups.push(found);
      }
    }
  }
  groups.sort((a, b) => (a.origin === b.origin
    ? a.name.localeCompare(b.name)
    : a.origin === "instance" ? -1 : 1));
  // The element's own first, then its type's: a material or a class of a system the element does not say itself.
  groups.push(...associationGroups([item, ...types], associations));

  return {
    localId,
    category: show(item._category?.value),
    guid: show(item._guid?.value ?? item.GlobalId?.value),
    name: isAttribute(item.Name) ? show(item.Name.value) : "",
    type: typeName,
    attributes,
    typeAttributes,
    groups,
  };
}
