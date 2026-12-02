import assert from "node:assert/strict";
import test from "node:test";

import { deleteAssetRecord } from "./asset-deletion.js";
import { createRequireRole } from "./authorization-core.js";

function createDb(asset, projects = [], migrationComplete = true, failDeletedAssetWrite = false) {
  const collections = new Map([
    ["assets", new Map(asset ? [[asset.id, { ...asset }]] : [])],
    ["discontinued_assets", new Map()],
    ["deletedAssets", new Map()],
    ["assetUsageLocks", new Map()],
    ["systemMigrations", new Map(migrationComplete
      ? [["project-asset-indexes", { complete: true }]]
      : [])],
    ["projects", new Map(projects.map(project => [project.id, { ...project }]))],
  ]);
  const pendingWrites = [];
  const createQuery = filters => ({
    filters,
    where(field, operator, value) {
      return createQuery([...filters, { field, operator, value }]);
    },
  });

  const db = {
    collection(name) {
      const records = collections.get(name) ?? new Map();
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
      const result = await callback({
        async get(reference) {
          if (Array.isArray(reference.filters)) {
            const docs = [...collections.get("projects").entries()]
              .filter(([id, project]) => reference.filters.every(filter => {
                const actual = filter.field === "__name__" ? id : project[filter.field];
                if (filter.operator === "in") return filter.value.includes(actual);
                if (filter.operator === "array-contains") {
                  return Array.isArray(actual) && actual.includes(filter.value);
                }
                return actual === filter.value;
              }))
              .map(([id, project]) => ({ id, data: () => project }));
            return { docs, size: docs.length, empty: docs.length === 0 };
          }
          const data = collections.get(reference.collection)?.get(reference.id);
          return {
            exists: data !== undefined,
            data: () => data,
          };
        },
        set(reference, value) {
          if (failDeletedAssetWrite && reference.collection === "deletedAssets") {
            throw new Error("Tombstone write failed.");
          }
          pendingWrites.push({ type: "set", reference, value });
        },
        delete(reference) {
          pendingWrites.push({ type: "delete", reference });
        },
      });

      pendingWrites.forEach(write => {
        const collection = collections.get(write.reference.collection);
        if (write.type === "delete") collection.delete(write.reference.id);
        else collection.set(write.reference.id, write.value);
      });
      return result;
    },
  };
  return { db, collections };
}

test("rejects available assets and leaves their Firestore document intact", async () => {
  const { db, collections } = createDb({
    id: "asset-1",
    asset_status: "available",
  });

  await assert.rejects(
    deleteAssetRecord(db, "asset-1"),
    error => error.statusCode === 409 &&
      error.message === "Only unavailable assets can be deleted. Mark this asset as unavailable first.",
  );
  assert.equal(collections.get("assets").has("asset-1"), true);
});

test("writes a tombstone in the delete transaction with asset metadata", async () => {
  const asset = {
    id: "asset-1",
    name: "Oak chair",
    category: "Dining",
    asset_type: "furniture",
    asset_status: "not_available",
  };
  const { db, collections } = createDb(asset);

  assert.deepEqual(await deleteAssetRecord(db, "asset-1", "admin-1"), asset);
  assert.equal(collections.get("assets").has("asset-1"), false);
  const tombstone = collections.get("discontinued_assets").get("asset-1");
  assert.equal(tombstone.assetId, "asset-1");
  assert.equal(tombstone.name, "Oak chair");
  assert.equal(tombstone.category, "Dining");
  assert.equal(tombstone.asset_type, "furniture");
  assert.ok(tombstone.discontinued_at);
  const deletedAsset = collections.get("deletedAssets").get("asset-1");
  assert.equal(deletedAsset.assetId, "asset-1");
  assert.equal(deletedAsset.name, "Oak chair");
  assert.equal(deletedAsset.category, "Dining");
  assert.equal(deletedAsset.assetType, "furniture");
  assert.equal(deletedAsset.deletedBy, "admin-1");
  assert.ok(deletedAsset.deletedAt);
});

test("does not delete an asset when writing its deleted-assets tombstone fails", async () => {
  const { db, collections } = createDb({
    id: "asset-1",
    name: "Oak chair",
    asset_status: "not_available",
  }, [], true, true);

  await assert.rejects(
    deleteAssetRecord(db, "asset-1", "admin-1"),
    /Tombstone write failed/,
  );
  assert.equal(collections.get("assets").has("asset-1"), true);
  assert.equal(collections.get("discontinued_assets").has("asset-1"), false);
  assert.equal(collections.get("deletedAssets").has("asset-1"), false);
});

test("blocks deletion when an active managed project uses the published structure asset", async () => {
  const { db, collections } = createDb({
    id: "asset-1",
    asset_status: "not_available",
  }, [{
    id: "PRJ-1",
    workflowType: "admin-managed",
    projectStatus: "ongoing",
    projectName: "Kitchen remodel",
    publishedStructureAssetIds: ["asset-1"],
  }]);

  await assert.rejects(
    deleteAssetRecord(db, "asset-1"),
    error => error.statusCode === 409 &&
      error.message.includes("1 projects (Kitchen remodel)"),
  );
  assert.equal(collections.get("assets").has("asset-1"), true);
  assert.equal(collections.get("discontinued_assets").has("asset-1"), false);
  assert.equal(collections.get("deletedAssets").has("asset-1"), false);
});

test("does not block deletion for submitted or approved snapshot-backed projects", async () => {
  const { db, collections } = createDb({
    id: "asset-1",
    asset_status: "not_available",
  }, [
    {
      id: "submitted",
      workflowType: "admin-managed",
      projectStatus: "submitted",
      publishedStructureAssetIds: ["asset-1"],
    },
    {
      id: "approved",
      workflowType: "admin-managed",
      projectStatus: "approved",
      publishedStructureAssetIds: ["asset-1"],
    },
  ]);

  await deleteAssetRecord(db, "asset-1");
  assert.equal(collections.get("assets").has("asset-1"), false);
  assert.equal(collections.get("discontinued_assets").has("asset-1"), true);
  assert.equal(collections.get("deletedAssets").has("asset-1"), true);
});

test("fails closed until project asset indexes have been backfilled", async () => {
  const { db, collections } = createDb({
    id: "asset-1",
    asset_status: "not_available",
  }, [], false);

  await assert.rejects(
    deleteAssetRecord(db, "asset-1"),
    error => error.statusCode === 409 &&
      error.message.includes("indexes are still being prepared"),
  );
  assert.equal(collections.get("assets").has("asset-1"), true);
});

test("returns 404 for an asset that does not exist", async () => {
  const { db, collections } = createDb();

  await assert.rejects(
    deleteAssetRecord(db, "missing"),
    error => error.statusCode === 404 && error.message === "Asset was not found.",
  );
  assert.equal(collections.get("assets").has("missing"), false);
});

test("rejects an admin role on the superadmin-only delete route", async () => {
  const requireSuperadmin = createRequireRole({
    authClient: {
      async verifyIdToken() {
        return { uid: "admin-1", email_verified: true };
      },
    },
    dbClient: {
      collection(name) {
        assert.equal(name, "adminEmployees");
        return {
          where() {
            return {
              limit() {
                return {
                  async get() {
                    return {
                      docs: [{
                        data: () => ({
                          uid: "admin-1",
                          account_status: "active",
                          role: "admin",
                        }),
                      }],
                    };
                  },
                };
              },
            };
          },
        };
      },
    },
  })("superadmin");
  const response = {
    statusCode: 200,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
  let handlerCalled = false;

  await requireSuperadmin(
    { get: () => "Bearer token" },
    response,
    () => {
      handlerCalled = true;
    },
  );

  assert.equal(response.statusCode, 403);
  assert.equal(handlerCalled, false);
});
