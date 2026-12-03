import assert from "node:assert/strict";
import test from "node:test";

const {
    getAssetCategoryNamesForType,
    getAssetCategoriesForType,
    normalizeAssetCategoryKey,
    normalizeAssetCategoryName,
} = await import("./assetCategories.ts");

test("category names trim whitespace and compare without case or spacing differences", () => {
    assert.equal(normalizeAssetCategoryName("  Wall   Finish  "), "Wall Finish");
    assert.equal(normalizeAssetCategoryKey(" Wall Finish "), "wallfinish");
    assert.equal(normalizeAssetCategoryKey("wallfinish"), "wallfinish");
});

test("asset category list filters by type and deduplicates normalized names", () => {
    const assets = [
        { asset_type: "floor", category: "  Wood " },
        { asset_type: "floor", category: "wood" },
        { asset_type: "wall", category: "Wood" },
        { asset_type: "floor", category: "Tiles" },
    ];

    assert.deepEqual(
        getAssetCategoriesForType(assets, "floor"),
        ["Tiles", "Wood"]
    );
});

test("asset category list includes records beyond a library page and newly saved categories", () => {
    const assets = Array.from({ length: 30 }, (_, index) => ({
        asset_type: "furniture",
        category: `Category ${index + 1}`,
    }));
    assets.push({ asset_type: "furniture", category: "  Custom Category  " });

    const categories = getAssetCategoriesForType(assets, "furniture");
    assert.equal(categories.length, 31);
    assert.ok(categories.includes("Category 30"));
    assert.ok(categories.includes("Custom Category"));
});

test("category dropdown names include saved categories without assets", () => {
    const assets = [
        { asset_type: "furniture", category: "Tables" },
        { asset_type: "furniture", category: " Chairs " },
        { asset_type: "floor", category: "Tile" },
    ];
    const records = [
        { assetType: "furniture", name: "Chairs" },
        { assetType: "furniture", name: "New furniture" },
        { assetType: "floor", name: "Flooring" },
    ];

    assert.deepEqual(
        getAssetCategoryNamesForType(assets, records, "furniture"),
        ["Chairs", "New furniture", "Tables"]
    );
});
