import {
    getCachedDoorWindowAsset
} from "../../../services/assets/FirebaseDoorWindowLibrary";


import type {
    SavedDoor
} from "../ProjectTypes";

import AdminDoor
    from "./AdminDoor";
import AdminUnavailableAssetPlaceholder from "./AdminUnavailableAssetPlaceholder";
import { resolveAdminModelAsset } from "../ProjectAssetResolutionContext";


interface AdminDoorsProps {

    doors:
        SavedDoor[];

    wallThickness:
        number;

    onDoorSelect?: (doorId: string) => void;
    hiddenDoorId?: string | null;

}


export default function AdminDoors({
    doors,
    wallThickness,
    onDoorSelect,
    hiddenDoorId
}: AdminDoorsProps) {
    return (

        <group>

            {
                doors.map(
                    door => {

                        if (door.id === hiddenDoorId) return null;

                        const asset = resolveAdminModelAsset(
                            door.assetId,
                            getCachedDoorWindowAsset(door.assetId)
                        );


                        if (!asset || typeof asset.model !== "string" || !asset.model.trim()) {
                            console.warn("Admin door asset no longer available:", door.assetId);
                            return (
                                <AdminUnavailableAssetPlaceholder
                                    key={door.id}
                                    itemId={door.id}
                                    position={{
                                        ...door.position,
                                        y: door.position.y + door.height / 2
                                    }}
                                    rotationY={door.rotationY}
                                    width={door.width}
                                    depth={door.depth}
                                    height={door.height}
                                />
                            );
                        }


                        return (

                            <AdminDoor

                                key={
                                    door.id
                                }

                                door={
                                    door
                                }

                                asset={
                                    asset
                                }

                                wallThickness={
                                    wallThickness
                                }

                                onSelect={onDoorSelect}

                            />

                        );

                    }
                )
            }

        </group>

    );

}