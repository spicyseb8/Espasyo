import { CATEGORY_ICON_KEYS } from "../../../shared/categoryIconKeys.mjs";

const ASSET_TYPES = new Set(["furniture", "floor", "wall"]);
const ALLOWED_ICON_KEYS = new Set(CATEGORY_ICON_KEYS);

function createCategoryError(message, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode });
}

export function buildAssetCategoryRecord(input) {
  const name =
    typeof input?.name === "string"
      ? input.name.trim().replace(/\s+/g, " ")
      : "";
  const assetType = input?.assetType;
  const hasIconKey = Object.hasOwn(input ?? {}, "iconKey");
  const iconKey = input?.iconKey;

  if (!name) {
    throw createCategoryError("Category name is required.");
  }

  if (!ASSET_TYPES.has(assetType)) {
    throw createCategoryError("Asset type is invalid.");
  }

  if (
    hasIconKey &&
    (typeof iconKey !== "string" || !ALLOWED_ICON_KEYS.has(iconKey))
  ) {
    throw createCategoryError("Category icon is not supported.");
  }

  return {
    id: getAssetCategoryDocumentId(assetType, name),
    record: {
      name,
      assetType,
      ...(hasIconKey ? { iconKey } : {}),
    },
  };
}

export function getAssetCategoryDocumentId(assetType, name) {
  const normalizedName = name.toLowerCase().replace(/[\s_-]+/g, "");
  if (!normalizedName) {
    throw createCategoryError("Category name is invalid.");
  }

  return `${assetType}_${encodeURIComponent(normalizedName)}`;
}

export function isAllowedCategoryIconKey(iconKey) {
  return typeof iconKey === "string" && ALLOWED_ICON_KEYS.has(iconKey);
}
