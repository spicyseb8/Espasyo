import { calculateCostEstimateForFloors } from "../../../../../../client/src/engine/cost/CostEstimator";
import type {
    CostAssetLookups,
    CostFloorInput
} from "../../../../../../client/src/engine/cost/CostEstimator";
import type { CostEstimate } from "../../../../../../client/src/engine/cost/CostTypes";
import type { SavedProjectData } from "../../ProjectTypes";
import {
    getCachedDoorAsset,
    getCachedWindowAsset
} from "@/services/assets/FirebaseDoorWindowLibrary";
import {
    getCachedFurnitureAsset,
    getFurnitureAssets
} from "@/services/assets/furnitureload";
import {
    findCachedFloorMaterial,
    getFloorMaterials
} from "@/services/assets/floorsload";
import {
    findCachedWallMaterial,
    getWallMaterials
} from "@/services/assets/wallsload";
import { getDoorWindowAssets } from "@/services/assets/FirebaseDoorWindowLibrary";
import {
    resolveProjectAsset
} from "../../../../../../shared/submissionAssetManifest";

function toCostFloor(
    projectData: SavedProjectData,
    floorIndex: number
): CostFloorInput {
    const savedFloor = projectData.floors?.[floorIndex];
    const structure = savedFloor?.structure ?? projectData;
    const floorId = savedFloor?.floorId ??
        savedFloor?.id ??
        (floorIndex === 0 ? "first-floor" : `floor-${floorIndex + 1}`);
    const cornerById = new Map(
        (structure.corners ?? []).map(corner => [
            corner.id,
            {
                id: corner.id,
                position: corner.position
            }
        ])
    );
    const corners = [...cornerById.values()];
    const walls = (structure.walls ?? []).map(wall => ({
        id: wall.id,
        start: cornerById.get(wall.start.id) ?? {
            id: wall.start.id,
            position: wall.start.position
        },
        end: cornerById.get(wall.end.id) ?? {
            id: wall.end.id,
            position: wall.end.position
        }
    }));

    return {
        floorId,
        name: savedFloor?.name ?? "",
        corners,
        walls,
        doors: structure.doors ?? [],
        windows: (structure.windows ?? []).map(window => ({
            ...window,
            wallWidth: window.wallWidth ?? window.width
        })),
        openings: structure.openings ?? [],
        furniture: (
            savedFloor?.furniture ??
            (floorIndex === 0
                ? projectData.furniture ?? structure.furniture ?? []
                : structure.furniture ?? [])
        ),
        floorFinishes: savedFloor?.floorFinishes ??
            (floorIndex === 0
                ? projectData.floorFinishes ?? structure.floorFinishes ?? {}
                : structure.floorFinishes ?? {}),
        wallFinishes: savedFloor?.wallFinishes ??
            (floorIndex === 0
                ? projectData.wallFinishes ?? structure.wallFinishes ?? {}
                : structure.wallFinishes ?? {}),
        wallPaintSeparators: savedFloor?.wallPaintSeparators ??
            (floorIndex === 0
                ? projectData.wallPaintSeparators ?? structure.wallPaintSeparators ?? {}
                : structure.wallPaintSeparators ?? {}),
        floorPaintSeparators: savedFloor?.floorPaintSeparators ??
            (floorIndex === 0
                ? projectData.floorPaintSeparators ?? structure.floorPaintSeparators ?? {}
                : structure.floorPaintSeparators ?? {}),
        wallHeight: structure.wallHeight ?? projectData.wallHeight ?? 2.8
    };
}

export async function calculateAdminCostEstimate(
    projectData: SavedProjectData
): Promise<CostEstimate> {
    await Promise.all([
        getFurnitureAssets(),
        getDoorWindowAssets(),
        getFloorMaterials(),
        getWallMaterials()
    ]);

    const lookups: CostAssetLookups = {
        findFurnitureAsset: assetId => {
            const asset = getCachedFurnitureAsset(assetId);
            if (!asset) {
                return undefined;
            }
            return {
                id: asset.id,
                name: asset.name,
                price: asset.price,
                ...(asset.furnitureCategory === "appliances" ||
                    asset.furnitureCategory === "decorations"
                    ? { furnitureCategory: asset.furnitureCategory }
                    : {})
            };
        },
        findDoorAsset: getCachedDoorAsset,
        findWindowAsset: getCachedWindowAsset,
        findFloorMaterial: findCachedFloorMaterial,
        findWallMaterial: findCachedWallMaterial
    };

    return createAdminCostEstimate(
        projectData,
        createSnapshotAwareCostLookups(projectData, lookups)
    );
}

export function createAdminCostEstimate(
    projectData: SavedProjectData,
    lookups: CostAssetLookups
): CostEstimate {
    const floors = projectData.floors?.length
        ? projectData.floors.map((_, index) => toCostFloor(projectData, index))
        : [toCostFloor(projectData, 0)];

    return calculateCostEstimateForFloors(floors, lookups);
}

export function createSnapshotAwareCostLookups(
    projectData: SavedProjectData,
    catalogLookups: CostAssetLookups
): CostAssetLookups {
    const manifest = projectData.submissionAssetManifest ?? null;
    const mode = projectData.assetResolutionMode ?? "live";
    const entries = new Map(
        (manifest?.assets ?? []).map(asset => [asset.assetId, asset])
    );
    const resolve = <T,>(
        assetId: string,
        catalogAsset: T | null | undefined
    ) => resolveProjectAsset(assetId, mode, manifest, catalogAsset);

    return {
        findFurnitureAsset: assetId => {
            const result = resolve(assetId, catalogLookups.findFurnitureAsset?.(assetId));
            if (result.source === "snapshot") {
                const entry = entries.get(assetId)!;
                const category = String(entry.category ?? "").trim().toLowerCase();
                const furnitureCategory =
                    category === "appliances" || category === "decorations"
                        ? category
                        : undefined;
                return {
                    id: assetId,
                    name: typeof entry.name === "string" ? entry.name : assetId,
                    price: typeof entry.price === "number" ? entry.price : undefined,
                    ...(furnitureCategory ? { furnitureCategory } : {})
                };
            }
            return result.source === "catalog" ? result.asset : undefined;
        },
        findDoorAsset: assetId => {
            const result = resolve(assetId, catalogLookups.findDoorAsset?.(assetId));
            return result.source === "snapshot"
                ? {
                    id: assetId,
                    name: typeof result.asset.name === "string" ? result.asset.name : assetId,
                    price: typeof result.asset.price === "number" ? result.asset.price : undefined
                }
                : result.source === "catalog" ? result.asset : undefined;
        },
        findWindowAsset: assetId => {
            const result = resolve(assetId, catalogLookups.findWindowAsset?.(assetId));
            return result.source === "snapshot"
                ? {
                    id: assetId,
                    name: typeof result.asset.name === "string" ? result.asset.name : assetId,
                    price: typeof result.asset.price === "number" ? result.asset.price : undefined
                }
                : result.source === "catalog" ? result.asset : undefined;
        },
        findFloorMaterial: materialId => {
            const result = resolve(
                materialId,
                catalogLookups.findFloorMaterial?.(materialId)
            );
            if (result.source !== "snapshot") {
                return result.source === "catalog" ? result.asset : undefined;
            }
            const entry = result.asset;
            const length = typeof entry.length === "number" ? entry.length : undefined;
            const width = typeof entry.width === "number" ? entry.width : undefined;
            const pricePerPiece = typeof entry.pricePerPiece === "number"
                ? entry.pricePerPiece
                : undefined;
            return {
                id: materialId,
                name: typeof entry.name === "string" ? entry.name : materialId,
                category: "flooring",
                pricePerSquareMeter: pricePerPiece !== undefined && length && width
                    ? pricePerPiece / (length * width)
                    : typeof entry.price === "number" ? entry.price : 0,
                pricePerPiece,
                priceConfigured:
                    typeof entry.price === "number" || pricePerPiece !== undefined,
                length,
                width
            };
        },
        findWallMaterial: materialId => {
            const result = resolve(
                materialId,
                catalogLookups.findWallMaterial?.(materialId)
            );
            if (result.source !== "snapshot") {
                return result.source === "catalog" ? result.asset : undefined;
            }
            const entry = result.asset;
            const price = typeof entry.price === "number" ? entry.price : 0;
            const isPaint = String(entry.category ?? "").toLowerCase() === "paint";
            return {
                id: materialId,
                name: typeof entry.name === "string" ? entry.name : materialId,
                category: "wallFinish",
                pricePerSquareMeter: price,
                pricePerLiter: isPaint ? price : undefined,
                priceConfigured: typeof entry.price === "number"
            };
        }
    };
}
