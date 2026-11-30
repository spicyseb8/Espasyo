import assert from "node:assert/strict";
import test from "node:test";

import {
  findExistingSubmission,
  withSubmissionAssetSnapshot,
} from "./submission-asset-snapshot.js";

const ownerId = "client-1";
const projectId = "PRJ-001";
const bucketName = "test-bucket";
const submissionRoot = `projects/${ownerId}/${projectId}/submissions`;

function createDb(assets, submissions = new Map()) {
  return {
    collection(name) {
      return {
        doc(id) {
          return {
            async get() {
              const records = name === "assets" ? assets : submissions;
              const data = records.get(id);
              return {
                exists: data !== undefined,
                data: () => data,
              };
            },
          };
        },
      };
    },
  };
}

function createStorage(sourcePaths) {
  const objects = new Map(sourcePaths.map(storagePath => [
    storagePath,
    Buffer.from(`source:${storagePath}`),
  ]));
  const copied = [];

  return {
    name: bucketName,
    objects,
    copied,
    file(storagePath) {
      return {
        path: storagePath,
        async copy(destination) {
          const contents = objects.get(storagePath);
          if (!contents) throw new Error("No such object");
          objects.set(destination.path, Buffer.from(contents));
          copied.push([storagePath, destination.path]);
        },
        async save(contents) {
          objects.set(storagePath, Buffer.from(contents));
        },
        async delete({ ignoreNotFound } = {}) {
          if (!objects.has(storagePath) && !ignoreNotFound) {
            throw new Error("No such object");
          }
          objects.delete(storagePath);
        },
      };
    },
  };
}

const assetDocs = new Map([
  ["chair-1", {
    id: "chair-1",
    name: "Dining Chair",
    asset_type: "furniture",
    category: "chairs",
    price: 250,
    storage_path: "assets/furniture/chairs/chair-1/model.glb",
    model_path: "assets/furniture/chairs/chair-1/model.glb",
    thumbnail_path: "assets/furniture/chairs/chair-1/preview.png",
    placement_surface: "floor",
    depth_offset: 0,
    snap_targets: ["wall", "furniture"],
    rotation_offset_y: 1.57,
  }],
  ["floor-1", {
    id: "floor-1",
    name: "Oak Tile",
    asset_type: "floor",
    category: "tiles",
    pricePerPiece: 24,
    length: 0.6,
    width: 0.3,
    floorPattern: "brick-bond",
    shareWithWalls: true,
    diffuse_path: "assets/floors/tiles/floor-1/diffuse.png",
    base_color_path: "assets/floors/tiles/floor-1/diffuse.png",
    roughness: 0.7,
    metalness: 0,
  }],
  ["wall-1", {
    id: "wall-1",
    name: "Warm White",
    asset_type: "wall",
    category: "paint",
    color: "#f5f0e8",
    roughness: 0.8,
    metalness: 0,
  }],
  ["door-1", {
    id: "door-1",
    name: "Interior Door",
    asset_type: "furniture",
    category: "doors",
    model_path: "assets/furniture/doors/door-1/model.glb",
  }],
  ["window-1", {
    id: "window-1",
    name: "Window",
    asset_type: "furniture",
    category: "windows",
    model_path: "assets/furniture/windows/window-1/model.glb",
  }],
]);

const sourcePaths = [
  "assets/furniture/chairs/chair-1/model.glb",
  "assets/furniture/chairs/chair-1/preview.png",
  "assets/floors/tiles/floor-1/diffuse.png",
  "assets/furniture/doors/door-1/model.glb",
  "assets/furniture/windows/window-1/model.glb",
];

const interiorData = {
  projectId,
  ownerId,
  furniture: [{ id: "placed-chair", assetId: "chair-1" }],
  floorFinishes: { room: "floor-1" },
  wallFinishes: { room: { "wall-1": "wall-1" } },
  floors: [{
    furniture: [{ id: "placed-chair-2", assetId: "chair-1" }],
    floorFinishes: { room: "floor-1" },
    wallFinishes: { room: { wall: "wall-1" } },
  }],
};

const structureData = {
  projectId,
  ownerId,
  floors: [{
    structure: {
      doors: [{ id: "placed-door", assetId: "door-1" }],
      windows: [{ id: "placed-window", assetId: "window-1" }],
    },
  }],
};

test("writes a complete deduplicated asset manifest with copied paths", async () => {
  const storage = createStorage(sourcePaths);
  let committedManifestPath = "";

  await withSubmissionAssetSnapshot({
    db: createDb(assetDocs),
    storage,
    ownerId,
    projectId,
    submissionId: "submission-1",
    interiorData,
    structureData,
  }, async manifestPath => {
    committedManifestPath = manifestPath;
  });

  assert.equal(
    committedManifestPath,
    `${submissionRoot}/submission-1.assets.json`,
  );
  assert.equal(storage.copied.length, sourcePaths.length);

  const manifest = JSON.parse(storage.objects.get(committedManifestPath).toString("utf8"));
  assert.deepEqual(
    manifest.assets.map(asset => asset.assetId).sort(),
    ["chair-1", "door-1", "floor-1", "wall-1", "window-1"],
  );
  const chair = manifest.assets.find(asset => asset.assetId === "chair-1");
  assert.equal(chair.name, "Dining Chair");
  assert.equal(chair.price, 250);
  assert.deepEqual(chair.snap_targets, ["wall", "furniture"]);
  assert.match(chair.model_path, new RegExp(`^${submissionRoot}/submission-1/assets/chair-1/`));
  assert.equal(chair.model_path, chair.storage_path);
  assert.match(chair.snapshotStoragePaths.thumbnail_path, /^projects\/.*\/assets\/chair-1\//);

  const floor = manifest.assets.find(asset => asset.assetId === "floor-1");
  assert.equal(floor.pricePerPiece, 24);
  assert.equal(floor.length, 0.6);
  assert.equal(floor.diffuse_path, floor.base_color_path);
  assert.equal(
    storage.copied.filter(([source]) => source.endsWith("diffuse.png")).length,
    1,
  );
});

test("submitted snapshot keeps its copied model after the catalog record is deleted", async () => {
  const assets = new Map(assetDocs);
  const storage = createStorage(sourcePaths);
  const submissionId = "submission-after-delete";
  const manifestPath = `${submissionRoot}/${submissionId}.assets.json`;

  await withSubmissionAssetSnapshot({
    db: createDb(assets),
    storage,
    ownerId,
    projectId,
    submissionId,
    interiorData,
    structureData,
  }, async () => undefined);

  assets.delete("chair-1");
  const manifest = JSON.parse(storage.objects.get(manifestPath).toString("utf8"));
  const chair = manifest.assets.find(asset => asset.assetId === "chair-1");
  assert.equal(assets.has("chair-1"), false);
  assert.equal(storage.objects.has(chair.model_path), true);
  assert.equal(chair.model_path, chair.snapshotStoragePaths.model_path);
});

test("a missing asset fails before submission commit and removes partial copies", async () => {
  const storage = createStorage(sourcePaths);
  const submissions = new Map();
  let commitCalled = false;

  await assert.rejects(
    withSubmissionAssetSnapshot({
      db: createDb(assetDocs, submissions),
      storage,
      ownerId,
      projectId,
      submissionId: "submission-missing",
      interiorData: {
        ...interiorData,
        furniture: [
          ...interiorData.furniture,
          { id: "missing-placement", assetId: "missing-asset" },
        ],
      },
      structureData,
    }, async manifestPath => {
      commitCalled = true;
      submissions.set("submission-missing", { assetManifestPath: manifestPath });
    }),
    /These design assets are no longer available:.*missing-asset.*Replace or remove them before submitting/,
  );

  assert.equal(commitCalled, false);
  assert.equal(submissions.size, 0);
  assert.equal(
    [...storage.objects.keys()].some(path => path.startsWith(`${submissionRoot}/submission-missing/`)),
    false,
  );
});

test("a Storage copy failure names the asset and removes earlier copies", async () => {
  const storage = createStorage(sourcePaths.filter(path => !path.endsWith("preview.png")));

  await assert.rejects(
    withSubmissionAssetSnapshot({
      db: createDb(assetDocs),
      storage,
      ownerId,
      projectId,
      submissionId: "submission-copy-failure",
      interiorData,
      structureData,
    }, async () => {
      assert.fail("Submission must not commit when an asset copy fails.");
    }),
    /Dining Chair.*thumbnail_path.*Replace this asset/,
  );

  assert.equal(
    [...storage.objects.keys()].some(path => path.startsWith(`${submissionRoot}/submission-copy-failure/`)),
    false,
  );
});

test("resubmissions create fresh snapshots without deleting the previous one", async () => {
  const storage = createStorage(sourcePaths);
  const snapshots = [];

  for (const submissionId of ["submission-first", "submission-second"]) {
    await withSubmissionAssetSnapshot({
      db: createDb(assetDocs),
      storage,
      ownerId,
      projectId,
      submissionId,
      interiorData,
      structureData,
    }, async manifestPath => {
      snapshots.push(manifestPath);
    });
  }

  assert.equal(snapshots.length, 2);
  assert.notEqual(snapshots[0], snapshots[1]);
  for (const manifestPath of snapshots) {
    assert.equal(storage.objects.has(manifestPath), true);
  }
  assert.equal(
    [...storage.objects.keys()].filter(path =>
      path.startsWith(`${submissionRoot}/submission-first/assets/`),
    ).length,
    sourcePaths.length,
  );
  assert.equal(
    [...storage.objects.keys()].filter(path =>
      path.startsWith(`${submissionRoot}/submission-second/assets/`),
    ).length,
    sourcePaths.length,
  );
});

test("same-version retries resolve to the existing complete submission", async () => {
  const versionId = "version-1";
  const submissionId = "submission-existing";
  const existingProject = {
    projectStatus: "approved",
    currentDesignVersionId: versionId,
    submittedSubmissionId: submissionId,
    submittedVersionId: versionId,
    submittedVersionNumber: 4,
  };
  const submissions = new Map([[submissionId, {
    projectId,
    ownerId,
    snapshotType: "submission",
    versionId,
    versionNumber: 4,
    snapshotPath: `${submissionRoot}/${submissionId}.json`,
    assetManifestPath: `${submissionRoot}/${submissionId}.assets.json`,
  }]]);

  const existing = await findExistingSubmission(
    createDb(new Map(), submissions),
    projectId,
    ownerId,
    existingProject,
    versionId,
  );

  assert.deepEqual(existing, {
    submissionId,
    versionId,
    versionNumber: 4,
  });
  assert.equal(
    await findExistingSubmission(
      createDb(new Map(), submissions),
      projectId,
      ownerId,
      existingProject,
      "different-version",
    ),
    null,
  );
});
