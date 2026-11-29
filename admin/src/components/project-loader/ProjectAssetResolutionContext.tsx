import { createContext, useContext } from "react";

import type { SubmissionAssetLookup, ProjectAssetResolutionMode } from "../../../../shared/submissionAssetManifest";
import {
    resolveProjectAsset
} from "../../../../shared/submissionAssetManifest";
import type { Asset } from "./engine/assets/Asset";
import type { Material } from "./engine/materials/MaterialTypes";

export interface AdminProjectAssetResolution {
    mode: ProjectAssetResolutionMode;
    manifest: SubmissionAssetLookup | null;
    modelAssets: ReadonlyMap<string, Asset>;
    floorMaterials: ReadonlyMap<string, Material>;
    wallMaterials: ReadonlyMap<string, Material>;
}

const emptyResolution: AdminProjectAssetResolution = {
    mode: "live",
    manifest: null,
    modelAssets: new Map(),
    floorMaterials: new Map(),
    wallMaterials: new Map()
};

export const AdminProjectAssetResolutionContext =
    createContext<AdminProjectAssetResolution>(emptyResolution);

export function useAdminProjectAssetResolution() {
    return useContext(AdminProjectAssetResolutionContext);
}

function resolveSnapshotOrCatalog<T>(
    assetId: string,
    liveAsset: T | null | undefined,
    snapshotAssets: ReadonlyMap<string, T>,
    resolution: AdminProjectAssetResolution
): T | null {
    const result = resolveProjectAsset(
        assetId,
        resolution.mode,
        resolution.manifest,
        liveAsset
    );
    if (result.source === "snapshot") {
        return snapshotAssets.get(assetId) ?? null;
    }
    return result.source === "catalog" ? result.asset : null;
}

export function resolveAdminModelAsset(
    assetId: string,
    liveAsset: Asset | null | undefined
) {
    const resolution = useAdminProjectAssetResolution();
    return resolveSnapshotOrCatalog(
        assetId,
        liveAsset,
        resolution.modelAssets,
        resolution
    );
}

export function resolveAdminFloorMaterial(
    assetId: string,
    liveMaterial: Material | null | undefined
) {
    const resolution = useAdminProjectAssetResolution();
    return resolveSnapshotOrCatalog(
        assetId,
        liveMaterial,
        resolution.floorMaterials,
        resolution
    );
}

export function resolveAdminWallMaterial(
    assetId: string,
    liveMaterial: Material | null | undefined
) {
    const resolution = useAdminProjectAssetResolution();
    return resolveSnapshotOrCatalog(
        assetId,
        liveMaterial,
        resolution.wallMaterials,
        resolution
    );
}
