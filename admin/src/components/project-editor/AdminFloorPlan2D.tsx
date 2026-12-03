import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, MouseEvent, PointerEvent, WheelEvent } from "react";
import { Vector3 } from "three";
import type { Region } from "@/components/project-loader/engine/regions/Polygon";
import { pointInPolygon } from "@/components/project-loader/engine/regions/Polygon";
import type { AdminStructuralTool } from "./Admintooldock";
import {
    addWallSegmentToStructure,
    closestPointOnWall,
    findNearestWallEndpoint,
    findOrCreateCorner,
    getHostedWallElementError,
    hasPartialPolygonOverlap,
    resolveWallDrawingPoint,
    snap90Degrees,
    snapToGrid
} from "./structureGeometry";
import { moveStructureCorner, moveStructureWall, moveStructureWalls } from "./structureGeometry";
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
import {
    getWallMovementError,
    screenToWorld,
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
    source: ManagedStructure;
    kind: "wall" | "walls" | "corner" | "blueprint";
    wallId?: string;
    wallIds?: string[];
    cornerId?: string;
    blueprintPosition?: { x: number; z: number };
    moved: boolean;
}

export interface StaircasePreviewFeedback {
    severity: "valid" | "warning" | "error";
    message: string;
}

const INITIAL_VIEWPORT: FloorPlanViewport = { x: 0, z: 0, scale: 64 };
const TOOLS: Array<{ id: AdminStructuralTool; label: string }> = [
    { id: "select", label: "Select" },
    { id: "wall", label: "Wall" },
    { id: "room", label: "Room" },
    { id: "staircase", label: "Stairs" }
];

function samePolygon(a: Point3[], b: Array<{ x: number; y: number; z: number }>): boolean {
    return a.length === b.length && a.every(point =>
        b.some(other => Math.hypot(point.x - other.x, point.z - other.z) < 0.001)
    );
}

function screenScaleForWorld(scale: number, pixels: number): number {
    return pixels / scale;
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

    const selectedWall = structure.walls.find(wall => wall.id === selectedWallId) ?? null;
    const selectedStair = structure.stairs.find(stair => stair.id === selectedStairId) ?? null;
    const selectedLanding = structure.stairLandings.find(landing => landing.id === selectedLandingId) ?? null;
    const selectedWallIds = selectedWallId
        ? wallSelection.primary === selectedWallId
            ? wallSelection.ids
            : [selectedWallId]
        : wallSelection.primary === null
            ? wallSelection.ids
            : [];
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

    const getSnappedPoint = (rawPoint: { x: number; z: number }, forWall: boolean): Point3 => {
        const point: Point3 = { x: rawPoint.x, y: 0, z: rawPoint.z };
        const endpoint = findNearestWallEndpoint(
            point,
            structure.corners,
            structure.walls,
            Math.max(0.08, 12 / viewport.scale)
        );
        if (endpoint) return { ...endpoint.position };

        if (forWall) {
            let nearestWall: ManagedStructure["walls"][number] | null = null;
            let nearestDistance = Math.max(0.08, 10 / viewport.scale);
            for (const wall of structure.walls) {
                const projected = closestPointOnWall(point, wall);
                const distance = Math.hypot(point.x - projected.x, point.z - projected.z);
                if (distance < nearestDistance) {
                    nearestWall = wall;
                    nearestDistance = distance;
                }
            }
            if (nearestWall) return resolveWallDrawingPoint(point, structure, null, nearestWall.id);
        }

        const snapped = structure.snapEnabled ? snapToGrid(point, structure.gridSize) : point;
        return {
            ...resolveWallDrawingPoint(snapped, structure),
            y: 0
        };
    };

    const cancelDrawing = () => {
        if (calibrationStep !== "idle") {
            onCalibrationCancel();
            return;
        }
        setPendingWallStart(null);
        setWallChainStart(null);
        setPendingRoomStart(null);
        setPendingStairStart(null);
        setPreviewPoint(null);
        onToolChange("select");
        onStatus("Drawing cancelled.");
    };

    const addRoom = (start: Point3, end: Point3) => {
        const minX = Math.min(start.x, end.x);
        const maxX = Math.max(start.x, end.x);
        const minZ = Math.min(start.z, end.z);
        const maxZ = Math.max(start.z, end.z);
        if (maxX - minX < structure.gridSize || maxZ - minZ < structure.gridSize) {
            onStatus("Choose opposite room corners at least one grid step apart.");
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

        let next = structure;
        const corners = polygon.map(point => {
            const found = findOrCreateCorner(point, [
                ...next.corners,
                ...next.walls.flatMap(wall => [wall.start, wall.end])
            ]);
            next = { ...next, corners: found.corners };
            return found.corner;
        });
        for (let index = 0; index < corners.length; index += 1) {
            next = addWallSegmentToStructure(
                next,
                corners[index],
                corners[(index + 1) % corners.length]
            );
        }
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
        if (tool === "wall") {
            let snapped = getSnappedPoint(point, true);
            if (pendingWallStart) {
                snapped = snap90Degrees(pendingWallStart, snapped);
                if (Math.hypot(
                    snapped.x - pendingWallStart.x,
                    snapped.z - pendingWallStart.z
                ) <= 0.001) return;
                const corners = [
                    ...structure.corners,
                    ...structure.walls.flatMap(wall => [wall.start, wall.end])
                ];
                const start = findOrCreateCorner(pendingWallStart, corners);
                const end = findOrCreateCorner(snapped, start.corners);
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
                const next = addWallSegmentToStructure(
                    { ...structure, corners: end.corners },
                    start.corner,
                    end.corner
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
            const snapped = getSnappedPoint(point, false);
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
            const snapped = getSnappedPoint(point, false);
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
        const cornerId = target.closest("[data-corner-id]")?.getAttribute("data-corner-id");
        if (cornerId) {
            const corner = structure.walls.flatMap(wall => [wall.start, wall.end])
                .find(item => item.id === cornerId);
            if (!corner) return false;
            updateWallSelection(structure.walls
                .filter(wall => wall.start.id === cornerId || wall.end.id === cornerId)
                .map(wall => wall.id));
            dragRef.current = {
                pointerId: event.pointerId,
                startPoint: { x: corner.position.x, z: corner.position.z },
                source: structure,
                kind: "corner",
                cornerId,
                moved: false
            };
            event.currentTarget.setPointerCapture(event.pointerId);
            event.preventDefault();
            return true;
        }

        const wallId = target.closest("[data-wall-id]")?.getAttribute("data-wall-id");
        if (!wallId) return false;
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
        if (selected.length > 1) {
            dragRef.current = {
                pointerId: event.pointerId,
                startPoint: closestPointOnWall(
                    { x: point.x, y: 0, z: point.z },
                    structure.walls.find(wall => wall.id === wallId)!
                ),
                source: structure,
                kind: "walls",
                wallIds: selected,
                moved: false
            };
        } else {
            dragRef.current = {
                pointerId: event.pointerId,
                startPoint: closestPointOnWall(
                    { x: point.x, y: 0, z: point.z },
                    structure.walls.find(wall => wall.id === wallId)!
                ),
                source: structure,
                kind: "wall",
                wallId,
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
        let point = calibrationStep === "idle"
            ? getSnappedPoint(rawPoint, tool === "wall")
            : { ...rawPoint, y: 0 };
        if (tool === "wall" && pendingWallStart && calibrationStep === "idle") {
            point = snap90Degrees(pendingWallStart, point);
        }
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
        const delta = {
            x: point.x - drag.startPoint.x,
            z: point.z - drag.startPoint.z
        };
        if (Math.hypot(delta.x, delta.z) <= 0.001) return;
        drag.moved = true;
        const next = drag.kind === "corner"
            ? moveStructureCorner(drag.source, drag.cornerId!, {
                x: (drag.source.walls.flatMap(wall => [wall.start, wall.end])
                    .find(corner => corner.id === drag.cornerId)?.position.x ?? point.x) + delta.x,
                y: 0,
                z: (drag.source.walls.flatMap(wall => [wall.start, wall.end])
                    .find(corner => corner.id === drag.cornerId)?.position.z ?? point.z) + delta.z
            })
            : drag.kind === "walls"
                ? moveStructureWalls(drag.source, drag.wallIds ?? [], delta)
                : moveStructureWall(drag.source, drag.wallId ?? "", delta);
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
            const next = previewStructure;
            if (next) {
                const error = getWallMovementError(drag.source.walls, next.walls) ??
                    (!getHostedWallElementError(drag.source)
                        ? getHostedWallElementError(next)
                        : null);
                if (error) {
                    onStatus(error);
                } else if (onCommit(next, drag.source)) {
                    onStatus("Wall geometry updated.");
                }
            }
            suppressClick.current = true;
            setTimeout(() => { suppressClick.current = false; }, 0);
        } else if (drag.moved) {
            suppressClick.current = true;
            setTimeout(() => { suppressClick.current = false; }, 0);
        }
        setPreviewStructure(null);
    };

    const handleClick = (event: MouseEvent<SVGSVGElement>) => {
        if (suppressClick.current || readOnly) return;
        const target = event.target instanceof Element ? event.target : null;
        if (target?.closest("[data-blueprint]")) return;
        if (calibrationStep === "idle" && target?.closest("[data-wall-id]")) {
            if (tool === "select") return;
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
        const nextEnd = {
            x: start.x + (end.x - start.x) / currentLength * requested,
            y: end.y,
            z: start.z + (end.z - start.z) / currentLength * requested
        };
        const next = moveStructureCorner(structure, selectedWall.end.id, nextEnd);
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
    const activeFloorIssues = validation.issues.filter(issue => issue.floorId === activeFloorId);
    const issueWallIds = new Set(activeFloorIssues.flatMap(issue => issue.wallIds));
    const issueCornerIds = new Set(activeFloorIssues.flatMap(issue => issue.cornerIds));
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
    const patternOriginX = viewport.x - width / (2 * viewport.scale) - 2;
    const patternOriginZ = viewport.z - height / (2 * viewport.scale) - 2;
    const visibleWorldWidth = screenScaleForWorld(viewport.scale, width) + 4;
    const visibleWorldHeight = screenScaleForWorld(viewport.scale, height) + 4;
    const transform = `translate(${width / 2 - viewport.x * viewport.scale} ${height / 2 + viewport.z * viewport.scale}) scale(${viewport.scale} ${-viewport.scale})`;
    const minorGrid = structure.gridSize;
    const majorGrid = Math.max(1, Math.round(1 / minorGrid)) * minorGrid;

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
                onPointerCancel={handlePointerUp}
                onClick={handleClick}
                onWheel={handleWheel}
                onContextMenu={event => event.preventDefault()}
                onKeyDown={handleKeyDown}
                onKeyUp={handleKeyUp}
                onPointerLeave={() => {
                    setCursorWorld(null);
                    setPreviewPoint(null);
                    onCalibrationMove(null);
                }}
            >
                <defs>
                    <pattern id="fp-grid-minor" width={minorGrid} height={minorGrid} patternUnits="userSpaceOnUse" x={patternOriginX} y={patternOriginZ}>
                        <path d={`M ${minorGrid} 0 L 0 0 0 ${minorGrid}`} fill="none" stroke="#e8e9eb" strokeWidth={0.012} />
                    </pattern>
                    <pattern id="fp-grid-major" width={majorGrid} height={majorGrid} patternUnits="userSpaceOnUse" x={patternOriginX} y={patternOriginZ}>
                        <path d={`M ${majorGrid} 0 L 0 0 0 ${majorGrid}`} fill="none" stroke="#d7dade" strokeWidth={0.02} />
                    </pattern>
                </defs>
                <rect width={width} height={height} fill="#fbfbfa" pointerEvents="none" />
                <g transform={transform}>
                    <rect
                        x={patternOriginX}
                        y={patternOriginZ}
                        width={visibleWorldWidth}
                        height={visibleWorldHeight}
                        fill="url(#fp-grid-minor)"
                        pointerEvents="none"
                    />
                    <rect
                        x={patternOriginX}
                        y={patternOriginZ}
                        width={visibleWorldWidth}
                        height={visibleWorldHeight}
                        fill="url(#fp-grid-major)"
                        pointerEvents="none"
                    />
                    <path d={`M ${patternOriginX} 0 H ${patternOriginX + visibleWorldWidth}`} stroke="#cdd1d5" strokeWidth={0.025} pointerEvents="none" />
                    <path d={`M 0 ${patternOriginZ} V ${patternOriginZ + visibleWorldHeight}`} stroke="#cdd1d5" strokeWidth={0.025} pointerEvents="none" />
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
                    {regions.map(region => (
                        <polygon
                            key={region.id}
                            points={region.corners.map(point => `${point.x},${point.z}`).join(" ")}
                            fill={activeFloorIssues.some(issue => issue.roomIds.includes(region.id)) ? "#fecaca" : "#dbeafe"}
                            fillOpacity={activeFloorIssues.some(issue => issue.roomIds.includes(region.id)) ? 0.62 : 0.5}
                            stroke="none"
                            pointerEvents="none"
                        />
                    ))}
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
                        const invalid = issueWallIds.has(wall.id);
                        const x1 = wall.start.position.x;
                        const z1 = wall.start.position.z;
                        const x2 = wall.end.position.x;
                        const z2 = wall.end.position.z;
                        return (
                            <g key={wall.id} data-wall-id={wall.id} className={selected ? "is-selected" : ""}>
                                <line
                                    data-wall-id={wall.id}
                                    x1={x1}
                                    y1={z1}
                                    x2={x2}
                                    y2={z2}
                                    stroke={invalid ? "#dc2626" : selected ? "#1788c9" : "#374151"}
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
                                />
                                {selected && (
                                    <g transform={`translate(${(x1 + x2) / 2} ${(z1 + z2) / 2}) scale(1 -1)`} pointerEvents="none">
                                        <text
                                            textAnchor="middle"
                                            y={-Math.max(structure.wallThickness, 0.12) - 0.12}
                                            fontSize={12 / viewport.scale}
                                            fontWeight="600"
                                            fill="#126c9f"
                                        >
                                            {measureWall(wall).toFixed(2)} m
                                        </text>
                                    </g>
                                )}
                            </g>
                        );
                    })}
                    {selectedWallIds.length > 0 && structure.walls
                        .filter(wall => selectedWallIds.includes(wall.id))
                        .flatMap(wall => [wall.start, wall.end])
                        .filter((corner, index, list) => list.findIndex(item => item.id === corner.id) === index)
                        .map(corner => (
                            <circle
                                key={corner.id}
                                data-corner-id={corner.id}
                                cx={corner.position.x}
                                cy={corner.position.z}
                                r={6 / viewport.scale}
                                fill="#fff"
                                stroke="#1383bd"
                                strokeWidth={2 / viewport.scale}
                                className="admin-floorplan-endpoint"
                            />
                        ))}
                    {structure.corners
                        .filter(corner => issueCornerIds.has(corner.id))
                        .map(corner => (
                            <circle
                                key={`issue-${corner.id}`}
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
                            key={issue.id}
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
                            <g transform={`translate(${(pendingWallStart.x + previewPoint.x) / 2} ${(pendingWallStart.z + previewPoint.z) / 2}) scale(1 -1)`} pointerEvents="none">
                                <text textAnchor="middle" y={-0.12} fontSize={12 / viewport.scale} fill="#126c9f" fontWeight="600">
                                    {Math.hypot(previewPoint.x - pendingWallStart.x, previewPoint.z - pendingWallStart.z).toFixed(2)} m
                                </text>
                            </g>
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
                            <g
                                transform={`translate(${(pendingRoomStart.x + previewPoint.x) / 2} ${(pendingRoomStart.z + previewPoint.z) / 2}) scale(1 -1)`}
                                pointerEvents="none"
                            >
                                <text textAnchor="middle" fontSize={12 / viewport.scale} fill="#126c9f" fontWeight="600">
                                    {Math.abs(pendingRoomStart.x - previewPoint.x).toFixed(2)} × {Math.abs(pendingRoomStart.z - previewPoint.z).toFixed(2)} m
                                </text>
                            </g>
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
                    {cursorWorld && (
                        <g pointerEvents="none">
                            <circle
                                cx={cursorWorld.x}
                                cy={cursorWorld.z}
                                r={4 / viewport.scale}
                                fill="#0e7490"
                                opacity={0.8}
                            />
                        </g>
                    )}
                </g>
            </svg>

            <div className="admin-floorplan-toolbar" role="toolbar" aria-label="2D drafting tools">
                {TOOLS.map(item => (
                    <button
                        key={item.id}
                        type="button"
                        className={tool === item.id ? "active" : ""}
                        disabled={readOnly}
                        onClick={() => {
                            setPendingWallStart(null);
                            setWallChainStart(null);
                            setPendingRoomStart(null);
                            setPendingStairStart(null);
                            setPreviewPoint(null);
                            onToolChange(item.id);
                        }}
                        title={`${item.label} tool`}
                        aria-pressed={tool === item.id}
                    >
                        {item.label}
                    </button>
                ))}
                <span className="admin-floorplan-toolbar-divider" />
                <button type="button" onClick={fitToContent} title="Fit plan to view">Fit</button>
                <button type="button" onClick={() => setViewport(current => ({ ...current, scale: Math.min(240, current.scale * 1.2) }))} title="Zoom in">+</button>
                <button type="button" onClick={() => setViewport(current => ({ ...current, scale: Math.max(12, current.scale / 1.2) }))} title="Zoom out">−</button>
            </div>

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

            <aside className="admin-floorplan-validation" aria-label="Structural validation">
                <header>
                    <strong>Structural validation</strong>
                    <span className={validation.errorCount > 0 ? "has-errors" : "is-valid"}>
                        {validation.errorCount} errors · {validation.warningCount} warnings
                    </span>
                </header>
                {validation.issues.length === 0 ? (
                    <p className="admin-floorplan-validation-empty">No structural issues detected.</p>
                ) : (
                    <div className="admin-floorplan-validation-list" role="list">
                        {validation.issues.map(issue => (
                            <button
                                key={issue.id}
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
                )}
            </aside>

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

            <div className="admin-floorplan-readout" aria-live="polite">
                <span>{cursorWorld ? `X ${cursorWorld.x.toFixed(2)} m · Z ${cursorWorld.z.toFixed(2)} m` : "Metric coordinates"}</span>
                <span>{structure.gridSize.toFixed(2)} m grid</span>
                <span>Wheel: zoom · Middle/Space drag: pan · Esc: cancel</span>
            </div>
        </div>
    );
}

function measureWall(wall: ManagedStructure["walls"][number]): number {
    return Math.hypot(
        wall.end.position.x - wall.start.position.x,
        wall.end.position.z - wall.start.position.z
    );
}
