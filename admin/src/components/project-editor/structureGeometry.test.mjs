import assert from "node:assert/strict";
import test from "node:test";
import { Vector3 } from "three";
import { buildAdminWallMeshes } from "../project-loader/engine/walls/AdminWallMeshBuilder.ts";
import { polygonArea } from "../project-loader/engine/regions/Polygon.ts";
import {
    addWallLoopToStructure,
    addWallSegmentBetweenPoints,
    addWallSegmentToStructure,
    createManagedStructureFromExteriorOutline,
    getExteriorWallOutline,
    findOrCreateCorner,
    getStructureCornerCandidates,
    getUniqueCornersById,
    findNearestWallEndpoint,
    getHostedWallElementError,
    getWallsAtStructureCorner,
    getWallMovementAxis,
    constrainWallMovementDelta,
    snapAxisAlignedWallDelta,
    classifyWallAttachment,
    getRoomPreviewGeometry,
    findSegmentIntersections,
    hasPartialPolygonOverlap,
    normalizeStructure,
    moveStructureCorner,
    moveStructureWall,
    moveStructureWallAnchored,
    moveStructureWallEndpoint,
    moveStructureWalls,
    projectWallEndpointPosition,
    mergeCollinearWalls,
    reconcileFloorFinishAssignments,
    removeStructureWalls,
    resolveWallDrawingPoint,
    removeDuplicateWalls,
    splitWall,
    splitStructureWallAtPoint,
    snapPointToStructure,
    snap90Degrees,
    snapToCorner,
    snapToGrid,
    wallLength,
    wallSurfaceArea
} from "./structureGeometry.ts";
import {
    createManagedStructure,
    loadManagedEditorFloors,
    serializeManagedStructureProject
} from "./structureTypes.ts";
import {
    createStructureHistoryEntry,
    redoStructureHistory,
    undoStructureHistory
} from "./staircaseHistory.ts";
import { calculateBuildElementPlacement } from "./buildElementPlacement.ts";
import { computeRooms, solveRegions } from "../project-loader/engine/regions/RegionSolver.ts";
import { createAdminFloorGeometry } from "../project-loader/loader-components/floorGeometry.ts";
import { getWallMovementError } from "./floorPlanViewport.ts";

function solveStructureRegions(structure) {
    return solveRegions(
        engineCorners(structure),
        engineWalls(structure)
    );
}

function engineCorners(structure) {
    return structure.corners.map(corner => ({
        id: corner.id,
        position: new Vector3(corner.position.x, 0, corner.position.z)
    }));
}

function engineWalls(structure) {
    return structure.walls.map(wall => ({
        id: wall.id,
        start: {
            id: wall.start.id,
            position: new Vector3(wall.start.position.x, 0, wall.start.position.z)
        },
        end: {
            id: wall.end.id,
            position: new Vector3(wall.end.position.x, 0, wall.end.position.z)
        }
    }));
}

function computeStructureRooms(structure, options = {}) {
    return computeRooms(engineWalls(structure), {
        corners: engineCorners(structure),
        ...options
    });
}

function assertFloorTriangulation(regions) {
    const meshes = [];
    for (const region of regions) {
        const geometry = createAdminFloorGeometry(region.boundaryLoops);
        assert.ok(geometry, `region ${region.id} should produce floor geometry`);
        const positions = geometry.getAttribute("position");
        const indices = geometry.getIndex();
        assert.ok(positions && positions.count >= 3);
        assert.ok(indices && indices.count >= 3);
        assert.ok([...positions.array].every(Number.isFinite));
        let geometryArea = 0;
        for (let index = 0; index < indices.count; index += 3) {
            const a = new Vector3().fromBufferAttribute(positions, indices.getX(index));
            const b = new Vector3().fromBufferAttribute(positions, indices.getX(index + 1));
            const c = new Vector3().fromBufferAttribute(positions, indices.getX(index + 2));
            assert.ok(b.clone().sub(a).cross(c.clone().sub(a)).lengthSq() > 0);
            geometryArea +=
                Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) / 2;
        }

        assert.ok(Math.abs(geometryArea - Math.abs(region.area)) < 0.001);
        meshes.push({
            area: Math.abs(region.area),
            vertexCount: positions.count,
            indexCount: indices.count
        });
        geometry.dispose();
    }
    return meshes;
}

test("axis-aligned wall drags move perpendicular to the wall while diagonal drags stay unconstrained", () => {
    const horizontal = {
        id: "horizontal",
        start: { id: "h-start", position: { x: 0, y: 0, z: 2 } },
        end: { id: "h-end", position: { x: 4, y: 0, z: 2 } }
    };
    const vertical = {
        id: "vertical",
        start: { id: "v-start", position: { x: 3, y: 0, z: 0 } },
        end: { id: "v-end", position: { x: 3, y: 0, z: 4 } }
    };
    const diagonal = {
        id: "diagonal",
        start: { id: "d-start", position: { x: 0, y: 0, z: 0 } },
        end: { id: "d-end", position: { x: 4, y: 0, z: 3 } }
    };

    assert.equal(getWallMovementAxis(horizontal), "z");
    assert.equal(getWallMovementAxis(vertical), "x");
    assert.equal(getWallMovementAxis(diagonal), null);
    assert.deepEqual(constrainWallMovementDelta({ x: 1.5, z: -0.75 }, "x"), { x: 1.5, z: 0 });
    assert.deepEqual(constrainWallMovementDelta({ x: 1.5, z: -0.75 }, "z"), { x: 0, z: -0.75 });
    assert.deepEqual(constrainWallMovementDelta({ x: 1.5, z: -0.75 }, null), { x: 1.5, z: -0.75 });
});

test("horizontal wall snapping changes only Z and preserves its X coordinates", () => {
    const wall = {
        id: "moving",
        start: { id: "moving-start", position: { x: 0.1, y: 0, z: 0 } },
        end: { id: "moving-end", position: { x: 2.1, y: 0, z: 0 } }
    };
    const target = { id: "target", position: { x: 0.12, y: 0, z: 1.05 } };
    const structure = {
        snapEnabled: true,
        gridSize: 0,
        corners: [wall.start, wall.end, target],
        walls: [
            wall,
            {
                id: "target-wall",
                start: target,
                end: { id: "target-end", position: { x: 1.12, y: 0, z: 1.05 } }
            }
        ]
    };
    const snapped = snapAxisAlignedWallDelta(
        structure,
        wall.id,
        { x: 0.8, z: 0.99 },
        "z",
        0.08
    );

    assert.equal(snapped.x, 0);
    assert.ok(Math.abs(snapped.z - 1.05) < 1e-10);
});

function addRectangularRoom(structure, minX, minZ, maxX, maxZ, prefix) {
    const corners = [
        { id: `${prefix}-sw`, position: { x: minX, y: 0, z: minZ } },
        { id: `${prefix}-se`, position: { x: maxX, y: 0, z: minZ } },
        { id: `${prefix}-ne`, position: { x: maxX, y: 0, z: maxZ } },
        { id: `${prefix}-nw`, position: { x: minX, y: 0, z: maxZ } }
    ];
    let result = { ...structure, corners: [...structure.corners, ...corners] };
    for (let index = 0; index < corners.length; index += 1) {
        result = addWallSegmentToStructure(
            result,
            corners[index],
            corners[(index + 1) % corners.length]
        );
    }
    return result;
}

test("new managed structures default to 2.6-meter walls", () => {
    const structure = createManagedStructure("project-1", "Plan", "client-1");

    assert.equal(structure.wallHeight, 2.6);
});

test("copying the first-floor outline keeps only exterior geometry with fresh IDs", () => {
    let source = createManagedStructure("project-1", "Plan", "client-1");
    source = addRectangularRoom(source, 0, 0, 4, 4, "left");
    source = addRectangularRoom(source, 4, 0, 8, 4, "right");
    source.doors = [{
        id: "door-source",
        assetId: "door-asset",
        wallId: source.walls[0].id,
        position: new Vector3(),
        rotationY: 0,
        width: 1,
        height: 2,
        depth: 0.1
    }];
    source.windows = [{
        id: "window-source",
        assetId: "window-asset",
        wallId: source.walls[0].id,
        position: new Vector3(),
        rotationY: 0,
        width: 1,
        height: 1,
        depth: 0.1
    }];
    source.openings = [{
        id: "opening-source",
        wallId: source.walls[0].id,
        position: new Vector3(),
        rotationY: 0,
        width: 1,
        height: 2,
        depth: 0.1,
        shape: "rectangle"
    }];
    source.furniture = [{ id: "furniture-source" }];
    source.floorFinishes = { room: "tile" };
    source.wallFinishes = { room: { wall: "paint" } };
    source.wallHeight = 3.2;
    source.wallThickness = 0.2;
    source.gridSize = 0.5;
    source.snapEnabled = false;

    const exterior = getExteriorWallOutline(
        source.corners,
        source.walls,
        solveStructureRegions(source)
    );
    const copied = createManagedStructureFromExteriorOutline(source);

    assert.equal(exterior.walls.length, 6);
    assert.equal(copied.walls.length, exterior.walls.length);
    assert.equal(copied.corners.length, exterior.corners.length);
    assert.equal(solveStructureRegions(copied).length, 1);
    assert.ok(copied.walls.every(wall => !source.walls.some(sourceWall => sourceWall.id === wall.id)));
    assert.ok(copied.corners.every(corner => !source.corners.some(sourceCorner => sourceCorner.id === corner.id)));
    assert.deepEqual(copied.doors, []);
    assert.deepEqual(copied.windows, []);
    assert.deepEqual(copied.openings, []);
    assert.deepEqual(copied.furniture, []);
    assert.deepEqual(copied.floorFinishes, {});
    assert.deepEqual(copied.wallFinishes, {});
    assert.equal(copied.wallHeight, source.wallHeight);
    assert.equal(copied.wallThickness, source.wallThickness);
    assert.equal(copied.gridSize, source.gridSize);
    assert.equal(copied.snapEnabled, source.snapEnabled);
    copied.walls[0].start.position.x = 100;
    assert.notEqual(source.walls[0].start.position.x, 100);
});

test("exterior-outline copy rejects geometry without closed solved boundaries", () => {
    const source = createManagedStructure("project-1", "Plan", "client-1");
    assert.throws(
        () => createManagedStructureFromExteriorOutline(source),
        /no closed room boundaries/
    );
});

function addWallAtPoints(structure, startPosition, endPosition) {
    const start = findOrCreateCorner(startPosition, structure.corners);
    const withStart = { ...structure, corners: start.corners };
    const end = findOrCreateCorner(endPosition, withStart.corners);
    return addWallSegmentToStructure(
        { ...withStart, corners: end.corners },
        start.corner,
        end.corner
    );
}

function addWallAs2DDraft(structure, startPosition, endPosition) {
    return addWallSegmentBetweenPoints(structure, startPosition, endPosition);
}

function addRoomAs2DDraft(structure, minX, minZ, maxX, maxZ) {
    return addWallLoopToStructure(structure, [
        { x: minX, y: 0, z: minZ },
        { x: maxX, y: 0, z: minZ },
        { x: maxX, y: 0, z: maxZ },
        { x: minX, y: 0, z: maxZ }
    ]);
}

test("grid and corner snapping match source geometry conventions", () => {
    assert.deepEqual(snapToGrid({ x: 0.63, y: 0, z: -0.62 }, 0.25), { x: 0.75, y: 0, z: -0.5 });
    assert.deepEqual(snapToCorner({ x: 1.02, y: 0, z: 0 }, [{ id: "a", position: { x: 1, y: 0, z: 0 } }]), { x: 1, y: 0, z: 0 });
});

test("connected 2D wall drawing reuses the shared corner without duplicating records", () => {
    let structure = createManagedStructure("project", "Plan", "owner");
    structure = addWallAs2DDraft(
        structure,
        { x: 0, y: 0, z: 0 },
        { x: 4, y: 0, z: 0 }
    );
    const sharedCornerId = structure.walls[0].end.id;
    structure = addWallAs2DDraft(
        structure,
        { x: 4, y: 0, z: 0 },
        { x: 4, y: 0, z: 4 }
    );

    assert.equal(structure.walls.length, 2);
    assert.equal(structure.walls[1].start.id, sharedCornerId);
    assert.equal(new Set(structure.corners.map(corner => corner.id)).size, structure.corners.length);
    assert.equal(structure.corners.filter(corner => corner.id === sharedCornerId).length, 1);
});

test("2D room drawing reuses existing shared wall endpoints", () => {
    let structure = addRoomAs2DDraft(
        createManagedStructure("project", "Plan", "owner"),
        0,
        0,
        4,
        4
    );
    structure = addRoomAs2DDraft(structure, 4, 0, 8, 4);

    assert.equal(new Set(structure.corners.map(corner => corner.id)).size, structure.corners.length);
    assert.deepEqual(solveStructureRegions(structure).map(region => Math.abs(region.area)).sort(), [16, 16]);
});

test("nested room drawing preserves containment holes and subtracts child areas in either order", () => {
    const makeNestedRooms = (innerFirst) => {
        let structure = createManagedStructure("project", "Plan", "owner");
        if (innerFirst) {
            structure = addRoomAs2DDraft(structure, 2, 2, 4, 4);
            structure = addRoomAs2DDraft(structure, 0, 0, 8, 8);
        } else {
            structure = addRoomAs2DDraft(structure, 0, 0, 8, 8);
            structure = addRoomAs2DDraft(structure, 2, 2, 4, 4);
        }
        return solveStructureRegions(structure);
    };

    for (const regions of [makeNestedRooms(false), makeNestedRooms(true)]) {
        const outer = regions.find(region => region.childRegionIds.length === 1);
        const inner = regions.find(region => region.parentRegionId === outer?.id);

        assert.ok(outer);
        assert.ok(inner);
        assert.equal(outer.boundaryLoops.length, 2);
        assert.equal(outer.area, 60);
        assert.equal(inner.area, 4);
    }
});

test("three nested wall loops produce immediate holes and non-overlapping 2D and 3D floor areas", () => {
    const makeNestedRooms = innerFirst => {
        let structure = createManagedStructure("project", "Plan", "owner");
        const rooms = [
            [0, 0, 10, 10],
            [2, 2, 8, 8],
            [4, 4, 6, 6]
        ];
        for (const [minX, minZ, maxX, maxZ] of innerFirst ? [...rooms].reverse() : rooms) {
            structure = addRoomAs2DDraft(structure, minX, minZ, maxX, maxZ);
        }
        return solveStructureRegions(structure);
    };

    const outerFirst = makeNestedRooms(false);
    const innerFirst = makeNestedRooms(true);
    for (const regions of [outerFirst, innerFirst]) {
        const outer = regions.find(region => region.parentRegionId === null);
        const middle = regions.find(region => region.parentRegionId === outer?.id);
        const inner = regions.find(region => region.parentRegionId === middle?.id);

        assert.ok(outer && middle && inner);
        assert.equal(outer.childRegionIds.length, 1);
        assert.equal(middle.childRegionIds.length, 1);
        assert.equal(outer.boundaryLoops.length, 2);
        assert.equal(middle.boundaryLoops.length, 2);
        assert.deepEqual(
            [outer.area, middle.area, inner.area].sort((a, b) => a - b),
            [4, 32, 64]
        );
        assert.equal(outer.area + middle.area + inner.area, 100);
        assertFloorTriangulation(regions);
    }

    assert.deepEqual(
        outerFirst.map(region => region.id).sort(),
        innerFirst.map(region => region.id).sort()
    );
});

test("room computation planarizes crossing walls and excludes only dangling topology edges", () => {
    const base = addRectangularRoom(
        createManagedStructure("project", "Plan", "owner"),
        0,
        0,
        4,
        4,
        "outer"
    );
    const crossingWall = {
        id: "crossing-wall",
        start: { id: "cross-start", position: { x: -2, y: 0, z: 2 } },
        end: { id: "cross-end", position: { x: 6, y: 0, z: 2 } }
    };
    const crossingStructure = {
        ...base,
        corners: [
            ...base.corners,
            crossingWall.start,
            crossingWall.end
        ],
        walls: [...base.walls, crossingWall]
    };
    const inputSnapshot = JSON.stringify(crossingStructure);
    const crossingRegions = computeStructureRooms(crossingStructure);

    assert.deepEqual(crossingRegions.map(region => region.area).sort(), [8, 8]);
    assert.ok(crossingRegions.every(region =>
        region.walls.some(wall => wall.id === "crossing-wall")
    ));
    assert.ok(crossingRegions[0].adjacentRegionIds.includes(crossingRegions[1].id));
    for (const x of [0, 4]) {
        assert.ok(crossingRegions.some(region =>
            region.corners.some(point => Math.abs(point.x - x) < 1e-9 && point.z === 2)
        ));
    }
    assert.equal(JSON.stringify(crossingStructure), inputSnapshot);

    const danglingWall = {
        id: "dangling-wall",
        start: { id: "dangling-start", position: { x: -2, y: 0, z: 2 } },
        end: { id: "dangling-end", position: { x: 2, y: 0, z: 2 } }
    };
    const danglingStructure = {
        ...base,
        corners: [...base.corners, danglingWall.start, danglingWall.end],
        walls: [...base.walls, danglingWall]
    };
    const danglingRegions = computeStructureRooms(danglingStructure);

    assert.equal(danglingRegions.length, 1);
    assert.equal(danglingRegions[0].area, 16);
    assert.ok(!danglingRegions[0].walls.some(wall => wall.id === "dangling-wall"));
    assert.ok(danglingStructure.walls.some(wall => wall.id === "dangling-wall"));

    const tJunction = {
        ...base,
        corners: [
            ...base.corners,
            { id: "partition-start", position: { x: 2, y: 0, z: 0 } },
            { id: "partition-end", position: { x: 2, y: 0, z: 2 } }
        ],
        walls: [...base.walls, {
            id: "dangling-partition",
            start: { id: "partition-start", position: { x: 2, y: 0, z: 0 } },
            end: { id: "partition-end", position: { x: 2, y: 0, z: 2 } }
        }]
    };
    const tJunctionRegions = computeStructureRooms(tJunction);
    assert.equal(tJunctionRegions.length, 1);
    assert.equal(tJunctionRegions[0].area, 16);

    const openNetwork = {
        ...createManagedStructure("project", "Plan", "owner"),
        corners: [
            { id: "open-a", position: { x: 0, y: 0, z: 0 } },
            { id: "open-b", position: { x: 2, y: 0, z: 0 } },
            { id: "open-c", position: { x: 2, y: 0, z: 2 } }
        ],
        walls: [
            { id: "open-one", start: { id: "open-a", position: { x: 0, y: 0, z: 0 } }, end: { id: "open-b", position: { x: 2, y: 0, z: 0 } } },
            { id: "open-two", start: { id: "open-b", position: { x: 2, y: 0, z: 0 } }, end: { id: "open-c", position: { x: 2, y: 0, z: 2 } } }
        ]
    };
    assert.equal(computeStructureRooms(openNetwork).length, 0);
});

test("room planarization is drawing-order independent and joins only within snap tolerance", () => {
    const structure = {
        ...createManagedStructure("project", "Plan", "owner"),
        corners: [
            { id: "a", position: { x: 0, y: 0, z: 0 } },
            { id: "b", position: { x: 4, y: 0, z: 0 } },
            { id: "c", position: { x: 4, y: 0, z: 4 } },
            { id: "d", position: { x: 0, y: 0, z: 4 } },
            { id: "c-near", position: { x: 3.9995, y: 0, z: 4 } }
        ],
        walls: [
            { id: "bottom", start: { id: "a", position: { x: 0, y: 0, z: 0 } }, end: { id: "b", position: { x: 4, y: 0, z: 0 } } },
            { id: "right", start: { id: "b", position: { x: 4, y: 0, z: 0 } }, end: { id: "c", position: { x: 4, y: 0, z: 4 } } },
            { id: "top", start: { id: "c-near", position: { x: 3.9995, y: 0, z: 4 } }, end: { id: "d", position: { x: 0, y: 0, z: 4 } } },
            { id: "left", start: { id: "d", position: { x: 0, y: 0, z: 4 } }, end: { id: "a", position: { x: 0, y: 0, z: 0 } } }
        ]
    };
    const original = JSON.stringify(structure);
    const forward = computeStructureRooms(structure);
    const reversed = computeStructureRooms({
        ...structure,
        walls: [...structure.walls].reverse()
    });

    assert.equal(forward.length, 1);
    assert.ok(Math.abs(forward[0].area - 16) < 0.01);
    assert.deepEqual(
        forward.map(region => [region.id, region.area]),
        reversed.map(region => [region.id, region.area])
    );
    assert.equal(JSON.stringify(structure), original);

    const outsideTolerance = computeStructureRooms({
        ...structure,
        walls: structure.walls.map(wall => wall.id === "top"
            ? {
                ...wall,
                start: {
                    ...wall.start,
                    position: { x: 3.99, y: 0, z: 4 }
                }
            }
            : wall
        )
    });
    assert.equal(outsideTolerance.length, 0);
});

test("overlapping and reversed wall records share planarized room edges with source references", () => {
    const base = addRectangularRoom(
        createManagedStructure("project", "Plan", "owner"),
        0,
        0,
        4,
        4,
        "room"
    );
    const bottom = base.walls.find(wall =>
        wall.start.position.z === 0 && wall.end.position.z === 0
    );
    assert.ok(bottom);
    const duplicate = {
        ...bottom,
        id: "reversed-duplicate",
        start: bottom.end,
        end: bottom.start
    };
    const partialOverlap = {
        id: "partial-overlap",
        start: { id: "overlap-a", position: { x: 1, y: 0, z: 0 } },
        end: { id: "overlap-b", position: { x: 3, y: 0, z: 0 } }
    };
    const structure = {
        ...base,
        corners: [...base.corners, partialOverlap.start, partialOverlap.end],
        walls: [...base.walls, duplicate, partialOverlap]
    };
    const sourceWalls = engineWalls(structure);
    const originalPartialWall = sourceWalls.find(wall => wall.id === "partial-overlap");
    originalPartialWall.structuralTag = "interior-finish";
    const [region] = computeRooms(sourceWalls, {
        corners: engineCorners(structure)
    });

    assert.ok(region);
    assert.equal(region.area, 16);
    assert.ok(region.walls.some(wall => wall.id === "reversed-duplicate"));
    assert.ok(region.walls.some(wall => wall.id === "partial-overlap"));
    assert.equal(region.walls.find(wall => wall.id === "partial-overlap"), originalPartialWall);
    assert.equal(region.walls.find(wall => wall.id === "partial-overlap").structuralTag, "interior-finish");
});

test("floor finish follows an equivalent wall-derived region and survives serialization", () => {
    let previous = addRoomAs2DDraft(
        createManagedStructure("project", "Plan", "owner"),
        0,
        0,
        8,
        8
    );
    const previousRegion = solveStructureRegions(previous)[0];
    previous = {
        ...previous,
        floorFinishes: { [previousRegion.id]: "oak-floor" }
    };

    const next = addWallAs2DDraft(
        previous,
        { x: -2, y: 0, z: 4 },
        { x: 0, y: 0, z: 4 }
    );
    const nextRegion = solveStructureRegions(next)[0];
    assert.notEqual(nextRegion.id, previousRegion.id);

    const reconciled = reconcileFloorFinishAssignments(previous, next);
    assert.deepEqual(reconciled.floorFinishes, { [nextRegion.id]: "oak-floor" });

    const floor = { floorId: "floor-1", name: "1st Floor", structure: reconciled };
    const saved = serializeManagedStructureProject(
        [floor],
        floor.floorId,
        "Plan",
        "2026-12-03T00:00:00.000Z"
    );
    const loaded = loadManagedEditorFloors(saved);
    assert.deepEqual(loaded.floors[0].structure.floorFinishes, reconciled.floorFinishes);
});

test("floor finish remains associated after moving a room boundary wall", () => {
    let previous = addRoomAs2DDraft(
        createManagedStructure("project", "Plan", "owner"),
        0,
        0,
        8,
        8
    );
    const previousRegion = solveStructureRegions(previous)[0];
    previous = {
        ...previous,
        floorFinishes: { [previousRegion.id]: "oak-floor" }
    };

    const movedWallId = previous.walls[1].id;
    const next = moveStructureWall(previous, movedWallId, { x: 2, z: 0 });
    const nextRegion = solveStructureRegions(next)[0];
    const reconciled = reconcileFloorFinishAssignments(previous, next);

    assert.notEqual(nextRegion.id, previousRegion.id);
    assert.deepEqual(reconciled.floorFinishes, { [nextRegion.id]: "oak-floor" });
});

test("splitting a finished room assigns its finish to one deterministic child region", () => {
    let previous = addRoomAs2DDraft(
        createManagedStructure("project", "Plan", "owner"),
        0,
        0,
        8,
        8
    );
    const previousRegion = solveStructureRegions(previous)[0];
    previous = {
        ...previous,
        floorFinishes: { [previousRegion.id]: "stone-floor" }
    };

    const next = addWallAs2DDraft(
        previous,
        { x: 4, y: 0, z: 0 },
        { x: 4, y: 0, z: 8 }
    );
    const regions = solveStructureRegions(next);
    assert.equal(regions.length, 2);

    const reconciled = reconcileFloorFinishAssignments(previous, next);
    const assignedRegions = regions.filter(
        region => reconciled.floorFinishes[region.id] === "stone-floor"
    );
    assert.equal(assignedRegions.length, 1);
    assert.equal(Object.keys(reconciled.floorFinishes).length, 1);
});

test("merging differently finished adjacent rooms preserves the unapplied assignment", () => {
    let structure = addRoomAs2DDraft(
        createManagedStructure("project", "Plan", "owner"),
        0,
        0,
        4,
        4
    );
    structure = addRoomAs2DDraft(structure, 4, 0, 8, 4);
    const regions = solveStructureRegions(structure);
    assert.equal(regions.length, 2);
    structure = {
        ...structure,
        floorFinishes: {
            [regions[0].id]: "oak-floor",
            [regions[1].id]: "stone-floor"
        }
    };

    const sharedWallId = regions[0].walls.find(wall =>
        regions[1].walls.some(other => other.id === wall.id)
    )?.id;
    assert.ok(sharedWallId);
    const removal = removeStructureWalls(structure, [sharedWallId]);
    const merged = reconcileFloorFinishAssignments(structure, removal.structure);
    const [mergedRegion] = solveStructureRegions(merged);

    assert.ok(mergedRegion);
    assert.ok(["oak-floor", "stone-floor"].includes(merged.floorFinishes[mergedRegion.id]));
    assert.ok(
        Object.entries(merged.floorFinishes).some(
            ([roomId, materialId]) =>
                roomId !== mergedRegion.id &&
                ["oak-floor", "stone-floor"].includes(materialId)
        )
    );
});

test("partition wall movement, deletion, and history regenerate the same wall-derived floor regions", () => {
    const floorId = "floor-room-history";
    const base = addRoomAs2DDraft(
        createManagedStructure("project", "Plan", "owner"),
        0,
        0,
        4,
        4
    );
    const split = addWallAs2DDraft(
        base,
        { x: 2, y: 0, z: 0 },
        { x: 2, y: 0, z: 4 }
    );
    const partition = split.walls.find(wall =>
        wall.start.position.x === 2 &&
        wall.end.position.x === 2
    );
    assert.ok(partition);
    assert.deepEqual(solveStructureRegions(split).map(region => region.area).sort(), [8, 8]);

    const moved = moveStructureWall(split, partition.id, { x: 0.5, z: 0 });
    assert.equal(solveStructureRegions(moved).length, 2);
    assert.equal(
        solveStructureRegions(moved).reduce((total, region) => total + region.area, 0),
        16
    );

    const deletion = removeStructureWalls(moved, [partition.id]).structure;
    assert.deepEqual(solveStructureRegions(deletion).map(region => region.area), [16]);

    const entries = [
        createStructureHistoryEntry(floorId, base, split),
        createStructureHistoryEntry(floorId, split, moved),
        createStructureHistoryEntry(floorId, moved, deletion)
    ];
    let transition = undoStructureHistory(
        [{ floorId, name: "1st Floor", structure: deletion }],
        { [floorId]: entries },
        {},
        floorId
    );
    assert.equal(solveStructureRegions(transition.floors[0].structure).length, 2);
    transition = undoStructureHistory(
        transition.floors,
        transition.historyByFloor,
        transition.futureByFloor,
        floorId
    );
    transition = undoStructureHistory(
        transition.floors,
        transition.historyByFloor,
        transition.futureByFloor,
        floorId
    );
    assert.equal(solveStructureRegions(transition.floors[0].structure).length, 1);
    assert.equal(solveStructureRegions(transition.floors[0].structure)[0].area, 16);

    transition = redoStructureHistory(
        transition.floors,
        transition.historyByFloor,
        transition.futureByFloor,
        floorId
    );
    transition = redoStructureHistory(
        transition.floors,
        transition.historyByFloor,
        transition.futureByFloor,
        floorId
    );
    transition = redoStructureHistory(
        transition.floors,
        transition.historyByFloor,
        transition.futureByFloor,
        floorId
    );
    assert.equal(solveStructureRegions(transition.floors[0].structure).length, 1);
    assert.equal(solveStructureRegions(transition.floors[0].structure)[0].area, 16);
});

test("snapping to an existing structural corner preserves its ID", () => {
    const existing = { id: "corner-existing", position: { x: 2, y: 0, z: 3 } };
    const structure = {
        ...createManagedStructure("project", "Plan", "owner"),
        corners: [existing],
        walls: [{
            id: "wall-existing",
            start: existing,
            end: { id: "corner-other", position: { x: 5, y: 0, z: 3 } }
        }]
    };
    const candidates = getStructureCornerCandidates(structure);
    const result = findOrCreateCorner({ x: 2.01, y: 0, z: 3 }, candidates);

    assert.equal(result.corner.id, "corner-existing");
    assert.equal(result.corners.filter(corner => corner.id === "corner-existing").length, 1);
});

test("2D drafting snaps to endpoints, wall lines, and alignments without grid snapping", () => {
    const start = { id: "snap-start", position: { x: 0, y: 0, z: 0 } };
    const end = { id: "snap-end", position: { x: 4, y: 0, z: 0 } };
    const structure = {
        ...createManagedStructure("project", "Plan", "owner"),
        gridSize: 1,
        snapEnabled: true,
        corners: [start, end],
        walls: [{ id: "snap-wall", start, end }]
    };

    const endpoint = snapPointToStructure(
        { x: 0.04, y: 0, z: 0.03 },
        structure,
        0.1
    );
    assert.equal(endpoint.cornerId, "snap-start");
    assert.deepEqual(endpoint.point, start.position);

    const wall = snapPointToStructure(
        { x: 2, y: 0, z: 0.05 },
        structure,
        0.1
    );
    assert.equal(wall.wallId, "snap-wall");
    assert.deepEqual(wall.point, { x: 2, y: 0, z: 0 });

    const aligned = snapPointToStructure(
        { x: 0.05, y: 0, z: 1.37 },
        structure,
        0.1,
        false
    );
    assert.equal(aligned.alignedX, 0);
    assert.equal(aligned.point.x, 0);
    assert.equal(aligned.point.z, 1.37);

    const freePoint = { x: 0.53, y: 0, z: 0.47 };
    assert.deepEqual(
        snapPointToStructure(freePoint, {
            corners: [],
            walls: []
        }, 0.1).point,
        freePoint
    );
});

test("wall-based drafting snap reuses a host boundary and splits it at the committed junction", () => {
    let structure = addRoomAs2DDraft(
        createManagedStructure("project", "Plan", "owner"),
        0,
        0,
        4,
        4
    );
    const host = structure.walls[0];
    const snappedStart = snapPointToStructure(
        { x: 2, y: 0, z: host.start.position.z + 0.04 },
        structure,
        0.1
    );

    assert.equal(snappedStart.wallId, host.id);
    structure = addWallAs2DDraft(
        structure,
        snappedStart.point,
        { x: 2, y: 0, z: 2 }
    );

    assert.equal(structure.corners.filter(corner =>
        Math.abs(corner.position.x - 2) < 0.001 &&
        Math.abs(corner.position.z - host.start.position.z) < 0.001
    ).length, 1);
    assert.equal(structure.walls.length, 6);
    assert.equal(solveStructureRegions(structure).length, 1);
});

test("intersection splitting in 2D wall drawing keeps corner records unique", () => {
    let structure = addRoomAs2DDraft(
        createManagedStructure("project", "Plan", "owner"),
        0,
        0,
        4,
        4
    );
    structure = addWallAs2DDraft(
        structure,
        { x: 0, y: 0, z: 2 },
        { x: 4, y: 0, z: 2 }
    );

    assert.equal(new Set(structure.corners.map(corner => corner.id)).size, structure.corners.length);
    assert.equal(structure.walls.length, 7);
    assert.equal(solveStructureRegions(structure).length, 2);
});

test("issue corner markers can render one stable marker per duplicated corner ID", () => {
    const duplicated = [
        { id: "corner-invalid", position: { x: 0, y: 0, z: 0 } },
        { id: "corner-invalid", position: { x: 1, y: 0, z: 0 } },
        { id: "corner-other", position: { x: 2, y: 0, z: 0 } }
    ];
    const markers = getUniqueCornersById(duplicated);
    const keys = markers.map(corner => `validation-corner:${corner.id}`);

    assert.deepEqual(markers.map(corner => corner.id), ["corner-invalid", "corner-other"]);
    assert.equal(new Set(keys).size, keys.length);
});

test("90-degree snapping preserves aligned axis", () => {
    assert.deepEqual(snap90Degrees({ x: 0, y: 0, z: 0 }, { x: 2, y: 0, z: 0.05 }), { x: 2, y: 0, z: 0 });
});

test("room preview uses snapped X/Z bounds for dimensions and area", () => {
    const preview = getRoomPreviewGeometry(
        { x: 1, y: 0, z: 2 },
        { x: -3, y: 0, z: 7 }
    );

    assert.deepEqual(preview.corners, [
        { x: -3, y: 0, z: 2 },
        { x: 1, y: 0, z: 2 },
        { x: 1, y: 0, z: 7 },
        { x: -3, y: 0, z: 7 }
    ]);
    assert.equal(preview.width, 4);
    assert.equal(preview.length, 5);
    assert.equal(preview.area, 20);
});

test("wall surface area uses endpoint distance and wall height", () => {
    const wall = {
        id: "angled",
        start: { id: "a", position: { x: 0, y: 0, z: 0 } },
        end: { id: "b", position: { x: 3, y: 0, z: 4 } }
    };
    assert.equal(wallSurfaceArea(wall, 2.5), 12.5);
});

test("moving a wall preserves connected geometry and hosted element positions", () => {
    let structure = createManagedStructure("project-1", "Plan", "client-1");
    const start = { id: "a", position: { x: 0, y: 0, z: 0 } };
    const shared = { id: "b", position: { x: 4, y: 0, z: 0 } };
    const far = { id: "c", position: { x: 4, y: 0, z: 3 } };
    structure = {
        ...structure,
        corners: [start, shared, far],
        walls: [
            { id: "first", start, end: shared },
            { id: "second", start: shared, end: far }
        ],
        doors: [{
            id: "door",
            assetId: "asset",
            wallId: "first",
            position: { x: 2, y: 1, z: 0 },
            rotationY: 0,
            width: 0.9,
            height: 2,
            depth: 0.15
        }],
        windows: [],
        openings: [{
            id: "opening",
            wallId: "first",
            position: { x: 3, y: 1, z: 0 },
            rotationY: 0,
            width: 1,
            height: 1,
            depth: 0.15,
            shape: "rectangle"
        }],
        wallFinishes: { first: { inside: "paint" } }
    };

    const moved = moveStructureWall(structure, "first", { x: 0, z: 2 });
    assert.deepEqual(moved.walls[0].start.position, { x: 0, y: 0, z: 2 });
    assert.deepEqual(moved.walls[0].end.position, { x: 4, y: 0, z: 2 });
    assert.deepEqual(moved.walls[1].start.position, { x: 4, y: 0, z: 2 });
    assert.deepEqual(moved.doors[0].position, { x: 2, y: 1, z: 2 });
    assert.deepEqual(moved.openings[0].position, { x: 3, y: 1, z: 2 });
    assert.deepEqual(moved.wallFinishes, structure.wallFinishes);
    assert.deepEqual(structure.doors[0].position, { x: 2, y: 1, z: 0 });
    assert.equal(getHostedWallElementError(moved), null);

    const shortened = moveStructureCorner(structure, "b", { x: 0.5, y: 0, z: 0 });
    assert.match(getHostedWallElementError(shortened), /no longer fits/);
});

test("anchored wall dragging planarizes a T-junction and stretches only direct neighbors", () => {
    let structure = createManagedStructure("project-1", "Plan", "client-1");
    const hostStart = { id: "host-start", position: { x: 0, y: 0, z: 0 } };
    const junction = { id: "junction", position: { x: 0, y: 0, z: 2 } };
    const hostEnd = { id: "host-end", position: { x: 0, y: 0, z: 5 } };
    const selectedEnd = { id: "selected-end", position: { x: 4, y: 0, z: 2 } };
    const neighborEnd = { id: "neighbor-end", position: { x: 4, y: 0, z: 4 } };
    const remoteEnd = { id: "remote-end", position: { x: 5, y: 0, z: 4 } };
    structure = {
        ...structure,
        corners: [hostStart, junction, hostEnd, selectedEnd, neighborEnd, remoteEnd],
        walls: [
            { id: "host-lower", start: hostStart, end: junction },
            { id: "host-upper", start: junction, end: hostEnd },
            { id: "selected", start: junction, end: selectedEnd },
            { id: "corner-neighbor", start: selectedEnd, end: neighborEnd },
            { id: "remote", start: neighborEnd, end: remoteEnd }
        ]
    };

    const moved = moveStructureWallAnchored(structure, "selected", { x: 0, z: 0.5 });

    assert.deepEqual(moved.walls.find(wall => wall.id === "host-lower").start.position, hostStart.position);
    assert.deepEqual(moved.walls.find(wall => wall.id === "host-lower").end.position, {
        x: 0, y: 0, z: 2.5
    });
    assert.ok(moved.walls.some(wall =>
        wall.id !== "host-lower" &&
        wall.start.position.x === 0 &&
        wall.end.position.x === 0 &&
        Math.min(wall.start.position.z, wall.end.position.z) === 2.5 &&
        Math.max(wall.start.position.z, wall.end.position.z) === 5
    ));
    assert.deepEqual(moved.walls.find(wall => wall.id === "selected").start.position, {
        x: 0, y: 0, z: 2.5
    });
    assert.deepEqual(moved.walls.find(wall => wall.id === "selected").end.position, {
        x: 4, y: 0, z: 2.5
    });
    assert.deepEqual(moved.walls.find(wall => wall.id === "corner-neighbor").end.position, {
        x: 4, y: 0, z: 2.5
    });
    assert.deepEqual(moved.walls.find(wall => wall.id === "remote").start.position, neighborEnd.position);
    assert.ok(Math.abs(
        Math.hypot(
            moved.walls.find(wall => wall.id === "corner-neighbor").end.position.x -
                moved.walls.find(wall => wall.id === "corner-neighbor").start.position.x,
            moved.walls.find(wall => wall.id === "corner-neighbor").end.position.z -
                moved.walls.find(wall => wall.id === "corner-neighbor").start.position.z
        ) - 0.5
    ) < 1e-8);
});

test("classifies wall attachments by direction regardless of endpoint order", () => {
        const verticalStart = { id: "vertical-start", position: { x: 2, y: 0, z: 5 } };
        const verticalEnd = { id: "vertical-end", position: { x: 2, y: 0, z: 2 } };
        const selected = { id: "selected", start: verticalStart, end: verticalEnd };
        const reversedVertical = {
            id: "collinear",
            start: verticalEnd,
            end: verticalStart
        };
        const horizontal = {
            id: "perpendicular",
            start: verticalEnd,
            end: { id: "horizontal-end", position: { x: 4, y: 0, z: 2 } }
        };
        const diagonal = {
            id: "diagonal",
            start: verticalEnd,
            end: { id: "diagonal-end", position: { x: 4, y: 0, z: 4 } }
        };

        assert.equal(classifyWallAttachment(selected, reversedVertical), "collinear");
        assert.equal(classifyWallAttachment(selected, horizontal), "perpendicular");
        assert.equal(classifyWallAttachment(selected, diagonal), "diagonal");
});

test("reconstructs a vertical T-junction while keeping the collinear continuation fixed", () => {
        const upper = { id: "upper", position: { x: 2, y: 0, z: 5 } };
        const junction = { id: "junction", position: { x: 2, y: 0, z: 2 } };
        const lower = { id: "lower", position: { x: 2, y: 0, z: 0 } };
        const branch = { id: "branch", position: { x: 5, y: 0, z: 2 } };
        const structure = {
            ...createManagedStructure("project-1", "Plan", "client-1"),
            corners: [upper, junction, lower, branch],
            walls: [
                { id: "selected", start: upper, end: junction },
                { id: "continuation", start: junction, end: lower },
                { id: "branch-wall", start: junction, end: branch }
            ]
        };

        const ids = new Map();
        const idFactory = key => {
            if (!ids.has(key)) ids.set(key, `drag:${ids.size}`);
            return ids.get(key);
        };
        const moved = moveStructureWallAnchored(
            structure,
            "selected",
            { x: 0.5, z: 0 },
            idFactory
        );
        const movedAgain = moveStructureWallAnchored(
            structure,
            "selected",
            { x: 0.5, z: 0 },
            idFactory
        );
        const movedWall = moved.walls.find(wall => wall.id === "selected");
        const continuation = moved.walls.find(wall => wall.id === "continuation");
        const branchPieces = moved.walls.filter(wall =>
            Math.abs(wall.start.position.z - 2) < 1e-8 &&
            Math.abs(wall.end.position.z - 2) < 1e-8
        );

        assert.deepEqual(moved, movedAgain);
        assert.notEqual(moved, structure);
        assert.deepEqual(movedWall.start.position, { x: 2.5, y: 0, z: 5 });
        assert.deepEqual(movedWall.end.position, { x: 2.5, y: 0, z: 2 });
        assert.deepEqual(continuation.start.position, junction.position);
        assert.deepEqual(continuation.end.position, lower.position);
        assert.deepEqual(
            branchPieces.map(wall =>
                Math.hypot(
                    wall.end.position.x - wall.start.position.x,
                    wall.end.position.z - wall.start.position.z
                )
            ).sort(),
            [0.5, 2.5]
        );
        assert.ok(branchPieces.some(wall =>
            [wall.start.id, wall.end.id].includes(movedWall.end.id)
        ));
        assert.equal(getWallMovementError(structure.walls, moved.walls), null);
});

test("reconstructs a horizontal T-junction symmetrically", () => {
        const left = { id: "left", position: { x: 0, y: 0, z: 2 } };
        const junction = { id: "junction", position: { x: 2, y: 0, z: 2 } };
        const right = { id: "right", position: { x: 5, y: 0, z: 2 } };
        const branch = { id: "branch", position: { x: 2, y: 0, z: 5 } };
        const structure = {
            ...createManagedStructure("project-1", "Plan", "client-1"),
            corners: [left, junction, right, branch],
            walls: [
                { id: "selected", start: left, end: junction },
                { id: "continuation", start: junction, end: right },
                { id: "branch-wall", start: junction, end: branch }
            ]
        };

        const moved = moveStructureWallAnchored(structure, "selected", { x: 0, z: 0.5 });
        const selected = moved.walls.find(wall => wall.id === "selected");
        const continuation = moved.walls.find(wall => wall.id === "continuation");
        assert.deepEqual(selected.end.position, { x: 2, y: 0, z: 2.5 });
        assert.deepEqual(continuation.start.position, junction.position);
        assert.deepEqual(continuation.end.position, right.position);
        assert.ok(moved.walls.some(wall =>
            [wall.start.id, wall.end.id].includes(selected.end.id)
        ));
});

test("reconstructs a four-way junction without diagonalizing any wall", () => {
        const upper = { id: "upper", position: { x: 2, y: 0, z: 5 } };
        const junction = { id: "junction", position: { x: 2, y: 0, z: 2 } };
        const lower = { id: "lower", position: { x: 2, y: 0, z: 0 } };
        const left = { id: "left", position: { x: 0, y: 0, z: 2 } };
        const right = { id: "right", position: { x: 5, y: 0, z: 2 } };
        const structure = {
            ...createManagedStructure("project-1", "Plan", "client-1"),
            corners: [upper, junction, lower, left, right],
            walls: [
                { id: "selected", start: upper, end: junction },
                { id: "continuation", start: junction, end: lower },
                { id: "branch-left", start: left, end: junction },
                { id: "branch-right", start: junction, end: right }
            ]
        };

        const moved = moveStructureWallAnchored(structure, "selected", { x: 0.5, z: 0 });
        assert.notEqual(moved, structure);
        assert.ok(moved.walls.every(wall =>
            Math.abs(wall.start.position.x - wall.end.position.x) < 1e-8 ||
            Math.abs(wall.start.position.z - wall.end.position.z) < 1e-8
        ));
        assert.deepEqual(
            moved.walls.find(wall => wall.id === "continuation").start.position,
            junction.position
        );
});

test("extends connected perpendicular walls when the moved junction passes their endpoints", () => {
    const bottomFar = { id: "bottom-far", position: { x: -2, y: 0, z: 0 } };
    const bottom = { id: "bottom", position: { x: 0, y: 0, z: 0 } };
    const junction = { id: "junction", position: { x: 0, y: 0, z: 3 } };
    const top = { id: "top", position: { x: 0, y: 0, z: 5 } };
    const branchEnd = { id: "branch-end", position: { x: 2, y: 0, z: 3 } };
    const structure = {
        ...createManagedStructure("project-1", "Plan", "client-1"),
        corners: [bottomFar, bottom, junction, top, branchEnd],
        walls: [
            { id: "selected", start: bottom, end: junction },
            { id: "continuation", start: junction, end: top },
            { id: "branch", start: junction, end: branchEnd },
            { id: "bottom-connection", start: bottomFar, end: bottom }
        ],
        doors: [{
            id: "selected-door",
            assetId: "asset-door",
            wallId: "selected",
            position: { x: 0, y: 1, z: 1 },
            rotationY: 0,
            width: 0.6,
            height: 2,
            depth: 0.1
        }],
        windows: [{
            id: "branch-window",
            assetId: "asset-window",
            wallId: "branch",
            position: { x: 1, y: 1, z: 3 },
            rotationY: 0,
            width: 0.4,
            height: 1,
            depth: 0.1
        }],
        openings: [{
            id: "branch-opening",
            wallId: "branch",
            position: { x: 1.5, y: 1, z: 3 },
            rotationY: 0,
            width: 0.4,
            height: 1,
            depth: 0.1,
            shape: "rectangle"
        }],
        wallFinishes: {
            selected: { inside: "selected-finish" },
            branch: { inside: "branch-finish" }
        }
    };

    const moved = moveStructureWallAnchored(
        structure,
        "selected",
        { x: 4, z: 0 },
        key => `drag:${key}`
    );
    const selected = moved.walls.find(wall => wall.id === "selected");
    const extendedBranch = moved.walls.find(wall =>
        wall.id !== "branch" &&
        wall.start.position.z === 3 &&
        wall.end.position.z === 3 &&
        Math.max(wall.start.position.x, wall.end.position.x) > 2
    );
    const extendedBottom = moved.walls.find(wall =>
        wall.id === "bottom-connection" &&
        Math.max(wall.start.position.x, wall.end.position.x) >= 4
    );

    assert.notEqual(moved, structure);
    assert.deepEqual(selected.start.position, { x: 4, y: 0, z: 0 });
    assert.deepEqual(selected.end.position, { x: 4, y: 0, z: 3 });
    assert.equal(moved.walls.find(wall => wall.id === "continuation").start.position.x, 0);
    assert.deepEqual(extendedBranch?.end.position.x === 4
        ? extendedBranch.end.position
        : extendedBranch?.start.position, { x: 4, y: 0, z: 3 });
    assert.ok(extendedBottom);
    assert.equal(extendedBottom.start.position.x, -2);
    assert.deepEqual(moved.doors[0].position, { x: 4, y: 1, z: 1 });
    assert.equal(moved.doors[0].wallId, "selected");
    assert.equal(moved.windows[0].wallId, "branch");
    assert.equal(moved.openings[0].wallId, "branch");
    assert.deepEqual(moved.wallFinishes.selected, { inside: "selected-finish" });
    assert.ok(moved.walls.some(wall =>
        wall.id !== "branch" &&
        moved.wallFinishes[wall.id]?.inside === "branch-finish"
    ));
    assert.equal(getHostedWallElementError(moved), null);
    assert.equal(getWallMovementError(structure.walls, moved.walls), null);

    const historyEntry = createStructureHistoryEntry("floor-1", structure, moved);
    const undone = undoStructureHistory(
        [{ floorId: "floor-1", name: "1st Floor", structure: moved }],
        { "floor-1": [historyEntry] },
        {},
        "floor-1"
    );
    assert.deepEqual(undone.floors[0].structure, structure);
    const redone = redoStructureHistory(
        undone.floors,
        undone.historyByFloor,
        undone.futureByFloor,
        "floor-1"
    );
    assert.deepEqual(redone.floors[0].structure, moved);
});

test("reversing a whole-wall drag rebuilds temporary extensions from its source snapshot", () => {
    const bottomFar = { id: "bottom-far", position: { x: -2, y: 0, z: 0 } };
    const bottom = { id: "bottom", position: { x: 0, y: 0, z: 0 } };
    const junction = { id: "junction", position: { x: 0, y: 0, z: 3 } };
    const top = { id: "top", position: { x: 0, y: 0, z: 5 } };
    const branchEnd = { id: "branch-end", position: { x: 2, y: 0, z: 3 } };
    const structure = {
        ...createManagedStructure("project-1", "Plan", "client-1"),
        corners: [bottomFar, bottom, junction, top, branchEnd],
        walls: [
            { id: "selected", start: bottom, end: junction },
            { id: "continuation", start: junction, end: top },
            { id: "branch", start: junction, end: branchEnd },
            { id: "bottom-connection", start: bottomFar, end: bottom }
        ],
        windows: [{
            id: "branch-window",
            assetId: "window-asset",
            wallId: "branch",
            position: { x: 1.5, y: 1, z: 3 },
            rotationY: 0,
            width: 0.4,
            height: 1,
            depth: 0.1
        }],
        wallFinishes: {
            branch: { inside: "branch-finish" }
        }
    };
    const ids = new Map();
    const idFactory = key => {
        if (!ids.has(key)) ids.set(key, `drag:${ids.size}`);
        return ids.get(key);
    };
    const moveTo = x => moveStructureWallAnchored(
        structure,
        "selected",
        { x, z: 0 },
        idFactory
    );

    const extended = moveTo(4);
    const reversed = moveTo(1);
    const returned = moveTo(0);
    const reversedBranch = reversed.walls.filter(wall =>
        Math.abs(wall.start.position.z - 3) < 1e-8 &&
        Math.abs(wall.end.position.z - 3) < 1e-8
    );
    const extendedBranch = extended.walls.filter(wall =>
        Math.abs(wall.start.position.z - 3) < 1e-8 &&
        Math.abs(wall.end.position.z - 3) < 1e-8
    );

    assert.equal(extended.walls.find(wall => wall.id === "selected").start.position.x, 4);
    assert.equal(
        extendedBranch.reduce((total, wall) => total + wallLength(wall), 0),
        4
    );
    assert.ok(extendedBranch.some(wall =>
        Math.max(wall.start.position.x, wall.end.position.x) === 4
    ));
    assert.equal(reversed.walls.find(wall => wall.id === "selected").start.position.x, 1);
    assert.equal(reversed.walls.find(wall => wall.id === "bottom-connection").end.position.x, 1);
    assert.equal(
        reversedBranch.reduce((total, wall) => total + wallLength(wall), 0),
        2
    );
    assert.ok(reversedBranch.every(wall =>
        Math.max(wall.start.position.x, wall.end.position.x) <= 2
    ));
    assert.ok(reversedBranch.every(wall =>
        reversed.wallFinishes[wall.id]?.inside === "branch-finish"
    ));
    assert.equal(reversed.windows.length, 1);
    assert.ok(reversedBranch.some(wall =>
        wall.id === reversed.windows[0].wallId
    ));
    assert.equal(returned, structure);
    assert.ok(reversed.walls.every(wall => wallLength(wall) > 0.001));
});

test("reconstructing a moved room boundary keeps the solved room area synchronized", () => {
    const structure = createManagedStructure("project-1", "Plan", "client-1");
    const bottomLeft = { id: "bottom-left", position: { x: 0, y: 0, z: 0 } };
    const topLeft = { id: "top-left", position: { x: 0, y: 0, z: 4 } };
    const topRight = { id: "top-right", position: { x: 4, y: 0, z: 4 } };
    const bottomRight = { id: "bottom-right", position: { x: 4, y: 0, z: 0 } };
    const room = {
        ...structure,
        corners: [bottomLeft, topLeft, topRight, bottomRight],
        walls: [
            { id: "left", start: bottomLeft, end: topLeft },
            { id: "top", start: topLeft, end: topRight },
            { id: "right", start: topRight, end: bottomRight },
            { id: "bottom", start: bottomRight, end: bottomLeft }
        ]
    };

    const moved = moveStructureWallAnchored(room, "left", { x: 1, z: 0 });

    assert.deepEqual(solveStructureRegions(room).map(region => region.area), [16]);
    assert.deepEqual(solveStructureRegions(moved).map(region => region.area), [12]);
    assert.equal(getWallMovementError(room.walls, moved.walls), null);
});

test("endpoint extension and shortening recalculate the wall-derived room boundary", () => {
    const structure = createManagedStructure("project-1", "Plan", "client-1");
    const bottomLeft = { id: "bottom-left", position: { x: 0, y: 0, z: 0 } };
    const topLeft = { id: "top-left", position: { x: 0, y: 0, z: 4 } };
    const topRight = { id: "top-right", position: { x: 4, y: 0, z: 4 } };
    const bottomRight = { id: "bottom-right", position: { x: 4, y: 0, z: 0 } };
    const room = {
        ...structure,
        corners: [bottomLeft, topLeft, topRight, bottomRight],
        walls: [
            { id: "left", start: bottomLeft, end: topLeft },
            { id: "top", start: topRight, end: topLeft },
            { id: "right", start: bottomRight, end: topRight },
            { id: "bottom", start: bottomRight, end: bottomLeft }
        ]
    };
    const extend = moveStructureWallEndpoint(
        room,
        "right",
        "end",
        { x: 4, y: 0, z: 5 }
    );
    const returnToSource = moveStructureWallEndpoint(
        room,
        "right",
        "end",
        { x: 4, y: 0, z: 4 }
    );
    const shorten = moveStructureWallEndpoint(
        room,
        "right",
        "end",
        { x: 4, y: 0, z: 3 }
    );

    assert.deepEqual(solveStructureRegions(room).map(region => region.area), [16]);
    assert.deepEqual(solveStructureRegions(extend).map(region => region.area), [16]);
    assert.equal(returnToSource, room);
    assert.deepEqual(solveStructureRegions(shorten), []);
    assert.equal(shorten.walls.find(wall => wall.id === "right").end.position.z, 3);
    assert.equal(getWallMovementError(room.walls, shorten.walls), null);
});

test("splits a diagonal connection at its reconstructed intersection", () => {
        const upper = { id: "upper", position: { x: 2, y: 0, z: 5 } };
        const junction = { id: "junction", position: { x: 2, y: 0, z: 2 } };
        const diagonalEnd = { id: "diagonal-end", position: { x: 4, y: 0, z: 4 } };
        const structure = {
            ...createManagedStructure("project-1", "Plan", "client-1"),
            corners: [upper, junction, diagonalEnd],
            walls: [
                { id: "selected", start: upper, end: junction },
                { id: "diagonal", start: junction, end: diagonalEnd }
            ]
        };

        const moved = moveStructureWallAnchored(
            structure,
            "selected",
            { x: 0.5, z: 0 },
            key => `drag:${key}`
        );
        const selectedPieces = moved.walls.filter(wall =>
            Math.abs(wall.start.position.x - 2.5) < 1e-8 &&
            Math.abs(wall.end.position.x - 2.5) < 1e-8
        );
        const diagonalPieces = moved.walls.filter(wall => {
            const cross = point =>
                (diagonalEnd.position.x - junction.position.x) *
                    (point.z - junction.position.z) -
                (diagonalEnd.position.z - junction.position.z) *
                    (point.x - junction.position.x);
            return wall.id !== "selected" &&
                Math.abs(cross(wall.start.position)) < 1e-8 &&
                Math.abs(cross(wall.end.position)) < 1e-8;
        });

        assert.notEqual(moved, structure);
        assert.equal(selectedPieces.length, 2);
        assert.equal(diagonalPieces.length, 2);
        assert.ok(selectedPieces.some(wall =>
            [wall.start.position, wall.end.position].some(point =>
                Math.abs(point.x - 2.5) < 1e-8 && Math.abs(point.z - 2.5) < 1e-8
            )
        ));
});

test("splits multiple diagonal connections at distinct intersections along the moved wall", () => {
        const upper = { id: "upper", position: { x: 2, y: 0, z: 5 } };
        const junction = { id: "junction", position: { x: 2, y: 0, z: 2 } };
        const diagonalEndA = { id: "diagonal-a", position: { x: 4, y: 0, z: 4 } };
        const diagonalEndB = { id: "diagonal-b", position: { x: 5, y: 0, z: 3 } };
        const structure = {
            ...createManagedStructure("project-1", "Plan", "client-1"),
            corners: [upper, junction, diagonalEndA, diagonalEndB],
            walls: [
                { id: "selected", start: upper, end: junction },
                { id: "diagonal-a", start: junction, end: diagonalEndA },
                { id: "diagonal-b", start: junction, end: diagonalEndB }
            ]
        };

        const moved = moveStructureWallAnchored(
            structure,
            "selected",
            { x: 0.5, z: 0 },
            key => `drag:${key}`
        );
        const movedSegments = moved.walls.filter(wall =>
            Math.abs(wall.start.position.x - 2.5) < 1e-8 &&
            Math.abs(wall.end.position.x - 2.5) < 1e-8
        );

        assert.notEqual(moved, structure);
        assert.equal(movedSegments.length, 3);
});

test("anchored wall movement keeps unattached endpoints moving and parallel anchors deterministic", () => {
    let structure = createManagedStructure("project-1", "Plan", "client-1");
    const start = { id: "start", position: { x: 0, y: 0, z: 0 } };
    const end = { id: "end", position: { x: 3, y: 0, z: 0 } };
    const anchorEnd = { id: "anchor-end", position: { x: -2, y: 0, z: 0 } };
    structure = {
        ...structure,
        corners: [start, end, anchorEnd],
        walls: [
            { id: "moving", start, end },
            { id: "parallel-anchor", start: anchorEnd, end: start }
        ]
    };

    const first = moveStructureWallAnchored(structure, "moving", { x: 0, z: 1 });
    const second = moveStructureWallAnchored(structure, "moving", { x: 0, z: 1 });

    assert.deepEqual(first, second);
    assert.equal(first, structure);
    assert.ok(first.walls.every(wall =>
        [wall.start.position, wall.end.position].every(point =>
            Number.isFinite(point.x) && Number.isFinite(point.z)
        )
    ));
    assert.deepEqual(first.walls.find(wall => wall.id === "parallel-anchor").start.position, anchorEnd.position);
    assert.deepEqual(first.walls.find(wall => wall.id === "parallel-anchor").end.position, start.position);
});

test("corner endpoint projection stays on horizontal, vertical, and diagonal wall axes", () => {
    const horizontal = {
        id: "horizontal",
        start: { id: "h-start", position: { x: 0, y: 0, z: 2 } },
        end: { id: "h-end", position: { x: 4, y: 0, z: 2 } }
    };
    const vertical = {
        id: "vertical",
        start: { id: "v-start", position: { x: 3, y: 0, z: 1 } },
        end: { id: "v-end", position: { x: 3, y: 0, z: 5 } }
    };
    const diagonal = {
        id: "diagonal",
        start: { id: "d-start", position: { x: 0, y: 0, z: 0 } },
        end: { id: "d-end", position: { x: 3, y: 0, z: 4 } }
    };

    assert.deepEqual(
        projectWallEndpointPosition(horizontal, "end", { x: 5, y: 0, z: 4 }),
        { x: 5, y: 0, z: 2 }
    );
    assert.deepEqual(
        projectWallEndpointPosition(vertical, "end", { x: 5, y: 0, z: 7 }),
        { x: 3, y: 0, z: 7 }
    );
    const diagonalPosition = projectWallEndpointPosition(
        diagonal,
        "end",
        { x: 4, y: 0, z: 3 }
    );
    assert.ok(Math.abs(diagonalPosition.x - 2.88) < 1e-8);
    assert.ok(Math.abs(diagonalPosition.z - 3.84) < 1e-8);
    assert.ok(Math.abs(
        diagonalPosition.x * 4 - diagonalPosition.z * 3
    ) < 1e-8);
    assert.equal(
        projectWallEndpointPosition(horizontal, "end", { x: -1, y: 0, z: 2 }),
        null
    );
});

test("selected corner exposes each connected wall without moving neighboring walls", () => {
    const structure = {
        ...createManagedStructure("project-1", "Plan", "client-1"),
        corners: [
            { id: "left", position: { x: 0, y: 0, z: 0 } },
            { id: "junction", position: { x: 4, y: 0, z: 0 } },
            { id: "right", position: { x: 7, y: 0, z: 0 } },
            { id: "branch", position: { x: 4, y: 0, z: 3 } }
        ],
        walls: [
            {
                id: "selected",
                start: { id: "left", position: { x: 0, y: 0, z: 0 } },
                end: { id: "junction", position: { x: 4, y: 0, z: 0 } }
            },
            {
                id: "continuation",
                start: { id: "junction", position: { x: 4, y: 0, z: 0 } },
                end: { id: "right", position: { x: 7, y: 0, z: 0 } }
            },
            {
                id: "perpendicular",
                start: { id: "junction", position: { x: 4, y: 0, z: 0 } },
                end: { id: "branch", position: { x: 4, y: 0, z: 3 } }
            }
        ]
    };
    const connected = getWallsAtStructureCorner(structure, "junction");
    const extended = moveStructureWallEndpoint(
        structure,
        "selected",
        "end",
        { x: 5, y: 0, z: 0 },
        key => `endpoint:${key}`
    );

    assert.deepEqual(connected.map(wall => wall.id), [
        "selected",
        "continuation",
        "perpendicular"
    ]);
    assert.deepEqual(
        extended.walls.find(wall => wall.id === "continuation").start.position,
        { x: 5, y: 0, z: 0 }
    );
    assert.deepEqual(
        extended.walls.find(wall => wall.id === "continuation").end.position,
        { x: 7, y: 0, z: 0 }
    );
    assert.deepEqual(
        extended.walls.find(wall => wall.id === "perpendicular"),
        structure.walls.find(wall => wall.id === "perpendicular")
    );
    assert.equal(extended.walls.find(wall => wall.id === "selected").end.position.x, 4);
    assert.ok(extended.walls.some(wall =>
        Math.abs(wall.start.position.x - 4) < 1e-8 &&
        Math.abs(wall.end.position.x - 5) < 1e-8
    ));
    assert.equal(getWallMovementError(structure.walls, extended.walls), null);
});

test("endpoint extension and shortening always rebuild from the original drag snapshot", () => {
    const structure = createManagedStructure("project-1", "Plan", "client-1");
    const start = { id: "start", position: { x: 0, y: 0, z: 0 } };
    const end = { id: "end", position: { x: 4, y: 0, z: 0 } };
    const source = {
        ...structure,
        corners: [start, end],
        walls: [{
            id: "wall",
            start,
            end,
            thickness: 0.2,
            elevation: 0.1
        }],
        wallFinishes: { wall: { inside: "paint", outside: "plaster" } },
        doors: [{
            id: "door",
            assetId: "door-asset",
            wallId: "wall",
            position: { x: 2, y: 1, z: 0 },
            rotationY: 0,
            width: 0.6,
            height: 2,
            depth: 0.1
        }],
        windows: [{
            id: "window",
            assetId: "window-asset",
            wallId: "wall",
            position: { x: 3, y: 1, z: 0 },
            rotationY: 0,
            width: 0.6,
            height: 1,
            depth: 0.1
        }],
        openings: [{
            id: "opening",
            wallId: "wall",
            position: { x: 1.5, y: 1, z: 0 },
            rotationY: 0,
            width: 0.6,
            height: 1,
            depth: 0.1,
            shape: "rectangle"
        }]
    };
    const ids = new Map();
    const idFactory = key => {
        if (!ids.has(key)) ids.set(key, `drag:${ids.size}`);
        return ids.get(key);
    };
    const moveTo = x => moveStructureWallEndpoint(
        source,
        "wall",
        "end",
        { x, y: 0, z: 0 },
        idFactory
    );
    const extended = moveTo(6);
    const farther = moveTo(8);
    const reversed = moveTo(5);
    const returned = moveTo(4);
    const shortened = moveTo(2);

    assert.equal(extended.walls.find(wall => wall.id === "wall").end.position.x, 6);
    assert.equal(farther.walls.find(wall => wall.id === "wall").end.position.x, 8);
    assert.equal(reversed.walls.find(wall => wall.id === "wall").end.position.x, 5);
    assert.equal(returned, source);
    assert.equal(shortened.walls.find(wall => wall.id === "wall").end.position.x, 2);
    assert.equal(shortened.walls.length, 1);
    assert.equal(shortened.corners.some(corner => corner.id === "end"), false);
    assert.equal(shortened.walls.some(wall => wallLength(wall) <= 0.001), false);
    assert.deepEqual(shortened.walls[0].thickness, 0.2);
    assert.deepEqual(shortened.walls[0].elevation, 0.1);
    assert.deepEqual(shortened.wallFinishes.wall, { inside: "paint", outside: "plaster" });
    assert.equal(shortened.doors[0].position.x, 1);
    assert.equal(shortened.windows[0].position.x, 1.5);
    assert.equal(shortened.openings[0].position.x, 0.75);
    assert.equal(getHostedWallElementError(shortened), null);
    assert.deepEqual(source.walls[0].end.position, { x: 4, y: 0, z: 0 });

    const historyEntry = createStructureHistoryEntry("floor-1", source, shortened);
    const undone = undoStructureHistory(
        [{ floorId: "floor-1", name: "1st Floor", structure: shortened }],
        { "floor-1": [historyEntry] },
        {},
        "floor-1"
    );
    assert.deepEqual(undone.floors[0].structure, source);
    const redone = redoStructureHistory(
        undone.floors,
        undone.historyByFloor,
        undone.futureByFloor,
        "floor-1"
    );
    assert.deepEqual(redone.floors[0].structure, shortened);
});

test("reversing an endpoint extension removes intersections and obsolete corners", () => {
    const structure = createManagedStructure("project-1", "Plan", "client-1");
    const start = { id: "start", position: { x: 0, y: 0, z: 0 } };
    const end = { id: "end", position: { x: 4, y: 0, z: 0 } };
    const hostStart = { id: "host-start", position: { x: 6, y: 0, z: -1 } };
    const hostEnd = { id: "host-end", position: { x: 6, y: 0, z: 1 } };
    const source = {
        ...structure,
        corners: [start, end, hostStart, hostEnd],
        walls: [
            { id: "selected", start, end },
            { id: "host", start: hostStart, end: hostEnd }
        ]
    };

    const extended = moveStructureWallEndpoint(
        source,
        "selected",
        "end",
        { x: 8, y: 0, z: 0 },
        key => `drag:${key}`
    );
    const reversed = moveStructureWallEndpoint(
        source,
        "selected",
        "end",
        { x: 5, y: 0, z: 0 },
        key => `drag:${key}`
    );

    assert.equal(extended.walls.filter(wall =>
        wall.id === "host" || wall.id.startsWith("drag:")
    ).length, 3);
    assert.equal(extended.walls.some(wall =>
        wall.start.position.x === 6 && wall.end.position.x === 6 &&
        wall.start.position.z === 0 && wall.end.position.z === 0
    ), false);
    assert.equal(reversed.walls.length, 2);
    assert.deepEqual(reversed.walls.find(wall => wall.id === "host"), source.walls[1]);
    assert.equal(reversed.corners.some(corner =>
        corner.position.x === 6 && corner.position.z === 0
    ), false);
    assert.deepEqual(reversed.walls.find(wall => wall.id === "selected").end.position, {
        x: 5,
        y: 0,
        z: 0
    });
    assert.equal(new Set(reversed.walls.map(wall => wall.id)).size, reversed.walls.length);
    assert.equal(reversed.walls.some(wall => wallLength(wall) <= 0.001), false);
});

test("moving an endpoint updates every connected wall and keeps the shared corner identity", () => {
    let structure = createManagedStructure("project-1", "Plan", "client-1");
    const a = { id: "a", position: { x: 0, y: 0, z: 0 } };
    const shared = { id: "shared", position: { x: 2, y: 0, z: 0 } };
    const b = { id: "b", position: { x: 2, y: 0, z: 2 } };
    structure = {
        ...structure,
        corners: [a, shared, b],
        walls: [
            { id: "first", start: a, end: shared },
            { id: "second", start: shared, end: b }
        ],
        doors: [{
            id: "door",
            assetId: "asset",
            wallId: "first",
            position: { x: 1, y: 1, z: 0 },
            rotationY: 0,
            width: 0.9,
            height: 2,
            depth: 0.15
        }]
    };

    const moved = moveStructureCorner(structure, "shared", { x: 3, y: 0, z: 1 });
    assert.deepEqual(moved.walls[0].end.position, { x: 3, y: 0, z: 1 });
    assert.deepEqual(moved.walls[1].start.position, { x: 3, y: 0, z: 1 });
    assert.equal(moved.walls[0].end.id, moved.walls[1].start.id);
    assert.deepEqual(moved.doors[0].position, { x: 1.5, y: 1, z: 0.5 });
    assert.ok(Math.abs(moved.doors[0].rotationY + Math.atan2(1, 3)) < 1e-8);

    const movedTogether = moveStructureWalls(structure, ["first", "second"], { x: 1, z: -1 });
    assert.deepEqual(movedTogether.corners.find(corner => corner.id === "shared").position, {
        x: 3,
        y: 0,
        z: -1
    });

    test("splitting a wall keeps its ID, attached elements, finishes, and room area", () => {
        let structure = createManagedStructure("project-1", "Plan", "client-1");
        structure = addRectangularRoom(structure, 0, 0, 4, 3, "split-room");
        const sourceWall = structure.walls.find(wall =>
            wall.start.position.z === 0 && wall.end.position.z === 0
        );
        structure = {
            ...structure,
            doors: [{
                id: "door-left",
                assetId: "door-asset",
                wallId: sourceWall.id,
                position: { x: 0.8, y: 1, z: 0 },
                rotationY: 0,
                width: 0.8,
                height: 2,
                depth: 0.15
            }],
            windows: [{
                id: "window-right",
                assetId: "window-asset",
                wallId: sourceWall.id,
                position: { x: 3.2, y: 1.5, z: 0 },
                rotationY: 0,
                width: 0.8,
                height: 1,
                depth: 0.15
            }],
            openings: [{
                id: "opening-right",
                wallId: sourceWall.id,
                position: { x: 3.2, y: 1, z: 0 },
                rotationY: 0,
                width: 0.8,
                height: 1,
                depth: 0.15,
                shape: "rectangle"
            }],
            wallFinishes: { ...structure.wallFinishes, [sourceWall.id]: { inside: "paint" } }
        };
        const areaBefore = solveStructureRegions(structure).reduce(
            (sum, region) => sum + Math.abs(region.area),
            0
        );

        const result = splitStructureWallAtPoint(structure, sourceWall.id, {
            x: 2, y: 0, z: 0
        });

        assert.ok(result);
        assert.equal(result.firstWallId, sourceWall.id);
        assert.notEqual(result.secondWallId, sourceWall.id);
        assert.equal(result.structure.walls.filter(wall =>
            wall.id === result.firstWallId || wall.id === result.secondWallId
        ).length, 2);
        assert.equal(result.structure.doors[0].wallId, result.firstWallId);
        assert.equal(result.structure.windows[0].wallId, result.secondWallId);
        assert.equal(result.structure.openings[0].wallId, result.secondWallId);
        assert.deepEqual(result.structure.wallFinishes[result.secondWallId], { inside: "paint" });
        assert.equal(getHostedWallElementError(result.structure), null);
        assert.ok(Math.abs(
            solveStructureRegions(result.structure).reduce(
                (sum, region) => sum + Math.abs(region.area),
                0
            ) - areaBefore
        ) < 1e-8);
        assert.equal(splitStructureWallAtPoint(
            structure,
            sourceWall.id,
            { x: sourceWall.start.position.x, y: 0, z: sourceWall.start.position.z }
        ), null);
    });

    test("drawing a wall endpoint onto a host wall creates a shared T-junction", () => {
        let structure = createManagedStructure("project-1", "Plan", "client-1");
        const hostStart = { id: "host-start", position: { x: 0, y: 0, z: 0 } };
        const hostEnd = { id: "host-end", position: { x: 0, y: 0, z: 4 } };
        structure = {
            ...structure,
            corners: [hostStart, hostEnd],
            walls: [{ id: "host", start: hostStart, end: hostEnd }]
        };
        const branchStart = { id: "branch-start", position: { x: -2, y: 0, z: 2 } };
        const junction = { id: "junction", position: { x: 0, y: 0, z: 2 } };

        const next = addWallSegmentToStructure(structure, branchStart, junction);
        const hostSegments = next.walls.filter(wall =>
            wall.id === "host" || wall.start.id === "junction" || wall.end.id === "junction"
        ).filter(wall => wall.start.position.x === 0 && wall.end.position.x === 0);

        assert.equal(hostSegments.length, 2);
        assert.equal(hostSegments.filter(wall =>
            wall.start.id === wall.end.id
        ).length, 0);
        assert.ok(hostSegments.every(wall =>
            wall.start.id === junction.id || wall.end.id === junction.id
        ));
    });

    test("moving an endpoint onto another endpoint merges their corner identity", () => {
        let structure = createManagedStructure("project-1", "Plan", "client-1");
        const a = { id: "a", position: { x: 0, y: 0, z: 0 } };
        const b = { id: "b", position: { x: 2, y: 0, z: 0 } };
        const c = { id: "c", position: { x: 4, y: 0, z: 0 } };
        structure = {
            ...structure,
            corners: [a, b, c],
            walls: [
                { id: "first", start: a, end: b },
                { id: "second", start: c, end: { id: "d", position: { x: 4, y: 0, z: 2 } } }
            ]
        };

        const moved = moveStructureCorner(structure, "b", c.position);
        assert.equal(moved.walls[0].end.id, "c");
        assert.deepEqual(moved.walls[0].end.position, c.position);
        assert.equal(moved.corners.some(corner => corner.id === "b"), false);
    });

    test("wall deletion returns attached data for confirmation and removes all references atomically", () => {
        let structure = createManagedStructure("project-1", "Plan", "client-1");
        const start = { id: "a", position: { x: 0, y: 0, z: 0 } };
        const end = { id: "b", position: { x: 2, y: 0, z: 0 } };
        structure = {
            ...structure,
            corners: [start, end],
            walls: [{ id: "wall", start, end }],
            doors: [{ id: "door", assetId: "asset", wallId: "wall", position: { x: 1, y: 1, z: 0 }, rotationY: 0, width: 1, height: 2, depth: 0.1 }],
            windows: [],
            openings: [],
            wallFinishes: { wall: { inside: "paint" } }
        };

        const result = removeStructureWalls(structure, ["wall"]);
        assert.equal(result.attachedElementCount, 1);
        assert.equal(result.wallFinishCount, 1);
        assert.equal(result.structure.walls.length, 0);
        assert.equal(result.structure.corners.length, 0);
        assert.equal(result.structure.doors.length, 0);
        assert.equal(result.structure.wallFinishes.wall, undefined);
        assert.equal(structure.doors.length, 1);
    });

    test("wall geometry snapshots undo and redo through the existing structure history", () => {
        let structure = createManagedStructure("project-1", "Plan", "client-1");
        const start = { id: "a", position: { x: 0, y: 0, z: 0 } };
        const end = { id: "b", position: { x: 2, y: 0, z: 0 } };
        structure = { ...structure, corners: [start, end], walls: [{ id: "wall", start, end }] };
        const moved = moveStructureWall(structure, "wall", { x: 0, z: 1 });
        const entry = createStructureHistoryEntry("floor-1", structure, moved);
        const floor = nextStructure => ({
            floorId: "floor-1",
            name: "1st Floor",
            structure: nextStructure
        });

        const undone = undoStructureHistory(
            [floor(moved)],
            { "floor-1": [entry] },
            {},
            "floor-1"
        );
        assert.equal(undone.floors[0].structure.walls[0].start.position.z, 0);
        const redone = redoStructureHistory(
            undone.floors,
            undone.historyByFloor,
            undone.futureByFloor,
            "floor-1"
        );
        assert.equal(redone.floors[0].structure.walls[0].start.position.z, 1);
    });
});

test("floor area uses polygon geometry for irregular room shapes", () => {
    const concaveFloor = [
        new Vector3(0, 0, 0),
        new Vector3(4, 0, 0),
        new Vector3(4, 0, 1),
        new Vector3(1, 0, 1),
        new Vector3(1, 0, 3),
        new Vector3(0, 0, 3)
    ];
    assert.equal(Math.abs(polygonArea(concaveFloor)), 6);
});

test("door placement uses projected wall width and model rotation metadata", () => {
    const structure = createManagedStructure("p1", "Plan", "owner");
    const start = { id: "a", position: { x: 0, y: 0, z: 0 } };
    const end = { id: "b", position: { x: 4, y: 0, z: 0 } };
    const candidate = calculateBuildElementPlacement({
        structure: {
            ...structure,
            layoutConfirmed: true,
            corners: [start, end],
            walls: [{ id: "wall", start, end }]
        },
        asset: {
            id: "door",
            name: "Door",
            thumbnail: "",
            model: "door.glb",
            type: "door",
            width: 0.9,
            height: 2.1,
            depth: 0.12,
            rotationOffsetY: Math.PI / 2
        },
        point: { x: 3, y: 0, z: 0.05 },
        referencePoint: { x: 3, y: 2, z: 3 },
        placementWidth: 0.9,
        placementHeight: 2.1,
        preferredWallId: "wall"
    });

    assert.ok(candidate);
    assert.equal(candidate.valid, true);
    assert.equal(candidate.wallId, "wall");
    assert.equal(candidate.position.x, 3);
    assert.equal(candidate.position.y, 0);
    assert.equal(candidate.wallWidth, 0.9);
    assert.equal(candidate.rotationY, Math.PI / 2);
});

test("window placement uses pointer elevation and rejects overlapping elements", () => {
    const base = createManagedStructure("p1", "Plan", "owner");
    const start = { id: "a", position: { x: 0, y: 0, z: 0 } };
    const end = { id: "b", position: { x: 4, y: 0, z: 0 } };
    const wall = { id: "wall", start, end };
    const structure = {
        ...base,
        layoutConfirmed: true,
        corners: [start, end],
        walls: [wall],
        doors: [{
            id: "existing-door",
            assetId: "door",
            wallId: "wall",
            position: { x: 2, y: 0, z: 0 },
            rotationY: Math.PI / 2,
            width: 0.9,
            wallWidth: 1,
            height: 2,
            depth: 0.12
        }]
    };
    const candidate = calculateBuildElementPlacement({
        structure,
        asset: {
            id: "window",
            name: "Window",
            thumbnail: "",
            model: "window.glb",
            type: "window",
            width: 1,
            height: 1,
            depth: 0.1
        },
        point: { x: 2, y: 1.5, z: 0 },
        referencePoint: { x: 2, y: 2, z: 3 },
        placementWidth: 1,
        placementHeight: 1,
        preferredWallId: "wall"
    });

    assert.ok(candidate);
    assert.equal(candidate.position.y, 1.5);
    assert.equal(candidate.valid, false);
    assert.match(candidate.reason, /overlap/);
});

test("windows can occupy different elevations and must fit within wall vertical bounds", () => {
    const base = createManagedStructure("p1", "Plan", "owner");
    const start = { id: "a", position: { x: 0, y: 0, z: 0 } };
    const end = { id: "b", position: { x: 5, y: 0, z: 0 } };
    const structure = {
        ...base,
        wallHeight: 3,
        layoutConfirmed: true,
        corners: [start, end],
        walls: [{ id: "wall", start, end }]
    };
    const asset = {
        id: "window",
        name: "Window",
        thumbnail: "",
        model: "window.glb",
        type: "window",
        width: 1,
        height: 1,
        depth: 0.1
    };
    const place = y => calculateBuildElementPlacement({
        structure,
        asset,
        point: { x: 2, y, z: 0 },
        referencePoint: { x: 2, y: 2, z: 3 },
        placementWidth: 1,
        placementHeight: 1,
        preferredWallId: "wall"
    });

    const lower = place(0.75);
    const upper = place(2.25);
    const belowWall = place(0.4);
    const aboveWall = place(2.8);

    assert.equal(lower?.position.y, 0.75);
    assert.equal(lower?.valid, true);
    assert.equal(upper?.position.y, 2.25);
    assert.equal(upper?.valid, true);
    assert.equal(belowWall?.valid, false);
    assert.match(belowWall.reason, /bottom and top/);
    assert.equal(aboveWall?.valid, false);
    assert.match(aboveWall.reason, /bottom and top/);
});

test("door wall cutout uses wallWidth with width fallback for legacy records", () => {
    const wall = {
        id: "wall",
        start: { id: "a", position: new Vector3(0, 0, 0) },
        end: { id: "b", position: new Vector3(4, 0, 0) }
    };
    const baseDoor = {
        id: "door",
        wallId: "wall",
        position: new Vector3(2, 0, 0),
        width: 1,
        height: 2
    };
    const cutoutWallWidth = (door) => buildAdminWallMeshes(
        wall,
        3,
        0.15,
        [door],
        [],
        []
    ).find(piece => piece.kind === "header")?.width;

    assert.ok(Math.abs(cutoutWallWidth({ ...baseDoor, wallWidth: 0.7 }) - 0.7) < 0.001);
    assert.equal(cutoutWallWidth(baseDoor), 1);
});

test("window wall cutout uses wallWidth with width fallback for legacy records", () => {
    const wall = {
        id: "wall",
        start: { id: "a", position: new Vector3(0, 0, 0) },
        end: { id: "b", position: new Vector3(4, 0, 0) }
    };
    const baseWindow = {
        id: "window",
        wallId: "wall",
        position: new Vector3(2, 1.5, 0),
        width: 1,
        height: 1
    };
    const cutoutWallWidth = (window) => buildAdminWallMeshes(
        wall,
        3,
        0.15,
        [],
        [],
        [window]
    ).find(piece => piece.kind === "header")?.width;

    assert.ok(Math.abs(cutoutWallWidth({ ...baseWindow, wallWidth: 0.7 }) - 0.7) < 0.001);
    assert.equal(cutoutWallWidth(baseWindow), 1);
});

test("moving a door or window temporarily restores the full wall without changing structural data", () => {
    const wall = {
        id: "wall",
        start: { id: "a", position: new Vector3(0, 0, 0) },
        end: { id: "b", position: new Vector3(4, 0, 0) }
    };
    const door = {
        id: "door",
        wallId: "wall",
        position: new Vector3(1, 0, 0),
        width: 1,
        height: 2
    };
    const window = {
        id: "window",
        wallId: "wall",
        position: new Vector3(3, 1.5, 0),
        width: 1,
        height: 1
    };
    const doorMoveWall = buildAdminWallMeshes(
        wall, 3, 0.15, [door], [], [], door.id
    );
    const windowMoveWall = buildAdminWallMeshes(
        wall, 3, 0.15, [], [], [window], window.id
    );

    assert.equal(doorMoveWall.length, 1);
    assert.equal(doorMoveWall[0].kind, "full");
    assert.equal(windowMoveWall.length, 1);
    assert.equal(windowMoveWall[0].kind, "full");
    const confirmedWindowMoveWall = buildAdminWallMeshes(
        wall,
        3,
        0.15,
        [],
        [],
        [{ ...window, position: new Vector3(3, 1.5, 0) }]
    );
    assert.equal(confirmedWindowMoveWall.length, 4);
    assert.ok(confirmedWindowMoveWall.every(piece => piece.kind !== "full"));
    assert.equal(door.wallId, "wall");
    assert.equal(door.position.x, 1);
    assert.equal(window.wallId, "wall");
    assert.equal(window.position.y, 1.5);
});

test("window cutout geometry follows the persisted vertical center", () => {
    const wall = {
        id: "wall",
        start: { id: "a", position: new Vector3(0, 0, 0) },
        end: { id: "b", position: new Vector3(5, 0, 0) }
    };
    const window = {
        id: "window",
        wallId: "wall",
        position: new Vector3(2.5, 1, 0),
        width: 1,
        height: 0.8
    };
    const pieces = buildAdminWallMeshes(wall, 3, 0.15, [], [], [window]);
    const verticalCutoutPieces = pieces.filter(piece =>
        piece.kind === "header" && Math.abs(piece.width - 1) < 0.001
    );

    assert.equal(verticalCutoutPieces.length, 2);
    assert.ok(verticalCutoutPieces.some(piece => Math.abs(piece.position.y - 0.3) < 0.001));
    assert.ok(verticalCutoutPieces.some(piece => Math.abs(piece.position.y - 2.2) < 0.001));
});

test("corner lookup and creation preserve stable IDs", () => {
    const corners = [{ id: "corner-a", position: { x: 1, y: 0, z: 1 } }];
    const existing = findOrCreateCorner({ x: 1.02, y: 0, z: 1 }, corners);
    assert.equal(existing.corner.id, "corner-a");
    const created = findOrCreateCorner({ x: 5, y: 0, z: 5 }, corners);
    assert.notEqual(created.corner.id, "corner-a");
    assert.equal(created.corners.length, 2);
});

test("wall endpoint snapping reuses existing corner IDs and coordinates", () => {
    const corner = { id: "endpoint", position: { x: 2, y: 0, z: 3 } };
    const nearest = findNearestWallEndpoint(
        { x: 2.1, y: 0, z: 3 },
        [],
        [{ id: "wall", start: corner, end: { id: "end", position: { x: 4, y: 0, z: 3 } } }]
    );

    assert.equal(nearest.id, "endpoint");
    assert.deepEqual(nearest.position, corner.position);
});

test("committed wall endpoints retain the resolved snap coordinate and reject zero length", () => {
    const structure = createManagedStructure("p1", "Plan", "owner");
    const start = { id: "start", position: { x: 0, y: 0, z: 0 } };
    const snappedEnd = { id: "corner", position: { x: 2, y: 0, z: 1.5 } };
    const withWall = addWallSegmentToStructure(
        { ...structure, corners: [start, snappedEnd] },
        start,
        snappedEnd
    );

    assert.deepEqual(withWall.walls[0].end.position, snappedEnd.position);
    assert.equal(
        addWallSegmentToStructure(withWall, snappedEnd, snappedEnd),
        withWall
    );
});

test("partial room overlaps are distinguished from adjoining and nested regions", () => {
    const first = [
        { x: 0, y: 0, z: 0 },
        { x: 4, y: 0, z: 0 },
        { x: 4, y: 0, z: 4 },
        { x: 0, y: 0, z: 4 }
    ];
    const adjoining = [
        { x: 4, y: 0, z: 0 },
        { x: 8, y: 0, z: 0 },
        { x: 8, y: 0, z: 4 },
        { x: 4, y: 0, z: 4 }
    ];
    const overlapping = [
        { x: 2, y: 0, z: 2 },
        { x: 6, y: 0, z: 2 },
        { x: 6, y: 0, z: 6 },
        { x: 2, y: 0, z: 6 }
    ];
    const nested = [
        { x: 1, y: 0, z: 1 },
        { x: 3, y: 0, z: 1 },
        { x: 3, y: 0, z: 3 },
        { x: 1, y: 0, z: 3 }
    ];

    assert.equal(hasPartialPolygonOverlap(first, adjoining), false);
    assert.equal(hasPartialPolygonOverlap(first, overlapping), true);
    assert.equal(hasPartialPolygonOverlap(first, nested), false);
});

test("new wall intersections are ordered", () => {
    const wall = { id: "wall-a", start: { id: "a", position: { x: 0, y: 0, z: 0 } }, end: { id: "b", position: { x: 0, y: 0, z: 4 } } };
    const intersections = findSegmentIntersections({ x: -1, y: 0, z: 2 }, { x: 1, y: 0, z: 2 }, [wall]);
    assert.equal(intersections.length, 1);
    assert.deepEqual(intersections[0].point, { x: 0, y: 0, z: 2 });
});

test("duplicate walls are removed and collinear walls are merged", () => {
    const walls = [
        { id: "a", start: { id: "c1", position: { x: 0, y: 0, z: 0 } }, end: { id: "c2", position: { x: 1, y: 0, z: 0 } } },
        { id: "b", start: { id: "c2", position: { x: 1, y: 0, z: 0 } }, end: { id: "c3", position: { x: 2, y: 0, z: 0 } } },
        { id: "copy", start: { id: "c2", position: { x: 1, y: 0, z: 0 } }, end: { id: "c1", position: { x: 0, y: 0, z: 0 } } }
    ];
    const corners = [
        { id: "c1", position: { x: 0, y: 0, z: 0 } },
        { id: "c2", position: { x: 1, y: 0, z: 0 } },
        { id: "c3", position: { x: 2, y: 0, z: 0 } }
    ];
    const deduplicated = removeDuplicateWalls(walls);
    assert.equal(deduplicated.length, 2);
    const merged = mergeCollinearWalls(corners, deduplicated);
    assert.equal(merged.walls.length, 1);
});

test("wall splitting preserves properties and the original ID on the first segment", () => {
    const wall = {
        id: "host-wall",
        structuralTag: "exterior",
        start: { id: "start", position: { x: 0, y: 0, z: 0 } },
        end: { id: "end", position: { x: 4, y: 0, z: 0 } }
    };
    const splitCorner = {
        id: "middle",
        position: { x: 2, y: 0, z: 0 }
    };

    const [first, second] = splitWall(wall, splitCorner);

    assert.equal(first.id, wall.id);
    assert.notEqual(second.id, wall.id);
    assert.equal(first.structuralTag, "exterior");
    assert.equal(second.structuralTag, "exterior");
});

test("normalization retains collinear wall IDs when hosted elements or finishes depend on them", () => {
    const start = { id: "start", position: { x: 0, y: 0, z: 0 } };
    const middle = { id: "middle", position: { x: 2, y: 0, z: 0 } };
    const end = { id: "end", position: { x: 4, y: 0, z: 0 } };
    const structure = {
        ...createManagedStructure("project", "Plan", "owner"),
        corners: [start, middle, end],
        walls: [
            { id: "first", start, end: middle, propertyA: "kept" },
            { id: "second", start: middle, end, propertyB: "kept" }
        ],
        doors: [{
            id: "door",
            assetId: "door-asset",
            wallId: "second",
            position: { x: 3, y: 0, z: 0 },
            rotationY: 0,
            width: 0.8,
            height: 2,
            depth: 0.1
        }],
        wallFinishes: { second: { inside: "paint" } }
    };

    const normalized = normalizeStructure(structure);

    assert.deepEqual(normalized.walls.map(wall => wall.id).sort(), ["first", "second"]);
    assert.equal(normalized.walls.find(wall => wall.id === "first").propertyA, "kept");
    assert.equal(normalized.walls.find(wall => wall.id === "second").propertyB, "kept");
    assert.equal(normalized.reassignedElements.doors[0].wallId, "second");
});

test("room wall segments share corners and create a closed rectangle", () => {
    let structure = createManagedStructure("p1", "Plan", "owner");
    const points = [
        { x: 0, y: 0, z: 0 },
        { x: 4, y: 0, z: 0 },
        { x: 4, y: 0, z: 3 },
        { x: 0, y: 0, z: 3 }
    ];
    const corners = points.map(position => ({
        id: `corner-${position.x}-${position.z}`,
        position
    }));
    structure = { ...structure, corners };

    for (let index = 0; index < corners.length; index += 1) {
        structure = addWallSegmentToStructure(
            structure,
            corners[index],
            corners[(index + 1) % corners.length]
        );
    }

    assert.equal(structure.walls.length, 4);
    assert.equal(structure.corners.length, 4);
});

test("adjoining rooms preserve both floor regions without boundary-touching holes", () => {
    let structure = createManagedStructure("p1", "Plan", "owner");
    const points = [
        { x: 0, y: 0, z: 0 },
        { x: 4, y: 0, z: 0 },
        { x: 8, y: 0, z: 0 },
        { x: 0, y: 0, z: 3 },
        { x: 4, y: 0, z: 3 },
        { x: 8, y: 0, z: 3 }
    ];
    const corners = points.map((position, index) => ({ id: `c${index}`, position }));
    structure = { ...structure, corners };

    const roomLoops = [
        [corners[0], corners[1], corners[4], corners[3]],
        [corners[1], corners[2], corners[5], corners[4]]
    ];
    for (const loop of roomLoops) {
        for (let index = 0; index < loop.length; index += 1) {
            structure = addWallSegmentToStructure(
                structure,
                loop[index],
                loop[(index + 1) % loop.length]
            );
        }
    }

    const regions = solveRegions(
        structure.corners.map(corner => ({
            id: corner.id,
            position: new Vector3(corner.position.x, corner.position.y, corner.position.z)
        })),
        structure.walls.map(wall => ({
            id: wall.id,
            start: { id: wall.start.id, position: new Vector3(wall.start.position.x, 0, wall.start.position.z) },
            end: { id: wall.end.id, position: new Vector3(wall.end.position.x, 0, wall.end.position.z) }
        }))
    );

    assert.equal(regions.length, 2);
    assert.deepEqual(regions.map(region => Math.abs(region.area)).sort(), [12, 12]);
    assert.ok(regions.every(region => region.boundaryLoops.length === 1));
    assert.ok(regions.every(region => region.adjacentRegionIds.length === 1));
});

test("partially overlapping wall loops resolve to non-overlapping valid floor faces", () => {
    let structure = createManagedStructure("p1", "Plan", "owner");
    const loops = [
        [
            { x: 0, y: 0, z: 0 },
            { x: 4, y: 0, z: 0 },
            { x: 4, y: 0, z: 4 },
            { x: 0, y: 0, z: 4 }
        ],
        [
            { x: 2, y: 0, z: 2 },
            { x: 6, y: 0, z: 2 },
            { x: 6, y: 0, z: 6 },
            { x: 2, y: 0, z: 6 }
        ]
    ].map((positions, loopIndex) =>
        positions.map((position, index) => ({
            id: `overlap-${loopIndex}-${index}`,
            position
        }))
    );
    structure = { ...structure, corners: loops.flat() };
    for (const loop of loops) {
        for (let index = 0; index < loop.length; index += 1) {
            structure = addWallSegmentToStructure(
                structure,
                loop[index],
                loop[(index + 1) % loop.length]
            );
        }
    }

    const regions = solveRegions(
        structure.corners.map(corner => ({
            id: corner.id,
            position: new Vector3(corner.position.x, 0, corner.position.z)
        })),
        structure.walls.map(wall => ({
            id: wall.id,
            start: { id: wall.start.id, position: new Vector3(wall.start.position.x, 0, wall.start.position.z) },
            end: { id: wall.end.id, position: new Vector3(wall.end.position.x, 0, wall.end.position.z) }
        }))
    );

    assert.deepEqual(regions.map(region => Math.abs(region.area)).sort((a, b) => a - b), [4, 12, 12]);
    assert.ok(regions.every(region => region.boundaryLoops.length === 1));
});

test("strictly nested room floors retain a valid contained floor region", () => {
    let structure = createManagedStructure("p1", "Plan", "owner");
    const loops = [
        [
            { x: 0, y: 0, z: 0 },
            { x: 6, y: 0, z: 0 },
            { x: 6, y: 0, z: 6 },
            { x: 0, y: 0, z: 6 }
        ],
        [
            { x: 2, y: 0, z: 2 },
            { x: 4, y: 0, z: 2 },
            { x: 4, y: 0, z: 4 },
            { x: 2, y: 0, z: 4 }
        ]
    ].map((positions, loopIndex) =>
        positions.map((position, index) => ({
            id: `loop-${loopIndex}-corner-${index}`,
            position
        }))
    );
    structure = { ...structure, corners: loops.flat() };
    for (const loop of loops) {
        for (let index = 0; index < loop.length; index += 1) {
            structure = addWallSegmentToStructure(
                structure,
                loop[index],
                loop[(index + 1) % loop.length]
            );
        }
    }

    const regions = solveRegions(
        structure.corners.map(corner => ({
            id: corner.id,
            position: new Vector3(corner.position.x, 0, corner.position.z)
        })),
        structure.walls.map(wall => ({
            id: wall.id,
            start: { id: wall.start.id, position: new Vector3(wall.start.position.x, 0, wall.start.position.z) },
            end: { id: wall.end.id, position: new Vector3(wall.end.position.x, 0, wall.end.position.z) }
        }))
    );

    assert.equal(regions.length, 2);
    const parent = regions.find(region => region.childRegionIds.length === 1);
    const child = regions.find(region => region.parentRegionId !== null);
    assert.ok(parent);
    assert.ok(child);
    assert.equal(parent.boundaryLoops.length, 2);
    assert.equal(Math.abs(parent.area), 32);
    assert.equal(Math.abs(child.area), 4);
});

test("wall segment insertion splits existing walls at intersections", () => {
    let structure = createManagedStructure("p1", "Plan", "owner");
    const start = { id: "start", position: { x: -1, y: 0, z: 2 } };
    const end = { id: "end", position: { x: 1, y: 0, z: 2 } };
    const north = { id: "north", position: { x: 0, y: 0, z: 0 } };
    const south = { id: "south", position: { x: 0, y: 0, z: 4 } };
    structure = {
        ...structure,
        corners: [start, end, north, south],
        walls: [{
            id: "existing",
            wallClass: "rated",
            start: { id: north.id, position: north.position },
            end: { id: south.id, position: south.position }
        }]
    };

    structure = addWallSegmentToStructure(structure, start, end);

    assert.equal(structure.walls.length, 4);
    assert.equal(structure.corners.length, 5);
    const splitSections = structure.walls.filter(wall =>
        Math.abs(wall.start.position.x) < 0.001 &&
        Math.abs(wall.end.position.x) < 0.001
    );
    assert.equal(splitSections.length, 2);
    assert.ok(splitSections.every(wall => wall.wallClass === "rated"));
});

test("intersection edits identify hosted elements that no longer fit on a split wall", () => {
    let structure = createManagedStructure("project", "Plan", "owner");
    const start = { id: "host-start", position: { x: 0, y: 0, z: 0 } };
    const end = { id: "host-end", position: { x: 0, y: 0, z: 4 } };
    structure = {
        ...structure,
        corners: [start, end],
        walls: [{ id: "host-wall", start, end }],
        doors: [{
            id: "door-at-junction",
            assetId: "door-asset",
            wallId: "host-wall",
            position: { x: 0, y: 0, z: 2 },
            rotationY: 0,
            width: 1,
            height: 2,
            depth: 0.1
        }]
    };

    const next = addWallAs2DDraft(
        structure,
        { x: -1, y: 0, z: 2 },
        { x: 1, y: 0, z: 2 }
    );

    assert.match(getHostedWallElementError(next), /door-at-junction.*no longer fits/);
});

test("a wall intersecting both sides of a room splits its boundary into two valid floors", () => {
    let structure = createManagedStructure("p1", "Plan", "owner");
    const corners = [
        { id: "sw", position: { x: 0, y: 0, z: 0 } },
        { id: "se", position: { x: 4, y: 0, z: 0 } },
        { id: "ne", position: { x: 4, y: 0, z: 4 } },
        { id: "nw", position: { x: 0, y: 0, z: 4 } }
    ];
    structure = {
        ...structure,
        corners,
        doors: [{
            id: "existing-door",
            assetId: "door",
            wallId: "east",
            position: { x: 4, y: 0, z: 1 },
            rotationY: 0,
            width: 0.9,
            height: 2,
            depth: 0.1
        }],
        wallFinishes: { east: { north: "finish-a", south: "finish-b" } }
    };

    for (const [index, [start, end]] of [
        [corners[0], corners[1]],
        [corners[1], corners[2]],
        [corners[2], corners[3]],
        [corners[3], corners[0]]
    ].entries()) {
        structure = addWallSegmentToStructure(structure, start, end);
        if (index === 1) {
            structure.walls = structure.walls.map(wall =>
                wall.start.id === "se" && wall.end.id === "ne"
                    ? { ...wall, id: "east" }
                    : wall
            );
        }
    }

    const start = { id: "outside-west", position: { x: -1, y: 0, z: 2 } };
    const end = { id: "outside-east", position: { x: 5, y: 0, z: 2 } };
    structure = addWallSegmentToStructure(
        { ...structure, corners: [...structure.corners, start, end] },
        start,
        end
    );

    const regions = solveRegions(
        structure.corners.map(corner => ({
            id: corner.id,
            position: new Vector3(corner.position.x, 0, corner.position.z)
        })),
        structure.walls.map(wall => ({
            id: wall.id,
            start: { id: wall.start.id, position: new Vector3(wall.start.position.x, 0, wall.start.position.z) },
            end: { id: wall.end.id, position: new Vector3(wall.end.position.x, 0, wall.end.position.z) }
        }))
    );
    const doorHost = structure.walls.find(wall => wall.id === structure.doors[0].wallId);
    const finishBearingEastSections = structure.walls.filter(wall =>
        wall.start.position.x === 4 && wall.end.position.x === 4
    );

    assert.deepEqual(regions.map(region => Math.abs(region.area)).sort((a, b) => a - b), [8, 8]);
    assert.equal(regions.every(region => region.corners.length === 4), true);
    assert.ok(doorHost);
    assert.equal(doorHost.start.position.x, 4);
    assert.equal(doorHost.end.position.x, 4);
    assert.ok(
        structure.doors[0].position.z >= Math.min(doorHost.start.position.z, doorHost.end.position.z) &&
        structure.doors[0].position.z <= Math.max(doorHost.start.position.z, doorHost.end.position.z)
    );
    assert.ok(finishBearingEastSections.length >= 2);
    assert.ok(finishBearingEastSections.every(wall => structure.wallFinishes[wall.id]));
});

test("a one-sided wall intersection preserves the existing closed floor", () => {
    let structure = createManagedStructure("p1", "Plan", "owner");
    const corners = [
        { id: "sw", position: { x: 0, y: 0, z: 0 } },
        { id: "se", position: { x: 4, y: 0, z: 0 } },
        { id: "ne", position: { x: 4, y: 0, z: 4 } },
        { id: "nw", position: { x: 0, y: 0, z: 4 } }
    ];
    structure = { ...structure, corners };
    for (const [start, end] of [
        [corners[0], corners[1]],
        [corners[1], corners[2]],
        [corners[2], corners[3]],
        [corners[3], corners[0]]
    ]) {
        structure = addWallSegmentToStructure(structure, start, end);
    }
    const start = { id: "outside", position: { x: -1, y: 0, z: 2 } };
    const end = { id: "boundary", position: { x: 0, y: 0, z: 2 } };
    structure = addWallSegmentToStructure(
        { ...structure, corners: [...structure.corners, start, end] },
        start,
        end
    );

    const regions = solveRegions(
        structure.corners.map(corner => ({
            id: corner.id,
            position: new Vector3(corner.position.x, 0, corner.position.z)
        })),
        structure.walls.map(wall => ({
            id: wall.id,
            start: { id: wall.start.id, position: new Vector3(wall.start.position.x, 0, wall.start.position.z) },
            end: { id: wall.end.id, position: new Vector3(wall.end.position.x, 0, wall.end.position.z) }
        }))
    );

    assert.equal(regions.length, 1);
    assert.equal(Math.abs(regions[0].area), 16);
});

test("overlapping collinear wall segments share one normalized boundary", () => {
    let structure = createManagedStructure("p1", "Plan", "owner");
    const corners = [
        { id: "a", position: { x: 0, y: 0, z: 0 } },
        { id: "b", position: { x: 4, y: 0, z: 0 } },
        { id: "c", position: { x: 2, y: 0, z: 0 } },
        { id: "d", position: { x: 6, y: 0, z: 0 } }
    ];
    structure = {
        ...structure,
        corners,
        walls: [{
            id: "existing",
            start: { id: "a", position: corners[0].position },
            end: { id: "b", position: corners[1].position }
        }]
    };

    structure = addWallSegmentToStructure(structure, corners[2], corners[3]);

    assert.equal(structure.walls.length, 1);
    assert.equal(structure.walls[0].start.position.x, 0);
    assert.equal(structure.walls[0].end.position.x, 6);
});

test("arch rise changes the shared admin wall opening geometry", () => {
    const wall = {
        id: "wall",
        start: { id: "a", position: new Vector3(0, 0, 0) },
        end: { id: "b", position: new Vector3(6, 0, 0) }
    };
    const opening = {
        id: "opening",
        wallId: "wall",
        position: new Vector3(3, 0, 0),
        width: 2,
        height: 2,
        shape: "arch"
    };
    const lowerArch = buildAdminWallMeshes(wall, 3, 0.15, [], [{ ...opening, archRise: 0.5 }], []);
    const tallerArch = buildAdminWallMeshes(wall, 3, 0.15, [], [{ ...opening, archRise: 1 }], []);
    const pieces = (items) => items.map(piece => [
        piece.position.x,
        piece.position.y,
        piece.position.z,
        piece.width,
        piece.height
    ]);

    assert.notDeepEqual(pieces(lowerArch), pieces(tallerArch));
});

test("a closed room produces a triangulated floor from the admin floor geometry builder", () => {
    const structure = addRectangularRoom(
        createManagedStructure("p1", "Plan", "owner"),
        0,
        0,
        4,
        4,
        "room"
    );
    const regions = solveStructureRegions(structure);

    assert.equal(regions.length, 1);
    assert.equal(Math.abs(regions[0].area), 16);
    assertFloorTriangulation(regions);
});

test("wall-face clicks snap to host wall centerlines and divide an off-grid room", () => {
    let structure = addRectangularRoom(
        createManagedStructure("p1", "Plan", "owner"),
        0.13,
        0.13,
        4.13,
        4.13,
        "room"
    );
    const before = solveStructureRegions(structure);
    assert.equal(before.length, 1);
    assertFloorTriangulation(before);

    const westWall = structure.walls.find(wall =>
        wall.start.position.x === 0.13 && wall.end.position.x === 0.13
    );
    const eastWall = structure.walls.find(wall =>
        wall.start.position.x === 4.13 && wall.end.position.x === 4.13
    );
    assert.ok(westWall);
    assert.ok(eastWall);

    const clickNearWestFace = { x: 0.205, y: 0, z: 2.13 };
    const clickNearEastFace = { x: 4.055, y: 0, z: 2.13 };
    const gridSnappedWest = snapToGrid(clickNearWestFace, structure.gridSize);
    const gridSnappedEast = snapToGrid(clickNearEastFace, structure.gridSize);
    assert.ok(gridSnappedWest.x > westWall.start.position.x);
    assert.ok(gridSnappedEast.x < eastWall.start.position.x);
    const priorGridSnapRegions = solveStructureRegions(
        addWallAtPoints(structure, gridSnappedWest, gridSnappedEast)
    );
    assert.equal(priorGridSnapRegions.length, 1);
    assert.ok(Math.abs(Math.abs(priorGridSnapRegions[0].area) - 16) < 1e-9);

    const start = resolveWallDrawingPoint(clickNearWestFace, structure, null, westWall.id);
    const end = resolveWallDrawingPoint(clickNearEastFace, structure, null, eastWall.id);
    assert.equal(start.x, 0.13);
    assert.equal(end.x, 4.13);
    structure = addWallAtPoints(structure, start, end);

    const regions = solveStructureRegions(structure);
    assert.deepEqual(regions.map(region => Math.abs(region.area)).sort(), [8, 8]);
    assert.deepEqual(
        assertFloorTriangulation(regions)
            .map(mesh => [mesh.area, mesh.vertexCount, mesh.indexCount])
            .sort((a, b) => a[0] - b[0]),
        [[8, 4, 6], [8, 4, 6]]
    );
});

test("a wall connecting only one room boundary preserves the original floor", () => {
    const base = addRectangularRoom(
        createManagedStructure("p1", "Plan", "owner"),
        0,
        0,
        4,
        4,
        "room"
    );
    const westWall = base.walls.find(wall =>
        wall.start.position.x === 0 && wall.end.position.x === 0
    );
    assert.ok(westWall);
    const start = resolveWallDrawingPoint(
        { x: 0, y: 0, z: 2 },
        base,
        null,
        westWall.id
    );
    const structure = addWallAtPoints(
        base,
        start,
        { x: 2, y: 0, z: 2 }
    );
    const regions = solveStructureRegions(structure);

    assert.equal(regions.length, 1);
    assert.equal(Math.abs(regions[0].area), 16);
    assertFloorTriangulation(regions);
});

test("adjoining rooms sharing a wall retain two triangulated floor regions", () => {
    let structure = addRectangularRoom(
        createManagedStructure("p1", "Plan", "owner"),
        0,
        0,
        4,
        4,
        "west"
    );
    structure = addRectangularRoom(structure, 4, 0, 8, 4, "east");
    const regions = solveStructureRegions(structure);

    assert.deepEqual(regions.map(region => Math.abs(region.area)).sort(), [16, 16]);
    assertFloorTriangulation(regions);
});

test("undo and redo snapshots preserve valid room floor triangulation", () => {
    const before = addRectangularRoom(
        createManagedStructure("p1", "Plan", "owner"),
        0,
        0,
        4,
        4,
        "room"
    );
    const partition = addWallAtPoints(
        before,
        { x: 0, y: 0, z: 2 },
        { x: 4, y: 0, z: 2 }
    );
    const undoState = before;
    const redoState = partition;

    assert.deepEqual(solveStructureRegions(undoState).map(region => Math.abs(region.area)), [16]);
    assertFloorTriangulation(solveStructureRegions(undoState));
    assert.deepEqual(solveStructureRegions(redoState).map(region => Math.abs(region.area)).sort(), [8, 8]);
    assertFloorTriangulation(solveStructureRegions(redoState));
});
