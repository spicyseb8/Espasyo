import path from "node:path";

import { collectProjectAssetIds } from "../../../shared/projectAssetIds.mjs";
import { assertProjectAssetsAvailable } from "./project-asset-availability.js";

const STORAGE_REFERENCE_FIELDS = [
  "storage_path",
  "model_path",
  "model_url",
  "thumbnail_path",
  "thumbnail_url",
  "diffuse_path",
  "diffuse_url",
  "base_color_path",
  "base_color_url",
  "normal_path",
  "normal_url",
  "normal_map_path",
  "normal_map_url",
  "rough_path",
  "rough_url",
  "roughness_path",
  "roughness_url",
  "roughness_map_path",
  "roughness_map_url",
  "ao_path",
  "ao_url",
  "ao_map_path",
  "ao_map_url",
  "ambient_occlusion_path",
  "ambient_occlusion_url",
  "ambient_occlusion_map_path",
  "ambient_occlusion_map_url",
];

function snapshotError(message, status = 409) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function resolveStoragePath(value, bucketName) {
  if (typeof value !== "string" || !value.trim()) return null;
  const reference = value.trim();
  let storagePath = reference;

  if (reference.startsWith("gs://")) {
    const match = reference.match(/^gs:\/\/([^/]+)\/(.+)$/);
    if (!match || match[1] !== bucketName) return null;
    storagePath = match[2];
  } else if (/^https?:\/\//i.test(reference)) {
    try {
      const url = new URL(reference);
      const firebaseMatch = url.pathname.match(/\/b\/([^/]+)\/o\/(.+)$/);
      if (firebaseMatch) {
        if (decodeURIComponent(firebaseMatch[1]) !== bucketName) return null;
        storagePath = decodeURIComponent(firebaseMatch[2]);
      } else if (url.hostname === "storage.googleapis.com") {
        const segments = url.pathname.slice(1).split("/");
        if (segments.shift() !== bucketName || segments.length === 0) return null;
        storagePath = segments.map(decodeURIComponent).join("/");
      } else {
        return null;
      }
    } catch {
      return null;
    }
  }

  if (storagePath.includes("\\") || storagePath.split("/").includes("..")) {
    return null;
  }
  const normalizedPath = path.posix.normalize(storagePath);
  if (
    !normalizedPath.startsWith("assets/") ||
    normalizedPath.split("/").includes("..")
  ) {
    return null;
  }

  return normalizedPath;
}

function assetError(assetId, assetName, detail) {
  const label = assetName ? `"${assetName}" (${assetId})` : `"${assetId}"`;
  return snapshotError(
    `Unable to snapshot asset ${label}: ${detail} Replace this asset in the design before submitting.`,
  );
}

export async function findExistingSubmission(
  db,
  projectId,
  ownerId,
  project,
  currentVersionId,
) {
  if (!["submitted", "approved"].includes(project.projectStatus)) return null;
  const submissionId = typeof project.submittedSubmissionId === "string"
    ? project.submittedSubmissionId.trim()
    : "";
  const submittedVersionId = typeof project.submittedVersionId === "string"
    ? project.submittedVersionId.trim()
    : "";
  if (
    (project.currentDesignVersionId ?? null) !== currentVersionId ||
    !submissionId ||
    !submittedVersionId
  ) {
    return null;
  }

  const snapshot = await db.collection("projectSubmissions").doc(submissionId).get();
  if (!snapshot.exists) return null;

  const submission = snapshot.data();
  const expectedSnapshotPath =
    `projects/${ownerId}/${projectId}/submissions/${submissionId}.json`;
  const expectedManifestPath =
    `projects/${ownerId}/${projectId}/submissions/${submissionId}.assets.json`;
  if (
    submission.projectId !== projectId ||
    submission.ownerId !== ownerId ||
    submission.snapshotType !== "submission" ||
    submission.versionId !== submittedVersionId ||
    submission.versionNumber !== project.submittedVersionNumber ||
    submission.snapshotPath !== expectedSnapshotPath ||
    submission.assetManifestPath !== expectedManifestPath
  ) {
    return null;
  }

  return {
    submissionId,
    versionId: submission.versionId,
    versionNumber: submission.versionNumber,
  };
}

async function removeCopiedFiles(storage, paths) {
  const errors = [];
  for (const storagePath of [...paths].reverse()) {
    try {
      await storage.file(storagePath).delete({ ignoreNotFound: true });
    } catch (error) {
      errors.push(`${storagePath}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return errors;
}

export async function withSubmissionAssetSnapshot(
  {
    db,
    storage,
    ownerId,
    projectId,
    submissionId,
    interiorData,
    structureData,
    dryRun = false,
    skipMissingAssetRecords = false,
  },
  commitSubmission,
) {
  const copiedPaths = new Set();
  const submissionRoot = `projects/${ownerId}/${projectId}/submissions/${submissionId}`;
  const manifestPath = `${submissionRoot}.assets.json`;

  try {
    if (!skipMissingAssetRecords) {
      await assertProjectAssetsAvailable({
        db,
        interiorData,
        structureData,
      });
    }
    const assetIds = collectProjectAssetIds(interiorData, structureData);
    const manifestAssets = [];

    for (const assetId of assetIds) {
      let assetSnapshot;
      try {
        assetSnapshot = await db.collection("assets").doc(assetId).get();
      } catch (error) {
        throw assetError(
          assetId,
          "",
          `the asset record could not be read${error instanceof Error ? ` (${error.message})` : ""}`,
        );
      }

      if (!assetSnapshot.exists) {
        if (skipMissingAssetRecords) continue;
        await assertProjectAssetsAvailable({
          db,
          interiorData,
          structureData,
        });
        throw assetError(assetId, "", "the asset record is missing");
      }

      const asset = assetSnapshot.data() ?? {};
      const assetName = typeof asset.name === "string" ? asset.name : "";
      const snapshotStoragePaths = {};
      const copiedBySourcePath = new Map();
      const manifestAsset = { ...asset, assetId };

      for (const field of STORAGE_REFERENCE_FIELDS) {
        const reference = asset[field];
        if (typeof reference !== "string" || !reference.trim()) continue;

        const sourcePath = resolveStoragePath(reference, storage.name);
        if (!sourcePath) {
          throw assetError(
            assetId,
            assetName,
            `Storage reference "${field}" is not a valid object in this Storage bucket`,
          );
        }

        let destinationPath = copiedBySourcePath.get(sourcePath);
        if (!destinationPath) {
          const fileName = encodeURIComponent(path.posix.basename(sourcePath));
          destinationPath =
            `${submissionRoot}/assets/${encodeURIComponent(assetId)}/${field}-${fileName}`;
          if (dryRun) {
            try {
              const [exists] = await storage.file(sourcePath).exists();
              if (!exists) {
                throw new Error("source object does not exist");
              }
            } catch (error) {
              throw assetError(
                assetId,
                assetName,
                `Storage file "${field}" could not be verified${error instanceof Error ? ` (${error.message})` : ""}`,
              );
            }
          } else {
            copiedPaths.add(destinationPath);
            try {
              await storage.file(sourcePath).copy(storage.file(destinationPath));
            } catch (error) {
              throw assetError(
                assetId,
                assetName,
                `Storage file "${field}" could not be copied${error instanceof Error ? ` (${error.message})` : ""}`,
              );
            }
          }
          copiedBySourcePath.set(sourcePath, destinationPath);
        }

        snapshotStoragePaths[field] = destinationPath;
        if (field.endsWith("_path")) manifestAsset[field] = destinationPath;
      }

      manifestAssets.push({
        ...manifestAsset,
        snapshotStoragePaths,
      });
    }

    const manifest = {
      schemaVersion: 1,
      projectId,
      ownerId,
      submissionId,
      assets: manifestAssets,
    };
    if (dryRun) return { manifestPath, manifest };
    copiedPaths.add(manifestPath);
    await storage.file(manifestPath).save(Buffer.from(JSON.stringify(manifest, null, 2)), {
      resumable: false,
      metadata: { contentType: "application/json" },
    });

    return await commitSubmission(manifestPath);
  } catch (error) {
    const cleanupErrors = await removeCopiedFiles(storage, copiedPaths);
    if (cleanupErrors.length) {
      const message = error instanceof Error ? error.message : String(error);
      const cleanupError = snapshotError(
        `${message} Snapshot cleanup also failed: ${cleanupErrors.join("; ")}`,
        500,
      );
      throw cleanupError;
    }
    throw error;
  }
}
