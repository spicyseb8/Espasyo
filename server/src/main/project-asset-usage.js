import { FieldValue } from "firebase-admin/firestore";

export async function coordinateProjectAssetUsage(transaction, db, assetIds) {
  const uniqueIds = [...new Set(assetIds.filter(id => typeof id === "string" && id))];
  const references = uniqueIds.map(assetId =>
    db.collection("assetUsageLocks").doc(assetId)
  );
  await Promise.all(references.map(reference => transaction.get(reference)));
  references.forEach(reference => {
    transaction.set(reference, {
      revision: FieldValue.increment(1),
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
  });
}
