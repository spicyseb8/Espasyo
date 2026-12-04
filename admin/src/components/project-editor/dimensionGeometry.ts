import type { Region } from "@/components/project-loader/engine/regions/Polygon";
import type { StructureWall } from "./structureTypes";
import type { FloorPlanViewport } from "./floorPlanViewport.ts";
import { worldToScreen } from "./floorPlanViewport.ts";

export interface DimensionPoint {
    x: number;
    z: number;
}

export interface Dimension {
    id: string;
    start: DimensionPoint;
    end: DimensionPoint;
    label: string;
    normal: DimensionPoint;
    offsetPx: number;
    labelPosition?: number;
    tone?: "preview" | "selected" | "drawing" | "wall" | "room" | "split";
}

export interface PlacedDimension extends Dimension {
    collisionOffsetPx: number;
    visible: boolean;
}

export interface SplitHoverPreview {
    point: DimensionPoint;
    dimensions: Dimension[];
}

export interface WallHoverPreview extends SplitHoverPreview {
    wallId: string;
}

interface Interval {
    start: number;
    end: number;
}

interface Segment {
    id: string;
    start: DimensionPoint;
    end: DimensionPoint;
}

const LABEL_FONT_SIZE = 11;
const COLLISION_STEP_PX = 12;

function formatCentimeters(length: number): string {
    return formatCentimeterValue(Number((length * 100).toFixed(1)));
}

function formatCentimeterValue(centimeters: number): string {
    return `${Number(centimeters.toFixed(1))} cm`;
}

function getLength(start: DimensionPoint, end: DimensionPoint): number {
    return Math.hypot(end.x - start.x, end.z - start.z);
}

function isFinitePoint(point: DimensionPoint): boolean {
    return Number.isFinite(point.x) && Number.isFinite(point.z);
}

function getPerpendicular(start: DimensionPoint, end: DimensionPoint): DimensionPoint {
    const dx = end.x - start.x;
    const dz = end.z - start.z;
    const length = Math.hypot(dx, dz);
    if (length <= 0) return { x: 0, z: 1 };
    return { x: -dz / length, z: dx / length };
}

function offsetPoint(point: DimensionPoint, direction: DimensionPoint, distance: number): DimensionPoint {
    return {
        x: point.x + direction.x * distance,
        z: point.z + direction.z * distance
    };
}

function toPoint(point: { x: number; z: number }): DimensionPoint {
    return { x: point.x, z: point.z };
}

export function drawPreview(
    start: DimensionPoint,
    snappedCursor: DimensionPoint,
    offsetPx = 14
): Dimension[] {
    const length = getLength(start, snappedCursor);
    if (!isFinitePoint(start) || !isFinitePoint(snappedCursor) || length <= 0.001) return [];
    return [{
        id: "drawing-preview",
        start: toPoint(start),
        end: toPoint(snappedCursor),
        label: formatCentimeters(length),
        normal: getPerpendicular(start, snappedCursor),
        offsetPx,
        labelPosition: 0.78,
        tone: "preview"
    }];
}

function projectPointOnSegment(
    point: DimensionPoint,
    start: DimensionPoint,
    end: DimensionPoint
): { point: DimensionPoint; parameter: number; distance: number } {
    const dx = end.x - start.x;
    const dz = end.z - start.z;
    const lengthSquared = dx * dx + dz * dz;
    if (lengthSquared <= 0) {
        return {
            point: toPoint(start),
            parameter: 0,
            distance: getLength(point, start)
        };
    }
    const parameter = Math.max(0, Math.min(1,
        ((point.x - start.x) * dx + (point.z - start.z) * dz) / lengthSquared
    ));
    const projected = {
        x: start.x + parameter * dx,
        z: start.z + parameter * dz
    };
    return {
        point: projected,
        parameter,
        distance: getLength(point, projected)
    };
}

export function splitHover(
    wall: StructureWall,
    cursor: DimensionPoint,
    tolerance = 0.12,
    offsetPx = 0
): SplitHoverPreview | null {
    const start = toPoint(wall.start.position);
    const end = toPoint(wall.end.position);
    const length = getLength(start, end);
    if (
        !isFinitePoint(start) ||
        !isFinitePoint(end) ||
        !isFinitePoint(cursor) ||
        length <= 0.02 ||
        !Number.isFinite(tolerance) ||
        tolerance < 0
    ) return null;

    const projection = projectPointOnSegment(cursor, start, end);
    const firstLength = length * projection.parameter;
    const secondLength = length - firstLength;
    if (
        projection.distance > tolerance ||
        firstLength <= 0.01 ||
        secondLength <= 0.01
    ) return null;

    const normal = getPerpendicular(start, end);
    const firstCentimeters = Number((firstLength * 100).toFixed(1));
    const totalCentimeters = Number((length * 100).toFixed(1));
    return {
        point: projection.point,
        dimensions: [
            {
                id: `split:${wall.id}:first`,
                start,
                end: projection.point,
                label: formatCentimeterValue(firstCentimeters),
                normal,
                offsetPx,
                tone: "preview"
            },
            {
                id: `split:${wall.id}:second`,
                start: projection.point,
                end,
                label: formatCentimeterValue(totalCentimeters - firstCentimeters),
                normal,
                offsetPx,
                tone: "preview"
            }
        ]
    };
}

export function wallHover(
    walls: StructureWall[],
    cursor: DimensionPoint,
    tolerance: number,
    offsetPx = 0
): WallHoverPreview | null {
    let nearest: WallHoverPreview | null = null;
    let nearestDistance = Number.POSITIVE_INFINITY;
    for (const wall of walls) {
        const preview = splitHover(wall, cursor, tolerance, offsetPx);
        if (!preview) continue;
        const distance = getLength(cursor, preview.point);
        if (distance < nearestDistance) {
            nearest = { wallId: wall.id, ...preview };
            nearestDistance = distance;
        }
    }
    return nearest;
}

export function wallDims(
    wall: StructureWall,
    thickness: number,
    offsetPx = 16
): Dimension[] {
    const centerStart = toPoint(wall.start.position);
    const centerEnd = toPoint(wall.end.position);
    const length = getLength(centerStart, centerEnd);
    if (
        !isFinitePoint(centerStart) ||
        !isFinitePoint(centerEnd) ||
        length <= 0.001 ||
        !Number.isFinite(thickness) ||
        thickness < 0
    ) return [];

    const perpendicular = getPerpendicular(centerStart, centerEnd);
    const tangent = {
        x: (centerEnd.x - centerStart.x) / length,
        z: (centerEnd.z - centerStart.z) / length
    };
    return [1, -1].map(side => {
        const faceNormal = {
            x: perpendicular.x * side,
            z: perpendicular.z * side
        };
        const faceStart = offsetPoint(
            offsetPoint(centerStart, tangent, -thickness * 0.5),
            faceNormal,
            thickness * 0.5
        );
        const faceEnd = offsetPoint(
            offsetPoint(centerEnd, tangent, thickness * 0.5),
            faceNormal,
            thickness * 0.5
        );
        return {
            id: `wall:${wall.id}:face:${side > 0 ? "positive" : "negative"}`,
            start: faceStart,
            end: faceEnd,
            label: formatCentimeters(length + thickness),
            normal: faceNormal,
            offsetPx,
            tone: "selected" as const
        };
    });
}

export function getAdjacentWallIds(walls: StructureWall[], wallId: string): string[] {
    const wall = walls.find(item => item.id === wallId);
    if (!wall) return [];

    const cornerIds = new Set([wall.start.id, wall.end.id]);
    return walls
        .filter(item => item.id !== wallId &&
            (cornerIds.has(item.start.id) || cornerIds.has(item.end.id)))
        .map(item => item.id);
}

function getPerpendicularDimension(
    start: DimensionPoint,
    end: DimensionPoint
): DimensionPoint {
    const length = getLength(start, end);
    return length <= 0.001
        ? { x: 0, z: 1 }
        : { x: -(end.z - start.z) / length, z: (end.x - start.x) / length };
}

function getCollinearWallGroup(
    wall: StructureWall,
    groups: StructureWall[][]
): StructureWall[] | null {
    const start = toPoint(wall.start.position);
    const end = toPoint(wall.end.position);
    const direction = { x: end.x - start.x, z: end.z - start.z };
    const length = Math.hypot(direction.x, direction.z);
    if (length <= 0.001) return null;

    return groups.find(group => {
        const baseStart = toPoint(group[0].start.position);
        const baseEnd = toPoint(group[0].end.position);
        const baseDirection = {
            x: baseEnd.x - baseStart.x,
            z: baseEnd.z - baseStart.z
        };
        const baseLength = Math.hypot(baseDirection.x, baseDirection.z);
        if (baseLength <= 0.001) return false;
        const cross = direction.x * baseDirection.z - direction.z * baseDirection.x;
        const offsetCross =
            (start.x - baseStart.x) * baseDirection.z -
            (start.z - baseStart.z) * baseDirection.x;
        return Math.abs(cross) <= length * baseLength * 0.0001 &&
            Math.abs(offsetCross) <= baseLength * 0.001;
    }) ?? null;
}

export function wallDragDims(
    sourceWalls: StructureWall[],
    movedWalls: StructureWall[],
    wallId: string,
    thickness: number
): Dimension[] {
    const selectedWall = movedWalls.find(wall => wall.id === wallId);
    if (!selectedWall || !sourceWalls.some(wall => wall.id === wallId)) return [];

    const dimensions = wallDims(selectedWall, thickness, 16);
    const getConnectedCollinearPath = (seedId: string): StructureWall[] => {
        const seed = movedWalls.find(wall => wall.id === seedId);
        if (!seed) return [];
        const path = [seed];
        const pathIds = new Set([seed.id]);
        let changed = true;
        while (changed) {
            changed = false;
            const cornerIds = new Set(path.flatMap(wall => [wall.start.id, wall.end.id]));
            for (const candidate of movedWalls) {
                if (
                    pathIds.has(candidate.id) ||
                    (!cornerIds.has(candidate.start.id) && !cornerIds.has(candidate.end.id)) ||
                    !getCollinearWallGroup(candidate, [[seed]])
                ) continue;
                path.push(candidate);
                pathIds.add(candidate.id);
                changed = true;
            }
        }
        return path;
    };
    const addPathDimensions = (path: StructureWall[], kind: "selected" | "adjacent") => {
        if (path.length === 0) return;
        const pathIds = path.map(wall => wall.id).sort();
        const dimensionTone = "selected" as const;
        for (const wall of path) {
            if (kind === "selected" && wall.id === selectedWall.id) continue;
            const start = toPoint(wall.start.position);
            const end = toPoint(wall.end.position);
            const length = getLength(start, end);
            if (length <= 0.01) continue;
            dimensions.push({
                id: `drag:${wallId}:${kind}:span:${wall.id}`,
                start,
                end,
                label: formatCentimeters(length),
                normal: getPerpendicularDimension(start, end),
                offsetPx: 14,
                tone: dimensionTone
            });
        }
        if (path.length < 2) return;

        const baseStart = toPoint(path[0].start.position);
        const baseEnd = toPoint(path[0].end.position);
        const baseLength = getLength(baseStart, baseEnd);
        if (baseLength <= 0.001) return;
        const direction = {
            x: (baseEnd.x - baseStart.x) / baseLength,
            z: (baseEnd.z - baseStart.z) / baseLength
        };
        const intervals = path.map(wall => {
            const start = toPoint(wall.start.position);
            const end = toPoint(wall.end.position);
            const first = (start.x - baseStart.x) * direction.x +
                (start.z - baseStart.z) * direction.z;
            const second = (end.x - baseStart.x) * direction.x +
                (end.z - baseStart.z) * direction.z;
            return { start: Math.min(first, second), end: Math.max(first, second) };
        });
        const startDistance = Math.min(...intervals.map(interval => interval.start));
        const endDistance = Math.max(...intervals.map(interval => interval.end));
        if (endDistance - startDistance <= 0.01) return;
        const start = {
            x: baseStart.x + direction.x * startDistance,
            z: baseStart.z + direction.z * startDistance
        };
        const end = {
            x: baseStart.x + direction.x * endDistance,
            z: baseStart.z + direction.z * endDistance
        };
        dimensions.push({
            id: `drag:${wallId}:${kind}:total:${pathIds.join(":")}`,
            start,
            end,
            label: formatCentimeters(endDistance - startDistance),
            normal: getPerpendicularDimension(start, end),
            offsetPx: kind === "selected" ? 36 : 28,
            tone: dimensionTone
        });
    };

    const selectedPath = getConnectedCollinearPath(wallId);
    addPathDimensions(selectedPath, "selected");

    const dimensionedAdjacentIds = new Set<string>();
    for (const adjacentId of getAdjacentWallIds(sourceWalls, wallId)) {
        const path = getConnectedCollinearPath(adjacentId);
        if (path.some(wall => dimensionedAdjacentIds.has(wall.id))) continue;
        for (const wall of path) dimensionedAdjacentIds.add(wall.id);
        addPathDimensions(path, "adjacent");
    }
    return dimensions;
}

function getRingArea(points: DimensionPoint[]): number {
    let area = 0;
    for (let index = 0; index < points.length; index += 1) {
        const current = points[index];
        const next = points[(index + 1) % points.length];
        area += current.x * next.z - next.x * current.z;
    }
    return area * 0.5;
}

function getRoomSideNormal(
    points: DimensionPoint[],
    start: DimensionPoint,
    end: DimensionPoint,
    isHole: boolean
): DimensionPoint {
    const area = getRingArea(points);
    const sideNormal = getPerpendicular(start, end);
    const polygonOutside = area >= 0
        ? { x: -sideNormal.x, z: -sideNormal.z }
        : sideNormal;
    return isHole
        ? { x: -polygonOutside.x, z: -polygonOutside.z }
        : polygonOutside;
}

function getRoomObstacleSegments(
    regions: Region[],
    walls: StructureWall[]
): Segment[] {
    const segments: Segment[] = walls.map(wall => ({
        id: `wall:${wall.id}`,
        start: toPoint(wall.start.position),
        end: toPoint(wall.end.position)
    }));
    for (const region of regions) {
        for (let loopIndex = 0; loopIndex < region.boundaryLoops.length; loopIndex += 1) {
            const loop = region.boundaryLoops[loopIndex];
            const points = loop.corners.map(corner => toPoint(corner));
            for (let index = 0; index < points.length; index += 1) {
                segments.push({
                    id: `region:${region.id}:loop:${loopIndex}:side:${index}`,
                    start: points[index],
                    end: points[(index + 1) % points.length]
                });
            }
        }
    }
    return segments;
}

function getObstructedIntervals(
    start: DimensionPoint,
    end: DimensionPoint,
    normal: DimensionPoint,
    boundaryWallIds: ReadonlySet<string>,
    obstacles: Segment[],
    wallThickness: number
): Interval[] {
    const sideLength = getLength(start, end);
    const direction = {
        x: (end.x - start.x) / sideLength,
        z: (end.z - start.z) / sideLength
    };
    const clearance = Math.max(0.02, wallThickness * 0.5 + 0.01);
    const intervals: Interval[] = [];

    for (const obstacle of obstacles) {
        if (boundaryWallIds.has(obstacle.id.replace(/^wall:/, ""))) continue;
        const obstacleLength = getLength(obstacle.start, obstacle.end);
        if (obstacleLength <= 0.001) continue;

        const startOffset = {
            x: obstacle.start.x - start.x,
            z: obstacle.start.z - start.z
        };
        const endOffset = {
            x: obstacle.end.x - start.x,
            z: obstacle.end.z - start.z
        };
        const startDistance = startOffset.x * normal.x + startOffset.z * normal.z;
        const endDistance = endOffset.x * normal.x + endOffset.z * normal.z;

        const collinear = Math.abs(startDistance) <= 0.001 &&
            Math.abs(endDistance) <= 0.001;
        if (collinear) continue;

        const firstProjection = startOffset.x * direction.x + startOffset.z * direction.z;
        const secondProjection = endOffset.x * direction.x + endOffset.z * direction.z;
        const crossesSide = startDistance * endDistance <= 0;
        if (crossesSide) {
            const crossingParameter = startDistance === endDistance
                ? 0
                : startDistance / (startDistance - endDistance);
            const crossingProjection = firstProjection +
                (secondProjection - firstProjection) * crossingParameter;
            if (
                Number.isFinite(crossingProjection) &&
                (crossingProjection <= 0.001 || crossingProjection >= sideLength - 0.001)
            ) continue;
        }
        const distanceToSide = crossesSide
            ? 0
            : Math.min(Math.abs(startDistance), Math.abs(endDistance));
        if (distanceToSide > clearance) continue;

        const extent = wallThickness * 0.5;
        const intervalStart = Math.max(0, Math.min(firstProjection, secondProjection) - extent);
        const intervalEnd = Math.min(sideLength, Math.max(firstProjection, secondProjection) + extent);
        if (intervalEnd > intervalStart) intervals.push({ start: intervalStart, end: intervalEnd });
    }

    return intervals.sort((a, b) => a.start - b.start);
}

function mergeIntervals(intervals: Interval[]): Interval[] {
    const merged: Interval[] = [];
    for (const interval of intervals) {
        const previous = merged.at(-1);
        if (!previous || interval.start > previous.end + 0.001) {
            merged.push({ ...interval });
        } else {
            previous.end = Math.max(previous.end, interval.end);
        }
    }
    return merged;
}

function getUnobstructedIntervals(length: number, blocked: Interval[]): Interval[] {
    const free: Interval[] = [];
    let cursor = 0;
    for (const interval of mergeIntervals(blocked)) {
        if (interval.start - cursor > 0.01) free.push({ start: cursor, end: interval.start });
        cursor = Math.max(cursor, interval.end);
    }
    if (length - cursor > 0.01) free.push({ start: cursor, end: length });
    return free;
}

function pointAtDistance(
    start: DimensionPoint,
    end: DimensionPoint,
    distance: number
): DimensionPoint {
    const length = getLength(start, end);
    const ratio = length <= 0 ? 0 : distance / length;
    return {
        x: start.x + (end.x - start.x) * ratio,
        z: start.z + (end.z - start.z) * ratio
    };
}

function isCollinearForward(
    previous: DimensionPoint,
    current: DimensionPoint,
    next: DimensionPoint
): boolean {
    const first = { x: current.x - previous.x, z: current.z - previous.z };
    const second = { x: next.x - current.x, z: next.z - current.z };
    const firstLength = Math.hypot(first.x, first.z);
    const secondLength = Math.hypot(second.x, second.z);
    return firstLength > 0.001 &&
        secondLength > 0.001 &&
        Math.abs(first.x * second.z - first.z * second.x) <=
            firstLength * secondLength * 0.0001 &&
        first.x * second.x + first.z * second.z > 0;
}

function getMergedLoopSides(
    points: DimensionPoint[],
    wallIds: string[]
): Array<{ start: DimensionPoint; end: DimensionPoint; wallIds: string[] }> {
    const count = points.length;
    if (count < 3) return [];
    const startIndex = points.findIndex((current, index) =>
        !isCollinearForward(
            points[(index + count - 1) % count],
            current,
            points[(index + 1) % count]
        )
    );
    if (startIndex < 0) return [];

    const sides: Array<{ start: DimensionPoint; end: DimensionPoint; wallIds: string[] }> = [];
    let currentIndex = startIndex;
    do {
        let nextIndex = (currentIndex + 1) % count;
        const sideWallIds = wallIds[currentIndex] ? [wallIds[currentIndex]] : [];
        while (
            nextIndex !== startIndex &&
            isCollinearForward(
                points[(nextIndex + count - 1) % count],
                points[nextIndex],
                points[(nextIndex + 1) % count]
            )
        ) {
            if (wallIds[nextIndex]) sideWallIds.push(wallIds[nextIndex]);
            nextIndex = (nextIndex + 1) % count;
        }
        sides.push({
            start: points[currentIndex],
            end: points[nextIndex],
            wallIds: sideWallIds
        });
        currentIndex = nextIndex;
    } while (currentIndex !== startIndex && sides.length <= count);

    return sides;
}

export function roomDims(
    room: Region,
    regions: Region[],
    walls: StructureWall[],
    wallThickness: number,
    nearOffsetPx = 14,
    farOffsetPx = 36
): Dimension[] {
    const obstacles = getRoomObstacleSegments(regions, walls);
    const dimensions: Dimension[] = [];

    for (let loopIndex = 0; loopIndex < room.boundaryLoops.length; loopIndex += 1) {
        const loop = room.boundaryLoops[loopIndex];
        const points = loop.corners.map(corner => toPoint(corner));
        if (points.length < 3 || points.some(point => !isFinitePoint(point))) continue;
        const sides = getMergedLoopSides(points, loop.wallIds);

        for (let sideIndex = 0; sideIndex < sides.length; sideIndex += 1) {
            const { start, end, wallIds } = sides[sideIndex];
            const length = getLength(start, end);
            if (length <= 0.01) continue;

            const normal = getRoomSideNormal(points, start, end, loopIndex > 0);
            const baseId = `room:${room.id}:loop:${loopIndex}:side:${sideIndex}`;
            const blocked = getObstructedIntervals(
                start,
                end,
                normal,
                new Set(wallIds),
                obstacles,
                wallThickness
            );
            const mergedBlocked = mergeIntervals(blocked);
            const hasObstacles = mergedBlocked.length > 0;
            dimensions.push({
                id: `${baseId}:total`,
                start,
                end,
                label: formatCentimeters(length),
                normal,
                offsetPx: hasObstacles ? farOffsetPx : 16,
                tone: "selected"
            });
            if (!hasObstacles) continue;

            const freeIntervals = getUnobstructedIntervals(length, mergedBlocked);
            freeIntervals.forEach((interval, intervalIndex) => {
                const spanLength = interval.end - interval.start;
                dimensions.push({
                    id: `${baseId}:span:${intervalIndex}`,
                    start: pointAtDistance(start, end, interval.start),
                    end: pointAtDistance(start, end, interval.end),
                    label: formatCentimeters(spanLength),
                    normal,
                    offsetPx: nearOffsetPx,
                    tone: "selected"
                });
            });
        }
    }

    return dimensions;
}

function getLabelWidth(label: string): number {
    return Math.max(24, label.length * LABEL_FONT_SIZE * 0.58 + 12);
}

function getScreenNormal(dimension: Dimension): DimensionPoint {
    const length = Math.hypot(dimension.normal.x, dimension.normal.z);
    if (length <= 0) return { x: 0, z: -1 };
    return {
        x: dimension.normal.x / length,
        z: -dimension.normal.z / length
    };
}

function getLabelBounds(
    dimension: Dimension,
    offsetPx: number,
    viewport: FloorPlanViewport,
    width: number,
    height: number
): { left: number; right: number; top: number; bottom: number } {
    const start = worldToScreen(dimension.start, viewport, width, height);
    const end = worldToScreen(dimension.end, viewport, width, height);
    const startX = start.x;
    const startY = start.y;
    const endX = end.x;
    const endY = end.y;
    const lineDx = endX - startX;
    const lineDy = endY - startY;
    const lineLength = Math.hypot(lineDx, lineDy);
    const angle = lineLength <= 0 ? 0 : Math.atan2(lineDy, lineDx);
    const normal = getScreenNormal(dimension);
    const labelPosition = dimension.labelPosition ?? 0.5;
    const centerX = startX + lineDx * labelPosition + normal.x * offsetPx;
    const centerY = startY + lineDy * labelPosition + normal.z * offsetPx;
    const uprightAngle = angle > Math.PI / 2
        ? angle - Math.PI
        : angle < -Math.PI / 2
            ? angle + Math.PI
            : angle;
    const labelWidth = getLabelWidth(dimension.label);
    const labelHeight = LABEL_FONT_SIZE + 8;
    const halfWidth = (
        Math.abs(Math.cos(uprightAngle)) * labelWidth +
        Math.abs(Math.sin(uprightAngle)) * labelHeight
    ) * 0.5;
    const halfHeight = (
        Math.abs(Math.sin(uprightAngle)) * labelWidth +
        Math.abs(Math.cos(uprightAngle)) * labelHeight
    ) * 0.5;
    return {
        left: centerX - halfWidth,
        right: centerX + halfWidth,
        top: centerY - halfHeight,
        bottom: centerY + halfHeight
    };
}

function rectanglesOverlap(
    first: { left: number; right: number; top: number; bottom: number },
    second: { left: number; right: number; top: number; bottom: number }
): boolean {
    return first.left < second.right &&
        first.right > second.left &&
        first.top < second.bottom &&
        first.bottom > second.top;
}

export function placeDimensionLabels(
    dimensions: Dimension[],
    viewport: FloorPlanViewport,
    width: number,
    height: number
): PlacedDimension[] {
    const ids = new Set<string>();
    for (const dimension of dimensions) {
        if (ids.has(dimension.id)) {
            throw new Error(`Duplicate dimension identifier: ${dimension.id}`);
        }
        ids.add(dimension.id);
    }

    const acceptedBounds: Array<{ left: number; right: number; top: number; bottom: number }> = [];
    return dimensions.map(dimension => {
        const start = worldToScreen(dimension.start, viewport, width, height);
        const end = worldToScreen(dimension.end, viewport, width, height);
        const projectedLength = Math.hypot(end.x - start.x, end.y - start.y);
        const labelWidth = getLabelWidth(dimension.label);
        const visible = projectedLength >= labelWidth + 8;
        const anchorMargin = visible
            ? (labelWidth * 0.5 + 4) / projectedLength
            : 0.5;
        const requestedPosition = dimension.labelPosition ?? 0.5;
        const labelPosition = visible
            ? Math.max(anchorMargin, Math.min(1 - anchorMargin, requestedPosition))
            : requestedPosition;
        const positionedDimension = { ...dimension, labelPosition };
        let collisionOffsetPx = 0;

        if (visible) {
            const maxAttempts = Math.max(16, dimensions.length * 4);
            for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
                const bounds = getLabelBounds(
                    positionedDimension,
                    dimension.offsetPx + collisionOffsetPx,
                    viewport,
                    width,
                    height
                );
                if (!acceptedBounds.some(accepted => rectanglesOverlap(bounds, accepted))) {
                    acceptedBounds.push(bounds);
                    break;
                }
                collisionOffsetPx += COLLISION_STEP_PX;
            }
        }

        return { ...positionedDimension, collisionOffsetPx, visible };
    });
}
