/**
 * The pages' logic that needs no browser: the properties' layout, the session record and
 * the uploads' cache. The modules are the site's own (web/site/src), loaded with the few
 * browser globals they read put in place first.
 */

import { test } from "node:test";
import assert from "node:assert/strict";

globalThis.location = new URL("http://x/?lang=sv");
globalThis.document = { documentElement: {} };
globalThis.localStorage = { getItem: () => null, setItem() {} };

const { sections } = await import("../site/src/properties.js");
const { createSession } = await import("../site/src/session.js");

function memory() {
  const data = new Map();
  return { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)), data };
}

test("the properties follow the Windows pane: GlobalId first, empty attributes left out, the type's sets marked", () => {
  const item = {
    category: "IFCWALL",
    guid: "1Canary0000000000000WA",
    name: "Wall A",
    type: "Wall type 200",
    file: "canary.ifc",
    attributes: [
      { name: "Name", value: "Wall A" },
      { name: "GlobalId", value: "1Canary0000000000000WA" },
      { name: "Description", value: "" },
      { name: "Tag", value: "1001" },
    ],
    groups: [
      { name: "Pset_WallCommon", origin: "instance", properties: [{ name: "IsExternal", value: "TRUE" }] },
      { name: "Qto", origin: "instance", properties: [{ name: "Length", value: "" }] },
      { name: "Canary_Type", origin: "type", properties: [{ name: "Fire", value: "EI60" }] },
    ],
  };
  const layout = sections(item, { several: false });
  assert.equal(layout.title, "Wall A");
  assert.equal(layout.subtitle, "IFCWALL  ·  Wall type 200");
  assert.deepEqual(layout.groups[0].rows, [["GlobalId", "1Canary0000000000000WA"], ["Name", "Wall A"], ["Tag", "1001"]]);
  assert.deepEqual(layout.groups.map((g) => [g.title, g.badge, g.expanded]), [
    ["Attribut", null, true],
    ["Pset_WallCommon", null, true],
    ["Qto", null, true],
    ["Canary_Type", "typ", false],
  ]);
  assert.deepEqual(layout.groups[2].rows, [["Length", ""]], "an empty property is shown (as —), unlike an empty attribute");
  assert.equal(sections(item, { several: true }).subtitle, "IFCWALL  ·  Wall type 200  ·  canary.ifc");
  assert.equal(sections({ category: "IFCSLAB", name: "", groups: [] }).title, "IFCSLAB");
});

test("the session record: an open the page did not survive is told once, and not reopened", () => {
  const storage = memory();
  const first = createSession(storage);
  assert.equal(first.start.interrupted, null);
  first.setOpen([{ id: "a", project: "P", name: "A.ifc" }]);
  first.loading({ id: "b", project: "P", name: "B.ifc", bytes: 123 });
  // The page stops here. The next start:
  const second = createSession(storage);
  assert.equal(second.start.interrupted.name, "B.ifc");
  assert.equal(second.start.restore, null, "nothing reopened by itself");
  assert.deepEqual(second.start.open.map((m) => m.name), ["A.ifc"]);
  const third = createSession(storage);
  assert.equal(third.start.interrupted, null, "told once");
});

test("the session record: a lost picture reopens what was open without asking", () => {
  const storage = memory();
  const first = createSession(storage);
  first.setOpen([{ id: "a", project: "P", name: "A.ifc" }, { id: "b", project: "P", name: "B.ifc" }]);
  first.loading({ id: "b", name: "B.ifc" });
  first.settled("b");
  first.restoreNext();
  const second = createSession(storage);
  assert.equal(second.start.interrupted, null);
  assert.deepEqual(second.start.restore.map((m) => m.id), ["a", "b"]);
  assert.equal(createSession(storage).start.restore, null, "once");
});

test("a storage that refuses (a private window) leaves the page working", () => {
  const refusing = { getItem: () => { throw new Error("no"); }, setItem: () => { throw new Error("no"); } };
  const session = createSession(refusing);
  session.loading({ id: "a", name: "A.ifc" });
  session.setOpen([]);
  assert.equal(session.start.interrupted, null);
});

const { createUploads, keyOf, sameOnServer } = await import("../site/src/uploads.js");

test("uploads: a file the server already holds is loaded from there, not converted", async () => {
  const file = { name: "A.ifc", size: 1000, lastModified: 5 };
  const entry = { id: "e", project: "P", name: "A.ifc", ifcSize: 1000, ifcModified: 5, format: "F1", bytes: 99, rev: "r" };
  assert.equal(sameOnServer([entry], { project: "P", name: "A.ifc", ifcSize: 1000, ifcModified: 5 }, "F2"), null, "another format is no match");
  const uploads = createUploads({ format: "F1", models: () => [entry], changed() {}, uploaded() {}, upload: () => assert.fail("no upload") });
  const { job, key } = uploads.offer("P", file);
  assert.equal(key, keyOf("F1", "P", file));
  const reader = await uploads.cache.get(key);
  assert.equal(reader.size, 99);
  assert.equal(job.state, "exists");
  assert.equal(await uploads.cache.get("F1|P|other|1|1"), null);
});

test("uploads: the conversion is sent in the background, its progress shown, a failure kept for a retry", async () => {
  const sent = [];
  let fail = true;
  const done = [];
  const uploads = createUploads({
    format: "F1",
    models: () => [],
    changed() {},
    uploaded: (entry) => done.push(entry),
    upload: async (meta, bytes, { onProgress }) => {
      sent.push({ meta, size: bytes.byteLength });
      onProgress(0.5);
      if (fail) {
        fail = false;
        throw new Error("the network went");
      }
      return { id: "x", ...meta };
    },
  });
  const { job, key } = uploads.offer("P", { name: "B.ifc", size: 10, lastModified: 7 });
  uploads.progress(job, 0.2);
  assert.equal(job.state, "reading");
  uploads.progress(job, 0.6);
  assert.equal(job.state, "converting");
  assert.equal(await uploads.cache.get(key), null);
  await uploads.cache.put(key, new Uint8Array(42));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(job.state, "failed");
  assert.equal(job.error.message, "the network went");
  assert.deepEqual(sent[0].meta, { project: "P", name: "B.ifc", ifcSize: 10, ifcModified: 7, format: "F1" });
  uploads.retry(job);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(job.state, "done");
  assert.equal(job.bytes, null, "the bytes are let go once sent");
  assert.equal(done.length, 1);
  uploads.clearFinished();
  assert.equal(uploads.jobs.length, 0);
});
