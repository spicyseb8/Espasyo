import assert from "node:assert/strict";
import test from "node:test";
import { Vector3 } from "three";
import {
    drawPreview,
    getAdjacentWallIds,
    placeDimensionLabels,
    roomDims,
    splitHover,
    wallDragDims,
    wallHover,
    wallDims
} from "./dimensionGeometry.ts";
import {
    moveStructureWall,
    moveStructureWallAnchored,
    moveStructureWallEndpoint
} from "./structureGeometry.ts";

function makeRegion(id, loops) {
    const boundaryLoops = loops.map(loop => ({
        corners: loop.points.map(point => new Vector3(point.x, 0, point.z)),
        wallIds: loop.wallIds
    }));
    return {
        id,
        corners: boundaryLoops[0].corners,
        walls: [],
        boundaryLoops,
        parentRegionId: null,
        childRegionIds: [],
        adjacentRegionIds: [],
        area: 0,
        perimeter: 0,
        relationshipSummary: []
    };
}

function makeLoop(points, prefix) {
    return {
        points,
        wallIds: points.map((_, index) => `${prefix}-${index}`)
    };
}

function wallsForLoop(loop) {
    return loop.points.map((start, index) => {
        const end = loop.points[(index + 1) % loop.points.length];
        return {
            id: loop.wallIds[index],
            start: { id: `${loop.wallIds[index]}-start`, position: { ...start, y: 0 } },
            end: { id: `${loop.wallIds[index]}-end`, position: { ...end, y: 0 } }
        };
    });
}

const outerLoop = makeLoop([
    { x: 0, z: 0 },
    { x: 4, z: 0 },
    { x: 4, z: 3 },
    { x: 0, z: 3 }
], "outer");

test("drawing preview dimensions use the snapped endpoints and centimeter labels", () => {
    const dimensions = drawPreview({ x: 1, z: 2 }, { x: 4, z: 6 });

    assert.equal(dimensions.length, 1);
    assert.equal(dimensions[0].label, "500 cm");
    assert.equal(dimensions[0].tone, "preview");
    assert.equal(dimensions[0].offsetPx, 14);
    assert.deepEqual(dimensions[0].start, { x: 1, z: 2 });
    assert.deepEqual(dimensions[0].end, { x: 4, z: 6 });
    assert.equal(drawPreview({ x: 0, z: 0 }, { x: 0, z: 0 }).length, 0);

    const preview = drawPreview({ x: 0, z: 0 }, { x: 5, z: 0 });
    const placed = placeDimensionLabels(preview, { x: 0, z: 0, scale: 12 }, 800, 600);
    assert.equal(placed[0].visible, true);
    assert.ok(placed[0].labelPosition < 0.78);
});

test("split hover projects onto the wall, reports both lengths, and ignores endpoint clicks", () => {
    const wall = {
        id: "wall-1",
        start: { id: "start", position: { x: 0, y: 0, z: 0 } },
        end: { id: "end", position: { x: 4, y: 0, z: 0 } }
    };
    const preview = splitHover(wall, { x: 2, z: 0.02 }, 0.05);

    assert.deepEqual(preview.point, { x: 2, z: 0 });
    assert.deepEqual(preview.dimensions.map(dimension => dimension.label), ["200 cm", "200 cm"]);
    assert.deepEqual(preview.dimensions.map(dimension => dimension.offsetPx), [0, 0]);
    assert.ok(preview.dimensions.every(dimension => dimension.tone === "preview"));
    assert.deepEqual(
        preview.dimensions.map(dimension => dimension.id),
        splitHover(wall, { x: 2, z: 0.02 }, 0.05).dimensions.map(dimension => dimension.id)
    );
    assert.equal(splitHover(wall, { x: 0, z: 0 }, 0.05), null);
    assert.equal(splitHover(wall, { x: 2, z: 1 }, 0.05), null);
});

test("wall hover dimensions split the existing wall into two live centerline spans", () => {
    const wall = {
        id: "hover-wall",
        start: { id: "start", position: { x: 1, y: 0, z: 2 } },
        end: { id: "end", position: { x: 5, y: 0, z: 2 } }
    };
    const preview = wallHover([wall], { x: 3, z: 2.03 }, 0.1);

    assert.equal(preview.wallId, wall.id);
    assert.deepEqual(preview.dimensions.map(dimension => dimension.label), ["200 cm", "200 cm"]);
    assert.ok(Math.abs(
        Number.parseInt(preview.dimensions[0].label, 10) +
            Number.parseInt(preview.dimensions[1].label, 10) - 400
    ) < 1e-10);
    assert.equal(wallHover([wall], { x: 3, z: 2.5 }, 0.1), null);
});

test("selected wall dimensions follow both long faces of its thickness footprint", () => {
    const wall = {
        id: "wall-2",
        start: { id: "start", position: { x: 0, y: 0, z: 0 } },
        end: { id: "end", position: { x: 4, y: 0, z: 0 } }
    };
    const dimensions = wallDims(wall, 0.2);

    assert.equal(dimensions.length, 2);
    assert.deepEqual(dimensions.map(dimension => dimension.label), ["420 cm", "420 cm"]);
    assert.deepEqual(dimensions.map(dimension => dimension.start.x), [-0.1, -0.1]);
    assert.deepEqual(dimensions.map(dimension => dimension.end.x), [4.1, 4.1]);
    assert.deepEqual(dimensions.map(dimension => dimension.start.z), [0.1, -0.1]);
    assert.ok(new Set(dimensions.map(dimension => dimension.id)).size === dimensions.length);
});

test("connected wall dimensions update live when dragging a wall moves their shared corner", () => {
    const selectedWall = {
        id: "selected",
        start: { id: "shared-start", position: { x: 0, y: 0, z: 0 } },
        end: { id: "shared-end", position: { x: 2, y: 0, z: 0 } }
    };
    const connectedWall = {
        id: "connected",
        start: { id: "shared-end", position: { x: 2, y: 0, z: 0 } },
        end: { id: "far-end", position: { x: 2, y: 0, z: 3 } }
    };
    const structure = {
        walls: [selectedWall, connectedWall],
        corners: [],
        wallThickness: 0.1,
        doors: [],
        windows: [],
        openings: []
    };
    const adjacentIds = getAdjacentWallIds(structure.walls, selectedWall.id);
    const moved = moveStructureWall(structure, selectedWall.id, { x: 0, z: 1 });
    const before = wallDims(connectedWall, structure.wallThickness);
    const after = wallDims(
        moved.walls.find(wall => wall.id === adjacentIds[0]),
        structure.wallThickness
    );

    assert.deepEqual(adjacentIds, ["connected"]);
    assert.deepEqual(before.map(dimension => dimension.label), ["310 cm", "310 cm"]);
    assert.deepEqual(after.map(dimension => dimension.label), ["210 cm", "210 cm"]);
});

test("wall drag dimensions show live T-junction spans and their merged total", () => {
    const walls = [
        {
            id: "host-lower",
            start: { id: "host-start", position: { x: 0, y: 0, z: 0 } },
            end: { id: "junction", position: { x: 0, y: 0, z: 2 } }
        },
        {
            id: "host-upper",
            start: { id: "junction", position: { x: 0, y: 0, z: 2 } },
            end: { id: "host-end", position: { x: 0, y: 0, z: 5 } }
        },
        {
            id: "selected",
            start: { id: "junction", position: { x: 0, y: 0, z: 2 } },
            end: { id: "selected-end", position: { x: 3, y: 0, z: 2 } }
        },
        {
            id: "corner-neighbor",
            start: { id: "selected-end", position: { x: 3, y: 0, z: 2 } },
            end: { id: "neighbor-end", position: { x: 3, y: 0, z: 5 } }
        }
    ];
    const dimensions = wallDragDims(walls, walls, "selected", 0.2);
    const moved = moveStructureWallAnchored({
        walls,
        corners: [],
        doors: [],
        windows: [],
        openings: [],
        wallFinishes: {}
    }, "selected", { x: 0, z: 0.5 });
    const movedDimensions = wallDragDims(walls, moved.walls, "selected", 0.2);

    assert.deepEqual(
        dimensions.filter(dimension => dimension.id.includes(":span:"))
            .map(dimension => dimension.label),
        ["200 cm", "300 cm", "300 cm"]
    );
    assert.equal(
        dimensions.find(dimension => dimension.id.includes(":total:")).label,
        "500 cm"
    );
    assert.equal(dimensions.filter(dimension => dimension.id.startsWith("wall:selected:")).length, 2);
    assert.deepEqual(
        movedDimensions.filter(dimension => dimension.id.includes(":span:"))
            .map(dimension => dimension.label),
        ["200 cm", "50 cm", "250 cm", "50 cm", "250 cm"]
    );
    assert.equal(
        movedDimensions.find(dimension => dimension.id.includes(":total:")).label,
        "500 cm"
    );
});

test("wall drag dimensions show the full selected wall after an intersection splits it", () => {
    const walls = [
        {
            id: "selected",
            start: { id: "start", position: { x: 0, y: 0, z: 0 } },
            end: { id: "end", position: { x: 0, y: 0, z: 4 } }
        },
        {
            id: "branch",
            start: { id: "branch-start", position: { x: 0, y: 0, z: 2 } },
            end: { id: "branch-end", position: { x: 3, y: 0, z: 2 } }
        }
    ];
    const moved = moveStructureWallAnchored({
        walls,
        corners: [],
        doors: [],
        windows: [],
        openings: [],
        wallFinishes: {}
    }, "selected", { x: 1, z: 0 });
    const dimensions = wallDragDims(walls, moved.walls, "selected", 0.2);
    const total = dimensions.find(dimension =>
        dimension.id.startsWith("drag:selected:selected:total:")
    );

    assert.equal(moved.walls.filter(wall =>
        Math.abs(wall.start.position.x - 1) < 1e-8 &&
        Math.abs(wall.end.position.x - 1) < 1e-8
    ).length, 2);
    assert.equal(total?.label, "400 cm");
});

test("endpoint dimensions track extension, return, and shortening from one wall snapshot", () => {
    const walls = [
        {
            id: "selected",
            start: { id: "start", position: { x: 0, y: 0, z: 0 } },
            end: { id: "end", position: { x: 4, y: 0, z: 0 } }
        },
        {
            id: "host",
            start: { id: "host-start", position: { x: 6, y: 0, z: -1 } },
            end: { id: "host-end", position: { x: 6, y: 0, z: 1 } }
        }
    ];
    const source = {
        walls,
        corners: [],
        doors: [],
        windows: [],
        openings: [],
        wallFinishes: {}
    };
    const makePreview = x => moveStructureWallEndpoint(
        source,
        "selected",
        "end",
        { x, y: 0, z: 0 },
        key => `drag:${key}`
    );
    const extended = makePreview(8);
    const returned = makePreview(4);
    const shortened = makePreview(3);
    const extendedDimensions = wallDragDims(walls, extended.walls, "selected", 0.2);
    const shortenedDimensions = wallDragDims(walls, shortened.walls, "selected", 0.2);

    assert.equal(
        extendedDimensions.find(dimension => dimension.id.includes(":selected:total:"))?.label,
        "800 cm"
    );
    assert.equal(returned, source);
    assert.equal(shortened.walls.length, 2);
    assert.deepEqual(
        wallDims(shortened.walls.find(wall => wall.id === "selected"), 0.2)
            .map(dimension => dimension.label),
        ["320 cm", "320 cm"]
    );
    assert.deepEqual(
        shortenedDimensions.filter(dimension => dimension.id.includes(":span:"))
            .map(dimension => dimension.label),
        []
    );
});

test("room dimensions include every side of outer and hole boundaries", () => {
    const holeLoop = makeLoop([
        { x: 1, z: 1 },
        { x: 1, z: 2 },
        { x: 3, z: 2 },
        { x: 3, z: 1 }
    ], "hole");
    const region = makeRegion("room-1", [outerLoop, holeLoop]);
    const dimensions = roomDims(region, [region], [], 0.1);
    const totalDimensions = dimensions.filter(dimension => dimension.id.endsWith(":total"));

    assert.equal(totalDimensions.length, 8);
    assert.equal(dimensions.length, 8);
    assert.ok(totalDimensions.some(dimension => dimension.label === "400 cm"));
    assert.ok(totalDimensions.some(dimension => dimension.label === "200 cm"));
    const outerNormal = totalDimensions.find(dimension =>
        dimension.id.includes("loop:0:side:0")
    ).normal;
    const holeNormal = totalDimensions.find(dimension =>
        dimension.id.includes("loop:1:side:0")
    ).normal;
    assert.ok(Math.abs(outerNormal.x) < 1e-10 && Math.abs(outerNormal.z + 1) < 1e-10);
    assert.ok(Math.abs(holeNormal.x - 1) < 1e-10 && Math.abs(holeNormal.z) < 1e-10);
    assert.ok(new Set(dimensions.map(dimension => dimension.id)).size === dimensions.length);
});

test("room dimensions merge consecutive collinear edges and avoid duplicate unobstructed tiers", () => {
    const loop = makeLoop([
        { x: 0, z: 0 },
        { x: 2, z: 0 },
        { x: 4, z: 0 },
        { x: 4, z: 3 },
        { x: 0, z: 3 }
    ], "split-side");
    const region = makeRegion("merged-room", [loop]);
    const dimensions = roomDims(region, [region], [], 0.1);
    const bottomSide = dimensions.filter(dimension =>
        dimension.id.includes(":side:0:")
    );

    assert.equal(dimensions.length, 4);
    assert.deepEqual(bottomSide.map(dimension => dimension.label), ["400 cm"]);
});

test("room sides retain far totals and split near dimensions around attached wall stubs", () => {
    const region = makeRegion("room-2", [outerLoop]);
    const boundaryWalls = wallsForLoop(outerLoop);
    const stub = {
        id: "attached-stub",
        start: { id: "stub-start", position: { x: 2, y: 0, z: 0 } },
        end: { id: "stub-end", position: { x: 2, y: 0, z: 1 } }
    };
    const dimensions = roomDims(region, [region], [...boundaryWalls, stub], 0.1);
    const bottomSide = dimensions.filter(dimension =>
        dimension.id.startsWith("room:room-2:loop:0:side:0")
    );

    assert.ok(bottomSide.some(dimension => dimension.id.endsWith(":total") && dimension.label === "400 cm"));
    assert.deepEqual(
        bottomSide.filter(dimension => dimension.id.includes(":span:")).map(dimension => dimension.label),
        ["195 cm", "195 cm"]
    );
});

test("dimension labels are hidden only when they cannot fit and collisions resolve deterministically", () => {
    const dimensions = [
        {
            id: "first",
            start: { x: 0, z: 0 },
            end: { x: 2, z: 0 },
            label: "200 cm",
            normal: { x: 0, z: 1 },
            offsetPx: 16
        },
        {
            id: "second",
            start: { x: 0, z: 0 },
            end: { x: 2, z: 0 },
            label: "200 cm",
            normal: { x: 0, z: 1 },
            offsetPx: 16
        },
        {
            id: "too-short",
            start: { x: 0, z: 0 },
            end: { x: 0.2, z: 0 },
            label: "200 cm",
            normal: { x: 0, z: 1 },
            offsetPx: 16
        }
    ];
    const viewport = { x: 0, z: 0, scale: 64 };
    const firstLayout = placeDimensionLabels(dimensions, viewport, 800, 600);
    const secondLayout = placeDimensionLabels(dimensions, viewport, 800, 600);

    assert.equal(firstLayout[0].visible, true);
    assert.equal(firstLayout[1].visible, true);
    assert.ok(firstLayout[1].collisionOffsetPx > 0);
    assert.equal(firstLayout[2].visible, false);
    assert.deepEqual(firstLayout, secondLayout);
    assert.throws(
        () => placeDimensionLabels([dimensions[0], { ...dimensions[1], id: dimensions[0].id }], viewport, 800, 600),
        /Duplicate dimension identifier/
    );
});
