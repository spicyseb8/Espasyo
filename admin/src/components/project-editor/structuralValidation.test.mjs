import assert from "node:assert/strict";
import test from "node:test";
import { Vector3 } from "three";
import { solveRegions } from "../project-loader/engine/regions/RegionSolver.ts";
import {
    addWallSegmentToStructure,
    getUniqueCornersById,
    moveStructureCorner,
    reconcileFloorFinishAssignments,
    removeStructureWalls
} from "./structureGeometry.ts";
import {
    applyStaircasePlacement,
    createStaircaseFootprintPreview,
    validateStaircasePlacement
} from "./staircaseActions.ts";
import { createManagedStructure, serializeManagedStructureProject } from "./structureTypes.ts";
import { validateStructuralLayout, validateManagedStructure } from "./structuralValidation.ts";
import { validateStructuralProjectData } from "../../services/assets/projectStructureContract.ts";

function room(structure, minX, minZ, maxX, maxZ, prefix) {
    const corners = [
        { id: `${prefix}-sw`, position: { x: minX, y: 0, z: minZ } },
        { id: `${prefix}-se`, position: { x: maxX, y: 0, z: minZ } },
        { id: `${prefix}-ne`, position: { x: maxX, y: 0, z: maxZ } },
        { id: `${prefix}-nw`, position: { x: minX, y: 0, z: maxZ } }
    ];
    let next = { ...structure, corners: [...structure.corners, ...corners] };
    for (let index = 0; index < corners.length; index += 1) {
        next = addWallSegmentToStructure(next, corners[index], corners[(index + 1) % corners.length]);
    }
    return next;
}

function wall(id, startId, start, endId, end) {
    return {
        id,
        start: { id: startId, position: { x: start[0], y: 0, z: start[1] } },
        end: { id: endId, position: { x: end[0], y: 0, z: end[1] } }
    };
}

function rawStructure(walls, corners = []) {
    const structure = createManagedStructure("project", "Plan", "owner");
    const endpoints = walls.flatMap(item => [
        { id: item.start.id, position: item.start.position },
        { id: item.end.id, position: item.end.position }
    ]);
    return {
        ...structure,
        corners: [...corners, ...endpoints].filter((corner, index, list) =>
            list.findIndex(item => item.id === corner.id) === index
        ),
        walls
    };
}

function rectangleWalls(prefix, minX, minZ, maxX, maxZ) {
    const points = [
        [minX, minZ],
        [maxX, minZ],
        [maxX, maxZ],
        [minX, maxZ]
    ];
    return points.map((point, index) =>
        wall(`${prefix}-${index}`, `${prefix}-c${index}`, point,
            `${prefix}-c${(index + 1) % points.length}`, points[(index + 1) % points.length])
    );
}

function floor(floorId, structure) {
    return { floorId, name: floorId, structure };
}

function regions(structure) {
    return solveRegions(
        structure.corners.map(corner => ({
            id: corner.id,
            position: new Vector3(corner.position.x, 0, corner.position.z)
        })),
        structure.walls.map(item => ({
            id: item.id,
            start: {
                id: item.start.id,
                position: new Vector3(item.start.position.x, 0, item.start.position.z)
            },
            end: {
                id: item.end.id,
                position: new Vector3(item.end.position.x, 0, item.end.position.z)
            }
        }))
    );
}

function issue(result, code) {
    return result.issues.find(item => item.code === code);
}

test("duplicate walls account for reversed endpoints and complete overlaps", () => {
    const structure = room(createManagedStructure("p", "Plan", "owner"), 0, 0, 4, 4, "room");
    const duplicates = structure.walls.map(source => ({
        ...source,
        id: `reverse-${source.id}`,
        start: source.end,
        end: source.start
    }));
    structure.walls.push(...duplicates);

    const result = validateManagedStructure(structure, "floor-1");
    assert.equal(issue(result, "duplicate-wall")?.severity, "error");
    assert.equal(issue(result, "duplicate-room")?.severity, "error");
    assert.equal(result.canConfirm, false);
});

test("partial overlaps and unsplit T-junctions are blocking geometry issues", () => {
    const partial = rawStructure([
        wall("a", "a0", [0, 0], "a1", [4, 0]),
        wall("b", "b0", [2, 0], "b1", [6, 0])
    ]);
    assert.ok(issue(validateManagedStructure(partial), "overlapping-walls"));

    const tee = rawStructure([
        wall("host", "host-a", [0, 0], "host-b", [4, 0]),
        wall("branch", "branch-a", [2, 0], "branch-b", [2, 2])
    ]);
    assert.ok(issue(validateManagedStructure(tee), "unsplit-t-junction"));
});

test("split T-junctions and shared wall boundaries are valid connections", () => {
    const tee = rawStructure([
        wall("host-left", "host-a", [0, 0], "junction", [2, 0]),
        wall("host-right", "junction", [2, 0], "host-b", [4, 0]),
        wall("branch", "junction", [2, 0], "branch-end", [2, 2])
    ]);
    assert.equal(issue(validateManagedStructure(tee), "unsplit-t-junction"), undefined);
    assert.equal(issue(validateManagedStructure(tee), "ambiguous-wall-connection"), undefined);

    let adjacent = createManagedStructure("p", "Plan", "owner");
    adjacent = room(adjacent, 0, 0, 4, 4, "left");
    adjacent = room(adjacent, 4, 0, 8, 4, "right");
    const result = validateManagedStructure(adjacent);
    assert.equal(result.errorCount, 0);
    assert.equal(issue(result, "overlapping-rooms"), undefined);
});

test("conflicting finishes after a room merge remain preserved and are reported", () => {
    let structure = createManagedStructure("p", "Plan", "owner");
    structure = room(structure, 0, 0, 4, 4, "left");
    structure = room(structure, 4, 0, 8, 4, "right");
    const adjacentRegions = regions(structure);
    structure = {
        ...structure,
        floorFinishes: {
            [adjacentRegions[0].id]: "oak-floor",
            [adjacentRegions[1].id]: "stone-floor"
        }
    };
    const sharedWallId = adjacentRegions[0].walls.find(item =>
        adjacentRegions[1].walls.some(other => other.id === item.id)
    )?.id;
    assert.ok(sharedWallId);

    const removal = removeStructureWalls(structure, [sharedWallId]);
    const merged = reconcileFloorFinishAssignments(structure, removal.structure);
    const result = validateManagedStructure(merged);
    const orphanedFinish = issue(result, "orphaned-room-floor-finish");

    assert.equal(regions(merged).length, 1);
    assert.equal(orphanedFinish?.severity, "warning");
    assert.equal(
        issue(validateManagedStructure(merged), "orphaned-room-floor-finish")?.id,
        orphanedFinish?.id
    );
    assert.equal(result.hasBlockingErrors, false);
    assert.equal(
        Object.values(merged.floorFinishes).filter(materialId =>
            materialId === "oak-floor" || materialId === "stone-floor"
        ).length,
        2
    );
});

test("cross intersections, short and zero-length walls, invalid references, and orphan corners are classified", () => {
    const crossing = rawStructure([
        wall("horizontal", "h0", [0, 2], "h1", [4, 2]),
        wall("vertical", "v0", [2, 0], "v1", [2, 4]),
        wall("short", "s0", [6, 0], "s1", [6.02, 0]),
        wall("zero", "z0", [8, 0], "z1", [8, 0]),
        wall("bad-ref", "missing", [10, 0], "known", [11, 0])
    ], [{ id: "orphan", position: { x: 12, y: 0, z: 0 } }]);
    crossing.corners = crossing.corners.filter(corner => corner.id !== "missing");
    const result = validateManagedStructure(crossing);
    assert.ok(issue(result, "cross-intersection"));
    assert.equal(issue(result, "short-wall")?.severity, "warning");
    assert.ok(issue(result, "zero-length-wall"));
    assert.ok(issue(result, "invalid-wall-reference"));
    assert.ok(issue(result, "orphaned-corner"));
});

test("multiple walls may reference one shared structural corner record", () => {
    const shared = { id: "shared", position: { x: 2, y: 0, z: 0 } };
    const structure = rawStructure([
        wall("left", "left-end", [0, 0], shared.id, [2, 0]),
        wall("right", shared.id, [2, 0], "right-end", [4, 0]),
        wall("branch", shared.id, [2, 0], "branch-end", [2, 2])
    ], [shared]);

    const result = validateManagedStructure(structure);

    assert.equal(issue(result, "duplicate-corner-id"), undefined);
    assert.equal(issue(result, "ambiguous-wall-connection"), undefined);
    assert.equal(result.errorCount, 0);
});

test("genuinely duplicated structural corner records remain a blocking finding", () => {
    const structure = createManagedStructure("project", "Plan", "owner");
    structure.corners = [
        { id: "duplicate", position: { x: 0, y: 0, z: 0 } },
        { id: "duplicate", position: { x: 1, y: 0, z: 0 } }
    ];

    const result = validateManagedStructure(structure);
    const duplicateIssues = result.issues.filter(item => item.code === "duplicate-corner-id");

    assert.equal(duplicateIssues.length, 1);
    assert.equal(duplicateIssues[0].severity, "error");
    assert.ok(result.hasBlockingErrors);
    assert.deepEqual(getUniqueCornersById(structure.corners).map(corner => corner.id), ["duplicate"]);
});

test("distinct validation findings have unique stable IDs and repeated validation does not accumulate them", () => {
    const structure = createManagedStructure("project", "Plan", "owner");
    structure.corners = [{ id: "known", position: { x: 1, y: 0, z: 0 } }];
    structure.walls = [
        wall("a", "b", [0, 0], "known", [1, 0]),
        wall("b", "a", [5, 0], "known", [6, 0])
    ];

    const first = validateManagedStructure(structure, "floor-1");
    const second = validateManagedStructure(structure, "floor-1");
    const invalidReferences = first.issues.filter(item => item.code === "invalid-wall-reference");
    const cardKeys = first.issues.map(item => `validation-card:${item.id}`);
    const svgIssueKeys = first.issues.map(item => `validation-issue:${item.id}`);

    assert.equal(invalidReferences.length, 2);
    assert.equal(new Set(invalidReferences.map(item => item.id)).size, 2);
    assert.equal(new Set(cardKeys).size, cardKeys.length);
    assert.equal(new Set(svgIssueKeys).size, svgIssueKeys.length);
    assert.deepEqual(second.issues, first.issues);
});

test("non-finite hosted element positions are separate blocking findings", () => {
    const structure = room(createManagedStructure("p", "Plan", "owner"), 0, 0, 4, 4, "room");
    for (const id of ["invalid-door-a", "invalid-door-b"]) {
        structure.doors.push({
            id,
            wallId: structure.walls[0].id,
            position: { x: Number.NaN, y: 0, z: 1 },
            width: 0.9
        });
    }

    const result = validateManagedStructure(structure);
    const invalidPositions = result.issues.filter(item =>
        item.code === "invalid-hosted-element-position"
    );
    assert.equal(invalidPositions.length, 2);
    assert.deepEqual(invalidPositions.map(item => item.elementIds[0]).sort(), [
        "invalid-door-a",
        "invalid-door-b"
    ]);
    assert.equal(result.canConfirm, false);
});

test("intentional open ends are not warned while nearby endpoints remain warnings", () => {
    const structure = rawStructure([
        wall("one", "a", [0, 0], "b", [2, 0]),
        wall("two", "b", [2, 0], "c", [2, 2]),
        wall("three", "c", [2, 2], "d", [0.05, 2]),
        wall("near", "near-a", [0, 2.04], "near-b", [-1, 2.04])
    ]);
    const result = validateManagedStructure(structure);
    assert.equal(result.errorCount, 0);
    assert.equal(issue(result, "open-room-boundary"), undefined);
    const nearbyWarnings = result.issues.filter(item =>
        item.code === "nearby-wall-endpoints" || item.code === "nearby-wall-endpoint"
    );
    assert.ok(nearbyWarnings.length > 0);
    for (const warning of nearbyWarnings) {
        assert.doesNotMatch(warning.message, /near-a|near-b|nearby|host/);
        assert.match(warning.message, /Connect|move/);
    }
    assert.equal(result.canConfirm, false);
});

test("valid nested rooms are not warned; invalid closed loops still block", () => {
    let nested = createManagedStructure("p", "Plan", "owner");
    nested = room(nested, 0, 0, 8, 8, "outer");
    nested = room(nested, 2, 2, 4, 4, "inner");
    const nestedResult = validateManagedStructure(nested);
    assert.equal(nestedResult.errorCount, 0);
    assert.equal(issue(nestedResult, "nested-room-region"), undefined);
    assert.equal(nestedResult.warningCount, 0);

    const bowTie = rawStructure([
        wall("w1", "a", [0, 0], "b", [4, 4]),
        wall("w2", "b", [4, 4], "c", [0, 4]),
        wall("w3", "c", [0, 4], "d", [4, 0]),
        wall("w4", "d", [4, 0], "a", [0, 0])
    ]);
    const invalidResult = validateManagedStructure(bowTie);
    assert.ok(issue(invalidResult, "cross-intersection"));
    assert.ok(invalidResult.hasBlockingErrors);
});

test("overlapping room loops and unresolved tiny rooms are reported without rejecting irregular rooms", () => {
    const overlapping = rawStructure([
        ...rectangleWalls("first", 0, 0, 4, 4),
        ...rectangleWalls("second", 2, 2, 6, 6)
    ]);
    assert.ok(issue(validateManagedStructure(overlapping), "overlapping-rooms"));

    const irregular = rawStructure([
        wall("i1", "i0", [0, 0], "i1c", [4, 0]),
        wall("i2", "i1c", [4, 0], "i2c", [4, 2]),
        wall("i3", "i2c", [4, 2], "i3c", [2, 2]),
        wall("i4", "i3c", [2, 2], "i4c", [2, 4]),
        wall("i5", "i4c", [2, 4], "i5c", [0, 4]),
        wall("i6", "i5c", [0, 4], "i0", [0, 0])
    ]);
    assert.equal(validateManagedStructure(irregular).errorCount, 0);

    const tiny = rawStructure(rectangleWalls("tiny", 0, 0, 0.02, 0.02));
    assert.ok(issue(validateManagedStructure(tiny), "missing-room-region"));
});

test("wall edits revalidate the whole floor and preserve structural state immutably", () => {
    const original = room(createManagedStructure("p", "Plan", "owner"), 0, 0, 4, 4, "room");
    const moved = moveStructureCorner(original, original.corners[0].id, {
        x: 4,
        y: 0,
        z: 0
    });
    const removed = removeStructureWalls(original, [original.walls[0].id]).structure;
    assert.ok(issue(validateManagedStructure(moved), "zero-length-wall"));
    assert.equal(issue(validateManagedStructure(removed), "open-room-boundary"), undefined);
    assert.equal(original.walls.length, 4);
});

test("a free endpoint near a wall interior is reported as a likely missed connection", () => {
    const structure = rawStructure([
        wall("host", "host-a", [0, 0], "host-b", [4, 0]),
        wall("nearby", "nearby-a", [2, 0.04], "nearby-b", [2, 2])
    ]);

    const result = validateManagedStructure(structure);
    const warning = issue(result, "nearby-wall-endpoint");
    assert.ok(warning);
    assert.equal(warning.severity, "warning");
    assert.doesNotMatch(warning.message, /nearby-a|nearby-b|host/);
    assert.match(warning.message, /wall endpoint is close to another wall/);
    assert.equal(issue(result, "open-room-boundary"), undefined);
});

test("a committed dangling wall crossing a room boundary preserves the room without an open-run warning", () => {
    const base = room(createManagedStructure("p", "Plan", "owner"), 0, 0, 4, 4, "room");
    const structure = addWallSegmentToStructure(
        base,
        { id: "dangling-start", position: { x: -2, y: 0, z: 2 } },
        { id: "dangling-end", position: { x: 2, y: 0, z: 2 } }
    );
    const result = validateManagedStructure(structure);

    assert.equal(result.errorCount, 0);
    assert.equal(result.warningCount, 0);
    assert.equal(issue(result, "open-room-boundary"), undefined);
    assert.equal(regions(structure).length, 1);
    assert.equal(regions(structure)[0].area, 16);
});

test("stairs validate shape footprints and destination links and survive serialization", () => {
    let source = room(createManagedStructure("p", "Plan", "owner"), 0, 0, 10, 10, "source");
    let destination = room(createManagedStructure("p", "Plan", "owner"), 0, 0, 10, 10, "destination");
    const floors = [floor("floor-1", source), floor("floor-2", destination)];
    for (const shape of ["straight", "l-shaped", "u-shaped"]) {
        const dimensions = {
            width: shape === "straight" ? 1 : 2.4,
            totalRise: source.wallHeight,
            riserCount: shape === "straight" ? 12 : 16,
            treadDepth: shape === "straight" ? 0.28 : 4 / 15,
            shape,
            turnDirection: "right"
        };
        const footprint = createStaircaseFootprintPreview(
            { x: 1, z: 1 },
            { x: shape === "straight" ? 4.08 : 5, z: shape === "straight" ? 2 : 3.4 },
            source.wallHeight,
            dimensions.treadDepth,
            dimensions.riserCount
        );
        const placed = applyStaircasePlacement(
            floors,
            "floor-1",
            "floor-2",
            footprint.candidate,
            { ...footprint.dimensions, ...dimensions },
            "place",
            null,
            `stair-${shape}`,
            `landing-${shape}`,
            `connection-${shape}`
        );
        assert.ok(placed);
        const result = validateStructuralLayout(placed);
        assert.equal(result.errorCount, 0, result.issues.map(item => item.message).join("\n"));
        const serialized = serializeManagedStructureProject(placed, "floor-1", "Plan", "2026-12-03T00:00:00.000Z");
        assert.deepEqual(validateStructuralProjectData(serialized), []);
    }

    const badDestination = validateStaircasePlacement({
        candidate: { position: { x: 1, y: 0, z: 1 }, rotationY: 0 },
        dimensions: { width: 1, totalRise: 2.6, riserCount: 12, treadDepth: 0.28 },
        activeFloorId: "floor-1",
        destinationFloorId: "missing-floor",
        floors,
        sourceStructure: source,
        sourceRegions: [],
        destinationFloor: undefined,
        destinationRegions: [],
        pointerValid: true
    });
    assert.match(badDestination, /Create the 2nd Floor/);
});

test("stairs on a missing room boundary and broken destination references block confirmation", () => {
    const source = room(createManagedStructure("p", "Plan", "owner"), 0, 0, 10, 10, "source");
    const destination = room(createManagedStructure("p", "Plan", "owner"), 0, 0, 10, 10, "destination");
    const validFloors = [floor("floor-1", source), floor("floor-2", destination)];
    const footprint = createStaircaseFootprintPreview(
        { x: 1, z: 1 },
        { x: 4, z: 2 },
        source.wallHeight,
        0.28,
        12
    );
    const placed = applyStaircasePlacement(
        validFloors,
        "floor-1",
        "floor-2",
        footprint.candidate,
        { ...footprint.dimensions, totalRise: source.wallHeight },
        "place",
        null,
        "stair",
        "landing",
        "connection"
    );
    assert.ok(placed);
    const equivalentRotation = structuredClone(placed);
    equivalentRotation[1].structure.stairLandings[0].rotationY += Math.PI * 2;
    assert.equal(validateStructuralLayout(equivalentRotation).errorCount, 0);

    const invalidLandingGeometry = structuredClone(placed);
    invalidLandingGeometry[1].structure.stairLandings[0].run = Number.NaN;
    assert.ok(issue(validateStructuralLayout(invalidLandingGeometry), "invalid-stair-landing-geometry"));

    const broken = structuredClone(placed);
    broken[1].structure.stairLandings = [];
    assert.ok(issue(validateStructuralLayout(broken), "stair-landing-link"));

    const wrongFloorReference = structuredClone(placed);
    wrongFloorReference[1].structure.stairLandings[0].floorId = "floor-1";
    assert.ok(issue(validateStructuralLayout(wrongFloorReference), "stair-landing-floor-reference"));
});
