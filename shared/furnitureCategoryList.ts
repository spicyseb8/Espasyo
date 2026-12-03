import {
    normalizeAssetCategoryKey,
    uniqueAssetCategoryNames,
} from "./assetCategories.ts";

export interface FurnitureCategorySection {
    category: string;
    title: string;
}

export interface FurnitureSidebarCategory extends FurnitureCategorySection {
    iconKey?: string;
}

export function matchesFurnitureCategory(
    assetCategory: unknown,
    selectedCategory: unknown
): boolean {
    const assetKey = normalizeAssetCategoryKey(assetCategory);
    return Boolean(assetKey) && assetKey === normalizeAssetCategoryKey(selectedCategory);
}

export function buildFurnitureSidebarCategories(
    availableCategoryNames: readonly unknown[],
    existingSections: readonly FurnitureCategorySection[],
    iconKeysByName: ReadonlyMap<string, string>
): FurnitureSidebarCategory[] {
    const names = uniqueAssetCategoryNames(availableCategoryNames);
    const namesByKey = new Map(
        names.map((name) => [normalizeAssetCategoryKey(name), name])
    );
    const knownKeys = new Set<string>();
    const categories: FurnitureSidebarCategory[] = [];

    for (const section of existingSections) {
        const key = normalizeAssetCategoryKey(section.category);
        if (!key || !namesByKey.has(key)) continue;

        knownKeys.add(key);
        categories.push({
            ...section,
            iconKey: iconKeysByName.get(key),
        });
    }

    for (const name of names) {
        const key = normalizeAssetCategoryKey(name);
        if (knownKeys.has(key)) continue;

        categories.push({
            category: name,
            title: name,
            iconKey: iconKeysByName.get(key),
        });
    }

    return categories;
}
