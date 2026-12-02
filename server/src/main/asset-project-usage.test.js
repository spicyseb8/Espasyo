import assert from "node:assert/strict";
import test from "node:test";

import { listProjectsUsingAsset } from "./asset-project-usage.js";

function createDb(projects) {
  return {
    collection(name) {
      assert.equal(name, "projects");
      return {
        where(field, operator, assetId) {
          assert.equal(operator, "array-contains");
          return {
            orderBy() {
              return this;
            },
            limit(pageSize) {
              return {
                startAfter(cursor) {
                  return query(cursor, pageSize);
                },
                get() {
                  return query(null, pageSize).get();
                },
              };

              function query(cursor, size) {
                return {
                  async get() {
                    const docs = projects
                      .filter(project => project[field]?.includes(assetId))
                      .filter(project => !cursor || project.projectId > cursor)
                      .sort((first, second) =>
                        first.projectId < second.projectId ? -1 :
                          first.projectId > second.projectId ? 1 : 0
                      )
                      .slice(0, size)
                      .map(project => ({
                        id: project.projectId,
                        data: () => project,
                      }));
                    return { docs };
                  },
                };
              }
            },
          };
        },
      };
    },
  };
}

test("usage pages merge both indexes and retain source-specific cursors", async () => {
  const db = createDb([
    {
      projectId: "project-a",
      projectName: "Kitchen",
      ownerId: "client-a",
      projectStatus: "ongoing",
      publishedStructureAssetIds: ["asset-1"],
      designAssetIds: ["asset-1"],
    },
    {
      projectId: "project-b",
      projectName: "Bedroom",
      ownerId: "client-b",
      projectStatus: "approved",
      publishedStructureAssetIds: ["asset-1"],
      designAssetIds: [],
    },
    {
      projectId: "project-c",
      projectName: "Office",
      ownerId: "client-c",
      projectStatus: "ongoing",
      publishedStructureAssetIds: [],
      designAssetIds: ["asset-1"],
    },
    {
      projectId: "project-d",
      projectName: "Study",
      ownerId: "client-d",
      projectStatus: "submitted",
      publishedStructureAssetIds: [],
      designAssetIds: ["asset-1"],
    },
  ]);

  const firstPage = await listProjectsUsingAsset({
    db,
    assetId: "asset-1",
    limit: 2,
  });
  assert.deepEqual(
    firstPage.projects.map(project => project.projectId),
    ["project-a", "project-b"],
  );
  assert.deepEqual(firstPage.projects[0].usedIn, [
    "published structure",
    "client design",
  ]);
  assert.ok(firstPage.nextCursor);

  const secondPage = await listProjectsUsingAsset({
    db,
    assetId: "asset-1",
    limit: 2,
    cursor: firstPage.nextCursor,
  });
  assert.deepEqual(
    secondPage.projects.map(project => project.projectId),
    ["project-c", "project-d"],
  );
  assert.equal(secondPage.nextCursor, null);
});

test("usage endpoint cursor rejects invalid tokens", async () => {
  await assert.rejects(
    listProjectsUsingAsset({
      db: createDb([]),
      assetId: "asset-1",
      cursor: "not-a-cursor",
    }),
    error => error.statusCode === 400,
  );
});
