export interface SubmissionAssetEntry extends Record<string, unknown> {
    assetId: string;
    snapshotStoragePaths?: Record<string, string>;
}

export interface SubmissionAssetManifest {
    schemaVersion: number;
    projectId: string;
    ownerId: string;
    submissionId: string;
    assets: SubmissionAssetEntry[];
}

export interface SubmissionAssetLookup {
    assets: SubmissionAssetEntry[];
}

export type ProjectAssetResolutionMode = "live" | "submitted" | "approved";

export type ProjectAssetResolution<T> =
    | { source: "snapshot"; asset: SubmissionAssetEntry }
    | { source: "catalog"; asset: T }
    | { source: "missing"; assetId: string };

export function resolveProjectAsset<T>(
    assetId: string,
    mode: ProjectAssetResolutionMode,
    manifest: SubmissionAssetLookup | null | undefined,
    catalogAsset: T | null | undefined
): ProjectAssetResolution<T> {
    if (mode !== "live") {
        const snapshotAsset = manifest?.assets.find(asset => asset.assetId === assetId);
        if (snapshotAsset) {
            return { source: "snapshot", asset: snapshotAsset };
        }
    }

    if (catalogAsset !== null && catalogAsset !== undefined) {
        return { source: "catalog", asset: catalogAsset };
    }

    return { source: "missing", assetId };
}

export function isSubmissionAssetManifest(
    value: unknown,
    expectedProjectId?: string,
    expectedOwnerId?: string
): value is SubmissionAssetManifest {
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    const manifest = value as Partial<SubmissionAssetManifest>;
    return manifest.schemaVersion === 1 &&
        typeof manifest.projectId === "string" &&
        (!expectedProjectId || manifest.projectId === expectedProjectId) &&
        typeof manifest.ownerId === "string" &&
        (!expectedOwnerId || manifest.ownerId === expectedOwnerId) &&
        typeof manifest.submissionId === "string" &&
        Array.isArray(manifest.assets) &&
        manifest.assets.every(asset =>
            Boolean(asset) &&
            typeof asset === "object" &&
            !Array.isArray(asset) &&
            typeof asset.assetId === "string" &&
            asset.assetId.trim() !== ""
        );
}
