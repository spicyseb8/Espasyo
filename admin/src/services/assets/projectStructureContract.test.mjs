import assert from "node:assert/strict";
import test from "node:test";
import {
    getProjectWorkflowType,
    isPublishedManagedProject,
    validateStructuralProjectData
} from "./projectStructureContract.ts";
import {
    createManagedEditorFloor,
    createManagedStructure,
    loadManagedEditorFloors,
    serializeManagedStructureProject
} from "../../components/project-editor/structureTypes.ts";

test("missing workflow metadata defaults to legacy", () => {
    assert.equal(getProjectWorkflowType(undefined), "legacy");
    assert.equal(getProjectWorkflowType({}), "legacy");
});

test("admin-managed projects require explicit published revision", () => {
    assert.equal(isPublishedManagedProject({ workflowType: "admin-managed", structuralStatus: "published", publishedStructuralRevision: 2 }), true);
    assert.equal(isPublishedManagedProject({ workflowType: "admin-managed", structuralStatus: "draft", publishedStructuralRevision: 2 }), false);
});

test("managed structural validation accepts runtime-independent geometry and legacy JSON remains compatible", () => {
    const managed = {
        workflowType: "admin-managed",
        structuralOwner: "admin",
        structuralRevision: 1,
        structuralStatus: "published",
        publishedStructuralRevision: 1,
        blueprint: null,
        corners: [{ id: "corner-a", position: { x: 0, y: 0, z: 0 } }],
        walls: [{ id: "wall-a", start: { id: "corner-a", position: { x: 0, y: 0, z: 0 } }, end: { id: "corner-a", position: { x: 1, y: 0, z: 0 } } }],
        doors: [],
        windows: [],
        openings: []
    };

    assert.deepEqual(validateStructuralProjectData(managed), []);

    assert.deepEqual(validateStructuralProjectData({
        corners: [],
        walls: [],
        doors: [],
        windows: [],
        openings: []
    }), []);
});

test("managed validation rejects temporary blueprint runtime data", () => {
    const errors = validateStructuralProjectData({
        workflowType: "admin-managed",
        structuralOwner: "admin",
        structuralRevision: 1,
        blueprint: { url: "blob:temporary-blueprint" },
        corners: [],
        walls: [],
        doors: [],
        windows: [],
        openings: []
    });

    assert.ok(errors.some(error => error.includes("blueprint runtime data")));
});

test("multi-floor serialization and loading preserve independent geometry and legacy projects", () => {
    const firstStructure = createManagedStructure("project-1", "Plan", "client-1");
    firstStructure.corners.push({
        id: "first-corner",
        position: { x: 0, y: 0, z: 0 }
    });
    const firstFloor = createManagedEditorFloor(firstStructure, 0);
    const secondFloor = createManagedEditorFloor(
        createManagedStructure("project-1", "Plan", "client-1"),
        1
    );
    const serialized = serializeManagedStructureProject(
        [firstFloor, secondFloor],
        secondFloor.floorId,
        "Plan",
        "2026-10-29T00:00:00.000Z"
    );

    assert.equal(firstFloor.name, "1st Floor");
    assert.equal(secondFloor.name, "2nd Floor");
    assert.notEqual(firstFloor.floorId, secondFloor.floorId);
    assert.equal(serialized.corners[0].id, "first-corner");
    assert.equal(serialized.floors[1].structure.corners.length, 0);
    assert.equal(serialized.floors[1].structure.walls.length, 0);
    assert.equal(serialized.floors[1].structure.doors.length, 0);
    assert.equal(serialized.floors[1].structure.windows.length, 0);
    assert.equal(serialized.floors[1].structure.openings.length, 0);
    assert.equal(serialized.activeFloorId, secondFloor.floorId);
    assert.deepEqual(validateStructuralProjectData(serialized), []);

    const loaded = loadManagedEditorFloors(serialized);
    assert.equal(loaded.activeFloorId, secondFloor.floorId);
    assert.equal(loaded.floors[0].structure.corners[0].id, "first-corner");
    assert.equal(loaded.floors[1].structure.corners.length, 0);
    loaded.floors[1].structure.corners.push({
        id: "second-corner",
        position: { x: 1, y: 0, z: 1 }
    });
    assert.equal(loaded.floors[0].structure.corners.length, 1);

    const legacy = loadManagedEditorFloors(firstStructure);
    assert.equal(legacy.floors.length, 1);
    assert.equal(legacy.floors[0].name, "1st Floor");
    assert.equal(legacy.floors[0].structure.corners[0].id, "first-corner");
});

test("serialization round-trip preserves structural relationships and unrecognized floor data", () => {
    const source = createManagedStructure("project-1", "Plan", "client-1");
    source.layoutConfirmed = true;
    source.wallThickness = 0.22;
    source.wallHeight = 2.6;
    source.siteMetadata = { surveyId: "survey-17" };
    source.corners = [{ id: "corner-a", position: { x: 0, y: 0, z: 0 } }];
    source.walls = [{
        id: "wall-a",
        start: { id: "corner-a", position: { x: 0, y: 0, z: 0 } },
        end: { id: "corner-b", position: { x: 4, y: 0, z: 0 } }
    }];
    source.doors = [{
        id: "door-a",
        assetId: "door-asset",
        wallId: "wall-a",
        position: { x: 1, y: 0, z: 0 },
        rotationY: 0,
        width: 0.9,
        height: 2.1,
        depth: 0.1,
        hardwareFinish: "brushed-nickel"
    }];
    source.windows = [{
        id: "window-a",
        assetId: "window-asset",
        wallId: "wall-a",
        position: { x: 2, y: 1, z: 0 },
        rotationY: 0,
        width: 1.2,
        height: 1.2,
        depth: 0.1
    }];
    source.openings = [{
        id: "opening-a",
        wallId: "wall-a",
        position: { x: 3, y: 0, z: 0 },
        rotationY: 0,
        width: 0.8,
        height: 2,
        depth: 0.15,
        shape: "rectangle"
    }];
    source.floorFinishes = { roomA: "oak" };
    source.wallFinishes = { roomA: { "wall-a": "plaster" } };
    source.furniture = [{ id: "furniture-a", customCatalogField: "kept" }];
    source.stairs = [{
        id: "stair-a",
        floorId: "floor-one",
        destinationFloorId: "floor-two",
        stairConnectionId: "connection-a",
        position: { x: 2, y: 0, z: 2 },
        rotationY: 0,
        width: 1.2,
        totalRise: 2.45,
        riserCount: 14,
        treadDepth: 0.28,
        shape: "straight"
    }];

    const firstFloor = createManagedEditorFloor(source, 0, "floor-one");
    const secondStructure = createManagedStructure("project-1", "Plan", "client-1");
    secondStructure.stairLandings = [{
        id: "landing-a",
        stairId: "stair-a",
        stairConnectionId: "connection-a",
        floorId: "floor-two",
        position: { x: 2, y: 2.45, z: 2 },
        rotationY: 0,
        width: 1.2,
        run: 1.2
    }];
    const secondFloor = createManagedEditorFloor(secondStructure, 1, "floor-two");
    const serialized = serializeManagedStructureProject(
        [firstFloor, secondFloor],
        "floor-one",
        "Plan",
        "2026-10-29T00:00:00.000Z"
    );
    const loaded = loadManagedEditorFloors(serialized);
    loaded.floors[0].structure.stairs[0].flights[0].inspectionTag = "checked";
    const roundTrip = serializeManagedStructureProject(
        loaded.floors,
        loaded.activeFloorId,
        "Plan",
        "2026-10-29T00:00:00.000Z"
    );

    const savedFirst = roundTrip.floors[0].structure;
    assert.equal(savedFirst.layoutConfirmed, true);
    assert.equal(savedFirst.wallThickness, 0.22);
    assert.equal(savedFirst.siteMetadata.surveyId, "survey-17");
    assert.equal(savedFirst.corners[0].id, "corner-a");
    assert.equal(savedFirst.walls[0].id, "wall-a");
    assert.equal(savedFirst.doors[0].id, "door-a");
    assert.equal(savedFirst.doors[0].hardwareFinish, "brushed-nickel");
    assert.equal(savedFirst.doors[0].wallId, "wall-a");
    assert.equal(savedFirst.windows[0].id, "window-a");
    assert.equal(savedFirst.openings[0].id, "opening-a");
    assert.equal(savedFirst.furniture[0].customCatalogField, "kept");
    assert.equal(savedFirst.floorFinishes.roomA, "oak");
    assert.equal(savedFirst.wallFinishes.roomA["wall-a"], "plaster");
    assert.equal(savedFirst.stairs[0].totalRise, 2.45);
    assert.equal(savedFirst.stairs[0].destinationFloorId, "floor-two");
    assert.equal(savedFirst.stairs[0].stairConnectionId, "connection-a");
    assert.equal(savedFirst.stairs[0].flights[0].inspectionTag, "checked");
    assert.equal(roundTrip.floors[1].structure.stairLandings[0].id, "landing-a");
    assert.equal(roundTrip.floors[1].structure.stairLandings[0].stairConnectionId, "connection-a");
    assert.equal(roundTrip.projectId, "project-1");

    const legacyConfirmed = createManagedStructure("legacy", "Legacy plan", "client-1");
    legacyConfirmed.layoutConfirmed = true;
    assert.equal(
        loadManagedEditorFloors(legacyConfirmed).floors[0].structure.layoutConfirmed,
        true
    );
});

test("blank floor initialization creates empty independent structural collections and unique floor IDs", () => {
    const projectId = "project-1";
    const ownerId = "client-1";
    const first = createManagedEditorFloor(
        createManagedStructure(projectId, "Plan", ownerId),
        0
    );
    const second = createManagedEditorFloor(
        createManagedStructure(projectId, "Plan", ownerId),
        1
    );

    assert.notEqual(first.floorId, second.floorId);
    for (const floor of [first, second]) {
        assert.deepEqual(floor.structure.corners, []);
        assert.deepEqual(floor.structure.walls, []);
        assert.deepEqual(floor.structure.doors, []);
        assert.deepEqual(floor.structure.windows, []);
        assert.deepEqual(floor.structure.openings, []);
        assert.deepEqual(floor.structure.furniture, []);
        assert.deepEqual(floor.structure.floorFinishes, {});
        assert.deepEqual(floor.structure.wallFinishes, {});
    }
});

test("multi-floor validation rejects duplicate floor IDs and invalid active floor references", () => {
    const structure = createManagedStructure("project-1", "Plan", "client-1");
    const first = createManagedEditorFloor(structure, 0, "floor-1");
    const second = createManagedEditorFloor(
        createManagedStructure("project-1", "Plan", "client-1"),
        1,
        "floor-1"
    );
    const project = serializeManagedStructureProject(
        [first, second],
        "missing-floor",
        "Plan",
        "2026-10-29T00:00:00.000Z"
    );
    project.activeFloorId = "missing-floor";

    const errors = validateStructuralProjectData(project);
    assert.ok(errors.some(error => error.includes("must be unique")));
    assert.ok(errors.some(error => error.includes("activeFloorId")));
});
