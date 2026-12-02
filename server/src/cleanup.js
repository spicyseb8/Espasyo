
import { getApp } from "firebase-admin/app";
import { adminAuth, adminDb, adminStorage } from "./firebase-admin.js";
import {
  isProtectedSuperadminDocument,
  parseResetOptions,
} from "./cleanup-plan.js";

// ============================================================
// ESPASYO PROJECT DATA RESET
// ============================================================

const PRESERVED_COLLECTIONS = new Set([
  "users",
  "adminEmployees",
  "assets",
  "systemCounters",
  "idCounters",
  "systemMigrations",
  "assetUsageLocks",
  "discontinued_assets",
]);

const DELETE_COLLECTIONS = new Set([
  "projects",
  "adminManagedFloorPlanDrafts",
  "adminManagedProjectAssignments",
  "projectActivity",
  "projectSubmissions",
  "projectVersions",
  "adminComments",
  "notificationCounters",
  "notificationEventKeys",
  "notifications",
]);

const STORAGE_PREFIXES_TO_DELETE = Object.freeze([
  "projects/",
  "adminManagedFloorPlanDrafts/",
]);

// ============================================================
// HELPERS
// ============================================================

function printSection(title) {
  console.log("\n" + "=".repeat(70));
  console.log(title);
  console.log("=".repeat(70));
}

async function getRootCollections() {
  return await adminDb.listCollections();
}

async function countDocuments(collectionRef) {
  const snapshot = await collectionRef.get();
  return snapshot.size;
}

async function countDescendantDocuments(documentRef) {
  let count = 0;
  const subcollections = await documentRef.listCollections();

  for (const subcollection of subcollections) {
    const snapshot = await subcollection.get();
    count += snapshot.size;

    for (const document of snapshot.docs) {
      count += await countDescendantDocuments(document.ref);
    }
  }

  return count;
}

async function countOrphanNotificationRecipients() {
  const [notifications, recipients] = await Promise.all([
    adminDb.collection("notifications").get(),
    adminDb.collectionGroup("recipients").get(),
  ]);
  const notificationIds = new Set(notifications.docs.map(document => document.id));

  return recipients.docs.filter(document => {
    const path = document.ref.path.split("/");
    return path.length === 4 &&
      path[0] === "notifications" &&
      path[2] === "recipients" &&
      !notificationIds.has(path[1]);
  }).length;
}

async function inspectStorage() {
  printSection("STORAGE INVENTORY");

  for (const prefix of STORAGE_PREFIXES_TO_DELETE) {
    const [files] = await adminStorage.getFiles({ prefix });
    console.log(`  ${prefix}: ${files.length} objects to delete`);
  }
}

// ============================================================
// SUPERADMIN VALIDATION
// ============================================================

async function validateSuperadmin() {
  printSection("CHECKING SUPERADMIN PROTECTION");

  const superadminSnapshot = await adminDb
    .collection("adminEmployees")
    .where("role", "==", "superadmin")
    .get();
  const superadminProfiles = superadminSnapshot.docs.filter(
    document => typeof document.data().uid === "string" &&
      document.data().uid.trim() !== "",
  );

  if (superadminProfiles.length !== 1) {
    throw new Error(
      `Expected one superadmin profile; found ${superadminProfiles.length}. Reset aborted.`,
    );
  }

  const employeeDocument = superadminProfiles[0];
  const employee = employeeDocument.data();
  const uid = employee.uid.trim();
  const authUser = await adminAuth.getUser(uid);
  if (authUser.uid !== uid || authUser.disabled) {
    throw new Error("Superadmin Auth verification failed. Reset aborted.");
  }

  console.log("Exactly one active superadmin Auth account and profile were verified.");
  console.log(`Protected Firestore profile: adminEmployees/${employeeDocument.id}`);
  return {
    uid,
    documentId: employeeDocument.id,
  };
}

// ============================================================
// FIRESTORE INVENTORY
// ============================================================

async function inspectFirestore() {
  printSection("FIRESTORE ROOT COLLECTION INVENTORY");

  const collections = await getRootCollections();

  const inventory = [];
  const unreviewed = [];

  for (const collection of collections) {
    const name = collection.id;
    const count = await countDocuments(collection);

    let status;

    if (PRESERVED_COLLECTIONS.has(name)) {
      status = "PRESERVE";
    } else if (DELETE_COLLECTIONS.has(name)) {
      status = "DELETE CANDIDATE";
    } else {
      status = "UNREVIEWED - NOT TOUCHED";
      unreviewed.push(name);
    }

    inventory.push({
      name,
      count,
      status,
      ref: collection,
    });

    console.log(
      `  ${status.padEnd(23)} ${name}: ${count} documents`
    );
  }

  if (unreviewed.length > 0) {
    console.log("\nUNREVIEWED COLLECTIONS FOUND:");

    for (const name of unreviewed) {
      console.log(`  - ${name}`);
    }

    console.log(
      "\nReview these collections. Add project/account collections " +
      "to DELETE_COLLECTIONS and collections that must remain to " +
      "PRESERVED_COLLECTIONS."
    );
  }

  return {
    inventory,
    unreviewed,
  };
}

// ============================================================
// FIRESTORE DELETION PLAN
// ============================================================

async function inspectDeletionPlan(
  inventory,
  superadmin,
  includeDescendantCounts,
) {
  printSection("FIRESTORE DELETION PLAN");

  const deletionPlan = [];
  let totalDocuments = 0;
  let totalDescendantDocuments = 0;

  for (const collection of inventory) {
    if (!DELETE_COLLECTIONS.has(collection.name)) continue;

    const snapshot = await collection.ref.get();
    const documents = [];
    let descendantDocuments = 0;

    for (const document of snapshot.docs) {
      const data = document.data();

      if (
        isProtectedSuperadminDocument(
          collection.name,
          document.id,
          data,
          superadmin,
        )
      ) {
        continue;
      }

      documents.push(document.ref);
      if (includeDescendantCounts) {
        descendantDocuments += await countDescendantDocuments(document.ref);
      }
    }

    deletionPlan.push({
      name: collection.name,
      documents,
    });

    totalDocuments += documents.length;
    totalDescendantDocuments += descendantDocuments;

    console.log(
      `  ${collection.name}: ${documents.length} documents to delete`
    );

    if (includeDescendantCounts) {
      console.log(
        `    Descendant documents to delete recursively: ${descendantDocuments}`
      );
    }
  }

  console.log(
    `\nTotal root documents to delete: ${totalDocuments}`
  );

  if (includeDescendantCounts) {
    console.log(
      `Total descendant documents to delete recursively: ${totalDescendantDocuments}`
    );
    console.log(
      `Total root and descendant documents to delete: ${totalDocuments + totalDescendantDocuments}`
    );
  }

  return {
    deletionPlan,
    totalDocuments,
    totalDescendantDocuments,
  };
}

// ============================================================
// DELETE FIRESTORE DOCUMENTS
// ============================================================

async function deleteFirestoreDocuments(deletionPlan) {
  printSection("DELETING FIRESTORE DATA");

  let deleted = 0;

  for (const collection of deletionPlan) {
    console.log(`\nProcessing: ${collection.name}`);

    for (const documentRef of collection.documents) {
      // recursiveDelete removes the document and its subcollections.
      await adminDb.recursiveDelete(documentRef);

      deleted++;

      console.log(`  DELETED: ${documentRef.path}`);
    }
  }

  console.log("\nFIRESTORE DELETION SUMMARY");
  console.log(`Deleted root documents: ${deleted}`);
}

async function deleteStorageObjects() {
  printSection("DELETING PROJECT STORAGE");

  let deleted = 0;

  for (const prefix of STORAGE_PREFIXES_TO_DELETE) {
    const [files] = await adminStorage.getFiles({ prefix });
    console.log(`\nProcessing Storage prefix: ${prefix}`);

    for (const file of files) {
      try {
        await file.delete();
      } catch (error) {
        console.error(`  FAILED: ${file.name}`, error.message);
        throw error;
      }

      deleted++;
      console.log(`  DELETED: ${file.name}`);
    }
  }

  console.log(`Deleted Storage objects: ${deleted}`);
}

// ============================================================
// MAIN
// ============================================================

async function main() {
  const { projectId, execute } = parseResetOptions(
    process.argv.slice(2),
    getApp().options.projectId,
    adminStorage.name,
  );

  console.log("\nESPASYO PROJECT DATA RESET");
  console.log("========================================");

  console.log(`Firebase project: ${projectId}`);
  console.log(`Storage bucket: ${adminStorage.name}`);
  console.log(`Mode: ${execute ? "LIVE EXECUTION" : "DRY RUN"}`);

  console.log(
    "Preserved collections: users, adminEmployees, assets, systemCounters, " +
    "idCounters, systemMigrations, assetUsageLocks, and discontinued_assets",
  );

  // 1. Verify the superadmin before planning any deletion.
  const superadmin = await validateSuperadmin();

  // 2. Inspect all root Firestore collections.
  const { inventory, unreviewed } = await inspectFirestore();

  // 3. Build the Firestore deletion plan.
  const { deletionPlan, totalDocuments } =
    await inspectDeletionPlan(inventory, superadmin, !execute);

  // 4. Show protected records.
  printSection("PROTECTED FIRESTORE PROFILES");

  console.log(`  KEEP adminEmployees/${superadmin.documentId}`);
  console.log("  KEEP user profile documents associated with the same Auth UID");

  // 5. Show preserved collections.
  printSection("PRESERVED COLLECTIONS");

  for (const collection of inventory) {
    if (PRESERVED_COLLECTIONS.has(collection.name)) {
      console.log(
        `  KEEP ${collection.name}: ${collection.count} documents`
      );
    }
  }

  // 6. Never allow live execution with unreviewed collections.
  if (execute && unreviewed.length > 0) {
    throw new Error(
      "LIVE EXECUTION BLOCKED: Unreviewed Firestore collections remain."
    );
  }

  // 7. Dry-run mode: stop without deleting anything.
  if (!execute) {
    printSection("DRY RUN COMPLETE");

    console.log("DRY RUN ONLY — NOTHING WAS DELETED.");
    await inspectStorage();
    console.log(
      `Orphan notifications/*/recipients documents (missing parent notification): ` +
      `${await countOrphanNotificationRecipients()}`
    );

    console.log("\nReview every collection and count above.");

    console.log("To execute, pass the exact project and bucket confirmations:");
    console.log(
      `npm run reset:firebase -- --project-id=${projectId} --execute --confirm-project-id=${projectId} --confirm-storage-bucket=${adminStorage.name}`,
    );

    return;
  }

  // 8. Final confirmation summary.
  printSection("LIVE DELETION CONFIRMATION");

  console.log(
    `Firestore root documents to delete: ${totalDocuments}`
  );

  console.log(
    `Storage prefixes to delete: ${STORAGE_PREFIXES_TO_DELETE.join(", ")}`
  );
  console.log("Users, Auth accounts, and employees will be preserved.");
  console.log("Assets and all Storage objects outside the target prefixes will be preserved.");

  // 9. Execute deletion.
  await deleteFirestoreDocuments(deletionPlan);
  await deleteStorageObjects();

  printSection("RESET COMPLETE");

  console.log("Espasyo project data reset completed.");
  console.log(
    "Users, Auth accounts, employees, assets, and Storage outside the target prefixes were preserved.",
  );
}

// ============================================================
// EXECUTION
// ============================================================

main().catch((error) => {
  console.error("\nRESET ABORTED");
  console.error(error);

  process.exitCode = 1;
});
