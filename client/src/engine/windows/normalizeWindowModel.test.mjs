import assert from "node:assert/strict";
import test from "node:test";
import {
    BoxGeometry,
    Group,
    Mesh,
    MeshStandardMaterial
} from "three";
import { normalizeWindowModel } from "./normalizeWindowModel.ts";

test("normalizeWindowModel fits a window to its saved opening dimensions", () => {
    const source = new Group();
    source.add(new Mesh(
        new BoxGeometry(2, 1, 0.5),
        new MeshStandardMaterial()
    ));

    const targetDimensions = {
        width: 1.2,
        height: 1.5,
        depth: 0.18
    };
    const normalized = normalizeWindowModel(
        source,
        { scale: 0.6 },
        targetDimensions
    );

    assert.ok(Math.abs(normalized.bounds.width - targetDimensions.width) < 1e-10);
    assert.ok(Math.abs(normalized.bounds.height - targetDimensions.height) < 1e-10);
    assert.ok(Math.abs(normalized.bounds.depth - targetDimensions.depth) < 1e-10);
});

test("normalizeWindowModel leaves geometry unfitted when dimensions are absent", () => {
    const source = new Group();
    source.add(new Mesh(
        new BoxGeometry(2, 1, 0.5),
        new MeshStandardMaterial()
    ));

    const normalized = normalizeWindowModel(source, { scale: 1 });

    assert.deepEqual(normalized.bounds, {
        width: 2,
        height: 1,
        depth: 0.5
    });
});
