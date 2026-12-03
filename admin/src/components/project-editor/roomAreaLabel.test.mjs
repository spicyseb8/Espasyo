import assert from "node:assert/strict";
import test from "node:test";
import { Vector3 } from "three";
import {
    canShowRoomAreaLabel,
    formatAreaSquareMeters,
    getRoomAreaLabelPoint
} from "./roomAreaLabel.ts";

function makeRegion(loops) {
    const boundaryLoops = loops.map(corners => ({
        corners: corners.map(point => new Vector3(point.x, 0, point.z)),
        wallIds: []
    }));
    return {
        corners: boundaryLoops[0].corners,
        boundaryLoops
    };
}

function pointInRing(point, ring) {
    let inside = false;
    for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
        const current = ring[index];
        const prior = ring[previous];
        if ((current.z > point.z) !== (prior.z > point.z) &&
            point.x < (prior.x - current.x) * (point.z - current.z) /
                (prior.z - current.z) + current.x) {
            inside = !inside;
        }
    }
    return inside;
}

test("places area labels inside concave rooms with useful boundary clearance", () => {
    const outer = [
        { x: 0, z: 0 },
        { x: 4, z: 0 },
        { x: 4, z: 1 },
        { x: 1, z: 1 },
        { x: 1, z: 4 },
        { x: 0, z: 4 }
    ];
    const label = getRoomAreaLabelPoint(makeRegion([outer]));

    assert.ok(label);
    assert.equal(pointInRing(label, outer), true);
    assert.ok(label.clearance >= 0.4);
});

test("keeps labels out of holes even when the outer polygon centroid falls inside one", () => {
    const outer = [
        { x: 0, z: 0 },
        { x: 10, z: 0 },
        { x: 10, z: 10 },
        { x: 0, z: 10 }
    ];
    const hole = [
        { x: 4, z: 4 },
        { x: 6, z: 4 },
        { x: 6, z: 6 },
        { x: 4, z: 6 }
    ];
    const label = getRoomAreaLabelPoint(makeRegion([outer, hole]));

    assert.ok(label);
    assert.equal(pointInRing(label, outer), true);
    assert.equal(pointInRing(label, hole), false);
    assert.ok(label.clearance >= 1.9);
});

test("formats finite areas and hides labels that cannot fit", () => {
    assert.equal(formatAreaSquareMeters(12.345), "12.35 m²");
    assert.equal(formatAreaSquareMeters(Number.NaN), null);
    assert.equal(formatAreaSquareMeters(Number.POSITIVE_INFINITY), null);
    assert.equal(formatAreaSquareMeters(-1), null);
    assert.equal(canShowRoomAreaLabel(4, 1, 40), true);
    assert.equal(canShowRoomAreaLabel(4, 0.1, 1), false);
    assert.equal(canShowRoomAreaLabel(Number.NaN, 1, 10), false);
});

test("returns no label point for degenerate and non-finite room boundaries", () => {
    assert.equal(getRoomAreaLabelPoint(makeRegion([[
        { x: 0, z: 0 },
        { x: 1, z: 0 },
        { x: 2, z: 0 }
    ]])), null);
    assert.equal(getRoomAreaLabelPoint(makeRegion([[
        { x: 0, z: 0 },
        { x: Number.NaN, z: 0 },
        { x: 0, z: 1 }
    ]])), null);
});
