function createAssetDeletionError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

export async function deleteAssetRecord(db, assetId) {
  const assetReference = db.collection("assets").doc(assetId);

  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(assetReference);
    if (!snapshot.exists) {
      throw createAssetDeletionError(404, "Asset was not found.");
    }

    const asset = snapshot.data() ?? {};
    if (asset.asset_status !== "not_available") {
      throw createAssetDeletionError(
        409,
        "Only unavailable assets can be deleted. Mark this asset as unavailable first.",
      );
    }

    transaction.delete(assetReference);
    return asset;
  });
}
