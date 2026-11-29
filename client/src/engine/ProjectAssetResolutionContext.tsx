import { createContext, useContext } from "react";

import type { Asset } from "../assets/Asset";
import type { FloorMaterial } from "./materials/floors";
import type { Material } from "./materials/MaterialTypes";
import {
    resolveProjectAsset,
    type ProjectAssetResolutionMode,
    type SubmissionAssetLookup
} from "../../../shared/submissionAssetManifest";

export interface ClientProjectAssetResolution {
    mode: ProjectAssetResolutionMode;
    manifest: SubmissionAssetLookup | null;
    modelAssets: ReadonlyMap<string, Asset>;
    floorMaterials: ReadonlyMap<string, FloorMaterial>;
    wallMaterials: ReadonlyMap<string, Material>;
}

const emptyResolution: ClientProjectAssetResolution = {
    mode: "live",
    manifest: null,
    modelAssets: new Map(),
    floorMaterials: new Map(),
    wallMaterials: new Map()
};

export const ProjectAssetResolutionContext =
    createContext<ClientProjectAssetResolution>(emptyResolution);

export function useProjectAssetResolution() {
    return useContext(ProjectAssetResolutionContext);
}

export function resolveClientModelAsset(
    assetId: string,
    catalogAsset: Asset | null | undefined
): Asset | null {
    const resolution = useProjectAssetResolution();
    const resolved = resolveProjectAsset(
        assetId,
        resolution.mode,
        resolution.manifest,
        catalogAsset
    );
    if (resolved.source === "snapshot") {
        return resolution.modelAssets.get(assetId) ?? null;
    }
    return resolved.source === "catalog" ? resolved.asset : null;
}

export function resolveClientFloorMaterial(
    assetId: string,
    catalogMaterial: FloorMaterial | null | undefined
): FloorMaterial | null {
    const resolution = useProjectAssetResolution();
    const resolved = resolveProjectAsset(
        assetId,
        resolution.mode,
        resolution.manifest,
        catalogMaterial
    );
    if (resolved.source === "snapshot") {
        return resolution.floorMaterials.get(assetId) ?? null;
    }
    return resolved.source === "catalog" ? resolved.asset : null;
}

export function resolveClientWallMaterial(
    assetId: string,
    catalogMaterial: Material | null | undefined
): Material | null {
    const resolution = useProjectAssetResolution();
    const resolved = resolveProjectAsset(
        assetId,
        resolution.mode,
        resolution.manifest,
        catalogMaterial
    );
    if (resolved.source === "snapshot") {
        return resolution.wallMaterials.get(assetId) ?? null;
    }
    return resolved.source === "catalog" ? resolved.asset : null;
}
