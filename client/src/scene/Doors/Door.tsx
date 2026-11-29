import {
    useEffect,
    useMemo,
    useState
} from "react";

import {
    useCursor,
    useGLTF
} from "@react-three/drei";

import {
    Mesh,
    MeshPhysicalMaterial,
    MeshStandardMaterial,
    Object3D
} from "three";

import type {
    Door as DoorType
} from "../../engine/doors/DoorTypes";

import type {
    Asset
} from "../../assets/Asset";

import {
    findAsset
} from "../../assets/AssetLibrary";

import {
    getCachedDoorAsset,
    getDoorWindowAssets
} from "../../engine/build/FirebaseDoorWindowLibrary";

import {
    buildInteraction
} from "../Build/BuildInteraction";

import useEditor
    from "../../context/editor/useEditor";
import { disposeClonedMaterials } from "../disposeClonedMaterials";
import UnavailableAssetPlaceholder from "../UnavailableAssetPlaceholder";
import { resolveClientModelAsset } from "../../engine/ProjectAssetResolutionContext";


//======================================================
// PROPS
//======================================================

interface Props {

    door:
        DoorType;
}


//======================================================
// HIGHLIGHT SETTINGS
//======================================================

const HOVER_COLOR =
    "#63B8FF";

const HOVER_EMISSIVE_INTENSITY =
    0.35;


//======================================================
// HIGHLIGHT
//======================================================

function setDoorHighlight(
    object:
        Object3D,

    highlighted:
        boolean

) {

    object.traverse(

        child => {

            if (
                !(child instanceof Mesh)
            ) {

                return;
            }


            const materials =
                Array.isArray(
                    child.material
                )

                    ? child.material

                    : [
                        child.material
                    ];


            materials.forEach(

                material => {

                    const standard =
                        material as
                            | MeshStandardMaterial
                            | MeshPhysicalMaterial;


                    //--------------------------------------------------
                    // EMISSIVE
                    //--------------------------------------------------

                    if (
                        "emissive" in standard &&
                        standard.emissive
                    ) {

                        if (
                            highlighted
                        ) {

                            standard.emissive.set(
                                HOVER_COLOR
                            );

                            standard.emissiveIntensity =
                                HOVER_EMISSIVE_INTENSITY;

                        } else {

                            standard.emissive.set(
                                0x000000
                            );

                            standard.emissiveIntensity =
                                0;

                        }

                        return;
                    }


                    //--------------------------------------------------
                    // FALLBACK COLOR
                    //--------------------------------------------------

                    if (
                        "color" in material &&
                        material.color &&
                        highlighted
                    ) {

                        material.color.offsetHSL(
                            0,
                            0,
                            0.12
                        );

                    }

                }

            );

        }

    );

}



//======================================================
// DEFAULT DOOR CASING
//======================================================
//
// The casing is generated automatically around every
// door. It is NOT a Firebase asset.
//
// The door position is treated as the floor/bottom of
// the door opening, matching the editor's wall-placed
// door coordinate system.
//
// Casing is shown on both wall faces so the opening looks
// finished from either side of the wall.
//======================================================

interface DoorCasingProps {

    doorId:
        string;

    width:
        number;

    height:
        number;

    wallThickness:
        number;
}


const DOOR_CASING_WIDTH =
    0.075;

const DOOR_CASING_DEPTH =
    0.028;

const DOOR_CASING_GAP =
    0.004;

const DOOR_CASING_COLOR =
    "#E9E5DE";


function DoorCasing({

    doorId,

    width,

    height,

    wallThickness

}: DoorCasingProps) {

    const sideOffset =
        wallThickness * 0.5 +
        DOOR_CASING_DEPTH * 0.5 +
        DOOR_CASING_GAP;


    //--------------------------------------------------
    // The door does not get a bottom casing because the
    // floor/baseboard already meets the door jamb.
    //--------------------------------------------------

    const leftX =
        -(
            width * 0.5 +
            DOOR_CASING_WIDTH * 0.5
        );

    const rightX =
        width * 0.5 +
        DOOR_CASING_WIDTH * 0.5;

    const verticalY =
        height * 0.5;

    const headY =
        height +
        DOOR_CASING_WIDTH * 0.5;

    const headWidth =
        width +
        DOOR_CASING_WIDTH * 2;


    //--------------------------------------------------
    // Render one complete casing on each wall face.
    //--------------------------------------------------

    const sides = [
        -1,
        1
    ] as const;


    return (

        <group>

            {sides.map(
                side => {

                    const z =
                        side *
                        sideOffset;

                    return (

                        <group

                            key={
                                `door-casing-${doorId}-${side}`
                            }

                        >

                            {/* LEFT JAMB */}

                            <mesh

                                position={[
                                    leftX,
                                    verticalY,
                                    z
                                ]}

                                userData={{
                                    doorId
                                }}

                                castShadow

                                receiveShadow

                            >

                                <boxGeometry

                                    args={[
                                        DOOR_CASING_WIDTH,
                                        height,
                                        DOOR_CASING_DEPTH
                                    ]}

                                />

                                <meshStandardMaterial

                                    color={
                                        DOOR_CASING_COLOR
                                    }

                                    roughness={
                                        0.78
                                    }

                                    metalness={
                                        0
                                    }

                                />

                            </mesh>


                            {/* RIGHT JAMB */}

                            <mesh

                                position={[
                                    rightX,
                                    verticalY,
                                    z
                                ]}

                                userData={{
                                    doorId
                                }}

                                castShadow

                                receiveShadow

                            >

                                <boxGeometry

                                    args={[
                                        DOOR_CASING_WIDTH,
                                        height,
                                        DOOR_CASING_DEPTH
                                    ]}

                                />

                                <meshStandardMaterial

                                    color={
                                        DOOR_CASING_COLOR
                                    }

                                    roughness={
                                        0.78
                                    }

                                    metalness={
                                        0
                                    }

                                />

                            </mesh>


                            {/* HEAD / TOP CASING */}

                            <mesh

                                position={[
                                    0,
                                    headY,
                                    z
                                ]}

                                userData={{
                                    doorId
                                }}

                                castShadow

                                receiveShadow

                            >

                                <boxGeometry

                                    args={[
                                        headWidth,
                                        DOOR_CASING_WIDTH,
                                        DOOR_CASING_DEPTH
                                    ]}

                                />

                                <meshStandardMaterial

                                    color={
                                        DOOR_CASING_COLOR
                                    }

                                    roughness={
                                        0.78
                                    }

                                    metalness={
                                        0
                                    }

                                />

                            </mesh>

                        </group>
                    );
                }
            )}

        </group>

    );
}

//======================================================
// DOOR
//======================================================
//
// IMPORTANT:
//
// This component does NOT call useGLTF() directly.
//
// It first waits for a usable Asset.
//
// This prevents:
//
//     useGLTF("")
//
// which was causing:
//
//     Unexpected token '<'
//
//======================================================

export default function Door({
    door
}: Props) {

    const {
        state
    } = useEditor();


    //==================================================
    // HOVER
    //==================================================

    const [
        hovered,
        setHovered
    ] = useState(false);


    //==================================================
    // CATALOG READY
    //==================================================

    const [
        catalogReady,
        setCatalogReady
    ] = useState(false);


    //==================================================
    // LOAD DOOR / WINDOW CATALOG
    //==================================================

    useEffect(

        () => {

            let cancelled =
                false;


            getDoorWindowAssets()

                .then(

                    () => {

                        if (
                            !cancelled
                        ) {

                            setCatalogReady(
                                true
                            );

                        }

                    }

                )

                .catch(

                    error => {

                        console.error(

                            "Failed to load Firebase door/window catalog:",

                            error

                        );


                        if (
                            !cancelled
                        ) {

                            setCatalogReady(
                                true
                            );

                        }

                    }

                );


            return () => {

                cancelled =
                    true;

            };

        },

        []

    );


    //--------------------------------------------------
    // Intentionally read so the component rerenders
    // after the Firebase catalog finishes loading.
    //--------------------------------------------------

    void catalogReady;


    //==================================================
    // CURSOR
    //==================================================

    useCursor(

        hovered &&
        !state.walkthroughMode,

        'url("/cursors/hand.png") 16 16, pointer'

    );


    //==================================================
    // ASSET
    //==================================================
    //
    // Firebase asset is preferred.
    //
    // Existing local AssetLibrary remains as fallback.
    //==================================================

    const asset = resolveClientModelAsset(
        door.assetId,
        getCachedDoorAsset(door.assetId) ?? findAsset(door.assetId)
    );


    //==================================================
    // MOVING
    //==================================================

    const isMoving =
        buildInteraction.moveTarget?.type ===
            "door" &&

        buildInteraction.moveTarget.id ===
            door.id;


    if (
        isMoving
    ) {

        return null;
    }


    //==================================================
    // NO ASSET YET
    //==================================================
    //
    // Firebase catalog may still be loading.
    //==================================================

    if (!asset || typeof asset.model !== "string" || asset.model.trim() === "") {
        console.warn("Door asset no longer available:", door.assetId);
        return (
            <UnavailableAssetPlaceholder
                itemId={door.id}
                position={{
                    x: door.position.x,
                    y: door.position.y + door.height / 2,
                    z: door.position.z
                }}
                rotationY={door.rotationY}
                width={door.width}
                depth={door.depth}
                height={door.height}
            />
        );
    }


    //==================================================
    // ACTUAL GLTF MODEL
    //==================================================

    return (

        <DoorModel

            door={
                door
            }

            asset={
                asset
            }

            setHovered={
                setHovered
            }

        />

    );
}


//======================================================
// DOOR MODEL
//======================================================

interface DoorModelProps {

    door:
        DoorType;

    asset:
        Asset;

    setHovered:
        (value: boolean) => void;
}


function DoorModel({

    door,

    asset,

    setHovered

}: DoorModelProps) {

    const {
        state
    } = useEditor();


    //==================================================
    // GLTF
    //==================================================
    //
    // At this point asset.model is guaranteed to be a
    // non-empty string.
    //==================================================

    const {
        scene
    } = useGLTF(
        asset.model
    );


    //==================================================
    // CLONE MODEL
    //==================================================

    const model =
        useMemo(

            () => {

                const clone =
                    scene.clone(
                        true
                    );


                //--------------------------------------------------
                // SCALE
                //--------------------------------------------------

                const scale =
                    asset.scale ??
                    1;


                clone.scale.set(
                    scale,
                    scale,
                    scale
                );


                //--------------------------------------------------
                // TRAVERSE
                //--------------------------------------------------

                clone.traverse(

                    child => {

                        child.userData = {

                            ...child.userData,

                            doorId:
                                door.id

                        };


                        //--------------------------------------------------
                        // MESH
                        //--------------------------------------------------

                        if (
                            child instanceof Mesh
                        ) {

                            //------------------------------------------------
                            // Clone array materials
                            //------------------------------------------------

                            if (
                                Array.isArray(
                                    child.material
                                )
                            ) {

                                child.material =
                                    child.material.map(

                                        material =>
                                            material.clone()

                                    );

                            }


                            //------------------------------------------------
                            // Clone single material
                            //------------------------------------------------

                            else if (
                                child.material
                            ) {

                                child.material =
                                    child.material.clone();

                            }


                            //------------------------------------------------
                            // Shadows
                            //------------------------------------------------

                            child.castShadow =
                                true;

                            child.receiveShadow =
                                true;

                        }

                    }

                );


                return clone;

            },

            [
                scene,
                door.id,
                asset.scale
            ]

        );

    useEffect(() => {
        return () => disposeClonedMaterials(model);
    }, [model]);


    //==================================================
    // POINTER ENTER
    //==================================================

    const handlePointerEnter =
        (event: any) => {

            if (
                state.walkthroughMode
            ) {

                return;
            }


            event.stopPropagation();


            setHovered(
                true
            );


            setDoorHighlight(
                model,
                true
            );

        };


    //==================================================
    // POINTER LEAVE
    //==================================================

    const handlePointerLeave =
        (event: any) => {

            if (
                state.walkthroughMode
            ) {

                return;
            }


            event.stopPropagation();


            setHovered(
                false
            );


            setDoorHighlight(
                model,
                false
            );

        };


    //==================================================
    // ROTATION
    //==================================================

    const rotationOffsetY =
        asset.rotationOffsetY ??
        Math.PI / 2;


    const finalRotationY =
        door.rotationY +
        rotationOffsetY;


    //==================================================
    // RENDER
    //==================================================

    return (

        <group

            userData={{
                doorId:
                    door.id
            }}

            position={
                door.position
            }

            rotation={[
                0,
                finalRotationY,
                0
            ]}

            onPointerEnter={
                handlePointerEnter
            }

            onPointerLeave={
                handlePointerLeave
            }

        >

            {/*==================================================
                DEFAULT DOOR CASING
            ==================================================*/}

            <DoorCasing

                doorId={
                    door.id
                }

                width={
                    door.width
                }

                height={
                    door.height
                }

                wallThickness={
                    state.wallThickness
                }

            />


            <primitive
                object={
                    model
                }
            />

        </group>

    );

}