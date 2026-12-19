/**
 * Textures stored in an IFC: read when the model is converted, drawn by ./texture-view.js.
 *
 * Fragments (3.4.8) and web-ifc (0.0.77) carry a body's positions and normals and a material's
 * colour, nothing of a texture: an IfcSurfaceStyleWithTextures arrives as its plain colour. So
 * the texture entities are read here, from the importer's own web-ifc model (the same Dispose hook
 * as the annotations, engine/convert.js), and travel with the annotations in the cache entry
 * (`annotations.textures`).
 *
 * What is read: an IfcIndexedTriangleTextureMap on an IfcTriangulatedFaceSet (IFC4), its texture
 * an IfcBlobTexture (PNG or JPEG) or an IfcImageTexture (a URL, fetched by the page beside the
 * IFC). Every product that draws the face set, directly or through an IfcMappedItem, gets the
 * face set's triangles with their texture coordinates, placed where web-ifc places the body
 * (its flat mesh's transformation). Anything else (an IfcTextureMap on IfcFace, an
 * IfcPixelTexture, a format the browser cannot decode) is counted in `skipped` and left in the
 * style's colour, which fragments draws anyway.
 *
 * Pure apart from the web-ifc API it is handed: test/textures.test.mjs runs it on small IFCs in
 * Node.
 */

/** A value of web-ifc's GetLine, whatever its wrapping: a number, a text, a boolean, or null. */
function val(x) {
  if (x === null || x === undefined) {
    return null;
  }
  if (typeof x !== "object") {
    return x;
  }
  if ("_representationValue" in x && x._representationValue !== null && x._representationValue !== undefined) {
    return x._representationValue;
  }
  if ("_internalValue" in x) {
    const n = Number(x._internalValue);
    return Number.isFinite(n) ? n : x._internalValue;
  }
  return "value" in x ? x.value : null;
}

const num = (x) => Number(val(x));
const refOf = (x) => (x && typeof x === "object" && typeof x.value === "number" && x.type === 5 ? x.value : null);
const list = (x) => (Array.isArray(x) ? x : []);
const idsOf = (api, modelID, type, inherited = false) => {
  if (typeof type !== "number") {
    return [];
  }
  const vector = api.GetLineIDsWithType(modelID, type, inherited);
  const out = [];
  for (let i = 0; i < vector.size(); i++) {
    out.push(vector.get(i));
  }
  return out;
};

/** The formats the page can decode (createImageBitmap): the RasterFormat's name, upper case, to a MIME type. */
export const IMAGE_TYPES = { PNG: "image/png", JPG: "image/jpeg", JPEG: "image/jpeg" };

/**
 * The textures of the model `modelID` in `api` (a web-ifc IfcAPI with the model's geometry
 * streamed), or null when it has none. `W` is web-ifc's module (its type codes).
 *
 * `{ textures: { [id]: { kind: "blob"|"url", format?, url?, repeatS, repeatT } },
 *    meshes: [{ guid, texture, double, positions, uvs, matrix }],
 *    skipped: { reason: count } }`
 *
 * `positions` are the face set's own coordinates, three per corner, triangle by triangle;
 * `matrix` (column-major, 16) takes them into the fragments model's frame, as web-ifc places the
 * body. A blob's bytes are not in here: web-ifc cuts an IfcBinary short (0.0.77: RasterCode
 * "089504E470D0A..." comes back as "089504E470"), so they are read from the file itself
 * (readBlobs) by the caller.
 */
export function readTextures(api, modelID, W) {
  const mapIds = idsOf(api, modelID, W.IFCINDEXEDTRIANGLETEXTUREMAP);
  const skipped = {};
  const skip = (reason, n = 1) => {
    skipped[reason] = (skipped[reason] ?? 0) + n;
  };
  const faceMaps = idsOf(api, modelID, W.IFCTEXTUREMAP).length;
  if (faceMaps > 0) {
    skip("IfcTextureMap (on IfcFace)", faceMaps);
  }
  if (mapIds.length === 0) {
    return faceMaps > 0 ? { textures: {}, meshes: [], skipped } : null;
  }
  // Each line once: a thousand maps share one texture.
  const lines = new Map();
  const get = (id) => {
    if (id === null || id === undefined) {
      return null;
    }
    if (!lines.has(id)) {
      lines.set(id, api.GetLine(modelID, id, false));
    }
    return lines.get(id);
  };
  const textures = {};
  /** face set id -> { texture, triangles: { positions, uvs }, double } */
  const bodies = new Map();

  for (const mapId of mapIds) {
    const map = get(mapId);
    const faceSetId = refOf(map?.MappedTo);
    const faceSet = get(faceSetId);
    if (!faceSet || faceSet.type !== W.IFCTRIANGULATEDFACESET) {
      skip("texture map on a body that is not an IfcTriangulatedFaceSet");
      continue;
    }
    // The first texture of the map that the page can use. Several (a diffuse and a bump map, say): the first usable.
    let textureId = null;
    for (const r of list(map.Maps)) {
      const id = refOf(r);
      const texture = get(id);
      if (!texture) {
        continue;
      }
      const repeat = { repeatS: val(texture.RepeatS) !== false, repeatT: val(texture.RepeatT) !== false };
      if (texture.TextureTransform) {
        skip("TextureTransform (not applied)");
      }
      if (texture.type === W.IFCBLOBTEXTURE) {
        const format = String(val(texture.RasterFormat) ?? "").toUpperCase();
        if (!IMAGE_TYPES[format]) {
          skip(`IfcBlobTexture in ${format || "no format"}`);
          continue;
        }
        textures[id] = { kind: "blob", format, ...repeat };
      } else if (texture.type === W.IFCIMAGETEXTURE) {
        const url = val(texture.URLReference);
        if (!url) {
          skip("IfcImageTexture without a URL");
          continue;
        }
        textures[id] = { kind: "url", url: String(url), ...repeat };
      } else {
        skip(texture.type === W.IFCPIXELTEXTURE ? "IfcPixelTexture" : "a texture of another kind");
        continue;
      }
      textureId = id;
      break;
    }
    if (textureId === null) {
      continue;
    }
    const triangles = faceSetTriangles(get, faceSet, map);
    if (!triangles) {
      skip("texture coordinates that do not match the face set");
      continue;
    }
    bodies.set(faceSetId, { texture: textureId, ...triangles, double: true });
  }
  if (bodies.size === 0) {
    return { textures: {}, meshes: [], skipped };
  }

  // Which products draw those bodies: a shape representation holding one (or a mapped item of one), the
  // product definition shapes holding that, the products with that shape. Forward only: web-ifc's inverse
  // lookups cost ~0.4 ms each (1 000 walls: 0.5 s), reading every line of a kind forward costs far less.
  /** representation id -> the textured face set ids it draws (directly, or mapped) */
  const drawsWith = new Map();
  const repItems = new Map();
  for (const rep of idsOf(api, modelID, W.IFCSHAPEREPRESENTATION)) {
    const items = list(api.GetLine(modelID, rep, false)?.Items).map(refOf).filter((id) => id !== null);
    repItems.set(rep, items);
    const direct = items.filter((id) => bodies.has(id));
    if (direct.length > 0) {
      drawsWith.set(rep, new Set(direct));
    }
  }
  // Mapped: an IfcMappedItem of a representation map whose representation draws a textured body.
  const mapDraws = new Map();
  for (const id of idsOf(api, modelID, W.IFCREPRESENTATIONMAP)) {
    const faceSets = drawsWith.get(refOf(api.GetLine(modelID, id, false)?.MappedRepresentation));
    if (faceSets) {
      mapDraws.set(id, faceSets);
    }
  }
  if (mapDraws.size > 0) {
    const mappedItems = new Map();
    for (const id of idsOf(api, modelID, W.IFCMAPPEDITEM)) {
      const faceSets = mapDraws.get(refOf(api.GetLine(modelID, id, false)?.MappingSource));
      if (faceSets) {
        mappedItems.set(id, faceSets);
      }
    }
    for (const [rep, items] of repItems) {
      for (const item of items) {
        const faceSets = mappedItems.get(item);
        if (faceSets) {
          drawsWith.set(rep, new Set([...(drawsWith.get(rep) ?? []), ...faceSets]));
        }
      }
    }
  }
  const shapes = new Set();
  for (const id of idsOf(api, modelID, W.IFCPRODUCTDEFINITIONSHAPE)) {
    if (list(api.GetLine(modelID, id, false)?.Representations).some((r) => drawsWith.has(refOf(r)))) {
      shapes.add(id);
    }
  }
  const products = new Set();
  for (const id of idsOf(api, modelID, W.IFCPRODUCT, true)) {
    if (shapes.has(refOf(get(id)?.Representation))) {
      products.add(id);
    }
  }

  const meshes = [];
  const offsets = new Map();
  for (const product of products) {
    const guid = val(get(product)?.GlobalId);
    let flat;
    try {
      flat = api.GetFlatMesh(modelID, product);
    } catch {
      skip("a product web-ifc would not place");
      continue;
    }
    const geometries = flat?.geometries;
    for (let i = 0; i < (geometries?.size() ?? 0); i++) {
      const placed = geometries.get(i);
      const body = bodies.get(placed.geometryExpressID);
      if (!body) {
        continue;
      }
      // web-ifc moves a body's vertices by its own centre and puts the move (and the unit) into the
      // transformation: the face set's own coordinates are placed by the transformation after that move back.
      let offset = offsets.get(placed.geometryExpressID);
      if (offset === undefined) {
        offset = centreOf(api, modelID, placed.geometryExpressID, body.positions);
        offsets.set(placed.geometryExpressID, offset);
      }
      if (!offset) {
        skip("a body web-ifc drew otherwise than its coordinates");
        continue;
      }
      const m = Array.from(placed.flatTransformation);
      // matrix · translate(offset)
      const [x, y, z] = offset;
      const matrix = m.slice();
      for (let r = 0; r < 4; r++) {
        matrix[12 + r] = m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r];
      }
      meshes.push({ guid: String(guid ?? ""), texture: body.texture, double: body.double, positions: body.positions, uvs: body.uvs, matrix });
    }
    flat?.delete?.();
  }
  return { textures, meshes, skipped };
}

/** The face set's triangles, corner by corner, with the map's coordinates; null when they do not fit. */
function faceSetTriangles(get, faceSet, map) {
  const points = list(get(refOf(faceSet.Coordinates))?.CoordList).map((p) => list(p).map(num));
  const pn = list(faceSet.PnIndex).map(num);
  const point = (i) => points[(pn.length > 0 ? pn[i - 1] : i) - 1];
  const coordIndex = list(faceSet.CoordIndex).map((t) => list(t).map(num));
  const uvList = list(get(refOf(map.TexCoords))?.TexCoordsList).map((p) => list(p).map(num));
  // No TexCoordIndex: the texture coordinates are indexed as the points are.
  const texIndex = map.TexCoordIndex ? list(map.TexCoordIndex).map((t) => list(t).map(num)) : coordIndex;
  if (texIndex.length !== coordIndex.length) {
    return null;
  }
  const positions = [];
  const uvs = [];
  for (let t = 0; t < coordIndex.length; t++) {
    for (let c = 0; c < 3; c++) {
      const p = point(coordIndex[t][c]);
      const uv = uvList[texIndex[t][c] - 1];
      if (!p || p.length < 3 || !uv || uv.length < 2 || ![...p, ...uv].every(Number.isFinite)) {
        return null;
      }
      positions.push(p[0], p[1], p[2]);
      uvs.push(uv[0], uv[1]);
    }
  }
  return { positions, uvs };
}

/**
 * How far web-ifc moved the face set's vertices (web-ifc's minus its own coordinates, the same
 * for every vertex), or null when web-ifc's body is not the face set's coordinates moved.
 */
function centreOf(api, modelID, geometryId, positions) {
  let geometry;
  try {
    geometry = api.GetGeometry(modelID, geometryId);
  } catch {
    return null;
  }
  const vertices = api.GetVertexArray(geometry.GetVertexData(), geometry.GetVertexDataSize());
  geometry.delete?.();
  if (vertices.length < 6) {
    return null;
  }
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < vertices.length; i += 6) {
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], vertices[i + k]);
      hi[k] = Math.max(hi[k], vertices[i + k]);
    }
  }
  const plo = [Infinity, Infinity, Infinity];
  const phi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      plo[k] = Math.min(plo[k], positions[i + k]);
      phi[k] = Math.max(phi[k], positions[i + k]);
    }
  }
  const size = Math.max(...phi.map((v, k) => v - plo[k]), 1e-9);
  // The same extent in every direction, to a part in ten thousand (web-ifc's vertices are floats).
  for (let k = 0; k < 3; k++) {
    if (Math.abs((phi[k] - plo[k]) - (hi[k] - lo[k])) > size * 1e-4) {
      return null;
    }
  }
  return lo.map((v, k) => v - plo[k]);
}

// ---------------------------------------------------------- the blobs, from the file

/**
 * An IfcBinary as STEP writes it (`"<pad><hex>"`, the first digit the number of zero bits the
 * hex starts with) to its bytes; null when it is not whole bytes.
 */
export function decodeBinary(text) {
  const s = String(text).replace(/[\s"]/g, "");
  if (s.length < 1 || !/^[0-3][0-9A-Fa-f]*$/.test(s)) {
    return null;
  }
  const pad = Number(s[0]);
  const hex = s.slice(1);
  const bits = hex.length * 4 - pad;
  if (bits % 8 !== 0) {
    return null;
  }
  // Whole bytes leave no pad bits (4n - pad is a multiple of 8 only for pad 0).
  const out = new Uint8Array(bits / 8);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.substr(i * 2, 2), 16);
  }
  return out;
}

/**
 * The bytes of the IfcBlobTextures `wanted` (express ids) as base64, read from the IFC that
 * `read(offset, length)` serves: `{ [id]: base64 }`. One pass over the file, in chunks; only a
 * file that has blob textures is read again at all.
 */
export function readBlobs(read, wanted, chunk = 8 << 20) {
  const want = new Set(wanted.map(Number));
  const found = {};
  if (want.size === 0) {
    return found;
  }
  const decoder = new TextDecoder("latin1");
  const head = /#(\d+)\s*=\s*IFCBLOBTEXTURE\s*\(/gi;
  let text = "";
  let offset = 0;
  let done = false;
  while (!done && Object.keys(found).length < want.size) {
    const part = read(offset, chunk);
    offset += part.byteLength;
    done = part.byteLength === 0;
    text += decoder.decode(part);
    let cut = Math.max(0, text.length - 64);
    head.lastIndex = 0;
    let match;
    while ((match = head.exec(text))) {
      const id = Number(match[1]);
      const end = text.indexOf(";", head.lastIndex);
      const close = text.lastIndexOf(")", end);
      if (end < 0 || close < 0) {
        // The line goes on in the next chunk.
        cut = match.index;
        break;
      }
      if (want.has(id)) {
        const binary = text.slice(head.lastIndex, close).match(/"([0-9A-Fa-f\s]*)"/);
        const bytes = binary ? decodeBinary(binary[1]) : null;
        if (bytes) {
          found[id] = toBase64(bytes);
        }
      }
      cut = end + 1;
      head.lastIndex = end + 1;
    }
    text = text.slice(cut);
  }
  return found;
}

/** Bytes to base64, in pieces (a large image would overflow the arguments of one call). */
export function toBase64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

/**
 * Whether an IFC mentions a texture map at all, from its bytes alone: `push(bytes)` each piece in
 * file order, true once "TEXTUREMAP" (any case: IFCINDEXEDTRIANGLETEXTUREMAP, IFCTEXTUREMAP, the
 * polygonal one) has gone by, the word split across two pieces included. What a cache entry made
 * before the textures were read is checked by (viewer.js texturesOfCached): no parse, no
 * conversion, one piece in memory at a time.
 */
export function textureMapScanner() {
  const word = [..."TEXTUREMAP"].map((c) => c.charCodeAt(0));
  const n = word.length;
  let tail = new Uint8Array(0);
  let found = false;
  /**
   * Whether `bytes` holds the word, from each X (or x) found natively: the word's rarest letter in a
   * STEP file (5x fewer than its P in a 17 MB model; 512 MB scanned in 0.36 s in Node).
   */
  const X = 2;
  const holds = (bytes) => {
    for (const x of [0x58, 0x78]) {
      for (let i = bytes.indexOf(x, X); i >= 0 && i + n - X <= bytes.length; i = bytes.indexOf(x, i + 1)) {
        let k = 0;
        while (k < n && (bytes[i - X + k] & 0xdf) === word[k]) {
          k++;
        }
        if (k === n) {
          return true;
        }
      }
    }
    return false;
  };
  return {
    push(bytes) {
      if (found) {
        return true;
      }
      // Across the seam: the last letters of the piece before and the first of this one.
      const seam = new Uint8Array(tail.length + Math.min(n - 1, bytes.length));
      seam.set(tail, 0);
      seam.set(bytes.subarray(0, seam.length - tail.length), tail.length);
      found = holds(seam) || holds(bytes);
      const all = bytes.length >= n - 1 ? bytes : seam;
      tail = all.slice(Math.max(0, all.length - (n - 1)));
      return found;
    },
    get found() {
      return found;
    },
  };
}
