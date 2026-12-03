import assert from "node:assert/strict";
import test from "node:test";

import {
  buildAssetCategoryRecord,
  isAllowedCategoryIconKey,
} from "./asset-category.js";

test("category creation accepts only a name and omits iconKey", () => {
  const result = buildAssetCategoryRecord({
    name: "  Accent   Chairs ",
    assetType: "furniture",
  });

  assert.equal(result.id, "furniture_accentchairs");
  assert.deepEqual(result.record, {
    name: "Accent Chairs",
    assetType: "furniture",
  });
});

test("category creation persists a selected registered icon key", () => {
  const result = buildAssetCategoryRecord({
    name: "Reading Nook",
    assetType: "furniture",
    iconKey: "lamp",
  });

  assert.equal(result.record.iconKey, "lamp");
  assert.equal(isAllowedCategoryIconKey("lamp"), true);
});

test("category creation rejects icon keys outside the registry", () => {
  for (const iconKey of ["not-a-key", "https://example.com/icon.svg", null]) {
    assert.throws(
      () => buildAssetCategoryRecord({
        name: "Reading Nook",
        assetType: "furniture",
        iconKey,
      }),
      { statusCode: 400 }
    );
    assert.equal(isAllowedCategoryIconKey(iconKey), false);
  }
});
