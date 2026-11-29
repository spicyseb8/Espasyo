import { adminDb, adminStorage } from "./firebase-admin.js";
import { backfillSubmissionAssetSnapshots } from "./main/submission-asset-snapshot-backfill.js";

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
const result = await backfillSubmissionAssetSnapshots({
  db: adminDb,
  storage: adminStorage,
  apply,
});

console.log(`Mode: ${apply ? "apply" : "dry-run"}`);
console.log(`Submissions scanned: ${result.submissionsScanned}`);
console.log(`Snapshots created: ${result.snapshotsCreated}`);
if (!apply) console.log(`Snapshots that would be created: ${result.snapshotsWouldCreate}`);
console.log(`Skipped: ${result.skipped}`);
console.log("Submissions with assets that no longer exist:");
if (result.unrecoverable.length === 0) {
  console.log("  none");
} else {
  for (const submission of result.unrecoverable) {
    console.log(
      `  ${submission.projectName} (${submission.projectId}), submission ${submission.submissionId}`,
    );
    for (const asset of submission.missingAssets) {
      console.log(`    ${asset.name ? `${asset.name} ` : ""}(${asset.assetId})`);
    }
  }
}
if (result.issues.length) {
  console.log("Other skipped submissions:");
  for (const issue of result.issues) {
    console.log(
      `  ${issue.projectName ?? issue.projectId ?? "unknown project"}, submission ${issue.submissionId}: ${issue.reason}`,
    );
  }
}
