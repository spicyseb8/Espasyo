import {
    collection,
    getDocs,
    query,
    where,
} from "firebase/firestore";

import { db } from "../../firebase/firebase";
import { normalizeAssetCategoryKey } from "../../../../shared/assetCategories";

interface AssetCategoryDocument {
    name?: unknown;
    iconKey?: unknown;
}

let cachedCategoryIconKeys: ReadonlyMap<string, string> | null = null;
let categoryIconKeysPromise: Promise<ReadonlyMap<string, string>> | null = null;

export async function getFurnitureCategoryIconKeys(): Promise<
    ReadonlyMap<string, string>
> {
    if (cachedCategoryIconKeys) return cachedCategoryIconKeys;
    if (categoryIconKeysPromise) return categoryIconKeysPromise;

    categoryIconKeysPromise = getDocs(query(
        collection(db, "assetCategories"),
        where("assetType", "==", "furniture")
    ))
        .then((snapshot) => {
            const iconKeys = new Map<string, string>();

            snapshot.docs.forEach((document) => {
                const data = document.data() as AssetCategoryDocument;
                const nameKey = normalizeAssetCategoryKey(data.name);
                if (!nameKey || typeof data.iconKey !== "string") return;
                iconKeys.set(nameKey, data.iconKey);
            });

            cachedCategoryIconKeys = iconKeys;
            return iconKeys;
        })
        .finally(() => {
            categoryIconKeysPromise = null;
        });

    return categoryIconKeysPromise;
}
