import { FieldValue } from "firebase-admin/firestore";
import { coordinateProjectAssetUsage } from "./project-asset-usage.js";

function createAssetDeletionError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

export async function deleteAssetRecord(db, assetId, deletedBy = "") {
  const assetReference = db.collection("assets").doc(assetId);
  const tombstoneReference = db.collection("discontinued_assets").doc(assetId);
  const deletedAssetReference = db.collection("deletedAssets").doc(assetId);
  const indexStateReference = db.collection("systemMigrations").doc("project-asset-indexes");

  return db.runTransaction(async (transaction) => {
    const [snapshot, indexStateSnapshot] = await Promise.all([
      transaction.get(assetReference),
      transaction.get(indexStateReference),
    ]);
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

    if (indexStateSnapshot.data()?.complete !== true) {
      throw createAssetDeletionError(
        409,
        "Project asset indexes are still being prepared. Retry asset deletion after the backfill completes.",
      );
    }

    const structuralUsageQuery = db.collection("projects")
      .where("workflowType", "==", "admin-managed")
      .where("projectStatus", "in", ["available", "ongoing", "revision-requested"])
      .where("publishedStructureAssetIds", "array-contains", assetId);
    const structuralUsageSnapshot = await transaction.get(structuralUsageQuery);
    if (!structuralUsageSnapshot.empty) {
      const projectNames = structuralUsageSnapshot.docs
        .slice(0, 5)
        .map(project => {
          const projectData = project.data() ?? {};
          return typeof projectData.projectName === "string" &&
            projectData.projectName.trim()
            ? projectData.projectName.trim()
            : project.id;
        });
      const names = projectNames.join(", ");
      throw createAssetDeletionError(
        409,
        `Used in the published structure of ${structuralUsageSnapshot.size} projects (${names}). Republish those without it, then delete.`,
      );
    }

    await coordinateProjectAssetUsage(transaction, db, [assetId]);
    transaction.set(tombstoneReference, {
      assetId,
      name: typeof asset.name === "string" ? asset.name : "",
      category: typeof asset.category === "string" ? asset.category : "",
      asset_type: typeof asset.asset_type === "string" ? asset.asset_type : "",
      discontinued_at: FieldValue.serverTimestamp(),
    });
    transaction.set(deletedAssetReference, {
      assetId,
      name: typeof asset.name === "string" ? asset.name : "",
      category: typeof asset.category === "string" ? asset.category : "",
      assetType: typeof asset.asset_type === "string" ? asset.asset_type : "",
      deletedAt: FieldValue.serverTimestamp(),
      deletedBy,
    });
    transaction.delete(assetReference);
    return asset;
  });
}
