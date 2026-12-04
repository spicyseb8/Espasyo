import { randomUUID } from "node:crypto";
import express from "express";
import { FieldPath, FieldValue, Timestamp } from "firebase-admin/firestore";

import {
  adminAuth,
  adminDb,
  adminStorage,
} from "../firebase-admin.js";
import { collectProjectAssetIds } from "../../../shared/projectAssetIds.mjs";
import { requireRole } from "./authorization.js";
import { createNotification, getAdminRecipientUids, upsertNotification } from "./notification-service.js";
import {
  createActivityEventId,
  recordActivityEvent,
  recordProjectOpened,
} from "./activity-service.js";
import { findClientAccountByIdentifier } from "./client-account.js";
import { saveDeadlineExtensionRequest } from "./deadline-extension-request.js";
import { createReservedFloorPlanDraft } from "./floorplan-reservation.js";
import {
  createPlanAssignmentRecord,
  getAssignmentForPlan,
  planAssignmentReference,
} from "./managed-project-assignment.js";
import {
  commitPublishedFloorPlan,
  createPublishedFloorPlanRecord,
  hasConfirmedFloorPlanLayout,
  hasProjectIdCollision,
  isDraftPublishSnapshotCurrent,
  isProjectStructureSnapshotCurrent,
} from "./floorplan-publishing.js";
import {
  countExistingFloorPlans,
  isFloorPlanClientAccount,
} from "./floorplan-client-eligibility.js";
import {
  ACCESS_AGREEMENT_VERSION,
  SUBMISSION_AGREEMENT_VERSION,
  canContinueAdminStructureSave,
  canTransitionProject,
  getPhilippineDateTimeKey,
  getClientEditLockReason,
  getPublicConsentFields,
  getPublicVisibilityUpdate,
  getProjectReviewVisibilityUpdate,
  getProjectStatus,
  isCurrentProjectAcknowledgement,
  isFutureProjectDeadline,
  isValidProjectDeadline,
  resolveDraftProjectDeadline,
} from "./project-workflow.js";
import {
  isClientAssignedToPublishedProject,
  isClientAccessibleManagedProjectFileKind,
  resolveManagedProjectFilePath,
  stripManagedFileUrlFields,
} from "./managed-project-file-access.js";
import {
  findExistingSubmission,
  withSubmissionAssetSnapshot,
} from "./submission-asset-snapshot.js";
import {
  assertProjectAssetsAvailable,
} from "./project-asset-availability.js";
import { coordinateProjectAssetUsage } from "./project-asset-usage.js";
import {
  createPublicGalleryResponse,
  createPublicGalleryItems,
  createPublicProjectSnapshot,
  getPublicGalleryPageOptions,
  hasApprovedConsentSnapshot,
  isPubliclyEligibleProject,
  isRemovedDesignProject,
  isSafePublicThumbnailPath,
} from "./public-project-access.js";

const router = express.Router();
const PROJECTS = "projects";
const USERS = "users";
const EMPLOYEES = "adminEmployees";
const ASSIGNMENTS = "adminManagedProjectAssignments";
const DRAFTS = "adminManagedFloorPlanDrafts";
const PROJECT_ACTIVITY = "projectActivity";
const PROJECT_VERSIONS = "projectVersions";
const PROJECT_SUBMISSIONS = "projectSubmissions";
const DESIGN_PROJECTS = "designProjects";
const PUBLIC_DESIGN_COUNTER = "public-design-inspirations";
const MAX_STRUCTURE_BYTES = 10 * 1024 * 1024;
const SUBMISSION_ASSET_URL_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function getDefaultDesignName(project, fallbackNumber = 1) {
  const number = Number.isSafeInteger(project?.publicNumber) && project.publicNumber > 0
    ? project.publicNumber
    : fallbackNumber;
  return `Design Inspiration #${number}`;
}

function getNextDesignNumber(counterSnapshot, minimum = 0) {
  const previousNumber = counterSnapshot.exists
    ? Number(counterSnapshot.data().lastSequence ?? 0)
    : 0;
  if (
    !Number.isSafeInteger(previousNumber) ||
    previousNumber < 0 ||
    !Number.isSafeInteger(minimum) ||
    minimum < 0
  ) {
    throw httpError(500, "The public design number counter is invalid.");
  }
  const nextNumber = Math.max(previousNumber, minimum) + 1;
  if (!Number.isSafeInteger(nextNumber)) {
    throw httpError(500, "Unable to generate another public design number.");
  }
  return nextNumber;
}

async function getDesignProjectRecords(projectIds) {
  const records = new Map();
  const collection = adminDb.collection(DESIGN_PROJECTS);
  for (let index = 0; index < projectIds.length; index += 500) {
    const references = projectIds
      .slice(index, index + 500)
      .map(projectId => collection.doc(projectId));
    if (references.length === 0) continue;
    const snapshots = await adminDb.getAll(...references);
    for (const snapshot of snapshots) {
      if (snapshot.exists) records.set(snapshot.id, snapshot.data());
    }
  }
  return records;
}

async function sendWorkflowNotification({ eventKey, eventType, category = "Projects", title, message, actor, projectId, recipients, clientAction }) {
  try {
    const notification = {
      eventKey, eventType, category, title, message,
      actorUid: actor?.uid || null, actorName: actor?.name || "Espasyo",
      targetType: "project", targetId: projectId, projectId, recipients,
    };
    if (clientAction) {
      await upsertNotification(adminDb, { eventKey, recipients, projectId, ...clientAction });
    } else {
      await createNotification(adminDb, notification);
    }
  } catch (error) {
    console.error(`Project ${eventType} succeeded, but its notification could not be saved:`, error);
  }
}

async function notifyProjectAdmins(event, projectId, actor, message) {
  await sendWorkflowNotification({ ...event, actor, projectId, message, recipients: await getAdminRecipientUids(adminDb) });
}

async function notifyProjectClient(event, projectId, ownerId, actor, message) {
  await sendWorkflowNotification({ ...event, actor, projectId, message, recipients: [ownerId] });
}

async function getClientActor(uid) {
  try {
    const profile = await findClientAccountByIdentifier(adminDb, uid);
    const data = profile?.data || {};
    const fallbackId = profile?.id || uid;
    const shortId = fallbackId.length > 6 ? fallbackId.slice(-6) : fallbackId;
    return {
      uid,
      name: normalizedString(data.full_name) ||
        normalizedString(data.name) ||
        normalizedString(data.companyName) ||
        normalizedString(data.company_name) ||
        normalizedString(data.email) ||
        `Client #${shortId}`,
    };
  } catch {
    const shortId = uid.length > 6 ? uid.slice(-6) : uid;
    return { uid, name: `Client #${shortId}` };
  }
}

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function sendFailure(res, error, fallback) {
  if (Number.isInteger(error?.status)) {
    return res.status(error.status).json({ success: false, message: error.message });
  }
  console.error(fallback, error);
  return res.status(500).json({ success: false, message: fallback });
}

function normalizedString(value) {
  return typeof value === "string" ? value.trim() : "";
}

function isRecord(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function validateName(value, maximumLength = 120) {
  const name = normalizedString(value);
  if (!name) throw httpError(400, "A floor-plan name is required.");
  if (name.length > maximumLength) {
    throw httpError(400, `The floor-plan name must be ${maximumLength} characters or fewer.`);
  }
  return name;
}

function validateStructure(value, projectId, ownerId, projectName) {
  if (!isRecord(value)) throw httpError(400, "Floor-plan data must be a JSON object.");
  if (value.projectId !== projectId || value.ownerId !== ownerId) {
    throw httpError(400, "Floor-plan IDs do not match the selected record.");
  }
  if (value.projectName !== projectName) {
    throw httpError(400, "Floor-plan JSON and project name must match.");
  }
  for (const field of ["walls", "corners", "doors", "windows", "openings"]) {
    if (!Array.isArray(value[field])) {
      throw httpError(400, `Floor-plan ${field} data must be an array.`);
    }
  }
  const serialized = JSON.stringify(stripManagedFileUrlFields(value));
  if (Buffer.byteLength(serialized, "utf8") > MAX_STRUCTURE_BYTES) {
    throw httpError(413, "Floor-plan data exceeds the 10 MB limit.");
  }
  return serialized;
}

function timestampToIso(value) {
  if (value && typeof value.toDate === "function") {
    return value.toDate().toISOString();
  }
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string") return value;
  return null;
}

async function uploadJson(path, json) {
  await adminStorage.file(path).save(Buffer.from(json, "utf8"), {
    resumable: false,
    metadata: {
      contentType: "application/json",
    },
  });
}

async function deleteStorageObject(path) {
  await adminStorage.file(path).delete({ ignoreNotFound: true });
}

async function loadJson(path) {
  const [contents] = await adminStorage.file(path).download();
  try {
    return JSON.parse(contents.toString("utf8"));
  } catch (error) {
    throw httpError(500, "Saved floor-plan JSON is invalid.");
  }
}

function getTodayInManila() {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const year = parts.find(part => part.type === "year")?.value;
  const month = parts.find(part => part.type === "month")?.value;
  const day = parts.find(part => part.type === "day")?.value;
  return `${year}-${month}-${day}`;
}

function recordProjectActivity(transaction, projectId, actor, action, details = {}) {
  const reference = adminDb.collection(PROJECT_ACTIVITY).doc(randomUUID());
  const targetUserUid = details.targetUserUid ??
    details.newValue?.ownerId ??
    (actor.role === "client" ? actor.uid : undefined);
  const projectName = normalizedString(details.projectName ?? details.newValue?.projectName);
  const activity = {
    projectId,
    actorUid: actor.uid,
    actorId: actor.uid,
    actorRole: actor.role,
    ...(normalizedString(actor.name) ? { actorName: normalizedString(actor.name) } : {}),
    action,
    activityType: action,
    ...(projectName ? { projectName } : {}),
    ...(targetUserUid ? { targetUserUid } : {}),
    createdAt: FieldValue.serverTimestamp(),
  };
  for (const [key, value] of Object.entries(details)) {
    if (value !== undefined) activity[key] = value;
  }
  transaction.create(reference, activity);
}

function assertAssignedClient(project, assignment, projectId, ownerId) {
  if (!assignment.exists || !isClientAssignedToPublishedProject(
    { ...project, projectId: normalizedString(project.projectId) || projectId },
    assignment.data(),
    projectId,
    ownerId,
  )) {
    throw httpError(403, "This published project is not assigned to the signed-in client.");
  }
}

function getInteriorStoragePath(project, ownerId, projectId) {
  const path = normalizedString(project.interiorJsonPath);
  if (!path) return "";
  const legacyPath = `projects/${ownerId}/${projectId}.interior.json`;
  const versionPath = `projects/${ownerId}/${projectId}/versions/`;
  if (path !== legacyPath && !path.startsWith(versionPath)) {
    throw httpError(409, "Saved interior design path does not match this project.");
  }
  return path;
}

async function reserveNextProjectId(transaction, year) {
  const counterReference = adminDb.collection("idCounters").doc(`projects-${year}`);
  const counterSnapshot = await transaction.get(counterReference);
  const storedSequence = counterSnapshot.exists
    ? Number(counterSnapshot.data().lastSequence ?? 0)
    : 0;
  if (!Number.isSafeInteger(storedSequence) || storedSequence < 0) {
    throw httpError(500, "The project ID counter is invalid.");
  }

  let nextSequence = storedSequence + 1;
  let projectId = formatProjectId(nextSequence, year);
  let projectReference = adminDb.collection(PROJECTS).doc(projectId);
  let projectSnapshot = await transaction.get(projectReference);
  while (projectSnapshot.exists) {
    nextSequence += 1;
    if (!Number.isSafeInteger(nextSequence)) {
      throw httpError(500, "Unable to generate another project ID.");
    }
    projectId = formatProjectId(nextSequence, year);
    projectReference = adminDb.collection(PROJECTS).doc(projectId);
    projectSnapshot = await transaction.get(projectReference);
  }

  transaction.set(counterReference, {
    lastSequence: nextSequence,
    year,
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
  return { projectId, projectReference };
}

function formatProjectId(sequence, year) {
  return `PRJ-${String(sequence).padStart(3, "0")}${String(year % 100).padStart(2, "0")}`;
}

function currentYearInManila() {
  return Number(new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Manila",
    year: "numeric",
  }).format(new Date()));
}

async function authenticateClient(req, res, next) {
  const authorization = req.get("authorization") ?? "";
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return res.status(401).json({ success: false, message: "Sign in to save this project." });
  }

  try {
    const token = await adminAuth.verifyIdToken(match[1], true);
    const account = await findClientAccountByIdentifier(adminDb, token.uid);
    if (!account) {
      return res.status(403).json({ success: false, message: "An active client account is required." });
    }
    req.clientUser = { uid: token.uid };
    return next();
  } catch (error) {
    console.error("Client token verification failed:", error);
    return res.status(401).json({ success: false, message: "Your session is invalid. Sign in again." });
  }
}

async function createClientWelcomeNotification(req, res) {
  try {
    const profile = await findClientAccountByIdentifier(adminDb, req.clientUser.uid);
    await createNotification(adminDb, {
      eventKey: `client-welcome:${req.clientUser.uid}`, eventType: "client-welcome", category: "Accounts",
      title: "Welcome to Espasyo!", message: "Your account has been successfully created. Welcome to Espasyo!",
      actorUid: null, actorName: "Espasyo", targetType: "account", targetId: profile?.id || req.clientUser.uid,
      recipients: [req.clientUser.uid],
    });
    return res.json({ success: true });
  } catch (error) {
    return sendFailure(res, error, "Unable to prepare the welcome notification.");
  }
}

async function createDraft(req, res) {
  try {
    const requestedOwnerId = normalizedString(req.body?.ownerId);
    const projectName = validateName(req.body?.projectName, 80);
    if (!requestedOwnerId) throw httpError(400, "A client account is required.");
    const clientAccount = await findClientAccountByIdentifier(
      adminDb,
      requestedOwnerId,
      { requireActive: false },
    );
    if (!clientAccount) {
      throw httpError(409, "This client account is not eligible for a floor plan.");
    }
    const ownerId = clientAccount.uid;
    const draftId = randomUUID();
    const record = {
      draftId,
      projectName,
      intendedClientId: ownerId,
      intendedClientAccountId: clientAccount.id,
      createdBy: req.adminUser.uid,
      creatorName: req.adminUser.name,
      workflowType: "admin-managed",
      structuralOwner: "admin",
      structuralStatus: "draft",
      structuralRevision: 0,
      structureInitialized: false,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };
    await createReservedFloorPlanDraft(adminDb, {
      ownerId,
      draftId,
      draftRecord: record,
    });
    await notifyProjectClient({ eventKey: `floor-plan-created:${draftId}`, eventType: "floor-plan-created", title: `${projectName} is being prepared` }, draftId, ownerId, req.adminUser, `Admin ${req.adminUser.name || "Unknown"} is preparing "${projectName}". Please wait.`);
    await notifyProjectAdmins({ eventKey: `floor-plan-created-admin:${draftId}`, eventType: "floor-plan-created", title: "Floor plan preparation started" }, draftId, req.adminUser, `Admin ${req.adminUser.name || "Unknown"} started a floor plan for ${clientAccount.name || "a client"}.`);
    return res.status(201).json({ success: true, draft: { ...record, draftId } });
  } catch (error) {
    return sendFailure(res, error, "Unable to create the floor-plan draft.");
  }
}

async function searchClients(req, res) {
  try {
    const search = normalizedString(req.query.search).toLocaleLowerCase();
    const [usersSnapshot, projectsSnapshot, employeesSnapshot, draftsSnapshot] = await Promise.all([
      adminDb.collection(USERS).get(),
      adminDb.collection(PROJECTS).get(),
      adminDb.collection(EMPLOYEES).get(),
      adminDb.collection(DRAFTS).get(),
    ]);

    const projectRecords = projectsSnapshot.docs.map(document => ({
      id: document.id,
      ...document.data(),
    }));
    const draftRecords = draftsSnapshot.docs.map(document => ({
      id: document.id,
      ...document.data(),
    }));
    const employeeUids = new Set(
      employeesSnapshot.docs
        .flatMap(document => [
          document.id,
          normalizedString(document.data().uid),
        ])
        .filter(Boolean)
    );
    const clients = [];

    for (const document of usersSnapshot.docs) {
      const data = document.data();
      const uid = normalizedString(data.uid) || document.id;
      const name = normalizedString(data.full_name) || normalizedString(data.name) || "Unknown User";
      const email = normalizedString(data.email);
      if (search && !`${name} ${email}`.toLocaleLowerCase().includes(search)) continue;

      const ownerIdentifiers = [...new Set([uid, document.id])];
      const projectCount = countExistingFloorPlans({
        identifiers: ownerIdentifiers,
        projects: projectRecords,
        drafts: draftRecords,
      });
      if (!isFloorPlanClientAccount(data, ownerIdentifiers, employeeUids)) {
        continue;
      }
      clients.push({
        id: document.id,
        uid,
        name,
        email: email || undefined,
        projectCount,
      });
    }

    clients.sort((first, second) => first.name.localeCompare(second.name));
    return res.json({
      success: true,
      clients,
    });
  } catch (error) {
    return sendFailure(res, error, "Unable to search eligible client accounts.");
  }
}

function mapProject(
  document,
  ownerNames,
  creatorNames,
  assignmentByPlan,
  ownerEmails = new Map(),
  designProject = null,
  fallbackDesignNumber = 1,
) {
  const data = document.data();
  const projectId = typeof data.projectId === "string" ? data.projectId : document.id;
  const isManaged = data.workflowType === "admin-managed";
  const isDesignProject = getProjectStatus(data) === "approved" && data.publicConsent === true;
  return {
    projectId,
    projectName: typeof data.projectName === "string" ? data.projectName : "Unnamed Project",
    ownerId: typeof data.ownerId === "string" ? data.ownerId : "",
    ownerName: ownerNames.get(data.ownerId) ?? "Unknown User",
    workflowType: data.workflowType === "admin-managed" ? "admin-managed" : "legacy",
    structuralOwner: data.structuralOwner === "admin" ? "admin" : undefined,
    structuralStatus: data.structuralStatus === "draft" || data.structuralStatus === "published"
      ? data.structuralStatus
      : undefined,
    structuralRevision: Number.isSafeInteger(data.structuralRevision) ? data.structuralRevision : undefined,
    publishedStructuralRevision: Number.isSafeInteger(data.publishedStructuralRevision)
      ? data.publishedStructuralRevision
      : undefined,
    structureInitialized: typeof data.structureInitialized === "boolean" ? data.structureInitialized : undefined,
    createdBy: typeof data.createdBy === "string" ? data.createdBy : undefined,
    creatorName: creatorNames.get(data.createdBy) ?? (typeof data.creatorName === "string" ? data.creatorName : undefined),
    intendedClientId: typeof data.intendedClientId === "string" ? data.intendedClientId : undefined,
    intendedClientEmail: ownerEmails.get(data.intendedClientId ?? data.ownerId),
    recordType: "project",
    ...(isManaged
      ? {
          hasPublishedStructure: typeof data.jsonPath === "string" && Boolean(data.jsonPath),
          hasDraftStructure: typeof data.draftJsonPath === "string" && Boolean(data.draftJsonPath),
          hasInterior: Boolean(data.interiorJsonPath || data.interiorJsonUrl),
        }
      : {
          jsonPath: typeof data.jsonPath === "string" ? data.jsonPath : "",
          jsonUrl: typeof data.jsonUrl === "string" ? data.jsonUrl : "",
          interiorJsonPath: typeof data.interiorJsonPath === "string" ? data.interiorJsonPath : undefined,
          interiorJsonUrl: typeof data.interiorJsonUrl === "string" ? data.interiorJsonUrl : undefined,
        }),
    clientDesignStarted: typeof data.clientDesignStarted === "boolean" ? data.clientDesignStarted : undefined,
    clientDesignStartedAt: timestampToIso(data.clientDesignStartedAt),
    projectStatus: getProjectStatus(data),
    publicConsent: data.publicConsent === true,
    publicConsentAt: timestampToIso(data.publicConsentAt),
    isPublic: data.isPublic === true,
    ...(isDesignProject ? {
      designName: typeof designProject?.designName === "string" && designProject.designName.trim()
        ? designProject.designName.trim()
        : getDefaultDesignName(data, fallbackDesignNumber),
      removedAt: designProject?.removedAt == null
        ? null
        : timestampToIso(designProject.removedAt),
    } : {}),
    currentDesignVersionId: typeof data.currentDesignVersionId === "string" ? data.currentDesignVersionId : undefined,
    currentDesignVersionNumber: Number.isSafeInteger(data.currentDesignVersionNumber)
      ? data.currentDesignVersionNumber
      : undefined,
    submittedVersionId: typeof data.submittedVersionId === "string" ? data.submittedVersionId : undefined,
    submittedAt: timestampToIso(data.submittedAt),
    submittedVersionNumber: Number.isSafeInteger(data.submittedVersionNumber) ? data.submittedVersionNumber : undefined,
    ...(isManaged ? {
      submittedSubmissionId: typeof data.submittedSubmissionId === "string" ? data.submittedSubmissionId : undefined,
      approvedSubmissionId: typeof data.approvedSubmissionId === "string" ? data.approvedSubmissionId : undefined,
    } : {}),
    ...(isManaged ? {} : {
      submittedSnapshotPath: typeof data.submittedSnapshotPath === "string" ? data.submittedSnapshotPath : undefined,
      submittedSnapshotUrl: typeof data.submittedSnapshotUrl === "string" ? data.submittedSnapshotUrl : undefined,
    }),
    approvedAt: timestampToIso(data.approvedAt),
    approvedBy: typeof data.approvedBy === "string" ? data.approvedBy : undefined,
    approvedByName: typeof data.approvedByName === "string" ? data.approvedByName : undefined,
    approvedVersionNumber: Number.isSafeInteger(data.approvedVersionNumber) ? data.approvedVersionNumber : undefined,
    ...(isManaged ? {} : {
      approvedSnapshotPath: typeof data.approvedSnapshotPath === "string" ? data.approvedSnapshotPath : undefined,
      approvedSnapshotUrl: typeof data.approvedSnapshotUrl === "string" ? data.approvedSnapshotUrl : undefined,
    }),
    approvedVersionId: typeof data.approvedVersionId === "string" ? data.approvedVersionId : undefined,
    revisionFeedback: typeof data.revisionFeedback === "string" ? data.revisionFeedback : undefined,
    revisionRequestedAt: timestampToIso(data.revisionRequestedAt),
    lifecycleAssignmentId: assignmentByPlan.get(projectId) ?? null,
    thumbnailPath: typeof data.thumbnailPath === "string" ? data.thumbnailPath : undefined,
    thumbnailUrl: typeof data.thumbnailUrl === "string" ? data.thumbnailUrl : undefined,
    schemaVersion: typeof data.schemaVersion === "number" ? data.schemaVersion : 1,
    createdAt: timestampToIso(data.createdAt),
    updatedAt: timestampToIso(data.updatedAt),
    totalCost: Number.isFinite(Number(data.totalCost)) ? Number(data.totalCost) : undefined,
    estimatedCost: Number.isFinite(Number(data.estimatedCost)) ? Number(data.estimatedCost) : undefined,
    deadline: typeof data.deadline === "string" ? data.deadline : null,
    deadlineExtensionRequest: mapDeadlineExtensionRequest(data.deadlineExtensionRequest),
  };
}

function mapDeadlineExtensionRequest(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  if (value.status !== "pending" && value.status !== "handled") return null;
  return {
    status: value.status,
    requestedBy: typeof value.requestedBy === "string" ? value.requestedBy : "",
    requestedByName: typeof value.requestedByName === "string" ? value.requestedByName : "",
    reason: typeof value.reason === "string" ? value.reason : null,
    requestedAt: timestampToIso(value.requestedAt),
    ...(value.handledAt !== undefined ? { handledAt: timestampToIso(value.handledAt) } : {}),
    ...(value.handledBy !== undefined ? {
      handledBy: typeof value.handledBy === "string" ? value.handledBy : null,
    } : {}),
  };
}

async function getAdminProjects(req, res, includeDrafts) {
  try {
    const [projectsSnapshot, usersSnapshot, employeesSnapshot, assignmentsSnapshot, draftsSnapshot] =
      await Promise.all([
        adminDb.collection(PROJECTS).get(),
        adminDb.collection(USERS).get(),
        adminDb.collection(EMPLOYEES).get(),
        adminDb.collection(ASSIGNMENTS).get(),
        includeDrafts ? adminDb.collection(DRAFTS).get() : Promise.resolve({ docs: [] }),
      ]);

    const ownerNames = new Map();
    const ownerEmails = new Map();
    for (const document of usersSnapshot.docs) {
      const data = document.data();
      const uid = normalizedString(data.uid) || document.id;
      ownerNames.set(uid, normalizedString(data.full_name) || normalizedString(data.name) || "Unknown client");
      if (typeof data.email === "string" && data.email.trim()) ownerEmails.set(uid, data.email.trim());
    }
    const creatorNames = new Map();
    for (const document of employeesSnapshot.docs) {
      const data = document.data();
      const uid = normalizedString(data.uid);
      const displayName = normalizedString(data.name) || normalizedString(data.full_name);
      if (uid && displayName) creatorNames.set(uid, displayName);
    }
    const assignmentByPlan = new Map();
    for (const document of assignmentsSnapshot.docs) {
      const assignment = document.data();
      if (typeof assignment.projectId === "string" && assignment.projectId) {
        assignmentByPlan.set(assignment.projectId, assignment.projectId);
      }
      if (typeof assignment.draftId === "string" && assignment.draftId) {
        assignmentByPlan.set(assignment.draftId, assignment.draftId);
      }
    }
    const designProjectDocs = projectsSnapshot.docs.filter(document => {
      const data = document.data();
      return getProjectStatus(data) === "approved" && data.publicConsent === true;
    });
    const designProjectIds = designProjectDocs.map(document =>
      typeof document.data().projectId === "string" ? document.data().projectId : document.id
    );
    const designProjects = await getDesignProjectRecords(designProjectIds);
    const needsFallbackNumber = designProjectDocs.some(document => {
      const projectId = typeof document.data().projectId === "string"
        ? document.data().projectId
        : document.id;
      const data = document.data();
      const record = designProjects.get(projectId);
      return !record?.designName?.trim() &&
        !(Number.isSafeInteger(data.publicNumber) && data.publicNumber > 0);
    });
    const counterSnapshot = needsFallbackNumber
      ? await adminDb.collection("idCounters").doc(PUBLIC_DESIGN_COUNTER).get()
      : null;
    let fallbackNumber = counterSnapshot?.exists
      ? Number(counterSnapshot.data().lastSequence ?? 0)
      : 0;
    if (!Number.isSafeInteger(fallbackNumber) || fallbackNumber < 0) {
      throw httpError(500, "The public design number counter is invalid.");
    }
    for (const document of designProjectDocs) {
      const data = document.data();
      if (Number.isSafeInteger(data.publicNumber) && data.publicNumber > fallbackNumber) {
        fallbackNumber = data.publicNumber;
      }
    }
    const fallbackNumbers = new Map();
    for (const document of [...designProjectDocs].sort((first, second) =>
      first.id.localeCompare(second.id)
    )) {
      const data = document.data();
      const projectId = typeof data.projectId === "string" ? data.projectId : document.id;
      if (
        !designProjects.get(projectId)?.designName?.trim() &&
        !(Number.isSafeInteger(data.publicNumber) && data.publicNumber > 0)
      ) {
        fallbackNumbers.set(projectId, ++fallbackNumber);
      }
    }
    const projects = projectsSnapshot.docs
      .map(document => {
        const projectId = typeof document.data().projectId === "string"
          ? document.data().projectId
          : document.id;
        return mapProject(
          document,
          ownerNames,
          creatorNames,
          assignmentByPlan,
          ownerEmails,
          designProjects.get(projectId) ?? null,
          fallbackNumbers.get(projectId) ?? 1,
        );
      })
      .filter(project =>
        !includeDrafts ||
        (project.workflowType === "admin-managed" && project.structuralStatus === "draft")
      );

    if (includeDrafts) {
      for (const document of draftsSnapshot.docs) {
        const draft = document.data();
        if (
          (typeof draft.publishedProjectId === "string" && draft.publishedProjectId) ||
          (draft.structuralStatus !== undefined && draft.structuralStatus !== "draft")
        ) {
          continue;
        }
        const ownerId = typeof draft.intendedClientId === "string" ? draft.intendedClientId : "";
        projects.push({
          projectId: document.id,
          projectName: typeof draft.projectName === "string" ? draft.projectName : "Unnamed Project",
          ownerId,
          ownerName: ownerId ? ownerNames.get(ownerId) ?? "Unknown client" : "Unassigned",
          workflowType: "admin-managed",
          structuralOwner: "admin",
          structuralStatus: "draft",
          structuralRevision: Number.isSafeInteger(draft.structuralRevision) ? draft.structuralRevision : 0,
          structureInitialized: draft.structureInitialized === true,
          createdBy: typeof draft.createdBy === "string" ? draft.createdBy : undefined,
          creatorName: creatorNames.get(draft.createdBy) ??
            (typeof draft.creatorName === "string" ? draft.creatorName : undefined),
          intendedClientId: ownerId,
          intendedClientEmail: ownerEmails.get(ownerId),
          recordType: "draft",
          thumbnailPath: typeof draft.thumbnailPath === "string" ? draft.thumbnailPath : undefined,
          thumbnailUrl: typeof draft.thumbnailUrl === "string" ? draft.thumbnailUrl : undefined,
          hasDraftStructure: typeof draft.draftJsonPath === "string" && Boolean(draft.draftJsonPath),
          schemaVersion: 1,
          createdAt: timestampToIso(draft.createdAt),
          updatedAt: timestampToIso(draft.updatedAt),
          deadline: typeof draft.deadline === "string" ? draft.deadline : null,
          lifecycleAssignmentId: assignmentByPlan.get(document.id) ?? null,
        });
      }
    }

    projects.sort((first, second) =>
      new Date(second.updatedAt ?? 0).getTime() - new Date(first.updatedAt ?? 0).getTime()
    );
    const responseProjects = includeDrafts
      ? projects.filter(project => project.structuralStatus === "draft")
      : projects;
    return res.json({ success: true, projects: responseProjects });
  } catch (error) {
    return sendFailure(res, error, "Unable to load floor-plan projects.");
  }
}

async function getProject(req, res) {
  try {
    const projectId = normalizedString(req.params.projectId);
    if (!projectId) throw httpError(400, "Project ID is required.");
    const reference = adminDb.collection(PROJECTS).doc(projectId);
    const snapshot = await reference.get();
    if (!snapshot.exists) throw httpError(404, "Project does not exist.");
    const [usersSnapshot, employeesSnapshot, assignmentSnapshot] = await Promise.all([
      adminDb.collection(USERS).get(),
      adminDb.collection(EMPLOYEES).get(),
      getAssignmentForPlan(adminDb, projectId, normalizedString(snapshot.data().ownerId), {
        planType: "project",
      }),
    ]);
    const ownerNames = new Map();
    for (const document of usersSnapshot.docs) {
      const data = document.data();
      ownerNames.set(normalizedString(data.uid) || document.id, normalizedString(data.full_name) || normalizedString(data.name) || "Unknown User");
    }
    const creatorNames = new Map();
    for (const document of employeesSnapshot.docs) {
      const data = document.data();
      if (typeof data.uid === "string") creatorNames.set(data.uid, data.name ?? data.full_name ?? "Unknown Administrator");
    }
    const ownerId = snapshot.data().ownerId;
    const assignmentByPlan = new Map([[projectId, assignmentSnapshot.exists ? projectId : null]]);
    const designProjects = await getDesignProjectRecords(
      getProjectStatus(snapshot.data()) === "approved" && snapshot.data().publicConsent === true
        ? [projectId]
        : [],
    );
    return res.json({
      success: true,
      project: mapProject(
        snapshot,
        ownerNames,
        creatorNames,
        assignmentByPlan,
        new Map(),
        designProjects.get(projectId) ?? null,
      ),
    });
  } catch (error) {
    return sendFailure(res, error, "Unable to load project.");
  }
}

async function getAdminAccountProjects(req, res) {
  try {
    const accountId = normalizedString(req.params.accountId);
    if (!accountId) throw httpError(400, "Client account ID is required.");
    const users = adminDb.collection(USERS);
    const accountDocument = await users.doc(accountId).get();
    const accountSnapshot = accountDocument.exists
      ? null
      : await users.where("uid", "==", accountId).limit(1).get();
    const userDocument = accountDocument.exists ? accountDocument : accountSnapshot?.docs[0];
    if (!userDocument) throw httpError(404, "Client account does not exist.");
    const userData = userDocument.data();
    const ownerId = normalizedString(userData.uid) || userDocument.id;
    const [projectsSnapshot, employeesSnapshot] = await Promise.all([
      adminDb.collection(PROJECTS).where("ownerId", "==", ownerId).get(),
      adminDb.collection(EMPLOYEES).get(),
    ]);
    const assignmentSnapshots = await Promise.all(projectsSnapshot.docs.map(document =>
      getAssignmentForPlan(
        adminDb,
        typeof document.data().projectId === "string" ? document.data().projectId : document.id,
        ownerId,
        { planType: "project" },
      )
    ));
    const ownerNames = new Map([[ownerId, normalizedString(userData.full_name) || normalizedString(userData.name) || "Unknown User"]]);
    const creatorNames = new Map();
    for (const document of employeesSnapshot.docs) {
      const data = document.data();
      if (typeof data.uid === "string") {
        creatorNames.set(data.uid, data.name ?? data.full_name ?? "Unknown Administrator");
      }
    }
    const assignmentByPlan = new Map(projectsSnapshot.docs.map((document, index) => {
      const projectId = typeof document.data().projectId === "string"
        ? document.data().projectId
        : document.id;
      return [projectId, assignmentSnapshots[index].exists ? projectId : null];
    }));
    const designProjectDocs = projectsSnapshot.docs.filter(document => {
      const data = document.data();
      return getProjectStatus(data) === "approved" && data.publicConsent === true;
    });
    const designProjectIds = designProjectDocs.map(document =>
      typeof document.data().projectId === "string" ? document.data().projectId : document.id
    );
    const designProjects = await getDesignProjectRecords(designProjectIds);
    const projects = projectsSnapshot.docs
      .map(document => {
        const projectId = typeof document.data().projectId === "string"
          ? document.data().projectId
          : document.id;
        return mapProject(
          document,
          ownerNames,
          creatorNames,
          assignmentByPlan,
          new Map(),
          designProjects.get(projectId) ?? null,
        );
      })
      .sort((first, second) =>
        new Date(second.updatedAt ?? 0).getTime() - new Date(first.updatedAt ?? 0).getTime()
      );
    return res.json({ success: true, projects });
  } catch (error) {
    return sendFailure(res, error, "Unable to load client projects.");
  }
}

async function getDraft(req, res) {
  try {
    const draftId = normalizedString(req.params.draftId);
    const reference = adminDb.collection(DRAFTS).doc(draftId);
    const snapshot = await reference.get();
    if (!snapshot.exists) throw httpError(404, "Floor-plan draft does not exist.");
    const draft = snapshot.data();
    const projectData = draft.draftJsonPath
      ? stripManagedFileUrlFields(await loadJson(draft.draftJsonPath))
      : null;
    const clientAccount = await findClientAccountByIdentifier(
      adminDb,
      draft.intendedClientId,
      { requireActive: false },
    );
    const clientData = clientAccount?.data;
    const {
      draftJsonPath: _draftJsonPath,
      draftJsonUrl: _draftJsonUrl,
      ...safeDraft
    } = draft;
    return res.json({
      success: true,
      draft: {
        draftId,
        ...safeDraft,
        intendedClientName: clientData?.full_name ?? clientData?.name ?? "Unknown User",
        projectData,
      },
    });
  } catch (error) {
    return sendFailure(res, error, "Unable to load floor-plan draft.");
  }
}

async function saveDraft(req, res) {
  const draftId = normalizedString(req.params.draftId);
  const reference = adminDb.collection(DRAFTS).doc(draftId);
  let uploadedPath;

  try {
    const projectName = validateName(req.body?.projectName);
    const snapshot = await reference.get();
    if (!snapshot.exists) throw httpError(404, "Floor-plan draft does not exist.");
    const draft = snapshot.data();
    if (draft.createdBy !== req.adminUser.uid) {
      throw httpError(403, "Only the administrator who created this draft may save it.");
    }
    if (draft.publishedProjectId) {
      throw httpError(409, "This draft has already been published.");
    }
    if (draft.deleting === true) {
      throw httpError(409, "This draft is being deleted.");
    }
    const revision = Number(req.body?.revision);
    if (!Number.isSafeInteger(revision) || revision < 1) {
      throw httpError(400, "A positive floor-plan revision is required.");
    }
    const deadlineResult = resolveDraftProjectDeadline(
      normalizedString(req.body?.deadline),
      normalizedString(draft.deadline),
      getTodayInManila(),
    );
    if (!deadlineResult.valid) {
      throw httpError(400, "Choose a project deadline after today.");
    }
    const deadline = deadlineResult.deadline;
    const ownerId = normalizedString(draft.intendedClientId);
    const projectData = req.body?.projectData;
    const json = validateStructure(projectData, draftId, ownerId, projectName);
    const storagePath = `adminManagedFloorPlanDrafts/${req.adminUser.uid}/${draftId}/draft-r${revision}-${randomUUID()}.json`;
    uploadedPath = storagePath;
    await uploadJson(storagePath, json);

    await adminDb.runTransaction(async transaction => {
      const currentSnapshot = await transaction.get(reference);
      if (!currentSnapshot.exists) throw httpError(404, "Floor-plan draft was removed during save.");
      const current = currentSnapshot.data();
      if (current.createdBy !== req.adminUser.uid || current.publishedProjectId || current.deleting === true) {
        throw httpError(403, "Draft ownership or status changed during save.");
      }
      transaction.set(reference, {
        projectName,
        structuralRevision: revision,
        structureInitialized: true,
        draftJsonPath: storagePath,
        draftJsonUrl: FieldValue.delete(),
        ...(deadline ? { deadline } : {}),
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
    });
    return res.json({ success: true, draftId, revision });
  } catch (error) {
    if (uploadedPath) {
      try {
        await deleteStorageObject(uploadedPath);
      } catch (cleanupError) {
        console.error("Floor-plan draft save failed and its upload could not be removed:", cleanupError);
        return res.status(500).json({ success: false, message: "Draft save failed; cleanup of its temporary upload could not be confirmed." });
      }
    }
    return sendFailure(res, error, "Unable to save floor-plan draft.");
  }
}

async function publishDraft(req, res) {
  const draftId = normalizedString(req.params.draftId);
  const reference = adminDb.collection(DRAFTS).doc(draftId);
  let uploadedPath;
  try {
    const initialSnapshot = await reference.get();
    if (!initialSnapshot.exists) throw httpError(404, "Floor-plan draft does not exist.");
    const initial = initialSnapshot.data();
    if (initial.createdBy !== req.adminUser.uid) {
      throw httpError(403, "Only the administrator who created this draft may publish it.");
    }
    if (initial.publishedProjectId) {
      return res.json({ success: true, projectId: initial.publishedProjectId, alreadyPublished: true });
    }
    if (initial.deleting === true) {
      throw httpError(409, "This draft is being deleted.");
    }
    const deadline = normalizedString(req.body?.deadline) ||
      normalizedString(initial.deadline);
    if (!isFutureProjectDeadline(deadline, getTodayInManila())) {
      throw httpError(400, "Choose a valid project deadline after today before publishing.");
    }
    const projectName = validateName(req.body?.projectName ?? initial.projectName);
    const ownerId = normalizedString(initial.intendedClientId);
    const sourceData = req.body?.projectData ?? (
      initial.draftJsonPath ? await loadJson(initial.draftJsonPath) : null
    );
    if (!sourceData) throw httpError(400, "Save the draft before publishing it.");
    if (!hasConfirmedFloorPlanLayout(sourceData)) {
      throw httpError(400, "Confirm the layout on every floor before publishing.");
    }
    const year = currentYearInManila();
    const revision = Math.max(1, Number(initial.structuralRevision) || 1);
    validateStructure(sourceData, draftId, ownerId, projectName);
    const publishedTemplate = {
      ...sourceData,
      projectName,
      ownerId,
      workflowType: "admin-managed",
      structuralOwner: "admin",
      structuralStatus: "published",
      structuralRevision: revision,
      publishedStructuralRevision: revision,
      blueprint: null,
    };

    // Reserve the generated ID before upload; a transaction below rechecks uniqueness.
    const reservedId = await adminDb.runTransaction(async transaction => {
      const { projectId: nextProjectId } = await reserveNextProjectId(transaction, year);
      return nextProjectId;
    });
    const publishedData = {
      ...publishedTemplate,
      projectId: reservedId,
    };
    const finalJson = validateStructure(publishedData, reservedId, ownerId, projectName);
    await assertProjectAssetsAvailable({
      db: adminDb,
      structureData: publishedData,
    });
    const publishedStructureAssetIds = collectProjectAssetIds(publishedData);
    uploadedPath = `projects/${ownerId}/${reservedId}/published-r${revision}-${randomUUID()}.json`;
    await uploadJson(uploadedPath, finalJson);
    const destinationReference = adminDb.collection(PROJECTS).doc(reservedId);
    const draftAssignmentReference = planAssignmentReference(adminDb, draftId, "draft");
    const projectAssignmentReference = planAssignmentReference(adminDb, reservedId, "project");

    const result = await adminDb.runTransaction(async transaction => {
      const [
        currentDraftSnapshot,
        draftAssignmentSnapshot,
        destinationSnapshot,
        projectAssignmentSnapshot,
      ] = await Promise.all([
        transaction.get(reference),
        getAssignmentForPlan(adminDb, draftId, ownerId, {
          planType: "draft",
          legacyOwnerIds: [normalizedString(initial.intendedClientAccountId)],
          transaction,
        }),
        transaction.get(destinationReference),
        transaction.get(projectAssignmentReference),
      ]);
      if (!currentDraftSnapshot.exists) throw httpError(404, "Floor-plan draft was removed during publishing.");
      const currentDraft = currentDraftSnapshot.data();
      if (currentDraft.createdBy !== req.adminUser.uid) {
        throw httpError(403, "Draft ownership changed during publishing.");
      }
      if (currentDraft.publishedProjectId) {
        return { projectId: currentDraft.publishedProjectId, alreadyPublished: true };
      }
      if (currentDraft.deleting === true) {
        throw httpError(409, "This draft is being deleted.");
      }
      if (currentDraft.projectName !== initial.projectName) {
        throw httpError(409, "The draft name changed while publishing. Reload and try again.");
      }
      if (!isDraftPublishSnapshotCurrent(initial, currentDraft)) {
        throw httpError(409, "The floor-plan draft changed while publishing. Reload and try again.");
      }
      if (draftAssignmentSnapshot.exists) {
        const currentReservation = draftAssignmentSnapshot.data();
        if (
          currentReservation?.status !== "draft" ||
          currentReservation.draftId !== draftId ||
          currentReservation.ownerId !== ownerId
        ) {
          throw httpError(409, "The draft assignment changed while publishing.");
        }
      }
      if (hasProjectIdCollision(destinationSnapshot, projectAssignmentSnapshot)) {
        throw httpError(409, "The generated project ID is already in use.");
      }
      await assertProjectAssetsAvailable({
        db: adminDb,
        transaction,
        structureData: publishedData,
      });
      await coordinateProjectAssetUsage(
        transaction,
        adminDb,
        publishedStructureAssetIds,
      );
      const timestamp = FieldValue.serverTimestamp();
      const projectRecord = createPublishedFloorPlanRecord({
        projectId: reservedId,
        projectName,
        ownerId,
        deadline,
        revision,
        jsonPath: uploadedPath,
        createdBy: req.adminUser.uid,
        creatorName: req.adminUser.name,
        timestamp,
      });
      projectRecord.publishedStructureAssetIds = publishedStructureAssetIds;
      projectRecord.designAssetIds = publishedStructureAssetIds;
      commitPublishedFloorPlan(transaction, {
        projectReference: destinationReference,
        draftAssignmentReference,
        projectAssignmentReference,
        draftReference: reference,
        projectRecord,
        projectId: reservedId,
        ownerId,
        projectName,
        deadline,
        revision,
        actor: req.adminUser,
        timestamp,
        assignmentRecord: createPlanAssignmentRecord({
          planId: reservedId,
          planType: "project",
          ownerId,
          createdBy: req.adminUser.uid,
          creatorName: req.adminUser.name,
          createdAt: timestamp,
          updatedAt: timestamp,
        }),
        recordActivity: recordProjectActivity,
      });
      return { projectId: reservedId, alreadyPublished: false };
    });

    if (result.alreadyPublished) await deleteStorageObject(uploadedPath);
    if (!result.alreadyPublished) {
      await notifyProjectClient({ eventKey: `floor-plan-published:${result.projectId}`, eventType: "floor-plan-published", title: `${projectName} is ready` }, result.projectId, ownerId, req.adminUser, `Admin ${req.adminUser.name || "Unknown"} published "${projectName}". Check it out!`);
      await notifyProjectAdmins({ eventKey: `floor-plan-published-admin:${result.projectId}`, eventType: "floor-plan-published", title: "Floor plan published" }, result.projectId, req.adminUser, `Admin ${req.adminUser.name || "Unknown"} published ${projectName} for a client.`);
    }
    return res.json({ success: true, projectId: result.projectId, alreadyPublished: result.alreadyPublished });
  } catch (error) {
    if (uploadedPath) {
      try {
        await deleteStorageObject(uploadedPath);
      } catch (cleanupError) {
        console.error("Floor-plan publication failed and its upload could not be removed:", cleanupError);
        return res.status(500).json({ success: false, message: "Publishing failed; cleanup of its temporary upload could not be confirmed." });
      }
    }
    return sendFailure(res, error, "Unable to publish floor plan.");
  }
}

async function saveProjectStructure(req, res) {
  const projectId = normalizedString(req.params.projectId);
  const reference = adminDb.collection(PROJECTS).doc(projectId);
  let uploadedPath;
  try {
    const projectSnapshot = await reference.get();
    if (!projectSnapshot.exists) throw httpError(404, "Project does not exist.");
    const existing = projectSnapshot.data();
    if (existing.createdBy !== req.adminUser.uid) {
      throw httpError(403, "Only the administrator who created this floor plan may edit it.");
    }
    if (existing.workflowType !== "admin-managed") {
      throw httpError(400, "Only admin-managed floor plans can be saved here.");
    }
    const existingStatus = getProjectStatus(existing);
    if (existingStatus === "submitted" || existingStatus === "approved") {
      throw httpError(409, "A submitted or approved project structure cannot be edited.");
    }
    const ownerId = normalizedString(existing.ownerId);
    const projectName = validateName(req.body?.projectName);
    if (normalizedString(req.body?.ownerId) !== ownerId) {
      throw httpError(400, "The client owner cannot be changed.");
    }
    const revision = Number(req.body?.revision);
    if (!Number.isSafeInteger(revision) || revision < 1) {
      throw httpError(400, "A positive floor-plan revision is required.");
    }
    const published = req.body?.published === true;
    const firstPublication = published && existing.structuralStatus !== "published";
    const projectRevision = published && existing.structuralStatus === "published";
    const deadline = firstPublication ? normalizedString(req.body?.deadline) : existing.deadline;
    if (
      firstPublication &&
      !isFutureProjectDeadline(deadline, getTodayInManila())
    ) {
      throw httpError(400, "Choose a valid project deadline after today before publishing.");
    }
    const projectData = req.body?.projectData;
    if (published && !normalizedString(deadline)) {
      throw httpError(400, "A project deadline is required before publishing.");
    }
    if (published && !hasConfirmedFloorPlanLayout(projectData)) {
      throw httpError(400, "Confirm the layout on every floor before publishing.");
    }
    const managedData = {
      ...projectData,
      projectId,
      projectName,
      ownerId,
      workflowType: "admin-managed",
      structuralOwner: "admin",
      structuralStatus: published ? "published" : "draft",
      structuralRevision: revision,
      ...(published ? { publishedStructuralRevision: revision } : {}),
      blueprint: null,
    };
    const json = validateStructure(managedData, projectId, ownerId, projectName);
    const initialInteriorPath = getInteriorStoragePath(existing, ownerId, projectId);
    const currentInteriorData = published && initialInteriorPath
      ? await loadJson(initialInteriorPath)
      : {};
    const publishedStructureAssetIds = published
      ? collectProjectAssetIds(managedData)
      : null;
    const designAssetIds = published
      ? collectProjectAssetIds(currentInteriorData, managedData)
      : null;
    if (published) {
      await assertProjectAssetsAvailable({
        db: adminDb,
        structureData: managedData,
      });
    }
    const storagePath = `projects/${ownerId}/${projectId}/${published ? "published" : "draft"}-r${revision}-${randomUUID()}.json`;
    uploadedPath = storagePath;
    await uploadJson(storagePath, json);
    await adminDb.runTransaction(async transaction => {
      const [currentSnapshot, lockSnapshot] = await Promise.all([
        transaction.get(reference),
        getAssignmentForPlan(adminDb, projectId, ownerId, { transaction }),
      ]);
      if (!currentSnapshot.exists) throw httpError(404, "Project was removed during save.");
      const current = currentSnapshot.data();
      if (current.createdBy !== req.adminUser.uid) {
        throw httpError(403, "Project ownership changed during save.");
      }
      if (
        current.ownerId !== ownerId ||
        current.workflowType !== "admin-managed" ||
        !lockSnapshot.exists ||
        lockSnapshot.data().projectId !== projectId
      ) {
        throw httpError(409, "Project assignment or ownership changed during save.");
      }
      if (!isProjectStructureSnapshotCurrent(existing, current)) {
        throw httpError(409, "The project changed during save. Reload before trying again.");
      }
      if (
        published &&
        getInteriorStoragePath(current, ownerId, projectId) !== initialInteriorPath
      ) {
        throw httpError(409, "The client design changed during publication. Reload before trying again.");
      }
      if (!canContinueAdminStructureSave(existing, current)) {
        throw httpError(409, "The project lifecycle changed during save. Reload before trying again.");
      }
      if (published) {
        await assertProjectAssetsAvailable({
          db: adminDb,
          transaction,
          structureData: managedData,
        });
        await coordinateProjectAssetUsage(
          transaction,
          adminDb,
          publishedStructureAssetIds ?? [],
        );
      }

      const wasPublished = current.structuralStatus === "published"
        && Number.isSafeInteger(current.publishedStructuralRevision);
      const metadata = {
        projectId,
        projectName,
        ownerId,
        schemaVersion: 1,
        workflowType: "admin-managed",
        structuralOwner: "admin",
        structuralStatus: published || wasPublished ? "published" : "draft",
        jsonUrl: FieldValue.delete(),
        draftJsonUrl: FieldValue.delete(),
        interiorJsonUrl: FieldValue.delete(),
        submittedSnapshotUrl: FieldValue.delete(),
        approvedSnapshotUrl: FieldValue.delete(),
        ...(firstPublication ? {
          projectStatus: "available",
          deadline,
        } : {}),
        structuralRevision: published ? revision : wasPublished ? current.structuralRevision : revision,
        structureInitialized: true,
        updatedAt: FieldValue.serverTimestamp(),
      };
      if (published) {
        Object.assign(metadata, {
          jsonPath: storagePath,
          jsonUrl: FieldValue.delete(),
          publishedStructuralRevision: revision,
          publishedStructureAssetIds,
          designAssetIds,
          clientDesignStarted: typeof current.clientDesignStarted === "boolean"
            ? current.clientDesignStarted
            : false,
        });
      } else {
        Object.assign(metadata, {
          draftJsonPath: storagePath,
          draftJsonUrl: FieldValue.delete(),
        });
      }
      transaction.set(reference, metadata, { merge: true });
      if (firstPublication) {
        recordProjectActivity(transaction, projectId, req.adminUser, "floor-plan-published", {
          targetUserUid: ownerId,
          newValue: { projectName, deadline, structuralRevision: revision },
        });
        recordProjectActivity(transaction, projectId, req.adminUser, "project-assigned", {
          targetUserUid: ownerId,
          newValue: { ownerId, projectId },
        });
      } else if (projectRevision) {
        recordProjectActivity(transaction, projectId, req.adminUser, "floor-plan-updated", {
          targetUserUid: ownerId,
          previousValue: { structuralRevision: current.publishedStructuralRevision },
          newValue: { projectName, structuralRevision: revision },
        });
      }
    });
    if (firstPublication) {
      await notifyProjectClient({ eventKey: `floor-plan-published:${projectId}:${revision}`, eventType: "floor-plan-published", title: `${projectName} is ready` }, projectId, ownerId, req.adminUser, `Admin ${req.adminUser.name || "Unknown"} published "${projectName}". Check it out!`);
      await notifyProjectAdmins({ eventKey: `floor-plan-published-admin:${projectId}`, eventType: "floor-plan-published", title: "Floor plan published" }, projectId, req.adminUser, `Admin ${req.adminUser.name || "Unknown"} published ${projectName} for a client.`);
    }
    if (projectRevision) {
      await notifyProjectClient({ eventKey: `admin-project-revised:${projectId}:${revision}`, eventType: "project-revised", title: `"${projectName}" has been revised` }, projectId, ownerId, req.adminUser, `Admin ${req.adminUser.name || "Unknown"} made revisions to "${projectName}".`);
    }
    return res.json({ success: true, projectId, revision, published });
  } catch (error) {
    if (uploadedPath) {
      try {
        await deleteStorageObject(uploadedPath);
      } catch (cleanupError) {
        console.error("Floor-plan save failed and its upload could not be removed:", cleanupError);
        return res.status(500).json({ success: false, message: "Save failed; cleanup of its temporary upload could not be confirmed." });
      }
    }
    return sendFailure(res, error, "Unable to save floor plan.");
  }
}

function hasMeaningfulInteriorData(data) {
  if (!isRecord(data)) return false;
  const furniture = Array.isArray(data.furniture) && data.furniture.some(item =>
    isRecord(item) && normalizedString(item.id) && normalizedString(item.assetId)
  );
  const floors = Array.isArray(data.floors) && data.floors.some(floor =>
    isRecord(floor) && (
      (Array.isArray(floor.furniture) && floor.furniture.length > 0) ||
      (isRecord(floor.floorFinishes) && Object.keys(floor.floorFinishes).length > 0) ||
      (isRecord(floor.wallFinishes) && Object.keys(floor.wallFinishes).length > 0)
    )
  );
  return furniture || floors ||
    (isRecord(data.floorFinishes) && Object.keys(data.floorFinishes).length > 0) ||
    (isRecord(data.wallFinishes) && Object.keys(data.wallFinishes).length > 0);
}

function hasCurrentProjectAccessAcknowledgement(project, ownerId) {
  return isCurrentProjectAcknowledgement(
    project.accessAcknowledgement,
    project.projectId,
    ownerId,
    "project-access",
    ACCESS_AGREEMENT_VERSION,
  );
}

async function saveClientInterior(req, res) {
  const projectId = normalizedString(req.params.projectId);
  const ownerId = req.clientUser.uid;
  const reference = adminDb.collection(PROJECTS).doc(projectId);
  const versionId = randomUUID();
  const versionReference = adminDb.collection(PROJECT_VERSIONS).doc(versionId);
  let uploadedPath;
  try {
    if (!projectId) throw httpError(400, "Project ID is required.");
    const interiorData = req.body?.interiorData;
    if (!isRecord(interiorData) || interiorData.projectId !== projectId || interiorData.ownerId !== ownerId) {
      throw httpError(400, "Interior data does not match the signed-in client and project.");
    }
    if (
      (interiorData.furniture !== undefined && !Array.isArray(interiorData.furniture)) ||
      (interiorData.floorFinishes !== undefined && !isRecord(interiorData.floorFinishes)) ||
      (interiorData.wallFinishes !== undefined && !isRecord(interiorData.wallFinishes)) ||
      (interiorData.floors !== undefined && !Array.isArray(interiorData.floors))
    ) {
      throw httpError(400, "Interior design data is invalid.");
    }
    const serialized = JSON.stringify(stripManagedFileUrlFields(interiorData));
    if (Buffer.byteLength(serialized, "utf8") > MAX_STRUCTURE_BYTES) {
      throw httpError(413, "Interior design data exceeds the 10 MB limit.");
    }
    const estimatedCost = Number(req.body?.estimatedCost);
    if (!Number.isFinite(estimatedCost) || estimatedCost < 0) {
      throw httpError(400, "Estimated cost must be a non-negative number.");
    }
    const [initialSnapshot, initialAssignment] = await Promise.all([
      reference.get(),
      getAssignmentForPlan(adminDb, projectId, ownerId),
    ]);
    if (!initialSnapshot.exists) throw httpError(404, "Project does not exist.");
    const initial = initialSnapshot.data();
    assertAssignedClient(initial, initialAssignment, projectId, ownerId);
    if (!hasCurrentProjectAccessAcknowledgement(initial, ownerId)) {
      throw httpError(403, "Acknowledge project access before saving a design.");
    }
    const lockReason = getClientEditLockReason(initial, getPhilippineDateTimeKey());
    if (lockReason) throw httpError(409, lockReason);
    const publishedStructureAssetIds = Array.isArray(initial.publishedStructureAssetIds)
      ? initial.publishedStructureAssetIds.filter(id => typeof id === "string")
      : [];
    const designAssetIds = [...new Set([
      ...collectProjectAssetIds(interiorData),
      ...publishedStructureAssetIds,
    ])];

    const versionNumber = (Number.isSafeInteger(initial.currentDesignVersionNumber)
      ? initial.currentDesignVersionNumber
      : 0) + 1;
    const storagePath = `projects/${ownerId}/${projectId}/versions/${versionId}.json`;
    uploadedPath = storagePath;
    await uploadJson(storagePath, serialized);
    const thumbnailPath = normalizedString(req.body?.thumbnailPath);
    const thumbnailUrl = normalizedString(req.body?.thumbnailUrl);
    if (thumbnailPath && thumbnailPath !== `projects/${ownerId}/${projectId}.jpg`) {
      throw httpError(400, "Thumbnail path does not match this client project.");
    }

    await adminDb.runTransaction(async transaction => {
      const [projectSnapshot, assignmentSnapshot] = await Promise.all([
        transaction.get(reference),
        getAssignmentForPlan(adminDb, projectId, ownerId, { transaction }),
      ]);
      if (!projectSnapshot.exists) throw httpError(404, "Project does not exist.");
      const current = projectSnapshot.data();
      assertAssignedClient(current, assignmentSnapshot, projectId, ownerId);
      if (!hasCurrentProjectAccessAcknowledgement(current, ownerId)) {
        throw httpError(403, "Acknowledge project access before saving a design.");
      }
      const currentLockReason = getClientEditLockReason(current, getPhilippineDateTimeKey());
      if (currentLockReason) throw httpError(409, currentLockReason);
      if (
        (current.currentDesignVersionId ?? null) !==
          (initial.currentDesignVersionId ?? null) ||
        (current.currentDesignVersionNumber ?? 0) !==
          (initial.currentDesignVersionNumber ?? 0) ||
        (current.publishedStructuralRevision ?? null) !==
          (initial.publishedStructuralRevision ?? null) ||
        (current.jsonPath ?? null) !== (initial.jsonPath ?? null)
      ) {
        throw httpError(409, "A newer design version was saved. Reload the project before saving again.");
      }
      const update = {
        projectId,
        ownerId,
        schemaVersion: 1,
        estimatedCost,
        interiorJsonPath: storagePath,
        interiorJsonUrl: FieldValue.delete(),
        currentDesignVersionId: versionId,
        currentDesignVersionNumber: versionNumber,
        designAssetIds,
        projectStatus: "ongoing",
        updatedAt: FieldValue.serverTimestamp(),
      };
      if (hasMeaningfulInteriorData(interiorData)) {
        update.clientDesignStarted = true;
        if (!current.clientDesignStartedAt) {
          update.clientDesignStartedAt = FieldValue.serverTimestamp();
        }
      }
      if (thumbnailPath && thumbnailUrl) {
        update.thumbnailPath = thumbnailPath;
        update.thumbnailUrl = thumbnailUrl;
      }
      transaction.create(versionReference, {
        projectId,
        ownerId,
        versionId,
        versionNumber,
        createdBy: ownerId,
        actorRole: "client",
        snapshotType: "design",
        storagePath,
        estimatedCost,
        createdAt: FieldValue.serverTimestamp(),
      });
      transaction.set(reference, update, { merge: true });
      recordProjectActivity(transaction, projectId, { uid: ownerId, role: "client" }, "design-saved", {
        targetUserUid: ownerId,
        versionId,
        newValue: { versionNumber },
      });
      recordProjectActivity(transaction, projectId, { uid: ownerId, role: "client" }, "design-version-created", {
        targetUserUid: ownerId,
        versionId,
        newValue: { versionNumber, snapshotType: "design" },
      });
    });
    const clientActor = await getClientActor(ownerId);
    const projectName = normalizedString(initial.projectName) || projectId;
    await notifyProjectAdmins({
      eventKey: `client-project-updated:${projectId}:${versionId}`,
      eventType: "project-updated",
      title: `${clientActor.name} updated a project`,
      clientAction: {
        type: "project_updated",
        clientId: ownerId,
        clientName: clientActor.name,
        projectName,
      },
    }, projectId, clientActor, `${clientActor.name} updated ${projectName}.`);
    return res.json({ success: true, versionId, versionNumber });
  } catch (error) {
    if (uploadedPath) {
      try {
        await deleteStorageObject(uploadedPath);
      } catch (cleanupError) {
        console.error("Client interior save failed and its upload could not be removed:", cleanupError);
        return res.status(500).json({ success: false, message: "Interior save failed; cleanup of its temporary upload could not be confirmed." });
      }
    }
    return sendFailure(res, error, "Unable to save client project content.");
  }
}

async function getClientProjectWorkflow(req, res) {
  try {
    const projectId = normalizedString(req.params.projectId);
    const ownerId = req.clientUser.uid;
    if (!projectId) throw httpError(400, "Project ID is required.");
    const [projectSnapshot, assignmentSnapshot] = await Promise.all([
      adminDb.collection(PROJECTS).doc(projectId).get(),
      getAssignmentForPlan(adminDb, projectId, ownerId),
    ]);
    if (!projectSnapshot.exists) throw httpError(404, "Project does not exist.");
    const project = projectSnapshot.data();
    assertAssignedClient(project, assignmentSnapshot, projectId, ownerId);
    const projectStatus = getProjectStatus(project);
    const submissionAgreement = project.submissionAgreement;
    const discontinuedAssets = await getClientDiscontinuedAssets(
      projectId,
      project,
      projectStatus,
    );
    return res.json({
      success: true,
      workflow: {
        projectId,
        projectName: project.projectName,
        projectStatus,
        deadline: project.deadline ?? null,
        deadlineExtensionRequest: mapDeadlineExtensionRequest(project.deadlineExtensionRequest),
        currentDesignVersionId: project.currentDesignVersionId ?? null,
        currentDesignVersionNumber: project.currentDesignVersionNumber ?? null,
        clientDesignStarted: project.clientDesignStarted === true,
        submittedVersionId: project.submittedVersionId ?? null,
        submittedVersionNumber: project.submittedVersionNumber ?? null,
        submittedAt: timestampToIso(project.submittedAt),
        revisionFeedback: project.revisionFeedback ?? null,
        revisionRequestedAt: timestampToIso(project.revisionRequestedAt),
        approvedAt: timestampToIso(project.approvedAt),
        accessAcknowledged:
            hasCurrentProjectAccessAcknowledgement(project, ownerId),
        submissionAgreementAcknowledged: isCurrentProjectAcknowledgement(
            submissionAgreement,
            projectId,
            ownerId,
            "project-submission",
            SUBMISSION_AGREEMENT_VERSION,
        ),
        discontinuedAssets,
      },
    });
  } catch (error) {
    return sendFailure(res, error, "Unable to load project workflow.");
  }
}

async function getClientDiscontinuedAssets(projectId, project, projectStatus) {
  if (
    project.workflowType !== "admin-managed" ||
    !["ongoing", "revision-requested"].includes(projectStatus)
  ) {
    return [];
  }
  const designAssetIds = Array.isArray(project.designAssetIds)
    ? project.designAssetIds.filter(id => typeof id === "string")
    : [];
  const structureAssetIds = new Set(
    Array.isArray(project.publishedStructureAssetIds)
      ? project.publishedStructureAssetIds.filter(id => typeof id === "string")
      : [],
  );
  const ids = [...new Set(designAssetIds)];
  const records = await Promise.all(ids.map(async assetId => {
    const assetSnapshot = await adminDb.collection("assets").doc(assetId).get();
    if (assetSnapshot.exists) return null;
    const tombstoneSnapshot = await adminDb.collection("discontinued_assets").doc(assetId).get();
    const tombstone = tombstoneSnapshot.exists ? tombstoneSnapshot.data() ?? {} : {};
    return {
      assetId,
      name: normalizedString(tombstone.name) || assetId,
      category: tombstone.category ?? null,
      assetType: tombstone.asset_type ?? null,
      structural: structureAssetIds.has(assetId),
    };
  }));
  return records.filter(Boolean);
}

async function requestProjectDeadlineExtension(req, res) {
  const projectId = normalizedString(req.params.projectId);
  const ownerId = req.clientUser.uid;
  if (!projectId) {
    return res.status(400).json({ success: false, message: "Project ID is required." });
  }
  if (
    req.body?.reason !== undefined &&
    typeof req.body.reason !== "string"
  ) {
    return res.status(400).json({ success: false, message: "The request reason must be text." });
  }
  const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
  if (reason.length > 500) {
    return res.status(400).json({ success: false, message: "The request reason must be 500 characters or fewer." });
  }

  const actor = await getClientActor(ownerId);
  const requestedAt = new Date();
  try {
    const result = await saveDeadlineExtensionRequest(
      adminDb,
      projectId,
      ownerId,
      actor.name,
      reason || null,
      requestedAt,
    );
    const activity = {
      projectId,
      actorUid: ownerId,
      actorId: ownerId,
      actorRole: "client",
      actorName: actor.name,
      targetUserUid: ownerId,
      action: "deadline-extension-requested",
      activityType: "deadline-extension-requested",
      projectName: result.projectName,
      newValue: result.deadlineExtensionRequest,
      description: `${actor.name} requested a deadline extension.`,
    };
    try {
      await recordActivityEvent(
        adminDb,
        activity,
        createActivityEventId("deadline-extension-requested", projectId, requestedAt.getTime()),
      );
    } catch (error) {
      console.error("Deadline extension request was saved, but its activity could not be recorded:", error);
    }

    try {
      const recipients = await getAdminRecipientUids(adminDb);
      await createNotification(adminDb, {
        eventKey: `deadline-extension-requested:${projectId}:${requestedAt.getTime()}`,
        eventType: "deadline-extension-requested",
        category: "Deadlines",
        title: "Deadline extension requested",
        message: `${actor.name} requested a deadline extension for "${result.projectName}"`,
        actorUid: ownerId,
        actorName: actor.name,
        targetType: "project",
        targetId: projectId,
        projectId,
        recipients,
      });
    } catch (error) {
      console.error("Deadline extension request was saved, but its notification could not be created:", error);
    }

    return res.json({ success: true });
  } catch (error) {
    return sendFailure(res, error, "Unable to submit the deadline extension request.");
  }
}

async function recordClientProjectOpened(req, res) {
  try {
    const projectId = normalizedString(req.params.projectId);
    const actorUid = req.clientUser.uid;
    if (!projectId) throw httpError(400, "Project ID is required.");
    const [projectSnapshot, assignmentSnapshot] = await Promise.all([
      adminDb.collection(PROJECTS).doc(projectId).get(),
      getAssignmentForPlan(adminDb, projectId, actorUid),
    ]);
    if (!projectSnapshot.exists) throw httpError(404, "Project does not exist.");
    const project = projectSnapshot.data();
    if (project.ownerId !== actorUid) {
      throw httpError(403, "You do not have access to this project.");
    }
    if (project.workflowType === "admin-managed") {
      assertAssignedClient(project, assignmentSnapshot, projectId, actorUid);
    }

    const actor = await getClientActor(actorUid);
    const recorded = await recordProjectOpened(adminDb, {
      actorUid,
      actorRole: "client",
      actorName: actor.name,
      targetUserUid: project.ownerId,
      projectId,
      projectName: normalizedString(project.projectName) || projectId,
    });
    return res.json({ success: true, recorded });
  } catch (error) {
    return sendFailure(res, error, "Unable to record project opening.");
  }
}

async function recordClientProfileUpdated(req, res) {
  try {
    const actorUid = req.clientUser.uid;
    const actor = await getClientActor(actorUid);
    await recordActivityEvent(adminDb, {
      action: "account-updated",
      activityType: "account-updated",
      actorUid,
      actorRole: "client",
      actorName: actor.name,
      targetUserUid: actorUid,
      targetName: actor.name,
      description: `${actor.name} updated their account profile.`,
    });
    return res.json({ success: true });
  } catch (error) {
    return sendFailure(res, error, "Unable to record profile activity.");
  }
}

async function recordAdminProjectOpened(req, res) {
  try {
    const projectId = normalizedString(req.params.projectId);
    if (!projectId) throw httpError(400, "Project ID is required.");
    const projectSnapshot = await adminDb.collection(PROJECTS).doc(projectId).get();
    if (!projectSnapshot.exists) throw httpError(404, "Project does not exist.");
    const project = projectSnapshot.data();
    const recorded = await recordProjectOpened(adminDb, {
      actorUid: req.adminUser.uid,
      actorRole: req.adminUser.role,
      actorName: req.adminUser.name,
      targetUserUid: normalizedString(project.ownerId) || null,
      projectId,
      projectName: normalizedString(project.projectName) || projectId,
    });
    return res.json({ success: true, recorded });
  } catch (error) {
    return sendFailure(res, error, "Unable to record project opening.");
  }
}

async function getManagedProjectFile(req, res, isAdmin) {
  try {
    const projectId = normalizedString(req.params.projectId);
    const kind = normalizedString(req.params.kind);
    const ownerId = isAdmin ? "" : req.clientUser.uid;
    if (!projectId || ![
      "structure",
      "editable-structure",
      "interior",
      "version",
      "submitted",
      "approved",
      "submission",
      "submitted-structure",
      "approved-structure",
      "submitted-assets",
      "approved-assets",
    ].includes(kind)) {
      throw httpError(400, "A valid project file request is required.");
    }
    if (!isAdmin && !isClientAccessibleManagedProjectFileKind(kind)) {
      throw httpError(404, "Managed project file does not exist.");
    }

    const projectReference = adminDb.collection(PROJECTS).doc(projectId);
    const projectSnapshot = await projectReference.get();
    if (!projectSnapshot.exists) throw httpError(404, "Project file does not exist.");
    const projectData = projectSnapshot.data();
    if (projectData.workflowType !== "admin-managed") {
      throw httpError(404, "Managed project file does not exist.");
    }
    const project = {
      ...projectData,
      projectId: normalizedString(projectData.projectId) || projectId,
    };

    if (!isAdmin) {
      const assignmentSnapshot = await getAssignmentForPlan(adminDb, projectId, ownerId);
      assertAssignedClient(project, assignmentSnapshot, projectId, ownerId);
    }

    const fileId = normalizedString(req.params.fileId);
    const versionId = kind === "version"
      ? fileId
      : kind === "interior"
        ? normalizedString(project.currentDesignVersionId)
        : "";
    const submissionId = kind === "submission"
      ? fileId
      : kind === "submitted" || kind.startsWith("submitted-")
        ? normalizedString(project.submittedSubmissionId)
        : kind === "approved" || kind.startsWith("approved-")
          ? normalizedString(project.approvedSubmissionId)
          : "";

    const [versionSnapshot, submissionSnapshot] = await Promise.all([
      versionId
        ? adminDb.collection(PROJECT_VERSIONS).doc(versionId).get()
        : Promise.resolve(null),
      submissionId
        ? adminDb.collection(PROJECT_SUBMISSIONS).doc(submissionId).get()
        : Promise.resolve(null),
    ]);
    const versionRecord = versionSnapshot?.exists ? versionSnapshot.data() : null;
    const submissionRecord = submissionSnapshot?.exists ? submissionSnapshot.data() : null;
    const storagePath = resolveManagedProjectFilePath({
      project,
      projectId,
      ownerId: project.ownerId,
      kind,
      fileId,
      versionRecord,
      submissionRecord,
    });
    if (!storagePath) throw httpError(404, "Managed project file does not exist.");

    const file = adminStorage.file(storagePath);
    const [fileMetadata] = await file.getMetadata();
    if (Number(fileMetadata.size) > MAX_STRUCTURE_BYTES) {
      throw httpError(413, "Managed project JSON exceeds the download size limit.");
    }
    if (
      typeof fileMetadata.contentType === "string" &&
      fileMetadata.contentType !== "application/json"
    ) {
      throw httpError(409, "Managed project file is not JSON.");
    }
    const [contents] = await file.download();
    let payload;
    try {
      payload = JSON.parse(contents.toString("utf8"));
    } catch {
      throw httpError(409, "Saved managed project JSON is invalid.");
    }
    if (
      !isRecord(payload) ||
      (payload.projectId !== undefined && payload.projectId !== projectId) ||
      (payload.ownerId !== undefined && payload.ownerId !== project.ownerId)
    ) {
      throw httpError(409, "Saved managed project JSON does not match its project.");
    }

    if (kind.endsWith("-assets")) {
      payload = await attachSubmissionAssetDownloadUrls(
        payload,
        project,
        projectId,
        submissionId,
      );
    }

    res.set({
      "Cache-Control": "private, no-store, max-age=0",
      "Pragma": "no-cache",
      "X-Content-Type-Options": "nosniff",
    });
    return res.type("application/json").send(JSON.stringify(
      kind.endsWith("-assets") ? payload : stripManagedFileUrlFields(payload),
    ));
  } catch (error) {
    if (
      String(error?.code) === "404" ||
      error?.code === "storage/object-not-found"
    ) {
      return res.status(404).json({ success: false, message: "Managed project file does not exist." });
    }
    return sendFailure(res, error, "Unable to download managed project file.");
  }
}

async function attachSubmissionAssetDownloadUrls(manifest, project, projectId, submissionId) {
  if (
    manifest.schemaVersion !== 1 ||
    manifest.projectId !== projectId ||
    manifest.ownerId !== project.ownerId ||
    manifest.submissionId !== submissionId ||
    !Array.isArray(manifest.assets)
  ) {
    throw httpError(409, "Submission asset manifest does not match its project.");
  }

  const assetsRoot =
    `projects/${project.ownerId}/${projectId}/submissions/${submissionId}/assets/`;
  const signedUrls = new Map();
  for (const asset of manifest.assets) {
    if (!isRecord(asset) || typeof asset.assetId !== "string") {
      throw httpError(409, "Submission asset manifest contains an invalid asset.");
    }
    if (!isRecord(asset.snapshotStoragePaths)) continue;
    for (const [field, storagePath] of Object.entries(asset.snapshotStoragePaths)) {
      if (
        typeof storagePath !== "string" ||
        !storagePath.startsWith(assetsRoot) ||
        storagePath.includes("\\") ||
        storagePath.split("/").includes("..")
      ) {
        throw httpError(409, `Submission asset ${asset.assetId} has an invalid snapshot path.`);
      }
      if (!signedUrls.has(storagePath)) {
        const [url] = await adminStorage.file(storagePath).getSignedUrl({
          action: "read",
          expires: Date.now() + SUBMISSION_ASSET_URL_TTL_MS,
        });
        signedUrls.set(storagePath, url);
      }
      const urlField = field.endsWith("_path")
        ? field.slice(0, -"_path".length) + "_url"
        : field;
      if (urlField.endsWith("_url")) {
        asset[urlField] = signedUrls.get(storagePath);
      }
    }
  }
  return manifest;
}

async function getClientManagedProjectFile(req, res) {
  return getManagedProjectFile(req, res, false);
}

async function getAdminManagedProjectFile(req, res) {
  return getManagedProjectFile(req, res, true);
}

function setPublicNoCacheHeaders(req, res, next) {
  res.set({
    "Cache-Control": "private, no-store, no-cache, max-age=0, must-revalidate",
    "Pragma": "no-cache",
    "Expires": "0",
    "Vary": "Authorization",
    "X-Content-Type-Options": "nosniff",
  });
  return next();
}

function publicProjectNotFound(res) {
  return res.status(404).json({
    success: false,
    message: "Public design not found.",
  });
}

async function getEligiblePublicProject(publicId, viewerUid) {
  if (!publicId) return null;
  const snapshot = await adminDb.collection(PROJECTS)
    .where("publicId", "==", publicId)
    .limit(2)
    .get();
  if (snapshot.docs.length !== 1) return null;
  const document = snapshot.docs[0];
  const data = document.data();
  if (!isPubliclyEligibleProject(data, viewerUid)) return null;
  const designSnapshot = await adminDb.collection(DESIGN_PROJECTS).doc(document.id).get();
  const designProject = designSnapshot.exists ? designSnapshot.data() : null;
  if (isRemovedDesignProject(designProject)) return null;
  const submissionId = normalizedString(data.approvedSubmissionId);
  if (!submissionId) return null;
  const submissionSnapshot = await adminDb.collection(PROJECT_SUBMISSIONS)
    .doc(submissionId)
    .get();
  const submissionRecord = submissionSnapshot.exists ? submissionSnapshot.data() : null;
  if (!hasApprovedConsentSnapshot(data, document.id, submissionRecord)) return null;
  return { document, data, projectId: document.id, submissionRecord, designProject };
}

async function ensurePublicNumber(projectReference, publicId, viewerUid) {
  const counterReference = adminDb.collection("idCounters").doc("public-design-inspirations");
  return adminDb.runTransaction(async transaction => {
    const projectSnapshot = await transaction.get(projectReference);
    if (!projectSnapshot.exists) return null;
    const project = projectSnapshot.data();
    if (
      project.publicId !== publicId ||
      !isPubliclyEligibleProject(project, viewerUid)
    ) {
      return null;
    }
    if (Number.isSafeInteger(project.publicNumber) && project.publicNumber > 0) {
      return project.publicNumber;
    }

    const counterSnapshot = await transaction.get(counterReference);
    const previousNumber = counterSnapshot.exists
      ? Number(counterSnapshot.data().lastSequence ?? 0)
      : 0;
    if (!Number.isSafeInteger(previousNumber) || previousNumber < 0) {
      throw httpError(500, "The public design number counter is invalid.");
    }
    const publicNumber = previousNumber + 1;
    if (!Number.isSafeInteger(publicNumber)) {
      throw httpError(500, "Unable to generate another public design number.");
    }
    transaction.set(counterReference, {
      lastSequence: publicNumber,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    transaction.set(projectReference, { publicNumber }, { merge: true });
    return publicNumber;
  });
}

async function listPublicProjects(req, res) {
  try {
    let pageOptions;
    try {
      pageOptions = getPublicGalleryPageOptions(req.query);
    } catch (error) {
      throw httpError(400, error.message);
    }
    const { limit, cursor } = pageOptions;
    const pageEntries = [];
    let scanSnapshot = null;
    let exhausted = false;
    const scanBatchSize = 40;
    if (cursor) {
      const cursorSnapshot = await adminDb.collection(PROJECTS)
        .where("publicId", "==", cursor)
        .limit(2)
        .get();
      if (cursorSnapshot.size !== 1) {
        throw httpError(400, "Public design cursor is invalid.");
      }
      scanSnapshot = cursorSnapshot.docs[0];
    }
    while (pageEntries.length <= limit && !exhausted) {
      let projectsQuery = adminDb.collection(PROJECTS)
        .where("isPublic", "==", true)
        .orderBy(FieldPath.documentId());
      if (scanSnapshot) projectsQuery = projectsQuery.startAfter(scanSnapshot);
      const snapshot = await projectsQuery.limit(scanBatchSize).get();
      if (snapshot.empty) {
        exhausted = true;
        break;
      }

      const eligibleDocuments = snapshot.docs.filter(document =>
        isPubliclyEligibleProject(document.data(), req.clientUser.uid)
      );
      const designProjects = await getDesignProjectRecords(
        eligibleDocuments.map(document => document.id),
      );
      for (const document of snapshot.docs) {
        const data = document.data();
        scanSnapshot = document;
        if (!isPubliclyEligibleProject(data, req.clientUser.uid)) continue;
        const designProject = designProjects.get(document.id) ?? null;
        if (isRemovedDesignProject(designProject)) continue;
        const submissionId = normalizedString(data.approvedSubmissionId);
        if (!submissionId) continue;
        const submission = await adminDb.collection(PROJECT_SUBMISSIONS)
          .doc(submissionId)
          .get();
        if (
          !submission.exists ||
          !hasApprovedConsentSnapshot(data, document.id, submission.data())
        ) {
          continue;
        }

        const publicNumber = await ensurePublicNumber(
          document.ref,
          data.publicId,
          req.clientUser.uid,
        );
        if (publicNumber === null) continue;
        const [entry] = createPublicGalleryItems([{
          projectId: document.id,
          designProject,
          data: {
            ...data,
            publicNumber,
            ...(typeof designProject?.designName === "string"
              ? { designName: designProject.designName }
              : {}),
          },
        }], req.clientUser.uid);
        if (entry) pageEntries.push(entry);
        if (pageEntries.length > limit) break;
      }
      if (snapshot.size < scanBatchSize) exhausted = true;
    }

    const hasMore = pageEntries.length > limit;
    const entries = pageEntries.slice(0, limit);
    const thumbnailUrls = new Map();
    await Promise.all(entries.map(async entry => {
      if (isSafePublicThumbnailPath(entry.thumbnailPath, entry.ownerId, entry.projectId)) {
        const thumbnail = adminStorage.file(entry.thumbnailPath);
        try {
          const [metadata] = await thumbnail.getMetadata();
          if (
            Number(metadata.size) > 0 &&
            ["image/jpeg", "image/png", "image/webp"].includes(metadata.contentType)
          ) {
            thumbnailUrls.set(
              entry.publicId,
              `/api/projects/public/${encodeURIComponent(entry.publicId)}/thumbnail`,
            );
          }
        } catch (error) {
          if (
            String(error?.code) !== "404" &&
            error?.code !== "storage/object-not-found"
          ) {
            throw error;
          }
        }
      }
    }));
    const designs = createPublicGalleryResponse(entries, thumbnailUrls);
    return res.json({
      success: true,
      designs,
      nextCursor: hasMore ? entries[entries.length - 1].publicId : null,
      hasMore,
    });
  } catch (error) {
    return sendFailure(res, error, "Unable to load public designs.");
  }
}

async function loadPublicProjectSnapshot(path) {
  try {
    const file = adminStorage.file(path);
    const [metadata] = await file.getMetadata();
    if (
      Number(metadata.size) > MAX_STRUCTURE_BYTES ||
      (typeof metadata.contentType === "string" &&
        metadata.contentType !== "application/json")
    ) {
      return null;
    }
    const [contents] = await file.download();
    const payload = JSON.parse(contents.toString("utf8"));
    return isRecord(payload) ? payload : null;
  } catch (error) {
    if (
      String(error?.code) === "404" ||
      error?.code === "storage/object-not-found" ||
      error instanceof SyntaxError
    ) {
      return null;
    }
    throw error;
  }
}

async function getPublicProjectPreview(req, res) {
  try {
    const publicId = normalizedString(req.params.publicId);
    const eligible = await getEligiblePublicProject(publicId, req.clientUser.uid);
    if (!eligible) return publicProjectNotFound(res);
    const publicNumber = await ensurePublicNumber(
      eligible.document.ref,
      publicId,
      req.clientUser.uid,
    );
    if (publicNumber === null) return publicProjectNotFound(res);

    const project = {
      ...eligible.data,
      publicNumber,
      projectId: normalizedString(eligible.data.projectId) || eligible.projectId,
    };
    const submissionRecord = eligible.submissionRecord;
    const fileContext = {
      project,
      projectId: eligible.projectId,
      ownerId: project.ownerId,
      submissionRecord,
    };
    const structurePath = resolveManagedProjectFilePath({
      ...fileContext,
      kind: "approved-structure",
    });
    const approvedPath = resolveManagedProjectFilePath({
      ...fileContext,
      kind: "approved",
    });
    const assetManifestPath = resolveManagedProjectFilePath({
      ...fileContext,
      kind: "approved-assets",
    });
    if (!structurePath || !approvedPath) {
      return publicProjectNotFound(res);
    }

    const [structure, interior, assetManifest] = await Promise.all([
      loadPublicProjectSnapshot(structurePath),
      loadPublicProjectSnapshot(approvedPath),
      assetManifestPath
        ? loadPublicProjectSnapshot(assetManifestPath)
        : Promise.resolve(null),
    ]);
    if (
      !structure ||
      !interior ||
      structure.projectId !== eligible.projectId ||
      structure.ownerId !== project.ownerId ||
      structure.workflowType !== "admin-managed" ||
      structure.structuralStatus !== "published" ||
      structure.structuralRevision !== submissionRecord.structureRevision ||
      structure.publishedStructuralRevision !== submissionRecord.structureRevision ||
      interior.projectId !== eligible.projectId ||
      interior.ownerId !== project.ownerId ||
      (assetManifest && (
        assetManifest.projectId !== eligible.projectId ||
        assetManifest.ownerId !== project.ownerId ||
        assetManifest.submissionId !== project.approvedSubmissionId
      ))
    ) {
      return publicProjectNotFound(res);
    }

    const [currentSnapshot, currentDesignSnapshot] = await Promise.all([
      eligible.document.ref.get(),
      adminDb.collection(DESIGN_PROJECTS).doc(eligible.projectId).get(),
    ]);
    if (
      !currentSnapshot.exists ||
      !isPubliclyEligibleProject(currentSnapshot.data(), req.clientUser.uid) ||
      currentSnapshot.data().publicId !== publicId ||
      currentSnapshot.data().approvedSubmissionId !== project.approvedSubmissionId ||
      isRemovedDesignProject(
        currentDesignSnapshot.exists ? currentDesignSnapshot.data() : null,
      )
    ) {
      return publicProjectNotFound(res);
    }

    const title = normalizedString(eligible.designProject?.designName) ||
      getDefaultDesignName(project, publicNumber);
    const signedAssetManifest = assetManifest
      ? await attachSubmissionAssetDownloadUrls(
        assetManifest,
        project,
        eligible.projectId,
        project.approvedSubmissionId,
      )
      : null;

    return res.json({
      success: true,
      publicId,
      title,
      projectData: createPublicProjectSnapshot(
        structure,
        interior,
        title,
        signedAssetManifest,
      ),
    });
  } catch (error) {
    return sendFailure(res, error, "Unable to load public design.");
  }
}

async function getPublicProjectThumbnail(req, res) {
  try {
    const eligible = await getEligiblePublicProject(
      normalizedString(req.params.publicId),
      req.clientUser.uid,
    );
    if (!eligible) return publicProjectNotFound(res);
    const path = eligible.data.thumbnailPath;
    if (!isSafePublicThumbnailPath(path, eligible.data.ownerId, eligible.projectId)) {
      return publicProjectNotFound(res);
    }

    const file = adminStorage.file(path);
    const [metadata] = await file.getMetadata();
    const contentType = metadata.contentType;
    if (
      Number(metadata.size) <= 0 ||
      Number(metadata.size) > 5 * 1024 * 1024 ||
      !["image/jpeg", "image/png", "image/webp"].includes(contentType)
    ) {
      return publicProjectNotFound(res);
    }
    const [contents] = await file.download();
    const [currentSnapshot, currentDesignSnapshot] = await Promise.all([
      eligible.document.ref.get(),
      adminDb.collection(DESIGN_PROJECTS).doc(eligible.projectId).get(),
    ]);
    if (
      !currentSnapshot.exists ||
      !isPubliclyEligibleProject(currentSnapshot.data(), req.clientUser.uid) ||
      currentSnapshot.data().publicId !== eligible.data.publicId ||
      isRemovedDesignProject(
        currentDesignSnapshot.exists ? currentDesignSnapshot.data() : null,
      )
    ) {
      return publicProjectNotFound(res);
    }
    return res.type(contentType).send(contents);
  } catch (error) {
    if (
      String(error?.code) === "404" ||
      error?.code === "storage/object-not-found"
    ) {
      return publicProjectNotFound(res);
    }
    return sendFailure(res, error, "Unable to load public design thumbnail.");
  }
}

async function acknowledgeProjectAccess(req, res) {
  const projectId = normalizedString(req.params.projectId);
  const ownerId = req.clientUser.uid;
  const reference = adminDb.collection(PROJECTS).doc(projectId);
  try {
    if (!projectId) throw httpError(400, "Project ID is required.");
    if (req.body?.agreementVersion !== ACCESS_AGREEMENT_VERSION) {
      throw httpError(400, "The project access agreement version is invalid.");
    }
    await adminDb.runTransaction(async transaction => {
      const [projectSnapshot, assignmentSnapshot] = await Promise.all([
        transaction.get(reference),
        getAssignmentForPlan(adminDb, projectId, ownerId, { transaction }),
      ]);
      if (!projectSnapshot.exists) throw httpError(404, "Project does not exist.");
      const project = projectSnapshot.data();
      assertAssignedClient(project, assignmentSnapshot, projectId, ownerId);
      if (getProjectStatus(project) === "submitted" || getProjectStatus(project) === "approved") {
        throw httpError(409, "This project is no longer available for client editing.");
      }
      if (hasCurrentProjectAccessAcknowledgement(project, ownerId)) return;
      const acceptedAt = FieldValue.serverTimestamp();
      transaction.set(reference, {
        accessAcknowledgement: {
          projectId,
          userId: ownerId,
          agreementType: "project-access",
          agreementVersion: ACCESS_AGREEMENT_VERSION,
          accepted: true,
          acceptedAt,
          deadlineAtAcceptance: project.deadline ?? null,
        },
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      recordProjectActivity(transaction, projectId, { uid: ownerId, role: "client" }, "project-acknowledged", {
        targetUserUid: ownerId,
        newValue: { agreementType: "project-access", agreementVersion: ACCESS_AGREEMENT_VERSION },
      });
    });
    return res.json({ success: true, agreementVersion: ACCESS_AGREEMENT_VERSION });
  } catch (error) {
    return sendFailure(res, error, "Unable to record project acknowledgement.");
  }
}

async function acknowledgeSubmissionAgreement(req, res) {
  const projectId = normalizedString(req.params.projectId);
  const ownerId = req.clientUser.uid;
  const reference = adminDb.collection(PROJECTS).doc(projectId);
  try {
    if (!projectId) throw httpError(400, "Project ID is required.");
    if (
      req.body?.agreementVersion !== SUBMISSION_AGREEMENT_VERSION ||
      req.body?.accepted !== true
    ) {
      throw httpError(400, "Explicit acknowledgement of the submission agreement is required.");
    }
    await adminDb.runTransaction(async transaction => {
      const [projectSnapshot, assignmentSnapshot] = await Promise.all([
        transaction.get(reference),
        getAssignmentForPlan(adminDb, projectId, ownerId, { transaction }),
      ]);
      if (!projectSnapshot.exists) throw httpError(404, "Project does not exist.");
      const project = projectSnapshot.data();
      assertAssignedClient(project, assignmentSnapshot, projectId, ownerId);
      const lockReason = getClientEditLockReason(project, getPhilippineDateTimeKey());
      if (lockReason) throw httpError(409, lockReason);
      if (!hasCurrentProjectAccessAcknowledgement(project, ownerId)) {
        throw httpError(409, "Acknowledge project access before submission.");
      }
      transaction.set(reference, {
        submissionAgreement: {
          projectId,
          userId: ownerId,
          agreementType: "project-submission",
          agreementVersion: SUBMISSION_AGREEMENT_VERSION,
          accepted: true,
          acceptedAt: FieldValue.serverTimestamp(),
        },
      }, { merge: true });
      recordProjectActivity(transaction, projectId, { uid: ownerId, role: "client" }, "submission-agreement-acknowledged", {
        targetUserUid: ownerId,
        newValue: { agreementType: "project-submission", agreementVersion: SUBMISSION_AGREEMENT_VERSION },
      });
    });
    return res.json({ success: true, agreementVersion: SUBMISSION_AGREEMENT_VERSION });
  } catch (error) {
    return sendFailure(res, error, "Unable to record submission agreement acknowledgement.");
  }
}

async function notifyProjectSubmitted(projectId, ownerId, project, submissionId) {
  const clientActor = await getClientActor(ownerId);
  await notifyProjectAdmins({
    eventKey: `project-submitted:${projectId}:${submissionId}`,
    eventType: "project-submitted",
    title: "Project submitted for review",
  }, projectId, clientActor, `${clientActor.name} submitted ${project.projectName || projectId} for review.`);
}

async function submitClientProject(req, res) {
  const projectId = normalizedString(req.params.projectId);
  const ownerId = req.clientUser.uid;
  const reference = adminDb.collection(PROJECTS).doc(projectId);
  let initial;
  let submissionId;
  let uploadedPath;
  try {
    if (!projectId) throw httpError(400, "Project ID is required.");
    if (
      req.body?.publicConsent !== undefined &&
      typeof req.body.publicConsent !== "boolean"
    ) {
      throw httpError(400, "Public consent must be true or false.");
    }
    const publicConsent = req.body?.publicConsent === true;
    const publicConsentAt = publicConsent ? FieldValue.serverTimestamp() : null;
    const [initialSnapshot, assignmentSnapshot] = await Promise.all([
      reference.get(),
      getAssignmentForPlan(adminDb, projectId, ownerId),
    ]);
    if (!initialSnapshot.exists) throw httpError(404, "Project does not exist.");
    initial = initialSnapshot.data();
    assertAssignedClient(initial, assignmentSnapshot, projectId, ownerId);
    const existingSubmission = await findExistingSubmission(
      adminDb,
      projectId,
      ownerId,
      initial,
      initial.currentDesignVersionId ?? null,
    );
    if (existingSubmission) {
      await notifyProjectSubmitted(
        projectId,
        ownerId,
        initial,
        existingSubmission.submissionId,
      );
      return res.json({ success: true, ...existingSubmission });
    }

    const initialLockReason = getClientEditLockReason(initial, getPhilippineDateTimeKey());
    if (initialLockReason) throw httpError(409, initialLockReason);
    if (
      !isCurrentProjectAcknowledgement(
        initial.submissionAgreement,
        projectId,
        ownerId,
        "project-submission",
        SUBMISSION_AGREEMENT_VERSION,
      ) ||
      !hasCurrentProjectAccessAcknowledgement(initial, ownerId)
    ) {
      throw httpError(409, "Acknowledge the Project Submission Agreement before submitting.");
    }
    const sourcePath = getInteriorStoragePath(initial, ownerId, projectId);
    if (!sourcePath) throw httpError(409, "Save a design version before submitting.");
    const [sourceContents] = await adminStorage.file(sourcePath).download();
    let submittedData;
    try {
      submittedData = JSON.parse(sourceContents.toString("utf8"));
    } catch {
      throw httpError(409, "The latest saved design version is invalid.");
    }
    if (
      !isRecord(submittedData) ||
      submittedData.projectId !== projectId ||
      submittedData.ownerId !== ownerId
    ) {
      throw httpError(409, "The saved design does not match this project and client.");
    }
    const structurePath = resolveManagedProjectFilePath({
      project: {
        ...initial,
        projectId: normalizedString(initial.projectId) || projectId,
      },
      projectId,
      ownerId,
      kind: "structure",
    });
    if (!structurePath) {
      throw httpError(409, "The published project structure is unavailable for asset snapshotting.");
    }
    const structureData = await loadJson(structurePath);
    if (
      !isRecord(structureData) ||
      structureData.projectId !== projectId ||
      structureData.ownerId !== ownerId
    ) {
      throw httpError(409, "The published project structure does not match this project and client.");
    }
    const structureRevision = initial.publishedStructuralRevision;
    if (
      !Number.isSafeInteger(structureRevision) ||
      structureData.structuralRevision !== structureRevision ||
      structureData.publishedStructuralRevision !== structureRevision
    ) {
      throw httpError(409, "The published project structure does not match its current revision.");
    }
    await assertProjectAssetsAvailable({
      db: adminDb,
      interiorData: submittedData,
      structureData,
    });

    const versionId = initial.currentDesignVersionId ?? `legacy-${randomUUID()}`;
    const versionNumber = Number.isSafeInteger(initial.currentDesignVersionNumber)
      ? initial.currentDesignVersionNumber
      : 0;
    submissionId = randomUUID();
    const submissionReference = adminDb.collection(PROJECT_SUBMISSIONS).doc(submissionId);
    uploadedPath = `projects/${ownerId}/${projectId}/submissions/${submissionId}.json`;
    await uploadJson(uploadedPath, sourceContents.toString("utf8"));

    const result = await withSubmissionAssetSnapshot({
      db: adminDb,
      storage: adminStorage,
      ownerId,
      projectId,
      submissionId,
      interiorData: submittedData,
      structureData,
    }, async assetManifestPath => {
      await adminDb.runTransaction(async transaction => {
        const [projectSnapshot, currentAssignment] = await Promise.all([
          transaction.get(reference),
          getAssignmentForPlan(adminDb, projectId, ownerId, { transaction }),
        ]);
        if (!projectSnapshot.exists) throw httpError(404, "Project does not exist.");
        const current = projectSnapshot.data();
        assertAssignedClient(current, currentAssignment, projectId, ownerId);
        const currentStatus = getProjectStatus(current);
        const currentLockReason = getClientEditLockReason(current, getPhilippineDateTimeKey());
        if (currentLockReason) throw httpError(409, currentLockReason);
        if (
          getInteriorStoragePath(current, ownerId, projectId) !== sourcePath ||
          (current.currentDesignVersionId ?? null) !== (initial.currentDesignVersionId ?? null) ||
          current.publishedStructuralRevision !== structureRevision ||
          current.jsonPath !== structurePath ||
          !isCurrentProjectAcknowledgement(
            current.submissionAgreement,
            projectId,
            ownerId,
            "project-submission",
            SUBMISSION_AGREEMENT_VERSION,
          ) ||
          !hasCurrentProjectAccessAcknowledgement(current, ownerId)
        ) {
          throw httpError(409, "The project changed during submission. Reload and try again.");
        }
        transaction.create(submissionReference, {
          projectId,
          ownerId,
          ...getPublicConsentFields(publicConsent, publicConsentAt),
          submissionId,
          versionId,
          versionNumber,
          snapshotType: "submission",
          snapshotPath: uploadedPath,
          structurePath,
          structureRevision,
          assetManifestPath,
          submittedBy: ownerId,
          submittedAt: FieldValue.serverTimestamp(),
          agreementVersion: SUBMISSION_AGREEMENT_VERSION,
        });
        transaction.set(reference, {
          ...getPublicConsentFields(publicConsent, publicConsentAt),
          projectStatus: "submitted",
          submittedVersionId: versionId,
          submittedVersionNumber: versionNumber,
          submittedSubmissionId: submissionId,
          submittedSnapshotPath: uploadedPath,
          submittedSnapshotUrl: FieldValue.delete(),
          submittedAt: FieldValue.serverTimestamp(),
          submittedBy: ownerId,
          updatedAt: FieldValue.serverTimestamp(),
        }, { merge: true });
        recordProjectActivity(
          transaction,
          projectId,
          { uid: ownerId, role: "client" },
          currentStatus === "revision-requested" ? "project-resubmitted" : "project-submitted",
          {
            targetUserUid: ownerId,
            versionId,
            newValue: { submissionId, versionNumber },
          },
        );
      });
      return { success: true, submissionId, versionId, versionNumber };
    });
    await notifyProjectSubmitted(projectId, ownerId, initial, submissionId);
    return res.json(result);
  } catch (error) {
    if (uploadedPath) {
      try {
        await deleteStorageObject(uploadedPath);
      } catch (cleanupError) {
        console.error("Project submission failed and its new snapshot could not be removed:", cleanupError);
        return res.status(500).json({ success: false, message: "Submission failed; temporary snapshot cleanup could not be confirmed." });
      }
    }
    if (initial) {
      try {
        const currentSnapshot = await reference.get();
        const currentProject = currentSnapshot.exists ? currentSnapshot.data() : {};
        const existingSubmission = await findExistingSubmission(
          adminDb,
          projectId,
          ownerId,
          currentProject,
          initial.currentDesignVersionId ?? null,
        );
        if (existingSubmission) {
          await notifyProjectSubmitted(
            projectId,
            ownerId,
            currentSnapshot.exists ? currentProject : initial,
            existingSubmission.submissionId,
          );
          return res.json({ success: true, ...existingSubmission });
        }
      } catch (retryError) {
        console.error("Unable to verify an idempotent project submission retry:", retryError);
        return res.status(500).json({
          success: false,
          message: "Unable to verify whether the project submission completed.",
        });
      }
    }
    return sendFailure(res, error, "Unable to submit project.");
  }
}

async function reviewSubmittedProject(req, res) {
  const projectId = normalizedString(req.params.projectId);
  const action = req.body?.action;
  const reason = normalizedString(req.body?.reason);
  const rawDesignName = req.body?.designName;
  const reference = adminDb.collection(PROJECTS).doc(projectId);
  const designReference = adminDb.collection(DESIGN_PROJECTS).doc(projectId);
  const counterReference = adminDb.collection("idCounters").doc(PUBLIC_DESIGN_COUNTER);
  try {
    if (!projectId) throw httpError(400, "Project ID is required.");
    if (!["approve", "request-revision"].includes(action)) {
      throw httpError(400, "Choose approve or request-revision.");
    }
    let designName = "";
    if (action === "approve") {
      if (rawDesignName !== undefined && typeof rawDesignName !== "string") {
        throw httpError(400, "Design name must be text.");
      }
      designName = typeof rawDesignName === "string" ? rawDesignName.trim() : "";
      if (designName.length > 80) {
        throw httpError(400, "Design name must be 80 characters or fewer.");
      }
    }
    if (action === "request-revision" && (!reason || reason.length > 2000)) {
      throw httpError(400, "Revision feedback is required and must be 2,000 characters or fewer.");
    }
    const result = await adminDb.runTransaction(async transaction => {
      const projectSnapshot = await transaction.get(reference);
      if (!projectSnapshot.exists) throw httpError(404, "Project does not exist.");
      const project = projectSnapshot.data();
      const status = getProjectStatus(project);
      if (!canTransitionProject(status, action)) {
        throw httpError(409, "Only a submitted project can be approved or returned for revision.");
      }
      const consentGranted = action === "approve" && project.publicConsent === true;
      const designSnapshot = consentGranted
        ? await transaction.get(designReference)
        : null;
      const counterSnapshot = consentGranted &&
        !designSnapshot.exists &&
        !designName
        ? await transaction.get(counterReference)
        : null;
      const update = {
        projectStatus: action === "approve" ? "approved" : "revision-requested",
        ...getProjectReviewVisibilityUpdate(action),
        reviewedBy: req.adminUser.uid,
        reviewedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      };
      if (action === "approve") {
        Object.assign(update, {
          approvedBy: req.adminUser.uid,
          approvedByName: req.adminUser.name || "",
          approvedAt: FieldValue.serverTimestamp(),
          approvedVersionId: project.submittedVersionId ?? null,
          approvedVersionNumber: Number.isSafeInteger(project.submittedVersionNumber)
            ? project.submittedVersionNumber
            : null,
          approvedSubmissionId: project.submittedSubmissionId ?? null,
          approvedSnapshotPath: project.submittedSnapshotPath ?? null,
          approvedSnapshotUrl: FieldValue.delete(),
        });
      } else {
        Object.assign(update, {
          ...getPublicConsentFields(false, null),
          revisionFeedback: reason,
          revisionRequestedAt: FieldValue.serverTimestamp(),
          revisionRequestedBy: req.adminUser.uid,
          submissionAgreement: null,
        });
      }
      transaction.set(reference, update, { merge: true });
      let approvedDesignName;
      if (consentGranted) {
        if (designSnapshot.exists) {
          approvedDesignName = normalizedString(designSnapshot.data().designName) ||
            getDefaultDesignName(project);
        } else {
          let nextNumber;
          if (!designName) {
            nextNumber = getNextDesignNumber(
              counterSnapshot,
              Number.isSafeInteger(project.publicNumber) && project.publicNumber > 0
                ? project.publicNumber
                : 0,
            );
            transaction.set(counterReference, {
              lastSequence: nextNumber,
              updatedAt: FieldValue.serverTimestamp(),
            }, { merge: true });
          }
          approvedDesignName = designName || `Design Inspiration #${nextNumber}`;
          transaction.create(designReference, {
            projectId,
            designName: approvedDesignName,
            removedAt: null,
            removedBy: null,
            createdAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          });
        }
      }
      recordProjectActivity(
        transaction,
        projectId,
        req.adminUser,
        action === "approve" ? "project-approved" : "revision-requested",
        {
          targetUserUid: project.ownerId,
          versionId: project.submittedVersionId ?? null,
          description: action === "request-revision" ? reason : undefined,
          newValue: action === "approve"
            ? { approvedSubmissionId: project.submittedSubmissionId ?? null }
            : { projectStatus: "revision-requested" },
        },
      );
      return {
        projectStatus: update.projectStatus,
        submittedSubmissionId: project.submittedSubmissionId,
        ownerId: project.ownerId,
        projectName: project.projectName,
        designName: approvedDesignName,
      };
    });
    await notifyProjectAdmins({
      eventKey: `admin-project-review:${action}:${projectId}:${result.submittedSubmissionId || "current"}`,
      eventType: action === "approve" ? "project-approved" : "project-revised",
      title: action === "approve" ? "Project approved" : "Project revision requested",
    }, projectId, req.adminUser, `Admin ${req.adminUser.name || "Unknown"} ${action === "approve" ? "approved" : "requested revisions to"} ${result.projectName || projectId}.`);
    const recipient = result.ownerId;
    if (recipient) {
      await notifyProjectClient({
        eventKey: `${action === "approve" ? "project-approved" : "project-revised"}:${projectId}:${result.submittedSubmissionId || "current"}`,
        eventType: action === "approve" ? "project-approved" : "project-revised",
        title: action === "approve" ? `"${result.projectName || projectId}" is approved` : `"${result.projectName || projectId}" has been revised`,
      }, projectId, recipient, req.adminUser, action === "approve" ? `Admin ${req.adminUser.name || "Unknown"} approved "${result.projectName || projectId}".` : `Admin ${req.adminUser.name || "Unknown"} made revisions to "${result.projectName || projectId}".`);
    }
    return res.json({ success: true, ...result });
  } catch (error) {
    return sendFailure(res, error, "Unable to review submitted project.");
  }
}

async function updateProjectPublicVisibility(req, res) {
  const projectId = normalizedString(req.params.projectId);
  const requestedVisibility = req.body?.isPublic;
  const reference = adminDb.collection(PROJECTS).doc(projectId);
  try {
    if (!projectId) throw httpError(400, "Project ID is required.");
    if (typeof requestedVisibility !== "boolean") {
      throw httpError(400, "Public visibility must be true or false.");
    }

    const result = await adminDb.runTransaction(async transaction => {
      const snapshot = await transaction.get(reference);
      if (!snapshot.exists) throw httpError(404, "Project does not exist.");
      const project = snapshot.data();
      let generatedPublicNumber;
      let counterReference;
      let counterSnapshot;
      if (
        requestedVisibility &&
        (!Number.isSafeInteger(project.publicNumber) || project.publicNumber < 1)
      ) {
        counterReference = adminDb.collection("idCounters").doc("public-design-inspirations");
        counterSnapshot = await transaction.get(counterReference);
        const previousNumber = counterSnapshot.exists
          ? Number(counterSnapshot.data().lastSequence ?? 0)
          : 0;
        if (!Number.isSafeInteger(previousNumber) || previousNumber < 0) {
          throw httpError(500, "The public design number counter is invalid.");
        }
        generatedPublicNumber = previousNumber + 1;
        if (!Number.isSafeInteger(generatedPublicNumber)) {
          throw httpError(500, "Unable to generate another public design number.");
        }
      }
      const visibilityUpdate = getPublicVisibilityUpdate(
        project,
        requestedVisibility,
        requestedVisibility ? randomUUID() : "",
        generatedPublicNumber,
      );
      if (!visibilityUpdate) {
        throw httpError(
          409,
          "Only an approved project with explicit client consent can be made public.",
        );
      }

      const wasPublic = project.isPublic === true;
      transaction.set(reference, {
        ...visibilityUpdate,
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      if (counterReference && counterSnapshot) {
        transaction.set(counterReference, {
          lastSequence: generatedPublicNumber,
          updatedAt: FieldValue.serverTimestamp(),
        }, { merge: true });
      }
      recordProjectActivity(
        transaction,
        projectId,
        req.adminUser,
        requestedVisibility ? "project-made-public" : "project-made-private",
        {
          targetUserUid: project.ownerId,
          previousValue: { isPublic: wasPublic },
          newValue: { isPublic: requestedVisibility },
        },
      );

      return {
        isPublic: requestedVisibility,
        publicId: visibilityUpdate.publicId ?? project.publicId ?? null,
      };
    });
    return res.json({ success: true, ...result });
  } catch (error) {
    return sendFailure(res, error, "Unable to update project public visibility.");
  }
}

function assertDesignProjectEligible(project) {
  if (getProjectStatus(project) !== "approved" || project.publicConsent !== true) {
    throw httpError(400, "Only approved projects with public sharing consent can be managed as design projects.");
  }
}

async function renameDesignProject(req, res) {
  const projectId = normalizedString(req.params.projectId);
  const rawName = req.body?.designName;
  const designName = typeof rawName === "string" ? rawName.trim() : "";
  const projectReference = adminDb.collection(PROJECTS).doc(projectId);
  const designReference = adminDb.collection(DESIGN_PROJECTS).doc(projectId);
  try {
    if (!projectId) throw httpError(400, "Project ID is required.");
    if (typeof rawName !== "string" || !designName || designName.length > 80) {
      throw httpError(400, "Design name is required and must be 80 characters or fewer.");
    }

    const result = await adminDb.runTransaction(async transaction => {
      const [projectSnapshot, designSnapshot] = await Promise.all([
        transaction.get(projectReference),
        transaction.get(designReference),
      ]);
      if (!projectSnapshot.exists) throw httpError(404, "Project does not exist.");
      const project = projectSnapshot.data();
      assertDesignProjectEligible(project);
      if (designSnapshot.exists && designSnapshot.data().removedAt != null) {
        throw httpError(400, "Removed design projects cannot be renamed.");
      }

      const oldName = normalizedString(designSnapshot.data()?.designName) ||
        getDefaultDesignName(project);
      transaction.set(designReference, {
        projectId,
        designName,
        removedAt: designSnapshot.data()?.removedAt ?? null,
        removedBy: designSnapshot.data()?.removedBy ?? null,
        ...(!designSnapshot.data()?.createdAt
          ? { createdAt: FieldValue.serverTimestamp() }
          : {}),
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      recordProjectActivity(transaction, projectId, req.adminUser, "design-renamed", {
        targetUserUid: project.ownerId,
        projectName: project.projectName,
        previousValue: { designName: oldName },
        newValue: { designName },
      });
      return { designName };
    });
    return res.json({ success: true, ...result });
  } catch (error) {
    return sendFailure(res, error, "Unable to rename design project.");
  }
}

async function removeDesignProject(req, res) {
  const projectId = normalizedString(req.params.projectId);
  const projectReference = adminDb.collection(PROJECTS).doc(projectId);
  const designReference = adminDb.collection(DESIGN_PROJECTS).doc(projectId);
  const counterReference = adminDb.collection("idCounters").doc(PUBLIC_DESIGN_COUNTER);
  try {
    if (!projectId) throw httpError(400, "Project ID is required.");
    const result = await adminDb.runTransaction(async transaction => {
      const [projectSnapshot, designSnapshot] = await Promise.all([
        transaction.get(projectReference),
        transaction.get(designReference),
      ]);
      if (!projectSnapshot.exists) throw httpError(404, "Project does not exist.");
      const project = projectSnapshot.data();
      assertDesignProjectEligible(project);
      if (designSnapshot.exists && designSnapshot.data().removedAt != null) {
        throw httpError(400, "Design project is already removed.");
      }

      const needsNumber = !designSnapshot.exists &&
        !(Number.isSafeInteger(project.publicNumber) && project.publicNumber > 0);
      const counterSnapshot = needsNumber
        ? await transaction.get(counterReference)
        : null;
      const removedAt = Timestamp.now();
      const generatedNumber = needsNumber
        ? getNextDesignNumber(
          counterSnapshot,
          Number.isSafeInteger(project.publicNumber) && project.publicNumber > 0
            ? project.publicNumber
            : 0,
        )
        : null;
      const designName = normalizedString(designSnapshot.data()?.designName) ||
        getDefaultDesignName(project, generatedNumber ?? 1);
      if (!designSnapshot.exists && needsNumber) {
        transaction.set(counterReference, {
          lastSequence: generatedNumber,
          updatedAt: FieldValue.serverTimestamp(),
        }, { merge: true });
      }
      if (designSnapshot.exists) {
        transaction.set(designReference, {
          projectId,
          designName,
          ...(!designSnapshot.data().createdAt
            ? { createdAt: FieldValue.serverTimestamp() }
            : {}),
          removedAt,
          removedBy: req.adminUser.uid,
          updatedAt: FieldValue.serverTimestamp(),
        }, { merge: true });
      } else {
        transaction.create(designReference, {
          projectId,
          designName,
          removedAt,
          removedBy: req.adminUser.uid,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
      recordProjectActivity(transaction, projectId, req.adminUser, "design-removed", {
        targetUserUid: project.ownerId,
        projectName: project.projectName,
        previousValue: { designName },
        newValue: { removedAt: removedAt.toDate().toISOString() },
      });
      return {
        designName,
        removedAt: removedAt.toDate().toISOString(),
        removedBy: req.adminUser.uid,
      };
    });
    return res.json({ success: true, ...result });
  } catch (error) {
    return sendFailure(res, error, "Unable to remove design project.");
  }
}

async function restoreDesignProject(req, res) {
  const projectId = normalizedString(req.params.projectId);
  const projectReference = adminDb.collection(PROJECTS).doc(projectId);
  const designReference = adminDb.collection(DESIGN_PROJECTS).doc(projectId);
  try {
    if (!projectId) throw httpError(400, "Project ID is required.");
    const result = await adminDb.runTransaction(async transaction => {
      const [projectSnapshot, designSnapshot] = await Promise.all([
        transaction.get(projectReference),
        transaction.get(designReference),
      ]);
      if (!projectSnapshot.exists) throw httpError(404, "Project does not exist.");
      assertDesignProjectEligible(projectSnapshot.data());
      if (!designSnapshot.exists || designSnapshot.data().removedAt == null) {
        throw httpError(400, "Design project is not removed.");
      }
      const designName = normalizedString(designSnapshot.data().designName) ||
        getDefaultDesignName(projectSnapshot.data());
      transaction.set(designReference, {
        projectId,
        designName,
        ...(!designSnapshot.data().createdAt
          ? { createdAt: FieldValue.serverTimestamp() }
          : {}),
        removedAt: null,
        removedBy: null,
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      recordProjectActivity(transaction, projectId, req.adminUser, "design-restored", {
        targetUserUid: projectSnapshot.data().ownerId,
        projectName: projectSnapshot.data().projectName,
        previousValue: { removedAt: timestampToIso(designSnapshot.data().removedAt) },
        newValue: { designName },
      });
      return { designName, removedAt: null };
    });
    return res.json({ success: true, ...result });
  } catch (error) {
    return sendFailure(res, error, "Unable to restore design project.");
  }
}

async function readProjectActivity(projectId) {
  const snapshot = await adminDb.collection(PROJECT_ACTIVITY)
    .where("projectId", "==", projectId)
    .get();
  return snapshot.docs
    .map(document => {
      const data = document.data();
      return {
        id: document.id,
        ...data,
        createdAt: timestampToIso(data.createdAt),
      };
    })
    .sort((first, second) => {
      const getTime = value => {
        if (typeof value?.toMillis === "function") return value.toMillis();
        if (value instanceof Date) return value.getTime();
        if (typeof value === "string") {
          const parsed = Date.parse(value);
          return Number.isNaN(parsed) ? 0 : parsed;
        }
        return 0;
      };
      const firstTime = getTime(first.createdAt);
      const secondTime = getTime(second.createdAt);
      return secondTime - firstTime;
    })
    .slice(0, 100);
}

async function getProjectActivity(req, res) {
  try {
    const projectId = normalizedString(req.params.projectId);
    if (!projectId) throw httpError(400, "Project ID is required.");
    const project = await adminDb.collection(PROJECTS).doc(projectId).get();
    if (!project.exists) throw httpError(404, "Project does not exist.");
    return res.json({ success: true, activities: await readProjectActivity(projectId) });
  } catch (error) {
    return sendFailure(res, error, "Unable to load project activity.");
  }
}

async function getClientProjectActivity(req, res) {
  try {
    const projectId = normalizedString(req.params.projectId);
    const ownerId = req.clientUser.uid;
    if (!projectId) throw httpError(400, "Project ID is required.");
    const [project, assignment] = await Promise.all([
      adminDb.collection(PROJECTS).doc(projectId).get(),
      getAssignmentForPlan(adminDb, projectId, ownerId),
    ]);
    if (!project.exists) throw httpError(404, "Project does not exist.");
    assertAssignedClient(project.data(), assignment, projectId, ownerId);
    return res.json({ success: true, activities: await readProjectActivity(projectId) });
  } catch (error) {
    return sendFailure(res, error, "Unable to load project activity.");
  }
}

async function deleteDraft(req, res) {
  const draftId = normalizedString(req.params.draftId);
  const reference = adminDb.collection(DRAFTS).doc(draftId);
  try {
    if (!draftId) throw httpError(400, "Draft ID is required.");
    const storagePath = await adminDb.runTransaction(async transaction => {
      const snapshot = await transaction.get(reference);
      if (!snapshot.exists) throw httpError(404, "Floor-plan draft does not exist.");
      const draft = snapshot.data();
      if (draft.createdBy !== req.adminUser.uid) {
        throw httpError(403, "Only the administrator who created this draft may delete it.");
      }
      if (draft.publishedProjectId) {
        throw httpError(409, "A published floor plan cannot be deleted as a draft.");
      }
      const path = normalizedString(draft.draftJsonPath);
      const expectedPrefix = `adminManagedFloorPlanDrafts/${req.adminUser.uid}/${draftId}/`;
      if (path && !path.startsWith(expectedPrefix)) {
        throw httpError(409, "Draft storage path does not match the draft owner.");
      }
      transaction.set(reference, {
        deleting: true,
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      return path;
    });
    if (storagePath) await deleteStorageObject(storagePath);
    await adminDb.runTransaction(async transaction => {
      const snapshot = await transaction.get(reference);
      if (!snapshot.exists) return;
      const draft = snapshot.data();
      const assignmentSnapshot = await getAssignmentForPlan(
        adminDb,
        draftId,
        normalizedString(draft.intendedClientId),
        {
          planType: "draft",
          legacyOwnerIds: [normalizedString(draft.intendedClientAccountId)],
          transaction,
        },
      );
      if (draft.createdBy !== req.adminUser.uid || draft.publishedProjectId || draft.deleting !== true) {
        throw httpError(409, "Draft status changed while deleting.");
      }
      transaction.delete(reference);
      if (
        assignmentSnapshot.exists &&
        assignmentSnapshot.data().status === "draft" &&
        assignmentSnapshot.data().draftId === draftId
      ) {
        transaction.delete(planAssignmentReference(adminDb, draftId, "draft"));
      }
    });
    return res.json({ success: true });
  } catch (error) {
    return sendFailure(res, error, "Unable to delete floor-plan draft.");
  }
}

router.get("/admin/floor-plan-clients", requireRole("admin", "superadmin"), searchClients);
router.get("/admin/projects", requireRole("admin", "superadmin"), (req, res) => getAdminProjects(req, res, false));
router.get("/admin/floor-plans", requireRole("admin", "superadmin"), (req, res) => getAdminProjects(req, res, true));
router.get("/admin/projects/:projectId", requireRole("admin", "superadmin"), getProject);
router.get("/admin/users/:accountId/projects", requireRole("admin", "superadmin"), getAdminAccountProjects);
router.post("/admin/floor-plan-drafts", requireRole("admin", "superadmin"), createDraft);
router.post("/client/first-login", authenticateClient, createClientWelcomeNotification);
router.get("/admin/floor-plan-drafts/:draftId", requireRole("admin", "superadmin"), getDraft);
router.put("/admin/floor-plan-drafts/:draftId", requireRole("admin", "superadmin"), saveDraft);
router.post("/admin/floor-plan-drafts/:draftId/publish", requireRole("admin", "superadmin"), publishDraft);
router.delete("/admin/floor-plan-drafts/:draftId", requireRole("admin", "superadmin"), deleteDraft);
router.put("/admin/projects/:projectId/structure", requireRole("admin", "superadmin"), saveProjectStructure);
router.get("/admin/projects/:projectId/files/:kind", requireRole("admin", "superadmin"), getAdminManagedProjectFile);
router.get("/admin/projects/:projectId/files/:kind/:fileId", requireRole("admin", "superadmin"), getAdminManagedProjectFile);
router.put("/projects/:projectId/managed-interior", authenticateClient, saveClientInterior);
router.get("/projects/:projectId/workflow", authenticateClient, getClientProjectWorkflow);
router.post("/projects/:projectId/opened", authenticateClient, recordClientProjectOpened);
router.post("/projects/:projectId/deadline-extension-request", authenticateClient, requestProjectDeadlineExtension);
router.post("/client/profile-updated", authenticateClient, recordClientProfileUpdated);
router.post("/admin/projects/:projectId/opened", requireRole("admin", "superadmin"), recordAdminProjectOpened);
router.get("/projects/public", setPublicNoCacheHeaders, authenticateClient, listPublicProjects);
router.get("/projects/public/:publicId/thumbnail", setPublicNoCacheHeaders, authenticateClient, getPublicProjectThumbnail);
router.get("/projects/public/:publicId", setPublicNoCacheHeaders, authenticateClient, getPublicProjectPreview);
router.get("/projects/:projectId/files/:kind", authenticateClient, getClientManagedProjectFile);
router.get("/projects/:projectId/files/:kind/:fileId", authenticateClient, getClientManagedProjectFile);
router.post("/projects/:projectId/access-acknowledgement", authenticateClient, acknowledgeProjectAccess);
router.post("/projects/:projectId/submission-agreement", authenticateClient, acknowledgeSubmissionAgreement);
router.post("/projects/:projectId/submit", authenticateClient, submitClientProject);
router.post("/admin/projects/:projectId/review", requireRole("admin", "superadmin"), reviewSubmittedProject);
router.patch("/admin/projects/:projectId/public-visibility", requireRole("admin", "superadmin"), updateProjectPublicVisibility);
router.patch("/projects/:projectId/design-name", requireRole("admin", "superadmin"), renameDesignProject);
router.post("/projects/:projectId/design-removal", requireRole("admin", "superadmin"), removeDesignProject);
router.post("/projects/:projectId/design-restore", requireRole("admin", "superadmin"), restoreDesignProject);
router.get("/admin/projects/:projectId/activity", requireRole("admin", "superadmin"), getProjectActivity);
router.get("/projects/:projectId/activity", authenticateClient, getClientProjectActivity);
export default router;
