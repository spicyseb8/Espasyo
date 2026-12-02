import { auth } from "@/firebase/firebase";
import { API_BASE_URL, projectApi } from "./projectApi";

export interface AssetProjectUsage {
  projectId: string;
  projectName: string;
  ownerId: string;
  clientName: string;
  projectStatus: string | null;
  usedIn: ("published structure" | "client design")[];
}

export interface AssetProjectUsagePage {
  projects: AssetProjectUsage[];
  nextCursor: string | null;
  indexComplete: boolean;
}

export async function getAssetProjectUsage(
  assetId: string,
  options: { cursor?: string; limit?: number } = {},
): Promise<AssetProjectUsagePage> {
  const search = new URLSearchParams({
    limit: String(options.limit ?? 100),
  });
  if (options.cursor) search.set("cursor", options.cursor);
  return projectApi<AssetProjectUsagePage>(
    `/assets/${encodeURIComponent(assetId)}/project-usage?${search}`,
  );
}

export async function deleteAsset(assetId: string): Promise<void> {
  const user = auth.currentUser;

  if (!user) {
    throw new Error("Sign in with a superadmin account to delete assets.");
  }

  const token = await user.getIdToken();
  const response = await fetch(
    `${API_BASE_URL}/assets/${encodeURIComponent(assetId)}`,
    {
      method: "DELETE",
      headers: {
        Authorization: `Bearer ${token}`,
      },
    }
  );

  const result = (await response.json().catch(() => null)) as {
    success?: boolean;
    message?: string;
  } | null;

  if (!response.ok || !result?.success) {
    throw new Error(result?.message || "Failed to delete asset.");
  }
}
