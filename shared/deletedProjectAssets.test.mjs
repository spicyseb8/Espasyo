import assert from "node:assert/strict";
import test from "node:test";

import {
  formatDeletedAssetName,
  getDeletedProjectAssets,
  getUnacknowledgedDeletedAssets,
  readDeletedAssetAcknowledgements,
  writeDeletedAssetAcknowledgements,
} from "./deletedProjectAssets.mjs";

test("collects and deduplicates deleted furniture, doors, windows, and finishes", () => {
  const project = {
    furniture: [{ assetId: "chair" }, { assetId: "chair" }],
    doors: [{ assetId: "door" }],
    windows: [{ assetId: "window" }],
    floors: [{
      structure: {
        floorFinishes: { room: "tile" },
        wallFinishes: { wall: { lower: "paint" } },
        floorPaintSeparators: {
          face: { sectionMaterials: { section: "section-tile" } },
        },
        wallPaintSeparators: {
          face: { sectionMaterials: { section: "section-paint" } },
        },
      },
      furniture: [{ assetId: "chair" }],
    }],
  };

  assert.deepEqual(
    getDeletedProjectAssets(project, new Set(["window"])),
    [
      { assetId: "chair", category: "Furniture" },
      { assetId: "door", category: "Doors" },
      { assetId: "tile", category: "Flooring" },
      { assetId: "paint", category: "Paint" },
      { assetId: "section-tile", category: "Flooring" },
      { assetId: "section-paint", category: "Paint" },
    ],
  );
});

test("uses a category fallback without exposing a missing asset ID", () => {
  assert.equal(formatDeletedAssetName(null, "Flooring"), "Deleted flooring");
  assert.equal(formatDeletedAssetName({ name: "Oak plank" }, "Flooring"), "Oak plank");
});

test("ignores unplaced editor assets and bundled catalog assets", () => {
  assert.deepEqual(
    getDeletedProjectAssets({
      assetId: "selected-in-toolbar",
      furniture: [
        { assetId: "missing-placement" },
        { assetId: "test-chair" },
      ],
    }, []),
    [{ assetId: "missing-placement", category: "Furniture" }],
  );
});

test("acknowledges listed ids and exposes newly deleted ids", () => {
  const storage = {
    value: null,
    getItem() {
      return this.value;
    },
    setItem(_key, value) {
      this.value = value;
    },
  };
  const acknowledged = writeDeletedAssetAcknowledgements(
    "user-1",
    "project-1",
    ["floor", "chair"],
    storage,
  );

  assert.deepEqual(acknowledged.ids, ["floor", "chair"]);
  const previouslySeen = readDeletedAssetAcknowledgements(
    "user-1",
    "project-1",
    storage,
  );
  assert.deepEqual(
    getUnacknowledgedDeletedAssets(
      [
        { assetId: "floor", category: "Flooring" },
        { assetId: "new-chair", category: "Furniture" },
      ],
      previouslySeen.ids,
    ),
    [{ assetId: "new-chair", category: "Furniture" }],
  );
});

test("reports storage failures and returns safe empty acknowledgements", () => {
  const storage = {
    getItem() {
      throw new Error("blocked");
    },
    setItem() {
      throw new Error("blocked");
    },
  };

  assert.equal(readDeletedAssetAcknowledgements("user", "project", storage).ids.length, 0);
  assert.ok(writeDeletedAssetAcknowledgements("user", "project", ["asset"], storage).error);
});
