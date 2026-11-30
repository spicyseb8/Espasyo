import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

registerHooks({
    resolve(specifier, context, nextResolve) {
        if (
            specifier.startsWith(".") &&
            !/\.[^/]+$/.test(specifier)
        ) {
            return nextResolve(`${specifier}.ts`, context);
        }
        return nextResolve(specifier, context);
    }
});

const { editorReducer } = await import("./editorReducer.ts");
const { initialState } = await import("./initialState.ts");
const { isProjectDeadlineExemptAction } = await import("./editorActions.ts");
const { createEditorSnapshot, restoreEditorSnapshot } = await import("./EditorHistory.ts");
const { syncEditorFloor } = await import("./editorReducer.ts");
const { canRemoveUnavailableAsset } = await import("../../scene/unavailableAssetRemoval.ts");
const { collectProjectAssetIds } = await import("../../../../shared/projectAssetIds.mjs");
const { getWallPaintSections } = await import("../../../../shared/wallPaintSeparators.ts");

function makeFloor(floorId, wallId, wallHeight) {
    return {
        floorId,
        name: floorId,
        walls: [{ id: wallId }],
        corners: [],
        doors: [],
        furniture: [],
        windows: [],
        openings: [],
        stairs: [],
        stairLandings: [],
        floorFinishes: {},
        wallFinishes: {},
        wallPaintSeparators: {},
        floorPaintSeparators: {},
        wallHeight,
        wallThickness: 0.15,
        snapEnabled: true,
        gridSize: 0.25,
        layoutConfirmed: false,
        archRise: 0.5,
        openingWidth: 1,
        openingHeight: 2,
        blueprint: null
    };
}

function makeState(projectLocked) {
    const firstFloor = makeFloor("floor-1", "saved-wall-1", 3);
    const secondFloor = makeFloor("floor-2", "saved-wall-2", 4);
    return {
        ...initialState,
        projectLocked,
        activeFloorId: firstFloor.floorId,
        floors: [firstFloor, secondFloor],
        walls: [{ id: "current-wall-1" }],
        corners: [],
        doors: [],
        furniture: [],
        windows: [],
        openings: [],
        stairs: [],
        stairLandings: [],
        floorFinishes: {},
        wallFinishes: {},
        wallPaintSeparators: {},
        floorPaintSeparators: {},
        wallHeight: 3
    };
}

test("deadline read-only policy allows floor navigation without allowing edits", () => {
    assert.equal(isProjectDeadlineExemptAction({
        type: "SWITCH_FLOOR",
        payload: "floor-2"
    }), true);
    assert.equal(isProjectDeadlineExemptAction({
        type: "LOAD_PROJECT",
        payload: {}
    }), true);
    assert.equal(isProjectDeadlineExemptAction({
        type: "SET_WALL_HEIGHT",
        payload: 9
    }), false);
});

test("locked projects can switch floors without capturing or changing floor data", () => {
    const state = makeState(true);
    const originalFloors = structuredClone(state.floors);

    const secondFloor = editorReducer(state, {
        type: "SWITCH_FLOOR",
        payload: "floor-2"
    });

    assert.equal(secondFloor.activeFloorId, "floor-2");
    assert.deepEqual(secondFloor.walls, [{ id: "saved-wall-2" }]);
    assert.equal(secondFloor.wallHeight, 4);
    assert.equal(secondFloor.projectLocked, true);
    assert.deepEqual(secondFloor.floors, originalFloors);

    const attemptedEdit = editorReducer(secondFloor, {
        type: "SET_WALL_HEIGHT",
        payload: 9
    });
    assert.equal(attemptedEdit, secondFloor);

    const firstFloor = editorReducer(secondFloor, {
        type: "SWITCH_FLOOR",
        payload: "floor-1"
    });
    assert.deepEqual(firstFloor.walls, [{ id: "saved-wall-1" }]);
    assert.deepEqual(firstFloor.floors, originalFloors);
});

test("unlocked floor switching preserves active floor edits in its floor data", () => {
    const state = makeState(false);

    const secondFloor = editorReducer(state, {
        type: "SWITCH_FLOOR",
        payload: "floor-2"
    });

    assert.equal(secondFloor.activeFloorId, "floor-2");
    assert.deepEqual(secondFloor.walls, [{ id: "saved-wall-2" }]);
    assert.deepEqual(secondFloor.floors[0].walls, [{ id: "current-wall-1" }]);
});

test("admin-managed discontinued removal clears furniture and finish assignments", () => {
    const floor = makeFloor("floor-1", "wall-1", 3);
    floor.furniture = [{ id: "chair-placement", assetId: "chair-1" }];
    floor.floorFinishes = { kitchen: "tile-1" };
    floor.wallFinishes = { room: { wall: "paint-1", otherWall: "paint-2" } };
    floor.wallPaintSeparators = {
        face: {
            separators: [],
            sectionMaterials: { first: "paint-1", second: "paint-2" }
        }
    };
    floor.floorPaintSeparators = {
        face: {
            separators: [],
            sectionMaterials: { first: "tile-1", second: "tile-2" }
        }
    };
    const state = {
        ...makeState(false),
        workflowType: "admin-managed",
        activeFloorId: "floor-1",
        floors: [floor],
        furniture: floor.furniture,
        floorFinishes: floor.floorFinishes,
        wallFinishes: floor.wallFinishes,
        wallPaintSeparators: floor.wallPaintSeparators,
        floorPaintSeparators: floor.floorPaintSeparators,
        selectedFurnitureId: "chair-placement",
        movingFurnitureId: "chair-placement"
    };

    const removedFurniture = editorReducer(state, {
        type: "REMOVE_DISCONTINUED_ASSET",
        payload: { assetId: "chair-1" }
    });
    const removedTile = editorReducer(removedFurniture, {
        type: "REMOVE_DISCONTINUED_ASSET",
        payload: { assetId: "tile-1" }
    });
    const next = editorReducer(removedTile, {
        type: "REMOVE_DISCONTINUED_ASSET",
        payload: { assetId: "paint-1" }
    });

    assert.deepEqual(next.furniture, []);
    assert.deepEqual(next.floorFinishes, {});
    assert.deepEqual(next.wallFinishes, {
        room: { otherWall: "paint-2" }
    });
    assert.deepEqual(next.wallPaintSeparators.face.sectionMaterials, {
        second: "paint-2"
    });
    assert.deepEqual(next.floorPaintSeparators.face.sectionMaterials, {
        second: "tile-2"
    });
    assert.deepEqual(next.floors[0].furniture, []);
    assert.deepEqual(next.floors[0].floorFinishes, {});
    assert.equal(next.selectedFurnitureId, null);
    assert.equal(next.movingFurnitureId, null);
});

test("discontinued removal does not change legacy editor state", () => {
    const state = {
        ...makeState(false),
        workflowType: "legacy",
        furniture: [{ id: "chair-placement", assetId: "chair-1" }]
    };
    assert.equal(editorReducer(state, {
        type: "REMOVE_DISCONTINUED_ASSET",
        payload: { assetId: "chair-1" }
    }), state);
});

test("unavailable-item X is limited to editable admin-managed live views with a removal action", () => {
    const permission = {
        workflowType: "admin-managed",
        hasRemoveAction: true,
        viewOnly: false,
        projectLocked: false,
        walkthroughMode: false,
        assetResolutionMode: "live"
    };

    assert.equal(canRemoveUnavailableAsset(permission), true);
    assert.equal(canRemoveUnavailableAsset({
        ...permission,
        hasRemoveAction: false
    }), false);
    assert.equal(canRemoveUnavailableAsset({
        ...permission,
        workflowType: "legacy"
    }), false);
    assert.equal(canRemoveUnavailableAsset({
        ...permission,
        viewOnly: true
    }), false);
    assert.equal(canRemoveUnavailableAsset({
        ...permission,
        projectLocked: true
    }), false);
    assert.equal(canRemoveUnavailableAsset({
        ...permission,
        walkthroughMode: true
    }), false);
    assert.equal(canRemoveUnavailableAsset({
        ...permission,
        assetResolutionMode: "submitted"
    }), false);
    assert.equal(canRemoveUnavailableAsset({
        ...permission,
        assetResolutionMode: "approved"
    }), false);
});

test("targeted furniture removal preserves matching placements and restores in one editor snapshot", () => {
    const firstFloor = makeFloor("floor-1", "wall-1", 3);
    const secondFloor = makeFloor("floor-2", "wall-2", 3);
    const itemToRemove = { id: "chair-placement-1", assetId: "chair-1" };
    const sameAssetPlacement = { id: "chair-placement-2", assetId: "chair-1" };
    const otherFloorPlacement = { id: "chair-placement-3", assetId: "chair-1" };
    const otherAssetPlacement = { id: "table-placement", assetId: "table-1" };
    firstFloor.furniture = [
        itemToRemove,
        sameAssetPlacement,
        otherAssetPlacement
    ];
    secondFloor.furniture = [otherFloorPlacement];
    const state = {
        ...makeState(false),
        workflowType: "admin-managed",
        activeFloorId: "floor-1",
        floors: [firstFloor, secondFloor],
        furniture: firstFloor.furniture,
        selectedFurnitureId: itemToRemove.id,
        movingFurnitureId: itemToRemove.id
    };
    const before = createEditorSnapshot(state);

    const next = editorReducer(state, {
        type: "REMOVE_DISCONTINUED_ASSET",
        payload: {
            assetId: "chair-1",
            target: {
                kind: "furniture",
                floorId: "floor-1",
                itemId: itemToRemove.id
            }
        }
    });

    assert.deepEqual(next.furniture, [sameAssetPlacement, otherAssetPlacement]);
    assert.deepEqual(next.floors[0].furniture, next.furniture);
    assert.deepEqual(next.floors[1].furniture, [otherFloorPlacement]);
    assert.equal(next.selectedFurnitureId, null);
    assert.equal(next.movingFurnitureId, null);
    assert.ok(collectProjectAssetIds(next).includes("chair-1"));

    const undone = syncEditorFloor(restoreEditorSnapshot(next, before));
    assert.deepEqual(undone.furniture, state.furniture);
    assert.deepEqual(undone.floors[0].furniture, state.furniture);
    assert.deepEqual(undone.floors[1].furniture, [otherFloorPlacement]);
});

test("targeted finish removal clears only its surface and keeps the banner asset until the last assignment", () => {
    const floor = makeFloor("floor-1", "wall-1", 3);
    floor.floorFinishes = {
        kitchen: "tile-1",
        bathroom: "tile-1"
    };
    floor.floorPaintSeparators = {
        kitchen: {
            separators: [],
            sectionMaterials: {
                first: "tile-1",
                second: "tile-1"
            }
        }
    };
    floor.wallFinishes = {
        room: {
            "wall-1::side:1": "paint-1",
            "wall-1::side:-1": "paint-1"
        }
    };
    floor.wallPaintSeparators = {
        "wall-1::side:1": {
            separators: [],
            sectionMaterials: {
                first: "paint-1",
                second: "paint-1"
            }
        }
    };
    const state = {
        ...makeState(false),
        workflowType: "admin-managed",
        activeFloorId: "floor-1",
        floors: [floor],
        floorFinishes: floor.floorFinishes,
        floorPaintSeparators: floor.floorPaintSeparators,
        wallFinishes: floor.wallFinishes,
        wallPaintSeparators: floor.wallPaintSeparators
    };

    const floorFinishRemoved = editorReducer(state, {
        type: "REMOVE_DISCONTINUED_ASSET",
        payload: {
            assetId: "tile-1",
            target: {
                kind: "floor-finish",
                floorId: "floor-1",
                regionId: "kitchen"
            }
        }
    });
    assert.deepEqual(floorFinishRemoved.floorFinishes, {
        bathroom: "tile-1"
    });
    assert.ok(collectProjectAssetIds(floorFinishRemoved).includes("tile-1"));

    const floorSectionRemoved = editorReducer(floorFinishRemoved, {
        type: "REMOVE_DISCONTINUED_ASSET",
        payload: {
            assetId: "tile-1",
            target: {
                kind: "floor-section-finish",
                floorId: "floor-1",
                regionId: "kitchen",
                sectionId: "first"
            }
        }
    });
    assert.deepEqual(
        floorSectionRemoved.floorPaintSeparators.kitchen.sectionMaterials,
        { second: "tile-1" }
    );

    const wallFinishRemoved = editorReducer(floorSectionRemoved, {
        type: "REMOVE_DISCONTINUED_ASSET",
        payload: {
            assetId: "paint-1",
            target: {
                kind: "wall-finish",
                floorId: "floor-1",
                regionId: "room",
                wallId: "wall-1",
                side: 1
            }
        }
    });
    assert.deepEqual(wallFinishRemoved.wallFinishes.room, {
        "wall-1::side:-1": "paint-1"
    });

    const wallSectionRemoved = editorReducer(wallFinishRemoved, {
        type: "REMOVE_DISCONTINUED_ASSET",
        payload: {
            assetId: "paint-1",
            target: {
                kind: "wall-section-finish",
                floorId: "floor-1",
                wallId: "wall-1",
                side: 1,
                sectionId: "first"
            }
        }
    });
    assert.deepEqual(
        wallSectionRemoved.wallPaintSeparators["wall-1::side:1"].sectionMaterials,
        { second: "paint-1" }
    );
    assert.ok(collectProjectAssetIds(wallSectionRemoved).includes("tile-1"));
    assert.ok(collectProjectAssetIds(wallSectionRemoved).includes("paint-1"));

    const allRemoved = editorReducer(wallSectionRemoved, {
        type: "REMOVE_DISCONTINUED_ASSET",
        payload: { assetId: "tile-1" }
    });
    assert.ok(!collectProjectAssetIds(allRemoved).includes("tile-1"));
    assert.ok(collectProjectAssetIds(allRemoved).includes("paint-1"));
});

test("removing one inherited wall section preserves its sibling finish assignment", () => {
    const floor = makeFloor("floor-1", "wall-1", 3);
    const face = {
        separators: [{
            id: "split",
            orientation: "vertical",
            position: 0.5
        }],
        sectionMaterials: {}
    };
    const [targetSection, remainingSection] = getWallPaintSections(face);
    floor.wallFinishes = {
        room: { "wall-1::side:1": "paint-1" }
    };
    floor.wallPaintSeparators = {
        "wall-1::side:1": face
    };
    const state = {
        ...makeState(false),
        workflowType: "admin-managed",
        activeFloorId: "floor-1",
        floors: [floor],
        wallFinishes: floor.wallFinishes,
        wallPaintSeparators: floor.wallPaintSeparators
    };

    const next = editorReducer(state, {
        type: "REMOVE_DISCONTINUED_ASSET",
        payload: {
            assetId: "paint-1",
            target: {
                kind: "wall-section-finish",
                floorId: "floor-1",
                wallId: "wall-1",
                side: 1,
                sectionId: targetSection.id,
                baseRegionId: "room"
            }
        }
    });

    assert.deepEqual(next.wallFinishes, {});
    assert.equal(
        next.wallPaintSeparators["wall-1::side:1"].sectionMaterials[targetSection.id],
        undefined
    );
    assert.equal(
        next.wallPaintSeparators["wall-1::side:1"].sectionMaterials[remainingSection.id],
        "paint-1"
    );
    assert.ok(collectProjectAssetIds(next).includes("paint-1"));
});

test("project asset collection includes floor and wall section finish assignments", () => {
    const project = {
        floorPaintSeparators: {
            region: {
                separators: [],
                sectionMaterials: { floorSection: "floor-finish" }
            }
        },
        wallPaintSeparators: {
            "wall-1::side:1": {
                separators: [],
                sectionMaterials: { wallSection: "wall-finish" }
            }
        }
    };

    assert.deepEqual(
        collectProjectAssetIds(project).sort(),
        ["floor-finish", "wall-finish"]
    );
});
