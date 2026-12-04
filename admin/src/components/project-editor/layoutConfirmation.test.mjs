import assert from "node:assert/strict";
import test from "node:test";
import { createManagedEditorFloor, createManagedStructure } from "./structureTypes.ts";
import {
    areAllFloorLayoutsConfirmed,
    prepareLayoutConfirmation
} from "./layoutConfirmation.ts";

function rawStructure(walls) {
    const structure = createManagedStructure("project", "Plan", "owner");
    const endpoints = walls.flatMap(wall => [
        { id: wall.start.id, position: wall.start.position },
        { id: wall.end.id, position: wall.end.position }
    ]);
    return {
        ...structure,
        corners: endpoints.filter((corner, index) =>
            endpoints.findIndex(item => item.id === corner.id) === index
        ),
        walls
    };
}

function wall(id, startId, start, endId, end) {
    return {
        id,
        start: { id: startId, position: { x: start[0], y: 0, z: start[1] } },
        end: { id: endId, position: { x: end[0], y: 0, z: end[1] } }
    };
}

test("publishing readiness requires every floor layout to be confirmed", () => {
    const first = createManagedEditorFloor(createManagedStructure("project", "Plan", "owner"), 0, "floor-a");
    const second = createManagedEditorFloor(createManagedStructure("project", "Plan", "owner"), 1, "floor-b");

    assert.equal(areAllFloorLayoutsConfirmed([]), false);
    assert.equal(areAllFloorLayoutsConfirmed([first, second]), false);

    first.structure.layoutConfirmed = true;
    assert.equal(areAllFloorLayoutsConfirmed([first, second]), false);

    second.structure.layoutConfirmed = true;
    assert.equal(areAllFloorLayoutsConfirmed([first, second]), true);
});

test("valid layouts are prepared for confirmation without changing structural IDs", () => {
    const structure = rawStructure([
        wall("wall-a", "corner-a", [0, 0], "corner-b", [2, 0]),
        wall("wall-b", "corner-b", [2, 0], "corner-c", [2, 2]),
        wall("wall-c", "corner-c", [2, 2], "corner-d", [0, 2]),
        wall("wall-d", "corner-d", [0, 2], "corner-a", [0, 0])
    ]);
    const floor = createManagedEditorFloor(structure, 0, "floor-a");

    const result = prepareLayoutConfirmation(structure, [floor]);

    assert.equal(result.validation.errorCount, 0);
    assert.equal(result.validation.warningCount, 0);
    assert.equal(result.confirmedStructure.layoutConfirmed, true);
    assert.equal(result.confirmedStructure.projectId, structure.projectId);
    assert.equal(result.confirmedStructure.corners[0].id, "corner-a");
    assert.equal(result.confirmedStructure.corners, structure.corners);
});

test("blocking structural errors prevent layout confirmation", () => {
    const structure = createManagedStructure("project", "Plan", "owner");
    const invalidStructure = rawStructure([
        wall("zero-length", "same", [0, 0], "same", [0, 0])
    ]);
    const floors = [
        createManagedEditorFloor(structure, 0, "floor-a"),
        createManagedEditorFloor(invalidStructure, 1, "floor-b")
    ];

    const result = prepareLayoutConfirmation(structure, floors);

    assert.equal(result.validation.hasBlockingErrors, true);
    assert.ok(result.validation.issues.some(issue => issue.floorId === "floor-b"));
    assert.equal(result.confirmedStructure, null);
});

test("warnings block confirmation while remaining reviewable", () => {
    const structure = rawStructure([
        wall("one", "a", [0, 0], "b", [2, 0]),
        wall("two", "b", [2, 0], "c", [2, 2]),
        wall("three", "c", [2, 2], "d", [0.05, 2]),
        wall("near", "near-a", [0, 2.04], "near-b", [-1, 2.04])
    ]);
    const floor = createManagedEditorFloor(structure, 0, "floor-a");

    const result = prepareLayoutConfirmation(structure, [floor]);

    assert.equal(result.validation.errorCount, 0);
    assert.ok(result.validation.warningCount > 0);
    assert.equal(result.validation.canConfirm, false);
    assert.equal(result.confirmedStructure, null);
});
