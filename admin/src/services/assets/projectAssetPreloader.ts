import { useGLTF } from "@react-three/drei";

import type { SavedProjectData } from "@/components/project-loader/ProjectTypes";
import type { Asset } from "@/components/project-loader/engine/assets/Asset";
import type { Material } from "@/components/project-loader/engine/materials/MaterialTypes";
import { getDoorWindowAssets } from "./FirebaseDoorWindowLibrary";
import {
    getDefaultFloorMaterial,
    getFloorMaterials,
    LOCAL_DEFAULT_FLOOR_TEXTURE,
    preloadFloorTexture
} from "./floorsload";
import { getFurnitureAssets } from "./furnitureload";
import { getWallMaterials, preloadWallTexture } from "./wallsload";
import {
    resolveProjectAsset,
    type ProjectAssetResolutionMode,
    type SubmissionAssetEntry
} from "../../../../shared/submissionAssetManifest";
import type { AdminProjectAssetResolution } from "@/components/project-loader/ProjectAssetResolutionContext";

const TEXTURE_BATCH_SIZE = 4;

function uniqueUrls(values: (string | undefined)[]): string[] {
    return [
        ...new Set(
            values.filter(
                (value): value is string =>
                    typeof value === "string" && value.trim() !== ""
            ).map(value => value.trim())
        )
    ];
}

function splitIntoBatches<T>(items: T[], batchSize: number): T[][] {
    const batches: T[][] = [];

    for (let index = 0; index < items.length; index += batchSize) {
        batches.push(items.slice(index, index + batchSize));
    }

    return batches;
}

function preloadModels(urls: string[]): void {
    for (const url of urls) {
        try {
            // The viewer's scene-wide Suspense boundary tracks model completion.
            useGLTF.preload(url, true, true);
        } catch (error) {
            console.error("Failed to preload admin project model:", url, error);
        }
    }
}

async function preloadWallTextures(urls: string[]): Promise<Set<string>> {
    const failedUrls = new Set<string>();
    for (const batch of splitIntoBatches(urls, TEXTURE_BATCH_SIZE)) {
        const results = await Promise.allSettled(
            batch.map(url => preloadWallTexture(url))
        );

        results.forEach((result, index) => {
            if (result.status === "rejected") {
                failedUrls.add(batch[index]);
                console.error(
                    "Failed to preload admin project wall texture:",
                    batch[index],
                    result.reason
                );
            }
        });
    }
    return failedUrls;
}

function logCatalogFailure<T>(
    result: PromiseSettledResult<T>,
    label: string
): T | undefined {
    if (result.status === "fulfilled") {
        return result.value;
    }

    console.error(`Failed to load ${label} for project preloading:`, result.reason);
    return undefined;
}

function snapshotUrl(entry: SubmissionAssetEntry, field: string): string | undefined {
    const value = entry[field];
    return typeof value === "string" && /^https?:\/\//i.test(value)
        ? value
        : undefined;
}

function buildSnapshotModel(entry: SubmissionAssetEntry): Asset | null {
    const assetType = String(entry.asset_type ?? "").trim().toLowerCase();
    const category = String(entry.category ?? "").trim().toLowerCase();
    const type = category === "door" || category === "doors"
        ? "door"
        : category === "window" || category === "windows"
            ? "window"
            : assetType === "furniture"
                ? "furniture"
                : null;
    if (!type) return null;
    const numeric = (value: unknown) =>
        typeof value === "number" && Number.isFinite(value) ? value : undefined;
    const placementSurface = entry.placement_surface;
    const hasSinglePlacementSurface = placementSurface === "floor" ||
        placementSurface === "wall" ||
        placementSurface === "furniture";
    return {
        id: entry.assetId,
        name: typeof entry.name === "string" ? entry.name : entry.assetId,
        thumbnail: snapshotUrl(entry, "thumbnail_url") ?? "",
        model: snapshotUrl(entry, "model_url") ?? "",
        type,
        price: numeric(entry.price),
        rotationOffsetY: numeric(entry.rotation_offset_y) ??
            (type === "furniture" ? 0 : Math.PI / 2),
        scale: numeric(entry.scale) ?? (type === "window" ? 0.6 : 1),
        depthOffset: numeric(entry.depth_offset),
        placementSurfaces: Array.isArray(entry.placement_surfaces)
            ? entry.placement_surfaces.filter((value): value is "floor" | "wall" | "furniture" =>
                value === "floor" || value === "wall" || value === "furniture")
            : hasSinglePlacementSurface
                ? [placementSurface]
                : undefined,
        snapTargets: Array.isArray(entry.snap_targets)
            ? entry.snap_targets.filter((value): value is "wall" | "furniture" =>
                value === "wall" || value === "furniture")
            : undefined
    };
}

function buildSnapshotMaterial(
    entry: SubmissionAssetEntry,
    category: "flooring" | "wallFinish"
): Material | null {
    const assetType = String(entry.asset_type ?? "").trim().toLowerCase();
    if (
        category === "flooring" && assetType !== "floor" ||
        category === "wallFinish" &&
            assetType !== "wall" && entry.shareWithWalls !== true
    ) {
        return null;
    }
    const length = typeof entry.length === "number" && entry.length > 0
        ? entry.length
        : undefined;
    const width = typeof entry.width === "number" && entry.width > 0
        ? entry.width
        : undefined;
    const pricePerPiece = typeof entry.pricePerPiece === "number"
        ? entry.pricePerPiece
        : undefined;
    const price = typeof entry.price === "number" ? entry.price : 0;
    return {
        id: entry.assetId,
        name: typeof entry.name === "string" ? entry.name : entry.assetId,
        category,
        pricePerSquareMeter: pricePerPiece !== undefined && length && width
            ? pricePerPiece / (length * width)
            : price,
        pricePerPiece,
        length,
        width,
        floorMaterialMode: entry.floorMaterialMode === "single-tile"
            ? "single-tile"
            : undefined,
        floorPattern: typeof entry.floorPattern === "string"
            ? entry.floorPattern as Material["floorPattern"]
            : undefined,
        thumbnail: snapshotUrl(entry, "thumbnail_url"),
        texture: snapshotUrl(entry, "base_color_url") ??
            snapshotUrl(entry, "diffuse_url"),
        color: typeof entry.color === "string" ? entry.color : undefined,
        roughness: typeof entry.roughness === "number" ? entry.roughness : undefined,
        metalness: typeof entry.metalness === "number" ? entry.metalness : undefined
    };
}

export async function preloadAdminProjectAssets(
    projectData: SavedProjectData
): Promise<{
    unavailableAssetIds: string[];
    resolution: AdminProjectAssetResolution;
}> {
    const mode: ProjectAssetResolutionMode = projectData.assetResolutionMode ?? "live";
    const manifest = projectData.submissionAssetManifest ?? null;
    const floorProjects = projectData.floors?.map((floor, index) => ({
        ...floor.structure,
        furniture: floor.furniture ?? floor.structure.furniture ??
            (index === 0 ? projectData.furniture : []),
        doors: floor.structure.doors ?? [],
        windows: floor.structure.windows ?? [],
        floorFinishes: floor.floorFinishes ?? floor.structure.floorFinishes ??
            (index === 0 ? projectData.floorFinishes : {}),
        wallFinishes: floor.wallFinishes ?? floor.structure.wallFinishes ??
            (index === 0 ? projectData.wallFinishes : {})
    })) ?? [];
    const [
        furnitureResult,
        doorWindowResult,
        floorResult,
        defaultFloorResult,
        wallResult
    ] = await Promise.allSettled([
        getFurnitureAssets(),
        getDoorWindowAssets(),
        getFloorMaterials(),
        getDefaultFloorMaterial(),
        getWallMaterials()
    ]);

    const furnitureAssets =
        logCatalogFailure(furnitureResult, "furniture catalog") ?? [];
    const doorWindowAssets =
        logCatalogFailure(doorWindowResult, "door/window catalog") ?? [];
    const floorMaterials =
        logCatalogFailure(floorResult, "floor catalog") ?? [];
    const defaultFloor =
        logCatalogFailure(defaultFloorResult, "default floor material");
    const wallMaterials =
        logCatalogFailure(wallResult, "wall catalog") ?? [];

    const assetsById = new Map<string, Asset>();
    for (const asset of [...furnitureAssets, ...doorWindowAssets]) {
        assetsById.set(asset.id, asset);
    }

    const projectAssetIds = new Set(
        [projectData, ...floorProjects].flatMap(floor => [
            ...(floor.furniture ?? []).map(item => item.assetId),
            ...(floor.doors ?? []).map(item => item.assetId),
            ...(floor.windows ?? []).map(item => item.assetId)
        ])
    );

    const unavailableAssetIds = new Set<string>();
    const modelAssets = new Map<string, Asset>();
    const resolvedModelUrls: string[] = [];
    for (const assetId of projectAssetIds) {
        const resolved = resolveProjectAsset(
            assetId,
            mode,
            manifest,
            assetsById.get(assetId)
        );
        const asset = resolved.source === "snapshot"
            ? buildSnapshotModel(resolved.asset)
            : resolved.source === "catalog"
                ? resolved.asset
                : null;
        if (!asset) {
            unavailableAssetIds.add(assetId);
            console.warn("Project asset no longer available:", assetId);
            continue;
        }
        modelAssets.set(assetId, asset);
        if (typeof asset.model !== "string" || asset.model.trim() === "") {
            unavailableAssetIds.add(assetId);
            console.warn("Project asset has no usable model path:", assetId);
            continue;
        }
        resolvedModelUrls.push(asset.model);
    }
    const modelUrls = uniqueUrls(resolvedModelUrls);

    const floorMaterialIds = new Set(
        [projectData, ...floorProjects].flatMap(floor =>
            Object.values(floor.floorFinishes ?? {})
        )
    );
    const wallMaterialIds = new Set(
        [projectData, ...floorProjects].flatMap(floor =>
            Object.values(floor.wallFinishes ?? {}).flatMap(finishes =>
                Object.values(finishes)
            )
        )
    );
    const floorOverrides = new Map<string, Material>();
    const wallOverrides = new Map<string, Material>();
    const selectedFloorMaterials: Material[] = [];
    const selectedWallMaterials: Material[] = [];
    for (const materialId of floorMaterialIds) {
        const resolved = resolveProjectAsset(
            materialId,
            mode,
            manifest,
            floorMaterials.find(material => material.id === materialId)
        );
        const material = resolved.source === "snapshot"
            ? buildSnapshotMaterial(resolved.asset, "flooring")
            : resolved.source === "catalog"
                ? resolved.asset
                : null;
        if (!material || (!material.texture && !material.color)) {
            unavailableAssetIds.add(materialId);
            console.warn("Project floor finish no longer available:", materialId);
            continue;
        }
        selectedFloorMaterials.push(material);
        if (resolved.source === "snapshot") floorOverrides.set(materialId, material);
    }
    for (const materialId of wallMaterialIds) {
        const resolved = resolveProjectAsset(
            materialId,
            mode,
            manifest,
            wallMaterials.find(material => material.id === materialId)
        );
        const material = resolved.source === "snapshot"
            ? buildSnapshotMaterial(resolved.asset, "wallFinish")
            : resolved.source === "catalog"
                ? resolved.asset
                : null;
        if (!material || (!material.texture && !material.color)) {
            unavailableAssetIds.add(materialId);
            console.warn("Project wall finish no longer available:", materialId);
            continue;
        }
        selectedWallMaterials.push(material);
        if (resolved.source === "snapshot") wallOverrides.set(materialId, material);
    }
    const floorTextureUrls = uniqueUrls([
        LOCAL_DEFAULT_FLOOR_TEXTURE,
        defaultFloor?.texture,
        ...selectedFloorMaterials
            .map(material => material.texture)
    ]);
    const wallTextureUrls = uniqueUrls(selectedWallMaterials.map(material => material.texture));

    const [failedWallUrls, floorTextureResults] = await Promise.all([
        preloadWallTextures(wallTextureUrls),
        Promise.all(floorTextureUrls.map(url => preloadFloorTexture(url)))
    ]);
    await preloadModels(modelUrls);

    const loadedFloorTextureUrls = new Set(
        floorTextureUrls.filter((_, index) => floorTextureResults[index] !== null)
    );
    for (const material of selectedFloorMaterials) {
        if (
            material.texture &&
            !loadedFloorTextureUrls.has(material.texture.trim()) &&
            !material.color
        ) {
            unavailableAssetIds.add(material.id);
        }
    }
    for (const material of selectedWallMaterials) {
        if (
            !material.texture ||
            failedWallUrls.has(material.texture.trim())
        ) {
            if (!material.color) unavailableAssetIds.add(material.id);
        }
    }

    return {
        unavailableAssetIds: [...unavailableAssetIds],
        resolution: {
            mode,
            manifest,
            modelAssets,
            floorMaterials: floorOverrides,
            wallMaterials: wallOverrides
        }
    };
}
