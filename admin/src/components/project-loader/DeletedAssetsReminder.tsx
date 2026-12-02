import { useEffect, useMemo, useState } from "react";
import { TriangleAlert } from "lucide-react";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from "@/components/ui/dialog";
import {
    formatDeletedAssetName,
    getUnacknowledgedDeletedAssets,
    readDeletedAssetAcknowledgements,
    writeDeletedAssetAcknowledgements
} from "../../../../shared/deletedProjectAssets.mjs";
import type {
    DeletedAssetMetadata,
    DeletedProjectAsset
} from "../../../../shared/deletedProjectAssets.mjs";
import { getDeletedAssetNames } from "@/services/assets/deletedAssets";

interface DeletedAssetsReminderProps {
    assets: DeletedProjectAsset[];
    projectId: string;
    userId: string | undefined;
}

interface LoadedNames {
    key: string;
    names: Map<string, DeletedAssetMetadata | null>;
}

export default function DeletedAssetsReminder({
    assets,
    projectId,
    userId
}: DeletedAssetsReminderProps) {
    const [open, setOpen] = useState(false);
    const [memoryAcknowledgements, setMemoryAcknowledgements] = useState<{
        scope: string;
        ids: string[];
    } | null>(null);
    const assetIds = useMemo(() => assets.map(asset => asset.assetId), [assets]);
    const scope = JSON.stringify([userId, projectId]);
    const nameRequestKey = `${scope}:${JSON.stringify(assetIds)}`;
    const storedAcknowledgements = useMemo(
        () => readDeletedAssetAcknowledgements(userId ?? "", projectId),
        [projectId, userId]
    );

    useEffect(() => {
        if (storedAcknowledgements.error) {
            console.warn("Could not read deleted-asset acknowledgements:", storedAcknowledgements.error);
        }
    }, [storedAcknowledgements]);

    const acknowledgedIds = [
        ...storedAcknowledgements.ids,
        ...(memoryAcknowledgements?.scope === scope ? memoryAcknowledgements.ids : [])
    ];
    const unseenAssets = getUnacknowledgedDeletedAssets(assets, acknowledgedIds);
    const [loadedNames, setLoadedNames] = useState<LoadedNames | null>(null);

    useEffect(() => {
        if (!open || assetIds.length === 0) return;
        let active = true;
        getDeletedAssetNames(assetIds).then(names => {
            if (active) setLoadedNames({ key: nameRequestKey, names });
        }).catch(error => {
            console.error("Could not load deleted-asset names:", error);
            if (active) setLoadedNames({ key: nameRequestKey, names: new Map() });
        });
        return () => {
            active = false;
        };
    }, [assetIds, nameRequestKey, open]);

    const namesLoaded = loadedNames?.key === nameRequestKey;
    const displayedNames = namesLoaded && loadedNames ? loadedNames.names : new Map();

    const openReminder = () => {
        const ids = assets.map(asset => asset.assetId);
        const nextIds = [...new Set([...acknowledgedIds, ...ids])];
        const result = writeDeletedAssetAcknowledgements(userId ?? "", projectId, nextIds);
        if (result.error) {
            console.warn("Could not save deleted-asset acknowledgements:", result.error);
        }
        setMemoryAcknowledgements({ scope, ids: nextIds });
        setOpen(true);
    };

    if (!userId || !projectId) return null;

    return (
        <>
            {unseenAssets.length > 0 && (
                <button
                    type="button"
                    aria-label="Deleted assets"
                    aria-haspopup="dialog"
                    aria-expanded={open}
                    title="Deleted assets"
                    onClick={openReminder}
                    className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-amber-300 bg-amber-50 text-amber-800 transition hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
                >
                    <TriangleAlert size={16} aria-hidden="true" />
                </button>
            )}
            <Dialog open={open} onOpenChange={setOpen}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Deleted assets</DialogTitle>
                        <DialogDescription>
                            These items were removed from the asset library and are no longer shown in this design.
                        </DialogDescription>
                    </DialogHeader>
                    <ul className="max-h-72 space-y-3 overflow-y-auto">
                        {assets.map(asset => (
                            <li
                                key={asset.assetId}
                                className="flex items-start justify-between gap-4 border-b border-border pb-2 last:border-0"
                            >
                                {namesLoaded ? (
                                    <span className="text-sm font-medium">
                                        {formatDeletedAssetName(
                                            displayedNames.get(asset.assetId),
                                            asset.category
                                        )}
                                    </span>
                                ) : (
                                    <span
                                        aria-hidden="true"
                                        className="h-4 w-40 animate-pulse rounded bg-muted"
                                    />
                                )}
                                <span className="shrink-0 text-xs text-muted-foreground">
                                    {asset.category}
                                </span>
                            </li>
                        ))}
                    </ul>
                    <DialogFooter>
                        <button
                            type="button"
                            onClick={() => setOpen(false)}
                            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
                        >
                            Close
                        </button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </>
    );
}
