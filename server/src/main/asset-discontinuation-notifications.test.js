import assert from "node:assert/strict";
import test from "node:test";

import { notifyProjectsOfDiscontinuedAsset } from "./asset-discontinuation-notifications.js";

function createDb(projects) {
  const queries = [];
  return {
    queries,
    collection(name) {
      assert.equal(name, "projects");
      return {
        where(field, operator, value) {
          const filters = [{ field, operator, value }];
          const query = {
            where(nextField, nextOperator, nextValue) {
              filters.push({ field: nextField, operator: nextOperator, value: nextValue });
              return query;
            },
            limit(size) {
              query.pageSize = size;
              return query;
            },
            async get() {
              queries.push({ filters: [...filters], pageSize: query.pageSize });
              const matches = projects.filter(project => filters.every(filter => {
                const actual = project[filter.field];
                if (filter.operator === "array-contains") {
                  return Array.isArray(actual) && actual.includes(filter.value);
                }
                return actual === filter.value;
              }));
              return {
                docs: matches.map(project => ({
                  id: project.id,
                  data: () => project,
                })),
                size: matches.length,
                empty: matches.length === 0,
              };
            },
          };
          return query;
        },
      };
    },
  };
}

test("notifies only ongoing and revision-requested managed projects with idempotent keys", async () => {
  const db = createDb([
    {
      id: "ongoing",
      workflowType: "admin-managed",
      projectStatus: "ongoing",
      projectName: "Kitchen",
      ownerId: "client-1",
      designAssetIds: ["chair-1"],
    },
    {
      id: "revision",
      workflowType: "admin-managed",
      projectStatus: "revision-requested",
      projectName: "Bath",
      ownerId: "client-2",
      designAssetIds: ["chair-1"],
    },
    {
      id: "submitted",
      workflowType: "admin-managed",
      projectStatus: "submitted",
      projectName: "Office",
      ownerId: "client-3",
      designAssetIds: ["chair-1"],
    },
    {
      id: "legacy",
      workflowType: "legacy",
      projectStatus: "ongoing",
      projectName: "Legacy",
      ownerId: "client-4",
      designAssetIds: ["chair-1"],
    },
  ]);
  const notifications = [];

  await notifyProjectsOfDiscontinuedAsset(
    db,
    { assetId: "chair-1", name: "Oak Chair" },
    async (_db, _projectId, _assetId, payload) => notifications.push(payload),
  );

  assert.deepEqual(
    notifications.map(({ projectId, recipients, eventKey, message }) => ({
      projectId,
      recipients,
      eventKey,
      message,
    })),
    [
      {
        projectId: "ongoing",
        recipients: ["client-1"],
        eventKey: "asset-discontinued:chair-1:ongoing",
        message: "Oak Chair has been discontinued. Please replace or remove it in Kitchen.",
      },
      {
        projectId: "revision",
        recipients: ["client-2"],
        eventKey: "asset-discontinued:chair-1:revision",
        message: "Oak Chair has been discontinued. Please replace or remove it in Bath.",
      },
    ],
  );
  assert.ok(db.queries.every(query =>
    query.filters.some(filter =>
      filter.field === "workflowType" && filter.value === "admin-managed",
    ),
  ));
});

test("notification failures do not stop the remaining fan-out", async () => {
  const db = createDb([
    {
      id: "one",
      workflowType: "admin-managed",
      projectStatus: "ongoing",
      ownerId: "client-1",
      designAssetIds: ["asset-1"],
    },
    {
      id: "two",
      workflowType: "admin-managed",
      projectStatus: "ongoing",
      ownerId: "client-2",
      designAssetIds: ["asset-1"],
    },
  ]);
  const notified = [];
  const originalError = console.error;
  console.error = () => {};
  try {
    await notifyProjectsOfDiscontinuedAsset(
      db,
      { assetId: "asset-1", name: "Desk" },
      async (_db, projectId, _assetId, payload) => {
        if (projectId === "one") throw new Error("offline");
        notified.push(payload.projectId);
      },
    );
  } finally {
    console.error = originalError;
  }
  assert.deepEqual(notified, ["two"]);
});
