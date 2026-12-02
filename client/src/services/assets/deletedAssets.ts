import {
    collection,
    doc,
    documentId,
    getDoc,
    getDocs,
    query,
    where
} from "firebase/firestore";
import type { DeletedAssetMetadata } from "../../../../shared/deletedProjectAssets.mjs";
import { auth, db } from "../../firebase/firebase";

const deletedAssetCache = new Map<string, DeletedAssetMetadata | null>();
const pendingDeletedAssetReads = new Map<
    string,
    Promise<DeletedAssetMetadata | null>
>();

async function getDeletedAssetName(
    assetId: string
): Promise<DeletedAssetMetadata | null> {
    if (deletedAssetCache.has(assetId)) {
        return deletedAssetCache.get(assetId) ?? null;
    }

    const pending = pendingDeletedAssetReads.get(assetId);
    if (pending) {
        return pending;
    }

    const read = getDoc(doc(db, "deletedAssets", assetId))
        .then(snapshot => {
            if (!snapshot.exists()) {
                deletedAssetCache.set(assetId, null);
                return null;
            }

            const data = snapshot.data();
            const result: DeletedAssetMetadata = {
                assetId,
                name: typeof data.name === "string" ? data.name : "",
                category: typeof data.category === "string" ? data.category : "",
                assetType: typeof data.assetType === "string" ? data.assetType : "",
                deletedAt: data.deletedAt,
                deletedBy: typeof data.deletedBy === "string" ? data.deletedBy : ""
            };
            deletedAssetCache.set(assetId, result);
            return result;
        })
        .finally(() => {
            pendingDeletedAssetReads.delete(assetId);
        });

    pendingDeletedAssetReads.set(assetId, read);
    return read;
}

export async function getDeletedAssetNames(
    assetIds: string[]
): Promise<Map<string, DeletedAssetMetadata | null>> {
    if (!auth.currentUser) {
        throw new Error("Sign in to load deleted asset names.");
    }

    const uniqueIds = [...new Set(assetIds.filter(Boolean))];
    const results = await Promise.all(uniqueIds.map(async assetId => [
        assetId,
        await getDeletedAssetName(assetId)
    ] as const));
    return new Map(results);
}

export async function getAssetCatalogIds(assetIds: string[]): Promise<Set<string>> {
    if (!auth.currentUser) {
        throw new Error("Sign in to check the asset catalog.");
    }

    const uniqueIds = [...new Set(assetIds.filter(Boolean))];
    const foundIds = new Set<string>();

    for (let index = 0; index < uniqueIds.length; index += 30) {
        const batch = uniqueIds.slice(index, index + 30);
        const assets = collection(db, "assets");
        const [documentSnapshots, idSnapshots] = await Promise.all([
            getDocs(query(assets, where(documentId(), "in", batch))),
            getDocs(query(assets, where("id", "in", batch)))
        ]);

        for (const snapshot of documentSnapshots.docs) {
            foundIds.add(snapshot.id);
            const id = snapshot.data().id;
            if (typeof id === "string") foundIds.add(id);
        }
        for (const snapshot of idSnapshots.docs) {
            const id = snapshot.data().id;
            if (typeof id === "string") foundIds.add(id);
            foundIds.add(snapshot.id);
        }
    }

    return new Set(uniqueIds.filter(assetId => foundIds.has(assetId)));
}
