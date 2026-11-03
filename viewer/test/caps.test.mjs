import { test } from "node:test";
import assert from "node:assert/strict";
import { MeshLambertMaterial, MeshBasicMaterial, DoubleSide, FrontSide, ShaderLib } from "three";
import { capMaterial, cappable, withCap } from "../src/engine/caps.js";

test("the cap goes into three's own Lambert shader, ahead of the output", () => {
  const shader = withCap(ShaderLib.lambert.fragmentShader);
  const cap = shader.indexOf("gl_FrontFacing");
  assert.ok(cap > 0);
  assert.ok(cap < shader.indexOf("#include <opaque_fragment>"));
  assert.match(shader, /#if NUM_CLIPPING_PLANES > 0/);
});

test("a shader without the anchor is refused, not silently left uncapped", () => {
  assert.throws(() => withCap("void main() {}"));
});

test("opaque Lambert materials get a cap and become double-sided", () => {
  const material = new MeshLambertMaterial({ side: FrontSide });
  assert.equal(capMaterial(material, DoubleSide), true);
  assert.equal(material.side, DoubleSide);
  assert.equal(material.customProgramCacheKey(), "section-cap");
  assert.equal(capMaterial(material, DoubleSide), false, "only once");
});

test("glazing and other materials are left alone", () => {
  const glass = new MeshLambertMaterial({ transparent: true, opacity: 0.4 });
  assert.equal(cappable(glass), false);
  assert.equal(capMaterial(glass, DoubleSide), false);
  assert.equal(glass.side, FrontSide);
  assert.equal(cappable(new MeshBasicMaterial()), false);
});
