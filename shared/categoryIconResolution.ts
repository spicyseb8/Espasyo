import { normalizeAssetCategoryKey } from "./assetCategories.ts";

export function resolveCategoryIcon<T>(
    categoryName: unknown,
    iconKey: unknown,
    registry: Readonly<Record<string, T>>,
    nameIconKeys: Readonly<Record<string, string>>,
    fallback: T
): T {
    if (
        typeof iconKey === "string" &&
        Object.prototype.hasOwnProperty.call(registry, iconKey) &&
        registry[iconKey] !== undefined
    ) {
        return registry[iconKey];
    }

    const categoryKey = normalizeAssetCategoryKey(categoryName);
    const nameIconKey = nameIconKeys[categoryKey];
    if (
        nameIconKey &&
        Object.prototype.hasOwnProperty.call(registry, nameIconKey) &&
        registry[nameIconKey] !== undefined
    ) {
        return registry[nameIconKey];
    }

    return fallback;
}
