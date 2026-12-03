import assert from "node:assert/strict";
import test from "node:test";

const { resolveCategoryIcon } = await import("./categoryIconResolution.ts");

const registry = {
    chair: Symbol("chair"),
    lamp: Symbol("lamp"),
    package: Symbol("package"),
};
const nameIconKeys = { chairs: "chair" };

test("category icon resolution prefers a valid stored key", () => {
    assert.equal(
        resolveCategoryIcon("Chairs", "lamp", registry, nameIconKeys, registry.package),
        registry.lamp
    );
});

test("category icon resolution uses the existing name mapping then fallback", () => {
    assert.equal(
        resolveCategoryIcon("  CHAIRs ", undefined, registry, nameIconKeys, registry.package),
        registry.chair
    );
    assert.equal(
        resolveCategoryIcon("Unknown category", undefined, registry, nameIconKeys, registry.package),
        registry.package
    );
});

test("unknown and missing keys never escape the generic fallback", () => {
    assert.equal(
        resolveCategoryIcon("Unknown category", "not-a-key", registry, nameIconKeys, registry.package),
        registry.package
    );
    assert.equal(
        resolveCategoryIcon(undefined, undefined, registry, nameIconKeys, registry.package),
        registry.package
    );
});
