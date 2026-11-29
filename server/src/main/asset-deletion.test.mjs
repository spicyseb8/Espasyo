import assert from "node:assert/strict";
import test from "node:test";

import { deleteAssetRecord } from "./asset-deletion.js";
import { createRequireRole } from "./authorization-core.js";

function createDb(asset) {
  const documents = new Map(asset ? [[asset.id, { ...asset }]] : []);
  const db = {
    collection(name) {
      assert.equal(name, "assets");
      return {
        doc(id) {
          return { id };
        },
      };
    },
    async runTransaction(callback) {
      const pendingDeletes = [];
      const result = await callback({
        async get(reference) {
          return {
            exists: documents.has(reference.id),
            data: () => documents.get(reference.id),
          };
        },
        delete(reference) {
          pendingDeletes.push(reference.id);
        },
      });
      pendingDeletes.forEach((id) => documents.delete(id));
      return result;
    },
  };
  return { db, documents };
}

test("rejects available assets and leaves their Firestore document intact", async () => {
  const { db, documents } = createDb({
    id: "asset-1",
    asset_status: "available",
  });

  await assert.rejects(
    deleteAssetRecord(db, "asset-1"),
    (error) => error.statusCode === 409 &&
      error.message === "Only unavailable assets can be deleted. Mark this asset as unavailable first.",
  );
  assert.equal(documents.has("asset-1"), true);
});

test("deletes assets with the exact not_available status", async () => {
  const asset = {
    id: "asset-1",
    asset_status: "not_available",
    storage_path: "assets/furniture/chairs/asset-1/model.glb",
  };
  const { db, documents } = createDb(asset);

  assert.deepEqual(await deleteAssetRecord(db, "asset-1"), asset);
  assert.equal(documents.has("asset-1"), false);
});

test("rejects unknown and missing status values", async () => {
  for (const assetStatus of ["unavailable", "Not_available", undefined]) {
    const { db, documents } = createDb({
      id: "asset-1",
      asset_status: assetStatus,
    });

    await assert.rejects(
      deleteAssetRecord(db, "asset-1"),
      (error) => error.statusCode === 409,
    );
    assert.equal(documents.has("asset-1"), true);
  }
});

test("returns 404 for an asset that does not exist", async () => {
  const { db, documents } = createDb();

  await assert.rejects(
    deleteAssetRecord(db, "missing"),
    (error) => error.statusCode === 404 && error.message === "Asset was not found.",
  );
  assert.equal(documents.has("missing"), false);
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
