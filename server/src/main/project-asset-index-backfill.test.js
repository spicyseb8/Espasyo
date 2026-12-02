import assert from "node:assert/strict";
import test from "node:test";

import { backfillProjectAssetIndexes } from "./project-asset-index-backfill.js";

const CURRENT_VERSION_ID = "11111111-1111-4111-8111-111111111111";

function createDb(projects, versions = []) {
  const projectRecords = new Map(projects.map(project => [project.projectId, { ...project }]));
  const versionRecords = new Map(versions.map(version => [version.versionId, version]));
  const migrationRecords = new Map([
    ["project-asset-indexes", { complete: true }],
  ]);

  function projectQuery({ after = null, pageSize = Infinity } = {}) {
    return {
      limit(value) {
        return projectQuery({ after, pageSize: value });
      },
      startAfter(document) {
        return projectQuery({
          after: typeof document === "string" ? document : document.id,
          pageSize,
        });
      },
      async get() {
        const docs = [...projectRecords.entries()]
          .filter(([id]) => !after || id > after)
          .sort(([first], [second]) => first.localeCompare(second))
          .slice(0, pageSize)
          .map(([id, project]) => ({
            id,
            data: () => ({ ...project }),
          }));
        return { docs, size: docs.length, empty: docs.length === 0 };
      },
    };
  }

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
      if (name === "projectVersions") {
        return {
          doc(id) {
            return {
              async get() {
                const version = versionRecords.get(id);
                return {
                  exists: version !== undefined,
                  data: () => version,
                };
              },
            };
          },
        };
      }
      return {
        doc(id) {
          return { collection: name, id };
        },
        limit: value => projectQuery().limit(value),
      };
    },
    async runTransaction(callback) {
      const writes = [];
      const result = await callback({
        async get(reference) {
          const project = projectRecords.get(reference.id);
          return {
            exists: project !== undefined,
            data: () => project && { ...project },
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

function createStorage(files) {
  return {
    file(path) {
      return {
        async exists() {
          return [files.has(path)];
        },
        async download() {
          if (!files.has(path)) throw new Error(`Missing Storage file: ${path}`);
          return [Buffer.from(JSON.stringify(files.get(path)))];
        },
      };
    },
  };
}

function managedProject(projectId, ownerId, projectStatus, versionId) {
  const structurePath =
    `projects/${ownerId}/${projectId}/published-r1-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.json`;
  const interiorPath =
    `projects/${ownerId}/${projectId}/versions/${versionId}.json`;
  return {
    projectId,
    projectName: projectId,
    ownerId,
    workflowType: "admin-managed",
    structuralStatus: "published",
    projectStatus,
    publishedStructuralRevision: 1,
    jsonPath: structurePath,
    interiorJsonPath: interiorPath,
    currentDesignVersionId: versionId,
  };
}

function createFixtures() {
  const ongoing = managedProject(
    "project-ongoing",
    "client-1",
    "ongoing",
    CURRENT_VERSION_ID,
  );
  const approvedVersionId = "22222222-2222-4222-8222-222222222222";
  const approved = managedProject(
    "project-approved",
    "client-2",
    "approved",
    approvedVersionId,
  );
  const legacy = {
    projectId: "project-legacy",
    projectName: "Legacy",
    ownerId: "client-3",
    workflowType: "legacy",
    projectStatus: "submitted",
    jsonPath: "projects/client-3/project-legacy.json",
    interiorJsonPath: "projects/client-3/project-legacy.interior.json",
    designAssetIds: ["old-id"],
  };
  const files = new Map([
    [ongoing.jsonPath, {
      projectId: ongoing.projectId,
      ownerId: ongoing.ownerId,
      structuralRevision: 1,
      publishedStructuralRevision: 1,
      furniture: [{ id: "structure-placement", assetId: "structure-chair" }],
    }],
    [ongoing.interiorJsonPath, {
      projectId: ongoing.projectId,
      ownerId: ongoing.ownerId,
      furniture: [{ id: "current-placement", assetId: "current-chair" }],
    }],
    [approved.jsonPath, {
      projectId: approved.projectId,
      ownerId: approved.ownerId,
      structuralRevision: 1,
      publishedStructuralRevision: 1,
      furniture: [],
    }],
    [approved.interiorJsonPath, {
      projectId: approved.projectId,
      ownerId: approved.ownerId,
      furniture: [{ id: "approved-placement", assetId: "approved-chair" }],
    }],
    [legacy.jsonPath, {
      projectId: legacy.projectId,
      ownerId: legacy.ownerId,
      furniture: [{ id: "legacy-placement", assetId: "legacy-chair" }],
    }],
    [legacy.interiorJsonPath, {
      projectId: legacy.projectId,
      ownerId: legacy.ownerId,
      floors: [{ floorFinishes: { kitchen: "legacy-tile" } }],
    }],
  ]);
  const versions = [
    {
      projectId: ongoing.projectId,
      ownerId: ongoing.ownerId,
      versionId: CURRENT_VERSION_ID,
      snapshotType: "design",
      storagePath: ongoing.interiorJsonPath,
    },
    {
      projectId: approved.projectId,
      ownerId: approved.ownerId,
      versionId: approvedVersionId,
      snapshotType: "design",
      storagePath: approved.interiorJsonPath,
    },
  ];
  return {
    projects: [ongoing, approved, legacy],
    versions,
    storage: createStorage(files),
  };
}

test("dry-run covers legacy and all admin-managed statuses without writing", async () => {
  const fixtures = createFixtures();
  const { db, projectRecords, migrationRecords } = createDb(
    fixtures.projects,
    fixtures.versions,
  );

  const result = await backfillProjectAssetIndexes({
    db,
    storage: fixtures.storage,
    apply: false,
  });

  assert.equal(result.projectsScanned, 3);
  assert.equal(result.projectsCovered, 3);
  assert.equal(result.skipped, 0);
  assert.deepEqual(
    result.projectReports.map(project => project.projectStatus).sort(),
    ["approved", "ongoing", "submitted"],
  );
  assert.equal(
    result.projectReports.find(project => project.projectId === "project-legacy")
      .newAssetIdCount,
    2,
  );
  assert.equal(projectRecords.get("project-legacy").designAssetIds.length, 1);
  assert.equal(migrationRecords.get("project-asset-indexes").complete, true);
  assert.equal(
    migrationRecords.get("project-asset-indexes").assetIndexCoverage,
    undefined,
  );
});

test("apply stores current-only indexes and marks the expanded coverage", async () => {
  const fixtures = createFixtures();
  const { db, projectRecords, migrationRecords } = createDb(
    fixtures.projects,
    fixtures.versions,
  );

  const result = await backfillProjectAssetIndexes({
    db,
    storage: fixtures.storage,
    apply: true,
  });

  assert.equal(result.projectsUpdated, 3);
  assert.deepEqual(
    projectRecords.get("project-ongoing").designAssetIds,
    ["current-chair", "structure-chair"],
  );
  assert.deepEqual(
    projectRecords.get("project-ongoing").publishedStructureAssetIds,
    ["structure-chair"],
  );
  assert.deepEqual(
    projectRecords.get("project-approved").designAssetIds,
    ["approved-chair"],
  );
  assert.deepEqual(
    projectRecords.get("project-legacy").designAssetIds,
    ["legacy-chair", "legacy-tile"],
  );
  assert.equal(
    migrationRecords.get("project-asset-indexes").assetIndexCoverage,
    "all-v2",
  );
});

test("apply leaves expanded coverage incomplete when a project cannot be indexed", async () => {
  const project = {
    projectId: "missing-project",
    ownerId: "client-1",
    workflowType: "legacy",
    projectStatus: "approved",
    jsonPath: "projects/client-1/missing-project.json",
  };
  const { db, migrationRecords } = createDb([project]);
  const result = await backfillProjectAssetIndexes({
    db,
    storage: createStorage(new Map()),
    apply: true,
  });

  assert.equal(result.skipped, 1);
  assert.match(result.errors[0].reason, /Missing Storage file/);
  assert.equal(
    migrationRecords.get("project-asset-indexes").assetIndexCoverage,
    "in-progress",
  );
});
