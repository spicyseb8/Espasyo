import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, MouseEvent, PointerEvent, WheelEvent } from "react";
import {
    ChevronDown,
    Maximize2,
    ZoomIn,
    ZoomOut
} from "lucide-react";
import { Vector3 } from "three";
import type { Region } from "@/components/project-loader/engine/regions/Polygon";
import { pointInPolygon } from "@/components/project-loader/engine/regions/Polygon";
import { solveRegions } from "@/components/project-loader/engine/regions/RegionSolver";
import type { Material } from "@/components/project-loader/engine/materials/MaterialTypes";
import DimensionLine from "./DimensionLine";
import {
    drawPreview,
    placeDimensionLabels,
    roomDims,
    wallDims,
    wallDragDims,
    wallHover
} from "./dimensionGeometry";
import type { Dimension } from "./dimensionGeometry";
import {
    DEFAULT_FLOOR_MATERIAL_ID,
    getCachedFloorMaterials,
    getDefaultFloorMaterial,
    getFloorMaterials,
    LOCAL_DEFAULT_FLOOR_TEXTURE
} from "@/services/assets/floorsload";
import {
    canShowRoomAreaLabel,
    formatAreaSquareMeters,
    getRoomAreaLabelPoint
} from "./roomAreaLabel";
import type { AdminStructuralTool } from "./Admintooldock";
import {
    addWallLoopToStructure,
    addWallSegmentBetweenPoints,
    getUniqueCornersById,
    getWallsAtStructureCorner,
    getHostedWallElementError,
    getWallMovementAxis,
    hasPartialPolygonOverlap,
    constrainWallMovementDelta,
    snapAxisAlignedWallDelta,
    snapPointToStructure,
    snap90Degrees,
    moveStructureWallEndpoint,
    moveStructureWallAnchored,
    splitStructureWallAtPoint
} from "./structureGeometry";
import { moveStructureWalls } from "./structureGeometry";
import type { WallEndpointSide } from "./structureGeometry";
import { createStaircaseFootprintPreview } from "./staircaseActions";
import {
    getStaircaseFootprint,
    getStaircaseFootprintRun,
    getStaircasePlanFootprints
} from "../../../../shared/staircaseGeometry.ts";
import type {
    ManagedStructure,
    StructureStaircase,
    StructureStaircaseLanding
} from "./structureTypes";
import type { StaircaseCandidate } from "./staircaseActions";
import type { Point3 } from "./structureGeometry";
import type { WallMovementAxis } from "./structureGeometry";
import type { StructureGeometryIdFactory } from "./structureGeometry";
import {
    getWallMovementError,
    getDraftGridBounds,
    screenToleranceInWorld,
    screenToWorld,
    worldToScreen,
    zoomViewportAtPoint
} from "./floorPlanViewport";
import type { FloorPlanViewport } from "./floorPlanViewport";
import type {
    StructuralValidationIssue,
    StructuralValidationResult
} from "./structuralValidation";
import "./AdminFloorPlan2D.css";

interface AdminFloorPlan2DProps {
    structure: ManagedStructure;
    regions: Region[];
    tool: AdminStructuralTool;
    selectedWallId: string | null;
    selectedRegionId: string | null;
    readOnly: boolean;
    blueprintUrl: string | null;
    blueprintLocked: boolean;
    blueprintVisible: boolean;
    blueprintOpacity: number;
    blueprintPosition: { x: number; z: number };
    blueprintRotation: number;
    blueprintWidth: number;
    blueprintAspectRatio: number;
    calibrationStep: "idle" | "first-point" | "second-point" | "enter-measurement";
    calibrationPoints: Array<{ x: number; y: number }>;
    calibrationLineEnd: { x: number; y: number } | null;
    staircaseDimensions: Pick<
        StructureStaircase,
        "width" | "totalRise" | "riserCount" | "treadDepth" | "treadThickness" | "railings" | "shape" | "turnDirection"
    >;
    validation: StructuralValidationResult;
    activeFloorId: string;
    focusedIssueId: string | null;
    selectedStairId: string | null;
    selectedLandingId: string | null;
    staircasePlacementMode: "new" | "stair" | "landing" | null;
    staircasePlacementRotationY: number;
    movingStairId: string | null;
    staircasePlacementLanding: StructureStaircaseLanding | null;
    onValidateStaircasePreview: (
        candidate: StaircaseCandidate,
        startRegionId: string | null,
        pointerRegionId: string | null,
        kind: "stair" | "landing",
        dimensions: Pick<
            StructureStaircase,
            "width" | "totalRise" | "riserCount" | "treadDepth" | "treadThickness" | "railings" | "shape" | "turnDirection"
        > | null
    ) => { severity: "valid" | "warning" | "error"; message: string };
    onToolChange: (tool: AdminStructuralTool) => void;
    onSelectWall: (wallId: string | null) => void;
    onSelectRegion: (regionId: string | null) => void;
    onCommit: (next: ManagedStructure, previous: ManagedStructure) => boolean;
    onDeleteWalls: (wallIds: string[]) => void;
    onPlaceStaircase: (
        candidate: { position: Point3; rotationY: number },
        dimensions: Pick<
            StructureStaircase,
            "width" | "totalRise" | "riserCount" | "treadDepth" | "treadThickness" | "railings" | "shape" | "turnDirection"
        >,
        regionId: string
    ) => void;
    onSelectStaircase: (stairId: string) => void;
    onSelectLanding: (landingId: string) => void;
    onMoveSelectedStaircase: () => void;
    onDeleteSelectedStaircase: () => void;
    onRotateSelectedStaircase: () => void;
    onMoveSelectedLanding: () => void;
    onStaircaseWidthChange: (width: number) => void;
    onStaircaseTreadDepthChange: (depth: number) => void;
    onStaircaseTreadThicknessChange: (thickness: number) => void;
    onNavigateValidationIssue: (issue: StructuralValidationIssue) => void;
    onUndo: () => void;
    onRedo: () => void;
    onStatus: (message: string) => void;
    onBlueprintPositionChange: (position: { x: number; z: number }) => void;
    onBlueprintRotationChange: (rotation: number) => void;
    onCalibrationPoint: (point: { x: number; y: number }) => void;
    onCalibrationMove: (point: { x: number; y: number } | null) => void;
    onCalibrationCancel: () => void;
}

interface DragState {
    pointerId: number;
    startPoint: { x: number; z: number };
    pointerStart?: { x: number; y: number };
    preview?: ManagedStructure;
    source: ManagedStructure;
    kind: "wall" | "walls" | "endpoint" | "blueprint";
    wallId?: string;
    wallIds?: string[];
    cornerId?: string;
    endpoint?: WallEndpointSide;
    movementAxis?: WallMovementAxis;
    idFactory?: StructureGeometryIdFactory;
    blueprintPosition?: { x: number; z: number };
    constraintBlocked?: boolean;
    moved: boolean;
}

function createDragIdFactory(): StructureGeometryIdFactory {
    const ids = new Map<string, string>();
    return key => {
        const existing = ids.get(key);
        if (existing) return existing;
        const id = crypto.randomUUID();
        ids.set(key, id);
        return id;
    };
}

export interface StaircasePreviewFeedback {
    severity: "valid" | "warning" | "error";
    message: string;
}

const INITIAL_VIEWPORT: FloorPlanViewport = { x: 0, z: 0, scale: 64 };
const FALLBACK_DEFAULT_FLOOR: Material = {
    id: DEFAULT_FLOOR_MATERIAL_ID,
    name: "Terrazo Tiles",
    category: "flooring",
    pricePerSquareMeter: 0,
    texture: LOCAL_DEFAULT_FLOOR_TEXTURE,
    thumbnail: LOCAL_DEFAULT_FLOOR_TEXTURE,
    color: "#ffffff",
    roughness: 0.8,
    metalness: 0
};

function samePolygon(a: Point3[], b: Array<{ x: number; y: number; z: number }>): boolean {
    return a.length === b.length && a.every(point =>
        b.some(other => Math.hypot(point.x - other.x, point.z - other.z) < 0.001)
    );
}

function getRegionBoundaryPath(region: Region): string {
    const loops = region.boundaryLoops.length > 0
        ? region.boundaryLoops
        : [{ corners: region.corners, wallIds: [] }];
    return loops
        .filter(loop => loop.corners.length >= 3)
        .map(loop => [
            `M ${loop.corners[0].x} ${loop.corners[0].z}`,
            ...loop.corners.slice(1).map(point => `L ${point.x} ${point.z}`),
            "Z"
        ].join(" "))
        .join(" ");
}

function getFloorTextureUrl(material: Material): string | null {
    const descriptor = `${material.id} ${material.name} ${material.texture ?? ""}`;
    if (/\b(wood|wooden|oak|walnut|maple|bamboo|timber)\b/i.test(descriptor)) {
        return "/floor/wood-color.png";
    }
    return material.texture?.trim() || null;
}

function encodeSvgId(value: string): string {
    return Array.from(value)
        .map(character => character.codePointAt(0)!.toString(16))
        .join("-");
}

function getStairFootprintParts(stair: StructureStaircase) {
    try {
        return { footprints: getStaircasePlanFootprints(stair), error: null as string | null };
    } catch (error) {
        const run = Number.isFinite(stair.riserCount * stair.treadDepth)
            ? Math.max(0.3, getStaircaseFootprintRun(stair))
            : 1;
        const width = Number.isFinite(stair.width) && stair.width > 0
            ? stair.width
            : 0.3;
        return {
            footprints: [{
                id: "invalid",
                corners: getStaircaseFootprint(
                    stair.position,
                    width,
                    run,
                    Number.isFinite(stair.rotationY) ? stair.rotationY : 0
                )
            }],
            error: error instanceof Error ? error.message : "Invalid staircase geometry."
        };
    }
}

export default function AdminFloorPlan2D({
    structure,
    regions,
    tool,
    selectedWallId,
    selectedRegionId,
    readOnly,
    blueprintUrl,
    blueprintLocked,
    blueprintVisible,
    blueprintOpacity,
    blueprintPosition,
    blueprintRotation,
    blueprintWidth,
    blueprintAspectRatio,
    calibrationStep,
    calibrationPoints,
    calibrationLineEnd,
    staircaseDimensions,
    validation,
    activeFloorId,
    focusedIssueId,
    selectedStairId,
    selectedLandingId,
    staircasePlacementMode,
    staircasePlacementRotationY,
    movingStairId,
    staircasePlacementLanding,
    onValidateStaircasePreview,
    onToolChange,
    onSelectWall,
    onSelectRegion,
    onCommit,
    onDeleteWalls,
    onPlaceStaircase,
    onSelectStaircase,
    onSelectLanding,
    onMoveSelectedStaircase,
    onDeleteSelectedStaircase,
    onRotateSelectedStaircase,
    onMoveSelectedLanding,
    onStaircaseWidthChange,
    onStaircaseTreadDepthChange,
    onStaircaseTreadThicknessChange,
    onNavigateValidationIssue,
    onUndo,
    onRedo,
    onStatus,
    onBlueprintPositionChange,
    onBlueprintRotationChange,
    onCalibrationPoint,
    onCalibrationMove,
    onCalibrationCancel
}: AdminFloorPlan2DProps) {
    const floorPatternPrefix = `floor-${useId().replace(/:/g, "")}`;
    const initialFocusedIssue = focusedIssueId
        ? validation.issues.find(issue =>
            issue.id === focusedIssueId && issue.floorId === activeFloorId
        ) ?? null
        : null;
    const rootRef = useRef<HTMLDivElement>(null);
    const spacePressed = useRef(false);
    const suppressClick = useRef(false);
    const didInitialFit = useRef(Boolean(initialFocusedIssue));
    const dragRef = useRef<DragState | null>(null);
    const previousTool = useRef(tool);
    const [floorMaterials, setFloorMaterials] = useState<Material[]>(() => getCachedFloorMaterials());
    const [defaultFloorMaterial, setDefaultFloorMaterial] = useState<Material | null>(
        () => getCachedFloorMaterials().find(material => material.id === DEFAULT_FLOOR_MATERIAL_ID) ??
            FALLBACK_DEFAULT_FLOOR
    );
    const [floorMaterialError, setFloorMaterialError] = useState<string | null>(null);
    const [validationExpanded, setValidationExpanded] = useState(false);
    const [snapGuides, setSnapGuides] = useState<{
        alignedX: number | null;
        alignedZ: number | null;
        wallId: string | null;
        cornerId: string | null;
    } | null>(null);
    const [viewport, setViewport] = useState<FloorPlanViewport>(() => initialFocusedIssue
        ? {
            ...INITIAL_VIEWPORT,
            x: initialFocusedIssue.location.x,
            z: initialFocusedIssue.location.z,
            scale: Math.max(INITIAL_VIEWPORT.scale, 36)
        }
        : INITIAL_VIEWPORT);
    const [size, setSize] = useState({ width: 1, height: 1 });
    const [cursorWorld, setCursorWorld] = useState<{ x: number; z: number } | null>(null);
    const [wallSelection, setWallSelection] = useState<{
        primary: string | null;
        ids: string[];
    }>(() => ({
        primary: selectedWallId,
        ids: selectedWallId ? [selectedWallId] : []
    }));
    const [selectedCornerId, setSelectedCornerId] = useState<string | null>(null);
    const [pendingWallStart, setPendingWallStart] = useState<Point3 | null>(null);
    const [wallChainStart, setWallChainStart] = useState<Point3 | null>(null);
    const [pendingRoomStart, setPendingRoomStart] = useState<Point3 | null>(null);
    const [pendingStairStart, setPendingStairStart] = useState<{
        point: Point3;
        regionId: string;
    } | null>(null);
    const [previewStructure, setPreviewStructure] = useState<ManagedStructure | null>(null);
    const [previewPoint, setPreviewPoint] = useState<Point3 | null>(null);
    const [lengthDraftState, setLengthDraftState] = useState<{ key: string; value: string } | null>(null);
    const [stairDraftState, setStairDraftState] = useState<{
        key: string;
        width: string;
        treadDepth: string;
        treadThickness: string;
    } | null>(null);

    useEffect(() => {
        const element = rootRef.current;
        if (!element) return;
        const observer = new ResizeObserver(entries => {
            const rect = entries[0]?.contentRect;
            if (rect && rect.width > 0 && rect.height > 0) {
                setSize({ width: rect.width, height: rect.height });
            }
        });
        observer.observe(element);
        return () => observer.disconnect();
    }, []);

    useEffect(() => {
        let cancelled = false;
        let defaultMaterialLoaded = false;
        let catalogLoaded = false;
        let resolvedDefaultMaterial: Material | null = null;

        const loadFloorMaterials = async () => {
            try {
                const material = await getDefaultFloorMaterial();
                if (!cancelled && material) {
                    defaultMaterialLoaded = true;
                    resolvedDefaultMaterial = material;
                    setDefaultFloorMaterial(material);
                }
            } catch (error) {
                if (!cancelled) {
                    setFloorMaterialError(error instanceof Error
                        ? error.message
                        : "The default floor material could not be loaded.");
                }
            }

            try {
                const materials = await getFloorMaterials();
                if (cancelled) return;
                catalogLoaded = true;
                setFloorMaterials(resolvedDefaultMaterial
                    ? [
                        resolvedDefaultMaterial,
                        ...materials.filter(item => item.id !== resolvedDefaultMaterial?.id)
                    ]
                    : materials);
                if (!defaultMaterialLoaded) {
                    const catalogDefault = materials.find(
                        material => material.id === DEFAULT_FLOOR_MATERIAL_ID
                    );
                    if (catalogDefault) setDefaultFloorMaterial(catalogDefault);
                }
            } catch (error) {
                if (!cancelled) {
                    setFloorMaterialError(error instanceof Error
                        ? error.message
                        : "The floor material catalog could not be loaded.");
                }
            }

            if (!cancelled && defaultMaterialLoaded && catalogLoaded) {
                setFloorMaterialError(null);
            }
        };

        void loadFloorMaterials();
        return () => {
            cancelled = true;
        };
    }, []);

    const selectedWall = structure.walls.find(wall => wall.id === selectedWallId) ?? null;
    const selectedStair = structure.stairs.find(stair => stair.id === selectedStairId) ?? null;
    const selectedLanding = structure.stairLandings.find(landing => landing.id === selectedLandingId) ?? null;
    const floorMaterialById = useMemo(
        () => new Map(floorMaterials.map(material => [material.id, material])),
        [floorMaterials]
    );
    const displayRegions = useMemo(() => {
        if (!previewStructure) return regions;
        const corners = previewStructure.corners.map(corner => ({
            id: corner.id,
            position: new Vector3(
                corner.position.x,
                corner.position.y,
                corner.position.z
            )
        }));
        const walls = previewStructure.walls.map(wall => ({
            id: wall.id,
            start: {
                id: wall.start.id,
                position: new Vector3(
                    wall.start.position.x,
                    wall.start.position.y,
                    wall.start.position.z
                )
            },
            end: {
                id: wall.end.id,
                position: new Vector3(
                    wall.end.position.x,
                    wall.end.position.y,
                    wall.end.position.z
                )
            }
        }));
        const getBoundaryKey = (region: Region) => [...new Set(
            region.boundaryLoops.flatMap(loop => loop.wallIds)
        )].sort().join("|");
        const originalRegions = new Map(
            regions.map(region => [getBoundaryKey(region), region])
        );
        const retainedIds = new Set<string>();
        return solveRegions(corners, walls)
            .filter(region =>
                region.corners.length >= 3 && Math.abs(region.area || 0) > 0.01
            )
            .map(region => {
                const original = originalRegions.get(getBoundaryKey(region));
                if (!original || retainedIds.has(original.id)) return region;
                retainedIds.add(original.id);
                return { ...region, id: original.id };
            });
    }, [previewStructure, regions]);
    const floorSurfaceAppearances = useMemo(() => displayRegions.map(region => {
        const assignedMaterialId = structure.floorFinishes?.[region.id];
        const assignedMaterial = assignedMaterialId
            ? floorMaterialById.get(assignedMaterialId) ?? null
            : null;
        const material = assignedMaterial ??
            (assignedMaterialId
                ? null
                : defaultFloorMaterial ?? floorMaterialById.get(DEFAULT_FLOOR_MATERIAL_ID) ??
                    FALLBACK_DEFAULT_FLOOR);
        const textureUrl = material ? getFloorTextureUrl(material) : null;
        const validDimension = (value: number | undefined, fallback: number) =>
            typeof value === "number" && Number.isFinite(value) && value > 0
                ? value
                : fallback;

        return {
            region,
            materialName: material?.name ?? "Unavailable floor finish",
            patternId: `${floorPatternPrefix}-${encodeSvgId(region.id)}`,
            textureUrl,
            fill: material?.color ?? (assignedMaterialId ? "#d7dce2" : "#dbeafe"),
            patternWidth: validDimension(material?.width, 1),
            patternHeight: validDimension(material?.length, 1),
            isAssigned: Boolean(assignedMaterialId),
            labelPoint: getRoomAreaLabelPoint(region),
            areaLabel: formatAreaSquareMeters(Math.abs(region.area)) ?? "Area unavailable"
        };
    }), [
        defaultFloorMaterial,
        floorMaterialById,
        floorPatternPrefix,
        displayRegions,
        structure.floorFinishes
    ]);
    const selectedWallIds = useMemo(() => selectedWallId
        ? wallSelection.primary === selectedWallId
            ? wallSelection.ids
            : [selectedWallId]
        : wallSelection.primary === null
            ? wallSelection.ids
            : [], [selectedWallId, wallSelection]);
    const wallHoverPreview = useMemo(() => {
        if (!previewPoint || (tool !== "wall" && tool !== "split")) return null;
        return wallHover(
            structure.walls,
            { x: previewPoint.x, z: previewPoint.z },
            screenToleranceInWorld(10, viewport.scale)
        );
    }, [previewPoint, structure.walls, tool, viewport.scale]);
    const selectedDimensions = useMemo<Dimension[]>(() => {
        const walls = previewStructure?.walls ?? structure.walls;
        const thickness = structure.wallThickness;
        const dimensions = previewStructure && selectedWallIds.length === 1
            ? wallDragDims(
                structure.walls,
                walls,
                selectedWallIds[0],
                thickness
            )
            : selectedWallIds.flatMap(wallId => {
                const wall = walls.find(item => item.id === wallId);
                return wall ? wallDims(wall, thickness) : [];
            });
        const selectedSourceRegion = regions.find(region => region.id === selectedRegionId);
        const selectedRegion = selectedSourceRegion
            ? displayRegions.find(region => region.id === selectedRegionId) ??
                (() => {
                    const sourceWallIds = new Set(
                        selectedSourceRegion.boundaryLoops.flatMap(loop => loop.wallIds)
                    );
                    const sourceCenter = selectedSourceRegion.corners.reduce(
                        (center, point) => ({
                            x: center.x + point.x / selectedSourceRegion.corners.length,
                            z: center.z + point.z / selectedSourceRegion.corners.length
                        }),
                        { x: 0, z: 0 }
                    );
                    return displayRegions
                        .map(region => {
                            const candidateWallIds = new Set(
                                region.boundaryLoops.flatMap(loop => loop.wallIds)
                            );
                            const sharedCount = [...sourceWallIds]
                                .filter(id => candidateWallIds.has(id)).length;
                            const unionCount = new Set([...sourceWallIds, ...candidateWallIds]).size;
                            const center = region.corners.reduce(
                                (result, point) => ({
                                    x: result.x + point.x / region.corners.length,
                                    z: result.z + point.z / region.corners.length
                                }),
                                { x: 0, z: 0 }
                            );
                            return {
                                region,
                                score: unionCount > 0 ? sharedCount / unionCount : 0,
                                centerDistance: Math.hypot(
                                    center.x - sourceCenter.x,
                                    center.z - sourceCenter.z
                                )
                            };
                        })
                        .filter(candidate => candidate.score > 0)
                        .sort((a, b) =>
                            b.score - a.score || a.centerDistance - b.centerDistance
                        )[0]?.region;
                })()
            : undefined;
        if (selectedRegion) {
            dimensions.push(...roomDims(
                selectedRegion,
                displayRegions,
                walls,
                structure.wallThickness
            ));
        }
        return dimensions;
    }, [
        previewStructure,
        displayRegions,
        selectedRegionId,
        selectedWallIds,
        regions,
        structure.wallThickness,
        structure.walls
    ]);
    const liveDimensions = useMemo(
        () => {
            if (tool === "wall") {
                if (wallHoverPreview) return wallHoverPreview.dimensions;
                return pendingWallStart && previewPoint
                    ? drawPreview(pendingWallStart, previewPoint)
                    : [];
            }
            if (tool === "split") return wallHoverPreview?.dimensions ?? [];
            return [];
        },
        [pendingWallStart, previewPoint, tool, wallHoverPreview]
    );
    const activeDimensions = tool === "wall" || tool === "split"
        ? liveDimensions
        : selectedDimensions;
    const placedDimensions = useMemo(
        () => placeDimensionLabels(activeDimensions, viewport, size.width, size.height),
        [activeDimensions, size.height, size.width, viewport]
    );
    const selectedWallKey = selectedWall
        ? JSON.stringify([
            selectedWall.id,
            selectedWall.start.position.x,
            selectedWall.start.position.z,
            selectedWall.end.position.x,
            selectedWall.end.position.z
        ])
        : "";
    const lengthDraft = lengthDraftState?.key === selectedWallKey
        ? lengthDraftState.value
        : selectedWall
            ? measureWall(selectedWall).toFixed(2)
            : "";
    const setLengthDraft = (value: string) => {
        setLengthDraftState({ key: selectedWallKey, value });
    };
    const selectedStairDraftKey = selectedStair
        ? JSON.stringify([
            selectedStair.id,
            selectedStair.width,
            selectedStair.treadDepth,
            selectedStair.treadThickness
        ])
        : "";
    const stairDrafts = stairDraftState?.key === selectedStairDraftKey
        ? stairDraftState
        : {
            key: selectedStairDraftKey,
            width: selectedStair?.width.toFixed(2) ?? "",
            treadDepth: selectedStair?.treadDepth.toFixed(2) ?? "",
            treadThickness: selectedStair
                ? (selectedStair.treadThickness ?? 0.04).toFixed(2)
                : ""
        };
    const setStairDraft = (
        field: "width" | "treadDepth" | "treadThickness",
        value: string
    ) => {
        setStairDraftState({ ...stairDrafts, [field]: value });
    };
    const drawnWalls = previewStructure?.walls ?? structure.walls;
    const screenToSvgWorld = useCallback((clientX: number, clientY: number) => {
        const rect = rootRef.current?.getBoundingClientRect();
        if (!rect || rect.width <= 0 || rect.height <= 0) return null;
        return screenToWorld(
            { x: clientX - rect.left, y: clientY - rect.top },
            viewport,
            rect.width,
            rect.height
        );
    }, [viewport]);

    const fitToContent = useCallback(() => {
        const points = structure.walls.flatMap(wall => [wall.start.position, wall.end.position]);
        if (points.length === 0) {
            setViewport({ ...INITIAL_VIEWPORT, x: 0, z: 0 });
            return;
        }
        const minX = Math.min(...points.map(point => point.x));
        const maxX = Math.max(...points.map(point => point.x));
        const minZ = Math.min(...points.map(point => point.z));
        const maxZ = Math.max(...points.map(point => point.z));
        const rangeX = Math.max(2, maxX - minX + 2);
        const rangeZ = Math.max(2, maxZ - minZ + 2);
        const scale = Math.max(12, Math.min(180,
            Math.min((size.width - 96) / rangeX, (size.height - 96) / rangeZ)
        ));
        setViewport({
            x: (minX + maxX) / 2,
            z: (minZ + maxZ) / 2,
            scale
        });
    }, [size.height, size.width, structure.walls]);

    const updateWallSelection = (wallIds: string[], primaryId = wallIds[0] ?? null) => {
        const ids = [...new Set(wallIds)];
        const primary = primaryId && ids.includes(primaryId)
            ? primaryId
            : ids[0] ?? null;
        setWallSelection({ primary, ids });
        onSelectWall(primary);
    };

    const focusIssueGeometry = (issue: StructuralValidationIssue) => {
        setViewport(current => ({
            ...current,
            x: issue.location.x,
            z: issue.location.z,
            scale: Math.max(current.scale, 36)
        }));
        const issueWallIds = new Set(issue.wallIds);
        const issueCornerIds = new Set(issue.cornerIds);
        const relatedWallIds = structure.walls
            .filter(wall =>
                issueWallIds.has(wall.id) ||
                issueCornerIds.has(wall.start.id) ||
                issueCornerIds.has(wall.end.id)
            )
            .map(wall => wall.id);
        if (relatedWallIds.length > 0) {
            updateWallSelection(relatedWallIds);
            return;
        }
        const stairId = issue.stairIds.find(id =>
            structure.stairs.some(stair => stair.id === id)
        );
        if (stairId) {
            onSelectStaircase(stairId);
            return;
        }
        const landing = structure.stairLandings.find(item =>
            issue.stairIds.includes(item.stairId)
        );
        if (landing) onSelectLanding(landing.id);
    };

    useEffect(() => {
        if (didInitialFit.current || structure.walls.length === 0 || size.width <= 1 || size.height <= 1) return;
        didInitialFit.current = true;
        fitToContent();
    }, [fitToContent, size.height, size.width, structure.walls.length]);

    useEffect(() => {
        if (previousTool.current === tool) return;
        previousTool.current = tool;
        setPendingWallStart(null);
        setWallChainStart(null);
        setPendingRoomStart(null);
        setPendingStairStart(null);
        setPreviewPoint(null);
        setSnapGuides(null);
        setSelectedCornerId(null);
    }, [tool]);

    const regionAt = useCallback((point: { x: number; z: number }) => regions.find(region =>
        region.corners.length >= 3 &&
        region.boundaryLoops.length > 0 &&
        pointInPolygon(new Vector3(point.x, 0, point.z), region.corners) &&
        !region.boundaryLoops.slice(1).some(loop =>
            pointInPolygon(new Vector3(point.x, 0, point.z), loop.corners)
        )
    ) ?? null, [regions]);

    const previewStair = useMemo(() => {
        if (!pendingStairStart || !previewPoint) return null;
        const preview = createStaircaseFootprintPreview(
            pendingStairStart.point,
            previewPoint,
            structure.wallHeight,
            staircaseDimensions.treadDepth,
            staircaseDimensions.riserCount
        );
        return {
            ...preview,
            dimensions: {
                ...preview.dimensions,
                treadThickness: staircaseDimensions.treadThickness,
                railings: staircaseDimensions.railings,
                shape: staircaseDimensions.shape,
                turnDirection: staircaseDimensions.turnDirection
            }
        };
    }, [
        pendingStairStart,
        previewPoint,
        staircaseDimensions.railings,
        staircaseDimensions.riserCount,
        staircaseDimensions.shape,
        staircaseDimensions.treadDepth,
        staircaseDimensions.treadThickness,
        staircaseDimensions.turnDirection,
        structure.wallHeight
    ]);

    const staircasePreviewFeedback = useMemo(() => {
        if (
            staircasePlacementMode === "landing" &&
            cursorWorld &&
            staircasePlacementLanding
        ) {
            const regionId = regionAt(cursorWorld)?.id ?? null;
            const candidate = {
                position: { x: cursorWorld.x, y: 0, z: cursorWorld.z },
                rotationY: staircasePlacementRotationY
            };
            return onValidateStaircasePreview(
                candidate,
                regionId,
                regionId,
                "landing",
                null
            );
        }
        if (!previewStair || !pendingStairStart || !previewPoint) return null;
        return onValidateStaircasePreview(
            previewStair.candidate,
            pendingStairStart.regionId,
            regionAt(previewPoint)?.id ?? null,
            "stair",
            previewStair.dimensions
        );
    }, [
        cursorWorld,
        onValidateStaircasePreview,
        pendingStairStart,
        previewPoint,
        previewStair,
        regionAt,
        staircasePlacementLanding,
        staircasePlacementMode,
        staircasePlacementRotationY
    ]);

    const getSnappedPoint = (
        rawPoint: { x: number; z: number },
        includeWallProjection: boolean,
        alignmentStart: Point3 | null = null
    ) => {
        const tolerance = screenToleranceInWorld(10, viewport.scale);
        const result = snapPointToStructure(
            { x: rawPoint.x, y: 0, z: rawPoint.z },
            structure,
            tolerance,
            includeWallProjection
        );
        let point = result.point;
        let alignedX = result.alignedX;
        let alignedZ = result.alignedZ;

        if (alignmentStart && !result.cornerId && !result.wallId) {
            const orthogonal = snap90Degrees(alignmentStart, point, tolerance);
            if (Math.abs(orthogonal.x - point.x) > 0.001) alignedX = alignmentStart.x;
            if (Math.abs(orthogonal.z - point.z) > 0.001) alignedZ = alignmentStart.z;
            point = orthogonal;
        }

        return {
            ...result,
            point,
            alignedX,
            alignedZ
        };
    };

    const cancelActiveDrag = () => {
        const drag = dragRef.current;
        if (!drag) return false;
        dragRef.current = null;
        if (drag.kind === "blueprint" && drag.blueprintPosition) {
            onBlueprintPositionChange(drag.blueprintPosition);
        }
        setPreviewStructure(null);
        if (drag.moved) {
            suppressClick.current = true;
            setTimeout(() => { suppressClick.current = false; }, 0);
        }
        onStatus("Drag cancelled.");
        return true;
    };

    const cancelDrawing = () => {
        if (cancelActiveDrag()) return;
        if (selectedCornerId) {
            setSelectedCornerId(null);
            return;
        }
        if (calibrationStep !== "idle") {
            onCalibrationCancel();
            return;
        }
        setPendingWallStart(null);
        setWallChainStart(null);
        setPendingRoomStart(null);
        setPendingStairStart(null);
        setPreviewPoint(null);
        setSnapGuides(null);
        onToolChange("select");
        onStatus("Drawing cancelled.");
    };

    const addRoom = (start: Point3, end: Point3) => {
        const minX = Math.min(start.x, end.x);
        const maxX = Math.max(start.x, end.x);
        const minZ = Math.min(start.z, end.z);
        const maxZ = Math.max(start.z, end.z);
        const roomWidth = maxX - minX;
        const roomLength = maxZ - minZ;
        if (roomWidth <= 0.001 || roomLength <= 0.001 || roomWidth * roomLength <= 0.01) {
            onStatus("Room boundaries must enclose more than 0.01 m².");
            return;
        }
        const polygon: Point3[] = [
            { x: minX, y: 0, z: minZ },
            { x: maxX, y: 0, z: minZ },
            { x: maxX, y: 0, z: maxZ },
            { x: minX, y: 0, z: maxZ }
        ];
        if (regions.some(region => {
            const existing = region.corners.map(corner => ({ x: corner.x, y: 0, z: corner.z }));
            return samePolygon(polygon, existing) || hasPartialPolygonOverlap(polygon, existing);
        })) {
            onStatus("This room duplicates or overlaps an existing room.");
            return;
        }

        const next = addWallLoopToStructure(structure, polygon);
        if (next !== structure && onCommit(next, structure)) {
            onStatus("Room created.");
        }
    };

    const handleDrawClick = (point: { x: number; z: number }) => {
        if (readOnly) return;
        if (calibrationStep !== "idle") {
            onCalibrationPoint({ x: point.x, y: point.z });
            return;
        }
        if (tool === "split") {
            const preview = wallHoverPreview ?? wallHover(
                structure.walls,
                { x: point.x, z: point.z },
                screenToleranceInWorld(10, viewport.scale)
            );
            if (!preview) {
                onStatus("Hover near the middle of a wall to split it.");
                return;
            }
            const result = splitStructureWallAtPoint(
                structure,
                preview.wallId,
                { x: preview.point.x, y: 0, z: preview.point.z }
            );
            if (!result) {
                onStatus("Move the split point farther from the wall endpoints.");
                return;
            }
            const hostedElementError = getHostedWallElementError(result.structure);
            if (hostedElementError) {
                onStatus(`Cannot split this wall because ${hostedElementError}`);
                return;
            }
            if (onCommit(result.structure, structure)) {
                updateWallSelection([result.firstWallId], result.firstWallId);
                onStatus("Wall split.");
            }
            return;
        }
        if (tool === "wall") {
            const snap = getSnappedPoint(point, true, pendingWallStart);
            const snapped = snap.point;
            if (pendingWallStart) {
                if (Math.hypot(
                    snapped.x - pendingWallStart.x,
                    snapped.z - pendingWallStart.z
                ) <= 0.001) return;
                const duplicate = structure.walls.some(wall =>
                    (
                        Math.hypot(wall.start.position.x - pendingWallStart.x, wall.start.position.z - pendingWallStart.z) <= 0.001 &&
                        Math.hypot(wall.end.position.x - snapped.x, wall.end.position.z - snapped.z) <= 0.001
                    ) || (
                        Math.hypot(wall.end.position.x - pendingWallStart.x, wall.end.position.z - pendingWallStart.z) <= 0.001 &&
                        Math.hypot(wall.start.position.x - snapped.x, wall.start.position.z - snapped.z) <= 0.001
                    )
                );
                if (duplicate) {
                    onStatus("A wall already connects those endpoints.");
                    setPendingWallStart(snapped);
                    return;
                }
                const next = addWallSegmentBetweenPoints(
                    structure,
                    pendingWallStart,
                    snapped
                );
                if (next === structure) {
                    onStatus("This wall segment is too short to create.");
                    return;
                }
                if (onCommit(next, structure)) {
                    if (wallChainStart &&
                        Math.hypot(snapped.x - wallChainStart.x, snapped.z - wallChainStart.z) <= 0.001) {
                        setPendingWallStart(null);
                        setWallChainStart(null);
                        onStatus("Closed wall boundary created.");
                    } else {
                        setPendingWallStart(snapped);
                        onStatus("Wall segment added.");
                    }
                }
                return;
            }
            setPendingWallStart(snapped);
            setWallChainStart(snapped);
            onStatus("Choose the next wall point. Click the starting point to finish the boundary.");
            return;
        }
        if (tool === "room") {
            const snapped = getSnappedPoint(point, true).point;
            if (!pendingRoomStart) {
                setPendingRoomStart(snapped);
                return;
            }
            addRoom(pendingRoomStart, snapped);
            setPendingRoomStart(null);
            setPreviewPoint(null);
            return;
        }
        if (tool === "staircase") {
            const snapped = getSnappedPoint(point, false).point;
            const region = regionAt(snapped);
            if (!region) {
                onStatus("Choose a point inside an enclosed room for the staircase.");
                return;
            }
            if (staircasePlacementMode === "landing") {
                onPlaceStaircase({
                    position: { x: snapped.x, y: 0, z: snapped.z },
                    rotationY: staircasePlacementRotationY
                }, staircaseDimensions, region.id);
                return;
            }
            if (!pendingStairStart) {
                setPendingStairStart({ point: snapped, regionId: region.id });
                onStatus("Choose the opposite staircase corner in the same room.");
                return;
            }
            if (region.id !== pendingStairStart.regionId) {
                onStatus("The staircase footprint must stay within the same room.");
                return;
            }
            const footprint = createStaircaseFootprintPreview(
                pendingStairStart.point,
                snapped,
                structure.wallHeight,
                staircaseDimensions.treadDepth,
                staircaseDimensions.riserCount
            );
            onPlaceStaircase(
                footprint.candidate,
                {
                    ...footprint.dimensions,
                    totalRise: structure.wallHeight,
                    treadThickness: staircaseDimensions.treadThickness,
                    railings: staircaseDimensions.railings,
                    shape: staircaseDimensions.shape,
                    turnDirection: staircaseDimensions.turnDirection
                },
                region.id
            );
            setPendingStairStart(null);
            setPreviewPoint(null);
        }
    };

    const beginDrag = (event: PointerEvent<SVGSVGElement>, target: Element) => {
        if (
            readOnly ||
            tool !== "select" ||
            calibrationStep !== "idle" ||
            event.button !== 0 ||
            spacePressed.current
        ) return false;
        const point = screenToSvgWorld(event.clientX, event.clientY);
        if (!point) return false;
        const startEndpointDrag = (
            wall: typeof structure.walls[number],
            cornerId: string,
            endpoint: WallEndpointSide
        ) => {
            setSelectedCornerId(cornerId);
            const wallIds = selectedWallIds.includes(wall.id)
                ? selectedWallIds
                : [wall.id];
            updateWallSelection(wallIds, wall.id);
            onSelectRegion(null);
            dragRef.current = {
                pointerId: event.pointerId,
                startPoint: point,
                pointerStart: { x: event.clientX, y: event.clientY },
                source: structure,
                kind: "endpoint",
                wallId: wall.id,
                cornerId,
                endpoint,
                idFactory: createDragIdFactory(),
                moved: false
            };
            event.currentTarget.setPointerCapture(event.pointerId);
            event.preventDefault();
            return true;
        };
        const stairId = target.closest("[data-stair-id]")?.getAttribute("data-stair-id");
        if (stairId) {
            onSelectStaircase(stairId);
            event.preventDefault();
            return true;
        }
        const landingId = target.closest("[data-landing-id]")?.getAttribute("data-landing-id");
        if (landingId) {
            onSelectLanding(landingId);
            event.preventDefault();
            return true;
        }
        const endpointWallId = target.closest("[data-endpoint-wall-id]")?.getAttribute("data-endpoint-wall-id");
        const endpointCornerId = target.closest("[data-endpoint-corner-id]")?.getAttribute("data-endpoint-corner-id");
        if (endpointWallId && endpointCornerId) {
            const wall = structure.walls.find(item => item.id === endpointWallId);
            const endpoint = wall?.start.id === endpointCornerId
                ? "start"
                : wall?.end.id === endpointCornerId
                    ? "end"
                    : null;
            if (!wall || !endpoint) return false;
            return startEndpointDrag(wall, endpointCornerId, endpoint);
        }
        const cornerId = target.closest("[data-corner-id]")?.getAttribute("data-corner-id");
        if (cornerId) {
            const corner = structure.walls.flatMap(wall => [wall.start, wall.end])
                .find(item => item.id === cornerId);
            if (!corner) return false;
            const connectedWallIds = new Set(
                getWallsAtStructureCorner(structure, cornerId).map(wall => wall.id)
            );
            const preferredWall = selectedWallId && connectedWallIds.has(selectedWallId)
                ? structure.walls.find(wall => wall.id === selectedWallId)
                : null;
            const selectedConnectedWalls = selectedWallIds
                .filter(wallId => connectedWallIds.has(wallId))
                .map(wallId => structure.walls.find(wall => wall.id === wallId))
                .filter((wall): wall is typeof structure.walls[number] => Boolean(wall));
            const selectedWall = preferredWall ??
                (selectedConnectedWalls.length === 1 ? selectedConnectedWalls[0] : null);
            if (selectedWall) {
                const endpoint: WallEndpointSide = selectedWall.start.id === cornerId
                    ? "start"
                    : "end";
                return startEndpointDrag(selectedWall, cornerId, endpoint);
            }
            setSelectedCornerId(cornerId);
            if (selectedConnectedWalls.length === 0) updateWallSelection([]);
            onSelectRegion(null);
            event.preventDefault();
            return true;
        }

        const wallId = target.closest("[data-wall-id]")?.getAttribute("data-wall-id");
        if (!wallId) return false;
        setSelectedCornerId(null);
        const draggedWall = structure.walls.find(wall => wall.id === wallId);
        if (!draggedWall) return false;
        const alreadySelected = selectedWallIds.includes(wallId) || selectedWallId === wallId;
        const selected = event.shiftKey
            ? selectedWallIds.includes(wallId)
                ? selectedWallIds.filter(id => id !== wallId)
                : [...selectedWallIds, wallId]
            : selectedWallIds.includes(wallId)
                ? selectedWallIds
                : [wallId];
        const primaryWallId = event.shiftKey || selected.length > 1
            ? selectedWallId && selected.includes(selectedWallId)
                ? selectedWallId
                : selected[0] ?? null
            : wallId;
        updateWallSelection(selected, primaryWallId);
        setPendingWallStart(null);
        setWallChainStart(null);
        if (event.shiftKey) {
            event.currentTarget.focus();
            event.preventDefault();
            return true;
        }
        if (!alreadySelected) {
            event.currentTarget.focus();
            event.preventDefault();
            return true;
        }
        if (selected.length > 1) {
            dragRef.current = {
                pointerId: event.pointerId,
                startPoint: point,
                pointerStart: { x: event.clientX, y: event.clientY },
                source: structure,
                kind: "walls",
                wallIds: selected,
                moved: false
            };
        } else {
            dragRef.current = {
                pointerId: event.pointerId,
                startPoint: point,
                pointerStart: { x: event.clientX, y: event.clientY },
                source: structure,
                kind: "wall",
                wallId,
                movementAxis: getWallMovementAxis(draggedWall),
                idFactory: createDragIdFactory(),
                moved: false
            };
        }
        event.currentTarget.setPointerCapture(event.pointerId);
        event.preventDefault();
        return true;
    };

    const handlePointerDown = (event: PointerEvent<SVGSVGElement>) => {
        event.currentTarget.focus();
        const target = event.target instanceof Element ? event.target : null;
        if (target && beginDrag(event, target)) return;
        if (
            target?.closest("[data-blueprint]") &&
            !blueprintLocked &&
            calibrationStep === "idle" &&
            event.button === 0
        ) {
            const point = screenToSvgWorld(event.clientX, event.clientY);
            if (point) {
                dragRef.current = {
                    pointerId: event.pointerId,
                    startPoint: point,
                    source: structure,
                    kind: "blueprint",
                    blueprintPosition: { ...blueprintPosition },
                    moved: false
                };
                event.currentTarget.setPointerCapture(event.pointerId);
                event.preventDefault();
                return;
            }
        }
        if (event.button === 1 || event.button === 2 || spacePressed.current) {
            dragRef.current = {
                pointerId: event.pointerId,
                startPoint: { x: event.clientX, z: event.clientY },
                source: structure,
                kind: "walls",
                wallIds: [],
                moved: false
            };
            event.currentTarget.setPointerCapture(event.pointerId);
            event.preventDefault();
        }
    };

    const handlePointerMove = (event: PointerEvent<SVGSVGElement>) => {
        const rawPoint = screenToSvgWorld(event.clientX, event.clientY);
        if (!rawPoint) return;
        const draftSnap = calibrationStep === "idle" && tool !== "select"
            ? getSnappedPoint(
                rawPoint,
                tool === "wall" || tool === "room" || tool === "split",
                tool === "wall" ? pendingWallStart : null
            )
            : null;
        const point = draftSnap?.point ?? { ...rawPoint, y: 0 };
        setSnapGuides(draftSnap ? {
            alignedX: draftSnap.alignedX,
            alignedZ: draftSnap.alignedZ,
            wallId: draftSnap.wallId,
            cornerId: draftSnap.cornerId
        } : null);
        setCursorWorld(point);
        setPreviewPoint(point);
        if (calibrationStep === "second-point") {
            onCalibrationMove({ x: point.x, y: point.z });
        }
        const drag = dragRef.current;
        if (!drag || drag.pointerId !== event.pointerId) return;
        if (drag.kind === "blueprint" && drag.blueprintPosition) {
            const start = drag.startPoint;
            onBlueprintPositionChange({
                x: drag.blueprintPosition.x + rawPoint.x - start.x,
                z: drag.blueprintPosition.z + rawPoint.z - start.z
            });
            drag.moved = true;
            return;
        }
        if (
            drag.pointerStart &&
            !drag.moved &&
            Math.hypot(
                event.clientX - drag.pointerStart.x,
                event.clientY - drag.pointerStart.y
            ) < 3
        ) return;
        if (drag.wallIds?.length === 0 && drag.startPoint.x === event.clientX && drag.startPoint.z === event.clientY) return;
        const isPan = drag.kind === "walls" && drag.wallIds?.length === 0;
        if (isPan) {
            const dx = (event.clientX - drag.startPoint.x) / viewport.scale;
            const dz = -(event.clientY - drag.startPoint.z) / viewport.scale;
            setViewport(current => ({
                ...current,
                x: current.x - dx,
                z: current.z - dz
            }));
            drag.startPoint = { x: event.clientX, z: event.clientY };
            drag.moved = true;
            return;
        }
        let delta = {
            x: point.x - drag.startPoint.x,
            z: point.z - drag.startPoint.z
        };
        if (drag.kind === "wall" && drag.movementAxis) {
            delta = constrainWallMovementDelta(delta, drag.movementAxis);
            delta = snapAxisAlignedWallDelta(
                drag.source,
                drag.wallId ?? "",
                delta,
                drag.movementAxis,
                screenToleranceInWorld(10, viewport.scale)
            );
        }
        if (Math.hypot(delta.x, delta.z) <= 0.001) {
            drag.moved = false;
            drag.constraintBlocked = false;
            drag.preview = undefined;
            setPreviewStructure(null);
            return;
        }
        const next = drag.kind === "endpoint"
            ? (() => {
                const wall = drag.source.walls.find(item => item.id === drag.wallId);
                const endpoint = wall && drag.endpoint
                    ? wall[drag.endpoint]
                    : null;
                if (!wall || !endpoint || !drag.endpoint) return drag.source;
                const requestedPosition = {
                    ...endpoint.position,
                    x: endpoint.position.x + delta.x,
                    z: endpoint.position.z + delta.z
                };
                const snap = snapPointToStructure(
                    requestedPosition,
                    drag.source,
                    screenToleranceInWorld(10, viewport.scale),
                    true
                );
                const ownEndpointIsUnshared = snap.cornerId === endpoint.id &&
                    getWallsAtStructureCorner(drag.source, endpoint.id)
                        .every(attached => attached.id === wall.id);
                setSnapGuides(ownEndpointIsUnshared ? null : {
                    alignedX: snap.alignedX,
                    alignedZ: snap.alignedZ,
                    wallId: snap.wallId,
                    cornerId: snap.cornerId
                });
                return moveStructureWallEndpoint(
                    drag.source,
                    wall.id,
                    drag.endpoint,
                    ownEndpointIsUnshared ? requestedPosition : snap.point,
                    drag.idFactory
                );
            })()
            : drag.kind === "walls"
                ? moveStructureWalls(drag.source, drag.wallIds ?? [], delta)
                : moveStructureWallAnchored(
                    drag.source,
                    drag.wallId ?? "",
                    delta,
                    drag.idFactory
                );
        if ((drag.kind === "wall" || drag.kind === "endpoint") && next === drag.source) {
            drag.moved = false;
            drag.constraintBlocked = true;
            drag.preview = undefined;
            setPreviewStructure(null);
            return;
        }
        drag.constraintBlocked = false;
        drag.moved = true;
        drag.preview = next;
        setPreviewStructure(next);
    };

    const handlePointerUp = (event: PointerEvent<SVGSVGElement>) => {
        const drag = dragRef.current;
        if (!drag || drag.pointerId !== event.pointerId) return;
        dragRef.current = null;
        if (drag.kind === "blueprint") {
            if (drag.moved) {
                suppressClick.current = true;
                setTimeout(() => { suppressClick.current = false; }, 0);
            }
            return;
        }
        if (drag.moved && drag.kind !== "walls" || (drag.moved && (drag.wallIds?.length ?? 0) > 0)) {
            const next = drag.preview ?? previewStructure;
            if (next) {
                const error = getWallMovementError(drag.source.walls, next.walls) ??
                    (!getHostedWallElementError(drag.source)
                        ? getHostedWallElementError(next)
                        : null);
                if (error) {
                    onStatus(error);
                } else if (onCommit(next, drag.source)) {
                    onStatus(drag.kind === "endpoint"
                        ? "Wall endpoint updated."
                        : "Wall geometry updated.");
                    if (drag.kind === "endpoint") setSelectedCornerId(null);
                }
            }
            suppressClick.current = true;
            setTimeout(() => { suppressClick.current = false; }, 0);
        } else if (drag.moved) {
            suppressClick.current = true;
            setTimeout(() => { suppressClick.current = false; }, 0);
        }
        if (drag.kind === "wall" && drag.constraintBlocked) {
            onStatus("This move could not be reconstructed without losing connected geometry.");
        } else if (drag.kind === "endpoint" && drag.constraintBlocked) {
            onStatus("This endpoint cannot move there without breaking its wall geometry.");
        }
        setPreviewStructure(null);
    };

    const handlePointerCancel = (event: PointerEvent<SVGSVGElement>) => {
        if (dragRef.current?.pointerId !== event.pointerId) return;
        cancelActiveDrag();
    };

    const handleClick = (event: MouseEvent<SVGSVGElement>) => {
        if (suppressClick.current || readOnly) return;
        const target = event.target instanceof Element ? event.target : null;
        if (target?.closest("[data-blueprint]")) return;
        const regionId = target?.closest("[data-region-id]")?.getAttribute("data-region-id");
        if (tool === "select" && regionId) {
            setSelectedCornerId(null);
            updateWallSelection([]);
            onSelectWall(null);
            onSelectRegion(regionId);
            return;
        }
        if (
            tool === "select" &&
            (target?.closest("[data-corner-id]") || target?.closest("[data-endpoint-wall-id]"))
        ) return;
        if (calibrationStep === "idle" && target?.closest("[data-wall-id]")) {
            if (tool === "select") return;
        }
        if (tool === "select") {
            setSelectedCornerId(null);
            updateWallSelection([]);
            onSelectRegion(null);
            return;
        }
        const point = screenToSvgWorld(event.clientX, event.clientY);
        if (point) handleDrawClick(point);
    };

    const handleWheel = (event: WheelEvent<SVGSVGElement>) => {
        event.preventDefault();
        const rect = event.currentTarget.getBoundingClientRect();
        setViewport(current => zoomViewportAtPoint(
            current,
            { x: event.clientX - rect.left, y: event.clientY - rect.top },
            rect.width,
            rect.height,
            current.scale * (event.deltaY < 0 ? 1.12 : 1 / 1.12)
        ));
    };

    const handleKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
        if (event.code === "Space") {
            spacePressed.current = true;
            event.preventDefault();
        } else if (event.key === "Escape") {
            cancelDrawing();
        } else if (
            event.key.toLowerCase() === "r" &&
            blueprintUrl &&
            !blueprintLocked &&
            calibrationStep === "idle" &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.repeat
        ) {
            event.preventDefault();
            onBlueprintRotationChange(blueprintRotation + Math.PI / 2);
        } else if (
            !event.ctrlKey &&
            !event.metaKey &&
            !event.altKey &&
            !event.repeat &&
            event.key.toLowerCase() === "f"
        ) {
            event.preventDefault();
            fitToContent();
        } else if (
            !event.ctrlKey &&
            !event.metaKey &&
            !event.altKey &&
            !event.repeat
        ) {
            const shortcutTools: Record<string, AdminStructuralTool> = {
                v: "select",
                w: "wall",
                x: "split",
                r: "room",
                s: "staircase"
            };
            const shortcutTool = shortcutTools[event.key.toLowerCase()];
            if (shortcutTool) {
                event.preventDefault();
                onToolChange(shortcutTool);
            }
        } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
            event.preventDefault();
            if (event.shiftKey) onRedo();
            else onUndo();
        } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "y") {
            event.preventDefault();
            onRedo();
        } else if (
            (event.key === "Delete" || event.key === "Backspace") &&
            !readOnly &&
            selectedWallIds.length > 0
        ) {
            event.preventDefault();
            onDeleteWalls(selectedWallIds);
        } else if (
            (event.key === "Delete" || event.key === "Backspace") &&
            !readOnly &&
            selectedStairId
        ) {
            event.preventDefault();
            onDeleteSelectedStaircase();
        }
    };

    const handleKeyUp = (event: KeyboardEvent<SVGSVGElement>) => {
        if (event.code === "Space") spacePressed.current = false;
    };

    const handleLengthApply = () => {
        if (readOnly || !selectedWall || !selectedWallId) return;
        const requested = Number(lengthDraft);
        if (!Number.isFinite(requested) || requested <= 0.001) {
            onStatus("Enter a wall length greater than 1 mm.");
            setLengthDraft(measureWall(selectedWall).toFixed(2));
            return;
        }
        const start = selectedWall.start.position;
        const end = selectedWall.end.position;
        const currentLength = measureWall(selectedWall);
        if (Math.abs(requested - currentLength) <= 0.001) return;
        const nextEnd = {
            x: start.x + (end.x - start.x) / currentLength * requested,
            y: end.y,
            z: start.z + (end.z - start.z) / currentLength * requested
        };
        const next = moveStructureWallEndpoint(
            structure,
            selectedWallId,
            "end",
            nextEnd,
            createDragIdFactory()
        );
        if (next === structure) {
            onStatus("This wall endpoint cannot be moved to that length without invalidating connected geometry.");
            setLengthDraft(currentLength.toFixed(2));
            return;
        }
        const error = getWallMovementError(structure.walls, next.walls) ??
            (!getHostedWallElementError(structure)
                ? getHostedWallElementError(next)
                : null);
        if (error) {
            onStatus(error);
            setLengthDraft(currentLength.toFixed(2));
            return;
        }
        if (onCommit(next, structure)) onStatus("Wall length updated.");
    };

    const handleStairWidthApply = () => {
        if (readOnly || !selectedStair) return;
        const width = Number(stairDrafts.width);
        if (!Number.isFinite(width) || width < 0.3 || width > 20) {
            onStatus("Stair width must be between 0.3 m and 20 m.");
        } else if (Math.abs(width - selectedStair.width) > 0.005) {
            onStaircaseWidthChange(width);
        }
        setStairDraft("width", selectedStair.width.toFixed(2));
    };

    const handleStairTreadDepthApply = () => {
        if (readOnly || !selectedStair) return;
        const depth = Number(stairDrafts.treadDepth);
        if (!Number.isFinite(depth) || depth < 0.15 || depth > 1) {
            onStatus("Tread depth must be between 0.15 m and 1 m.");
        } else if (Math.abs(depth - selectedStair.treadDepth) > 0.005) {
            onStaircaseTreadDepthChange(depth);
        }
        setStairDraft("treadDepth", selectedStair.treadDepth.toFixed(2));
    };

    const handleStairTreadThicknessApply = () => {
        if (readOnly || !selectedStair) return;
        const thickness = Number(stairDrafts.treadThickness);
        if (!Number.isFinite(thickness) || thickness < 0.02 || thickness > 0.15) {
            onStatus("Tread thickness must be between 0.02 m and 0.15 m.");
        } else if (Math.abs(thickness - (selectedStair.treadThickness ?? 0.04)) > 0.005) {
            onStaircaseTreadThicknessChange(thickness);
        }
        setStairDraft(
            "treadThickness",
            (selectedStair.treadThickness ?? 0.04).toFixed(2)
        );
    };

    const width = size.width;
    const height = size.height;
    const cornerTargets = getUniqueCornersById([
        ...structure.corners,
        ...structure.walls.flatMap(wall => [wall.start, wall.end])
    ]);
    const selectedCorner = cornerTargets.find(corner => corner.id === selectedCornerId) ?? null;
    const activeFloorIssues = validation.issues.filter(issue => issue.floorId === activeFloorId);
    const issueWallIds = new Set(activeFloorIssues.flatMap(issue => issue.wallIds));
    const issueCornerIds = new Set(activeFloorIssues.flatMap(issue => issue.cornerIds));
    const issueRoomIds = new Set(activeFloorIssues.flatMap(issue => issue.roomIds));
    const issueStairIds = new Set(activeFloorIssues.flatMap(issue => issue.stairIds));
    const previewStairModel: StructureStaircase | null = previewStair
        ? {
            id: movingStairId ?? "staircase-preview",
            floorId: activeFloorId,
            destinationFloorId: "",
            stairConnectionId: "",
            position: previewStair.candidate.position,
            rotationY: previewStair.candidate.rotationY,
            ...previewStair.dimensions,
            shape: previewStair.dimensions.shape ?? "straight"
        }
        : null;
    const previewStairParts = previewStairModel ? getStairFootprintParts(previewStairModel) : null;
    const previewStairFeedback = previewStairParts?.error
        ? { severity: "error" as const, message: previewStairParts.error }
        : staircasePreviewFeedback;
    const previewStairSeverity = previewStairFeedback?.severity ?? "valid";
    const landingPreviewCorners = staircasePlacementMode === "landing" && cursorWorld && staircasePlacementLanding
        ? getStaircaseFootprint(
            cursorWorld,
            staircasePlacementLanding.width,
            staircasePlacementLanding.run,
            staircasePlacementRotationY
        )
        : null;
    const activeStaircasePreviewFeedback = previewStairParts
        ? previewStairFeedback
        : landingPreviewCorners
            ? staircasePreviewFeedback
            : null;
    const transform = `translate(${width / 2 - viewport.x * viewport.scale} ${height / 2 + viewport.z * viewport.scale}) scale(${viewport.scale} ${-viewport.scale})`;
    const minorGrid = structure.gridSize;
    const majorGrid = Math.max(1, Math.round(1 / minorGrid)) * minorGrid;
    const gridBounds = getDraftGridBounds(
        viewport,
        width,
        height,
        minorGrid,
        majorGrid
    );
    const validationListId = `${floorPatternPrefix}-validation-list`;

    return (
        <div className={`admin-floorplan-2d${readOnly ? " is-readonly" : ""}`} ref={rootRef}>
            <svg
                className={`admin-floorplan-2d-canvas tool-${tool}`}
                role="application"
                aria-label="2D structural floor plan editor"
                tabIndex={0}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerCancel}
                onClick={handleClick}
                onWheel={handleWheel}
                onContextMenu={event => event.preventDefault()}
                onKeyDown={handleKeyDown}
                onKeyUp={handleKeyUp}
                onPointerLeave={() => {
                    setCursorWorld(null);
                    setPreviewPoint(null);
                    setSnapGuides(null);
                    onCalibrationMove(null);
                }}
            >
                <defs>
                    <pattern id={`${floorPatternPrefix}-grid-minor`} width={minorGrid} height={minorGrid} patternUnits="userSpaceOnUse" x={gridBounds.minorOriginX} y={gridBounds.minorOriginZ}>
                        <path d={`M ${minorGrid} 0 L 0 0 0 ${minorGrid}`} fill="none" stroke="#e8e9eb" strokeWidth={1 / viewport.scale} />
                    </pattern>
                    <pattern id={`${floorPatternPrefix}-grid-major`} width={majorGrid} height={majorGrid} patternUnits="userSpaceOnUse" x={gridBounds.majorOriginX} y={gridBounds.majorOriginZ}>
                        <path d={`M ${majorGrid} 0 L 0 0 0 ${majorGrid}`} fill="none" stroke="#d7dade" strokeWidth={1.25 / viewport.scale} />
                    </pattern>
                    {floorSurfaceAppearances
                        .filter(surface => surface.textureUrl !== null)
                        .map(surface => (
                            <pattern
                                key={surface.region.id}
                                id={surface.patternId}
                                width={surface.patternWidth}
                                height={surface.patternHeight}
                                patternUnits="userSpaceOnUse"
                                x={0}
                                y={0}
                            >
                                <image
                                    href={surface.textureUrl ?? undefined}
                                    width={surface.patternWidth}
                                    height={surface.patternHeight}
                                    preserveAspectRatio="none"
                                />
                            </pattern>
                        ))}
                </defs>
                <rect width={width} height={height} fill="#fbfbfa" pointerEvents="none" />
                <g transform={transform}>
                    <rect
                        x={gridBounds.x}
                        y={gridBounds.z}
                        width={gridBounds.width}
                        height={gridBounds.height}
                        fill={`url(#${floorPatternPrefix}-grid-minor)`}
                        pointerEvents="none"
                    />
                    <rect
                        x={gridBounds.x}
                        y={gridBounds.z}
                        width={gridBounds.width}
                        height={gridBounds.height}
                        fill={`url(#${floorPatternPrefix}-grid-major)`}
                        pointerEvents="none"
                    />
                    <path d={`M ${gridBounds.x} 0 H ${gridBounds.x + gridBounds.width}`} stroke="#cdd1d5" strokeWidth={1 / viewport.scale} pointerEvents="none" />
                    <path d={`M 0 ${gridBounds.z} V ${gridBounds.z + gridBounds.height}`} stroke="#cdd1d5" strokeWidth={1 / viewport.scale} pointerEvents="none" />
                    {blueprintUrl && blueprintVisible && (
                        <g
                            data-blueprint="true"
                            transform={`translate(${blueprintPosition.x} ${blueprintPosition.z}) rotate(${-blueprintRotation * 180 / Math.PI})`}
                            pointerEvents={!blueprintLocked && calibrationStep === "idle" ? "all" : "none"}
                        >
                            <g transform="scale(1 -1)">
                                <image
                                    href={blueprintUrl}
                                    x={-blueprintWidth / 2}
                                    y={-blueprintWidth * blueprintAspectRatio / 2}
                                    width={blueprintWidth}
                                    height={blueprintWidth * blueprintAspectRatio}
                                    opacity={blueprintOpacity}
                                    preserveAspectRatio="none"
                                />
                            </g>
                        </g>
                    )}
                    {floorSurfaceAppearances.map(surface => {
                        const hasIssue = issueRoomIds.has(surface.region.id);
                        const selected = surface.region.id === selectedRegionId;
                        return (
                            <g key={surface.region.id}>
                                <path
                                    d={getRegionBoundaryPath(surface.region)}
                                    fillRule="evenodd"
                                    fill={hasIssue
                                        ? "#fecaca"
                                        : surface.textureUrl
                                            ? `url(#${surface.patternId})`
                                            : surface.fill}
                                    fillOpacity={hasIssue ? 0.62 : surface.textureUrl ? 0.88 : 0.5}
                                    stroke="none"
                                    pointerEvents="none"
                                >
                                    <title>
                                        {`${surface.isAssigned ? "Assigned" : "Default"} floor finish: ${surface.materialName} · ${surface.areaLabel}`}
                                    </title>
                                </path>
                                <path
                                    d={getRegionBoundaryPath(surface.region)}
                                    data-region-id={surface.region.id}
                                    fill="transparent"
                                    fillRule="evenodd"
                                    stroke="none"
                                    pointerEvents={tool === "select" ? "all" : "none"}
                                />
                                {selected && (
                                    <path
                                        d={getRegionBoundaryPath(surface.region)}
                                        fill="none"
                                        fillRule="evenodd"
                                        stroke="#147bb2"
                                        strokeWidth={2 / viewport.scale}
                                        pointerEvents="none"
                                    />
                                )}
                            </g>
                        );
                    })}
                    {structure.stairs
                        .filter(stair => !(stair.id === movingStairId && pendingStairStart))
                        .map(stair => {
                            const plan = getStairFootprintParts(stair);
                            const selected = stair.id === selectedStairId;
                            const invalid = issueStairIds.has(stair.id) || Boolean(plan.error);
                            return (
                                <g
                                    key={stair.id}
                                    data-stair-id={stair.id}
                                    className={`admin-floorplan-stair${selected ? " is-selected" : ""}${invalid ? " has-issue" : ""}`}
                                >
                                    <title>{plan.error ?? `${stair.shape} staircase · ${stair.width.toFixed(2)} m wide`}</title>
                                    {plan.footprints.map(footprint => (
                                        <polygon
                                            key={footprint.id}
                                            points={footprint.corners.map(point => `${point.x},${point.z}`).join(" ")}
                                            fill={invalid ? "#fee2e2" : selected ? "#bfdbfe" : "#d1fae5"}
                                            fillOpacity={0.9}
                                            stroke={invalid ? "#dc2626" : selected ? "#147bb2" : "#17845b"}
                                            strokeWidth={2 / viewport.scale}
                                            pointerEvents="all"
                                        />
                                    ))}
                                    <g transform={`translate(${stair.position.x} ${stair.position.z}) scale(1 -1)`} pointerEvents="none">
                                        <text textAnchor="middle" y={-0.08} fontSize={10 / viewport.scale} fill={invalid ? "#b91c1c" : "#14532d"} fontWeight="600">
                                            {stair.shape === "l-shaped" ? "L stair" : stair.shape === "u-shaped" ? "U stair" : "Stair"}
                                        </text>
                                    </g>
                                </g>
                            );
                        })}
                    {structure.stairLandings.map(landing => {
                        const points = getStaircaseFootprint(
                            landing.position,
                            landing.width,
                            landing.run,
                            landing.rotationY
                        );
                        const selected = landing.id === selectedLandingId;
                        const invalid = issueStairIds.has(landing.stairId);
                        return (
                            <g
                                key={landing.id}
                                data-landing-id={landing.id}
                                className={`admin-floorplan-landing${selected ? " is-selected" : ""}${invalid ? " has-issue" : ""}`}
                            >
                                <title>{`Stair destination landing · ${landing.width.toFixed(2)} m wide`}</title>
                                <polygon
                                    points={points.map(point => `${point.x},${point.z}`).join(" ")}
                                    fill={invalid ? "#fee2e2" : selected ? "#bfdbfe" : "#fef3c7"}
                                    fillOpacity={0.9}
                                    stroke={invalid ? "#dc2626" : selected ? "#147bb2" : "#b7791f"}
                                    strokeWidth={2 / viewport.scale}
                                    pointerEvents="all"
                                />
                                <line
                                    x1={points[0].x}
                                    y1={points[0].z}
                                    x2={points[1].x}
                                    y2={points[1].z}
                                    stroke={invalid ? "#dc2626" : "#b7791f"}
                                    strokeWidth={1.5 / viewport.scale}
                                    pointerEvents="none"
                                />
                            </g>
                        );
                    })}
                    {calibrationStep === "second-point" && calibrationPoints[0] && calibrationLineEnd && (
                        <line
                            x1={calibrationPoints[0].x}
                            y1={calibrationPoints[0].y}
                            x2={calibrationLineEnd.x}
                            y2={calibrationLineEnd.y}
                            stroke="#e11d48"
                            strokeWidth={2 / viewport.scale}
                            strokeDasharray={`${0.08} ${0.06}`}
                            pointerEvents="none"
                        />
                    )}
                    {drawnWalls.map(wall => {
                        const selected = selectedWallIds.includes(wall.id) || selectedWallId === wall.id;
                        const hovered = wallHoverPreview?.wallId === wall.id &&
                            (tool === "wall" || tool === "split");
                        const invalid = issueWallIds.has(wall.id);
                        const x1 = wall.start.position.x;
                        const z1 = wall.start.position.z;
                        const x2 = wall.end.position.x;
                        const z2 = wall.end.position.z;
                        return (
                            <g
                                key={wall.id}
                                data-wall-id={wall.id}
                                className={`${selected ? "is-selected" : ""}${hovered ? " is-hovered" : ""}`}
                            >
                                <line
                                    data-wall-id={wall.id}
                                    x1={x1}
                                    y1={z1}
                                    x2={x2}
                                    y2={z2}
                                    stroke={invalid
                                        ? "#dc2626"
                                        : selected
                                            ? "#1788c9"
                                            : hovered
                                                ? "#0e7490"
                                                : "#374151"}
                                    strokeWidth={Math.max(structure.wallThickness, 3 / viewport.scale)}
                                    strokeLinecap="square"
                                    pointerEvents="stroke"
                                />
                                <line
                                    x1={x1}
                                    y1={z1}
                                    x2={x2}
                                    y2={z2}
                                    stroke="transparent"
                                    strokeWidth={Math.max(14 / viewport.scale, structure.wallThickness)}
                                    pointerEvents="stroke"
                                    data-wall-id={wall.id}
                                    className={tool === "select" && !readOnly
                                        ? "admin-floorplan-wall-hit"
                                        : undefined}
                                />
                            </g>
                        );
                    })}
                    {cornerTargets.map(corner => {
                        const selected = selectedWallIds.some(wallId =>
                            structure.walls.some(wall =>
                                wall.id === wallId &&
                                (wall.start.id === corner.id || wall.end.id === corner.id)
                            )
                        ) || corner.id === selectedCornerId;
                        return (
                            <g key={`corner-target:${corner.id}`}>
                                <circle
                                    data-corner-id={corner.id}
                                    cx={corner.position.x}
                                    cy={corner.position.z}
                                    r={12 / viewport.scale}
                                    fill="transparent"
                                    pointerEvents={tool === "select" && !readOnly ? "all" : "none"}
                                    className={tool === "select" && !readOnly
                                        ? "admin-floorplan-corner-target"
                                        : undefined}
                                />
                                {selected && (
                                    <circle
                                        cx={corner.position.x}
                                        cy={corner.position.z}
                                        r={6 / viewport.scale}
                                        fill="#fff"
                                        stroke={corner.id === selectedCornerId ? "#7c3aed" : "#1383bd"}
                                        strokeWidth={2 / viewport.scale}
                                        pointerEvents="none"
                                        className="admin-floorplan-endpoint"
                                    />
                                )}
                            </g>
                        );
                    })}
                    {tool === "select" && !readOnly && selectedCorner && !previewStructure &&
                        getWallsAtStructureCorner(structure, selectedCorner.id).map(wall => {
                            const endpoint: WallEndpointSide = wall.start.id === selectedCorner.id
                                ? "start"
                                : "end";
                            const other = endpoint === "start" ? wall.end.position : wall.start.position;
                            const dx = other.x - selectedCorner.position.x;
                            const dz = other.z - selectedCorner.position.z;
                            const length = Math.hypot(dx, dz);
                            if (length <= 0.001) return null;
                            const offset = Math.min(0.28, 18 / viewport.scale, length * 0.35);
                            const handle = {
                                x: selectedCorner.position.x + dx / length * offset,
                                z: selectedCorner.position.z + dz / length * offset
                            };
                            return (
                                <g
                                    key={`endpoint-handle:${wall.id}`}
                                    data-endpoint-wall-id={wall.id}
                                    data-endpoint-corner-id={selectedCorner.id}
                                    className="admin-floorplan-endpoint-handle"
                                >
                                    <line
                                        x1={selectedCorner.position.x}
                                        y1={selectedCorner.position.z}
                                        x2={handle.x}
                                        y2={handle.z}
                                        stroke="#7c3aed"
                                        strokeWidth={1.5 / viewport.scale}
                                        strokeDasharray={`${3 / viewport.scale} ${2 / viewport.scale}`}
                                        pointerEvents="none"
                                    />
                                    <circle
                                        cx={handle.x}
                                        cy={handle.z}
                                        r={6 / viewport.scale}
                                        fill="#fff"
                                        stroke="#7c3aed"
                                        strokeWidth={2 / viewport.scale}
                                        pointerEvents="all"
                                    >
                                        <title>
                                            {`Drag to extend or shorten wall · ${Math.hypot(
                                                wall.end.position.x - wall.start.position.x,
                                                wall.end.position.z - wall.start.position.z
                                            ).toFixed(2)} m`}
                                        </title>
                                    </circle>
                                </g>
                            );
                        })}
                    {getUniqueCornersById(structure.corners)
                        .filter(corner => issueCornerIds.has(corner.id))
                        .map(corner => (
                            <circle
                                key={`validation-corner:${corner.id}`}
                                cx={corner.position.x}
                                cy={corner.position.z}
                                r={8 / viewport.scale}
                                fill="none"
                                stroke="#dc2626"
                                strokeWidth={2 / viewport.scale}
                                pointerEvents="none"
                            />
                        ))}
                    {activeFloorIssues.map(issue => (
                        <g
                            key={`validation-issue:${issue.id}`}
                            className={`admin-floorplan-issue-marker${issue.id === focusedIssueId ? " is-focused" : ""}`}
                            transform={`translate(${issue.location.x} ${issue.location.z})`}
                            pointerEvents="none"
                        >
                            <circle r={0.12} fill={issue.severity === "error" ? "#dc2626" : "#d97706"} />
                            <g transform="scale(1 -1)">
                                <text x={0.14} y={0.05} fontSize={0.2} fontWeight="700" fill={issue.severity === "error" ? "#b91c1c" : "#92400e"}>
                                    {issue.severity === "error" ? "!" : "i"}
                                </text>
                            </g>
                        </g>
                    ))}
                    {pendingWallStart && previewPoint && tool === "wall" && (
                        <>
                            <line
                                x1={pendingWallStart.x}
                                y1={pendingWallStart.z}
                                x2={previewPoint.x}
                                y2={previewPoint.z}
                                stroke="#1383bd"
                                strokeWidth={Math.max(2 / viewport.scale, 0.025)}
                                strokeDasharray={`${0.08} ${0.06}`}
                                pointerEvents="none"
                            />
                        </>
                    )}
                    {pendingRoomStart && previewPoint && tool === "room" && (
                        <>
                            <rect
                                x={Math.min(pendingRoomStart.x, previewPoint.x)}
                                y={Math.min(pendingRoomStart.z, previewPoint.z)}
                                width={Math.abs(pendingRoomStart.x - previewPoint.x)}
                                height={Math.abs(pendingRoomStart.z - previewPoint.z)}
                                fill="#60a5fa"
                                fillOpacity={0.16}
                                stroke="#1383bd"
                                strokeWidth={2 / viewport.scale}
                                strokeDasharray={`${0.08} ${0.06}`}
                                pointerEvents="none"
                            />
                        </>
                    )}
                    {previewStairParts && previewStairParts.footprints.map(footprint => (
                        <polygon
                            key={`preview-${footprint.id}`}
                            points={footprint.corners.map(point => `${point.x},${point.z}`).join(" ")}
                            fill={previewStairSeverity === "error"
                                ? "#fecaca"
                                : previewStairSeverity === "warning"
                                    ? "#fde68a"
                                    : "#a7f3d0"}
                            fillOpacity={0.45}
                            stroke={previewStairSeverity === "error"
                                ? "#dc2626"
                                : previewStairSeverity === "warning"
                                    ? "#d97706"
                                    : "#15803d"}
                            strokeWidth={2 / viewport.scale}
                            strokeDasharray="0.08 0.06"
                            pointerEvents="none"
                        />
                    ))}
                    {landingPreviewCorners && (
                        <polygon
                            points={landingPreviewCorners.map(point => `${point.x},${point.z}`).join(" ")}
                            fill={staircasePreviewFeedback?.severity === "error"
                                ? "#fecaca"
                                : staircasePreviewFeedback?.severity === "warning"
                                    ? "#fde68a"
                                    : "#a7f3d0"}
                            fillOpacity={0.45}
                            stroke={staircasePreviewFeedback?.severity === "error"
                                ? "#dc2626"
                                : staircasePreviewFeedback?.severity === "warning"
                                    ? "#d97706"
                                    : "#15803d"}
                            strokeWidth={2 / viewport.scale}
                            strokeDasharray="0.08 0.06"
                            pointerEvents="none"
                        />
                    )}
                    {snapGuides?.alignedX !== null && snapGuides?.alignedX !== undefined && (
                        <line
                            x1={snapGuides.alignedX}
                            y1={gridBounds.z}
                            x2={snapGuides.alignedX}
                            y2={gridBounds.z + gridBounds.height}
                            stroke="#0891b2"
                            strokeWidth={1 / viewport.scale}
                            strokeDasharray={`${6 / viewport.scale} ${4 / viewport.scale}`}
                            pointerEvents="none"
                        />
                    )}
                    {snapGuides?.alignedZ !== null && snapGuides?.alignedZ !== undefined && (
                        <line
                            x1={gridBounds.x}
                            y1={snapGuides.alignedZ}
                            x2={gridBounds.x + gridBounds.width}
                            y2={snapGuides.alignedZ}
                            stroke="#0891b2"
                            strokeWidth={1 / viewport.scale}
                            strokeDasharray={`${6 / viewport.scale} ${4 / viewport.scale}`}
                            pointerEvents="none"
                        />
                    )}
                    {snapGuides?.wallId && structure.walls
                        .filter(wall => wall.id === snapGuides.wallId)
                        .map(wall => (
                            <line
                                key={`snap-wall:${wall.id}`}
                                x1={wall.start.position.x}
                                y1={wall.start.position.z}
                                x2={wall.end.position.x}
                                y2={wall.end.position.z}
                                stroke="#0891b2"
                                strokeWidth={Math.max(3 / viewport.scale, structure.wallThickness)}
                                strokeDasharray={`${8 / viewport.scale} ${4 / viewport.scale}`}
                                pointerEvents="none"
                            />
                        ))}
                    {wallHoverPreview && (
                        <circle
                            data-wall-hover-point={wallHoverPreview.wallId}
                            cx={wallHoverPreview.point.x}
                            cy={wallHoverPreview.point.z}
                            r={5 / viewport.scale}
                            fill="#fff"
                            stroke="#111827"
                            strokeWidth={1.5 / viewport.scale}
                            pointerEvents="none"
                        />
                    )}
                    {cursorWorld && tool !== "select" && (
                        <g
                            className="admin-floorplan-cursor"
                            transform={`translate(${cursorWorld.x} ${cursorWorld.z})`}
                            pointerEvents="none"
                        >
                            <circle r={5 / viewport.scale} />
                            <path d={`M ${-9 / viewport.scale} 0 H ${9 / viewport.scale} M 0 ${-9 / viewport.scale} V ${9 / viewport.scale}`} />
                        </g>
                    )}
                </g>
                <g className="admin-floorplan-dimensions" pointerEvents="none">
                    {placedDimensions.map(dimension => (
                        <DimensionLine
                            key={dimension.id}
                            dimension={dimension}
                            viewport={viewport}
                            width={width}
                            height={height}
                        />
                    ))}
                </g>
            </svg>

            <div className="admin-floorplan-dimension-label-overlay" aria-hidden="true">
                {tool === "room" && pendingRoomStart && previewPoint && (() => {
                    const minX = Math.min(pendingRoomStart.x, previewPoint.x);
                    const maxX = Math.max(pendingRoomStart.x, previewPoint.x);
                    const minZ = Math.min(pendingRoomStart.z, previewPoint.z);
                    const maxZ = Math.max(pendingRoomStart.z, previewPoint.z);
                    const roomWidth = maxX - minX;
                    const roomLength = maxZ - minZ;
                    const widthPosition = worldToScreen(
                        { x: (minX + maxX) / 2, z: maxZ },
                        viewport,
                        width,
                        height
                    );
                    const lengthPosition = worldToScreen(
                        { x: maxX, z: (minZ + maxZ) / 2 },
                        viewport,
                        width,
                        height
                    );
                    return (
                        <>
                            <span
                                className="admin-floorplan-dimension-label"
                                style={{
                                    left: `${widthPosition.x}px`,
                                    top: `${widthPosition.y - 14}px`,
                                    background: "#111827",
                                    borderColor: "#111827",
                                    color: "#fff"
                                }}
                            >
                                {roomWidth.toFixed(2)} m
                            </span>
                            <span
                                className="admin-floorplan-dimension-label"
                                style={{
                                    left: `${lengthPosition.x + 14}px`,
                                    top: `${lengthPosition.y}px`,
                                    background: "#111827",
                                    borderColor: "#111827",
                                    color: "#fff"
                                }}
                            >
                                {roomLength.toFixed(2)} m
                            </span>
                        </>
                    );
                })()}
                {placedDimensions.map(dimension => {
                    if (!dimension.visible) return null;
                    const start = worldToScreen(dimension.start, viewport, width, height);
                    const end = worldToScreen(dimension.end, viewport, width, height);
                    const dx = end.x - start.x;
                    const dy = end.y - start.y;
                    const lineLength = Math.hypot(dx, dy);
                    if (lineLength <= 0) return null;
                    const normalLength = Math.hypot(dimension.normal.x, dimension.normal.z);
                    const normalX = normalLength > 0 ? dimension.normal.x / normalLength : 0;
                    const normalY = normalLength > 0 ? -dimension.normal.z / normalLength : -1;
                    const offset = dimension.offsetPx + dimension.collisionOffsetPx;
                    const labelPosition = dimension.labelPosition ?? 0.5;
                    const labelX = start.x + dx * labelPosition + normalX * offset;
                    const labelY = start.y + dy * labelPosition + normalY * offset;
                    const isPreview = dimension.tone === "preview" ||
                        dimension.tone === "drawing" ||
                        dimension.tone === "split";
                    return (
                        <span
                            key={dimension.id}
                            className="admin-floorplan-dimension-label"
                            style={{
                                left: `${labelX}px`,
                                top: `${labelY}px`,
                                background: isPreview ? "#111827" : "#fff",
                                borderColor: isPreview ? "#111827" : "#94a3b8",
                                color: isPreview ? "#fff" : "#1f2937"
                            }}
                        >
                            {dimension.label}
                        </span>
                    );
                })}
            </div>

            <div className="admin-floorplan-area-label-overlay" aria-hidden="true">
                {floorSurfaceAppearances.map(surface => {
                    if (!surface.labelPoint || !canShowRoomAreaLabel(
                        Math.abs(surface.region.area),
                        surface.labelPoint.clearance,
                        viewport.scale
                    )) return null;
                    const labelPosition = worldToScreen(surface.labelPoint, viewport, width, height);
                    return (
                        <span
                            key={surface.region.id}
                            className="admin-floorplan-area-label"
                            style={{
                                left: `${labelPosition.x}px`,
                                top: `${labelPosition.y}px`
                            }}
                        >
                            {surface.areaLabel}
                        </span>
                    );
                })}
            </div>

            <div className="admin-floorplan-toolbar" role="toolbar" aria-label="2D view controls">
                <button type="button" onClick={fitToContent} title="Fit plan to view (F)" aria-label="Fit plan to view">
                    <Maximize2 size={16} aria-hidden="true" />
                </button>
                <button type="button" onClick={() => setViewport(current => ({ ...current, scale: Math.min(240, current.scale * 1.2) }))} title="Zoom in" aria-label="Zoom in">
                    <ZoomIn size={16} aria-hidden="true" />
                </button>
                <button type="button" onClick={() => setViewport(current => ({ ...current, scale: Math.max(12, current.scale / 1.2) }))} title="Zoom out" aria-label="Zoom out">
                    <ZoomOut size={16} aria-hidden="true" />
                </button>
            </div>

            {floorMaterialError && (
                <div className="admin-floorplan-material-warning" role="status">
                    Floor finish preview is limited: {floorMaterialError}
                </div>
            )}

            {activeStaircasePreviewFeedback && (
                <div
                    className={`admin-floorplan-stair-preview-status ${activeStaircasePreviewFeedback.severity}`}
                    role={activeStaircasePreviewFeedback.severity === "error" ? "alert" : "status"}
                    aria-live="polite"
                >
                    {activeStaircasePreviewFeedback.severity === "error"
                        ? "Cannot place: "
                        : activeStaircasePreviewFeedback.severity === "warning"
                            ? "Warning: "
                            : "Preview valid: "}
                    {activeStaircasePreviewFeedback.message}
                </div>
            )}

            {activeFloorIssues.some(issue => issue.severity === "error") && (
            <aside
                className={`admin-floorplan-validation${validationExpanded ? " is-expanded" : ""}`}
                aria-label="Structural validation"
            >
                <header>
                    <button
                        type="button"
                        className="admin-floorplan-validation-toggle"
                        aria-expanded={validationExpanded}
                        aria-controls={validationListId}
                        onClick={() => setValidationExpanded(value => !value)}
                    >
                        <strong>Validation</strong>
                        <span className={validation.errorCount > 0 ? "has-errors" : "is-valid"}>
                            {validation.errorCount} errors · {validation.warningCount} warnings
                        </span>
                        <ChevronDown
                            size={14}
                            aria-hidden="true"
                            className={validationExpanded ? "is-expanded" : ""}
                        />
                    </button>
                </header>
                <div
                    id={validationListId}
                    className="admin-floorplan-validation-list"
                    role="list"
                    hidden={!validationExpanded}
                >
                    {validation.issues.length === 0 ? (
                        <p className="admin-floorplan-validation-empty">No structural issues detected.</p>
                    ) : validation.issues.map(issue => (
                        <button
                            key={`validation-card:${issue.id}`}
                            type="button"
                            role="listitem"
                            className={`admin-floorplan-validation-item ${issue.severity}${issue.id === focusedIssueId ? " is-focused" : ""}`}
                            onClick={() => {
                                onNavigateValidationIssue(issue);
                                if (issue.floorId === activeFloorId) focusIssueGeometry(issue);
                            }}
                            title={`Go to ${issue.floorId}: ${issue.message}`}
                        >
                            <span className="admin-floorplan-validation-floor">{issue.floorId}</span>
                            <span>{issue.message}</span>
                        </button>
                    ))}
                </div>
            </aside>
            )}

            {selectedWall && (
                <div className="admin-floorplan-properties">
                    <label>
                        Wall length
                        <span className="admin-floorplan-length-input">
                            <input
                                type="number"
                                min="0.01"
                                step="0.01"
                                value={lengthDraft}
                                disabled={readOnly}
                                onChange={event => setLengthDraft(event.target.value)}
                                onBlur={handleLengthApply}
                                onKeyDown={event => {
                                    if (event.key === "Enter") {
                                        event.preventDefault();
                                        handleLengthApply();
                                        event.currentTarget.blur();
                                    }
                                }}
                            />
                            <span>m</span>
                        </span>
                    </label>
                    <button
                        type="button"
                        disabled={readOnly || selectedWallIds.length === 0}
                        onClick={() => onDeleteWalls(selectedWallIds)}
                        title="Delete selected wall(s)"
                    >
                        Delete
                    </button>
                </div>
            )}

            {selectedStair && (
                <div className="admin-floorplan-properties admin-floorplan-stair-properties">
                    <label>
                        Stair width
                        <span className="admin-floorplan-length-input">
                            <input
                                type="number"
                                min="0.3"
                                max="20"
                                step="0.05"
                                value={stairDrafts.width}
                                disabled={readOnly}
                                onChange={event => setStairDraft("width", event.target.value)}
                                onBlur={handleStairWidthApply}
                                onKeyDown={event => {
                                    if (event.key === "Enter") {
                                        event.preventDefault();
                                        event.currentTarget.blur();
                                    }
                                }}
                            />
                            <span>m</span>
                        </span>
                    </label>
                    <label>
                        Tread depth
                        <span className="admin-floorplan-length-input">
                            <input
                                type="number"
                                min="0.15"
                                max="1"
                                step="0.01"
                                value={stairDrafts.treadDepth}
                                disabled={readOnly}
                                onChange={event => setStairDraft("treadDepth", event.target.value)}
                                onBlur={handleStairTreadDepthApply}
                                onKeyDown={event => {
                                    if (event.key === "Enter") {
                                        event.preventDefault();
                                        event.currentTarget.blur();
                                    }
                                }}
                            />
                            <span>m</span>
                        </span>
                    </label>
                    <label>
                        Tread thickness
                        <span className="admin-floorplan-length-input">
                            <input
                                type="number"
                                min="0.02"
                                max="0.15"
                                step="0.01"
                                value={stairDrafts.treadThickness}
                                disabled={readOnly}
                                onChange={event => setStairDraft("treadThickness", event.target.value)}
                                onBlur={handleStairTreadThicknessApply}
                                onKeyDown={event => {
                                    if (event.key === "Enter") {
                                        event.preventDefault();
                                        event.currentTarget.blur();
                                    }
                                }}
                            />
                            <span>m</span>
                        </span>
                    </label>
                    <button type="button" disabled={readOnly} onClick={onMoveSelectedStaircase} title="Move selected staircase">
                        Move
                    </button>
                    <button type="button" disabled={readOnly} onClick={onRotateSelectedStaircase} title="Rotate staircase 90 degrees">
                        Rotate 90°
                    </button>
                    <button type="button" disabled={readOnly} onClick={onDeleteSelectedStaircase} title="Delete staircase and its linked destination landing">
                        Delete
                    </button>
                    <span className="admin-floorplan-stair-rise">
                        Rise {selectedStair.totalRise.toFixed(2)} m · {selectedStair.riserCount} risers
                    </span>
                </div>
            )}

            {selectedLanding && (
                <div className="admin-floorplan-properties admin-floorplan-stair-properties">
                    <span className="admin-floorplan-landing-label">Stair destination</span>
                    <button type="button" disabled={readOnly} onClick={onMoveSelectedLanding} title="Move destination landing">
                        Move
                    </button>
                </div>
            )}

  
        </div>
    );
}

function measureWall(wall: ManagedStructure["walls"][number]): number {
    return Math.hypot(
        wall.end.position.x - wall.start.position.x,
        wall.end.position.z - wall.start.position.z
    );
}
