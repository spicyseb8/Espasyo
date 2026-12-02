import { collectProjectAssetIds } from "./projectAssetIds.mjs";
import { LOCAL_PROJECT_ASSET_IDS } from "./localProjectAssetIds.mjs";

const ASSET_CATEGORIES = {
  furniture: "Furniture",
  doors: "Doors",
  windows: "Windows",
  flooring: "Flooring",
  paint: "Paint",
};

export function getDeletedProjectAssets(projectData, catalogAssetIds) {
  const catalog = catalogAssetIds instanceof Set
    ? catalogAssetIds
    : new Set(catalogAssetIds ?? []);
  const categories = new Map();
  const visited = new WeakSet();

  function addAsset(assetId, category) {
    if (typeof assetId !== "string" || !assetId.trim()) return;
    const id = assetId.trim();
    if (!categories.has(id)) categories.set(id, category);
  }

  function collectNestedStrings(value, category) {
    if (typeof value === "string") {
      addAsset(value, category);
    } else if (Array.isArray(value)) {
      value.forEach(item => collectNestedStrings(item, category));
    } else if (value && typeof value === "object") {
      Object.values(value).forEach(item => collectNestedStrings(item, category));
    }
  }

  function collectSectionMaterials(value, category) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return;
    for (const face of Object.values(value)) {
      if (face && typeof face === "object" && !Array.isArray(face)) {
        collectNestedStrings(face.sectionMaterials, category);
      }
    }
  }

  function visit(value) {
    if (!value || typeof value !== "object" || visited.has(value)) return;
    visited.add(value);

    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }

    for (const item of value.furniture ?? []) {
      addAsset(item?.assetId, ASSET_CATEGORIES.furniture);
    }
    for (const item of value.doors ?? []) {
      addAsset(item?.assetId, ASSET_CATEGORIES.doors);
    }
    for (const item of value.windows ?? []) {
      addAsset(item?.assetId, ASSET_CATEGORIES.windows);
    }

    collectNestedStrings(value.floorFinishes, ASSET_CATEGORIES.flooring);
    collectNestedStrings(value.wallFinishes, ASSET_CATEGORIES.paint);
    collectSectionMaterials(value.floorPaintSeparators, ASSET_CATEGORIES.flooring);
    collectSectionMaterials(value.wallPaintSeparators, ASSET_CATEGORIES.paint);

    for (const [key, nestedValue] of Object.entries(value)) {
      if (key !== "furniture" && key !== "doors" && key !== "windows") {
        visit(nestedValue);
      }
    }
  }

  visit(projectData);

  return collectProjectAssetIds(projectData)
    .filter(assetId =>
      categories.has(assetId) &&
      !catalog.has(assetId) &&
      !LOCAL_PROJECT_ASSET_IDS.has(assetId)
    )
    .map(assetId => ({
      assetId,
      category: categories.get(assetId),
    }));
}

export function getUnacknowledgedDeletedAssets(assets, acknowledgedIds) {
  const acknowledged = acknowledgedIds instanceof Set
    ? acknowledgedIds
    : new Set(acknowledgedIds ?? []);
  return assets.filter(asset => !acknowledged.has(asset.assetId));
}

export function formatDeletedAssetName(asset, fallbackCategory) {
  const name = typeof asset?.name === "string" ? asset.name.trim() : "";
  if (name) return name;
  return `Deleted ${String(fallbackCategory || "asset").toLowerCase()}`;
}

export function deletedAssetAcknowledgementKey(userId, projectId) {
  return `espasyo:deleted-assets:acknowledged:${userId}:${projectId}`;
}

export function readDeletedAssetAcknowledgements(userId, projectId, storage) {
  if (!userId || !projectId) return { ids: [], error: null };
  try {
    const raw = (storage ?? globalThis.localStorage).getItem(
      deletedAssetAcknowledgementKey(userId, projectId),
    );
    const parsed = raw ? JSON.parse(raw) : [];
    return {
      ids: Array.isArray(parsed)
        ? [...new Set(parsed.filter(id => typeof id === "string"))]
        : [],
      error: null,
    };
  } catch (error) {
    return { ids: [], error };
  }
}

export function writeDeletedAssetAcknowledgements(
  userId,
  projectId,
  acknowledgedIds,
  storage,
) {
  if (!userId || !projectId) {
    return { ids: [], error: new Error("User and project are required.") };
  }

  const ids = [...new Set(acknowledgedIds.filter(id => typeof id === "string"))];
  try {
    (storage ?? globalThis.localStorage).setItem(
      deletedAssetAcknowledgementKey(userId, projectId),
      JSON.stringify(ids),
    );
    return { ids, error: null };
  } catch (error) {
    return { ids, error };
  }
}
