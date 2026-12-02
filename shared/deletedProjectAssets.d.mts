export interface DeletedProjectAsset {
  assetId: string;
  category: string;
}

export interface DeletedAssetMetadata {
  assetId: string;
  name: string;
  category: string;
  assetType: string;
  deletedAt?: unknown;
  deletedBy: string;
}

export function getDeletedProjectAssets(
  projectData: unknown,
  catalogAssetIds: Set<string> | string[]
): DeletedProjectAsset[];

export function getUnacknowledgedDeletedAssets(
  assets: DeletedProjectAsset[],
  acknowledgedIds: Set<string> | string[]
): DeletedProjectAsset[];

export function formatDeletedAssetName(
  asset: { name?: string } | null | undefined,
  fallbackCategory: string
): string;

export function deletedAssetAcknowledgementKey(
  userId: string,
  projectId: string
): string;

export function readDeletedAssetAcknowledgements(
  userId: string,
  projectId: string,
  storage?: Storage
): { ids: string[]; error: unknown | null };

export function writeDeletedAssetAcknowledgements(
  userId: string,
  projectId: string,
  acknowledgedIds: string[],
  storage?: Storage
): { ids: string[]; error: unknown | null };
