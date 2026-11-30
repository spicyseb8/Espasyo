import assert from "node:assert/strict";
import test from "node:test";

import { backfillProjectAssetIndexes } from "./project-asset-index-backfill.js";

function createDb(projects) {
  const projectRecords = new Map(projects.map(project => [project.projectId, { ...project }]));
  const migrationRecords = new Map();
  const createQuery = filters => ({
    filters,
    where(field, operator, value) {
      return createQuery([...filters, { field, operator, value }]);
    },
    limit() {
      return this;
    },
    async get() {
      const docs = [...projectRecords.entries()]
        .filter(([, project]) => filters.every(filter =>
          project[filter.field] === filter.value,
        ))
        .map(([id, project]) => ({ id, data: () => project }));
      return { docs, size: docs.length, empty: docs.length === 0 };
    },
  });
  const db = {
    collection(name) {
      if (name === "systemMigrations") {
        return {
          doc(id) {
            return {
              async set(value, options = {}) {
                migrationRecords.set(id, {
                  ...(options.merge ? migrationRecords.get(id) : {}),
                  ...value,
                });
              },
            };
          },
        };
      }
      return {
        doc(id) {
          return { collection: name, id };
        },
        where(field, operator, value) {
          return createQuery([{ field, operator, value }]);
        },
      };
    },
    async runTransaction(callback) {
      const writes = [];
      const result = await callback({
        async get(reference) {
          const project = projectRecords.get(reference.id);
          return {
            exists: project !== undefined,
            data: () => project,
          };
        },
        set(reference, value, options = {}) {
          writes.push({ reference, value, options });
        },
      });
      for (const write of writes) {
        const existing = projectRecords.get(write.reference.id);
        projectRecords.set(write.reference.id, {
          ...(write.options.merge ? existing : {}),
          ...write.value,
        });
      }
      return result;
    },
  };
  return { db, projectRecords, migrationRecords };
}

function createStorage() {
  const files = new Map([
    ["projects/client-1/project-1.json", {
      projectId: "project-1",
      ownerId: "client-1",
      workflowType: "admin-managed",
      structuralStatus: "published",
      structuralRevision: 1,
      publishedStructuralRevision: 1,
      doors: [{ assetId: "door-1" }],
      windows: [],
    }],
    ["projects/client-1/project-1.interior.json", {
      projectId: "project-1",
      ownerId: "client-1",
      furniture: [{ assetId: "chair-1" }],
      floorFinishes: { kitchen: "tile-1" },
    }],
  ]);
  return {
    file(path) {
      return {
        async download() {
          return [Buffer.from(JSON.stringify(files.get(path)))];
        },
      };
    },
  };
}

function projectRecord() {
  return {
    projectId: "project-1",
    projectName: "Kitchen",
    ownerId: "client-1",
    workflowType: "admin-managed",
    structuralStatus: "published",
    projectStatus: "ongoing",
    publishedStructuralRevision: 1,
    jsonPath: "projects/client-1/project-1.json",
    interiorJsonPath: "projects/client-1/project-1.interior.json",
    currentDesignVersionId: "version-1",
  };
}

test("dry-run computes both indexes without writing project or migration records", async () => {
  const { db, projectRecords, migrationRecords } = createDb([projectRecord()]);

  const result = await backfillProjectAssetIndexes({
    db,
    storage: createStorage(),
    apply: false,
  });

  assert.equal(result.projectsScanned, 1);
  assert.equal(result.projectsWouldUpdate, 1);
  assert.equal(result.projectsUpdated, 0);
  assert.deepEqual(projectRecords.get("project-1").designAssetIds, undefined);
  assert.equal(migrationRecords.size, 0);
});

test("apply is repeatable and marks indexes complete only after successful updates", async () => {
  const { db, projectRecords, migrationRecords } = createDb([projectRecord()]);
  const storage = createStorage();

  const first = await backfillProjectAssetIndexes({ db, storage, apply: true });
  assert.equal(first.projectsUpdated, 1);
  assert.deepEqual(
    projectRecords.get("project-1").publishedStructureAssetIds,
    ["door-1"],
  );
  assert.deepEqual(
    projectRecords.get("project-1").designAssetIds,
    ["chair-1", "tile-1", "door-1"],
  );
  assert.equal(migrationRecords.get("project-asset-indexes").complete, true);

  const second = await backfillProjectAssetIndexes({ db, storage, apply: true });
  assert.equal(second.projectsUpdated, 1);
  assert.equal(migrationRecords.get("project-asset-indexes").complete, true);
});
