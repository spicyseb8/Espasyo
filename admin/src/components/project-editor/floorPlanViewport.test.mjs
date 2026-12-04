import assert from "node:assert/strict";
import test from "node:test";
import {
    getDraftGridBounds,
    getWallMovementError,
    screenToleranceInWorld,
    screenToWorld,
    worldToScreen,
    zoomViewportAtPoint
} from "./floorPlanViewport.ts";

test("world and screen coordinates round-trip with the XZ plan convention", () => {
    const viewport = { x: 3.5, z: -2, scale: 80 };
    const point = { x: -1.25, z: 4.75 };
    const screen = worldToScreen(point, viewport, 1200, 800);

    assert.deepEqual(screenToWorld(screen, viewport, 1200, 800), point);
});

test("zooming around a screen point keeps its world coordinate fixed", () => {
    const viewport = { x: 4, z: 2, scale: 60 };
    const pointer = { x: 210, y: 430 };
    const before = screenToWorld(pointer, viewport, 900, 600);
    const zoomed = zoomViewportAtPoint(viewport, pointer, 900, 600, 96);

    assert.deepEqual(screenToWorld(pointer, zoomed, 900, 600), before);
    assert.equal(zoomed.scale, 96);
});

test("panning translates world coordinates without changing their scale", () => {
    const viewport = { x: 1, z: 2, scale: 50 };
    const point = { x: 3, z: -1 };
    const before = worldToScreen(point, viewport, 800, 600);
    const after = worldToScreen(point, { ...viewport, x: 2, z: 0 }, 800, 600);

    assert.deepEqual(after, { x: before.x - 50, y: before.y - 100 });
});

test("draft grid origins stay anchored to world-coordinate multiples while panning and zooming", () => {
    const first = getDraftGridBounds(
        { x: -0.37, z: 1.12, scale: 64 },
        1200,
        800,
        0.25,
        1
    );
    const second = getDraftGridBounds(
        { x: -0.2, z: 1.3, scale: 80 },
        1200,
        800,
        0.25,
        1
    );

    assert.equal(first.minorOriginX / 0.25, Math.round(first.minorOriginX / 0.25));
    assert.equal(first.minorOriginZ / 0.25, Math.round(first.minorOriginZ / 0.25));
    assert.equal(first.majorOriginX, Math.floor(first.majorOriginX));
    assert.equal(first.majorOriginZ, Math.floor(first.majorOriginZ));
    assert.equal(second.minorOriginX / 0.25, Math.round(second.minorOriginX / 0.25));
    assert.equal(second.minorOriginZ / 0.25, Math.round(second.minorOriginZ / 0.25));
    assert.ok(first.width > 0);
    assert.ok(first.height > 0);
});

test("draft snap tolerance remains ten screen pixels at different zoom levels", () => {
    for (const scale of [12, 64, 240]) {
        assert.equal(screenToleranceInWorld(10, scale) * scale, 10);
    }
});

test("wall move validation rejects new crossings and zero-length walls", () => {
    const base = [
        { id: "a", start: { id: "a1", position: { x: 0, y: 0, z: 0 } }, end: { id: "a2", position: { x: 2, y: 0, z: 0 } } },
        { id: "b", start: { id: "b1", position: { x: 3, y: 0, z: -1 } }, end: { id: "b2", position: { x: 3, y: 0, z: 1 } } }
    ];
    const crossing = [
        base[0],
        { ...base[1], start: { ...base[1].start, position: { x: 1, y: 0, z: -1 } }, end: { ...base[1].end, position: { x: 1, y: 0, z: 1 } } }
    ];
    assert.match(getWallMovementError(base, crossing), /intersection or overlap/);

    const short = [
        { ...base[0], end: { ...base[0].end, position: { x: 0.0005, y: 0, z: 0 } } },
        base[1]
    ];
    assert.match(getWallMovementError(base, short), /longer than 1 mm/);
});
