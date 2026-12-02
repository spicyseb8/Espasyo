import { adminDb, adminStorage } from "./firebase-admin.js";
import { backfillProjectAssetIndexes } from "./main/project-asset-index-backfill.js";

const argumentsList = process.argv.slice(2);
const unknownArguments = argumentsList.filter(argument =>
  !["--dry-run", "--apply"].includes(argument)
);
if (unknownArguments.length) {
  throw new Error(`Unknown arguments: ${unknownArguments.join(", ")}`);
}
if (argumentsList.includes("--dry-run") && argumentsList.includes("--apply")) {
  throw new Error("Choose either --dry-run or --apply, not both.");
}

const apply = argumentsList.includes("--apply");
const result = await backfillProjectAssetIndexes({
  db: adminDb,
  storage: adminStorage,
  apply,
});

console.log(`Mode: ${apply ? "apply" : "dry-run"}`);
console.log(`Projects scanned: ${result.projectsScanned}`);
console.log(`Projects covered: ${result.projectsCovered}`);
console.log(`Indexes updated: ${result.projectsUpdated}`);
for (const project of result.projectReports) {
  console.log(
    `${project.projectId} | ${project.workflowType}/${project.projectStatus} | ` +
    `asset IDs ${project.oldAssetIdCount} -> ${project.newAssetIdCount} | ` +
    `published structure ${project.oldPublishedStructureAssetIdCount} -> ` +
    `${project.newPublishedStructureAssetIdCount}`,
  );
}
console.log(`Projects skipped: ${result.skipped}`);
if (result.errors.length) {
  console.log("Skipped project reasons:");
  for (const project of result.errors) {
    console.log(
      `  ${project.projectId} | ${project.workflowType}/${project.projectStatus} | ` +
      `asset IDs ${project.oldAssetIdCount} -> ${project.newAssetIdCount ?? "unknown"} | ` +
      `${project.reason}`,
    );
  }
}
