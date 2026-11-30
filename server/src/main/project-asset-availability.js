import { collectProjectAssetIds } from "../../../shared/projectAssetIds.mjs";

const ASSETS = "assets";
const DISCONTINUED_ASSETS = "discontinued_assets";

function missingAssetError(missingAssets) {
  const message = missingAssets
    .map(asset => `${asset.name} (${asset.assetId})`)
    .join(", ");
  const error = new Error(
    `These design assets are no longer available: ${message}. Replace or remove them before submitting.`,
  );
  error.status = 409;
  return error;
}

async function getDocument(db, transaction, collection, id) {
  const reference = db.collection(collection).doc(id);
  return transaction ? transaction.get(reference) : reference.get();
}

export async function findMissingProjectAssets({
  db,
  transaction,
  interiorData,
  structureData,
}) {
  const assetIds = collectProjectAssetIds(interiorData, structureData);
  const records = await Promise.all(assetIds.map(async assetId => {
    const snapshot = await getDocument(db, transaction, ASSETS, assetId);
    if (snapshot.exists) return null;

    const tombstone = await getDocument(
      db,
      transaction,
      DISCONTINUED_ASSETS,
      assetId,
    );
    const tombstoneData = tombstone.exists ? tombstone.data() ?? {} : {};
    return {
      assetId,
      name: typeof tombstoneData.name === "string" && tombstoneData.name.trim()
        ? tombstoneData.name.trim()
        : assetId,
    };
  }));
  return records.filter(Boolean);
}

export async function assertProjectAssetsAvailable(options) {
  const missingAssets = await findMissingProjectAssets(options);
  if (missingAssets.length) throw missingAssetError(missingAssets);
}

export { missingAssetError };
