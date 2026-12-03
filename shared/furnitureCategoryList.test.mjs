import assert from "node:assert/strict";
import test from "node:test";

const {
    buildFurnitureSidebarCategories,
    matchesFurnitureCategory,
} = await import("./furnitureCategoryList.ts");

test("available categories retain known order and include unknowns without icons", () => {
    const categories = buildFurnitureSidebarCategories(
        ["sofas", "Custom Cabinet", "Tables", "Another category"],
        [
            { category: "tables", title: "Tables" },
            { category: "sofas", title: "Sofas" },
        ],
        new Map()
    );

    assert.deepEqual(
        categories.map(({ category }) => category),
        ["tables", "sofas", "Another category", "Custom Cabinet"]
    );
    assert.equal(categories[2].iconKey, undefined);
});

test("new category filters match case- and whitespace-normalized asset names", () => {
    assert.equal(matchesFurnitureCategory("Reading  Nook", "reading nook"), true);
    assert.equal(matchesFurnitureCategory("Sofas", "Tables"), false);
});
