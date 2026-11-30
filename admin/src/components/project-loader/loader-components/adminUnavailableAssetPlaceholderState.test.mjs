import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier.startsWith(".") && !/\.[^/]+$/.test(specifier)) {
            return nextResolve(`${specifier}.ts`, context);
        }
        return nextResolve(specifier, context);
    }
});

const {
    canDismissAdminUnavailableAsset,
    isAdminUnavailableAssetHidden
} = await import("./adminUnavailableAssetPlaceholderState.ts");

test("admin placeholder dismissal is available only in live-catalog mode", () => {
    assert.equal(canDismissAdminUnavailableAsset("live"), true);
    assert.equal(canDismissAdminUnavailableAsset("submitted"), false);
    assert.equal(canDismissAdminUnavailableAsset("approved"), false);
});

test("admin placeholder dismissal is scoped to the current item id", () => {
    assert.equal(isAdminUnavailableAssetHidden("item-1", "item-1"), true);
    assert.equal(isAdminUnavailableAssetHidden("item-1", "item-2"), false);
    assert.equal(isAdminUnavailableAssetHidden(null, "item-1"), false);
});
