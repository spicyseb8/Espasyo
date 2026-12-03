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
import { getStaircaseFootprint } from "../../../../shared/staircaseGeometry.ts";
import type {
    ManagedStructure,
    StructureStaircase
} from "./structureTypes";
import type { Point3 } from "./structureGeometry";
import {
    getWallMovementError,
    screenToWorld,
    zoomViewportAtPoint
} from "./floorPlanViewport";
import type { FloorPlanViewport } from "./floorPlanViewport";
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
    onToolChange,
    onSelectWall,
    onCommit,
    onDeleteWalls,
    onPlaceStaircase,
    onUndo,
    onRedo,
    onStatus,
    onBlueprintPositionChange,
    onBlueprintRotationChange,
    onCalibrationPoint,
    onCalibrationMove,
    onCalibrationCancel
}: AdminFloorPlan2DProps) {
    const rootRef = useRef<HTMLDivElement>(null);
    const spacePressed = useRef(false);
    const suppressClick = useRef(false);
    const didInitialFit = useRef(false);
    const dragRef = useRef<DragState | null>(null);
    const previousTool = useRef(tool);
    const [viewport, setViewport] = useState(INITIAL_VIEWPORT);
    const [size, setSize] = useState({ width: 1, height: 1 });
    const [cursorWorld, setCursorWorld] = useState<{ x: number; z: number } | null>(null);
    const [selectedWallIds, setSelectedWallIds] = useState<string[]>(
        selectedWallId ? [selectedWallId] : []
    );
    const [pendingWallStart, setPendingWallStart] = useState<Point3 | null>(null);
    const [wallChainStart, setWallChainStart] = useState<Point3 | null>(null);
    const [pendingRoomStart, setPendingRoomStart] = useState<Point3 | null>(null);
    const [pendingStairStart, setPendingStairStart] = useState<{
        point: Point3;
        regionId: string;
    } | null>(null);
    const [previewStructure, setPreviewStructure] = useState<ManagedStructure | null>(null);
    const [previewPoint, setPreviewPoint] = useState<Point3 | null>(null);
    const [lengthDraft, setLengthDraft] = useState("");
    const [fitRequested, setFitRequested] = useState(0);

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

    useEffect(() => {
        if (fitRequested > 0) fitToContent();
    }, [fitRequested, fitToContent]);

    useEffect(() => {
        if (didInitialFit.current || structure.walls.length === 0 || size.width <= 1 || size.height <= 1) return;
        didInitialFit.current = true;
        fitToContent();
    }, [fitToContent, size.height, size.width, structure.walls.length]);

    useEffect(() => {
        setSelectedWallIds(selectedWallId ? [selectedWallId] : []);
    }, [selectedWallId]);

    useEffect(() => {
        setLengthDraft(selectedWall ? measureWall(selectedWall).toFixed(2) : "");
    }, [selectedWall?.id, selectedWall?.start.position.x, selectedWall?.start.position.z,
        selectedWall?.end.position.x, selectedWall?.end.position.z]);

    useEffect(() => {
        if (previousTool.current === tool) return;
        previousTool.current = tool;
        setPendingWallStart(null);
        setWallChainStart(null);
        setPendingRoomStart(null);
        setPendingStairStart(null);
        setPreviewPoint(null);
    }, [tool]);

    const previewStair = useMemo(() => {
        if (!pendingStairStart || !previewPoint) return null;
        return createStaircaseFootprintPreview(
            pendingStairStart.point,
            previewPoint,
            structure.wallHeight,
            staircaseDimensions.treadDepth,
            staircaseDimensions.riserCount
        );
    }, [pendingStairStart, previewPoint, staircaseDimensions.riserCount, staircaseDimensions.treadDepth, structure.wallHeight]);

    const regionAt = (point: { x: number; z: number }) => regions.find(region =>
        region.corners.length >= 3 &&
        region.boundaryLoops.length > 0 &&
        pointInPolygon(new Vector3(point.x, 0, point.z), region.corners) &&
        !region.boundaryLoops.slice(1).some(loop =>
            pointInPolygon(new Vector3(point.x, 0, point.z), loop.corners)
        )
    ) ?? null;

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
        const cornerId = target.getAttribute("data-corner-id");
        if (cornerId) {
            const corner = structure.walls.flatMap(wall => [wall.start, wall.end])
                .find(item => item.id === cornerId);
            if (!corner) return false;
            setSelectedWallIds(structure.walls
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

        const wallId = target.getAttribute("data-wall-id");
        if (!wallId) return false;
        const selected = event.shiftKey
            ? selectedWallIds.includes(wallId)
                ? selectedWallIds.filter(id => id !== wallId)
                : [...selectedWallIds, wallId]
            : selectedWallIds.includes(wallId)
                ? selectedWallIds
                : [wallId];
        setSelectedWallIds(selected);
        onSelectWall(
            event.shiftKey || selected.length > 1
                ? selectedWallId ?? selected[0] ?? null
                : wallId
        );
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
            event.shiftKey ? onRedo() : onUndo();
        } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "y") {
            event.preventDefault();
            onRedo();
        } else if ((event.key === "Delete" || event.key === "Backspace") && selectedWallIds.length > 0) {
            event.preventDefault();
            onDeleteWalls(selectedWallIds);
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

    const width = size.width;
    const height = size.height;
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
                            fill="#dbeafe"
                            fillOpacity={0.5}
                            stroke="none"
                            pointerEvents="none"
                        />
                    ))}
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
                                    stroke={selected ? "#1788c9" : "#374151"}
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
                    {previewStair && (
                        <polygon
                            points={getStaircaseFootprint(
                                previewStair.candidate.position,
                                previewStair.width,
                                previewStair.length,
                                previewStair.candidate.rotationY
                            ).map(point => `${point.x},${point.z}`).join(" ")}
                            fill="#fbbf24"
                            fillOpacity={0.2}
                            stroke="#b7791f"
                            strokeWidth={2 / viewport.scale}
                            strokeDasharray={`${0.08} ${0.06}`}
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
                <button type="button" onClick={() => setFitRequested(value => value + 1)} title="Fit plan to view">Fit</button>
                <button type="button" onClick={() => setViewport(current => ({ ...current, scale: Math.min(240, current.scale * 1.2) }))} title="Zoom in">+</button>
                <button type="button" onClick={() => setViewport(current => ({ ...current, scale: Math.max(12, current.scale / 1.2) }))} title="Zoom out">−</button>
            </div>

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
