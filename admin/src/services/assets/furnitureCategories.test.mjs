import assert from "node:assert/strict";
import test from "node:test";
import { isOptionalFurniturePrice } from "./furnitureCategories.ts";

test("only decorations and appliances have optional prices", () => {
  assert.equal(isOptionalFurniturePrice("decorations"), true);
  assert.equal(isOptionalFurniturePrice("Appliances"), true);
  assert.equal(isOptionalFurniturePrice("chairs"), false);
  assert.equal(isOptionalFurniturePrice("doors"), false);
  assert.equal(isOptionalFurniturePrice("floors"), false);
});
