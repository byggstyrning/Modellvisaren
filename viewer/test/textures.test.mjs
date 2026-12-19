// src/textures.js on test/fixtures/textures-ifc4.ifc (make-textures.py), with the real web-ifc.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as W from "web-ifc";
import { decodeBinary, readBlobs, readTextures, textureMapScanner } from "../src/textures.js";

const here = dirname(fileURLToPath(import.meta.url));
const IFC = readFileSync(join(here, "fixtures", "textures-ifc4.ifc"));
const PNG = readFileSync(join(here, "fixtures", "textures-quarters.png"));

async function read(bytes = IFC) {
  const api = new W.IfcAPI();
  await api.Init();
  const id = api.OpenModel(bytes, { COORDINATE_TO_ORIGIN: false });
  api.StreamAllMeshes(id, () => {});
  const found = readTextures(api, id, W);
  const guids = {};
  for (const name of ["Arrow", "Mixed", "Mapped", "Missing", "Plain"]) {
    for (const type of [W.IFCCOVERING, W.IFCWALL, W.IFCSLAB]) {
      const ids = api.GetLineIDsWithType(id, type);
      for (let i = 0; i < ids.size(); i++) {
        const line = api.GetLine(id, ids.get(i));
        if (line.Name?.value === name) {
          guids[name] = line.GlobalId.value;
        }
      }
    }
  }
  api.CloseModel(id);
  return { found, guids };
}

/** `matrix` (column-major) applied to a point. */
const apply = (m, [x, y, z]) => [0, 1, 2].map((r) => m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r]);
const near = (a, b, eps = 1e-6) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < eps);

test("an IfcBinary: the pad digit, and whole bytes only", () => {
  assert.deepEqual([...decodeBinary("0FF00")], [0xff, 0x00]);
  assert.deepEqual([...decodeBinary('"00089504E47"')], [0x00, 0x89, 0x50, 0x4e, 0x47]);
  // A pad digit other than 0 leaves bits that are no whole byte (an image is bytes).
  assert.equal(decodeBinary("23FF"), null);
  assert.equal(decodeBinary("0FFF"), null);
  assert.equal(decodeBinary("0XYZ"), null);
});

test("the blob's bytes come from the file whole, in chunks smaller than its line", () => {
  // web-ifc cuts the RasterCode short; the file itself holds it.
  const text = IFC.toString("latin1");
  const id = Number(text.match(/#(\d+)=IFCBLOBTEXTURE\(/)[1]);
  for (const chunk of [64, 1000, 1 << 20]) {
    const found = readBlobs((offset, length) => IFC.subarray(offset, offset + length), [id], chunk);
    assert.ok(Buffer.from(found[id], "base64").equals(PNG), `chunk ${chunk}`);
  }
});

test("every textured product is found, placed where web-ifc places its body", async () => {
  const { found, guids } = await read();
  assert.deepEqual(found.skipped, {});
  const kinds = Object.values(found.textures).map((t) => t.kind).sort();
  assert.deepEqual(kinds, ["blob", "url"]);
  const byGuid = new Map(found.meshes.map((m) => [m.guid, m]));
  assert.equal(byGuid.size, 4);
  assert.ok(!byGuid.has(guids.Plain), "the plain slab has no texture");

  // Arrow: at (5000, 2000, 0) mm, turned 30 degrees; its face's far corner (2000, 0, 1000) local.
  // IFC (x, y, z) mm -> viewer (x, z, -y) m.
  const arrow = byGuid.get(guids.Arrow);
  const a = Math.PI / 6;
  const ifc = [5 + 2 * Math.cos(a), 2 + 2 * Math.sin(a), 1];
  assert.ok(near(apply(arrow.matrix, [2000, 0, 1000]), [ifc[0], ifc[2], -ifc[1]]));
  assert.deepEqual(arrow.uvs, [0, 0, 2, 0, 2, 1, 0, 0, 2, 1, 0, 1]);

  // Mapped: the face set lifted 1000 mm by its mapping, at (3000, -3000, 0).
  const mapped = byGuid.get(guids.Mapped);
  assert.ok(near(apply(mapped.matrix, [0, 0, 0]), [3, 1, 3]));
  // Mixed: only its textured item (two triangles), not the plain box.
  assert.equal(byGuid.get(guids.Mixed).positions.length, 18);
  assert.equal(found.textures[byGuid.get(guids.Missing).texture].url, "no-such-image.png");
});

test("a file without textures reads as none", async () => {
  const plain = IFC.toString("latin1")
    .replace(/#\d+=IFCINDEXEDTRIANGLETEXTUREMAP\([^;]*\);\r?\n/g, "");
  const { found } = await read(Buffer.from(plain, "latin1"));
  assert.equal(found, null);
});

test("a texture map's name is found in the bytes, in any case and across two pieces, and nothing else is", () => {
  const scan = (...parts) => {
    const scanner = textureMapScanner();
    let found = false;
    for (const part of parts) {
      found = scanner.push(new TextEncoder().encode(part));
    }
    return found;
  };
  assert.equal(scan("#9=IFCINDEXEDTRIANGLETEXTUREMAP((#8),#7,#6,());"), true);
  assert.equal(scan("#9=IFCTEXTUREMAP("), true);
  assert.equal(scan("#9=ifctexturemap("), true);
  assert.equal(scan("#9=IFCTEXTU", "REMAP("), true);
  assert.equal(scan("TE", "X", "TUREMA", "P"), true);
  assert.equal(scan("#9=IFCTEXTUREVERTEXLIST(", "MAP"), false);
  assert.equal(scan("TEXTURE MAP", ""), false);
  assert.equal(scan(IFC.toString("latin1").replace(/TEXTUREMAP/gi, "TEXTURE_MAP")), false);
  const scanner = textureMapScanner();
  for (let i = 0; i < IFC.length; i += 7) {
    scanner.push(IFC.subarray(i, i + 7));
  }
  assert.equal(scanner.found, true);
});

test("read without web-ifc's move to the origin, the coordination matrix gives the conversion's placements", async () => {
  const api = new W.IfcAPI();
  await api.Init();
  // As the importer: moved to the origin, every mesh streamed before the textures are read.
  const moved = api.OpenModel(IFC, { COORDINATE_TO_ORIGIN: true });
  api.StreamAllMeshes(moved, () => {});
  const converted = readTextures(api, moved, W);
  const coordination = [...api.GetCoordinationMatrix(moved)];
  api.CloseModel(moved);
  // As readTexturesOnly: not moved, nothing streamed.
  const plain = api.OpenModel(IFC, { COORDINATE_TO_ORIGIN: false });
  const alone = readTextures(api, plain, W);
  api.CloseModel(plain);
  assert.ok(!near(coordination.slice(12, 15), [0, 0, 0]), "the fixture is moved at all");
  assert.equal(alone.meshes.length, converted.meshes.length);
  for (const [i, mesh] of alone.meshes.entries()) {
    for (const corner of [[0, 0, 0], [1, 2, 3]]) {
      assert.ok(near(apply(coordination, apply(mesh.matrix, corner)), apply(converted.meshes[i].matrix, corner)), `mesh ${i}`);
    }
  }
});
