// How an app uses @byggstyrning/viewer, checked against lib/index.d.ts by
// `npm run typecheck`. It is never run: it only has to compile.

import { FORMAT, THREE, createViewer, type Item, type ModelCache } from "@byggstyrning/viewer";

const memory = new Map<string, Uint8Array>();
const cache: ModelCache = {
  get: async (key) => (memory.has(key) ? { bytes: memory.get(key)! } : null),
  put: async (key, bytes) => { memory.set(key, bytes); },
  drop: (key) => { memory.delete(key); },
};

const viewer = createViewer(document.body, { assets: "/viewer-assets/", lang: "en", theme: "light", cache });

const stop = viewer.on("select", ({ item }) => {
  const shown: Item | null = item;
  for (const group of shown?.groups ?? []) {
    console.log(group.name, group.origin, group.properties.map((p) => `${p.name}=${p.value}`));
  }
});
stop();
viewer.on("progress", ({ id, share }) => console.log(id, share.toFixed(2)));
viewer.on("opened", ({ from }) => { const f: "ifc" | "cache" = from; console.log(f); });

async function run(file: File) {
  await viewer.ready;
  const opened = await viewer.open({ file, cacheKey: `${FORMAT}|${file.name}|${file.size}` });
  console.log(opened?.from);
  await viewer.open({ url: "/a.ifc" });
  await viewer.open({ name: "b.ifc", bytes: new Uint8Array(0) });
  await viewer.open({ name: "c.ifc", size: 10, read: async (offset, length) => new Uint8Array(length - offset) });
  viewer.scene.add(new THREE.AxesHelper(5));
  viewer.setTheme("dark");
  viewer.setShowSpaces(true);
  viewer.fit();
  await viewer.clearSelection();
  await viewer.close();
  await viewer.destroy();
}
void run;

// @ts-expect-error a source needs one of read, file, bytes or url
void viewer.open({ name: "nothing" });
