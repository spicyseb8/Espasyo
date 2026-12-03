import type { StructureWall } from "./structureTypes";

export interface FloorPlanViewport {
    x: number;
    z: number;
    scale: number;
}

export interface ScreenPoint {
    x: number;
    y: number;
}

export function screenToleranceInWorld(pixels: number, scale: number): number {
    if (
        !Number.isFinite(pixels) ||
        pixels < 0 ||
        !Number.isFinite(scale) ||
        scale <= 0
    ) {
        throw new RangeError("Screen tolerance must use non-negative pixels and a positive scale.");
    }
    return pixels / scale;
}

export interface DraftGridBounds {
    x: number;
    z: number;
    width: number;
    height: number;
    minorOriginX: number;
    minorOriginZ: number;
    majorOriginX: number;
    majorOriginZ: number;
}

export function getDraftGridBounds(
    viewport: FloorPlanViewport,
    width: number,
    height: number,
    minorSpacing: number,
    majorSpacing: number,
    padding = 2
): DraftGridBounds {
    if (
        !Number.isFinite(viewport.x) ||
        !Number.isFinite(viewport.z) ||
        !Number.isFinite(viewport.scale) ||
        viewport.scale <= 0 ||
        !Number.isFinite(width) ||
        width <= 0 ||
        !Number.isFinite(height) ||
        height <= 0 ||
        !Number.isFinite(minorSpacing) ||
        minorSpacing <= 0 ||
        !Number.isFinite(majorSpacing) ||
        majorSpacing <= 0 ||
        !Number.isFinite(padding) ||
        padding < 0
    ) {
        throw new RangeError("Draft grid dimensions and spacing must be positive finite values.");
    }

    const minX = viewport.x - width / (2 * viewport.scale) - padding;
    const minZ = viewport.z - height / (2 * viewport.scale) - padding;
    const maxX = viewport.x + width / (2 * viewport.scale) + padding;
    const maxZ = viewport.z + height / (2 * viewport.scale) + padding;
    const alignOrigin = (value: number, spacing: number) =>
        Math.floor(value / spacing) * spacing;

    const minorOriginX = alignOrigin(minX, minorSpacing);
    const minorOriginZ = alignOrigin(minZ, minorSpacing);

    return {
        x: minorOriginX,
        z: minorOriginZ,
        width: maxX - minorOriginX,
        height: maxZ - minorOriginZ,
        minorOriginX,
        minorOriginZ,
        majorOriginX: alignOrigin(minX, majorSpacing),
        majorOriginZ: alignOrigin(minZ, majorSpacing)
    };
}

export function worldToScreen(
    point: { x: number; z: number },
    viewport: FloorPlanViewport,
    width: number,
    height: number
): ScreenPoint {
    return {
        x: width / 2 + (point.x - viewport.x) * viewport.scale,
        y: height / 2 - (point.z - viewport.z) * viewport.scale
    };
}

export function screenToWorld(
    point: ScreenPoint,
    viewport: FloorPlanViewport,
    width: number,
    height: number
): { x: number; z: number } {
    return {
        x: viewport.x + (point.x - width / 2) / viewport.scale,
        z: viewport.z - (point.y - height / 2) / viewport.scale
    };
}

export function zoomViewportAtPoint(
    viewport: FloorPlanViewport,
    point: ScreenPoint,
    width: number,
    height: number,
    nextScale: number
): FloorPlanViewport {
    const worldPoint = screenToWorld(point, viewport, width, height);
    const scale = Math.max(12, Math.min(240, nextScale));
    return {
        x: worldPoint.x - (point.x - width / 2) / scale,
        z: worldPoint.z + (point.y - height / 2) / scale,
        scale
    };
}

export function getWallMovementError(
    previousWalls: StructureWall[],
    nextWalls: StructureWall[]
): string | null {
    const previousIssues = getWallGeometryIssues(previousWalls);
    const nextIssues = getWallGeometryIssues(nextWalls);
    const newIssue = [...nextIssues].find(issue => !previousIssues.has(issue));
    if (!newIssue) return null;
    if (newIssue.startsWith("short:")) return "Walls must be longer than 1 mm.";
    if (newIssue.startsWith("duplicate:")) return "This move would create a duplicate wall.";
    return "This move would create a new wall intersection or overlap. Move the endpoint to a junction instead.";
}

function getWallGeometryIssues(walls: StructureWall[]): Set<string> {
    const issues = new Set<string>();
    for (const wall of walls) {
        const length = Math.hypot(
            wall.end.position.x - wall.start.position.x,
            wall.end.position.z - wall.start.position.z
        );
        if (length <= 0.001) issues.add(`short:${wall.id}`);
    }

    for (let firstIndex = 0; firstIndex < walls.length; firstIndex += 1) {
        const first = walls[firstIndex];
        for (let secondIndex = firstIndex + 1; secondIndex < walls.length; secondIndex += 1) {
            const second = walls[secondIndex];
            const sharedEndpoint = [first.start, first.end].some(firstCorner =>
                [second.start, second.end].some(secondCorner =>
                    firstCorner.id === secondCorner.id ||
                    Math.hypot(
                        firstCorner.position.x - secondCorner.position.x,
                        firstCorner.position.z - secondCorner.position.z
                    ) <= 0.001
                )
            );
            const intersections = segmentIntersections(first, second);
            if (intersections.length === 0) continue;
            const onlySharedEndpoint = sharedEndpoint &&
                intersections.length === 1 &&
                [first.start, first.end].some(firstCorner =>
                    [second.start, second.end].some(secondCorner =>
                        Math.hypot(
                            firstCorner.position.x - secondCorner.position.x,
                            firstCorner.position.z - secondCorner.position.z
                        ) <= 0.001 &&
                        Math.hypot(
                            firstCorner.position.x - intersections[0].x,
                            firstCorner.position.z - intersections[0].z
                        ) <= 0.001
                    )
                );
            if (!onlySharedEndpoint) {
                issues.add(`intersection:${[first.id, second.id].sort().join(":")}`);
            }
        }
    }
    return issues;
}

function segmentIntersections(
    first: StructureWall,
    second: StructureWall
): Array<{ x: number; z: number }> {
    const a = first.start.position;
    const b = first.end.position;
    const c = second.start.position;
    const d = second.end.position;
    const dx1 = b.x - a.x;
    const dz1 = b.z - a.z;
    const dx2 = d.x - c.x;
    const dz2 = d.z - c.z;
    const denominator = dx1 * dz2 - dz1 * dx2;
    const cross = (c.x - a.x) * dz1 - (c.z - a.z) * dx1;
    const epsilon = 1e-8;
    const unique: Array<{ x: number; z: number }> = [];
    const add = (point: { x: number; z: number }) => {
        if (!unique.some(item => Math.hypot(item.x - point.x, item.z - point.z) <= 0.001)) {
            unique.push({ x: point.x, z: point.z });
        }
    };

    if (Math.abs(denominator) <= epsilon) {
        if (Math.abs(cross) > epsilon) return unique;
        const onSegment = (point: { x: number; z: number }, start: { x: number; z: number }, end: { x: number; z: number }) =>
            point.x >= Math.min(start.x, end.x) - epsilon &&
            point.x <= Math.max(start.x, end.x) + epsilon &&
            point.z >= Math.min(start.z, end.z) - epsilon &&
            point.z <= Math.max(start.z, end.z) + epsilon;
        for (const point of [a, b, c, d]) {
            if (onSegment(point, a, b) && onSegment(point, c, d)) add(point);
        }
        return unique;
    }

    const t = ((c.x - a.x) * dz2 - (c.z - a.z) * dx2) / denominator;
    const u = ((c.x - a.x) * dz1 - (c.z - a.z) * dx1) / denominator;
    if (t >= -epsilon && t <= 1 + epsilon && u >= -epsilon && u <= 1 + epsilon) {
        add({ x: a.x + t * dx1, z: a.z + t * dz1 });
    }
    return unique;
}
