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
  },
  relationsDefault: { attributes: false, relations: false },
};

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
  return typeof value === "number" && Number.isFinite(value)
    ? { name, value: show(value), number: true }
    : { name, value: show(value) };
}

/** One property or quantity: its name and its value, wherever the value is kept. */
function property(item) {
  const name = isAttribute(item.Name) ? show(item.Name.value) : "";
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
 *   { localId, category, guid, name, type, attributes: [{name, value, number?}],
 *     typeAttributes: [{name, value, number?}],
 *     groups: [{name, origin, properties: [{name, value, number?}]}] }
 * A `value` is always text; `number: true` says the model holds it as a number.
 * `typeAttributes` are the type object's own (its Tag is where a Revit IFC2x3
 * export keeps a room's ElementId: the IfcSpace has none, its IfcSpaceType does).
 * `origin` is "instance" or "type": a type's sets hold for every occurrence of
 * it, and the pane says which is which.
 */
export function describe(item, localId) {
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
      // STYLE: an IFC2x3 door's and window's type is an IfcDoorStyle, an IfcWindowStyle, and is read
      // as the type where the data holds one. Our own conversion does NOT: fragments' importer (3.4.8)
      // has IfcDoorType among the classes it takes and not the two styles, so a door or a window of an
      // IFC2x3 model has no type here (seen 2026-11-10: IfcCSV gives such a door a type.Name). Taking
      // them in is a change to the conversion, and so to every cached model.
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
