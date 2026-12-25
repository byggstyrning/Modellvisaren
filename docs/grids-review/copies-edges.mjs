// Edge cases of the copy rule (src/grids.js gridCopies / hiddenCopies), from the review checkout.
import { pathToFileURL } from "node:url";
const { gridCopies, hiddenCopies } = await import(pathToFileURL(process.argv[2] + "/src/grids.js").href);
const ax = (tag, list, pts) => ({ tag, list, points: pts });
const g = (id, z, dx = 0, extra = []) => ({ id, elevation: z, axes: [ax("A", "U", [[0 + dx, 0, z], [0 + dx, 10, z]]), ax("1", "V", [[-1, 0, z], [11, 0, z]]), ...extra] });
const cases = {
  "identical x3": [g(1, 0), g(2, 3), g(3, 6)],
  "one 0.9 mm off": [g(1, 0), g(2, 3, 0.0009)],
  "one 2 mm off": [g(1, 0), g(2, 3, 0.002)],
  "one has an extra axis": [g(1, 0), g(2, 3, 0, [ax("B", "U", [[5, 0, 3], [5, 10, 3]])])],
  "reversed axis (SameSense)": [g(1, 0), { id: 2, elevation: 3, axes: [ax("A", "U", [[0, 10, 3], [0, 0, 3]]), ax("1", "V", [[-1, 0, 3], [11, 0, 3]])] }],
  "same tags swapped lists": [g(1, 0), { id: 2, elevation: 3, axes: [ax("A", "V", [[0, 0, 3], [0, 10, 3]]), ax("1", "U", [[-1, 0, 3], [11, 0, 3]])] }],
  "two untagged axes": [{ id: 1, elevation: 0, axes: [ax(null, "U", [[0, 0, 0], [0, 9, 0]]), ax(null, "U", [[5, 0, 0], [5, 9, 0]])] }, { id: 2, elevation: 3, axes: [ax(null, "U", [[5, 0, 3], [5, 9, 3]]), ax(null, "U", [[0, 0, 3], [0, 9, 3]])] }],
  "two at the same elevation": [g(1, 3), g(2, 3)],
};
for (const [name, grids] of Object.entries(cases)) {
  const sets = gridCopies({ grids });
  const show = (cut) => grids.map((x) => x.id).filter((id) => !hiddenCopies(sets, cut).has(id));
  console.log(name.padEnd(28), JSON.stringify(sets.map((s) => s.ids)), "| no cut:", JSON.stringify(show(null)), "| cut 4.2:", JSON.stringify(show(4.2)), "| cut -1:", JSON.stringify(show(-1)));
}
