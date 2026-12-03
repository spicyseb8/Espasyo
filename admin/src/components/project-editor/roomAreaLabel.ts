import type { Region } from "../project-loader/engine/regions/Polygon";

export interface RoomAreaLabelPoint {
    x: number;
    z: number;
    clearance: number;
}

interface Point2D {
    x: number;
    z: number;
}

interface SearchCell extends Point2D {
    halfSize: number;
    distance: number;
    maximumDistance: number;
}

const AREA_LABEL_FONT_SIZE_PX = 12;
const MAX_LABEL_SEARCH_CELLS = 4096;

function ringArea(points: Point2D[]): number {
    let area = 0;
    for (let index = 0; index < points.length; index += 1) {
        const current = points[index];
        const next = points[(index + 1) % points.length];
        area += current.x * next.z - next.x * current.z;
    }
    return area * 0.5;
}

function pointInRing(point: Point2D, ring: Point2D[]): boolean {
    let inside = false;
    for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
        const current = ring[index];
        const prior = ring[previous];
        if ((current.z > point.z) !== (prior.z > point.z)) {
            const crossingX = (prior.x - current.x) * (point.z - current.z) /
                (prior.z - current.z) + current.x;
            if (point.x < crossingX) inside = !inside;
        }
    }
    return inside;
}

function distanceToSegment(point: Point2D, start: Point2D, end: Point2D): number {
    const dx = end.x - start.x;
    const dz = end.z - start.z;
    const lengthSquared = dx * dx + dz * dz;
    const parameter = lengthSquared <= 0
        ? 0
        : Math.max(0, Math.min(1,
            ((point.x - start.x) * dx + (point.z - start.z) * dz) / lengthSquared
        ));
    return Math.hypot(
        point.x - start.x - parameter * dx,
        point.z - start.z - parameter * dz
    );
}

function signedDistance(point: Point2D, rings: Point2D[][]): number {
    const inRoom = pointInRing(point, rings[0]) &&
        !rings.slice(1).some(hole => pointInRing(point, hole));
    let distance = Number.POSITIVE_INFINITY;
    for (const ring of rings) {
        for (let index = 0; index < ring.length; index += 1) {
            distance = Math.min(
                distance,
                distanceToSegment(point, ring[index], ring[(index + 1) % ring.length])
            );
        }
    }
    return inRoom ? distance : -distance;
}

function makeCell(x: number, z: number, halfSize: number, rings: Point2D[][]): SearchCell {
    const distance = signedDistance({ x, z }, rings);
    return {
        x,
        z,
        halfSize,
        distance,
        maximumDistance: distance + halfSize * Math.SQRT2
    };
}

function pushCell(heap: SearchCell[], cell: SearchCell): void {
    heap.push(cell);
    let index = heap.length - 1;
    while (index > 0) {
        const parent = Math.floor((index - 1) / 2);
        if (heap[parent].maximumDistance >= cell.maximumDistance) break;
        heap[index] = heap[parent];
        index = parent;
    }
    heap[index] = cell;
}

function popCell(heap: SearchCell[]): SearchCell | undefined {
    const first = heap[0];
    const last = heap.pop();
    if (!first || !last || heap.length === 0) return first;

    let index = 0;
    while (true) {
        const left = index * 2 + 1;
        const right = left + 1;
        if (left >= heap.length) break;
        const child = right < heap.length &&
            heap[right].maximumDistance > heap[left].maximumDistance
            ? right
            : left;
        if (heap[child].maximumDistance <= last.maximumDistance) break;
        heap[index] = heap[child];
        index = child;
    }
    heap[index] = last;
    return first;
}

function polygonCentroid(ring: Point2D[]): Point2D | null {
    const area = ringArea(ring);
    if (Math.abs(area) <= 1e-12) return null;
    let x = 0;
    let z = 0;
    for (let index = 0; index < ring.length; index += 1) {
        const current = ring[index];
        const next = ring[(index + 1) % ring.length];
        const cross = current.x * next.z - next.x * current.z;
        x += (current.x + next.x) * cross;
        z += (current.z + next.z) * cross;
    }
    return { x: x / (6 * area), z: z / (6 * area) };
}

export function getRoomAreaLabelPoint(
    region: Pick<Region, "boundaryLoops" | "corners">
): RoomAreaLabelPoint | null {
    const sourceRings = region.boundaryLoops.length > 0
        ? region.boundaryLoops.map(loop => loop.corners)
        : [region.corners];
    if (sourceRings.some(ring => ring.length < 3)) return null;
    const rings = sourceRings.map(ring => ring.map(point => ({ x: point.x, z: point.z })));
    if (rings.some(ring => ring.some(point => !Number.isFinite(point.x) || !Number.isFinite(point.z)))) {
        return null;
    }

    const outer = rings[0];
    const minX = Math.min(...outer.map(point => point.x));
    const maxX = Math.max(...outer.map(point => point.x));
    const minZ = Math.min(...outer.map(point => point.z));
    const maxZ = Math.max(...outer.map(point => point.z));
    const width = maxX - minX;
    const height = maxZ - minZ;
    const smallestDimension = Math.min(width, height);
    const largestDimension = Math.max(width, height);
    if (smallestDimension <= 0 || !Number.isFinite(largestDimension)) return null;

    const cellSize = Math.max(smallestDimension, largestDimension / 40);
    const precision = Math.max(0.005, Math.min(cellSize * 0.02, smallestDimension * 0.01));
    const centers = (minimum: number, maximum: number): number[] => {
        const result: number[] = [];
        for (let start = minimum; start < maximum; start += cellSize) {
            const step = Math.min(cellSize, maximum - start);
            result.push(start + step / 2);
        }
        return result;
    };
    const heap: SearchCell[] = [];
    const xCenters = centers(minX, maxX);
    const zCenters = centers(minZ, maxZ);
    const halfSize = cellSize / 2;
    for (const x of xCenters) {
        for (const z of zCenters) {
            pushCell(heap, makeCell(x, z, halfSize, rings));
        }
    }

    let best: RoomAreaLabelPoint | null = null;
    for (const seed of [
        polygonCentroid(outer),
        { x: (minX + maxX) / 2, z: (minZ + maxZ) / 2 }
    ]) {
        if (!seed) continue;
        const distance = signedDistance(seed, rings);
        if (distance > 0 && (!best || distance > best.clearance)) {
            best = { ...seed, clearance: distance };
        }
    }

    let inspected = 0;
    while (heap.length > 0 && inspected < MAX_LABEL_SEARCH_CELLS) {
        const cell = popCell(heap);
        if (!cell) break;
        inspected += 1;
        if (cell.distance > 0 && (!best || cell.distance > best.clearance)) {
            best = { x: cell.x, z: cell.z, clearance: cell.distance };
        }
        if (
            cell.maximumDistance - (best?.clearance ?? 0) <= precision ||
            cell.halfSize <= precision / 2
        ) continue;

        const nextHalfSize = cell.halfSize / 2;
        for (const xOffset of [-nextHalfSize, nextHalfSize]) {
            for (const zOffset of [-nextHalfSize, nextHalfSize]) {
                pushCell(
                    heap,
                    makeCell(cell.x + xOffset, cell.z + zOffset, nextHalfSize, rings)
                );
            }
        }
    }

    return best;
}

export function formatAreaSquareMeters(area: number): string | null {
    if (!Number.isFinite(area) || area < 0) return null;
    return `${area.toFixed(2)} m²`;
}

export function canShowRoomAreaLabel(
    area: number,
    clearance: number,
    scale: number
): boolean {
    const label = formatAreaSquareMeters(area);
    if (!label || !Number.isFinite(clearance) || !Number.isFinite(scale) || clearance <= 0 || scale <= 0) {
        return false;
    }
    const width = label.length * AREA_LABEL_FONT_SIZE_PX * 0.58 + 4;
    const height = AREA_LABEL_FONT_SIZE_PX + 4;
    const requiredClearance = Math.max(width / 2 + 2, height / 2 + 2);
    return clearance * scale >= requiredClearance;
}
