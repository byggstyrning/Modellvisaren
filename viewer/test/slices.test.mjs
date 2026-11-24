import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchSlices, plan, reader } from "../src/slices.js";

const file = Uint8Array.from({ length: 1000 }, (_, i) => i % 251);

/** A fetch that serves `file` by ?offset=&length=, as the app does. */
function fakeFetch(url) {
  const query = new URL(url, "https://x").searchParams;
  const offset = Number(query.get("offset"));
  const length = Number(query.get("length"));
  const body = file.slice(offset, offset + length);
  return Promise.resolve({ ok: true, arrayBuffer: () => Promise.resolve(body.buffer) });
}

test("a file is planned as whole slices and a short last one", () => {
  assert.deepEqual(plan(1000, 300), [
    { offset: 0, length: 300 },
    { offset: 300, length: 300 },
    { offset: 600, length: 300 },
    { offset: 900, length: 100 },
  ]);
  assert.deepEqual(plan(0, 300), []);
});

test("fetched slices read back as the file, across slice boundaries", async () => {
  const seen = [];
  const slices = await fetchSlices("/model/1/a.ifc", file.length, 300, {
    fetchImpl: fakeFetch,
    onProgress: (share) => seen.push(share),
  });
  assert.equal(seen.at(-1), 1);
  const read = reader(slices, 300);
  for (const [offset, size] of [[0, 10], [295, 10], [250, 700], [0, 1000], [990, 50], [1000, 10], [599, 2]]) {
    const expected = file.slice(offset, Math.min(offset + size, 1000));
    assert.deepEqual([...read(offset, size)], [...expected], `${offset}+${size}`);
  }
});

test("a slice that comes back short is an error, not a corrupt model", async () => {
  const short = () => Promise.resolve({ ok: true, arrayBuffer: () => Promise.resolve(new ArrayBuffer(5)) });
  await assert.rejects(fetchSlices("/m", 1000, 300, { fetchImpl: short }), /expected 300/);
});

test("every kind of source reads back as the file", async () => {
  const { toReader } = await import("../src/sources.js");
  const { readSlices } = await import("../src/slices.js");
  const kinds = {
    bytes: { bytes: file },
    buffer: { bytes: file.slice().buffer },
    file: { file: new Blob([file]) },
    url: { url: "/m" },
    read: { size: file.length, read: async (o, l) => file.slice(o, o + l) },
  };
  const fetchWhole = () => Promise.resolve({ ok: true, arrayBuffer: () => Promise.resolve(file.slice().buffer) });
  for (const [kind, source] of Object.entries(kinds)) {
    const slices = await readSlices(await toReader(source, fetchWhole), 300);
    assert.deepEqual([...reader(slices, 300)(0, 1000)], [...file], kind);
  }
  // The caller's bytes survive the slices being transferred away.
  const mine = file.slice();
  const slices = await readSlices(await toReader({ bytes: mine }), 300);
  structuredClone(slices, { transfer: slices.map((s) => s.buffer) });
  assert.equal(mine.byteLength, 1000);
  await assert.rejects(toReader({ name: "x" }), /read, file, bytes or url/);
});

test("readWhole reads every slice into one array of the file, in order, whatever order they arrive in", async () => {
  const { readWhole } = await import("../src/slices.js");
  // The later slices answer first.
  const read = (o, l) => new Promise((resolve) => setTimeout(() => resolve(file.slice(o, o + l)), 20 - o / 100));
  const shares = [];
  const whole = await readWhole({ size: file.length, read }, 300, { onProgress: (s) => shares.push(s) });
  assert.ok(whole instanceof Uint8Array);
  assert.equal(whole.byteLength, file.length);
  assert.deepEqual([...whole], [...file]);
  assert.equal(shares.at(-1), 1);
  const short = { size: 1000, read: async () => new Uint8Array(5) };
  await assert.rejects(readWhole(short, 300), /expected 300/);
});
