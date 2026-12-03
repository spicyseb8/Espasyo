export interface AssetCategoryRecord {
    asset_type?: unknown;
    category?: unknown;
}

export interface PersistedAssetCategoryRecord {
    assetType?: unknown;
    name?: unknown;
}

export function normalizeAssetCategoryName(value: unknown): string {
    return typeof value === "string"
        ? value.trim().replace(/\s+/g, " ")
        : "";
}

export function normalizeAssetCategoryKey(value: unknown): string {
    return normalizeAssetCategoryName(value)
        .toLowerCase()
        .replace(/[\s_-]+/g, "");
}

export function uniqueAssetCategoryNames(
    values: readonly unknown[]
): string[] {
    const categories = new Map<string, string>();

    for (const value of values) {
        const name = normalizeAssetCategoryName(value);
        const key = normalizeAssetCategoryKey(name);
        if (key && !categories.has(key)) {
            categories.set(key, name);
        }
    }

    return Array.from(categories.values())
        .sort((first, second) => first.localeCompare(second));
}

export function getAssetCategoriesForType(
    assets: readonly AssetCategoryRecord[],
    assetType: string
): string[] {
    return uniqueAssetCategoryNames(
        assets
            .filter(asset => asset.asset_type === assetType)
            .map(asset => asset.category)
    );
}

export function getAssetCategoryNamesForType(
    assets: readonly AssetCategoryRecord[],
    categories: readonly PersistedAssetCategoryRecord[],
    assetType: string
): string[] {
    return uniqueAssetCategoryNames([
        ...getAssetCategoriesForType(assets, assetType),
        ...categories
            .filter(category => category.assetType === assetType)
            .map(category => category.name),
    ]);
}
