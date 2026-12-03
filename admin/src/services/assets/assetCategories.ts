import {
  collection,
  getDocs,
  query,
  where,
} from "firebase/firestore";

import { db } from "@/firebase/firebase";
import { projectApi } from "@/services/assets/projectApi";
import type { AssetType } from "@/services/assets/asset-types";
import { getAssetCategoryNamesForType } from "../../../../shared/assetCategories";

export interface CreateAssetCategoryInput {
  name: string;
  assetType: AssetType;
  iconKey?: string;
}

export async function getAssetCategories(
  assetType: AssetType
): Promise<string[]> {
  const [assetSnapshot, categorySnapshot] = await Promise.all([
    getDocs(query(
      collection(db, "assets"),
      where("asset_type", "==", assetType)
    )),
    getDocs(query(
      collection(db, "assetCategories"),
      where("assetType", "==", assetType)
    )),
  ]);

  return getAssetCategoryNamesForType(
    assetSnapshot.docs.map(document => document.data()),
    categorySnapshot.docs.map(document => document.data()),
    assetType
  );
}

export async function createAssetCategory(
  input: CreateAssetCategoryInput
): Promise<void> {
  await projectApi<{ category: CreateAssetCategoryInput }>(
    "/assets/categories",
    {
      method: "POST",
      body: JSON.stringify(input),
    }
  );
}
