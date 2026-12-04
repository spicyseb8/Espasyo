import assert from "node:assert/strict";
import test from "node:test";
import { buildFurnitureSidebarCategories } from "../../../../shared/furnitureCategoryList.ts";

test("furniture sidebar categories come from available asset categories", () => {
  const categories = buildFurnitureSidebarCategories(
    ["bathroom", "custom furniture"],
    [],
    new Map()
  );

  assert.deepEqual(
    categories.map(({ category }) => category),
    ["bathroom", "custom furniture"]
  );
});
