import { test } from "node:test";
import assert from "node:assert/strict";
import { CELL, LOD, chunksOf, lodOf } from "../src/annotation-view.js";

const at = (x, y, z) => ({ texts: [{ matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1] }], fills: [], lines: [], strokes: [] });

test("annotations go into chunks by where they are, a CELL apart", () => {
  const near = [at(0.5, 0.5, 0), at(CELL - 0.1, 1, 0)];
  const far = [at(CELL * 3 + 1, 0, 0)];
  const chunks = chunksOf([...near, ...far]);
  assert.equal(chunks.size, 2);
  assert.deepEqual([...chunks.values()].map((c) => c.annotations.length).sort(), [1, 2]);
  // A line-only annotation is placed by its first point.
  const line = { texts: [], fills: [], strokes: [{ style: 0, lines: [CELL * 3 + 2, 0, 0, CELL * 3 + 3, 0, 0] }] };
  assert.equal(chunksOf([...far, line]).size, 1);
});

test("a chunk draws by the drawing's scale on screen: nothing, fills, lines, then text", () => {
  assert.deepEqual(lodOf(LOD.hidden - 1, 1000, 1), { shown: false, lines: false, text: false });
  assert.deepEqual(lodOf(100, LOD.lines - 1, 0.1), { shown: true, lines: false, text: false });
  assert.deepEqual(lodOf(100, LOD.lines, 0.1), { shown: true, lines: true, text: false });
  // A 0.1 m line of text is readable from LOD.text / 0.1 pixels per metre.
  assert.deepEqual(lodOf(100, LOD.text / 0.1, 0.1), { shown: true, lines: true, text: true });
});

test("a chunk holds annotations of about one size, whichever sheet they are on", () => {
  const sheet = (host, x) => ({ ...at(x, 0, 0), host });
  // Same place, two sheets: one chunk (hiding a sheet rebuilds it without that sheet's drawing).
  assert.equal(chunksOf([sheet(10, 1), sheet(20, 1)]).size, 1);
  // A frame round a 60 m sheet does not share a chunk with a detail where it starts.
  const frame = { host: 10, texts: [], fills: [], strokes: [{ style: 0, lines: [0, 0, 0, 60, 0, 0, 60, 0, 0, 60, 40, 0] }] };
  assert.equal(chunksOf([sheet(10, 1), frame]).size, 2);
});

test("the ink replaces black, white and grey, not colours", async () => {
  const { neutral } = await import("../src/annotation-view.js");
  assert.ok(neutral([0, 0, 0]) && neutral([1, 1, 1]) && neutral([0.5, 0.52, 0.5]));
  assert.ok(!neutral([0.9, 0.1, 0.1]) && !neutral([0.1, 0.25, 0.55]));
});
