import assert from "node:assert/strict";
import test from "node:test";

import { backfillSubmissionAssetSnapshots } from "./submission-asset-snapshot-backfill.js";

const ownerId = "client-1";
const projectId = "PRJ-001";
const submissionId = "submission-1";
const submissionPath =
  `projects/${ownerId}/${projectId}/submissions/${submissionId}.json`;
const structurePath =
  `projects/${ownerId}/${projectId}/published-r1-123e4567-e89b-42d3-a456-426614174000.json`;

function createDb({
  submissions,
  projects,
  assets,
  activities = [],
}) {
  function getRecords(name) {
    if (name === "projectSubmissions") return submissions;
    if (name === "projects") return projects;
    if (name === "assets") return assets;
    return new Map();
  }

  function documentReference(name, id) {
    return {
      collectionName: name,
      id,
      async get() {
        const data = getRecords(name).get(id);
        return { exists: data !== undefined, data: () => data };
      },
    };
  }

  return {
    collection(name) {
      return {
        doc(id) {
          return documentReference(name, id);
        },
        where(field, operator, value) {
          assert.equal(name, "projectActivity");
          assert.equal(field, "projectId");
          assert.equal(operator, "==");
          return {
            async get() {
              const docs = activities
                .filter(activity => activity.projectId === value)
                .map((activity, index) => ({
                  id: `activity-${index}`,
                  data: () => activity,
                }));
              return { docs };
            },
          };
        },
        async get() {
          assert.equal(name, "projectSubmissions");
          const docs = [...submissions.entries()].map(([id, data]) => ({
            id,
            data: () => data,
          }));
          return { docs, size: docs.length };
        },
      };
    },
    async runTransaction(callback) {
      return callback({
        get: reference => reference.get(),
        update(reference, update) {
          const records = getRecords(reference.collectionName);
          records.set(reference.id, {
            ...records.get(reference.id),
            ...update,
          });
        },
      });
    },
  };
}

function createStorage(objects, createdAt = new Map()) {
  const copied = [];
  return {
    objects,
    copied,
    file(storagePath) {
      return {
        name: storagePath,
        async download() {
          const contents = objects.get(storagePath);
          if (!contents) throw new Error(`Missing object: ${storagePath}`);
          return [Buffer.from(contents)];
        },
        async getMetadata() {
          if (!objects.has(storagePath)) throw new Error(`Missing object: ${storagePath}`);
          return [{ timeCreated: createdAt.get(storagePath) }];
        },
        async exists() {
          return [objects.has(storagePath)];
        },
        async copy(destination) {
          const contents = objects.get(storagePath);
          if (!contents) throw new Error(`Missing object: ${storagePath}`);
          objects.set(destination.path, Buffer.from(contents));
          copied.push([storagePath, destination.path]);
        },
        async save(contents) {
          objects.set(storagePath, Buffer.from(contents));
        },
        async delete() {
          objects.delete(storagePath);
        },
      };
    },
    async getFiles({ prefix }) {
      return [[...objects.keys()]
        .filter(name => name.startsWith(prefix))
        .map(name => ({ name }))];
    },
  };
}

function createSubmission(overrides = {}) {
  return {
    projectId,
    ownerId,
    submissionId,
    snapshotType: "submission",
    snapshotPath: submissionPath,
    submittedAt: new Date("2026-01-15T00:00:00Z"),
    structurePath,
    structureRevision: 1,
    ...overrides,
  };
}

function createFixture({
  submission = createSubmission(),
  structure = {
    projectId,
    ownerId,
    structuralRevision: 1,
    publishedStructuralRevision: 1,
    doors: [{ assetId: "door-1" }],
  },
  interior = {
    projectId,
    ownerId,
    furniture: [{ assetId: "chair-1", name: "Dining Chair" }],
  },
  project = {
    projectId,
    ownerId,
    projectName: "Sample Project",
    publishedStructuralRevision: 1,
    jsonPath: structurePath,
  },
  assets = new Map([
    ["door-1", { name: "Entry Door" }],
    ["chair-1", { name: "Dining Chair" }],
  ]),
  activities = [],
  historicalStructures = [],
} = {}) {
  const submissions = new Map([[submissionId, submission]]);
  const projects = new Map([[projectId, project]]);
  const objects = new Map([
    [submissionPath, Buffer.from(JSON.stringify(interior))],
    [structurePath, Buffer.from(JSON.stringify(structure))],
    ...historicalStructures.map(item => [
      item.path,
      Buffer.from(JSON.stringify(item.data)),
    ]),
  ]);
  const createdAt = new Map(
    historicalStructures.map(item => [item.path, item.createdAt]),
  );
  return {
    submissions,
    objects,
    storage: createStorage(objects, createdAt),
    db: createDb({ submissions, projects, assets, activities }),
  };
}

test("dry run counts missing manifests without writing or changing submission JSON", async () => {
  const fixture = createFixture();
  const submissionBefore = Buffer.from(fixture.objects.get(submissionPath));

  const result = await backfillSubmissionAssetSnapshots({
    db: fixture.db,
    storage: fixture.storage,
  });

  assert.equal(result.submissionsScanned, 1);
  assert.equal(result.snapshotsCreated, 0);
  assert.equal(result.snapshotsWouldCreate, 1);
  assert.equal(result.skipped, 0);
  assert.equal(fixture.storage.copied.length, 0);
  assert.equal(
    fixture.objects.has(
      `projects/${ownerId}/${projectId}/submissions/${submissionId}.assets.json`,
    ),
    false,
  );
  assert.deepEqual(fixture.objects.get(submissionPath), submissionBefore);
});

test("apply reuses the submission snapshot helper and skips after manifest is recorded", async () => {
  const fixture = createFixture();
  const submissionBefore = Buffer.from(fixture.objects.get(submissionPath));
  const options = { db: fixture.db, storage: fixture.storage, apply: true };

  const firstResult = await backfillSubmissionAssetSnapshots(options);
  const manifestPath =
    `projects/${ownerId}/${projectId}/submissions/${submissionId}.assets.json`;
  assert.equal(firstResult.snapshotsCreated, 1);
  assert.equal(fixture.submissions.get(submissionId).assetManifestPath, manifestPath);
  assert.equal(fixture.submissions.get(submissionId).structurePath, structurePath);
  assert.equal(fixture.submissions.get(submissionId).structureRevision, 1);
  assert.deepEqual(fixture.objects.get(submissionPath), submissionBefore);
  assert.equal(fixture.objects.has(manifestPath), true);

  const secondResult = await backfillSubmissionAssetSnapshots(options);
  assert.equal(secondResult.snapshotsCreated, 0);
  assert.equal(secondResult.skipped, 1);
  assert.equal(fixture.storage.copied.length, 0);
});

test("reports every missing asset with its project and available name", async () => {
  const fixture = createFixture({
    assets: new Map([["door-1", { name: "Entry Door" }]]),
    interior: {
      projectId,
      ownerId,
      furniture: [
        { assetId: "missing-chair", name: "Old Dining Chair" },
        { assetId: "missing-table", name: "Old Table" },
      ],
    },
    structure: {
      projectId,
      ownerId,
      structuralRevision: 1,
      publishedStructuralRevision: 1,
      doors: [{ assetId: "door-1" }],
    },
  });

  const result = await backfillSubmissionAssetSnapshots({
    db: fixture.db,
    storage: fixture.storage,
    apply: true,
  });

  assert.equal(result.snapshotsCreated, 1);
  assert.equal(result.skipped, 0);
  assert.deepEqual(result.unrecoverable, [{
    submissionId,
    projectId,
    projectName: "Sample Project",
    missingAssets: [
      { assetId: "missing-chair", name: "Old Dining Chair" },
      { assetId: "missing-table", name: "Old Table" },
    ],
  }]);
  const manifest = JSON.parse(fixture.objects.get(
    `projects/${ownerId}/${projectId}/submissions/${submissionId}.assets.json`,
  ).toString("utf8"));
  assert.deepEqual(manifest.assets.map(asset => asset.assetId), ["door-1"]);
});

test("historical submissions use the published revision active at submission time", async () => {
  const oldStructurePath =
    `projects/${ownerId}/${projectId}/published-r1-123e4567-e89b-42d3-a456-426614174001.json`;
  const newStructurePath =
    `projects/${ownerId}/${projectId}/published-r2-123e4567-e89b-42d3-a456-426614174002.json`;
  const submittedAt = new Date("2026-01-15T00:00:00Z");
  const fixture = createFixture({
    submission: createSubmission({
      structurePath: undefined,
      structureRevision: undefined,
    }),
    structure: {
      projectId,
      ownerId,
      structuralRevision: 2,
      publishedStructuralRevision: 2,
      doors: [{ assetId: "new-door" }],
    },
    project: {
      projectId,
      ownerId,
      projectName: "Sample Project",
      publishedStructuralRevision: 2,
      jsonPath: newStructurePath,
    },
    assets: new Map([
      ["old-door", { name: "Old Door" }],
      ["new-door", { name: "New Door" }],
      ["chair-1", { name: "Dining Chair" }],
    ]),
    activities: [
      {
        projectId,
        action: "floor-plan-published",
        newValue: { structuralRevision: 1 },
        createdAt: new Date("2026-01-01T00:00:00Z"),
      },
      {
        projectId,
        action: "floor-plan-updated",
        newValue: { structuralRevision: 2 },
        createdAt: new Date("2026-01-20T00:00:00Z"),
      },
    ],
    historicalStructures: [{
      path: oldStructurePath,
      createdAt: new Date("2026-01-01T00:00:00Z"),
      data: {
        projectId,
        ownerId,
        structuralRevision: 1,
        publishedStructuralRevision: 1,
        doors: [{ assetId: "old-door" }],
      },
    }, {
      path: newStructurePath,
      createdAt: new Date("2026-01-20T00:00:00Z"),
      data: {
        projectId,
        ownerId,
        structuralRevision: 2,
        publishedStructuralRevision: 2,
        doors: [{ assetId: "new-door" }],
      },
    }],
  });
  fixture.submissions.get(submissionId).submittedAt = submittedAt;

  const result = await backfillSubmissionAssetSnapshots({
    db: fixture.db,
    storage: fixture.storage,
    apply: true,
  });

  assert.equal(result.snapshotsCreated, 1);
  const manifest = JSON.parse(fixture.objects.get(
    `projects/${ownerId}/${projectId}/submissions/${submissionId}.assets.json`,
  ).toString("utf8"));
  assert.deepEqual(
    manifest.assets.map(asset => asset.assetId).sort(),
    ["chair-1", "old-door"],
  );
});
