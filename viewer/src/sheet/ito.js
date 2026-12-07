/**
 * Solibri's take-off templates (.ito) read as malls (mall.js readMall's shape):
 * `{ name, query, columns: [{ type, name, format }], notes }`.
 *
 * An .ito is a zip of one file, the template as Solibri's ITO plugin wrote it
 * with Java's serialization: an ItoSettings (javaser.js reads it). What it
 * says, and what the mall makes of it:
 *
 *   componentClasses   Solibri's component types (SWall)       the query's classes (IfcWall)
 *   filters            ClassAndPropertyFilter rows: a class,   the query's conditions: an included row is
 *                      include or exclude, and a property      one way in (the rows' ways joined by "+"),
 *                      compared with a value                   an excluded one a condition on every way
 *   columns            ItoColumn: a property, the component,   the mall's columns: GROUP where Solibri groups,
 *                      the floor …, grouping or not, SUM       SUM where it sums a quantity, COUNT for Count,
 *                                                              CONCAT for a text it does not group on
 *
 * What the table has nothing to go on for - a formula, Solibri's own computed
 * volume, the model a component is in, the colour column, an identification
 * other than Material - is left out, and said in `notes`, so that the mall is
 * what can be followed here.
 *
 * THE OPERATORS ARE READ FROM HOW THE TEMPLATES USE THEM, and Solibri's own
 * filter dialog confirms them (user's screenshot, 2026-11-16): 6, with a list
 * of values, is One Of; 11, with one value, Contains; identification 35 is
 * Material. Any other is left out and said.
 */

import { readJavaObjects, plain } from "./javaser.js";
import { unzip } from "./zip.js";

/** Solibri's component types by their class, as the IFC classes the query asks for. Entity: every element. */
const COMPONENTS = {
  SWall: "IfcWall", SCurtainWall: "IfcCurtainWall", SColumn: "IfcColumn", SBeam: "IfcBeam", SSlab: "IfcSlab",
  SRoof: "IfcRoof", SStair: "IfcStair", SStairFlight: "IfcStairFlight", SRamp: "IfcRamp", SRampFlight: "IfcRampFlight",
  SRailing: "IfcRailing", SDoor: "IfcDoor", SWindow: "IfcWindow", SCovering: "IfcCovering", SPlate: "IfcPlate",
  SMember: "IfcMember", SFooting: "IfcFooting", SPile: "IfcPile", SSpace: "IfcSpace", SFurniture: "IfcFurnishingElement",
  SBuildingElementProxy: "IfcBuildingElementProxy", SOpening: "IfcOpeningElement", SChimney: "IfcChimney",
  SShadingDevice: "IfcShadingDevice", SDistributionElement: "IfcDistributionElement", SFlowSegment: "IfcFlowSegment",
  SFlowFitting: "IfcFlowFitting", SFlowTerminal: "IfcFlowTerminal", SZone: "IfcZone", Entity: "IfcElement",
};

/** Solibri's identification columns (by the column's name) as IfcOpenShell's paths, where the table has one. */
const IDENTIFICATIONS = {
  Floor: "storey.Name", Type: "type.Name", Name: "Name", GUID: "GlobalId", Description: "Description", Building: "building.Name",
  Tag: "Tag", "Predefined Type": "predefined_type", ObjectType: "ObjectType",
};

/** The operators, by their place in Solibri's enum, as they are used in the templates read (see above). */
const ONE_OF = 6;
const CONTAINS = 11;
/** Solibri's identification no. 35 is Material: its filter dialog shows it so (user's screenshot, 2026-11-16). */
const MATERIAL = 35;

const shortClass = (name) => String(name ?? "").replace(/^.*\./, "");

/** A key of a path as IfcOpenShell's selector writes it: bare where it is a word, else quoted. */
const pathKey = (key) => (/^[\p{L}_][\p{L}\p{N}_]*$/u.test(key) ? key : `"${key.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`);
const quoted = (value) => `"${String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

/** The IFC class a Solibri component class stands for, or null. */
function ifcClassOf(javaClass) {
  const name = shortClass(javaClass);
  return COMPONENTS[name] ?? (/^S[A-Z]/.test(name) ? `Ifc${name.slice(1)}` : null);
}

/**
 * The template in `bytes`: an .ito (the zip), or the serialized ItoSettings
 * itself. `fileName` names the mall where the template names none.
 */
export async function readIto(bytes, fileName = "", t = (sv, en) => en) {
  let data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (data[0] === 0x50 && data[1] === 0x4b) {
    const files = await unzip(data);
    const inner = [...files.values()].find((b) => b[0] === 0xac && b[1] === 0xed);
    if (!inner) {
      throw new Error(t("ITO-filen har ingen Solibri-mall i sig.", "The ITO file holds no Solibri template."));
    }
    data = inner;
  }
  const [settings] = readJavaObjects(data);
  if (!settings?.class?.endsWith("ItoSettings")) {
    throw new Error(t(`Det här är ingen Solibri-mall (${settings?.class ?? "inget"}).`, `This is no Solibri template (${settings?.class ?? "nothing"}).`));
  }
  return itoToMall(settings.fields, fileName, t);
}

/** An ItoSettings' fields (javaser.js) as a mall. Pure. */
export function itoToMall(settings, fileName = "", t = (sv, en) => en) {
  const notes = [];
  const stem = String(fileName).replace(/^.*[\\/]/, "").replace(/\.ito$/i, "");
  const name = String(settings.name || stem || t("Solibri-mall", "Solibri template")).trim();

  // ---- the query
  const components = (plain(settings.componentClasses) ?? []).map((c) => c?.javaClass).filter(Boolean);
  const classOf = (javaClass) => {
    const ifc = ifcClassOf(javaClass);
    if (!ifc) {
      notes.push(t(`Komponenttypen ${shortClass(javaClass)} har ingen IFC-klass här`, `The component type ${shortClass(javaClass)} has no IFC class here`));
    }
    return ifc;
  };
  const baseClasses = [...new Set(components.map(classOf).filter(Boolean))];

  /** A filter row's condition as facets: `{ facets: [..] }`, several ways in for an included "one of", or null. */
  const conditionsOf = (filter, include) => {
    const f = filter.fields;
    const ref = f.propertyReference;
    if (!ref) {
      return { ways: [[]] };
    }
    const values = filter.annotations.filter((a) => !(a?.block instanceof Uint8Array)).map(plain).flat().filter((v) => v !== null && v !== undefined);
    const op = f.operator?.fields?.ordinal;
    let path = null;
    if (ref.fields.propertySet !== undefined && ref.fields.property !== undefined) {
      path = `${pathKey(ref.fields.propertySet)}.${pathKey(ref.fields.property)}`;
    } else if (ref.fields.type?.fields?.ordinal === MATERIAL) {
      // Solibri's Material: the selector's material facet, on the names of the element's materials.
      path = "material";
    } else {
      const what = ref.fields.type?.fields?.ordinal;
      notes.push(t(
        `Filtret ${include ? "Inkludera" : "Exkludera"} ${shortClass(f.clazz?.javaClass)} på Solibris identifiering nr ${what} (${values.join(", ")}) kan inte följas här och är utelämnat`,
        `The filter ${include ? "include" : "exclude"} ${shortClass(f.clazz?.javaClass)} on Solibri's identification no. ${what} (${values.join(", ")}) cannot be followed here and is left out`,
      ));
      return null;
    }
    if (op === ONE_OF) {
      // Included: one way in for each value. Excluded: none of them, on every way.
      return include
        ? { ways: values.map((v) => [`${path} = ${quoted(v)}`]) }
        : { ways: [values.map((v) => `${path} != ${quoted(v)}`)] };
    }
    if (op === CONTAINS && values.length === 1) {
      return { ways: [[`${path} ${include ? "*=" : "!*="} ${quoted(values[0])}`]] };
    }
    notes.push(t(
      `Filtret på ${path} med Solibris operator nr ${op} (${values.join(", ")}) är utelämnat`,
      `The filter on ${path} with Solibri's operator no. ${op} (${values.join(", ")}) is left out`,
    ));
    return null;
  };

  const ways = [];
  const excluded = [];
  const whole = new Set();
  for (const filter of plain(settings.filters) ?? []) {
    if (!filter?.fields) {
      continue;
    }
    const include = (filter.fields.filterState?.enum ?? "include") !== "exclude";
    const javaClass = filter.fields.clazz?.javaClass;
    const isEntity = shortClass(javaClass) === "Entity";
    const classes = isEntity ? (baseClasses.length > 0 ? baseClasses : ["IfcElement"]) : [classOf(javaClass)].filter(Boolean);
    const condition = conditionsOf(filter, include);
    if (!condition || classes.length === 0) {
      continue;
    }
    if (include) {
      for (const c of classes) {
        for (const facets of condition.ways) {
          if (facets.length === 0) {
            whole.add(c);
          }
          ways.push({ c, facets });
        }
      }
    } else {
      // Excluded from every component (Entity), or from its own class alone.
      excluded.push(...condition.ways.flat().map((facet) => ({ only: isEntity ? null : classes, facet })));
    }
  }
  // No row lets anything in: the component types alone.
  if (ways.length === 0) {
    for (const c of baseClasses.length > 0 ? baseClasses : ["IfcElement"]) {
      whole.add(c);
      ways.push({ c, facets: [] });
    }
  }
  // A class let in as a whole takes in its rows with conditions: those add nothing.
  const kept = ways.filter((w) => w.facets.length === 0 || !whole.has(w.c));
  const seen = new Set();
  const parts = [];
  for (const w of kept) {
    const facets = [w.c, ...w.facets, ...excluded.filter((e) => !e.only || e.only.includes(w.c)).map((e) => e.facet)];
    const text = facets.join(", ");
    if (!seen.has(text)) {
      seen.add(text);
      parts.push(text);
    }
  }
  const query = parts.join(" + ");

  // ---- the columns
  const columns = [];
  const paths = new Set();
  let counted = false;
  for (const column of plain(settings.columns) ?? []) {
    const f = column?.fields;
    if (!f) {
      continue;
    }
    const kind = shortClass(column.class);
    const grouping = f.isGrouping === true;
    const operator = String(f.operator?.enum ?? "SUM").toUpperCase();
    let path = null;
    let numeric = false;
    if (kind === "CustomColorColumn") {
      continue;
    } else if (kind === "CountColumn") {
      if (!counted) {
        columns.push({ type: "COUNT", name: t("st", "count"), format: "" });
        counted = true;
      }
      continue;
    } else if (kind === "ComponentTypeColumn") {
      path = "class";
    } else if (kind === "IdentificationTypeColumn") {
      path = IDENTIFICATIONS[f.name] ?? null;
      if (!path) {
        notes.push(f.name === "Model"
          ? t("Kolumnen Model (vilken modell elementet är i) finns inte i en mall och är utelämnad", "The column Model (which model the element is in) has no place in a template and is left out")
          : t(`Kolumnen ${f.name} (Solibris egen identifiering) kan inte läsas här och är utelämnad`, `The column ${f.name} (Solibri's own identification) cannot be read here and is left out`));
        continue;
      }
    } else if (kind === "PropertySetColumn") {
      if (String(f.propertySetName).startsWith("__FORMULA")) {
        notes.push(t(`Kolumnen ${f.name} är en formel i Solibri (${f.propertyName}) och är utelämnad`, `The column ${f.name} is a formula in Solibri (${f.propertyName}) and is left out`));
        continue;
      }
      path = `${pathKey(f.propertySetName)}.${pathKey(f.propertyName)}`;
      numeric = !/\.String$|\.Boolean$/.test(f.columnClass?.javaClass ?? "java.lang.String");
      if (f.name !== `${f.propertySetName}.${f.propertyName}`) {
        notes.push(t(`Kolumnen ${f.name} läser ${f.propertySetName}.${f.propertyName} och heter så i mallen`, `The column ${f.name} reads ${f.propertySetName}.${f.propertyName} and is called that in the template`));
      }
    } else {
      notes.push(t(`Kolumnen ${f.name} (${kind}${f.fieldName ? `, Solibris ${f.fieldName}` : ""}) kan inte läsas här och är utelämnad`,
        `The column ${f.name} (${kind}${f.fieldName ? `, Solibri's ${f.fieldName}` : ""}) cannot be read here and is left out`));
      continue;
    }
    if (paths.has(path)) {
      notes.push(t(`Kolumnen ${f.name} står två gånger i Solibri-mallen och tas med en gång`, `The column ${f.name} is in the Solibri template twice and is taken once`));
      continue;
    }
    paths.add(path);
    const type = grouping ? "GROUP" : numeric ? (["SUM", "AVERAGE", "MIN", "MAX"].includes(operator) ? operator : "SUM") : "CONCAT";
    columns.push({ type, name: path, format: "" });
  }
  if (columns.length === 0) {
    throw new Error(t("Solibri-mallen har inga kolumner som kan läsas här.", "The Solibri template has no columns that can be read here."));
  }
  return { name, query, columns, notes, from: "ito" };
}
