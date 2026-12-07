/**
 * Java's object serialization read (java.io.ObjectInputStream's format, the
 * Object Serialization Stream Protocol), enough to read what an application
 * wrote of its own objects: Solibri's ITO templates (ito.js).
 *
 * Nothing is run and no class is needed: an object comes back as
 * `{ class, fields, annotations }`, where `fields` holds every serialized
 * field of the class and its superclasses by name, and `annotations` what a
 * class's own writeObject wrote after them (the elements of an ArrayList, the
 * keys and values of a HashMap) - objects, and block data as `{ block: bytes }`.
 * The usual collections are read into plain values by `plain`.
 */

const MAGIC = 0xaced;
const TC = {
  NULL: 0x70, REFERENCE: 0x71, CLASSDESC: 0x72, OBJECT: 0x73, STRING: 0x74, ARRAY: 0x75, CLASS: 0x76,
  BLOCKDATA: 0x77, ENDBLOCKDATA: 0x78, RESET: 0x79, BLOCKDATALONG: 0x7a, EXCEPTION: 0x7b,
  LONGSTRING: 0x7c, PROXYCLASSDESC: 0x7d, ENUM: 0x7e,
};
const SC = { WRITE_METHOD: 0x01, SERIALIZABLE: 0x02, EXTERNALIZABLE: 0x04, BLOCK_DATA: 0x08, ENUM: 0x10 };
const BASE_HANDLE = 0x7e0000;

/** Reads the stream `bytes` (a Uint8Array): every object at its top level, in order. */
export function readJavaObjects(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  let handles = [];

  const need = (n) => {
    if (at + n > bytes.length) {
      throw new Error("Java serialization: the stream ends early");
    }
  };
  const u8 = () => {
    need(1);
    return bytes[at++];
  };
  const u16 = () => {
    need(2);
    const v = view.getUint16(at);
    at += 2;
    return v;
  };
  const i32 = () => {
    need(4);
    const v = view.getInt32(at);
    at += 4;
    return v;
  };
  const i64 = () => {
    need(8);
    const v = view.getBigInt64(at);
    at += 8;
    return v;
  };
  /** Java's modified UTF-8: as UTF-8, but for NUL and the characters outside the BMP, which no template has. */
  const utf = (length) => {
    need(length);
    const text = new TextDecoder("utf-8").decode(bytes.subarray(at, at + length));
    at += length;
    return text;
  };
  const shortUtf = () => utf(u16());
  const newHandle = (value) => {
    handles.push(value);
    return value;
  };

  function classDesc() {
    const tc = u8();
    if (tc === TC.NULL) {
      return null;
    }
    if (tc === TC.REFERENCE) {
      return handles[i32() - BASE_HANDLE];
    }
    if (tc === TC.PROXYCLASSDESC) {
      const desc = newHandle({ name: "(proxy)", flags: SC.SERIALIZABLE, fields: [], proxy: true });
      const count = i32();
      desc.interfaces = Array.from({ length: count }, shortUtf);
      annotation();
      desc.super = classDesc();
      return desc;
    }
    if (tc !== TC.CLASSDESC) {
      throw new Error(`Java serialization: a class description expected at ${at - 1}, 0x${tc.toString(16)} found`);
    }
    const name = shortUtf();
    i64();
    const desc = newHandle({ name, flags: 0, fields: [], super: null });
    desc.flags = u8();
    const count = u16();
    for (let i = 0; i < count; i++) {
      const type = String.fromCharCode(u8());
      const fieldName = shortUtf();
      const className = type === "L" || type === "[" ? content() : null;
      desc.fields.push({ type, name: fieldName, className });
    }
    annotation();
    desc.super = classDesc();
    return desc;
  }

  /** What a writeObject or a class annotation wrote: objects and block data, up to its end mark. */
  function annotation() {
    const out = [];
    for (;;) {
      const tc = bytes[at];
      if (tc === TC.ENDBLOCKDATA) {
        at++;
        return out;
      }
      out.push(content());
    }
  }

  function value(type) {
    switch (type) {
      case "B": { const v = u8(); return v > 127 ? v - 256 : v; }
      case "C": return String.fromCharCode(u16());
      case "D": { need(8); const v = view.getFloat64(at); at += 8; return v; }
      case "F": { need(4); const v = view.getFloat32(at); at += 4; return v; }
      case "I": return i32();
      case "J": return i64();
      case "S": { const v = u16(); return v > 32767 ? v - 65536 : v; }
      case "Z": return u8() !== 0;
      default: return content();
    }
  }

  /** The classes of `desc`, its highest superclass first: the order their data is written in. */
  const lineage = (desc) => {
    const out = [];
    for (let d = desc; d; d = d.super) {
      out.unshift(d);
    }
    return out;
  };

  function content() {
    const tc = u8();
    switch (tc) {
      case TC.NULL:
        return null;
      case TC.REFERENCE:
        return handles[i32() - BASE_HANDLE];
      case TC.STRING:
        return newHandle(shortUtf());
      case TC.LONGSTRING: {
        const length = Number(i64());
        return newHandle(utf(length));
      }
      case TC.CLASSDESC:
      case TC.PROXYCLASSDESC:
        at--;
        return classDesc();
      case TC.CLASS: {
        const desc = classDesc();
        return newHandle({ javaClass: desc?.name ?? null });
      }
      case TC.ENUM: {
        const desc = classDesc();
        const out = newHandle({ class: desc.name, enum: null });
        out.enum = content();
        return out;
      }
      case TC.ARRAY: {
        const desc = classDesc();
        const out = newHandle({ class: desc.name, array: [] });
        const length = i32();
        const type = desc.name.charAt(1);
        for (let i = 0; i < length; i++) {
          out.array.push(value(type));
        }
        return out;
      }
      case TC.OBJECT: {
        const desc = classDesc();
        const out = newHandle({ class: desc.name, fields: {}, annotations: [] });
        for (const d of lineage(desc)) {
          if (d.flags & SC.EXTERNALIZABLE) {
            if (!(d.flags & SC.BLOCK_DATA)) {
              throw new Error(`Java serialization: ${d.name} is externalized in the old way, which cannot be read without the class`);
            }
            out.annotations.push(...annotation());
            continue;
          }
          for (const f of d.fields) {
            out.fields[f.name] = value(f.type);
          }
          if (d.flags & SC.WRITE_METHOD) {
            const written = annotation();
            out.annotations.push(...written);
            (out.written ??= {})[d.name] = written;
          }
        }
        return out;
      }
      case TC.BLOCKDATA: {
        const length = u8();
        need(length);
        const block = bytes.slice(at, at + length);
        at += length;
        return { block };
      }
      case TC.BLOCKDATALONG: {
        const length = i32();
        need(length);
        const block = bytes.slice(at, at + length);
        at += length;
        return { block };
      }
      case TC.RESET:
        handles = [];
        return content();
      case TC.ENDBLOCKDATA:
        throw new Error(`Java serialization: an end of block data where none was open, at ${at - 1}`);
      default:
        throw new Error(`Java serialization: 0x${tc.toString(16)} at ${at - 1} is not a type code`);
    }
  }

  need(4);
  if (view.getUint16(0) !== MAGIC) {
    throw new Error("Not Java serialization (no 0xACED at the start)");
  }
  at = 4;
  const out = [];
  while (at < bytes.length) {
    out.push(content());
  }
  return out;
}

/** The objects (not the block data) a writeObject wrote of `object`'s class `name`, or of any of its classes. */
const writtenObjects = (object, name = null) =>
  (name ? object.written?.[name] ?? [] : object.annotations ?? []).filter((a) => !(a && a.block instanceof Uint8Array));

/**
 * A read object as a plain value, where it is one of Java's own: a String, a
 * boxed number or boolean, an enum's name, a collection as an array, a map as
 * a Map, a File as its path, a Date as a Date. Anything else as it is.
 */
export function plain(object) {
  if (object === null || typeof object !== "object" || object.block instanceof Uint8Array) {
    return object;
  }
  if ("enum" in object) {
    return object.enum;
  }
  if (Array.isArray(object.array)) {
    return object.array;
  }
  switch (object.class) {
    case "java.lang.Integer": case "java.lang.Long": case "java.lang.Short": case "java.lang.Byte":
    case "java.lang.Double": case "java.lang.Float": case "java.lang.Boolean": case "java.lang.Character":
      return typeof object.fields.value === "bigint" ? Number(object.fields.value) : object.fields.value;
    case "java.util.ArrayList": case "java.util.LinkedList": case "java.util.HashSet": case "java.util.LinkedHashSet":
    case "java.util.TreeSet":
      return writtenObjects(object);
    case "java.util.Vector":
    case "java.util.Stack":
      return (plain(object.fields.elementData) ?? []).slice(0, object.fields.elementCount ?? 0);
    case "java.util.HashMap": case "java.util.LinkedHashMap": case "java.util.Hashtable": case "java.util.TreeMap":
    case "java.util.Properties": {
      const items = writtenObjects(object);
      const map = new Map();
      for (let i = 0; i + 1 < items.length; i += 2) {
        map.set(items[i], items[i + 1]);
      }
      return map;
    }
    case "java.io.File":
      return object.fields.path;
    case "java.util.Date": {
      const block = object.annotations.find((a) => a?.block instanceof Uint8Array)?.block;
      return block && block.length >= 8 ? new Date(Number(new DataView(block.buffer, block.byteOffset).getBigInt64(0))) : null;
    }
    default:
      return object;
  }
}
