import {
    useEffect,
    useMemo,
    useState
} from "react";

import type {
    Material
} from "../engine/materials/MaterialTypes";

import {
    getCachedFloorMaterials,
    getDefaultFloorMaterial,
    getFloorMaterials,
    preloadFloorTexture
} from "../../../services/assets/floorsload";

import {
    solveRegions
} from "../engine/regions/RegionSolver";

import type {
    Corner
} from "../engine/walls/Corner";

import type {
    Wall
} from "../engine/walls/WallTypes";

import AdminFloor
    from "./AdminFloor";
import type { FloorPaintSeparatorMap } from "../../../../../shared/wallPaintSeparators";
import { useAdminProjectAssetResolution } from "../ProjectAssetResolutionContext";


interface AdminFloorsProps {
    floorId?: string;

    corners:
        Corner[];

    walls:
        Wall[];

    floorFinishes:
        Record<string, string>;

    floorPaintSeparators?: FloorPaintSeparatorMap;

    selectedRegionId?: string | null;

    onSelectRegion?: (regionId: string) => void;

    allowInteractionPropagation?: boolean;

    showAreaLabels?: boolean;

}


export default function AdminFloors({
    floorId,
    corners,
    walls,
    floorFinishes,
    floorPaintSeparators = {},
    selectedRegionId = null,
    onSelectRegion,
    allowInteractionPropagation = false,
    showAreaLabels = true
}: AdminFloorsProps) {

    const assetResolution = useAdminProjectAssetResolution();
    const [
        floorMaterials,
        setFloorMaterials
    ] = useState<Material[]>(() => getCachedFloorMaterials());
    const visibleFloorMaterials = useMemo(() => {
        const snapshotIds = assetResolution.mode === "live"
            ? new Set<string>()
            : new Set(assetResolution.manifest?.assets.map(asset => asset.assetId) ?? []);
        return [
            ...assetResolution.floorMaterials.values(),
            ...floorMaterials.filter(material => !snapshotIds.has(material.id))
        ];
    }, [assetResolution, floorMaterials]);


    //==================================================
    // LOAD FLOOR MATERIALS
    //==================================================

    useEffect(() => {

        let cancelled =
            false;


        async function initializeFloors() {

            try {

                //--------------------------------------------------
                // DEFAULT FLOOR FIRST
                //--------------------------------------------------

                const defaultMaterial =
                    await getDefaultFloorMaterial();


                if (cancelled) {

                    return;

                }


                //--------------------------------------------------
                // PRELOAD LOCAL DEFAULT TEXTURE
                //--------------------------------------------------

                if (
                    defaultMaterial?.texture
                ) {

                    await preloadFloorTexture(
                        defaultMaterial.texture
                    );

                }


                if (cancelled) {

                    return;

                }


                //--------------------------------------------------
                // SHOW DEFAULT MATERIAL
                //--------------------------------------------------

                if (
                    defaultMaterial
                ) {

                    setFloorMaterials([
                        defaultMaterial
                    ]);

                }


                //--------------------------------------------------
                // LOAD COMPLETE FIREBASE CATALOG
                //--------------------------------------------------

                try {

                    const materials =
                        await getFloorMaterials();


                    if (cancelled) {

                        return;

                    }


                    setFloorMaterials(
                        materials
                    );

                } catch (catalogError) {

                    console.error(
                        "Failed to load admin floor catalog:",
                        catalogError
                    );

                }

            } catch (error) {

                console.error(
                    "Failed to initialize admin floors:",
                    error
                );

            }

        }


        void initializeFloors();


        return () => {

            cancelled =
                true;

        };

    }, []);


    //==================================================
    // SOLVE ROOMS
    //==================================================

    const regions =
        useMemo(() => {

            return solveRegions(
                corners,
                walls
            ).filter(
                region => {

                    const area =
                        Math.abs(
                            region.area || 0
                        );


                    return (
                        region.corners.length >= 3 &&
                        area > 0.01
                    );

                }
            );

        }, [
            corners,
            walls
        ]);


    //==================================================
    // RENDER
    //==================================================

    return (

        <group>

            {
                regions.map(
                    region => (

                        <AdminFloor

                            key={
                                region.id
                            }

                            region={
                                region
                            }

                            floorId={
                                floorId
                            }

                            materials={visibleFloorMaterials}

                            floorFinishes={
                                floorFinishes
                            }

                            floorPaintSeparators={
                                floorPaintSeparators
                            }

                            selected={
                                region.id === selectedRegionId
                            }

                            onSelect={
                                onSelectRegion
                            }

                            allowInteractionPropagation={
                                allowInteractionPropagation
                            }

                            showAreaLabel={
                                showAreaLabels
                            }

                        />

                    )
                )
            }

        </group>

    );

}