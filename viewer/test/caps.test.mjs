import { test } from "node:test";
import assert from "node:assert/strict";
import { Color, MeshLambertMaterial, MeshBasicMaterial, DoubleSide, FrontSide, ShaderLib } from "three";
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

test("a colour of its own replaces the element's, in a program of its own", () => {
  const colour = new Color(0.25, 0.5, 0.75);
  const shader = withCap(ShaderLib.lambert.fragmentShader, colour);
  assert.match(shader, /outgoingLight = vec3\( 0\.2500, 0\.5000, 0\.7500 \)/);
  assert.doesNotMatch(shader, /diffuseColor\.rgb \* 0\.62/);
  const own = new MeshLambertMaterial();
  const painted = new MeshLambertMaterial();
  capMaterial(own, DoubleSide);
  capMaterial(painted, DoubleSide, colour);
  assert.notEqual(own.customProgramCacheKey(), painted.customProgramCacheKey());
  const compiled = { fragmentShader: ShaderLib.lambert.fragmentShader };
  painted.onBeforeCompile(compiled);
  assert.match(compiled.fragmentShader, /vec3\( 0\.2500/);
});

test("glazing and other materials are left alone", () => {
  const glass = new MeshLambertMaterial({ transparent: true, opacity: 0.4 });
  assert.equal(cappable(glass), false);
  assert.equal(capMaterial(glass, DoubleSide), false);
  assert.equal(glass.side, FrontSide);
  assert.equal(cappable(new MeshBasicMaterial()), false);
});
