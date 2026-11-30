export function canDismissAdminUnavailableAsset(
    resolutionMode: string
): boolean {
    return resolutionMode === "live";
}

export function isAdminUnavailableAssetHidden(
    hiddenItemId: string | null,
    itemId: string
): boolean {
    return hiddenItemId === itemId;
}
