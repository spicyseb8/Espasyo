import { Vector3 } from "three";
import {
    createManagedStructure,
    type ManagedStructure,
    type StructureCorner,
    type StructureWall,
    type StructureElement
} from "./structureTypes.ts";
import type { Corner } from "../project-loader/engine/walls/Corner";
import type { Wall } from "../project-loader/engine/walls/WallTypes";
import { solveRegions } from "../project-loader/engine/regions/RegionSolver.ts";
import type { Region } from "../project-loader/engine/regions/Polygon.ts";

export interface Point3 {
    x: number;
    y: number;
    z: number;
}

export type StructureGeometryIdFactory = (key: string) => string;

export type WallMovementAxis = "x" | "z" | null;

export interface WallSegment {
    start: Point3;
    end: Point3;
}

export interface RoomPreviewGeometry {
    corners: [Point3, Point3, Point3, Point3];
    width: number;
    length: number;
    area: number;
}

export function getExteriorWallOutline(
    corners: StructureCorner[],
    walls: StructureWall[],
    regions: Array<{ boundaryLoops: Array<{ wallIds: string[] }> }>
): { corners: StructureCorner[]; walls: StructureWall[] } {
    if (regions.length === 0) {
        throw new Error("The first floor has no closed room boundaries to identify an exterior outline.");
    }

    const boundaryUseCount = new Map<string, number>();
    for (const region of regions) {
        for (const loop of region.boundaryLoops) {
            for (const wallId of loop.wallIds) {
                boundaryUseCount.set(wallId, (boundaryUseCount.get(wallId) ?? 0) + 1);
            }
        }
    }
    const exteriorWallIds = new Set(
        [...boundaryUseCount]
            .filter(([, useCount]) => useCount === 1)
            .map(([wallId]) => wallId)
    );
    const exteriorWalls = walls.filter(wall => exteriorWallIds.has(wall.id));
    if (exteriorWalls.length < 3) {
        throw new Error("The first floor's exterior boundary could not be identified reliably.");
    }

    const cornerById = new Map(corners.map(corner => [corner.id, corner]));
    const degreeByCorner = new Map<string, number>();
    for (const wall of exteriorWalls) {
        if (!cornerById.has(wall.start.id) || !cornerById.has(wall.end.id)) {
            throw new Error("The first floor's exterior boundary references missing corners.");
        }
        degreeByCorner.set(wall.start.id, (degreeByCorner.get(wall.start.id) ?? 0) + 1);
        degreeByCorner.set(wall.end.id, (degreeByCorner.get(wall.end.id) ?? 0) + 1);
    }
    if ([...degreeByCorner.values()].some(degree => degree !== 2)) {
        throw new Error("The first floor's exterior walls do not form closed boundary loops.");
    }

    const exteriorCorners = corners.filter(corner => degreeByCorner.has(corner.id));
    return { corners: exteriorCorners, walls: exteriorWalls };
}

export function createManagedStructureFromExteriorOutline(
    source: ManagedStructure
): ManagedStructure {
    const corners: Corner[] = source.corners.map(corner => ({
        id: corner.id,
        position: new Vector3(corner.position.x, corner.position.y, corner.position.z)
    }));
    const walls: Wall[] = source.walls.map(wall => ({
        id: wall.id,
        start: {
            id: wall.start.id,
            position: new Vector3(wall.start.position.x, wall.start.position.y, wall.start.position.z)
        },
        end: {
            id: wall.end.id,
            position: new Vector3(wall.end.position.x, wall.end.position.y, wall.end.position.z)
        }
    }));
    const outline = getExteriorWallOutline(
        source.corners,
        source.walls,
        solveRegions(corners, walls)
    );
    const newCornerIds = new Map(
        outline.corners.map(corner => [corner.id, crypto.randomUUID()])
    );
    const getNewCornerId = (cornerId: string): string => {
        const newId = newCornerIds.get(cornerId);
        if (!newId) {
            throw new Error("The exterior boundary references a corner that could not be copied.");
        }
        return newId;
    };
    const copied = createManagedStructure(source.projectId, source.projectName, source.ownerId);
    copied.corners = outline.corners.map(corner => ({
        id: getNewCornerId(corner.id),
        position: { ...corner.position }
    }));
    copied.walls = outline.walls.map(wall => ({
        id: crypto.randomUUID(),
        start: {
            id: getNewCornerId(wall.start.id),
            position: { ...wall.start.position }
        },
        end: {
            id: getNewCornerId(wall.end.id),
            position: { ...wall.end.position }
        }
    }));
    copied.wallHeight = source.wallHeight;
    copied.wallThickness = source.wallThickness;
    copied.gridSize = source.gridSize;
    copied.snapEnabled = source.snapEnabled;
    return copied;
}

export function getRoomPreviewGeometry(start: Point3, end: Point3): RoomPreviewGeometry {
    const minX = Math.min(start.x, end.x);
    const maxX = Math.max(start.x, end.x);
    const minZ = Math.min(start.z, end.z);
    const maxZ = Math.max(start.z, end.z);
    const width = maxX - minX;
    const length = maxZ - minZ;

    return {
        corners: [
            { x: minX, y: 0, z: minZ },
            { x: maxX, y: 0, z: minZ },
            { x: maxX, y: 0, z: maxZ },
            { x: minX, y: 0, z: maxZ }
        ],
        width,
        length,
        area: width * length
    };
}

function distance(a: Point3, b: Point3): number {
    return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

export function snapToGrid(point: Point3, gridSize: number): Point3 {
    return {
        x: Math.round(point.x / gridSize) * gridSize,
        y: point.y,
        z: Math.round(point.z / gridSize) * gridSize
    };
}

export function snapToCorner(point: Point3, corners: StructureCorner[], radius = 0.15): Point3 {
    let nearest: Point3 | null = null;
    let nearestDistance = radius;
    for (const corner of corners) {
        const currentDistance = distance(point, corner.position);
        if (currentDistance < nearestDistance) {
            nearestDistance = currentDistance;
            nearest = corner.position;
        }
    }
    return nearest ? { ...nearest } : { ...point };
}

export function findNearestWallEndpoint(
    point: Point3,
    corners: StructureCorner[],
    walls: StructureWall[],
    radius = 0.35
): StructureCorner | null {
    let nearest: StructureCorner | null = null;
    let nearestDistance = radius;
    const candidates = new Map<string, StructureCorner>();
    for (const corner of corners) candidates.set(corner.id, corner);
    for (const wall of walls) {
        candidates.set(wall.start.id, wall.start);
        candidates.set(wall.end.id, wall.end);
    }
    for (const corner of candidates.values()) {
        const currentDistance = distance(point, corner.position);
        if (currentDistance < nearestDistance) {
            nearestDistance = currentDistance;
            nearest = corner;
        }
    }
    return nearest;
}

export function snapToWallEndpoint(point: Point3, walls: StructureWall[], radius = 0.35): Point3 {
    let nearest: Point3 | null = null;
    let nearestDistance = radius;
    for (const wall of walls) {
        for (const endpoint of [wall.start.position, wall.end.position]) {
            const currentDistance = distance(point, endpoint);
            if (currentDistance < nearestDistance) {
                nearestDistance = currentDistance;
                nearest = endpoint;
            }
        }
    }
    return nearest ? { ...nearest } : { ...point };
}

export function closestPointOnWall(point: Point3, wall: StructureWall): Point3 {
    const start = wall.start.position;
    const end = wall.end.position;
    const dx = end.x - start.x;
    const dz = end.z - start.z;
    const lengthSquared = dx * dx + dz * dz;
    if (lengthSquared === 0) return { ...start };
    const t = Math.max(0, Math.min(1,
        ((point.x - start.x) * dx + (point.z - start.z) * dz) / lengthSquared
    ));
    return { x: start.x + dx * t, y: 0, z: start.z + dz * t };
}

export function resolveWallDrawingPoint(
    point: Point3,
    structure: ManagedStructure,
    snapCornerId: string | null = null,
    hostWallId: string | null = null
): Point3 {
    if (snapCornerId) {
        const corner = structure.corners.find(item => item.id === snapCornerId) ??
            structure.walls.flatMap(wall => [wall.start, wall.end])
                .find(endpoint => endpoint.id === snapCornerId);
        if (corner) return { ...corner.position };
    }

    const hostWall = hostWallId
        ? structure.walls.find(wall => wall.id === hostWallId)
        : undefined;
    if (hostWall) {
        return closestPointOnWall(point, hostWall);
    }

    let snapped = snapToGrid(point, structure.gridSize);
    snapped = snapToWallEndpoint(snapped, structure.walls);
    return snapToCorner(snapped, structure.corners);
}

export function snapToWall(point: Point3, walls: StructureWall[], radius = 0.35): Point3 {
    let nearest = { ...point };
    let nearestDistance = radius;
    for (const wall of walls) {
        const projected = closestPointOnWall(point, wall);
        const currentDistance = distance(point, projected);
        if (currentDistance < nearestDistance) {
            nearestDistance = currentDistance;
            nearest = projected;
        }
    }
    return nearest;
}

export function snap90Degrees(start: Point3, end: Point3, tolerance = 0.2): Point3 {
    const dx = end.x - start.x;
    const dz = end.z - start.z;
    if (Math.abs(dz) < tolerance) return { ...end, z: start.z };
    if (Math.abs(dx) < tolerance) return { ...end, x: start.x };
    return { ...end };
}

export function getWallMovementAxis(
    wall: StructureWall,
    tolerance = 0.001
): WallMovementAxis {
    const dx = wall.end.position.x - wall.start.position.x;
    const dz = wall.end.position.z - wall.start.position.z;
    if (Math.hypot(dx, dz) <= tolerance) return null;
    if (Math.abs(dz) <= tolerance) return "z";
    if (Math.abs(dx) <= tolerance) return "x";
    return null;
}

export function constrainWallMovementDelta(
    delta: { x: number; z: number },
    axis: WallMovementAxis
): { x: number; z: number } {
    if (axis === "x") return { x: delta.x, z: 0 };
    if (axis === "z") return { x: 0, z: delta.z };
    return { x: delta.x, z: delta.z };
}

export function snapAxisAlignedWallDelta(
    structure: Pick<ManagedStructure, "corners" | "walls" | "gridSize" | "snapEnabled">,
    wallId: string,
    delta: { x: number; z: number },
    axis: Exclude<WallMovementAxis, null>,
    tolerance: number
): { x: number; z: number } {
    const constrained = constrainWallMovementDelta(delta, axis);
    if (!structure.snapEnabled || tolerance <= 0) return constrained;
    const wall = structure.walls.find(item => item.id === wallId);
    if (!wall) return constrained;

    const coordinate = axis === "x" ? "x" : "z";
    const lockedCoordinate = axis === "x" ? "z" : "x";
    const candidates = new Map<string, StructureCorner>();
    for (const corner of structure.corners) candidates.set(corner.id, corner);
    for (const candidateWall of structure.walls) {
        candidates.set(candidateWall.start.id, candidateWall.start);
        candidates.set(candidateWall.end.id, candidateWall.end);
    }

    const endpointIds = new Set([wall.start.id, wall.end.id]);
    const otherWalls = structure.walls.filter(item => item.id !== wallId);
    const snapCandidates: Array<{ delta: number; residual: number; priority: number }> = [];
    const consider = (targetDelta: number, residual: number, priority: number) => {
        if (residual <= tolerance) {
            snapCandidates.push({ delta: targetDelta, residual, priority });
        }
    };

    for (const endpoint of [wall.start, wall.end]) {
        const movedPoint = {
            x: endpoint.position.x + constrained.x,
            y: 0,
            z: endpoint.position.z + constrained.z
        };
        const movedCoordinate = movedPoint[coordinate];

        if (structure.gridSize > 0) {
            const gridCoordinate = Math.round(movedCoordinate / structure.gridSize) * structure.gridSize;
            consider(
                gridCoordinate - endpoint.position[coordinate],
                Math.abs(gridCoordinate - movedCoordinate),
                3
            );
        }

        for (const corner of candidates.values()) {
            if (endpointIds.has(corner.id)) continue;
            const coordinateDelta = corner.position[coordinate] - endpoint.position[coordinate];
            const alignmentResidual = Math.abs(coordinateDelta - constrained[coordinate]);
            consider(coordinateDelta, alignmentResidual, 2);

            if (Math.abs(corner.position[lockedCoordinate] - movedPoint[lockedCoordinate]) <= tolerance) {
                consider(coordinateDelta, alignmentResidual, 0);
            }
        }

        for (const otherWall of otherWalls) {
            const projected = closestPointOnWall(movedPoint, otherWall);
            const lockedDistance = Math.abs(projected[lockedCoordinate] - movedPoint[lockedCoordinate]);
            const targetDelta = projected[coordinate] - endpoint.position[coordinate];
            const residual = Math.abs(targetDelta - constrained[coordinate]);
            if (lockedDistance <= tolerance) consider(targetDelta, residual, 1);
        }
    }

    const best = snapCandidates.sort((a, b) =>
        a.residual - b.residual || a.priority - b.priority
    )[0];
    if (!best) return constrained;
    return axis === "x"
        ? { x: best.delta, z: 0 }
        : { x: 0, z: best.delta };
}

export function findExistingCorner(point: Point3, corners: StructureCorner[], tolerance = 0.05): StructureCorner | null {
    let nearest: StructureCorner | null = null;
    let nearestDistance = tolerance;
    for (const corner of corners) {
        const currentDistance = distance(point, corner.position);
        if (currentDistance < nearestDistance) {
            nearestDistance = currentDistance;
            nearest = corner;
        }
    }
    return nearest;
}

export function findOrCreateCorner(point: Point3, corners: StructureCorner[]): { corners: StructureCorner[]; corner: StructureCorner } {
    const existing = findExistingCorner(point, corners);
    if (existing) return { corners, corner: existing };
    const corner = { id: crypto.randomUUID(), position: { ...point } };
    return { corners: [...corners, corner], corner };
}

export function getStructureCornerCandidates(
    structure: Pick<ManagedStructure, "corners" | "walls">
): StructureCorner[] {
    const corners = [...structure.corners];
    const knownIds = new Set(corners.map(corner => corner.id));
    for (const wall of structure.walls) {
        for (const endpoint of [wall.start, wall.end]) {
            if (knownIds.has(endpoint.id)) continue;
            knownIds.add(endpoint.id);
            corners.push(endpoint);
        }
    }
    return corners;
}

export function reconcileFloorFinishAssignments(
    previous: ManagedStructure,
    next: ManagedStructure
): ManagedStructure {
    if (previous.walls === next.walls && previous.corners === next.corners) {
        return next;
    }

    const getRegions = (structure: ManagedStructure): Region[] => {
        const corners: Corner[] = getStructureCornerCandidates(structure).map(corner => ({
            id: corner.id,
            position: new Vector3(
                corner.position.x,
                corner.position.y,
                corner.position.z
            )
        }));
        const walls: Wall[] = structure.walls.map(wall => ({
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
        return solveRegions(corners, walls);
    };

    const previousRegions = getRegions(previous);
    const nextRegions = getRegions(next);
    const nextRegionsById = new Map(nextRegions.map(region => [region.id, region]));
    const previousFinishes = previous.floorFinishes ?? {};
    const nextFinishes = next.floorFinishes ?? {};
    const explicitAssignments = new Set(
        nextRegions
            .filter(region => nextFinishes[region.id] !== previousFinishes[region.id])
            .map(region => region.id)
    );
    const previousWallsById = new Map(previous.walls.map(wall => [wall.id, wall]));
    const finishSources = previousRegions.flatMap(region => {
        const materialId = previousFinishes[region.id];
        if (
            !materialId ||
            nextFinishes[region.id] !== materialId
        ) {
            return [];
        }

        const boundaryWallIds = new Set(
            region.boundaryLoops.flatMap(loop => loop.wallIds)
        );
        const rankedTargets = nextRegions.map(candidate => {
            const candidateWallIds = new Set(
                candidate.boundaryLoops.flatMap(loop => loop.wallIds)
            );
            const sharedBoundaryLength = [...boundaryWallIds].reduce((total, wallId) => {
                if (!candidateWallIds.has(wallId)) return total;
                const wall = previousWallsById.get(wallId);
                return total + (wall ? wallLength(wall) : 0);
            }, 0);
            return { region: candidate, sharedBoundaryLength };
        }).filter(candidate => candidate.sharedBoundaryLength > 0);

        // On a split, preserve the assignment on the child with the greatest shared boundary.
        rankedTargets.sort((a, b) =>
            b.sharedBoundaryLength - a.sharedBoundaryLength ||
            b.region.area - a.region.area ||
            a.region.id.localeCompare(b.region.id)
        );
        const target = nextRegionsById.get(region.id) ?? rankedTargets[0]?.region;
        if (!target) return [];

        const candidate = rankedTargets.find(item => item.region.id === target.id);
        return [{
            source: region,
            materialId,
            target,
            sharedBoundaryLength: candidate?.sharedBoundaryLength ?? Number.POSITIVE_INFINITY
        }];
    });

    const sourcesByTargetId = new Map<string, typeof finishSources>();
    for (const source of finishSources) {
        const sources = sourcesByTargetId.get(source.target.id) ?? [];
        sources.push(source);
        sourcesByTargetId.set(source.target.id, sources);
    }

    const floorFinishes = { ...nextFinishes };
    for (const [targetId, sources] of sourcesByTargetId) {
        if (explicitAssignments.has(targetId)) continue;

        const rankedSources = [...sources].sort((a, b) =>
            b.sharedBoundaryLength - a.sharedBoundaryLength ||
            b.source.area - a.source.area ||
            a.source.id.localeCompare(b.source.id)
        );
        const selectedMaterialId = rankedSources[0].materialId;
        floorFinishes[targetId] = selectedMaterialId;
        for (const source of sources) {
            if (source.source.id !== targetId) {
                delete floorFinishes[source.source.id];
            }
        }

        const hasConflictingAssignments = sources.some(
            source => source.materialId !== selectedMaterialId
        );
        // Conflicting merge finishes use one deterministic choice; the others remain as orphaned metadata.
        if (hasConflictingAssignments) {
            for (const source of sources) {
                if (
                    source.materialId !== selectedMaterialId &&
                    source.source.id !== targetId
                ) {
                    floorFinishes[source.source.id] = source.materialId;
                }
            }
        }
    }

    return { ...next, floorFinishes };
}

export interface StructureSnapResult {
    point: Point3;
    cornerId: string | null;
    wallId: string | null;
    alignedX: number | null;
    alignedZ: number | null;
}

export function snapPointToStructure(
    point: Point3,
    structure: Pick<ManagedStructure, "corners" | "walls">,
    tolerance: number,
    includeWallProjection = true
): StructureSnapResult {
    if (!Number.isFinite(tolerance) || tolerance < 0) {
        throw new RangeError("Snap tolerance must be a non-negative finite number.");
    }

    const nearestEndpoint = findNearestWallEndpoint(
        point,
        structure.corners,
        structure.walls,
        tolerance
    );
    if (nearestEndpoint) {
        return {
            point: { ...nearestEndpoint.position },
            cornerId: nearestEndpoint.id,
            wallId: null,
            alignedX: nearestEndpoint.position.x,
            alignedZ: nearestEndpoint.position.z
        };
    }

    if (includeWallProjection) {
        let nearestWall: StructureWall | null = null;
        let nearestPoint: Point3 | null = null;
        let nearestDistance = tolerance;
        for (const wall of structure.walls) {
            const projected = closestPointOnWall(point, wall);
            const currentDistance = Math.hypot(
                point.x - projected.x,
                point.z - projected.z
            );
            if (currentDistance < nearestDistance) {
                nearestWall = wall;
                nearestPoint = projected;
                nearestDistance = currentDistance;
            }
        }
        if (nearestWall && nearestPoint) {
            return {
                point: nearestPoint,
                cornerId: null,
                wallId: nearestWall.id,
                alignedX: null,
                alignedZ: null
            };
        }
    }

    let alignedX: number | null = null;
    let alignedZ: number | null = null;
    let nearestXDistance = tolerance;
    let nearestZDistance = tolerance;
    for (const corner of getStructureCornerCandidates(structure)) {
        const xDistance = Math.abs(point.x - corner.position.x);
        const zDistance = Math.abs(point.z - corner.position.z);
        if (xDistance < nearestXDistance) {
            alignedX = corner.position.x;
            nearestXDistance = xDistance;
        }
        if (zDistance < nearestZDistance) {
            alignedZ = corner.position.z;
            nearestZDistance = zDistance;
        }
    }

    return {
        point: {
            x: alignedX ?? point.x,
            y: point.y,
            z: alignedZ ?? point.z
        },
        cornerId: null,
        wallId: null,
        alignedX,
        alignedZ
    };
}

export function addWallSegmentBetweenPoints(
    structure: ManagedStructure,
    startPoint: Point3,
    endPoint: Point3
): ManagedStructure {
    const start = findOrCreateCorner(startPoint, getStructureCornerCandidates(structure));
    const end = findOrCreateCorner(endPoint, start.corners);
    return addWallSegmentToStructure(
        { ...structure, corners: end.corners },
        start.corner,
        end.corner
    );
}

export function addWallLoopToStructure(
    structure: ManagedStructure,
    points: Point3[]
): ManagedStructure {
    let next = structure;
    const corners = points.map(point => {
        const found = findOrCreateCorner(point, getStructureCornerCandidates(next));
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
    return next;
}

export function getUniqueCornersById(corners: StructureCorner[]): StructureCorner[] {
    const seen = new Set<string>();
    return corners.filter(corner => {
        if (seen.has(corner.id)) return false;
        seen.add(corner.id);
        return true;
    });
}

function orientation(a: Point3, b: Point3, c: Point3): number {
    return (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
}

export interface SegmentIntersection {
    wallId: string;
    point: Point3;
    parameter: number;
}

export function findSegmentIntersections(start: Point3, end: Point3, walls: StructureWall[]): SegmentIntersection[] {
    const intersections: SegmentIntersection[] = [];
    const dx1 = end.x - start.x;
    const dz1 = end.z - start.z;
    for (const wall of walls) {
        const a = wall.start.position;
        const b = wall.end.position;
        const dx2 = b.x - a.x;
        const dz2 = b.z - a.z;
        const denominator = dx1 * dz2 - dz1 * dx2;
        const ax = a.x - start.x;
        const az = a.z - start.z;
        if (Math.abs(denominator) < 0.000001) {
            if (Math.abs(ax * dz1 - az * dx1) > 0.000001) continue;
            const lengthSquared = dx1 * dx1 + dz1 * dz1;
            if (lengthSquared <= 0.000001) continue;
            for (const endpoint of [a, b]) {
                const parameter = ((endpoint.x - start.x) * dx1 + (endpoint.z - start.z) * dz1) / lengthSquared;
                if (parameter >= -0.000001 && parameter <= 1.000001) {
                    intersections.push({
                        wallId: wall.id,
                        point: { ...endpoint },
                        parameter: Math.max(0, Math.min(1, parameter))
                    });
                }
            }
            for (const endpoint of [start, end]) {
                const endpointParameter = ((endpoint.x - a.x) * dx2 + (endpoint.z - a.z) * dz2) /
                    (dx2 * dx2 + dz2 * dz2);
                if (
                    endpointParameter >= -0.000001 &&
                    endpointParameter <= 1.000001 &&
                    Math.abs((endpoint.x - a.x) * dz2 - (endpoint.z - a.z) * dx2) <= 0.000001
                ) {
                    intersections.push({
                        wallId: wall.id,
                        point: { ...endpoint },
                        parameter: endpoint === start ? 0 : 1
                    });
                }
            }
            continue;
        }
        const t = (ax * dz2 - az * dx2) / denominator;
        const u = (ax * dz1 - az * dx1) / denominator;
        if (t < -0.000001 || t > 1.000001 || u < -0.000001 || u > 1.000001) continue;
        intersections.push({
            wallId: wall.id,
            point: { x: start.x + t * dx1, y: 0, z: start.z + t * dz1 },
            parameter: t
        });
    }
    return intersections.sort((a, b) => a.parameter - b.parameter);
}

export function splitWall(wall: StructureWall, splitCorner: StructureCorner): [StructureWall, StructureWall] {
    return [
        {
            ...wall,
            start: wall.start,
            end: { id: splitCorner.id, position: { ...splitCorner.position } }
        },
        {
            ...wall,
            id: crypto.randomUUID(),
            start: { id: splitCorner.id, position: { ...splitCorner.position } },
            end: wall.end
        }
    ];
}

export interface SplitStructureWallResult {
    structure: ManagedStructure;
    firstWallId: string;
    secondWallId: string;
}

export function splitStructureWallAtPoint(
    structure: ManagedStructure,
    wallId: string,
    point: Point3
): SplitStructureWallResult | null {
    const wall = structure.walls.find(item => item.id === wallId);
    if (!wall || !Number.isFinite(point.x) || !Number.isFinite(point.z)) return null;

    const dx = wall.end.position.x - wall.start.position.x;
    const dz = wall.end.position.z - wall.start.position.z;
    const lengthSquared = dx * dx + dz * dz;
    if (lengthSquared <= 0.000001) return null;

    const parameter = Math.max(0, Math.min(1, (
        (point.x - wall.start.position.x) * dx +
        (point.z - wall.start.position.z) * dz
    ) / lengthSquared));
    const length = Math.sqrt(lengthSquared);
    if (parameter * length <= 0.01 || (1 - parameter) * length <= 0.01) return null;

    const projectedPoint = {
        x: wall.start.position.x + parameter * dx,
        y: wall.start.position.y,
        z: wall.start.position.z + parameter * dz
    };
    const existingCorner = [
        ...structure.corners,
        ...structure.walls.flatMap(item => [item.start, item.end])
    ].find(corner =>
        Math.hypot(
            corner.position.x - projectedPoint.x,
            corner.position.z - projectedPoint.z
        ) <= 0.001
    );
    const splitCorner: StructureCorner = existingCorner
        ? { ...existingCorner, position: { ...existingCorner.position } }
        : { id: crypto.randomUUID(), position: projectedPoint };
    const [first, second] = splitWall(wall, splitCorner);
    const walls = structure.walls.flatMap(item =>
        item.id === wallId ? [first, second] : [item]
    );
    const assignElements = <T extends { wallId: string; position: Point3 }>(elements: T[]): T[] =>
        elements.map(element => {
            if (element.wallId !== wallId) return element;
            const elementParameter = Math.max(0, Math.min(1, (
                (element.position.x - wall.start.position.x) * dx +
                (element.position.z - wall.start.position.z) * dz
            ) / lengthSquared));
            return {
                ...element,
                wallId: elementParameter <= parameter ? first.id : second.id
            };
        });
    const wallFinishes = { ...structure.wallFinishes };
    const finishes = wallFinishes[wallId];
    if (finishes) wallFinishes[second.id] = { ...finishes };

    return {
        firstWallId: first.id,
        secondWallId: second.id,
        structure: {
            ...structure,
            corners: structure.corners.some(corner => corner.id === splitCorner.id)
                ? structure.corners.map(corner =>
                    corner.id === splitCorner.id ? splitCorner : corner
                )
                : [...structure.corners, splitCorner],
            walls,
            doors: assignElements(structure.doors),
            windows: assignElements(structure.windows),
            openings: assignElements(structure.openings),
            wallFinishes
        }
    };
}

export function removeDuplicateWalls(walls: StructureWall[]): StructureWall[] {
    const unique: StructureWall[] = [];
    for (const wall of walls) {
        const duplicate = unique.some(other =>
            (other.start.id === wall.start.id && other.end.id === wall.end.id)
            || (other.start.id === wall.end.id && other.end.id === wall.start.id)
        );
        if (!duplicate) unique.push(wall);
    }
    return unique;
}

function areCollinear(a: Point3, b: Point3, c: Point3): boolean {
    const ab = Math.hypot(b.x - a.x, b.z - a.z);
    const bc = Math.hypot(c.x - b.x, c.z - b.z);
    if (ab === 0 || bc === 0) return false;
    const cross = Math.abs(orientation(a, b, c));
    return cross / (ab * bc) < 0.0001;
}

export function mergeCollinearWalls(
    corners: StructureCorner[],
    walls: StructureWall[],
    protectedWallIds: ReadonlySet<string> = new Set()
): { corners: StructureCorner[]; walls: StructureWall[] } {
    let nextWalls = [...walls];
    let nextCorners = [...corners];
    let changed = true;
    while (changed) {
        changed = false;
        for (const corner of [...nextCorners]) {
            const connected = nextWalls.filter(wall => wall.start.id === corner.id || wall.end.id === corner.id);
            if (connected.length !== 2 || connected.some(wall => protectedWallIds.has(wall.id))) continue;
            const wallA = connected[0];
            const wallB = connected[1];
            const otherA = wallA.start.id === corner.id ? wallA.end : wallA.start;
            const otherB = wallB.start.id === corner.id ? wallB.end : wallB.start;
            if (!areCollinear(otherA.position, corner.position, otherB.position)) continue;
            nextWalls = nextWalls.filter(wall => wall.id !== wallA.id && wall.id !== wallB.id);
            nextWalls.push({
                ...wallB,
                ...wallA,
                id: wallA.id,
                start: otherA,
                end: otherB
            });
            nextCorners = nextCorners.filter(item => item.id !== corner.id);
            changed = true;
            break;
        }
    }
    return { corners: nextCorners, walls: removeDuplicateWalls(nextWalls) };
}

export interface NormalizeStructureResult {
    corners: StructureCorner[];
    walls: StructureWall[];
    reassignedElements: { doors: StructureElement[]; windows: StructureElement[] };
}

export function normalizeStructure(
    structure: ManagedStructure,
    additionalProtectedWallIds: ReadonlySet<string> = new Set()
): NormalizeStructureResult {
    let corners = [...structure.corners];
    let walls = removeDuplicateWalls(structure.walls);
    const doors = structure.doors.map(element => ({ ...element }));
    const windows = structure.windows.map(element => ({ ...element }));

    // Existing elements retain their wall when host wall IDs survive normalization.
    // Split walls are handled separately by placeWall and preserve stable host IDs for existing elements.
    const protectedWallIds = new Set([
        ...additionalProtectedWallIds,
        ...doors.map(element => element.wallId),
        ...windows.map(element => element.wallId),
        ...(structure.openings ?? []).map(element => element.wallId),
        ...Object.keys(structure.wallFinishes ?? {})
    ]);
    const merged = mergeCollinearWalls(corners, walls, protectedWallIds);
    corners = merged.corners;
    walls = merged.walls;

    // Remove orphaned corners only after structural cleanup.
    const usedCornerIds = new Set(walls.flatMap(wall => [wall.start.id, wall.end.id]));
    corners = corners.filter(corner => usedCornerIds.has(corner.id));

    return {
        corners,
        walls,
        reassignedElements: { doors, windows }
    };
}

export function wallLength(wall: StructureWall): number {
    return distance(wall.start.position, wall.end.position);
}

export function wallSurfaceArea(wall: StructureWall, height: number): number {
    return wallLength(wall) * height;
}

export function getHostedWallElementError(structure: ManagedStructure): string | null {
    const wallsById = new Map(structure.walls.map(wall => [wall.id, wall]));
    const collections = [
        ["Door", structure.doors],
        ["Window", structure.windows],
        ["Opening", structure.openings]
    ] as const;
    for (const [label, elements] of collections) {
        for (const element of elements) {
            const wall = wallsById.get(element.wallId);
            if (!wall) return `${label.toLowerCase()} ${element.id} references a missing wall.`;
            const length = wallLength(wall);
            const dx = wall.end.position.x - wall.start.position.x;
            const dz = wall.end.position.z - wall.start.position.z;
            const t = length === 0
                ? 0
                : Math.max(0, Math.min(1,
                    ((element.position.x - wall.start.position.x) * dx +
                        (element.position.z - wall.start.position.z) * dz) / (length * length)
                ));
            const width = "wallWidth" in element && element.wallWidth
                ? element.wallWidth
                : element.width;
            if (
                !Number.isFinite(width) ||
                width <= 0 ||
                length + 0.001 < width ||
                t * length < width / 2 - 0.001 ||
                (1 - t) * length < width / 2 - 0.001
            ) {
                return `${label} ${element.id} no longer fits on its host wall.`;
            }
        }
    }
    return null;
}

export function removeStructureWalls(
    structure: ManagedStructure,
    wallIds: string[]
): { structure: ManagedStructure; attachedElementCount: number; wallFinishCount: number } {
    const removedIds = new Set(wallIds);
    const attachedElementCount = [
        ...structure.doors.filter(item => removedIds.has(item.wallId)),
        ...structure.windows.filter(item => removedIds.has(item.wallId)),
        ...structure.openings.filter(item => removedIds.has(item.wallId))
    ].length;
    const wallFinishCount = wallIds.filter(wallId => structure.wallFinishes[wallId] !== undefined).length;
    const walls = structure.walls.filter(wall => !removedIds.has(wall.id));
    const usedCornerIds = new Set(walls.flatMap(wall => [wall.start.id, wall.end.id]));
    const wallFinishes = { ...structure.wallFinishes };
    for (const wallId of removedIds) delete wallFinishes[wallId];
    return {
        attachedElementCount,
        wallFinishCount,
        structure: {
            ...structure,
            walls,
            corners: structure.corners.filter(corner => usedCornerIds.has(corner.id)),
            doors: structure.doors.filter(item => !removedIds.has(item.wallId)),
            windows: structure.windows.filter(item => !removedIds.has(item.wallId)),
            openings: structure.openings.filter(item => !removedIds.has(item.wallId)),
            wallFinishes
        }
    };
}

export function moveStructureWall(
    structure: ManagedStructure,
    wallId: string,
    delta: { x: number; z: number }
): ManagedStructure {
    const wall = structure.walls.find(item => item.id === wallId);
    if (!wall) return structure;
    return moveStructureWalls(structure, [wallId], delta);
}

export type WallEndpointSide = "start" | "end";

export function getWallsAtStructureCorner(
    structure: Pick<ManagedStructure, "walls">,
    cornerId: string
): StructureWall[] {
    return structure.walls.filter(wall =>
        wall.start.id === cornerId || wall.end.id === cornerId
    );
}

export function projectWallEndpointPosition(
    wall: StructureWall,
    endpoint: WallEndpointSide,
    requestedPosition: Point3
): Point3 | null {
    const moving = endpoint === "start" ? wall.start : wall.end;
    const fixed = endpoint === "start" ? wall.end : wall.start;
    const dx = moving.position.x - fixed.position.x;
    const dz = moving.position.z - fixed.position.z;
    const length = Math.hypot(dx, dz);
    if (
        length <= 0.001 ||
        !Number.isFinite(requestedPosition.x) ||
        !Number.isFinite(requestedPosition.z)
    ) return null;

    const direction = { x: dx / length, z: dz / length };
    const requestedDistance =
        (requestedPosition.x - fixed.position.x) * direction.x +
        (requestedPosition.z - fixed.position.z) * direction.z;
    if (!Number.isFinite(requestedDistance) || requestedDistance <= 0.001) return null;

    return {
        x: fixed.position.x + direction.x * requestedDistance,
        y: moving.position.y,
        z: fixed.position.z + direction.z * requestedDistance
    };
}

export function moveStructureWallEndpoint(
    structure: ManagedStructure,
    wallId: string,
    endpoint: WallEndpointSide,
    requestedPosition: Point3,
    idFactory: StructureGeometryIdFactory = () => crypto.randomUUID()
): ManagedStructure {
    const wall = structure.walls.find(item => item.id === wallId);
    if (!wall) return structure;
    const movedPosition = projectWallEndpointPosition(wall, endpoint, requestedPosition);
    if (!movedPosition) return structure;

    const oldMoving = endpoint === "start" ? wall.start.position : wall.end.position;
    if (distance(oldMoving, movedPosition) <= 0.001) return structure;

    const movedCorner: StructureCorner = {
        id: idFactory(`endpoint-move:${wallId}:${endpoint}:corner`),
        position: movedPosition
    };
    const movingCorner = endpoint === "start" ? wall.start : wall.end;
    const fixedCorner = endpoint === "start" ? wall.end : wall.start;
    const directionLength = Math.hypot(
        movingCorner.position.x - fixedCorner.position.x,
        movingCorner.position.z - fixedCorner.position.z
    );
    const direction = {
        x: (movingCorner.position.x - fixedCorner.position.x) / directionLength,
        z: (movingCorner.position.z - fixedCorner.position.z) / directionLength
    };
    const endpointShift =
        (movedPosition.x - oldMoving.x) * direction.x +
        (movedPosition.z - oldMoving.z) * direction.z;
    const plans: Array<{
        wall: StructureWall;
        start: StructureCorner;
        end: StructureCorner;
    }> = [{
        wall,
        start: endpoint === "start" ? movedCorner : wall.start,
        end: endpoint === "end" ? movedCorner : wall.end
    }];
    const attachedCollinear = getWallsAtStructureCorner(structure, movingCorner.id)
        .filter(attached =>
            attached.id !== wallId &&
            classifyWallAttachment(wall, attached) === "collinear"
        );
    let continuedAlongAxis = false;
    for (const attached of attachedCollinear) {
        const far = attached.start.id === movingCorner.id ? attached.end : attached.start;
        const farOffset = {
            x: far.position.x - movingCorner.position.x,
            z: far.position.z - movingCorner.position.z
        };
        const farDistance = farOffset.x * direction.x + farOffset.z * direction.z;
        if (farDistance <= 0.001) continue;
        if (continuedAlongAxis || farDistance - endpointShift <= 0.001) return structure;
        continuedAlongAxis = true;
        plans.push({
            wall: attached,
            start: attached.start.id === movingCorner.id ? movedCorner : attached.start,
            end: attached.end.id === movingCorner.id ? movedCorner : attached.end
        });
    }

    const changedWallIds = new Set(plans.map(plan => plan.wall.id));
    const candidate: ManagedStructure = {
        ...structure,
        walls: structure.walls.filter(item => !changedWallIds.has(item.id)),
        doors: structure.doors.filter(item => !changedWallIds.has(item.wallId)),
        windows: structure.windows.filter(item => !changedWallIds.has(item.wallId)),
        openings: structure.openings.filter(item => !changedWallIds.has(item.wallId))
    };
    const changedSourceById = new Map<string, StructureWall>(
        plans.map(plan => [plan.wall.id, plan.wall])
    );
    let next = candidate;
    for (let planIndex = 0; planIndex < plans.length; planIndex += 1) {
        const plan = plans[planIndex];
        next = addWallSegmentToStructure(next, plan.start, plan.end, key => {
            if (key === "inserted-wall:0") {
                changedWallIds.add(plan.wall.id);
                return plan.wall.id;
            }
            const id = idFactory(
                `endpoint-move:${wallId}:${endpoint}:plan:${planIndex}:${key}`
            );
            if (key.startsWith("inserted-wall:")) {
                changedWallIds.add(id);
                changedSourceById.set(id, plan.wall);
            } else if (key.startsWith("split-wall:")) {
                for (const [changedId, sourceWall] of changedSourceById) {
                    if (key.startsWith(`split-wall:${changedId}:`)) {
                        changedWallIds.add(id);
                        changedSourceById.set(id, sourceWall);
                        break;
                    }
                }
            }
            return id;
        }, changedWallIds);
    }

    const walls = next.walls.map(item => {
        const sourceWall = changedSourceById.get(item.id);
        return sourceWall ? { ...sourceWall, ...item } : item;
    });
    for (const plan of plans) {
        const plannedWalls = walls.filter(item =>
            changedSourceById.get(item.id) === plan.wall
        );
        const expectedLength = distance(plan.start.position, plan.end.position);
        const actualLength = plannedWalls.reduce((total, item) => total + wallLength(item), 0);
        if (
            plannedWalls.length === 0 ||
            Math.abs(actualLength - expectedLength) > 0.001
        ) return structure;
    }

    const planByWallId = new Map(plans.map(plan => [plan.wall.id, plan]));
    const moveHostedElements = <T extends { wallId: string; position: Point3 }>(
        elements: T[]
    ): T[] | null => {
        const moved: T[] = [];
        for (const element of elements) {
            const plan = planByWallId.get(element.wallId);
            if (!plan) continue;
            const dx = plan.wall.end.position.x - plan.wall.start.position.x;
            const dz = plan.wall.end.position.z - plan.wall.start.position.z;
            const lengthSquared = dx * dx + dz * dz;
            if (lengthSquared <= 0.000001) return null;
            const parameter = Math.max(0, Math.min(1, (
                (element.position.x - plan.wall.start.position.x) * dx +
                (element.position.z - plan.wall.start.position.z) * dz
            ) / lengthSquared));
            const position = {
                ...element.position,
                x: plan.start.position.x +
                    (plan.end.position.x - plan.start.position.x) * parameter,
                z: plan.start.position.z +
                    (plan.end.position.z - plan.start.position.z) * parameter
            };
            const host = walls.find(item =>
                changedSourceById.get(item.id) === plan.wall &&
                pointOnSegment2D(position, item.start.position, item.end.position)
            );
            if (!host) return null;
            moved.push({ ...element, wallId: host.id, position });
        }
        return moved;
    };
    const doors = moveHostedElements(structure.doors);
    const windows = moveHostedElements(structure.windows);
    const openings = moveHostedElements(structure.openings);
    if (!doors || !windows || !openings) return structure;

    const wallFinishes = { ...next.wallFinishes };
    for (const movedWall of walls) {
        const sourceWall = changedSourceById.get(movedWall.id);
        const finish = sourceWall && structure.wallFinishes[sourceWall.id];
        if (finish) {
            wallFinishes[movedWall.id] = { ...finish };
        }
    }

    return {
        ...next,
        walls,
        wallFinishes,
        doors: [...next.doors, ...doors],
        windows: [...next.windows, ...windows],
        openings: [...next.openings, ...openings]
    };
}

export type WallAttachmentKind = "collinear" | "perpendicular" | "diagonal";

const DEFAULT_WALL_ANGULAR_TOLERANCE = Math.PI / 36;

export function classifyWallAttachment(
    selectedWall: StructureWall,
    attachedWall: StructureWall,
    angularTolerance = DEFAULT_WALL_ANGULAR_TOLERANCE
): WallAttachmentKind {
    if (
        !Number.isFinite(angularTolerance) ||
        angularTolerance < 0 ||
        angularTolerance >= Math.PI / 4
    ) {
        throw new RangeError("Wall angular tolerance must be between 0 and 45 degrees.");
    }

    const selectedX = selectedWall.end.position.x - selectedWall.start.position.x;
    const selectedZ = selectedWall.end.position.z - selectedWall.start.position.z;
    const attachedX = attachedWall.end.position.x - attachedWall.start.position.x;
    const attachedZ = attachedWall.end.position.z - attachedWall.start.position.z;
    const selectedLength = Math.hypot(selectedX, selectedZ);
    const attachedLength = Math.hypot(attachedX, attachedZ);
    if (selectedLength <= 0.001 || attachedLength <= 0.001) return "diagonal";

    const dot = Math.abs(
        (selectedX * attachedX + selectedZ * attachedZ) /
        (selectedLength * attachedLength)
    );
    const cross = Math.abs(
        (selectedX * attachedZ - selectedZ * attachedX) /
        (selectedLength * attachedLength)
    );
    const angularThreshold = Math.sin(angularTolerance);
    if (cross <= angularThreshold) return "collinear";
    if (dot <= angularThreshold) return "perpendicular";
    return "diagonal";
}

function intersectTranslatedWallWithAnchor(
    wall: StructureWall,
    endpoint: StructureWall["start"],
    attachedWall: StructureWall,
    delta: { x: number; z: number }
): { x: number; z: number } | null {
    const direction = {
        x: wall.end.position.x - wall.start.position.x,
        z: wall.end.position.z - wall.start.position.z
    };
    const translatedStart = {
        x: wall.start.position.x + delta.x,
        z: wall.start.position.z + delta.z
    };
    const far = attachedWall.start.id === endpoint.id
        ? attachedWall.end.position
        : attachedWall.start.position;
    const anchorDirection = {
        x: far.x - endpoint.position.x,
        z: far.z - endpoint.position.z
    };
    const denominator =
        direction.x * anchorDirection.z -
        direction.z * anchorDirection.x;
    if (Math.abs(denominator) <= 0.000001) return null;

    const offset = {
        x: endpoint.position.x - translatedStart.x,
        z: endpoint.position.z - translatedStart.z
    };
    const parameter = (
        offset.x * anchorDirection.z -
        offset.z * anchorDirection.x
    ) / denominator;
    const rawX = translatedStart.x + parameter * direction.x;
    const rawZ = translatedStart.z + parameter * direction.z;
    const intersection = {
        x: Math.abs(rawX) < 1e-12 ? 0 : rawX,
        z: Math.abs(rawZ) < 1e-12 ? 0 : rawZ
    };
    return Number.isFinite(intersection.x) && Number.isFinite(intersection.z)
        ? intersection
        : null;
}

function getConnectedLineExtent(
    walls: StructureWall[],
    near: StructureCorner,
    far: StructureCorner
): {
    direction: { x: number; z: number };
    min: number;
    max: number;
    minCorner: StructureCorner;
    maxCorner: StructureCorner;
} | null {
    const dx = far.position.x - near.position.x;
    const dz = far.position.z - near.position.z;
    const length = Math.hypot(dx, dz);
    if (length <= 0.001) return null;
    const direction = { x: dx / length, z: dz / length };
    let min = 0;
    let max = length;
    let minCorner = near;
    let maxCorner = far;
    let expanded = true;

    while (expanded) {
        expanded = false;
        for (const wall of walls) {
            const endpoints = [wall.start, wall.end];
            const projections = endpoints.map(endpoint => {
                const offset = {
                    x: endpoint.position.x - near.position.x,
                    z: endpoint.position.z - near.position.z
                };
                return {
                    corner: endpoint,
                    distance: Math.abs(
                        direction.x * offset.z - direction.z * offset.x
                    ),
                    projection: offset.x * direction.x + offset.z * direction.z
                };
            });
            if (projections.some(point => point.distance > 0.001)) continue;

            const first = projections[0];
            const second = projections[1];
            const low = first.projection <= second.projection ? first : second;
            const high = first.projection <= second.projection ? second : first;
            if (high.projection < min - 0.001 || low.projection > max + 0.001) continue;
            if (low.projection < min - 0.001) {
                min = low.projection;
                minCorner = low.corner;
                expanded = true;
            }
            if (high.projection > max + 0.001) {
                max = high.projection;
                maxCorner = high.corner;
                expanded = true;
            }
        }
    }

    return { direction, min, max, minCorner, maxCorner };
}

export function moveStructureWallAnchored(
    structure: ManagedStructure,
    wallId: string,
    delta: { x: number; z: number },
    idFactory: StructureGeometryIdFactory = () => crypto.randomUUID()
): ManagedStructure {
    const wall = structure.walls.find(item => item.id === wallId);
    if (!wall) return structure;

    if (
        wallLength(wall) <= 0.001 ||
        !Number.isFinite(delta.x) ||
        !Number.isFinite(delta.z)
    ) return structure;
    if (Math.hypot(delta.x, delta.z) <= 0.001) return structure;

    const movedStart: StructureCorner = {
        id: idFactory(`move:${wallId}:endpoint:start`),
        position: {
            ...wall.start.position,
            x: wall.start.position.x + delta.x,
            z: wall.start.position.z + delta.z
        }
    };
    const movedEnd: StructureCorner = {
        id: idFactory(`move:${wallId}:endpoint:end`),
        position: {
            ...wall.end.position,
            x: wall.end.position.x + delta.x,
            z: wall.end.position.z + delta.z
        }
    };
    let candidate: ManagedStructure = {
        ...structure,
        walls: structure.walls.filter(item => item.id !== wallId),
        doors: structure.doors.filter(item => item.wallId !== wallId),
        windows: structure.windows.filter(item => item.wallId !== wallId),
        openings: structure.openings.filter(item => item.wallId !== wallId)
    };

    for (const endpoint of [wall.start, wall.end]) {
        const endpointAttachments = structure.walls.filter(attached =>
            attached.id !== wallId &&
            (
                attached.start.id === endpoint.id ||
                attached.end.id === endpoint.id
            )
        );
        for (const attachedWall of endpointAttachments) {
            if (
                classifyWallAttachment(wall, attachedWall) === "collinear"
            ) continue;

            const intersection = intersectTranslatedWallWithAnchor(
                wall,
                endpoint,
                attachedWall,
                delta
            );
            if (!intersection || !pointOnSegment2D(
                { ...intersection, y: endpoint.position.y },
                movedStart.position,
                movedEnd.position
            )) continue;

            const near = attachedWall.start.id === endpoint.id
                ? attachedWall.start
                : attachedWall.end;
            const far = attachedWall.start.id === endpoint.id
                ? attachedWall.end
                : attachedWall.start;
            const extent = getConnectedLineExtent(candidate.walls, near, far);
            if (!extent) return structure;
            const offset = {
                x: intersection.x - near.position.x,
                z: intersection.z - near.position.z
            };
            const parameter = offset.x * extent.direction.x +
                offset.z * extent.direction.z;
            let extensionStart: StructureCorner | null = null;
            let extensionSide = "";
            if (parameter < extent.min - 0.001) {
                extensionStart = extent.minCorner;
                extensionSide = "before";
            } else if (parameter > extent.max + 0.001) {
                extensionStart = extent.maxCorner;
                extensionSide = "after";
            }
            if (!extensionStart) continue;

            const extensionEnd: StructureCorner = {
                id: idFactory(
                    `move:${wallId}:extension:${attachedWall.id}:${extensionSide}:endpoint`
                ),
                position: {
                    x: intersection.x,
                    y: endpoint.position.y,
                    z: intersection.z
                }
            };
            if (distance(extensionStart.position, extensionEnd.position) <= 0.001) continue;

            const insertedIds = new Set<string>();
            const next = addWallSegmentToStructure(
                candidate,
                extensionStart,
                extensionEnd,
                key => {
                    const id = idFactory(
                        `move:${wallId}:extension:${attachedWall.id}:${extensionSide}:${key}`
                    );
                    if (key.startsWith("inserted-wall:")) insertedIds.add(id);
                    return id;
                }
            );
            const inheritedFinish = structure.wallFinishes[attachedWall.id];
            if (inheritedFinish) {
                const wallFinishes = { ...next.wallFinishes };
                for (const id of insertedIds) {
                    if (next.walls.some(item => item.id === id)) {
                        wallFinishes[id] = { ...inheritedFinish };
                    }
                }
                candidate = { ...next, wallFinishes };
            } else {
                candidate = next;
            }
        }
    }

    const movedWallIds = new Set<string>();
    candidate = addWallSegmentToStructure(candidate, movedStart, movedEnd, key => {
        if (key === "inserted-wall:0") {
            movedWallIds.add(wallId);
            return wallId;
        }
        const id = idFactory(`move:${wallId}:${key}`);
        if (key.startsWith("inserted-wall:")) movedWallIds.add(id);
        return id;
    });

    const movedWalls = candidate.walls.filter(item => movedWallIds.has(item.id));
    const movedLength = movedWalls.reduce((total, item) => total + wallLength(item), 0);
    if (
        movedWalls.length === 0 ||
        Math.abs(movedLength - wallLength(wall)) > 0.001
    ) return structure;

    const connectedMovedEndpoints = new Set(
        movedWalls.flatMap(item => [item.start.id, item.end.id])
    );
    for (const endpoint of [wall.start, wall.end]) {
        const hadAttachments = structure.walls.some(attached =>
            attached.id !== wallId &&
            (attached.start.id === endpoint.id || attached.end.id === endpoint.id)
        );
        if (!hadAttachments) continue;
        const remainsConnected = movedWalls.some(moved =>
            [moved.start.id, moved.end.id].some(cornerId =>
                connectedMovedEndpoints.has(cornerId) &&
                candidate.walls.some(attached =>
                    !movedWallIds.has(attached.id) &&
                    (attached.start.id === cornerId || attached.end.id === cornerId)
                )
            )
        );
        if (!remainsConnected) return structure;
    }

    const wallFinishes = { ...candidate.wallFinishes };
    const selectedFinish = structure.wallFinishes[wallId];
    if (selectedFinish) {
        for (const movedWall of movedWalls) {
            wallFinishes[movedWall.id] = { ...selectedFinish };
        }
    }

    const remapMovedElements = <T extends { wallId: string; position: Point3 }>(
        elements: T[]
    ): T[] | null => {
        const result: T[] = [];
        for (const element of elements.filter(item => item.wallId === wallId)) {
            const position = {
                ...element.position,
                x: element.position.x + delta.x,
                z: element.position.z + delta.z
            };
            const host = movedWalls.find(item =>
                pointOnSegment2D(position, item.start.position, item.end.position)
            );
            if (!host) return null;
            result.push({ ...element, wallId: host.id, position });
        }
        return result;
    };

    const doors = remapMovedElements(structure.doors);
    const windows = remapMovedElements(structure.windows);
    const openings = remapMovedElements(structure.openings);
    if (!doors || !windows || !openings) return structure;

    return {
        ...candidate,
        wallFinishes,
        doors: [...candidate.doors, ...doors],
        windows: [...candidate.windows, ...windows],
        openings: [...candidate.openings, ...openings]
    };
}

export function moveStructureWalls(
    structure: ManagedStructure,
    wallIds: string[],
    delta: { x: number; z: number }
): ManagedStructure {
    const selected = structure.walls.filter(wall => wallIds.includes(wall.id));
    const deltas = new Map<string, { x: number; z: number }>();
    for (const wall of selected) {
        deltas.set(wall.start.id, delta);
        deltas.set(wall.end.id, delta);
    }
    return deltas.size > 0 ? moveStructureCorners(structure, deltas) : structure;
}

export function moveStructureCorner(
    structure: ManagedStructure,
    cornerId: string,
    position: Point3
): ManagedStructure {
    const corner = structure.corners.find(item => item.id === cornerId) ??
        structure.walls.flatMap(wall => [wall.start, wall.end]).find(item => item.id === cornerId);
    if (!corner) return structure;
    return moveStructureCorners(structure, new Map([[
        cornerId,
        { x: position.x - corner.position.x, z: position.z - corner.position.z }
    ]]));
}

function moveStructureCorners(
    structure: ManagedStructure,
    deltas: Map<string, { x: number; z: number }>
): ManagedStructure {
    const movePoint = (point: Point3, id: string): Point3 => {
        const delta = deltas.get(id);
        return delta ? { ...point, x: point.x + delta.x, z: point.z + delta.z } : point;
    };
    const cornerById = new Map<string, StructureCorner>();
    for (const corner of [
        ...structure.corners,
        ...structure.walls.flatMap(wall => [wall.start, wall.end])
    ]) {
        if (!cornerById.has(corner.id)) {
            cornerById.set(corner.id, {
                ...corner,
                position: movePoint(corner.position, corner.id)
            });
        }
    }
    const idRemap = new Map<string, string>();
    for (const cornerId of deltas.keys()) {
        const moved = cornerById.get(cornerId);
        if (!moved) continue;
        const target = [...cornerById.values()].find(corner =>
            corner.id !== cornerId &&
            !deltas.has(corner.id) &&
            Math.hypot(
                corner.position.x - moved.position.x,
                corner.position.z - moved.position.z
            ) <= 0.001
        );
        if (target) idRemap.set(cornerId, target.id);
    }
    const resolveCorner = (id: string, position: Point3) => {
        const resolvedId = idRemap.get(id) ?? id;
        const resolved = cornerById.get(resolvedId);
        return {
            id: resolvedId,
            position: resolved ? { ...resolved.position } : movePoint(position, id)
        };
    };
    const walls = structure.walls.map(wall => ({
        ...wall,
        start: resolveCorner(wall.start.id, wall.start.position),
        end: resolveCorner(wall.end.id, wall.end.position)
    }));
    const originalWalls = new Map(structure.walls.map(wall => [wall.id, wall]));
    const nextWalls = new Map(walls.map(wall => [wall.id, wall]));
    const moveHostedElements = <T extends { wallId: string; position: Point3 }>(elements: T[]): T[] =>
        elements.map(element => {
            const previousWall = originalWalls.get(element.wallId);
            const nextWall = nextWalls.get(element.wallId);
            if (!previousWall || !nextWall) return element;
            const startDelta = deltas.get(previousWall.start.id) ?? { x: 0, z: 0 };
            const endDelta = deltas.get(previousWall.end.id) ?? { x: 0, z: 0 };
            if (startDelta.x === 0 && startDelta.z === 0 && endDelta.x === 0 && endDelta.z === 0) {
                return element;
            }
            const dx = previousWall.end.position.x - previousWall.start.position.x;
            const dz = previousWall.end.position.z - previousWall.start.position.z;
            const lengthSquared = dx * dx + dz * dz;
            const t = lengthSquared === 0
                ? 0
                : Math.max(0, Math.min(1,
                    ((element.position.x - previousWall.start.position.x) * dx +
                        (element.position.z - previousWall.start.position.z) * dz) / lengthSquared
                ));
            const previousAngle = Math.atan2(dz, dx);
            const nextAngle = Math.atan2(
                nextWall.end.position.z - nextWall.start.position.z,
                nextWall.end.position.x - nextWall.start.position.x
            );
            const rotationUpdate = "rotationY" in element && typeof element.rotationY === "number"
                ? { rotationY: element.rotationY - (nextAngle - previousAngle) }
                : {};
            return {
                ...element,
                ...rotationUpdate,
                position: {
                    ...element.position,
                    x: element.position.x + startDelta.x * (1 - t) + endDelta.x * t,
                    z: element.position.z + startDelta.z * (1 - t) + endDelta.z * t
                }
            };
        });

    return {
        ...structure,
        corners: structure.corners
            .map(corner => resolveCorner(corner.id, corner.position))
            .filter((corner, index, list) => list.findIndex(item => item.id === corner.id) === index),
        walls,
        doors: moveHostedElements(structure.doors),
        windows: moveHostedElements(structure.windows),
        openings: moveHostedElements(structure.openings)
    };
}

export function addWallSegmentToStructure(
    structure: ManagedStructure,
    startCorner: StructureCorner,
    endCorner: StructureCorner,
    idFactory: StructureGeometryIdFactory = () => crypto.randomUUID(),
    additionalProtectedWallIds: ReadonlySet<string> = new Set()
): ManagedStructure {
    if (
        startCorner.id === endCorner.id ||
        distance(startCorner.position, endCorner.position) <= 0.001
    ) return structure;

    const endPoint = endCorner.position;
    const corners = [...structure.corners];
    const sourceWalls = removeDuplicateWalls(structure.walls);

    const findWallEndpointAt = (point: Point3): StructureCorner | undefined => {
        for (const wall of sourceWalls) {
            for (const endpoint of [wall.start, wall.end]) {
                if (distance(endpoint.position, point) < 0.001) return endpoint;
            }
        }
        return undefined;
    };

    const findCornerAt = (point: Point3): StructureCorner | undefined => {
        const endpoint = findWallEndpointAt(point);
        if (endpoint) return endpoint;
        const corner = corners.find(item => distance(item.position, point) < 0.001);
        if (corner) return corner;
        return undefined;
    };

    const existingWalls = sourceWalls.map(wall => ({
        ...wall,
        start: findCornerAt(wall.start.position) ?? wall.start,
        end: findCornerAt(wall.end.position) ?? wall.end
    }));
    const getOrCreateCorner = (point: Point3, key: string): StructureCorner => {
        const existing = findCornerAt(point);
        if (existing) return existing;
        const corner = { id: idFactory(key), position: { ...point } };
        corners.push(corner);
        return corner;
    };

    const canonicalStart = findCornerAt(startCorner.position) ?? startCorner;
    const canonicalEnd = findCornerAt(endCorner.position) ?? endCorner;
    const intersections = findSegmentIntersections(startCorner.position, endPoint, existingWalls);
    const intersectionKeys = new Map(
        intersections.map((intersection, index) => [
            intersection,
            `intersection-corner:${intersection.wallId}:${index}`
        ])
    );
    for (const corner of [startCorner, endCorner]) {
        if (!corners.some(existing => existing.id === corner.id)) {
            corners.push(corner);
        }
    }
    const pathCorners = [
        { parameter: 0, corner: canonicalStart },
        ...intersections.map(intersection => ({
            parameter: intersection.parameter,
            corner: getOrCreateCorner(
                intersection.point,
                intersectionKeys.get(intersection) ?? "intersection-corner"
            )
        })),
        { parameter: 1, corner: canonicalEnd }
    ].sort((a, b) => a.parameter - b.parameter);

    const orderedCorners = pathCorners.reduce<StructureCorner[]>((ordered, item) => {
        const last = ordered.at(-1);
        if (!last || distance(last.position, item.corner.position) > 0.001) {
            ordered.push(item.corner);
        }
        return ordered;
    }, []);

    const walls: StructureWall[] = [];
    const splitWallSections = new Map<string, StructureWall[]>();
    for (const wall of existingWalls) {
        const dx = wall.end.position.x - wall.start.position.x;
        const dz = wall.end.position.z - wall.start.position.z;
        const lengthSquared = dx * dx + dz * dz;
        if (lengthSquared <= 0.000001) continue;

        const cuts = intersections
            .filter(intersection => intersection.wallId === wall.id)
            .map(intersection => {
                const parameter = (
                    (intersection.point.x - wall.start.position.x) * dx +
                    (intersection.point.z - wall.start.position.z) * dz
                ) / lengthSquared;
                const point = parameter <= 0.001
                    ? wall.start.position
                    : parameter >= 0.999
                    ? wall.end.position
                    : intersection.point;
                const corner = parameter <= 0.001
                    ? wall.start
                    : parameter >= 0.999
                    ? wall.end
                    : getOrCreateCorner(
                        point,
                        intersectionKeys.get(intersection) ?? "intersection-corner"
                    );
                return { parameter: Math.max(0, Math.min(1, parameter)), corner };
            })
            .sort((a, b) => a.parameter - b.parameter);
        const wallCorners = [
            { parameter: 0, corner: wall.start },
            ...cuts,
            { parameter: 1, corner: wall.end }
        ].reduce<Array<{ parameter: number; corner: StructureCorner }>>((result, item) => {
            const last = result.at(-1);
            if (!last || distance(last.corner.position, item.corner.position) > 0.001) {
                result.push(item);
            }
            return result;
        }, []);

        const sections: StructureWall[] = [];
        for (let index = 0; index < wallCorners.length - 1; index += 1) {
            const start = wallCorners[index].corner;
            const end = wallCorners[index + 1].corner;
            if (distance(start.position, end.position) <= 0.001) continue;
            sections.push({
                ...wall,
                id: sections.length === 0
                    ? wall.id
                    : idFactory(`split-wall:${wall.id}:${sections.length}`),
                start: { id: start.id, position: { ...start.position } },
                end: { id: end.id, position: { ...end.position } }
            });
        }
        splitWallSections.set(wall.id, sections);
        walls.push(...sections);
    }

    const insertedWallIds = new Set<string>();
    for (let index = 0; index < orderedCorners.length - 1; index += 1) {
        const start = orderedCorners[index];
        const end = orderedCorners[index + 1];
        if (distance(start.position, end.position) <= 0.001) continue;
        const insertedWallId = idFactory(`inserted-wall:${index}`);
        insertedWallIds.add(insertedWallId);
        walls.push({
            id: insertedWallId,
            start: { id: start.id, position: { ...start.position } },
            end: { id: end.id, position: { ...end.position } }
        });
    }

    const remapElements = <T extends { wallId: string; position: Point3 }>(elements: T[]): T[] =>
        elements.map(element => {
            const sections = splitWallSections.get(element.wallId);
            if (!sections || sections.length <= 1) return element;
            const host = sections.find(section =>
                pointOnSegment2D(
                    element.position,
                    section.start.position,
                    section.end.position
                )
            );
            return host ? { ...element, wallId: host.id } : element;
        });
    const wallFinishes = { ...structure.wallFinishes };
    for (const [wallId, sections] of splitWallSections) {
        const finishes = structure.wallFinishes[wallId];
        if (finishes) {
            for (const section of sections) {
                if (section.id !== wallId) wallFinishes[section.id] = { ...finishes };
            }
        }
    }
    const candidate = {
        ...structure,
        corners,
        walls: removeDuplicateWalls(walls),
        doors: remapElements(structure.doors),
        windows: remapElements(structure.windows),
        openings: remapElements(structure.openings),
        wallFinishes
    };
    const protectedWallIds = new Set(additionalProtectedWallIds);
    if (protectedWallIds.size > 0) {
        for (const insertedWallId of insertedWallIds) {
            protectedWallIds.add(insertedWallId);
        }
    }
    const normalized = normalizeStructure(candidate, protectedWallIds);
    return {
        ...candidate,
        corners: normalized.corners,
        walls: normalized.walls,
        doors: normalized.reassignedElements.doors,
        windows: normalized.reassignedElements.windows
    };
}

function pointOnSegment2D(point: Point3, start: Point3, end: Point3): boolean {
    const dx = end.x - start.x;
    const dz = end.z - start.z;
    const lengthSquared = dx * dx + dz * dz;
    if (lengthSquared <= 0.000001) return distance(point, start) <= 0.001;
    const t = ((point.x - start.x) * dx + (point.z - start.z) * dz) / lengthSquared;
    if (t < -0.000001 || t > 1.000001) return false;
    return Math.hypot(point.x - (start.x + t * dx), point.z - (start.z + t * dz)) <= 0.001;
}

function pointInsidePolygon2D(point: Point3, polygon: Point3[]): boolean {
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        const a = polygon[i];
        const b = polygon[j];
        if (pointOnSegment2D(point, a, b)) return false;
        if (
            (a.z > point.z) !== (b.z > point.z) &&
            point.x < ((b.x - a.x) * (point.z - a.z)) / (b.z - a.z) + a.x
        ) {
            inside = !inside;
        }
    }
    return inside;
}

function segmentsCrossInterior(a: Point3, b: Point3, c: Point3, d: Point3): boolean {
    const cross = (p: Point3, q: Point3, r: Point3) =>
        (q.x - p.x) * (r.z - p.z) - (q.z - p.z) * (r.x - p.x);
    const abC = cross(a, b, c);
    const abD = cross(a, b, d);
    const cdA = cross(c, d, a);
    const cdB = cross(c, d, b);
    return ((abC > 0 && abD < 0) || (abC < 0 && abD > 0)) &&
        ((cdA > 0 && cdB < 0) || (cdA < 0 && cdB > 0));
}

function polygonContained2D(child: Point3[], parent: Point3[]): boolean {
    return child.every(point =>
        pointInsidePolygon2D(point, parent) ||
        parent.some((corner, index) => pointOnSegment2D(point, corner, parent[(index + 1) % parent.length]))
    );
}

export function hasPartialPolygonOverlap(a: Point3[], b: Point3[]): boolean {
    const intersects = a.some((point, index) =>
        b.some((other, otherIndex) =>
            segmentsCrossInterior(point, a[(index + 1) % a.length], other, b[(otherIndex + 1) % b.length])
        )
    );
    const containsPoint =
        a.some(point => pointInsidePolygon2D(point, b)) ||
        b.some(point => pointInsidePolygon2D(point, a));
    if (!intersects && !containsPoint) return false;
    return !polygonContained2D(a, b) && !polygonContained2D(b, a);
}
