import assert from "node:assert/strict";
import test from "node:test";

import {
  isSubmissionAssetManifest,
  resolveProjectAsset,
} from "./submissionAssetManifest.ts";

const manifest = {
  schemaVersion: 1,
  projectId: "project-1",
  ownerId: "owner-1",
  submissionId: "submission-1",
  assets: [
    { assetId: "chair", model_path: "projects/owner-1/project-1/submissions/submission-1/assets/chair/model.glb" },
  ],
};

test("submitted and approved projects prefer snapshot assets and fall back only when absent", () => {
  const live = { id: "chair", model: "catalog.glb" };
  assert.deepEqual(
    resolveProjectAsset("chair", "submitted", manifest, live),
    { source: "snapshot", asset: manifest.assets[0] },
  );
  assert.deepEqual(
    resolveProjectAsset("missing-from-manifest", "approved", manifest, live),
    { source: "catalog", asset: live },
  );
});

test("live projects ignore submission assets and missing assets are explicit", () => {
  const live = { id: "chair", model: "catalog.glb" };
  assert.deepEqual(
    resolveProjectAsset("chair", "live", manifest, live),
    { source: "catalog", asset: live },
  );
  assert.deepEqual(
    resolveProjectAsset("chair", "submitted", manifest, undefined),
    { source: "snapshot", asset: manifest.assets[0] },
  );
  assert.deepEqual(
    resolveProjectAsset("gone", "live", manifest, undefined),
    { source: "missing", assetId: "gone" },
  );
});

test("manifest validation binds the snapshot to its project and owner", () => {
  assert.equal(isSubmissionAssetManifest(manifest, "project-1", "owner-1"), true);
  assert.equal(isSubmissionAssetManifest(manifest, "other-project", "owner-1"), false);
  assert.equal(isSubmissionAssetManifest({
    ...manifest,
    assets: [{ assetId: "" }],
  }), false);
});
