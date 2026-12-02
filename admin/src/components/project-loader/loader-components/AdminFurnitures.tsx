import {
    getCachedFurnitureAsset,
    getCachedFurnitureAssets
} from "../../../services/assets/furnitureload";

import type {
    SavedFurniture
} from "../ProjectTypes";

import AdminFurniture
    from "./AdminFurniture";
import { resolveAdminModelAsset } from "../ProjectAssetResolutionContext";


//==================================================
// PROPS
//==================================================

interface AdminFurnituresProps {

    furniture:
        SavedFurniture[];
    onAssetError: (assetId: string) => void;

}


//==================================================
// ADMIN FURNITURES
//==================================================

export default function AdminFurnitures({
    furniture,
    onAssetError
}: AdminFurnituresProps) {
    const assets = getCachedFurnitureAssets();

    return (

        <group>

            {
                furniture.map(
                    item => {

                        const catalogAsset =
                            assets.find(
                                assetItem =>
                                    assetItem.id ===
                                    item.assetId
                            ) ??
                            getCachedFurnitureAsset(
                                item.assetId
                            );
                        const asset = resolveAdminModelAsset(item.assetId, catalogAsset);


                        if (!asset || typeof asset.model !== "string" || !asset.model.trim()) {
                            console.warn("Admin furniture asset no longer available:", item.assetId);
                            onAssetError(item.assetId);
                            return null;
                        }


                        return (

                            <AdminFurniture

                                key={
                                    item.id
                                }

                                furniture={
                                    item
                                }

                                asset={
                                    asset
                                }
                                onAssetError={onAssetError}
                            />

                        );

                    }
                )
            }

        </group>

    );

}