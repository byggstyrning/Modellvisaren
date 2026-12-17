import { test } from "node:test";
import assert from "node:assert/strict";
import { IfcImporter } from "@thatopen/fragments";
import { solidSpaces } from "../src/engine/convert.js";
import { FORMAT } from "../src/viewer.js";

test("fragments' importer still writes spaces see-through by default, so the viewer has to turn it off", () => {
  // If this fails after an upgrade, the default moved: check that solidSpaces still does what it says.
  assert.equal(new IfcImporter().geometryProcessSettings.forceTransparentSpaces, true);
});

test("solidSpaces turns the importer's space transparency off", () => {
  const importer = new IfcImporter();
  solidSpaces(importer);
  assert.equal(importer.geometryProcessSettings.forceTransparentSpaces, false);
});

test("solidSpaces refuses an importer without the setting rather than doing nothing", () => {
  assert.throws(() => solidSpaces({ geometryProcessSettings: {} }), /forceTransparentSpaces/);
});

test("the cache format names solid spaces, so models cached see-through are converted again", () => {
  assert.match(FORMAT, /\+solid-spaces-1$/);
});
