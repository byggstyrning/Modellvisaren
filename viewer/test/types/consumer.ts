// How an app uses @byggstyrning/viewer, checked against lib/index.d.ts by
// `npm run typecheck`. It is never run: it only has to compile.

import { FORMAT, THREE, createViewer, type Item, type ModelCache, type NavigationMode } from "@byggstyrning/viewer";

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
viewer.on("opened", ({ from }) => { const f: "ifc" | "cache" | "fragments" = from; console.log(f); });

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
  const looking: NavigationMode = await viewer.setNavigationMode("look");
  viewer.on("navigation", ({ mode }) => console.log(mode === viewer.navigationMode, looking));
  // @ts-expect-error only "orbit" and "look"
  void viewer.setNavigationMode("walk");
  await viewer.clearSelection();
  await viewer.close();
  await viewer.destroy();
}
void run;

// @ts-expect-error a source needs one of read, file, bytes or url
void viewer.open({ name: "nothing" });

createViewer(document.body, { drawSelection: false });

async function models() {
  const opened = await viewer.open({ name: "a.ifc", fragments: { url: "/frags/a.frag" }, url: "/a.ifc" });
  await viewer.open({ name: "b.ifc", fragments: { url: "/frags/b.frag" } });
  if (opened) {
    viewer.setModelVisible(opened.id, false);
    await viewer.setModelTint(opened.id, "#d9822b");
    await viewer.setModelTint(opened.id, null);
  }
  const shown: boolean[] = viewer.getModels().map((m) => m.shown);
  const kinds: ("ifc" | "pointcloud" | "drawing")[] = viewer.getModels().map((m) => m.kind);
  void kinds;
  const cloud = await viewer.openPointCloud({ name: "scan.mvpc", size: 10, read: async (offset, length) => new Uint8Array(length - offset) });
  if (cloud) {
    const from: "pointcloud" | "pointcloud-preview" = cloud.from;
    void from;
    await viewer.openPointCloud({ url: "/scan.mvpc", id: cloud.id, keepView: true });
  }
  const style = viewer.setPointCloudStyle({ mode: "intensity" });
  const size: number = style.size;
  void size;
  const item = await viewer.selectGuid("1Canary0000000000000WA");
  const framed: boolean = await viewer.frameGuids([item?.guid ?? ""]);
  const found: number = await viewer.showOnlyGuids([item?.guid ?? ""]);
  await viewer.showOnlyGuids(null);
  await viewer.setGuidColours([{ guids: [item?.guid ?? ""], colour: "#d9822b" }]);
  await viewer.setGuidColours(null);
  await viewer.showOnlyGuids([item?.guid ?? ""], { models: ["a"] });
  await viewer.setGuidColours([{ guids: [], colour: "red", opacity: 0.3 }], { models: ["a"] });
  await viewer.setBoxTarget(null);
  await viewer.setBoxTarget(["2O2Fr$t4X7Zf8NOew3FLOH"], { follow: false });
  const boxed: boolean = await viewer.sectionBox([item?.guid ?? ""]);
  const turned: boolean = await viewer.sectionBox([item?.guid ?? ""], { orient: "auto", margin: 1, top: 0.5, bottom: 0.5, frame: false });
  const own = await viewer.orientedBoxOfGuids([item?.guid ?? ""]);
  if (own) viewer.sectionBoxAround(own, { rotation: own.rotation });
  const now: number | undefined = viewer.sectionBoxExtent?.halfSize[0];
  viewer.setBoxArrows({ visible: false });
  viewer.setBoxArrows({ pixels: 48 });
  const arrows: { visible: boolean; pixels: number } = viewer.boxArrows;
  console.log(turned, now, arrows);
  viewer.clearSectionBox();
  await viewer.setUncutGuids([{ guids: [item?.guid ?? ""], colour: "#f59e0b", edge: "#b45309", opacity: 0.2 }]);
  viewer.on("section-box", ({ on, box }) => console.log(on, box?.min[0], box?.rotation, box?.centre[1], viewer.sectionBoxOn));
  console.log((await viewer.boxesOfGuids([item?.guid ?? ""])).size);
  await viewer.open({ url: "/c.ifc", keepView: true, showSpaces: false });
  console.log(shown, framed, found, boxed);
}
void models;
