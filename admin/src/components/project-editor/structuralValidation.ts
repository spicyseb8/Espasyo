import { Vector3 } from "three";
import type { Corner } from "../project-loader/engine/walls/Corner";
import type { Wall } from "../project-loader/engine/walls/WallTypes";
import { solveRegions } from "../project-loader/engine/regions/RegionSolver.ts";
import type { Region } from "../project-loader/engine/regions/Polygon";
import { hasPartialPolygonOverlap } from "./structureGeometry.ts";
import {
    validateStaircaseFootprint,
    validateStaircasePlacement
} from "./staircaseActions.ts";
import type { ManagedEditorFloor, ManagedStructure, StructureWall } from "./structureTypes.ts";
import { getStaircaseFootprintRun } from "../../../../shared/staircaseGeometry.ts";

const GEOMETRY_TOLERANCE = 0.001;
const MIN_WALL_LENGTH = 0.05;
const MIN_ROOM_AREA = 0.01;

export type StructuralIssueSeverity = "error" | "warning";

export interface StructuralValidationIssue {
    id: string;
    code: string;
    severity: StructuralIssueSeverity;
    message: string;
    floorId: string;
    location: { x: number; z: number };
    wallIds: string[];
    cornerIds: string[];
    roomIds: string[];
    stairIds: string[];
    elementIds: string[];
}

export interface StructuralValidationResult {
    issues: StructuralValidationIssue[];
    errorCount: number;
    warningCount: number;
    hasBlockingErrors: boolean;
    canConfirm: boolean;
}

function isFinitePoint(point: { x: number; y: number; z: number }): boolean {
    return Number.isFinite(point.x) && Number.isFinite(point.y) && Number.isFinite(point.z);
}

function pointDistance(
    first: { x: number; z: number },
    second: { x: number; z: number }
): number {
    return Math.hypot(first.x - second.x, first.z - second.z);
}

function angularDistance(first: number, second: number): number {
    return Math.abs(Math.atan2(Math.sin(first - second), Math.cos(first - second)));
}

function planarWallLength(wall: StructureWall): number {
    return Math.hypot(
        wall.end.position.x - wall.start.position.x,
        wall.end.position.z - wall.start.position.z
    );
}

function formatDistance(distance: number): string {
    return distance < 1
        ? `${(distance * 100).toFixed(1)} cm`
        : `${distance.toFixed(2)} m`;
}

function safeLocation(point: { x: number; z: number }): { x: number; z: number } {
    return {
        x: Number.isFinite(point.x) ? point.x : 0,
        z: Number.isFinite(point.z) ? point.z : 0
    };
}

function locationOfWall(wall: StructureWall): { x: number; z: number } {
    return safeLocation({
        x: (wall.start.position.x + wall.end.position.x) / 2,
        z: (wall.start.position.z + wall.end.position.z) / 2
    });
}

function issueId(
    floorId: string,
    code: string,
    severity: StructuralIssueSeverity,
    message: string,
    location: { x: number; z: number },
    entities: Pick<
        StructuralValidationIssue,
        "wallIds" | "cornerIds" | "roomIds" | "stairIds" | "elementIds"
    >
): string {
    return `issue:${JSON.stringify([
        floorId,
        code,
        severity,
        entities.wallIds,
        entities.cornerIds,
        entities.roomIds,
        entities.stairIds,
        entities.elementIds,
        [location.x, location.z],
        message
    ])}`;
}

function createIssue(
    floorId: string,
    code: string,
    severity: StructuralIssueSeverity,
    message: string,
    location: { x: number; z: number },
    entities: Partial<Pick<
        StructuralValidationIssue,
        "wallIds" | "cornerIds" | "roomIds" | "stairIds" | "elementIds"
    >> = {}
): StructuralValidationIssue {
    const wallIds = [...new Set(entities.wallIds ?? [])].sort();
    const cornerIds = [...new Set(entities.cornerIds ?? [])].sort();
    const roomIds = [...new Set(entities.roomIds ?? [])].sort();
    const stairIds = [...new Set(entities.stairIds ?? [])].sort();
    const elementIds = [...new Set(entities.elementIds ?? [])].sort();
    const safeIssueLocation = safeLocation(location);
    return {
        id: issueId(floorId, code, severity, message, safeIssueLocation, {
            wallIds,
            cornerIds,
            roomIds,
            stairIds,
            elementIds
        }),
        code,
        severity,
        message,
        floorId,
        location: safeIssueLocation,
        wallIds,
        cornerIds,
        roomIds,
        stairIds,
        elementIds
    };
}

function geometricOverlap(
    first: StructureWall,
    second: StructureWall
): { kind: "full" | "partial"; location: { x: number; z: number } } | null {
    const a = first.start.position;
    const b = first.end.position;
    const c = second.start.position;
    const d = second.end.position;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const length = Math.hypot(dx, dz);
    const otherLength = planarWallLength(second);
    if (length <= GEOMETRY_TOLERANCE || otherLength <= GEOMETRY_TOLERANCE) return null;

    const crossC = dx * (c.z - a.z) - dz * (c.x - a.x);
    const crossD = dx * (d.z - a.z) - dz * (d.x - a.x);
    if (
        Math.abs(crossC) > GEOMETRY_TOLERANCE * length ||
        Math.abs(crossD) > GEOMETRY_TOLERANCE * length
    ) return null;

    const unitX = dx / length;
    const unitZ = dz / length;
    const cProjection = (c.x - a.x) * unitX + (c.z - a.z) * unitZ;
    const dProjection = (d.x - a.x) * unitX + (d.z - a.z) * unitZ;
    const overlapStart = Math.max(0, Math.min(cProjection, dProjection));
    const overlapEnd = Math.min(length, Math.max(cProjection, dProjection));
    if (overlapEnd - overlapStart <= GEOMETRY_TOLERANCE) return null;

    const complete = Math.abs(overlapStart) <= GEOMETRY_TOLERANCE &&
        Math.abs(overlapEnd - length) <= GEOMETRY_TOLERANCE &&
        Math.abs(Math.min(cProjection, dProjection)) <= GEOMETRY_TOLERANCE &&
        Math.abs(Math.max(cProjection, dProjection) - length) <= GEOMETRY_TOLERANCE;
    const middle = (overlapStart + overlapEnd) / 2;
    return {
        kind: complete ? "full" : "partial",
        location: { x: a.x + unitX * middle, z: a.z + unitZ * middle }
    };
}

interface SegmentRelation {
    point: { x: number; z: number };
    firstParameter: number;
    secondParameter: number;
}

function findSegmentRelation(
    first: StructureWall,
    second: StructureWall
): SegmentRelation | null {
    const a = first.start.position;
    const b = first.end.position;
    const c = second.start.position;
    const d = second.end.position;
    const firstX = b.x - a.x;
    const firstZ = b.z - a.z;
    const secondX = d.x - c.x;
    const secondZ = d.z - c.z;
    const denominator = firstX * secondZ - firstZ * secondX;
    if (Math.abs(denominator) <= 1e-10) return null;
    const offsetX = c.x - a.x;
    const offsetZ = c.z - a.z;
    const firstParameter = (offsetX * secondZ - offsetZ * secondX) / denominator;
    const secondParameter = (offsetX * firstZ - offsetZ * firstX) / denominator;
    const firstLength = planarWallLength(first);
    const secondLength = planarWallLength(second);
    const firstTolerance = GEOMETRY_TOLERANCE / firstLength;
    const secondTolerance = GEOMETRY_TOLERANCE / secondLength;
    if (
        firstParameter < -firstTolerance || firstParameter > 1 + firstTolerance ||
        secondParameter < -secondTolerance || secondParameter > 1 + secondTolerance
    ) return null;
    const t = Math.max(0, Math.min(1, firstParameter));
    return {
        point: { x: a.x + t * firstX, z: a.z + t * firstZ },
        firstParameter,
        secondParameter
    };
}

function engineGeometry(structure: ManagedStructure): {
    corners: Corner[];
    walls: Wall[];
} {
    const corners = structure.corners.map(corner => ({
        id: corner.id,
        position: new Vector3(corner.position.x, corner.position.y, corner.position.z)
    }));
    const cornerIds = new Set(corners.map(corner => corner.id));
    const walls = structure.walls
        .filter(wall =>
            cornerIds.has(wall.start.id) &&
            cornerIds.has(wall.end.id) &&
            isFinitePoint(wall.start.position) &&
            isFinitePoint(wall.end.position) &&
            pointDistance(wall.start.position, wall.end.position) > GEOMETRY_TOLERANCE
        )
        .map(wall => ({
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
    return { corners, walls };
}

function getFloorRegions(structure: ManagedStructure): Region[] {
    const geometry = engineGeometry(structure);
    return solveRegions(geometry.corners, geometry.walls);
}

function componentWallGroups(walls: StructureWall[]): StructureWall[][] {
    const wallByCorner = new Map<string, StructureWall[]>();
    for (const wall of walls) {
        for (const id of [wall.start.id, wall.end.id]) {
            const connected = wallByCorner.get(id) ?? [];
            connected.push(wall);
            wallByCorner.set(id, connected);
        }
    }
    const visited = new Set<string>();
    const groups: StructureWall[][] = [];
    for (const wall of walls) {
        if (visited.has(wall.id)) continue;
        const group: StructureWall[] = [];
        const queue = [wall];
        while (queue.length) {
            const current = queue.pop()!;
            if (visited.has(current.id)) continue;
            visited.add(current.id);
            group.push(current);
            for (const id of [current.start.id, current.end.id]) {
                for (const neighbor of wallByCorner.get(id) ?? []) {
                    if (!visited.has(neighbor.id)) queue.push(neighbor);
                }
            }
        }
        groups.push(group);
    }
    return groups;
}

function getClosedComponentPolygon(walls: StructureWall[]): Array<{ x: number; y: number; z: number }> | null {
    if (walls.length < 3 || new Set(walls.map(wall => wall.id)).size !== walls.length) return null;

    const wallsByCorner = new Map<string, StructureWall[]>();
    for (const wall of walls) {
        for (const cornerId of [wall.start.id, wall.end.id]) {
            const connected = wallsByCorner.get(cornerId) ?? [];
            connected.push(wall);
            wallsByCorner.set(cornerId, connected);
        }
    }
    if ([...wallsByCorner.values()].some(connected => connected.length !== 2)) return null;

    const startCornerId = [...wallsByCorner.keys()].sort()[0];
    const polygon: Array<{ x: number; y: number; z: number }> = [];
    const visitedWallIds = new Set<string>();
    let currentCornerId = startCornerId;
    let previousWallId: string | null = null;
    while (visitedWallIds.size < walls.length) {
        const nextWall = [...(wallsByCorner.get(currentCornerId) ?? [])]
            .filter(wall => wall.id !== previousWallId)
            .sort((a, b) => a.id.localeCompare(b.id))[0];
        if (!nextWall || visitedWallIds.has(nextWall.id)) return null;

        visitedWallIds.add(nextWall.id);
        const currentCorner = nextWall.start.id === currentCornerId ? nextWall.start : nextWall.end;
        const nextCorner = nextWall.start.id === currentCornerId ? nextWall.end : nextWall.start;
        polygon.push({ ...currentCorner.position });
        previousWallId = nextWall.id;
        currentCornerId = nextCorner.id;
    }
    if (currentCornerId !== startCornerId || !isSimpleLoop(polygon)) return null;
    return polygon;
}

function isSimpleLoop(polygon: Array<{ x: number; z: number }>): boolean {
    const orientation = (
        first: { x: number; z: number },
        second: { x: number; z: number },
        third: { x: number; z: number }
    ) => (second.x - first.x) * (third.z - first.z) -
        (second.z - first.z) * (third.x - first.x);
    const onSegment = (
        point: { x: number; z: number },
        start: { x: number; z: number },
        end: { x: number; z: number }
    ) => Math.abs(orientation(start, end, point)) <= GEOMETRY_TOLERANCE &&
        point.x >= Math.min(start.x, end.x) - GEOMETRY_TOLERANCE &&
        point.x <= Math.max(start.x, end.x) + GEOMETRY_TOLERANCE &&
        point.z >= Math.min(start.z, end.z) - GEOMETRY_TOLERANCE &&
        point.z <= Math.max(start.z, end.z) + GEOMETRY_TOLERANCE;

    for (let firstIndex = 0; firstIndex < polygon.length; firstIndex += 1) {
        const firstStart = polygon[firstIndex];
        const firstEnd = polygon[(firstIndex + 1) % polygon.length];
        for (let secondIndex = firstIndex + 1; secondIndex < polygon.length; secondIndex += 1) {
            if (
                secondIndex === firstIndex + 1 ||
                (firstIndex === 0 && secondIndex === polygon.length - 1)
            ) continue;
            const secondStart = polygon[secondIndex];
            const secondEnd = polygon[(secondIndex + 1) % polygon.length];
            const firstSideA = orientation(firstStart, firstEnd, secondStart);
            const firstSideB = orientation(firstStart, firstEnd, secondEnd);
            const secondSideA = orientation(secondStart, secondEnd, firstStart);
            const secondSideB = orientation(secondStart, secondEnd, firstEnd);
            if (
                (firstSideA > GEOMETRY_TOLERANCE && firstSideB < -GEOMETRY_TOLERANCE ||
                    firstSideA < -GEOMETRY_TOLERANCE && firstSideB > GEOMETRY_TOLERANCE) &&
                (secondSideA > GEOMETRY_TOLERANCE && secondSideB < -GEOMETRY_TOLERANCE ||
                    secondSideA < -GEOMETRY_TOLERANCE && secondSideB > GEOMETRY_TOLERANCE) ||
                Math.abs(firstSideA) <= GEOMETRY_TOLERANCE && onSegment(secondStart, firstStart, firstEnd) ||
                Math.abs(firstSideB) <= GEOMETRY_TOLERANCE && onSegment(secondEnd, firstStart, firstEnd) ||
                Math.abs(secondSideA) <= GEOMETRY_TOLERANCE && onSegment(firstStart, secondStart, secondEnd) ||
                Math.abs(secondSideB) <= GEOMETRY_TOLERANCE && onSegment(firstEnd, secondStart, secondEnd)
            ) return false;
        }
    }
    return true;
}

function isRegionBoundarySimple(region: Region): boolean {
    return region.boundaryLoops.every(loop => {
        const points = loop.corners;
        if (points.length < 3) return false;
        const area = Math.abs(points.reduce((sum, point, index) => {
            const next = points[(index + 1) % points.length];
            return sum + point.x * next.z - next.x * point.z;
        }, 0) / 2);
        return Number.isFinite(area) && area > MIN_ROOM_AREA &&
            points.every(point => Number.isFinite(point.x) && Number.isFinite(point.z));
    });
}

function exactDuplicateWallIds(
    wall: StructureWall,
    allWalls: StructureWall[]
): string[] {
    return allWalls
        .filter(other => other.id !== wall.id)
        .filter(other => geometricOverlap(wall, other)?.kind === "full")
        .map(other => other.id);
}

function validateWalls(
    floorId: string,
    structure: ManagedStructure,
    add: (issue: StructuralValidationIssue) => void
): void {
    const wallIds = new Map<string, StructureWall[]>();
    const cornerGroups = new Map<string, typeof structure.corners>();
    const referencedCornerIds = new Set<string>();
    const degreeByCorner = new Map<string, number>();
    for (const corner of structure.corners) {
        const group = cornerGroups.get(corner.id) ?? [];
        group.push(corner);
        cornerGroups.set(corner.id, group);
    }
    for (const [id, group] of cornerGroups) {
        if (group.length > 1) {
            add(createIssue(floorId, "duplicate-corner-id", "error",
                `Corner ID ${id} is used by more than one structural corner.`,
                { x: group[0].position.x, z: group[0].position.z },
                { cornerIds: [id] }));
        }
    }
    for (const corner of structure.corners) {
        if (!isFinitePoint(corner.position)) {
            add(createIssue(floorId, "invalid-corner-position", "error",
                `Corner ${corner.id} has a non-finite position.`,
                safeLocation(corner.position),
                { cornerIds: [corner.id] }));
        }
    }

    for (const wall of structure.walls) {
        const sameId = wallIds.get(wall.id) ?? [];
        sameId.push(wall);
        wallIds.set(wall.id, sameId);
        referencedCornerIds.add(wall.start.id);
        referencedCornerIds.add(wall.end.id);
        degreeByCorner.set(wall.start.id, (degreeByCorner.get(wall.start.id) ?? 0) + 1);
        degreeByCorner.set(wall.end.id, (degreeByCorner.get(wall.end.id) ?? 0) + 1);
        if (
            !cornerGroups.has(wall.start.id) ||
            !cornerGroups.has(wall.end.id) ||
            !isFinitePoint(wall.start.position) ||
            !isFinitePoint(wall.end.position)
        ) {
            add(createIssue(floorId, "invalid-wall-reference", "error",
                `Wall ${wall.id} references a missing corner or has a non-finite endpoint.`,
                locationOfWall(wall),
                { wallIds: [wall.id], cornerIds: [wall.start.id, wall.end.id] }));
        } else {
            for (const endpoint of [wall.start, wall.end]) {
                const canonical = cornerGroups.get(endpoint.id)?.[0];
                if (canonical && pointDistance(endpoint.position, canonical.position) > GEOMETRY_TOLERANCE) {
                    add(createIssue(floorId, "invalid-wall-reference", "error",
                        `Wall ${wall.id} endpoint ${endpoint.id} does not match its structural corner.`,
                        { x: endpoint.position.x, z: endpoint.position.z },
                        { wallIds: [wall.id], cornerIds: [endpoint.id] }));
                }
            }
        }

        if (!isFinitePoint(wall.start.position) || !isFinitePoint(wall.end.position)) continue;
        const length = planarWallLength(wall);
        if (length <= GEOMETRY_TOLERANCE) {
            add(createIssue(floorId, "zero-length-wall", "error",
                `Wall ${wall.id} has zero or near-zero length.`,
                locationOfWall(wall),
                { wallIds: [wall.id], cornerIds: [wall.start.id, wall.end.id] }));
        } else if (length < MIN_WALL_LENGTH) {
            add(createIssue(floorId, "short-wall", "warning",
                `A wall is very short (${formatDistance(length)}). Extend it or remove it if unintended.`,
                locationOfWall(wall),
                { wallIds: [wall.id], cornerIds: [wall.start.id, wall.end.id] }));
        }
    }

    for (const [id, walls] of wallIds) {
        if (walls.length > 1) {
            add(createIssue(floorId, "duplicate-wall-id", "error",
                `Wall ID ${id} is used by ${walls.length} wall records.`,
                locationOfWall(walls[0]),
                { wallIds: [id] }));
        }
    }

    for (const corner of structure.corners) {
        if (!referencedCornerIds.has(corner.id)) {
            add(createIssue(floorId, "orphaned-corner", "warning",
                "A corner is not connected to any wall. Connect it to a wall or remove it.",
                { x: corner.position.x, z: corner.position.z },
                { cornerIds: [corner.id] }));
        }
    }

    const validWalls = structure.walls.filter(wall =>
        isFinitePoint(wall.start.position) &&
        isFinitePoint(wall.end.position) &&
        planarWallLength(wall) > GEOMETRY_TOLERANCE
    );
    const reportedPairs = new Set<string>();
    for (let firstIndex = 0; firstIndex < validWalls.length; firstIndex += 1) {
        const first = validWalls[firstIndex];
        for (let secondIndex = firstIndex + 1; secondIndex < validWalls.length; secondIndex += 1) {
            const second = validWalls[secondIndex];
            if (first.id === second.id) continue;
            const pairId = [first.id, second.id].sort().join(":");
            if (reportedPairs.has(pairId)) continue;

            const overlap = geometricOverlap(first, second);
            if (overlap) {
                reportedPairs.add(pairId);
                add(createIssue(floorId,
                    overlap.kind === "full" ? "duplicate-wall" : "overlapping-walls",
                    "error",
                    overlap.kind === "full"
                        ? `Walls ${first.id} and ${second.id} fully overlap.`
                        : `Walls ${first.id} and ${second.id} partially overlap.`,
                    overlap.location,
                    { wallIds: [first.id, second.id] }));
                continue;
            }

            const relation = findSegmentRelation(first, second);
            if (!relation) continue;
            const firstAtEndpoint =
                relation.firstParameter <= GEOMETRY_TOLERANCE / planarWallLength(first) ||
                relation.firstParameter >= 1 - GEOMETRY_TOLERANCE / planarWallLength(first);
            const secondAtEndpoint =
                relation.secondParameter <= GEOMETRY_TOLERANCE / planarWallLength(second) ||
                relation.secondParameter >= 1 - GEOMETRY_TOLERANCE / planarWallLength(second);
            if (firstAtEndpoint && secondAtEndpoint) {
                const firstCorner = relation.firstParameter < 0.5 ? first.start : first.end;
                const secondCorner = relation.secondParameter < 0.5 ? second.start : second.end;
                if (firstCorner.id !== secondCorner.id) {
                    add(createIssue(floorId, "ambiguous-wall-connection", "error",
                        `Walls ${first.id} and ${second.id} meet at the same point but use different corner IDs.`,
                        relation.point,
                        { wallIds: [first.id, second.id], cornerIds: [firstCorner.id, secondCorner.id] }));
                }
            } else if (firstAtEndpoint || secondAtEndpoint) {
                add(createIssue(floorId, "unsplit-t-junction", "error",
                    `Walls ${first.id} and ${second.id} form a T-junction that is not split at a shared corner.`,
                    relation.point,
                    { wallIds: [first.id, second.id] }));
            } else {
                add(createIssue(floorId, "cross-intersection", "error",
                    `Walls ${first.id} and ${second.id} cross without a shared structural corner.`,
                    relation.point,
                    { wallIds: [first.id, second.id] }));
            }
        }
    }

    const endpointRecords = validWalls.flatMap(wall => [
        { wall, endpoint: wall.start },
        { wall, endpoint: wall.end }
    ]);
    const gapDistance = Math.min(0.25, Math.max(0.05, structure.gridSize * 0.5));
    for (let firstIndex = 0; firstIndex < endpointRecords.length; firstIndex += 1) {
        const first = endpointRecords[firstIndex];
        if (degreeByCorner.get(first.endpoint.id) !== 1) continue;
        for (let secondIndex = firstIndex + 1; secondIndex < endpointRecords.length; secondIndex += 1) {
            const second = endpointRecords[secondIndex];
            if (
                first.wall.id === second.wall.id ||
                first.endpoint.id === second.endpoint.id ||
                degreeByCorner.get(second.endpoint.id) !== 1
            ) continue;
            const gap = pointDistance(first.endpoint.position, second.endpoint.position);
            if (gap <= GEOMETRY_TOLERANCE || gap > gapDistance) continue;
            add(createIssue(floorId, "nearby-wall-endpoints", "warning",
                `Two wall endpoints are close but not connected (${formatDistance(gap)} apart). Connect them if they should meet, or move them farther apart.`,
                {
                    x: (first.endpoint.position.x + second.endpoint.position.x) / 2,
                    z: (first.endpoint.position.z + second.endpoint.position.z) / 2
                },
                {
                    wallIds: [first.wall.id, second.wall.id],
                    cornerIds: [first.endpoint.id, second.endpoint.id]
                }));
        }
    }

    const reportedEndpointWallPairs = new Set<string>();
    for (const { wall: endpointWall, endpoint } of endpointRecords) {
        for (const targetWall of validWalls) {
            if (endpointWall.id === targetWall.id) continue;
            const pairId = [endpointWall.id, targetWall.id, endpoint.id].sort().join(":");
            if (reportedEndpointWallPairs.has(pairId)) continue;
            reportedEndpointWallPairs.add(pairId);

            const dx = targetWall.end.position.x - targetWall.start.position.x;
            const dz = targetWall.end.position.z - targetWall.start.position.z;
            const lengthSquared = dx * dx + dz * dz;
            const parameter = (
                (endpoint.position.x - targetWall.start.position.x) * dx +
                (endpoint.position.z - targetWall.start.position.z) * dz
            ) / lengthSquared;
            const endpointParameterTolerance = GEOMETRY_TOLERANCE / Math.sqrt(lengthSquared);
            if (
                parameter <= endpointParameterTolerance ||
                parameter >= 1 - endpointParameterTolerance
            ) continue;
            const projection = {
                x: targetWall.start.position.x + parameter * dx,
                z: targetWall.start.position.z + parameter * dz
            };
            const gap = pointDistance(endpoint.position, projection);
            if (gap <= GEOMETRY_TOLERANCE || gap > gapDistance) continue;

            add(createIssue(floorId, "nearby-wall-endpoint", "warning",
                `A wall endpoint is close to another wall (${formatDistance(gap)} away). Connect or split them if they should meet, or move the endpoint farther away.`,
                {
                    x: (endpoint.position.x + projection.x) / 2,
                    z: (endpoint.position.z + projection.z) / 2
                },
                {
                    wallIds: [endpointWall.id, targetWall.id],
                    cornerIds: [endpoint.id]
                }));
        }
    }

    for (const [wallId, finishes] of Object.entries(structure.wallFinishes)) {
        if (!wallIds.has(wallId)) {
            add(createIssue(floorId, "orphaned-wall-finish", "warning",
                "A wall finish is assigned to a wall that no longer exists. Reassign or remove the finish.",
                { x: 0, z: 0 },
                { wallIds: [wallId] }));
        } else if (Object.values(finishes).some(value => !value)) {
            add(createIssue(floorId, "invalid-wall-finish", "warning",
                "A wall has an empty finish assignment. Choose a finish or remove the empty assignment.",
                locationOfWall(wallIds.get(wallId)![0]),
                { wallIds: [wallId] }));
        }
    }
}

function validateHostedElements(
    floorId: string,
    structure: ManagedStructure,
    add: (issue: StructuralValidationIssue) => void
): void {
    const walls = new Map(structure.walls.map(wall => [wall.id, wall]));
    const elements = [
        ...structure.doors.map(element => ({ kind: "Door", element })),
        ...structure.windows.map(element => ({ kind: "Window", element })),
        ...structure.openings.map(element => ({ kind: "Opening", element }))
    ];
    for (const { kind, element } of elements) {
        const location = safeLocation({ x: element.position.x, z: element.position.z });
        if (!isFinitePoint(element.position)) {
            add(createIssue(floorId, "invalid-hosted-element-position", "error",
                `${kind} ${element.id} has a non-finite position.`,
                location,
                { wallIds: [element.wallId], elementIds: [element.id] }));
        }
        const wall = walls.get(element.wallId);
        if (!wall) {
            add(createIssue(floorId, "missing-host-wall", "error",
                `${kind} ${element.id} references missing wall ${element.wallId}.`,
                location,
                { wallIds: [element.wallId], elementIds: [element.id] }));
            continue;
        }
        const length = planarWallLength(wall);
        const dx = wall.end.position.x - wall.start.position.x;
        const dz = wall.end.position.z - wall.start.position.z;
        const width = "wallWidth" in element && element.wallWidth
            ? element.wallWidth
            : element.width;
        const t = length > 0
            ? ((element.position.x - wall.start.position.x) * dx +
                (element.position.z - wall.start.position.z) * dz) / (length * length)
            : 0;
        if (
            !Number.isFinite(width) ||
            width <= 0 ||
            length + GEOMETRY_TOLERANCE < width ||
            t * length < width / 2 - GEOMETRY_TOLERANCE ||
            (1 - t) * length < width / 2 - GEOMETRY_TOLERANCE
        ) {
            add(createIssue(floorId, "hosted-element-out-of-bounds", "error",
                `${kind} ${element.id} no longer fits on wall ${wall.id}.`,
                location,
                { wallIds: [wall.id], elementIds: [element.id] }));
        }
    }
}

function validateRooms(
    floorId: string,
    structure: ManagedStructure,
    regions: Region[],
    add: (issue: StructuralValidationIssue) => void
): void {
    const regionsById = new Map<string, Region[]>();
    for (const region of regions) {
        const sameId = regionsById.get(region.id) ?? [];
        sameId.push(region);
        regionsById.set(region.id, sameId);
        const center = region.corners.reduce((sum, point) => ({
            x: sum.x + point.x / region.corners.length,
            z: sum.z + point.z / region.corners.length
        }), { x: 0, z: 0 });
        if (!isRegionBoundarySimple(region)) {
            add(createIssue(floorId, "invalid-room-region", "error",
                `Room region ${region.id} has an invalid or degenerate boundary.`,
                center,
                { roomIds: [region.id], wallIds: region.boundaryLoops.flatMap(loop => loop.wallIds) }));
        }
        const missingBoundaryWall = region.boundaryLoops
            .flatMap(loop => loop.wallIds)
            .find(wallId => !structure.walls.some(wall => wall.id === wallId));
        if (missingBoundaryWall) {
            add(createIssue(floorId, "invalid-room-wall-reference", "error",
                `Room region ${region.id} references missing wall ${missingBoundaryWall}.`,
                center,
                { roomIds: [region.id], wallIds: [missingBoundaryWall] }));
        }
        const duplicateWalls = region.walls.flatMap(wall => exactDuplicateWallIds(wall, structure.walls));
        if (
            region.walls.length >= 3 &&
            duplicateWalls.length >= region.walls.length
        ) {
            add(createIssue(floorId, "duplicate-room", "error",
                `Room region ${region.id} has a duplicate wall boundary.`,
                center,
                {
                    roomIds: [region.id],
                    wallIds: [...region.walls.map(wall => wall.id), ...duplicateWalls]
                }));
        }
    }
    for (const [id, duplicates] of regionsById) {
        if (duplicates.length > 1) {
            add(createIssue(floorId, "duplicate-room", "error",
                `Room region ${id} was detected more than once.`,
                { x: duplicates[0].corners[0].x, z: duplicates[0].corners[0].z },
                { roomIds: [id] }));
        }
    }

    const detectedRegionIds = new Set(regionsById.keys());
    const anchorRegion = [...regions].sort((a, b) => a.id.localeCompare(b.id))[0];
    const anchorWall = [...structure.walls].sort((a, b) => a.id.localeCompare(b.id))[0];
    const orphanedFinishLocation = anchorRegion
        ? anchorRegion.corners.reduce((center, point) => ({
            x: center.x + point.x / anchorRegion.corners.length,
            z: center.z + point.z / anchorRegion.corners.length
        }), { x: 0, z: 0 })
        : anchorWall
            ? locationOfWall(anchorWall)
            : { x: 0, z: 0 };
    for (const [roomId, materialId] of Object.entries(structure.floorFinishes ?? {})) {
        if (
            detectedRegionIds.has(roomId) ||
            typeof materialId !== "string" ||
            !materialId.trim()
        ) continue;
        add(createIssue(floorId, "orphaned-room-floor-finish", "warning",
            "A floor finish assignment no longer matches an existing room. The assignment is preserved; reassign it to a current room if needed.",
            orphanedFinishLocation,
            { roomIds: [roomId] }));
    }

    const uniqueBoundaryWalls: StructureWall[] = [];
    for (const wall of structure.walls) {
        const duplicate = uniqueBoundaryWalls.some(other =>
            geometricOverlap(wall, other)?.kind === "full"
        );
        if (!duplicate) uniqueBoundaryWalls.push(wall);
    }
    if (uniqueBoundaryWalls.length !== structure.walls.length) {
        const deduplicatedRegions = getFloorRegions({
            ...structure,
            walls: uniqueBoundaryWalls
        });
        for (const region of deduplicatedRegions) {
            const duplicateWalls = region.walls.flatMap(wall =>
                exactDuplicateWallIds(wall, structure.walls)
            );
            if (region.walls.length < 3 || duplicateWalls.length < region.walls.length) continue;
            const center = region.corners.reduce((sum, point) => ({
                x: sum.x + point.x / region.corners.length,
                z: sum.z + point.z / region.corners.length
            }), { x: 0, z: 0 });
            add(createIssue(floorId, "duplicate-room", "error",
                `Room boundary ${region.id} is duplicated by overlapping wall records.`,
                center,
                {
                    roomIds: [region.id],
                    wallIds: [...region.walls.map(wall => wall.id), ...duplicateWalls]
                }));
        }
    }

    const closedComponents = componentWallGroups(structure.walls)
        .map(walls => ({ walls, polygon: getClosedComponentPolygon(walls) }))
        .filter((component): component is {
            walls: StructureWall[];
            polygon: Array<{ x: number; y: number; z: number }>;
        } => component.polygon !== null);
    for (let firstIndex = 0; firstIndex < closedComponents.length; firstIndex += 1) {
        const first = closedComponents[firstIndex];
        for (let secondIndex = firstIndex + 1; secondIndex < closedComponents.length; secondIndex += 1) {
            const second = closedComponents[secondIndex];
            if (!hasPartialPolygonOverlap(first.polygon, second.polygon)) continue;
            add(createIssue(floorId, "overlapping-rooms", "error",
                "Closed wall components overlap without forming a shared planar room boundary.",
                {
                    x: (first.polygon[0].x + second.polygon[0].x) / 2,
                    z: (first.polygon[0].z + second.polygon[0].z) / 2
                },
                {
                    wallIds: [
                        ...first.walls.map(wall => wall.id),
                        ...second.walls.map(wall => wall.id)
                    ]
                }));
        }
    }

    const edgesByCorner = new Map<string, number>();
    for (const wall of structure.walls) {
        edgesByCorner.set(wall.start.id, (edgesByCorner.get(wall.start.id) ?? 0) + 1);
        edgesByCorner.set(wall.end.id, (edgesByCorner.get(wall.end.id) ?? 0) + 1);
    }
    for (const group of componentWallGroups(structure.walls)) {
        if (group.length < 3 || !group.every(wall =>
            (edgesByCorner.get(wall.start.id) ?? 0) === 2 &&
            (edgesByCorner.get(wall.end.id) ?? 0) === 2
        )) continue;
        const groupIds = new Set(group.map(wall => wall.id));
        if (regions.some(region =>
            region.boundaryLoops.some(loop => loop.wallIds.some(id => groupIds.has(id)))
        )) continue;
        add(createIssue(floorId, "missing-room-region", "error",
            "A closed wall loop could not be resolved into a valid room region.",
            locationOfWall(group[0]),
            { wallIds: group.map(wall => wall.id), cornerIds: group.flatMap(wall => [wall.start.id, wall.end.id]) }));
    }
}

function validateStairs(
    floors: ManagedEditorFloor[],
    floorRegions: Map<string, Region[]>,
    add: (issue: StructuralValidationIssue) => void
): void {
    const floorIndex = new Map(floors.map((floor, index) => [floor.floorId, index]));
    const allLandings = floors.flatMap(floor =>
        floor.structure.stairLandings.map(landing => ({ floor, landing }))
    );
    const allStairs = floors.flatMap(floor =>
        floor.structure.stairs.map(stair => ({ floor, stair }))
    );
    const connections = new Map<string, typeof allStairs>();
    for (const item of allStairs) {
        const connected = connections.get(item.stair.stairConnectionId) ?? [];
        connected.push(item);
        connections.set(item.stair.stairConnectionId, connected);
    }

    for (const { floor, stair } of allStairs) {
        const location = safeLocation({ x: stair.position.x, z: stair.position.z });
        const expectedDestination = floors[floorIndex.get(floor.floorId)! + 1];
        if ((connections.get(stair.stairConnectionId)?.length ?? 0) > 1) {
            add(createIssue(floor.floorId, "duplicate-stair-connection", "error",
                `Staircase connection ${stair.stairConnectionId} is used by multiple stairs.`,
                location,
                { stairIds: connections.get(stair.stairConnectionId)!.map(item => item.stair.id) }));
        }
        if (stair.floorId !== floor.floorId) {
            add(createIssue(floor.floorId, "stair-floor-reference", "error",
                `Staircase ${stair.id} references source floor ${stair.floorId} instead of ${floor.floorId}.`,
                location,
                { stairIds: [stair.id] }));
        }
        if (Math.abs(stair.totalRise - floor.structure.wallHeight) > GEOMETRY_TOLERANCE) {
            add(createIssue(floor.floorId, "stair-rise-mismatch", "error",
                `Staircase ${stair.id} total rise does not match its floor height.`,
                location,
                { stairIds: [stair.id] }));
        }
        if (!expectedDestination || expectedDestination.floorId !== stair.destinationFloorId) {
            add(createIssue(floor.floorId, "stair-destination-floor", "error",
                `Staircase ${stair.id} must connect to the immediately following floor.`,
                location,
                { stairIds: [stair.id] }));
        }
        const matchingLandings = allLandings.filter(item =>
            item.landing.stairConnectionId === stair.stairConnectionId
        );
        const landing = matchingLandings.find(item =>
            item.floor.floorId === stair.destinationFloorId &&
            item.landing.stairId === stair.id
        );
        if (matchingLandings.length !== 1 || !landing) {
            add(createIssue(floor.floorId, "stair-landing-link", "error",
                `Staircase ${stair.id} must have exactly one matching landing on its destination floor.`,
                location,
                { stairIds: [stair.id], wallIds: [] }));
        } else {
            const expectedRun = getStaircaseFootprintRun(stair);
            if (
                pointDistance(landing.landing.position, stair.position) > GEOMETRY_TOLERANCE ||
                angularDistance(landing.landing.rotationY, stair.rotationY) > GEOMETRY_TOLERANCE ||
                Math.abs(landing.landing.width - stair.width) > GEOMETRY_TOLERANCE ||
                Math.abs(landing.landing.run - expectedRun) > GEOMETRY_TOLERANCE
            ) {
                add(createIssue(landing.floor.floorId, "stair-landing-mismatch", "error",
                    `Destination landing ${landing.landing.id} does not match staircase ${stair.id}.`,
                    { x: landing.landing.position.x, z: landing.landing.position.z },
                    { stairIds: [stair.id], elementIds: [landing.landing.id] }));
            }
        }

        const destinationFloor = floors.find(item => item.floorId === stair.destinationFloorId);
        if (destinationFloor && expectedDestination?.floorId === stair.destinationFloorId) {
            const placementError = validateStaircasePlacement({
                candidate: { position: stair.position, rotationY: stair.rotationY },
                dimensions: stair,
                activeFloorId: floor.floorId,
                destinationFloorId: stair.destinationFloorId,
                floors,
                sourceStructure: floor.structure,
                sourceRegions: floorRegions.get(floor.floorId) ?? [],
                destinationFloor,
                destinationRegions: floorRegions.get(destinationFloor.floorId) ?? [],
                pointerValid: true,
                excludedStairId: stair.id
            });
            if (placementError) {
                const isDestinationIssue = placementError.startsWith("Destination landing:");
                const issueFloor = isDestinationIssue ? destinationFloor : floor;
                const issueLocation = isDestinationIssue && landing
                    ? safeLocation({ x: landing.landing.position.x, z: landing.landing.position.z })
                    : location;
                add(createIssue(issueFloor.floorId, "invalid-stair-footprint", "error",
                    `Staircase ${stair.id}: ${placementError}`,
                    issueLocation,
                    { stairIds: [stair.id] }));
            }
        }
    }

    for (const { floor, landing } of allLandings) {
        const validLandingGeometry = [
            landing.position.x,
            landing.position.y,
            landing.position.z,
            landing.rotationY,
            landing.width,
            landing.run
        ].every(Number.isFinite);
        if (!validLandingGeometry) {
            add(createIssue(floor.floorId, "invalid-stair-landing-geometry", "error",
                `Landing ${landing.id} has non-finite geometry or dimensions.`,
                safeLocation({ x: landing.position.x, z: landing.position.z }),
                { stairIds: [landing.stairId], elementIds: [landing.id] }));
        }
        if (landing.floorId !== floor.floorId) {
            add(createIssue(floor.floorId, "stair-landing-floor-reference", "error",
                `Landing ${landing.id} references floor ${landing.floorId} instead of ${floor.floorId}.`,
                safeLocation({ x: landing.position.x, z: landing.position.z }),
                { stairIds: [landing.stairId], elementIds: [landing.id] }));
        }
        const stair = allStairs.find(item => item.stair.stairConnectionId === landing.stairConnectionId);
        if (!stair || stair.stair.id !== landing.stairId || stair.stair.destinationFloorId !== floor.floorId) {
            add(createIssue(floor.floorId, "orphaned-stair-landing", "error",
                `Landing ${landing.id} does not match a staircase connected to this floor.`,
                safeLocation({ x: landing.position.x, z: landing.position.z }),
                { stairIds: [landing.stairId], elementIds: [landing.id] }));
            continue;
        }
        if (!validLandingGeometry) continue;
        const source = stair.stair;
        const footprintError = validateStaircaseFootprint({
            ...source,
            position: landing.position,
            rotationY: landing.rotationY
        }, floor.structure.walls, floorRegions.get(floor.floorId) ?? [], source.id, floor.structure.stairs);
        if (footprintError) {
            add(createIssue(floor.floorId, "invalid-stair-landing", "error",
                `Landing ${landing.id}: ${footprintError}`,
                safeLocation({ x: landing.position.x, z: landing.position.z }),
                { stairIds: [source.id], elementIds: [landing.id] }));
        }
    }
}

export function validateStructuralLayout(
    floors: ManagedEditorFloor[]
): StructuralValidationResult {
    const issues = new Map<string, StructuralValidationIssue>();
    const add = (issue: StructuralValidationIssue) => {
        issues.set(issue.id, issue);
    };
    const floorRegions = new Map<string, Region[]>();
    for (const floor of floors) {
        validateWalls(floor.floorId, floor.structure, add);
        validateHostedElements(floor.floorId, floor.structure, add);
        const regions = getFloorRegions(floor.structure);
        floorRegions.set(floor.floorId, regions);
        validateRooms(floor.floorId, floor.structure, regions, add);
    }
    validateStairs(floors, floorRegions, add);

    const findings = [...issues.values()].sort((first, second) =>
        first.floorId.localeCompare(second.floorId) ||
        first.severity.localeCompare(second.severity) ||
        first.id.localeCompare(second.id)
    );
    const errorCount = findings.filter(issue => issue.severity === "error").length;
    const warningCount = findings.filter(issue => issue.severity === "warning").length;
    return {
        issues: findings,
        errorCount,
        warningCount,
        hasBlockingErrors: errorCount > 0,
        canConfirm: errorCount === 0 && warningCount === 0
    };
}

export function validateManagedStructure(
    structure: ManagedStructure,
    floorId = "current-floor"
): StructuralValidationResult {
    const floor: ManagedEditorFloor = {
        floorId,
        name: "Current floor",
        structure
    };
    return validateStructuralLayout([floor]);
}
