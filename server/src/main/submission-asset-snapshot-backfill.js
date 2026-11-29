import { collectProjectAssetIds } from "../../../shared/projectAssetIds.mjs";
import { withSubmissionAssetSnapshot } from "./submission-asset-snapshot.js";

const SUBMISSIONS = "projectSubmissions";
const PROJECTS = "projects";
const ACTIVITIES = "projectActivity";

function normalizedString(value) {
  return typeof value === "string" ? value.trim() : "";
}

function toDate(value) {
  if (value instanceof Date) return value;
  if (typeof value?.toDate === "function") return value.toDate();
  if (typeof value === "string" || typeof value === "number") {
    const date = new Date(value);
    if (!Number.isNaN(date.getTime())) return date;
  }
  return null;
}

function getAssetNames(...projects) {
  const names = new Map();
  const visited = new WeakSet();
  const nameFields = ["name", "assetName", "displayName", "title"];

  function visit(value) {
    if (!value || typeof value !== "object" || visited.has(value)) return;
    visited.add(value);
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }

    const assetId = normalizedString(value.assetId);
    if (assetId) {
      const name = nameFields.map(field => normalizedString(value[field]))
        .find(Boolean);
      if (name) names.set(assetId, name);
    }
    Object.values(value).forEach(visit);
  }

  projects.forEach(visit);
  return names;
}

function getRevisionFromActivity(activity, submissionTime) {
  const activities = activity.docs
    .map(document => document.data() ?? {})
    .filter(data =>
      ["floor-plan-published", "floor-plan-updated"].includes(data.action) &&
      Number.isSafeInteger(data.newValue?.structuralRevision) &&
      data.newValue.structuralRevision > 0 &&
      toDate(data.createdAt) &&
      toDate(data.createdAt) <= submissionTime
    )
    .sort((left, right) =>
      toDate(left.createdAt).getTime() - toDate(right.createdAt).getTime()
    );
  return activities.length
    ? activities[activities.length - 1].newValue.structuralRevision
    : null;
}

function matchesPublishedStructurePath(storagePath, ownerId, projectId, revision) {
  if (storagePath === `projects/${ownerId}/${projectId}.json`) return true;
  return new RegExp(
    `^projects/${ownerId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/${projectId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/published-r${revision}-[0-9a-f-]+\\.json$`,
    "i",
  ).test(storagePath);
}

async function getStructureRevision({
  db,
  storage,
  submission,
  project,
  projectId,
  ownerId,
  submittedAt,
}) {
  const recordedPath = normalizedString(submission.structurePath);
  const recordedRevision = submission.structureRevision;
  if (
    Number.isSafeInteger(recordedRevision) &&
    recordedRevision > 0 &&
    matchesPublishedStructurePath(recordedPath, ownerId, projectId, recordedRevision)
  ) {
    return { path: recordedPath, revision: recordedRevision };
  }

  if (!submittedAt) {
    throw new Error("submission timestamp is unavailable to identify its structure revision");
  }

  const activitySnapshot = await db.collection(ACTIVITIES)
    .where("projectId", "==", projectId)
    .get();
  const revision = getRevisionFromActivity(activitySnapshot, submittedAt);
  if (!revision) {
    throw new Error("published structure revision cannot be determined from project activity");
  }

  const projectPrefix = `projects/${ownerId}/${projectId}/published-r${revision}-`;
  const [files] = await storage.getFiles({ prefix: projectPrefix });
  const candidatePaths = new Set(
    files.map(file => file.name).filter(Boolean),
  );
  const currentPath = normalizedString(project.jsonPath);
  if (matchesPublishedStructurePath(currentPath, ownerId, projectId, revision)) {
    candidatePaths.add(currentPath);
  }

  const candidates = [];
  for (const storagePath of candidatePaths) {
    if (!matchesPublishedStructurePath(storagePath, ownerId, projectId, revision)) {
      continue;
    }
    const file = storage.file(storagePath);
    const [metadata] = await file.getMetadata();
    const createdAt = toDate(metadata.timeCreated);
    if (!createdAt || createdAt > submittedAt) continue;
    candidates.push({ path: storagePath, createdAt });
  }
  candidates.sort((left, right) =>
    right.createdAt.getTime() - left.createdAt.getTime()
  );
  if (!candidates.length) {
    throw new Error(`published structure revision ${revision} is no longer available`);
  }
  return { path: candidates[0].path, revision };
}

async function loadJson(storage, storagePath, label) {
  const [contents] = await storage.file(storagePath).download();
  try {
    return JSON.parse(contents.toString("utf8"));
  } catch {
    throw new Error(`${label} JSON is invalid at ${storagePath}`);
  }
}

function getSubmissionTime(submission) {
  return toDate(submission.submittedAt) ?? toDate(submission.createdAt);
}

export async function backfillSubmissionAssetSnapshots({
  db,
  storage,
  apply = false,
}) {
  const snapshot = await db.collection(SUBMISSIONS).get();
  const result = {
    submissionsScanned: snapshot.size ?? snapshot.docs.length,
    snapshotsCreated: 0,
    snapshotsWouldCreate: 0,
    skipped: 0,
    unrecoverable: [],
    issues: [],
  };
  const projects = new Map();

  for (const document of snapshot.docs) {
    const submissionId = document.id;
    const submission = document.data() ?? {};
    if (normalizedString(submission.assetManifestPath)) {
      result.skipped += 1;
      continue;
    }

    const projectId = normalizedString(submission.projectId);
    const ownerId = normalizedString(submission.ownerId);
    const expectedSnapshotPath =
      `projects/${ownerId}/${projectId}/submissions/${submissionId}.json`;
    if (
      !projectId ||
      !ownerId ||
      submission.submissionId !== submissionId ||
      submission.snapshotType !== "submission" ||
      submission.snapshotPath !== expectedSnapshotPath
    ) {
      result.skipped += 1;
      result.issues.push({
        submissionId,
        projectId: projectId || null,
        reason: "submission metadata or snapshot path is invalid",
      });
      continue;
    }

    let project = projects.get(projectId);
    if (project === undefined) {
      const projectSnapshot = await db.collection(PROJECTS).doc(projectId).get();
      project = projectSnapshot.exists ? projectSnapshot.data() ?? null : null;
      projects.set(projectId, project);
    }
    const projectName = normalizedString(project?.projectName) || projectId;
    if (!project || project.ownerId !== ownerId) {
      result.skipped += 1;
      result.issues.push({
        submissionId,
        projectId,
        projectName,
        reason: "project record is missing or has a different owner",
      });
      continue;
    }

    try {
      const submittedData = await loadJson(storage, expectedSnapshotPath, "submission");
      if (
        submittedData.projectId !== projectId ||
        submittedData.ownerId !== ownerId
      ) {
        throw new Error("submission JSON does not match its project and owner");
      }

      const submittedAt = getSubmissionTime(submission);
      const structure = await getStructureRevision({
        db,
        storage,
        submission,
        project,
        projectId,
        ownerId,
        submittedAt,
      });
      const structureData = await loadJson(storage, structure.path, "structure");
      if (
        structureData.projectId !== projectId ||
        structureData.ownerId !== ownerId ||
        structureData.structuralRevision !== structure.revision ||
        structureData.publishedStructuralRevision !== structure.revision
      ) {
        throw new Error(
          `published structure revision ${structure.revision} does not match its project metadata`,
        );
      }

      const assetIds = collectProjectAssetIds(submittedData, structureData);
      const assetSnapshots = await Promise.all(assetIds.map(async assetId => {
        const asset = await db.collection("assets").doc(assetId).get();
        return { assetId, exists: asset.exists, data: asset.exists ? asset.data() ?? {} : {} };
      }));
      const assetNames = getAssetNames(submittedData, structureData);
      const missingAssets = assetSnapshots
        .filter(asset => !asset.exists)
        .map(asset => ({
          assetId: asset.assetId,
          name: normalizedString(assetNames.get(asset.assetId)) ||
            normalizedString(asset.data.name) ||
            null,
        }));
      if (missingAssets.length) {
        result.unrecoverable.push({
          submissionId,
          projectId,
          projectName,
          missingAssets,
        });
      }

      const outcome = await withSubmissionAssetSnapshot({
        db,
        storage,
        ownerId,
        projectId,
        submissionId,
        interiorData: submittedData,
        structureData,
        dryRun: !apply,
        skipMissingAssetRecords: true,
      }, async assetManifestPath => {
        let updated = false;
        const submissionReference = db.collection(SUBMISSIONS).doc(submissionId);
        await db.runTransaction(async transaction => {
          const currentSnapshot = await transaction.get(submissionReference);
          if (!currentSnapshot.exists) {
            throw new Error("submission record disappeared during snapshot backfill");
          }
          if (normalizedString(currentSnapshot.data()?.assetManifestPath)) return;
          transaction.update(submissionReference, {
            assetManifestPath,
            structurePath: structure.path,
            structureRevision: structure.revision,
          });
          updated = true;
        });
        return updated;
      });
      if (!apply) result.snapshotsWouldCreate += 1;
      else if (outcome) result.snapshotsCreated += 1;
      else result.skipped += 1;
    } catch (error) {
      result.skipped += 1;
      result.issues.push({
        submissionId,
        projectId,
        projectName,
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return result;
}
