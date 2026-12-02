import { useEffect, useMemo, useState } from "react";
import { getDeletedProjectAssets } from "../../../../shared/deletedProjectAssets.mjs";
import type { DeletedProjectAsset } from "../../../../shared/deletedProjectAssets.mjs";
import { getAssetCatalogIds } from "../../services/assets/deletedAssets";

interface DeletedProjectAssetsResult {
    assets: DeletedProjectAsset[];
    isLoading: boolean;
}

interface CatalogState {
    key: string;
    ids: Set<string> | null;
}

export function useDeletedProjectAssets(
    projectData: unknown,
    projectId: string | undefined
): DeletedProjectAssetsResult {
    const referencedAssets = useMemo(
        () => getDeletedProjectAssets(projectData, new Set()),
        [projectData]
    );
    const assetIdsKey = JSON.stringify(referencedAssets.map(asset => asset.assetId));
    const requestKey = `${projectId ?? ""}:${assetIdsKey}`;
    const [catalogState, setCatalogState] = useState<CatalogState | null>(null);

    useEffect(() => {
        let active = true;
        const parsedIds: unknown = JSON.parse(assetIdsKey);
        if (!Array.isArray(parsedIds) || parsedIds.length === 0) return () => {
            active = false;
        };
        const referencedIds = parsedIds.filter(
            (assetId): assetId is string => typeof assetId === "string"
        );
        if (referencedIds.length !== parsedIds.length) {
            throw new Error("Project asset references are invalid.");
        }

        getAssetCatalogIds(referencedIds).then(ids => {
            if (active) setCatalogState({ key: requestKey, ids });
        }).catch(error => {
            console.error("Could not check the project asset catalog:", error);
            if (active) setCatalogState({ key: requestKey, ids: null });
        });

        return () => {
            active = false;
        };
    }, [assetIdsKey, requestKey]);

    const assets = useMemo(() => {
        if (!catalogState || catalogState.key !== requestKey || !catalogState.ids) return [];
        return getDeletedProjectAssets(projectData, catalogState.ids);
    }, [catalogState, projectData, requestKey]);

    return {
        assets,
        isLoading: referencedAssets.length > 0 &&
            (!catalogState || catalogState.key !== requestKey)
    };
}
