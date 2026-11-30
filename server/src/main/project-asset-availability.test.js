import assert from "node:assert/strict";
import test from "node:test";

import {
  assertProjectAssetsAvailable,
  findMissingProjectAssets,
} from "./project-asset-availability.js";

function createDb(assets, tombstones) {
  return {
    collection(name) {
      return {
        doc(id) {
          return {
            async get() {
              const records = name === "assets" ? assets : tombstones;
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

test("validates interior and published-structure assets and names missing tombstones", async () => {
  const db = createDb(
    new Map([["chair", { name: "Chair" }]]),
    new Map([["door", { name: "Oak Door" }], ["tile", { name: "Stone Tile" }]]),
  );
  const interiorData = {
    furniture: [{ assetId: "chair" }],
    floorFinishes: { room: "tile" },
  };
  const structureData = {
    doors: [{ assetId: "door" }],
    windows: [{ assetId: "window" }],
  };

  assert.deepEqual(
    await findMissingProjectAssets({ db, interiorData, structureData }),
    [
      { assetId: "tile", name: "Stone Tile" },
      { assetId: "door", name: "Oak Door" },
      { assetId: "window", name: "window" },
    ],
  );
});

test("formats one aggregated conflict error and uses IDs without a tombstone", async () => {
  const db = createDb(new Map(), new Map());

  await assert.rejects(
    assertProjectAssetsAvailable({
      db,
      interiorData: { furniture: [{ assetId: "gone-chair", name: "Stored Chair" }] },
      structureData: { windows: [{ assetId: "gone-window" }] },
    }),
    error => error.status === 409 &&
      error.message === "These design assets are no longer available: gone-chair (gone-chair), gone-window (gone-window). Replace or remove them before submitting.",
  );
});
