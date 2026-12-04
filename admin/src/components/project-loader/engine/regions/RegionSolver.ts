import type { Corner } from "../walls/Corner";
import type { Wall } from "../walls/WallTypes";
import { Vector3 } from "three";
import { buildRegionGraph } from "./RegionGraph.ts";
import { walkRegions } from "./RegionWalker.ts";
import {
    pointInPolygon,
    polygonArea,
    polygonPerimeter,
    type BoundaryLoop,
    type Region
} from "./Polygon.ts";

const DEFAULT_SNAP_TOLERANCE = 0.001;

export interface RoomComputationOptions {
    corners?: Corner[];
    snapTolerance?: number;
}

interface SplitPoint {
    parameter: number;
    point: Vector3;
    cornerId?: string;
    node?: PlanarizedNode;
}

interface PlanarizedNode {
    id: string;
    position: Vector3;
    cornerIds: Set<string>;
}

interface PlanarizedWallGraph {
    corners: Corner[];
    walls: Wall[];
    sourceWallIdsByEdgeId: Map<string, string[]>;
}

export function solveRegions(
    corners: Corner[],
    walls: Wall[]
): Region[] {
    return computeRooms(walls, { corners });
}

export function computeRooms(
    walls: Wall[],
    options: RoomComputationOptions = {}
): Region[] {
    const planarized = planarizeWalls(walls, options);
    if (planarized.walls.length === 0) return [];

    const bridgeIds = findBridgeWallIds(planarized.corners, planarized.walls);
    const topologyWalls = planarized.walls.filter(wall => !bridgeIds.has(wall.id));
    if (topologyWalls.length === 0) return [];

    const topologyCornerIds = new Set(
        topologyWalls.flatMap(wall => [wall.start.id, wall.end.id])
    );
    const graph = buildRegionGraph(
        planarized.corners.filter(corner => topologyCornerIds.has(corner.id)),
        topologyWalls
    );
    const sourceWallsById = new Map(walls.map(wall => [wall.id, wall]));
    const regions = walkRegions(graph).map(region => {
        const sourceIds = region.boundaryLoops[0].wallIds.flatMap(
            edgeId => planarized.sourceWallIdsByEdgeId.get(edgeId) ?? []
        );
        const sourceWallIds = [...new Set(sourceIds)].sort();
        return {
            ...region,
            walls: sourceWallIds
                .map(wallId => sourceWallsById.get(wallId))
                .filter((wall): wall is Wall => wall !== undefined),
            boundaryLoops: region.boundaryLoops.map(loop => ({
                ...loop,
                wallIds: sourceWallIds
            }))
        };
    });

    const validRegions = regions.filter(region => {

        const area = Math.abs(
            polygonArea(region.corners)
        );

        return (
            region.corners.length >= 3 &&
            isSimplePolygon(region.corners) &&
            area > 0.01
        );
    });

    const minimalRegions = validRegions.filter(region => {
        const contained = validRegions.filter(
            other =>
                other.id !== region.id &&
                isPolygonContained(
                    other.corners,
                    region.corners
                )
        );

        if (contained.length <= 1) {
            return true;
        }

        return !isRedundantCompositeRegion(region, validRegions);
    });

    const classified = classifyRegionRelationships(
        minimalRegions
    );

    /*
     * A larger loop that encloses multiple room faces is not a valid room.
     * It is only the outer composite boundary created by adjacent rooms
     * sharing a wall or corner.
     */
    const removed: { id: string; reason: string }[] = [];
    const result = classified.filter(region => {
        const contained = classified.filter(
            other =>
                other.id !== region.id &&
                isPolygonContained(
                    other.corners,
                    region.corners
                )
        );

        const isComposite = isRedundantCompositeRegion(region, classified);

        if (isComposite) {
            removed.push({
                id: region.id,
                reason: `Composite union: contains ${contained.length} child regions with no extra boundary walls`
            });
            return false;
        }

        return true;
    });

    return result;
}

function planarizeWalls(
    walls: Wall[],
    options: RoomComputationOptions
): PlanarizedWallGraph {
    const tolerance = Number.isFinite(options.snapTolerance) && (options.snapTolerance ?? 0) > 0
        ? options.snapTolerance ?? DEFAULT_SNAP_TOLERANCE
        : DEFAULT_SNAP_TOLERANCE;
    const knownCorners = new Map((options.corners ?? []).map(corner => [corner.id, corner]));
    const orderedWalls = walls
        .filter(wall =>
            isFinitePoint(wall.start.position) &&
            isFinitePoint(wall.end.position) &&
            distanceXZ(wall.start.position, wall.end.position) > tolerance
        )
        .slice()
        .sort(compareWalls);
    const cuts: SplitPoint[][] = orderedWalls.map(wall => {
        const startCorner = knownCorners.get(wall.start.id);
        const endCorner = knownCorners.get(wall.end.id);
        return [
            {
                parameter: 0,
                point: wall.start.position.clone(),
                cornerId: startCorner && distanceXZ(startCorner.position, wall.start.position) <= tolerance
                    ? startCorner.id
                    : wall.start.id
            },
            {
                parameter: 1,
                point: wall.end.position.clone(),
                cornerId: endCorner && distanceXZ(endCorner.position, wall.end.position) <= tolerance
                    ? endCorner.id
                    : wall.end.id
            }
        ];
    });

    for (let firstIndex = 0; firstIndex < orderedWalls.length; firstIndex += 1) {
        for (let secondIndex = firstIndex + 1; secondIndex < orderedWalls.length; secondIndex += 1) {
            addPairIntersections(
                orderedWalls[firstIndex],
                cuts[firstIndex],
                orderedWalls[secondIndex],
                cuts[secondIndex],
                tolerance
            );
        }
    }

    const allCuts = cuts.flat();
    const nodes = clusterSplitPoints(allCuts, tolerance);
    const sourceWallIdsByEdgeId = new Map<string, Set<string>>();
    const edgeEndpoints = new Map<string, [PlanarizedNode, PlanarizedNode]>();
    for (let wallIndex = 0; wallIndex < orderedWalls.length; wallIndex += 1) {
        const wall = orderedWalls[wallIndex];
        const orderedCuts = cuts[wallIndex]
            .filter(cut => cut.node)
            .sort((a, b) => a.parameter - b.parameter || a.node!.id.localeCompare(b.node!.id));
        const uniqueCuts = orderedCuts.filter((cut, index) =>
            index === 0 || cut.node!.id !== orderedCuts[index - 1].node!.id
        );
        for (let index = 0; index < uniqueCuts.length - 1; index += 1) {
            const first = uniqueCuts[index].node!;
            const second = uniqueCuts[index + 1].node!;
            if (first.id === second.id || distanceXZ(first.position, second.position) <= tolerance) {
                continue;
            }
            const orderedNodes = first.id.localeCompare(second.id) < 0
                ? [first, second] as const
                : [second, first] as const;
            const edgeId = stableEdgeId(orderedNodes[0].id, orderedNodes[1].id);
            edgeEndpoints.set(edgeId, [orderedNodes[0], orderedNodes[1]]);
            const sourceIds = sourceWallIdsByEdgeId.get(edgeId) ?? new Set<string>();
            sourceIds.add(wall.id);
            sourceWallIdsByEdgeId.set(edgeId, sourceIds);
        }
    }

    const sourceIdsByEdgeId = new Map(
        [...sourceWallIdsByEdgeId].map(([edgeId, ids]) => [edgeId, [...ids].sort()])
    );
    const topologyWalls = [...edgeEndpoints]
        .sort(([first], [second]) => first.localeCompare(second))
        .map(([id, [start, end]]) => ({
            id,
            start: { id: start.id, position: start.position.clone() },
            end: { id: end.id, position: end.position.clone() }
        }));
    const topologyCornerIds = new Set(topologyWalls.flatMap(wall => [wall.start.id, wall.end.id]));
    return {
        corners: nodes
            .filter(node => topologyCornerIds.has(node.id))
            .map(node => ({ id: node.id, position: node.position.clone() })),
        walls: topologyWalls,
        sourceWallIdsByEdgeId: sourceIdsByEdgeId
    };
}

function addPairIntersections(
    first: Wall,
    firstCuts: SplitPoint[],
    second: Wall,
    secondCuts: SplitPoint[],
    tolerance: number
): void {
    const firstStart = first.start.position;
    const secondStart = second.start.position;
    const firstDirection = subtractXZ(first.end.position, firstStart);
    const secondDirection = subtractXZ(second.end.position, secondStart);
    const firstLength = Math.hypot(firstDirection.x, firstDirection.z);
    const secondLength = Math.hypot(secondDirection.x, secondDirection.z);
    const denominator = crossXZ(firstDirection, secondDirection);
    const offset = subtractXZ(secondStart, firstStart);
    const parallelTolerance = Number.EPSILON * 32 * Math.max(1, firstLength * secondLength);

    if (Math.abs(denominator) > parallelTolerance) {
        const firstParameter = crossXZ(offset, secondDirection) / denominator;
        const secondParameter = crossXZ(offset, firstDirection) / denominator;
        const firstParameterTolerance = tolerance / firstLength;
        const secondParameterTolerance = tolerance / secondLength;
        if (
            firstParameter >= -firstParameterTolerance &&
            firstParameter <= 1 + firstParameterTolerance &&
            secondParameter >= -secondParameterTolerance &&
            secondParameter <= 1 + secondParameterTolerance
        ) {
            const firstPoint = pointAlong(firstStart, firstDirection, clampUnit(firstParameter));
            const secondPoint = pointAlong(secondStart, secondDirection, clampUnit(secondParameter));
            const sharedPoint = midpoint(firstPoint, secondPoint);
            addCut(firstCuts, clampUnit(firstParameter), sharedPoint);
            addCut(secondCuts, clampUnit(secondParameter), sharedPoint);
            return;
        }
    }

    const connections = [
        endpointConnection(first.start.position, 0, first.start.id, secondStart, secondDirection, true),
        endpointConnection(first.end.position, 1, first.end.id, secondStart, secondDirection, true),
        endpointConnection(second.start.position, 0, second.start.id, firstStart, firstDirection, false),
        endpointConnection(second.end.position, 1, second.end.id, firstStart, firstDirection, false)
    ].filter(connection => connection.distance <= tolerance)
        .sort((a, b) =>
            a.distance - b.distance ||
            a.firstParameter - b.firstParameter ||
            a.secondParameter - b.secondParameter
        );

    for (const connection of connections) {
        const sharedPoint = midpoint(connection.firstPoint, connection.secondPoint);
        addCut(firstCuts, connection.firstParameter, sharedPoint, connection.firstCornerId);
        addCut(secondCuts, connection.secondParameter, sharedPoint, connection.secondCornerId);
    }
}

interface EndpointConnection {
    firstParameter: number;
    secondParameter: number;
    firstPoint: Vector3;
    secondPoint: Vector3;
    firstCornerId?: string;
    secondCornerId?: string;
    distance: number;
}

function endpointConnection(
    endpoint: Vector3,
    endpointParameter: number,
    endpointCornerId: string,
    segmentStart: Vector3,
    segmentDirection: Vector3,
    endpointBelongsToFirstWall: boolean
): EndpointConnection {
    const segmentLengthSquared =
        segmentDirection.x * segmentDirection.x +
        segmentDirection.z * segmentDirection.z;
    const rawParameter = (
        (endpoint.x - segmentStart.x) * segmentDirection.x +
        (endpoint.z - segmentStart.z) * segmentDirection.z
    ) / segmentLengthSquared;
    const segmentParameter = clampUnit(rawParameter);
    const projectedPoint = pointAlong(segmentStart, segmentDirection, segmentParameter);
    return {
        firstParameter: endpointBelongsToFirstWall ? endpointParameter : segmentParameter,
        secondParameter: endpointBelongsToFirstWall ? segmentParameter : endpointParameter,
        firstPoint: endpoint,
        secondPoint: projectedPoint,
        firstCornerId: endpointBelongsToFirstWall ? endpointCornerId : undefined,
        secondCornerId: endpointBelongsToFirstWall ? undefined : endpointCornerId,
        distance: distanceXZ(endpoint, projectedPoint)
    };
}

function addCut(
    cuts: SplitPoint[],
    parameter: number,
    point: Vector3,
    cornerId?: string
): void {
    cuts.push({
        parameter,
        point: point.clone(),
        ...(cornerId ? { cornerId } : {})
    });
}

function clusterSplitPoints(
    splitPoints: SplitPoint[],
    tolerance: number
): PlanarizedNode[] {
    const sortedPoints = [...splitPoints].sort((a, b) =>
        Number(!a.cornerId) - Number(!b.cornerId) ||
        (a.cornerId ?? "").localeCompare(b.cornerId ?? "") ||
        a.point.x - b.point.x ||
        a.point.z - b.point.z
    );
    const nodes: PlanarizedNode[] = [];
    const buckets = new Map<string, PlanarizedNode[]>();
    for (const splitPoint of sortedPoints) {
        const cellX = Math.floor(splitPoint.point.x / tolerance);
        const cellZ = Math.floor(splitPoint.point.z / tolerance);
        const candidates: PlanarizedNode[] = [];
        for (let x = cellX - 1; x <= cellX + 1; x += 1) {
            for (let z = cellZ - 1; z <= cellZ + 1; z += 1) {
                candidates.push(...(buckets.get(`${x}:${z}`) ?? []));
            }
        }
        const existing = candidates
            .map(node => ({ node, distance: distanceXZ(node.position, splitPoint.point) }))
            .filter(candidate => candidate.distance <= tolerance)
            .sort((a, b) =>
                a.distance - b.distance ||
                a.node.position.x - b.node.position.x ||
                a.node.position.z - b.node.position.z
            )[0]?.node;
        const node = existing ?? {
            id: "",
            position: splitPoint.point.clone(),
            cornerIds: new Set<string>()
        };
        if (!existing) {
            nodes.push(node);
            const bucketKey = `${cellX}:${cellZ}`;
            const bucket = buckets.get(bucketKey) ?? [];
            bucket.push(node);
            buckets.set(bucketKey, bucket);
        }
        if (splitPoint.cornerId) node.cornerIds.add(splitPoint.cornerId);
        splitPoint.node = node;
    }

    const cornerIdCounts = new Map<string, number>();
    for (const node of nodes) {
        for (const id of node.cornerIds) {
            cornerIdCounts.set(id, (cornerIdCounts.get(id) ?? 0) + 1);
        }
    }
    const usedIds = new Set<string>();
    for (const node of [...nodes].sort(compareNodes)) {
        const compatibleCornerId = [...node.cornerIds]
            .sort()
            .find(id => cornerIdCounts.get(id) === 1 && !usedIds.has(id));
        const baseId = compatibleCornerId ??
            `room-node:${stableCoordinate(node.position.x)}:${stableCoordinate(node.position.z)}`;
        let candidateId = baseId;
        let suffix = 1;
        while (usedIds.has(candidateId)) {
            candidateId = `${baseId}:${suffix}`;
            suffix += 1;
        }
        node.id = candidateId;
        usedIds.add(node.id);
    }
    return nodes.sort(compareNodes);
}

function findBridgeWallIds(corners: Corner[], walls: Wall[]): Set<string> {
    const adjacency = new Map<string, Array<{ neighborId: string; wallId: string }>>();
    for (const corner of corners) adjacency.set(corner.id, []);
    for (const wall of walls) {
        adjacency.get(wall.start.id)?.push({ neighborId: wall.end.id, wallId: wall.id });
        adjacency.get(wall.end.id)?.push({ neighborId: wall.start.id, wallId: wall.id });
    }

    const discoveredAt = new Map<string, number>();
    const lowLink = new Map<string, number>();
    const bridges = new Set<string>();
    let time = 0;
    const visit = (nodeId: string, parentWallId: string | null): void => {
        time += 1;
        discoveredAt.set(nodeId, time);
        lowLink.set(nodeId, time);
        for (const edge of adjacency.get(nodeId) ?? []) {
            if (edge.wallId === parentWallId) continue;
            if (!discoveredAt.has(edge.neighborId)) {
                visit(edge.neighborId, edge.wallId);
                lowLink.set(
                    nodeId,
                    Math.min(lowLink.get(nodeId)!, lowLink.get(edge.neighborId)!)
                );
                if (lowLink.get(edge.neighborId)! > discoveredAt.get(nodeId)!) {
                    bridges.add(edge.wallId);
                }
            } else {
                lowLink.set(
                    nodeId,
                    Math.min(lowLink.get(nodeId)!, discoveredAt.get(edge.neighborId)!)
                );
            }
        }
    };
    for (const corner of corners) {
        if (!discoveredAt.has(corner.id)) visit(corner.id, null);
    }
    return bridges;
}

function compareWalls(first: Wall, second: Wall): number {
    return first.id.localeCompare(second.id) ||
        wallGeometryKey(first).localeCompare(wallGeometryKey(second));
}

function wallGeometryKey(wall: Wall): string {
    const endpoints = [
        `${stableCoordinate(wall.start.position.x)},${stableCoordinate(wall.start.position.z)}`,
        `${stableCoordinate(wall.end.position.x)},${stableCoordinate(wall.end.position.z)}`
    ].sort();
    return endpoints.join("|");
}

function compareNodes(first: PlanarizedNode, second: PlanarizedNode): number {
    return first.position.x - second.position.x ||
        first.position.z - second.position.z ||
        first.id.localeCompare(second.id);
}

function stableEdgeId(firstNodeId: string, secondNodeId: string): string {
    return `room-edge:${JSON.stringify([firstNodeId, secondNodeId])}`;
}

function stableCoordinate(value: number): string {
    const normalized = Object.is(value, -0) ? 0 : value;
    return Number(normalized.toFixed(9)).toString();
}

function isFinitePoint(point: Vector3): boolean {
    return Number.isFinite(point.x) && Number.isFinite(point.z);
}

function distanceXZ(first: Vector3, second: Vector3): number {
    return Math.hypot(first.x - second.x, first.z - second.z);
}

function subtractXZ(first: Vector3, second: Vector3): Vector3 {
    return new Vector3(first.x - second.x, 0, first.z - second.z);
}

function crossXZ(first: Vector3, second: Vector3): number {
    return first.x * second.z - first.z * second.x;
}

function pointAlong(start: Vector3, direction: Vector3, parameter: number): Vector3 {
    return new Vector3(
        start.x + direction.x * parameter,
        start.y + direction.y * parameter,
        start.z + direction.z * parameter
    );
}

function midpoint(first: Vector3, second: Vector3): Vector3 {
    return new Vector3(
        (first.x + second.x) / 2,
        (first.y + second.y) / 2,
        (first.z + second.z) / 2
    );
}

function clampUnit(parameter: number): number {
    return Math.max(0, Math.min(1, parameter));
}

function classifyRegionRelationships(
    regions: Region[]
): Region[] {

    /*
     * Start from a completely clean relationship state.
     *
     * This is important because solveRegions() is called repeatedly.
     * Relationships must never depend on the order in which rooms
     * were originally created.
     */

    const candidates: Region[] = regions.map(
        region => ({
            ...region,

            parentRegionId: null,

            childRegionIds: [],

            adjacentRegionIds: [],

            relationshipSummary: [],

            boundaryLoops: [
                {
                    corners: region.corners,
                    wallIds: region.walls.map(
                        wall => wall.id
                    )
                }
            ]
        })
    );

    /*
     * ----------------------------------------
     * STEP 1
     * Find adjacent regions.
     * ----------------------------------------
     */

    for (const region of candidates) {

        for (const other of candidates) {

            if (region.id === other.id) {
                continue;
            }

            const sharesWall =
                region.walls.some(
                    wall =>
                        other.walls.some(
                            otherWall =>
                                otherWall.id === wall.id
                        )
                );

            if (!sharesWall) {
                continue;
            }

            if (
                !region.adjacentRegionIds.includes(
                    other.id
                )
            ) {
                region.adjacentRegionIds.push(
                    other.id
                );
            }

            if (
                !region.relationshipSummary.includes(
                    "sharesWall"
                )
            ) {
                region.relationshipSummary.push(
                    "sharesWall"
                );
            }
        }
    }

    /*
     * ----------------------------------------
     * STEP 2
     * Find every region that contains another.
     * ----------------------------------------
     *
     * We deliberately do NOT use creation order.
     *
     * A room created first or last produces the
     * same containment hierarchy.
     */

    for (const region of candidates) {

        const possibleParents =
            candidates.filter(other => {

                if (other.id === region.id) {
                    return false;
                }

                if (
                    other.area <= region.area
                ) {
                    return false;
                }

                return isPolygonStrictlyContained(
                    region.corners,
                    other.corners
                );
            });

        if (possibleParents.length === 0) {
            continue;
        }

        /*
         * If several polygons contain this region,
         * choose the smallest containing polygon.
         *
         * Example:
         *
         * BIG
         *   └── MEDIUM
         *         └── SMALL
         *
         * SMALL's parent should be MEDIUM,
         * not BIG.
         */

        possibleParents.sort(
            (a, b) =>
                a.area - b.area
        );

        const parent =
            possibleParents[0];

        region.parentRegionId =
            parent.id;
    }

    /*
     * ----------------------------------------
     * STEP 3
     * Build child relationships.
     * ----------------------------------------
     */

    for (const region of candidates) {

        if (!region.parentRegionId) {
            continue;
        }

        const parent =
            candidates.find(
                candidate =>
                    candidate.id ===
                    region.parentRegionId
            );

        if (!parent) {
            continue;
        }

        if (
            !parent.childRegionIds.includes(
                region.id
            )
        ) {
            parent.childRegionIds.push(
                region.id
            );
        }

        if (
            !parent.relationshipSummary.includes(
                "contains"
            )
        ) {
            parent.relationshipSummary.push(
                "contains"
            );
        }

        if (
            !region.relationshipSummary.includes(
                "containedBy"
            )
        ) {
            region.relationshipSummary.push(
                "containedBy"
            );
        }
    }

    /*
     * ----------------------------------------
     * STEP 4
     * Build holes for parent regions.
     * ----------------------------------------
     *
     * A child region becomes a hole in its parent.
     *
     * The child itself remains a normal region.
     */

    for (const parent of candidates) {

        if (
            parent.childRegionIds.length === 0
        ) {
            continue;
        }

        for (
            const childId of parent.childRegionIds
        ) {

            const child =
                candidates.find(
                    region =>
                        region.id === childId
                );

            if (!child) {
                continue;
            }

            const childBoundary: BoundaryLoop = {
                corners: child.corners,
                wallIds: child.walls.map(
                    wall => wall.id
                )
            };

            const alreadyExists =
                parent.boundaryLoops.some(
                    loop =>
                        sameBoundary(
                            loop,
                            childBoundary
                        )
                );

            if (!alreadyExists) {
                parent.boundaryLoops.push(
                    childBoundary
                );
            }
        }
    }

    /*
     * ----------------------------------------
     * STEP 5
     * Final metadata.
     * ----------------------------------------
     */

    return candidates.map(region => {

        const outerArea =
            Math.abs(
                polygonArea(region.corners)
            );

        const holeArea =
            region.boundaryLoops
                .slice(1)
                .reduce(
                    (sum, loop) =>
                        sum +
                        Math.abs(
                            polygonArea(
                                loop.corners
                            )
                        ),
                    0
                );

        return {
            ...region,

            area:
                roundArea(Math.max(0, outerArea - holeArea)),

            perimeter:
                polygonPerimeter(
                    region.corners
                ) +
                region.boundaryLoops
                    .slice(1)
                    .reduce(
                        (sum, loop) =>
                            sum +
                            polygonPerimeter(
                                loop.corners
                            ),
                        0
                    )
        };
    });
}

function roundArea(area: number): number {
    return Math.round(area * 1e12) / 1e12;
}

/*
 * ----------------------------------------
 * Polygon containment
 * ----------------------------------------
 */

function isPointOnSegment(
    point: Vector3,
    a: Vector3,
    b: Vector3,
    tolerance = 0.0001
): boolean {
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const segmentLengthSquared = dx * dx + dz * dz;

    if (segmentLengthSquared <= tolerance * tolerance) {
        return point.distanceTo(a) <= tolerance;
    }

    const t = ((point.x - a.x) * dx + (point.z - a.z) * dz) / segmentLengthSquared;
    if (t < 0 || t > 1) {
        return false;
    }

    const closestX = a.x + t * dx;
    const closestZ = a.z + t * dz;
    const distanceToSegment = Math.hypot(point.x - closestX, point.z - closestZ);

    return distanceToSegment <= tolerance;
}

function isPointOnPolygonBoundary(
    point: Vector3,
    polygon: Vector3[],
    tolerance = 0.0001
): boolean {
    return polygon.some((corner, index) => {
        const next = polygon[(index + 1) % polygon.length];
        return isPointOnSegment(point, corner, next, tolerance);
    });
}

function pointInOrOnPolygon(
    point: Vector3,
    polygon: Vector3[]
): boolean {
    return pointInPolygon(point, polygon) || isPointOnPolygonBoundary(point, polygon);
}

function isRedundantCompositeRegion(
    region: Region,
    regions: Region[]
): boolean {
    const contained = regions.filter(
        other =>
            other.id !== region.id &&
            isPolygonContained(
                other.corners,
                region.corners
            )
    );

    if (contained.length <= 1) {
        return false;
    }

    const parentWallIds = new Set(
        region.walls.map(wall => wall.id)
    );

    const childWallIds = new Set(
        contained.flatMap(other =>
            other.walls.map(wall => wall.id)
        )
    );

    const hasExtraBoundary =
        Array.from(parentWallIds).some(
            wallId => !childWallIds.has(wallId)
        );

    return !hasExtraBoundary;
}

function isPolygonContained(
    child: Vector3[],
    parent: Vector3[]
): boolean {

    if (
        child.length < 3 ||
        parent.length < 3
    ) {
        return false;
    }

    /*
     * Every child corner may lie inside the parent or exactly on its boundary.
     * Shared edges between a composite outer boundary and its contained child rooms
     * are valid and should not cause the relationship to be rejected.
     */

    for (const point of child) {

        if (
            !pointInOrOnPolygon(
                point,
                parent
            )
        ) {
            return false;
        }
    }

    /*
     * A child boundary must not cross
     * the parent boundary.
     * Collinear overlap along a shared wall is allowed and should be treated as a
     * composite boundary condition rather than a boundary violation.
     */

    for (
        let i = 0;
        i < child.length;
        i++
    ) {

        const a1 = child[i];

        const a2 =
            child[
                (i + 1) % child.length
            ];

        for (
            let j = 0;
            j < parent.length;
            j++
        ) {

            const b1 = parent[j];

            const b2 =
                parent[
                    (j + 1) % parent.length
                ];

            if (
                segmentsProperlyCross(
                    a1,
                    a2,
                    b1,
                    b2
                )
            ) {
                return false;
            }
        }
    }

    return true;
}

function isPolygonStrictlyContained(
    child: Vector3[],
    parent: Vector3[]
): boolean {
    if (!isPolygonContained(child, parent)) {
        return false;
    }

    for (let childIndex = 0; childIndex < child.length; childIndex += 1) {
        const childStart = child[childIndex];
        const childEnd = child[(childIndex + 1) % child.length];
        for (let parentIndex = 0; parentIndex < parent.length; parentIndex += 1) {
            const parentStart = parent[parentIndex];
            const parentEnd = parent[(parentIndex + 1) % parent.length];
            if (
                segmentsProperlyCross(childStart, childEnd, parentStart, parentEnd) ||
                isPointOnSegment(childStart, parentStart, parentEnd) ||
                isPointOnSegment(childEnd, parentStart, parentEnd) ||
                isPointOnSegment(parentStart, childStart, childEnd) ||
                isPointOnSegment(parentEnd, childStart, childEnd)
            ) {
                return false;
            }
        }
    }

    return true;
}

function isSimplePolygon(polygon: Vector3[]): boolean {
    for (let i = 0; i < polygon.length; i += 1) {
        const start = polygon[i];
        const end = polygon[(i + 1) % polygon.length];
        if (start.distanceTo(end) <= 0.0001) {
            return false;
        }

        for (let j = i + 1; j < polygon.length; j += 1) {
            const next = polygon[(j + 1) % polygon.length];
            const adjacent = j === i + 1 || (i === 0 && j === polygon.length - 1);
            if (adjacent) continue;

            const otherStart = polygon[j];
            if (
                segmentsProperlyCross(start, end, otherStart, next) ||
                isPointOnSegment(start, otherStart, next) ||
                isPointOnSegment(end, otherStart, next) ||
                isPointOnSegment(otherStart, start, end) ||
                isPointOnSegment(next, start, end)
            ) {
                return false;
            }
        }
    }

    return true;
}

/*
 * ----------------------------------------
 * Boundary comparison
 * ----------------------------------------
 */

function sameBoundary(
    a: BoundaryLoop,
    b: BoundaryLoop
): boolean {

    if (
        a.corners.length !==
        b.corners.length
    ) {
        return false;
    }

    return a.corners.every(
        point =>
            b.corners.some(
                other =>
                    point.distanceTo(other) <
                    0.0001
            )
    );
}

/*
 * ----------------------------------------
 * Segment intersection
 * ----------------------------------------
 *
 * Touching at an existing corner is allowed.
 * Actual crossing is not.
 */

function segmentsProperlyCross(
    a1: Vector3,
    a2: Vector3,
    b1: Vector3,
    b2: Vector3
): boolean {

    const o1 =
        orientation(
            a1,
            a2,
            b1
        );

    const o2 =
        orientation(
            a1,
            a2,
            b2
        );

    const o3 =
        orientation(
            b1,
            b2,
            a1
        );

    const o4 =
        orientation(
            b1,
            b2,
            a2
        );

    if (
        o1 === 0 &&
        o2 === 0 &&
        o3 === 0 &&
        o4 === 0
    ) {
        return false;
    }

    /*
     * If either segment only touches the other at an endpoint or sits along the
     * same line, it is not a proper crossing.
     */
    if (
        o1 === 0 ||
        o2 === 0 ||
        o3 === 0 ||
        o4 === 0
    ) {
        return false;
    }

    return (
        (o1 > 0) !== (o2 > 0) &&
        (o3 > 0) !== (o4 > 0)
    );
}

function orientation(
    a: Vector3,
    b: Vector3,
    c: Vector3
): number {

    const value =
        (b.x - a.x) *
        (c.z - a.z) -
        (b.z - a.z) *
        (c.x - a.x);

    if (
        Math.abs(value) <
        0.00001
    ) {
        return 0;
    }

    return value > 0
        ? 1
        : -1;
}