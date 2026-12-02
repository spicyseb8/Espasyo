import { collectProjectAssetIds } from "../../../shared/projectAssetIds.mjs";
import { resolveManagedProjectFilePath } from "./managed-project-file-access.js";

const PROJECTS = "projects";
const INDEX_STATE_PATH = "project-asset-indexes";
const INDEX_COVERAGE = "all-v2";
const PAGE_SIZE = 100;
const VERSION_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function normalizedString(value) {
  return typeof value === "string" ? value.trim() : "";
}

function getProjectIdCount(value) {
  return Array.isArray(value)
    ? new Set(value.filter(id => typeof id === "string" && id.trim())).size
    : 0;
}

async function getManagedInteriorPath(db, storage, project, ownerId, projectId) {
  const path = normalizedString(project.interiorJsonPath);
  const legacyPath = `projects/${ownerId}/${projectId}.interior.json`;
  const versionId = normalizedString(project.currentDesignVersionId);

  if (versionId && versionId.startsWith("legacy-")) {
    if (path !== legacyPath) {
      throw new Error("legacy design version does not reference its interior JSON");
    }
    return path;
  }

  if (versionId) {
    if (!VERSION_ID_PATTERN.test(versionId)) {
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
      version.storagePath !== expectedPath ||
      (path && path !== expectedPath)
    ) {
      throw new Error("current design version record is missing or invalid");
    }
    return expectedPath;
  }

  if (path && path !== legacyPath) {
    throw new Error("interior design path does not match the project");
  }
  if (path) return path;

  const [legacyExists] = await storage.file(legacyPath).exists();
  return legacyExists ? legacyPath : "";
}

async function loadJson(storage, path, label) {
  const [contents] = await storage.file(path).download();
  try {
    return JSON.parse(contents.toString("utf8"));
  } catch {
    throw new Error(`${label} JSON is invalid at ${path}`);
  }
}

function assertProjectJsonIdentity(data, projectId, ownerId, label) {
  if (
    (data.projectId !== undefined && data.projectId !== projectId) ||
    (data.ownerId !== undefined && data.ownerId !== ownerId)
  ) {
    throw new Error(`${label} JSON does not match project metadata`);
  }
}

async function collectProjectIndexes(db, storage, document) {
  const projectId = document.id;
  const project = document.data() ?? {};
  const ownerId = normalizedString(project.ownerId);
  const workflowType =
    project.workflowType === "admin-managed" ? "admin-managed" : "legacy";

  if (
    !ownerId ||
    (project.projectId && project.projectId !== projectId) ||
    (project.workflowType !== undefined &&
      project.workflowType !== "admin-managed" &&
      project.workflowType !== "legacy")
  ) {
    throw new Error("project metadata or owner is invalid");
  }

  if (workflowType === "legacy") {
    const structurePath = normalizedString(project.jsonPath);
    if (!structurePath) throw new Error("legacy project JSON path is missing");
    if (structurePath !== `projects/${ownerId}/${projectId}.json`) {
      throw new Error("legacy project JSON path does not match the project");
    }
    const structureData = await loadJson(storage, structurePath, "legacy project");
    assertProjectJsonIdentity(structureData, projectId, ownerId, "legacy project");

    const interiorPath = normalizedString(project.interiorJsonPath);
    const expectedInteriorPath =
      `projects/${ownerId}/${projectId}.interior.json`;
    if (interiorPath && interiorPath !== expectedInteriorPath) {
      throw new Error("legacy interior JSON path does not match the project");
    }
    const pathToCheck = interiorPath || expectedInteriorPath;
    const [interiorExists] = await storage.file(pathToCheck).exists();
    const interiorData = interiorExists
      ? await loadJson(storage, pathToCheck, "legacy interior")
      : {};
    if (interiorExists) {
      assertProjectJsonIdentity(interiorData, projectId, ownerId, "legacy interior");
    }

    return {
      workflowType,
      publishedStructureAssetIds: [],
      designAssetIds: collectProjectAssetIds(structureData, interiorData),
    };
  }

  let structureData = {};
  const structurePath = resolveManagedProjectFilePath({
    project,
    projectId,
    ownerId,
    kind: "structure",
  });
  if (structurePath) {
    structureData = await loadJson(storage, structurePath, "published structure");
    const revision = project.publishedStructuralRevision;
    if (
      structureData.projectId !== projectId ||
      structureData.ownerId !== ownerId ||
      structureData.structuralRevision !== revision ||
      structureData.publishedStructuralRevision !== revision
    ) {
      throw new Error("published structure does not match project metadata");
    }
  } else if (
    project.structuralStatus === "published" ||
    normalizedString(project.jsonPath)
  ) {
    throw new Error("published structure path is invalid");
  }

  const interiorPath = await getManagedInteriorPath(
    db,
    storage,
    project,
    ownerId,
    projectId,
  );
  const interiorData = interiorPath
    ? await loadJson(storage, interiorPath, "interior")
    : {};
  if (interiorPath) {
    assertProjectJsonIdentity(interiorData, projectId, ownerId, "interior");
  }

  return {
    workflowType,
    publishedStructureAssetIds: collectProjectAssetIds(structureData),
    designAssetIds: collectProjectAssetIds(interiorData, structureData),
  };
}

function createProjectReport(projectId, project, indexes) {
  const oldDesignAssetIdCount = getProjectIdCount(project.designAssetIds);
  const oldStructureAssetIdCount =
    getProjectIdCount(project.publishedStructureAssetIds);
  const newDesignAssetIdCount = getProjectIdCount(indexes.designAssetIds);
  const newStructureAssetIdCount =
    getProjectIdCount(indexes.publishedStructureAssetIds);
  return {
    projectId,
    workflowType: indexes.workflowType,
    projectStatus: normalizedString(project.projectStatus) || "unknown",
    oldAssetIdCount: oldDesignAssetIdCount,
    newAssetIdCount: newDesignAssetIdCount,
    oldPublishedStructureAssetIdCount: oldStructureAssetIdCount,
    newPublishedStructureAssetIdCount: newStructureAssetIdCount,
  };
}

function isProjectSnapshotCurrent(initial, current) {
  return [
    "workflowType",
    "projectStatus",
    "structuralStatus",
    "ownerId",
    "projectId",
    "jsonPath",
    "interiorJsonPath",
    "currentDesignVersionId",
    "publishedStructuralRevision",
  ].every(field => current[field] === initial[field]);
}

export async function backfillProjectAssetIndexes({
  db,
  storage,
  apply = false,
}) {
  const result = {
    projectsScanned: 0,
    projectsCovered: 0,
    projectsUpdated: 0,
    skipped: 0,
    errors: [],
    projectReports: [],
  };
  const query = db.collection(PROJECTS);

  if (apply) {
    await db.collection("systemMigrations").doc(INDEX_STATE_PATH).set({
      assetIndexCoverage: "in-progress",
      assetIndexCoverageStartedAt: new Date(),
    }, { merge: true });
  }

  let cursor = null;
  while (true) {
    let pageQuery = query.limit(PAGE_SIZE);
    if (cursor) pageQuery = pageQuery.startAfter(cursor);
    const page = await pageQuery.get();
    if (page.empty) break;

    for (const document of page.docs) {
      const project = document.data() ?? {};
      result.projectsScanned += 1;
      try {
        const indexes = await collectProjectIndexes(db, storage, document);
        const report = createProjectReport(document.id, project, indexes);

        if (!apply) {
          result.projectReports.push(report);
          result.projectsCovered += 1;
          continue;
        }

        const reference = db.collection(PROJECTS).doc(document.id);
        await db.runTransaction(async transaction => {
          const currentSnapshot = await transaction.get(reference);
          if (!currentSnapshot.exists) {
            throw new Error("project was removed during backfill");
          }
          const current = currentSnapshot.data() ?? {};
          if (!isProjectSnapshotCurrent(project, current)) {
            throw new Error("project changed during backfill; rerun the backfill");
          }
          transaction.set(reference, {
            publishedStructureAssetIds: indexes.publishedStructureAssetIds,
            designAssetIds: indexes.designAssetIds,
          }, { merge: true });
        });
        result.projectReports.push(report);
        result.projectsCovered += 1;
        result.projectsUpdated += 1;
      } catch (error) {
        result.skipped += 1;
        result.errors.push({
          projectId: document.id,
          workflowType:
            project.workflowType === "admin-managed" ? "admin-managed" : "legacy",
          projectStatus: normalizedString(project.projectStatus) || "unknown",
          oldAssetIdCount: getProjectIdCount(project.designAssetIds),
          newAssetIdCount: null,
          reason: error instanceof Error ? error.message : String(error),
        });
      }
    }

    if (page.size < PAGE_SIZE) break;
    cursor = page.docs[page.docs.length - 1];
  }

  if (apply && result.skipped === 0) {
    await db.collection("systemMigrations").doc(INDEX_STATE_PATH).set({
      assetIndexCoverage: INDEX_COVERAGE,
      assetIndexCoverageCompletedAt: new Date(),
    }, { merge: true });
  }
  return result;
}

export { collectProjectIndexes };
