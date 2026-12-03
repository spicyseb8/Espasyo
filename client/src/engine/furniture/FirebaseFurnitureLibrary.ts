import {
    collection,
    getDocs,
    query,
    where
} from "firebase/firestore";

import {
    db,
} from "../../firebase/firebase";
import {
    registerAssetDownloadURL,
    resolveStorageAssetURL
} from "../../lib/assetLibraryCache";
import {
    collectAssetSources
} from "../../lib/assetLibraryCache";

import {
    BuildTool
} from "../../context/BuildTool";

import type {
    Asset
} from "../../assets/Asset";

import type {
    FurnitureCategory
} from "../../engine/furniture/FurnitureCategory";
import {
    normalizeAssetCategoryKey,
    normalizeAssetCategoryName
} from "../../../../shared/assetCategories";

//==================================================
// FIREBASE FURNITURE DOCUMENT
//==================================================
//
// This matches the fields currently used by your
// Firebase assets collection.
//
// Example TV document:
//
// asset_status:       "available"
// asset_type:         "furniture"
// category:           "livingroom"
// id:                 "A-4BERBM"
// model_path:         "assets/furniture/livingroom/TV.glb"
// name:               "TV"
// placement_surface:  "wall"
// price:              500
// thumbnail_path:     ""
//
// created_at / updated_at are also present in the
// document, but they are not needed by the Asset type.
//==================================================

interface FirebaseFurnitureAsset {
    id?: unknown;
    name?: unknown;
    asset_type?: unknown;
    asset_status?: unknown;
    category?: unknown;
    price?: unknown;
    model_path?: unknown;
    model_url?: unknown;
    thumbnail_path?: unknown;
    thumbnail_url?: unknown;
    placement_surface?: unknown;
    placement_surfaces?: unknown;
    rotation_offset_y?: unknown;
    depth_offset?: unknown;
    snap_target?: unknown;
    snap_targets?: unknown;
    created_at?: unknown;
    updated_at?: unknown;
}

//==================================================
// CACHE
//==================================================

let cachedFurnitureAssets: Asset[] = [];
let cachedAllFurnitureAssets: Asset[] = [];
let cachedFurnitureStorageSources: string[] = [];
let furnitureCatalogLoaded = false;
let furnitureCatalogPromise: Promise<Asset[]> | null = null;

//==================================================
// STORAGE URL
//==================================================

async function resolveStorageUrl(
    value: unknown
): Promise<string | undefined> {
    if (typeof value !== "string") {
        return undefined;
    }

    const path = value.trim();

    if (path === "") {
        return undefined;
    }

    if (
        path.startsWith("http://") ||
        path.startsWith("https://") ||
        path.startsWith("data:")
    ) {
        await registerAssetDownloadURL(path);
        return path;
    }

    try {
        return await resolveStorageAssetURL(path);
    } catch (error) {
        console.error(
            "Failed to resolve Firebase furniture storage file:",
            path,
            error
        );

        return undefined;
    }
}

//==================================================
// PREFERRED URL
//==================================================

async function resolvePreferredUrl(
    directUrl: unknown,
    storagePath: unknown
): Promise<string | undefined> {
    if (typeof directUrl === "string") {
        const value = directUrl.trim();

        if (
            value.startsWith("http://") ||
            value.startsWith("https://") ||
            value.startsWith("data:")
        ) {
            return resolveStorageUrl(value);
        }
    }

    return resolveStorageUrl(storagePath);
}

//==================================================
// CATEGORY NORMALIZER
//==================================================

function normalizeFurnitureCategory(
    value: unknown
): FurnitureCategory | undefined {
    if (typeof value !== "string") {
        return undefined;
    }

    const category = normalizeAssetCategoryKey(value);

    switch (category) {
        case "livingroom":
        case "living":
            return "livingRoom";

        case "bedroom":
        case "bedroomfurniture":
            return "bedroom";

        case "diningroom":
        case "dining":
            return "diningRoom";

        case "kitchen":
            return "kitchen";

        case "bathroom":
            return "bathroom";

        case "office":
        case "study":
            return "office";

        case "tables":
            return "tables";

        case "beds":
            return "beds";

        case "decorations":
            return "decorations";

        case "toilets":
            return "toilets";

        case "vanity":
            return "vanity";

        case "cabinets":
            return "cabinets";

        case "appliances":
            return "appliances";

        case "chairs":
            return "chairs";

        case "sofas":
            return "sofas";

        case "lavatory":
            return "lavatory";

        case "shelves":
            return "shelves";

        case "opening":
        case "openings":
            return undefined;

        default:
            return normalizeAssetCategoryName(value) || undefined;
    }
}

//==================================================
// READ PLACEMENT SURFACE
//==================================================

function readPlacementSurfaces(
    data: FirebaseFurnitureAsset
): Asset["placementSurfaces"] {
    if (typeof data.placement_surface === "string") {
        const value = data.placement_surface
            .trim()
            .toLowerCase();

        if (
            value === "floor" ||
            value === "wall" ||
            value === "furniture"
        ) {
            return [value];
        }
    }

    if (Array.isArray(data.placement_surfaces)) {
        const values = data.placement_surfaces
            .filter(
                item => typeof item === "string"
            )
            .map(
                item => item.trim().toLowerCase()
            )
            .filter(
                item =>
                    item === "floor" ||
                    item === "wall" ||
                    item === "furniture"
            );

        if (values.length > 0) {
            return values as Asset["placementSurfaces"];
        }
    }

    return ["floor"];
}

//==================================================
// READ SNAP TARGETS
//==================================================

function readSnapTargets(
    data: FirebaseFurnitureAsset
): Asset["snapTargets"] {
    if (typeof data.snap_target === "string") {
        const value = data.snap_target
            .trim()
            .toLowerCase();

        if (
            value === "wall" ||
            value === "furniture"
        ) {
            return [value];
        }
    }

    if (Array.isArray(data.snap_targets)) {
        const values = data.snap_targets
            .filter(
                item => typeof item === "string"
            )
            .map(
                item => item.trim().toLowerCase()
            )
            .filter(
                item =>
                    item === "wall" ||
                    item === "furniture"
            );

        if (values.length > 0) {
            return values as Asset["snapTargets"];
        }
    }

    return ["wall", "furniture"];
}

//==================================================
// BUILD ASSET
//==================================================

async function buildFurnitureAsset(
    documentId: string,
    data: FirebaseFurnitureAsset
): Promise<Asset | null> {
    if (data.asset_type !== "furniture") {
        return null;
    }

    const status =
        typeof data.asset_status === "string"
            ? data.asset_status.trim().toLowerCase()
            : "";

    if (status !== "available" && status !== "not_available") {
        return null;
    }

    const furnitureCategory =
        normalizeFurnitureCategory(data.category);

    if (!furnitureCategory) {
        console.warn(
            "Skipping Firebase furniture asset with unsupported category:",
            documentId,
            data.category
        );

        return null;
    }

    const modelUrl = await resolvePreferredUrl(
        data.model_url,
        data.model_path
    );

    if (!modelUrl) {
        console.warn(
            "Skipping Firebase furniture asset without a usable model_url/model_path:",
            documentId,
            data.model_url ?? data.model_path
        );

        return null;
    }

    const thumbnailUrl = await resolvePreferredUrl(
        data.thumbnail_url,
        data.thumbnail_path
    );

    const assetId =
        typeof data.id === "string" &&
        data.id.trim() !== ""
            ? data.id.trim()
            : documentId;

    const name =
        typeof data.name === "string" &&
        data.name.trim() !== ""
            ? data.name.trim()
            : assetId;

    const parsedPrice = Number(data.price);
    const optionalPriceCategory =
        furnitureCategory === "decorations" ||
        furnitureCategory === "appliances";
    const price =
        data.price == null && optionalPriceCategory
            ? undefined
            : Number.isFinite(parsedPrice)
                ? parsedPrice
                : 0;

    const parsedRotationOffsetY = Number(
        data.rotation_offset_y ?? 0
    );

    const rotationOffsetY = Number.isFinite(
        parsedRotationOffsetY
    )
        ? parsedRotationOffsetY
        : 0;

    const parsedDepthOffset = Number(
        data.depth_offset ?? 0
    );

    const depthOffset = Number.isFinite(
        parsedDepthOffset
    )
        ? parsedDepthOffset
        : 0;

    const placementSurfaces =
        readPlacementSurfaces(data);

    const snapTargets =
        readSnapTargets(data);

    return {
        id: assetId,
        name,
        thumbnail: thumbnailUrl ?? "",
        model: modelUrl,
        type: BuildTool.Furniture,
        price,
        furnitureCategory,
        rotationOffsetY,
        depthOffset,
        placementSurfaces,
        snapTargets
    } satisfies Asset;
}

//==================================================
// LOAD FURNITURE CATALOG
//==================================================

async function loadFurnitureAssets(): Promise<Asset[]> {
    const furnitureQuery = query(
        collection(db, "assets"),
        where("asset_type", "==", "furniture")
    );

    const snapshot = await getDocs(furnitureQuery);
    cachedFurnitureStorageSources = snapshot.docs
        .filter(document => {
            const data = document.data() as FirebaseFurnitureAsset;
            const status =
                typeof data.asset_status === "string"
                    ? data.asset_status.trim().toLowerCase()
                    : "";

            return (
                data.asset_type === "furniture" &&
                (status === "available" || status === "not_available")
            );
        })
        .flatMap(document => collectAssetSources(document.data()));

    const results = await Promise.allSettled(
        snapshot.docs.map(
            async document => ({
                status: (
                    document.data() as FirebaseFurnitureAsset
                ).asset_status,
                asset: await buildFurnitureAsset(
                    document.id,
                    document.data() as FirebaseFurnitureAsset
                )
            })
        )
    );

    const assets: Asset[] = [];
    const allAssets: Asset[] = [];

    for (const result of results) {
        if (result.status === "fulfilled") {
            const asset = result.value.asset;

            if (asset) {
                allAssets.push(asset);

                if (
                    typeof result.value.status === "string" &&
                    result.value.status.trim().toLowerCase() === "available"
                ) {
                    assets.push(asset);
                }
            }
        } else {
            console.error(
                "Failed to build Firebase furniture asset:",
                result.reason
            );
        }
    }

    assets.sort(
        (first, second) =>
            first.name.localeCompare(second.name)
    );

    cachedFurnitureAssets = assets;
    cachedAllFurnitureAssets = allAssets;
    furnitureCatalogLoaded = true;

    return cachedFurnitureAssets;
}

//==================================================
// GET FURNITURE ASSETS
//==================================================

export async function getFurnitureAssets(): Promise<Asset[]> {
    if (furnitureCatalogLoaded) {
        return cachedFurnitureAssets;
    }

    if (furnitureCatalogPromise) {
        return furnitureCatalogPromise;
    }

    furnitureCatalogPromise = loadFurnitureAssets()
        .finally(() => {
            furnitureCatalogPromise = null;
        });

    return furnitureCatalogPromise;
}

//==================================================
// GET CACHED FURNITURE ASSET
//==================================================

export function getCachedFurnitureAsset(
    assetId: string
): Asset | undefined {
    return cachedAllFurnitureAssets.find(
        asset => asset.id === assetId
    );
}

//==================================================
// GET CACHED FURNITURE ASSETS
//==================================================

export function getCachedFurnitureAssets(): Asset[] {
    return cachedFurnitureAssets;
}

export function getFurnitureStorageSources(): string[] {
    return cachedFurnitureStorageSources;
}
//==================================================
// REFRESH FURNITURE ASSETS
//==================================================

export async function refreshFurnitureAssets(): Promise<Asset[]> {
    cachedFurnitureAssets = [];
    cachedAllFurnitureAssets = [];
    cachedFurnitureStorageSources = [];
    furnitureCatalogLoaded = false;
    furnitureCatalogPromise = null;

    return getFurnitureAssets();
}