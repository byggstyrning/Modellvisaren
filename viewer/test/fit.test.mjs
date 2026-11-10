import { test } from "node:test";
import assert from "node:assert/strict";
import { boxOutline, fitView, footprint, heightBand, inView, plan, quantile, toSheet } from "../src/sheet/fit.js";

/** Elements spread over a 40 x 25 m plan, as pairs through a known fit. */
function pairsThrough(fit, count = 60) {
  const pairs = [];
  for (let i = 0; i < count; i++) {
    const model = [(i * 7.3) % 40, (i * 3.1) % 25];
    pairs.push({ model, sheet: toSheet(fit, model) });
  }
  return pairs;
}

const close = (a, b, within) => assert.ok(Math.abs(a - b) <= within, `${a} is not within ${within} of ${b}`);

test("a scene point is a plan point as the IFC writes it: x, and y from -z", () => {
  assert.deepEqual(plan([3, 10, -4]), [3, 4]);
});

test("a plan view's scale, turn and offset come back from its pairs", () => {
  // 1:50 on paper is 56.69 points to a metre.
  const known = { scale: 56.693, turn: [1, 0, 0, 1], offset: [-2000, -800] };
  const fit = fitView(pairsThrough(known));
  close(fit.scale, 56.693, 1e-6);
  assert.deepEqual(fit.turn, [1, 0, 0, 1]);
  close(fit.offset[0], -2000, 1e-6);
  close(fit.offset[1], -800, 1e-6);
  close(fit.residual, 0, 1e-9);
  assert.equal(fit.pairs, 60);
});

test("a view turned a quarter and mirrored is still found", () => {
  for (const turn of [[0, 1, -1, 0], [-1, 0, 0, -1], [1, 0, 0, -1], [0, -1, -1, 0]]) {
    const fit = fitView(pairsThrough({ scale: 28.35, turn, offset: [120, 40] }));
    assert.deepEqual(fit.turn, turn);
    close(fit.scale, 28.35, 1e-6);
    close(fit.residual, 0, 1e-9);
  }
});

test("elements drawn elsewhere (a legend) do not move the fit", () => {
  const pairs = pairsThrough({ scale: 56.693, turn: [1, 0, 0, 1], offset: [0, 0] });
  for (let i = 0; i < 10; i++) {
    pairs[i * 5].sheet = [5000 + i, -3000];
  }
  const fit = fitView(pairs);
  close(fit.scale, 56.693, 0.5);
  close(fit.offset[0], 0, 5);
  assert.ok(fit.residual < 0.05);
});

test("too few pairs, or pairs that do not agree (a section), give no fit", () => {
  const known = { scale: 56.693, turn: [1, 0, 0, 1], offset: [0, 0] };
  assert.equal(fitView(pairsThrough(known, 5)), null);
  // A section: the sheet's y is the model's HEIGHT, which a plan point does not have.
  const section = pairsThrough(known).map((pair, i) => ({ model: pair.model, sheet: [pair.sheet[0], ((i * 13) % 9) * 170] }));
  assert.equal(fitView(section), null);
});

test("a view's heights are where most of its elements lie", () => {
  // Sixty low things (doors, furniture), thirty walls to the storey's top, one shaft through the house.
  const boxes = [
    ...Array.from({ length: 60 }, () => ({ min: [0, 0, 0], max: [1, 2.1, 1] })),
    ...Array.from({ length: 30 }, () => ({ min: [0, 0, 0], max: [1, 2.7, 1] })),
    { min: [0, -3, 0], max: [1, 9, 1] },
  ];
  assert.deepEqual(heightBand(boxes), [0, 2.7]);
  assert.equal(quantile([5, 1, 3], 0.5), 3);
});

test("an element belongs to a view by its height and by the view's crop", () => {
  const fit = { scale: 50, turn: [1, 0, 0, 1], offset: [0, 0] };
  const band = [0, 2.7];
  const clip = [0, 0, 1000, 1000];
  const at = (x, y0, y1, z) => ({ min: [x, y0, z - 1], max: [x + 1, y1, z] });
  assert.ok(inView(at(5, 2.4, 2.5, -5), fit, band, clip), "a ceiling of the storey");
  assert.ok(!inView(at(5, 5.1, 5.2, -5), fit, band, clip), "the ceiling of the storey above");
  assert.ok(!inView(at(50, 0, 2.7, -5), fit, band, clip), "outside the crop");
  assert.ok(inView(at(50, 0, 2.7, -5), fit, band, null), "a view without a crop takes it");
});

test("a solid's footprint is its upward faces, filled, and their outline", () => {
  const fit = { scale: 10, turn: [1, 0, 0, 1], offset: [100, 200] };
  // A 2 x 1 x 3 m box from (0, 0, -3) to (2, 1, 0): top, bottom and one side, two triangles each.
  const top = [0, 1, 0, 2, 1, 0, 2, 1, -3, 0, 1, 0, 2, 1, -3, 0, 1, -3];
  const bottom = [0, 0, 0, 2, 0, -3, 2, 0, 0, 0, 0, 0, 0, 0, -3, 2, 0, -3];
  const side = [0, 0, 0, 2, 0, 0, 2, 1, 0, 0, 0, 0, 2, 1, 0, 0, 1, 0];
  const box = { min: [0, 0, -3], max: [2, 1, 0] };
  const found = footprint(new Float32Array([...top, ...bottom, ...side]), fit, box);
  assert.equal(found.fill.split("M").length - 1, 2, "the two triangles of the top, and no other");
  assert.equal(found.edge.split("M").length - 1, 4, "four sides: the diagonal the two share is inside");
  assert.deepEqual(found.box, [100, 200, 120, 230]);
});

test("an element with nothing facing up is laid as its box", () => {
  const fit = { scale: 10, turn: [1, 0, 0, 1], offset: [0, 0] };
  const box = { min: [0, 0, -3], max: [2, 1, 0] };
  const side = new Float32Array([0, 0, 0, 2, 0, 0, 2, 1, 0]);
  assert.deepEqual(footprint(side, fit, box), boxOutline(box, fit));
  assert.deepEqual(boxOutline(box, fit).box, [0, 0, 20, 30]);
  assert.equal(boxOutline(box, fit).fill, "M0 30L20 30L20 0L0 0Z");
});
