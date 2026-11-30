import type { ProjectAssetResolutionMode } from "../../../shared/submissionAssetManifest";

export interface UnavailableAssetRemovalPermission {
    workflowType?: string;
    hasRemoveAction: boolean;
    viewOnly: boolean;
    projectLocked?: boolean;
    walkthroughMode?: boolean;
    assetResolutionMode: ProjectAssetResolutionMode;
}

export function canRemoveUnavailableAsset(
    permission: UnavailableAssetRemovalPermission
): boolean {
    return permission.hasRemoveAction &&
        permission.workflowType === "admin-managed" &&
        !permission.viewOnly &&
        !permission.projectLocked &&
        !permission.walkthroughMode &&
        permission.assetResolutionMode === "live";
}
