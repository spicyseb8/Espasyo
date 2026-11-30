import { collectProjectAssetIds } from "../../../shared/projectAssetIds.mjs";
import { resolveManagedProjectFilePath } from "./managed-project-file-access.js";

const PROJECTS = "projects";
const ACTIVE_STATUSES = new Set(["available", "ongoing", "revision-requested"]);
const INDEX_STATE_PATH = "project-asset-indexes";
const PAGE_SIZE = 100;

function normalizedString(value) {
  return typeof value === "string" ? value.trim() : "";
}

async function getInteriorPath(db, project, ownerId, projectId) {
  const path = normalizedString(project.interiorJsonPath);
  if (
    path === `projects/${ownerId}/${projectId}.interior.json` ||
    path.startsWith(`projects/${ownerId}/${projectId}/versions/`)
  ) {
    return path;
  }
  if (path) throw new Error("interior design path does not match the project");
  const versionId = normalizedString(project.currentDesignVersionId);
  if (versionId) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(versionId)) {
      throw new Error("current design version ID is invalid");
    }
    const versionSnapshot = await db.collection("projectVersions").doc(versionId).get();
    const version = versionSnapshot.exists ? versionSnapshot.data() ?? {} : {};
    const expectedPath = `projects/${ownerId}/${projectId}/versions/${versionId}.json`;
    if (
      version.projectId !== projectId ||
      version.ownerId !== ownerId ||
      version.versionId !== versionId ||
      version.snapshotType !== "design" ||
      version.storagePath !== expectedPath
    ) {
      throw new Error("current design version record is missing or invalid");
    }
    return expectedPath;
  }
  return "";
}

async function loadJson(storage, path, label) {
  const [contents] = await storage.file(path).download();
  try {
    return JSON.parse(contents.toString("utf8"));
  } catch {
    throw new Error(`${label} JSON is invalid at ${path}`);
  }
}

async function collectProjectIndexes(db, storage, document) {
  const projectId = document.id;
  const project = document.data() ?? {};
  const ownerId = normalizedString(project.ownerId);
  if (!ownerId || project.projectId !== projectId) {
    throw new Error("project metadata or owner is invalid");
  }
  const structurePath = resolveManagedProjectFilePath({
    project,
    projectId,
    ownerId,
    kind: "structure",
  });
  if (!structurePath) throw new Error("published structure path is invalid");
  const structureData = await loadJson(storage, structurePath, "published structure");
  const revision = project.publishedStructuralRevision;
  if (
    structureData.projectId !== projectId ||
    structureData.ownerId !== ownerId ||
    structureData.structuralRevision !== revision ||
    structureData.publishedStructuralRevision !== revision
  ) {
    throw new Error("published structure does not match project metadata");
  }

  const interiorPath = await getInteriorPath(db, project, ownerId, projectId);
  const interiorData = interiorPath ? await loadJson(storage, interiorPath, "interior") : {};
  if (
    interiorPath &&
    (interiorData.projectId !== projectId || interiorData.ownerId !== ownerId)
  ) {
    throw new Error("interior design does not match project metadata");
  }
  const publishedStructureAssetIds = collectProjectAssetIds(structureData);
  const designAssetIds = collectProjectAssetIds(interiorData, structureData);
  return { publishedStructureAssetIds, designAssetIds };
}

export async function backfillProjectAssetIndexes({
  db,
  storage,
  apply = false,
}) {
  const result = {
    projectsScanned: 0,
    projectsUpdated: 0,
    projectsWouldUpdate: 0,
    skipped: 0,
    errors: [],
  };
  const query = db.collection(PROJECTS)
    .where("workflowType", "==", "admin-managed")
    .where("structuralStatus", "==", "published");
  let cursor = null;
  if (apply) {
    await db.collection("systemMigrations").doc(INDEX_STATE_PATH).set({
      complete: false,
      startedAt: new Date(),
    }, { merge: true });
  }

  while (true) {
    let pageQuery = query.limit(PAGE_SIZE);
    if (cursor) pageQuery = pageQuery.startAfter(cursor);
    const page = await pageQuery.get();
    if (page.empty) break;
    for (const document of page.docs) {
      const project = document.data() ?? {};
      if (!ACTIVE_STATUSES.has(project.projectStatus)) continue;
      result.projectsScanned += 1;
      try {
        const indexes = await collectProjectIndexes(db, storage, document);
        if (!apply) {
          result.projectsWouldUpdate += 1;
          continue;
        }
        const reference = db.collection(PROJECTS).doc(document.id);
        await db.runTransaction(async transaction => {
          const currentSnapshot = await transaction.get(reference);
          if (!currentSnapshot.exists) {
            throw new Error("project was removed during backfill");
          }
          const current = currentSnapshot.data() ?? {};
          if (
            current.workflowType !== "admin-managed" ||
            current.structuralStatus !== "published" ||
            current.projectStatus !== project.projectStatus ||
            current.jsonPath !== project.jsonPath ||
            current.interiorJsonPath !== project.interiorJsonPath ||
            current.currentDesignVersionId !== project.currentDesignVersionId ||
            current.publishedStructuralRevision !== project.publishedStructuralRevision
          ) {
            throw new Error("project changed during backfill; rerun the backfill");
          }
          transaction.set(reference, indexes, { merge: true });
        });
        result.projectsUpdated += 1;
      } catch (error) {
        result.skipped += 1;
        result.errors.push({
          projectId: document.id,
          projectName: normalizedString(project.projectName) || document.id,
          reason: error instanceof Error ? error.message : String(error),
        });
      }
    }
    if (page.size < PAGE_SIZE) break;
    cursor = page.docs[page.docs.length - 1];
  }

  if (apply && result.errors.length === 0) {
    await db.collection("systemMigrations").doc(INDEX_STATE_PATH).set({
      complete: true,
      completedAt: new Date(),
    }, { merge: true });
  }
  return result;
}

export { collectProjectIndexes };
