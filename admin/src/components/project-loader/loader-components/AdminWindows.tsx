import {
    getCachedDoorWindowAsset
} from "../../../services/assets/FirebaseDoorWindowLibrary";

import type {
    SavedWindow
} from "../ProjectTypes";

import AdminWindow
    from "./AdminWindow";
import AdminUnavailableAssetPlaceholder from "./AdminUnavailableAssetPlaceholder";
import { resolveAdminModelAsset } from "../ProjectAssetResolutionContext";


interface AdminWindowsProps {

    windows:
        SavedWindow[];

    wallThickness:
        number;

    onWindowSelect?: (windowId: string) => void;
    hiddenWindowId?: string | null;

}


export default function AdminWindows({
    windows,
    wallThickness,
    onWindowSelect,
    hiddenWindowId
}: AdminWindowsProps) {

    return (

        <group>

            {
                windows.map(
                    window => {

                        if (window.id === hiddenWindowId) return null;

                        const asset = resolveAdminModelAsset(
                            window.assetId,
                            getCachedDoorWindowAsset(window.assetId)
                        );


                        if (!asset || typeof asset.model !== "string" || !asset.model.trim()) {
                            console.warn("Admin window asset no longer available:", window.assetId);
                            return (
                                <AdminUnavailableAssetPlaceholder
                                    key={window.id}
                                    itemId={window.id}
                                    position={window.position}
                                    rotationY={window.rotationY}
                                    width={window.width}
                                    depth={window.depth}
                                    height={window.height}
                                />
                            );
                        }


                        return (

                            <AdminWindow

                                key={
                                    window.id
                                }

                                window={
                                    window
                                }

                                asset={
                                    asset
                                }

                                wallThickness={
                                    wallThickness
                                }

                                onSelect={onWindowSelect}

                            />

                        );

                    }
                )
            }

        </group>

    );

}