import {
  createProjectNotificationIfStillEligible,
} from "./notification-service.js";

const PAGE_SIZE = 100;
const CLIENT_STATUSES = ["ongoing", "revision-requested"];

function notificationForProject(asset, projectId, project) {
  const assetName = typeof asset.name === "string" && asset.name.trim()
    ? asset.name.trim()
    : asset.assetId;
  const projectName = typeof project.projectName === "string" && project.projectName.trim()
    ? project.projectName.trim()
    : projectId;
  return {
    eventKey: `asset-discontinued:${asset.assetId}:${projectId}`,
    eventType: "asset-discontinued",
    category: "Projects",
    title: "Project asset discontinued",
    message: `${assetName} has been discontinued. Please replace or remove it in ${projectName}.`,
    actorUid: null,
    actorName: "Espasyo",
    targetType: "project",
    targetId: projectId,
    projectId,
    recipients: [project.ownerId],
  };
}

export async function notifyProjectsOfDiscontinuedAsset(
  db,
  asset,
  createNotificationFn = createProjectNotificationIfStillEligible,
) {
  const assetId = typeof asset?.assetId === "string" ? asset.assetId : "";
  if (!assetId) throw new Error("A discontinued asset ID is required for notification fan-out.");

  for (const projectStatus of CLIENT_STATUSES) {
    let cursor = null;
    while (true) {
      let query = db.collection("projects")
        .where("workflowType", "==", "admin-managed")
        .where("projectStatus", "==", projectStatus)
        .where("designAssetIds", "array-contains", assetId)
        .limit(PAGE_SIZE);
      if (cursor) query = query.startAfter(cursor);
      const page = await query.get();
      if (page.empty) break;

      await Promise.all(page.docs.map(async document => {
        const project = document.data() ?? {};
        if (typeof project.ownerId !== "string" || !project.ownerId) return;
        try {
          await createNotificationFn(
            db,
            document.id,
            assetId,
            notificationForProject(asset, document.id, project),
          );
        } catch (error) {
          console.error(
            `Asset ${assetId} was deleted, but notification failed for project ${document.id}:`,
            error,
          );
        }
      }));

      if (page.size < PAGE_SIZE) break;
      cursor = page.docs[page.docs.length - 1];
    }
  }
}
