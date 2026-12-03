# Espasyo Database Documentation

> **Scope:** source-code and repository documentation audit. This file is based on the existing Firebase/Firestore implementation and source references. It does not reflect live database inspection and does not modify the database.
>
> **Field status:** `VERIFIED` means the field appears in source writer/reader code. `LEGACY` means compatibility code or migrations reference it. `UNKNOWN` means the repository does not define the type, nullability, or default.

## 1. Project Database Overview

Espasyo uses a document-oriented architecture:

- Firebase Authentication provides the authentication identity and Firebase UID.
- Cloud Firestore stores account profiles, asset metadata, projects, drafts, versions, submissions, assignments, activity, notifications, counters, and migration state.
- Firebase Storage stores 3D models, textures, thumbnails, structure JSON, interior JSON, snapshots, manifests, and public previews.
- An Express/Firebase Admin API performs privileged writes and project lifecycle operations.
- Some project content is stored as large embedded JSON and is not normalized into Firestore subcollections.

The project is not a SQL database and does not currently implement traditional SQL foreign keys or relational constraints. Relationship fields below are therefore **logical references**.

## 2. Database Technologies

| Technology | Usage | Source |
|---|---|---|
| Firebase Authentication | Sign-in identities, UID, email verification | [admin firebase.ts](admin/src/firebase/firebase.ts#L1-L28), [client firebase.ts](client/src/firebase/firebase.ts#L1-L27) |
| Cloud Firestore | Primary metadata/document database | [firebase-admin.js](server/src/firebase-admin.js#L18-L55) |
| Firebase Storage | Models, textures, thumbnails, JSON snapshots | [managed-projects.js](server/src/main/managed-projects.js), [create-asset.js](server/src/main/create-asset.js) |
| Firebase Admin SDK | Privileged server reads/writes | [firebase-admin.js](server/src/firebase-admin.js) |
| Express 5 | REST API and document lifecycle operations | [server.js](server/src/main/server.js), [managed-projects.js](server/src/main/managed-projects.js#L3208-L3242) |

## 3. Complete Collection Inventory

### 3.1 Root collections

| Collection | Purpose | Document ID | Status | Source |
|---|---|---|---|---|
| `users` | Client account profiles, account state, favorites, guide state, legal acceptance | Firebase Authentication UID or generated account document ID | Active | [account-creation.js](server/src/main/account-creation.js#L82-L100), [managed-projects.js](server/src/main/managed-projects.js#L447-L449) |
| `adminEmployees` | Administrator and superadministrator profiles | Generated account ID, while `uid` stores Firebase UID | Active | [account-creation.js](server/src/main/account-creation.js#L184-L210) |
| `assets` | Furniture, floor, wall, door, and window catalog | Encoded asset ID, for example `F-02226`, `FL-00426`, `W-00126` | Active | [create-asset.js](server/src/main/create-asset.js#L172-L244) |
| `assetCategories` | Shared category metadata and icon keys | `${assetType}_${normalizedName}` | Active | [asset-category.js](server/src/main/asset-category.js) |
| `projects` | Published or legacy project metadata and lifecycle state | Project ID, for example `PRJ-04626` | Active | [managed-projects.js](server/src/main/managed-projects.js#L79-L87) |
| `adminManagedFloorPlanDrafts` | Admin-created managed floor-plan draft metadata | UUID `draftId` | Active | [managed-projects.js](server/src/main/managed-projects.js#L390-L430) |
| `adminManagedProjectAssignments` | Logical assignment from a draft/project to a client | `draft_${encodedDraftId}`, `project_${encodedProjectId}`, or legacy owner-ID key | Active plus legacy compatibility | [managed-project-assignment.js](server/src/main/managed-project-assignment.js#L1-L29) |
| `projectVersions` | Saved client design/interior snapshots | UUID `versionId` | Active | [managed-projects.js](server/src/main/managed-projects.js#L1395-L1512) |
| `projectSubmissions` | Immutable or reviewable submission snapshots | UUID `submissionId` | Active | [managed-projects.js](server/src/main/managed-projects.js#L2550-L2630) |
| `designProjects` | Public/design-inspiration lookup/index | Project ID | Active server-managed | [managed-projects.js](server/src/main/managed-projects.js#L120-L138) |
| `projectActivity` | Project lifecycle/audit events | Random UUID or deterministic SHA-256 ID | Active | [activity-service.js](server/src/main/activity-service.js#L1-L28) |
| `notifications` | Notification records | Daily sequence ID, for example `NTF-20261115-000001` or grouped notification ID | Active | [notification-service.js](server/src/main/notification-service.js#L1-L44) |
| `notificationCounters` | Daily notification sequence state | Manila date key `YYYYMMDD` | Active operational | [notification-service.js](server/src/main/notification-service.js#L8-L16) |
| `notificationEventKeys` | Notification deduplication/event replay protection | SHA-256 of event key | Active operational | [notification-service.js](server/src/main/notification-service.js#L20-L32) |
| `deletedAssets` | Deleted asset audit records | Asset ID | Active deletion audit | [asset-deletion.js](server/src/main/asset-deletion.js#L64-L78) |
| `discontinued_assets` | Discontinued asset tombstones | Asset ID | Active deletion compatibility/audit | [asset-deletion.js](server/src/main/asset-deletion.js#L62-L78) |
| `systemCounters` | Account and asset ID counters | Counters such as `account-U-26`, `asset-F-26`, `asset-FL-26` | Active operational | [account-id.js](server/src/main/account-id.js#L12-L35), [create-asset.js](server/src/main/create-asset.js#L172-L194) |
| `idCounters` | Project and public-design generated IDs | `projects-YYYY` or `public-design-inspirations` | Active operational | [managed-projects.js](server/src/main/managed-projects.js#L322-L341) |
| `systemMigrations` | Migration and backfill state | Migration key, for example `project-asset-indexes` | Active migration state | [project-asset-index-backfill.js](server/src/main/project-asset-index-backfill.js#L222-L222) |
| `assetUsageLocks` | Asset usage coordination during deletion or migration | Asset ID | Active operational | [project-asset-usage.js](server/src/main/project-asset-usage.js#L1-L15) |
| `adminComments` | Named project reset collection | NOT VERIFIED | Named by reset tooling only | [cleanup.js](server/src/cleanup.js#L24-L31) |

### 3.2 Subcollections

| Subcollection path | Purpose | Document ID | Status | Source |
|---|---|---|---|---|
| `notifications/{notificationId}/recipients/{recipientUid}` | Per-recipient notification delivery and read state | Firebase recipient UID | Active | [notification-service.js](server/src/main/notification-service.js#L43-L56) |

### 3.3 Storage-only categories

Firebase Storage is an object store, not a Firestore collection. Its path inventory is in Section 8.

## 4. Complete Field/Data Dictionary

### 4.1 `users`

| Field Name | Data Type | Key | Required/Optional | Default | Description | Source |
|---|---|---|---|---|---|---|
| Document ID | string | **PK** | Required | UNKNOWN | Account document ID; often generated and separate from Firebase UID | [account-creation.js](server/src/main/account-creation.js#L184-L210) |
| `id` | string | Logical document/account ID | Written | UNKNOWN | Account ID stored in the document | [account-creation.js](server/src/main/account-creation.js#L82-L100) |
| `uid` | string | Logical UID | Written | UNKNOWN | Firebase Authentication UID | [account-creation.js](server/src/main/account-creation.js#L82-L100) |
| `full_name` | string | — | Required for client creation | UNKNOWN | Client display name | [account-creation.js](server/src/main/account-creation.js#L82-L100) |
| `name` | string | — | Legacy/current variant; optional | UNKNOWN | Alternate display name used in profile resolution | [client-account.js](server/src/main/client-account.js) |
| `email` | string | Unique in application checks | Required | UNKNOWN | Lowercase normalized account email | [account-creation.js](server/src/main/account-creation.js#L184-L210) |
| `phone_number` | string | — | Client creation required by validation | `""` | Philippine normalized phone number | [account-creation.js](server/src/main/account-creation.js#L82-L100) |
| `address` | string | — | Optional | `""` | Physical address | [account-creation.js](server/src/main/account-creation.js#L184-L210) |
| `avatar` | string | — | Optional | DiceBear initials URL | Profile image URL | [account-creation.js](server/src/main/account-creation.js#L82-L100) |
| `profile_picture` | string | — | Legacy variant; optional | UNKNOWN | Legacy profile image field | [UserTable.tsx](admin/src/components/pages/UserTable/UserTable.tsx#L17-L18) |
| `account_status` | string enum-like | — | Written | `"active"` | Values observed: `active`; other values NOT VERIFIED | [account-creation.js](server/src/main/account-creation.js#L82-L100) |
| `isActive` | boolean | — | Optional/legacy variant | `true` | Alternate active-state field | [account-creation.js](server/src/main/account-creation.js#L82-L100) |
| `role` | string enum-like | — | Written | `"client"` for client profiles | Observed `client`, `admin`, `superadmin` | [account-creation.js](server/src/main/account-creation.js#L82-L210) |
| `createdBy` | string | Logical FK | Optional | UNKNOWN | UID of creator/admin | [account-creation.js](server/src/main/account-creation.js#L82-L100) |
| `createdAt` | Timestamp/Date | — | Written | Server/client creation time | Current camel-case timestamp variant | [account-creation.js](server/src/main/account-creation.js#L82-L100) |
| `created_at` | Timestamp/Date/string | — | Written | Creation time | Legacy snake-case timestamp variant | [account-creation.js](server/src/main/account-creation.js#L82-L100) |
| `updated_at` | Timestamp/Date/server timestamp | — | Written | Creation/update time | Profile update timestamp | [account-creation.js](server/src/main/account-creation.js#L184-L210) |
| `asset_favorites` | object | — | Optional | Not explicitly verified globally | Stores asset favorites | [AssetFavoritesProvider.tsx](client/src/context/AssetFavoritesProvider.tsx#L26-L76) |
| `asset_favorites.furniture` | string[] | Logical FK list | Optional | `[]` | Asset IDs; parsed as favorites | [AssetFavoritesProvider.tsx](client/src/context/AssetFavoritesProvider.tsx#L31-L48) |
| `asset_favorites.floor` or `asset_favorites.flooring` | string[] | Logical FK list | Optional; naming variant | `[]` | Asset IDs. Code contains both `floor` and `flooring` naming context | [AssetFavoritesProvider.tsx](client/src/context/AssetFavoritesProvider.tsx#L31-L48) |
| `asset_favorites.wall` or `asset_favorites.wallPaint` | string[] | Logical FK list | Optional; naming variant | `[]` | Asset IDs. Code contains both wall naming variants | [AssetFavoritesProvider.tsx](client/src/context/AssetFavoritesProvider.tsx#L31-L48) |
| `guides` | object/UNKNOWN | — | Optional | UNKNOWN | Editor guide/completed guide state | [useEditorGuide.ts](client/src/Studio/Editor/InstructionModal/useEditorGuide.ts#L1-L48) |
| `legalAcceptance` | object | — | Optional until accepted | UNKNOWN | Current legal acceptance envelope | [legal-acceptance.js](server/src/main/legal-acceptance.js#L8-L85) |
| `legalAcceptance.termsVersion` | string | — | Required inside object | `NOT VERIFIED` | Accepted terms document version | [legal-acceptance.js](server/src/main/legal-acceptance.js#L8-L35) |
| `legalAcceptance.privacyPolicyVersion` | string | — | Required inside object | `NOT VERIFIED` | Accepted privacy document version | [legal-acceptance.js](server/src/main/legal-acceptance.js#L8-L35) |
| `legalAcceptance.acceptedAt` | server timestamp | — | Required inside object | Server timestamp | Acceptance timestamp | [legal-acceptance.js](server/src/main/legal-acceptance.js#L8-L35) |

### 4.2 `adminEmployees`

| Field Name | Data Type | Key | Required/Optional | Default | Description | Source |
|---|---|---|---|---|---|---|
| Document ID | string | **PK** | Required | UNKNOWN | Generated account document ID | [account-creation.js](server/src/main/account-creation.js#L184-L210) |
| `id` | string | Logical ID | Written | UNKNOWN | Mirrors generated account ID | [account-creation.js](server/src/main/account-creation.js#L184-L210) |
| `uid` | string | Logical Firebase UID | Required | UNKNOWN | Firebase Authentication UID | [account-creation.js](server/src/main/account-creation.js#L184-L210) |
| `email` | string | Unique in application checks | Required | UNKNOWN | Lowercase employee email | [account-creation.js](server/src/main/account-creation.js#L184-L210) |
| `name` | string | — | Required | UNKNOWN | Employee display name | [account-creation.js](server/src/main/account-creation.js#L184-L210) |
| `full_name` | string | — | Optional/legacy variant | UNKNOWN | Alternate name field used in account resolution | [AuthContext.tsx](admin/src/context/AuthContext.tsx#L91-L120) |
| `role` | string enum | — | Required | UNKNOWN | `admin` or `superadmin` | [account-creation.js](server/src/main/account-creation.js#L184-L210) |
| `account_status` | string enum-like | — | Written | `"active"` | Recipient/authorization status; other values NOT VERIFIED | [account-creation.js](server/src/main/account-creation.js#L184-L210) |
| `avatar` | string | — | Optional | DiceBear initials URL | Employee avatar URL | [account-creation.js](server/src/main/account-creation.js#L184-L210) |
| `created_at` | Timestamp/Date | — | Written | Creation time | Creation timestamp | [account-creation.js](server/src/main/account-creation.js#L184-L210) |
| `updated_at` | Timestamp/Date/server timestamp | — | Written | Creation/update time | Update timestamp | [account-creation.js](server/src/main/account-creation.js#L184-L210) |

### 4.3 `assets`

| Field Name | Data Type | Key | Required/Optional | Default | Description | Source |
|---|---|---|---|---|---|---|
| Document ID | string | **PK** | Required | Generated | Encoded asset ID | [create-asset.js](server/src/main/create-asset.js#L175-L244) |
| `id` | string | Unique logical ID | Required | Generated | Asset ID repeated in the document | [create-asset.js](server/src/main/create-asset.js#L611-L750) |
| `name` | string | Application-level duplicate key | Required | UNKNOWN | Display name; duplicate name/category is prevented | [create-asset.js](server/src/main/create-asset.js#L221-L244) |
| `asset_type` | string enum | — | Required | UNKNOWN | `furniture`, `floor`, or `wall` | [create-asset.js](server/src/main/create-asset.js#L611-L750) |
| `category` | string | Logical FK-like category name | Required | UNKNOWN | Asset category name | [create-asset.js](server/src/main/create-asset.js#L611-L750) |
| `asset_status` | string enum | — | Required | UNKNOWN | Observed `available`, `not_available` | [asset-update.js](server/src/main/asset-update.js#L27-L150) |
| `price` | number | — | Optional for furniture/wall | `NOT VERIFIED` | Standard monetary price | [asset-types.ts](admin/src/services/assets/asset-types.ts#L12-L70) |
| `pricePerPiece` | number | — | Floor-only | `NOT VERIFIED` | Floor price per physical tile/piece | [create-asset.js](server/src/main/create-asset.js#L611-L750) |
| `length` | number/null | — | Optional | `null` or NOT VERIFIED | Physical model/material length | [asset-types.ts](admin/src/services/assets/asset-types.ts#L12-L70) |
| `width` | number/null | — | Optional | `null` or NOT VERIFIED | Physical model/material width | [asset-types.ts](admin/src/services/assets/asset-types.ts#L12-L70) |
| `floorMaterialMode` | string enum | — | Optional | NOT VERIFIED | Observed `single-tile` | [create-asset.js](server/src/main/create-asset.js#L611-L750) |
| `floorPattern` | string enum | — | Optional | NOT VERIFIED | `stack-bond`, `brick-bond`, `diagonal`, or `herringbone` | [asset-update.js](server/src/main/asset-update.js#L27-L150) |
| `shareWithWalls` | boolean | — | Optional floor variant | NOT VERIFIED | Whether a floor finish can be shared with walls | [create-asset.js](server/src/main/create-asset.js#L611-L750) |
| `sharedOnWalls` | boolean | — | Optional alias | NOT VERIFIED | Alternate share-with-walls field | [create-asset.js](server/src/main/create-asset.js#L611-L750) |
| `storage_path` | string or null | — | Optional | NOT VERIFIED | Preferred Storage model path | [asset-types.ts](admin/src/services/assets/asset-types.ts#L12-L70) |
| `model_path` | string or null | — | Optional | NOT VERIFIED | Legacy or duplicate model path | [asset-types.ts](admin/src/services/assets/asset-types.ts#L12-L70) |
| `model_url` | string or null | — | Optional | NOT VERIFIED | Direct model URL | [asset-types.ts](admin/src/services/assets/asset-types.ts#L12-L70) |
| `thumbnail_path` | string or null | — | Optional | NOT VERIFIED | Storage thumbnail path | [asset-types.ts](admin/src/services/assets/asset-types.ts#L12-L70) |
| `thumbnail_url` | string or null | — | Optional | NOT VERIFIED | Direct thumbnail URL | [asset-types.ts](admin/src/services/assets/asset-types.ts#L12-L70) |
| `diffuse_url` | string or null | — | Optional | NOT VERIFIED | Direct diffuse texture URL | [asset-types.ts](admin/src/services/assets/asset-types.ts#L12-L70) |
| `diffuse_path` | string or null | — | Optional | NOT VERIFIED | Storage diffuse texture path | [asset-types.ts](admin/src/services/assets/asset-types.ts#L12-L70) |
| `base_color_path` | string or null | — | Optional; wall variant | NOT VERIFIED | Wall base-color texture path | [create-asset.js](server/src/main/create-asset.js#L611-L750) |
| `roughness_path` | string or null | — | Optional | NOT VERIFIED | Roughness texture path | [asset-types.ts](admin/src/services/assets/asset-types.ts#L12-L70) |
| `rough_path` | string or null | — | Optional | NOT VERIFIED | Legacy roughness texture path alias | [asset-types.ts](admin/src/services/assets/asset-types.ts#L12-L70) |
| `normal_path` | string or null | — | Optional | NOT VERIFIED | Normal texture path | [asset-types.ts](admin/src/services/assets/asset-types.ts#L12-L70) |
| `ao_path` | string or null | — | Optional | NOT VERIFIED | Ambient occlusion texture path | [asset-types.ts](admin/src/services/assets/asset-types.ts#L12-L70) |
| `color` | string or null | — | Optional for floor/wall | NOT VERIFIED | Base color | [asset-types.ts](admin/src/services/assets/asset-types.ts#L12-L70) |
| `roughness` | number or null | — | Optional for floor/wall | NOT VERIFIED | Material roughness | [asset-types.ts](admin/src/services/assets/asset-types.ts#L12-L70) |
| `metalness` | number or null | — | Optional for floor/wall | NOT VERIFIED | Material metalness | [asset-types.ts](admin/src/services/assets/asset-types.ts#L12-L70) |
| `placement_surface` | string enum or null | — | Optional | NOT VERIFIED | Observed values include `floor`, `wall`, `furniture` | [create-asset.js](server/src/main/create-asset.js#L611-L750) |
| `rotation_offset_y` | number or null | — | Optional | NOT VERIFIED | Y rotation offset | [asset-types.ts](admin/src/services/assets/asset-types.ts#L12-L70) |
| `depth_offset` | number or null | — | Optional | `0` for modeled assets | Placement depth offset | [create-asset.js](server/src/main/create-asset.js#L611-L750) |
| `snap_targets` | string[] or null | — | Optional | `["wall", "furniture"]` for modeled assets | Placement snap targets | [create-asset.js](server/src/main/create-asset.js#L611-L750) |
| `dimensions` | object/UNKNOWN | — | Optional legacy | NOT VERIFIED | Alternate dimensions object | [FirebaseDoorWindowLibrary.ts](admin/src/services/assets/FirebaseDoorWindowLibrary.ts#L29-L53) |
| `scale` | number/UNKNOWN | — | Optional legacy | NOT VERIFIED | Alternate build asset scale | [FirebaseDoorWindowLibrary.ts](admin/src/services/assets/FirebaseDoorWindowLibrary.ts#L29-L53) |
| `created_at` | Timestamp/Date | — | Written | Creation time | Asset creation timestamp | [create-asset.js](server/src/main/create-asset.js#L611-L750) |
| `updated_at` | Timestamp/Date/server timestamp | — | Written | Creation/update time | Asset update timestamp | [create-asset.js](server/src/main/create-asset.js#L611-L750) |

### 4.4 `assetCategories`

| Field Name | Data Type | Key | Required/Optional | Default | Description | Source |
|---|---|---|---|---|---|---|
| Document ID | string | **PK** | Required | Generated | `${assetType}_${normalizedName}` | [asset-category.js](server/src/main/asset-category.js) |
| `id` | string | Logical ID | NOT VERIFIED | Generated document ID | May be supplied in API but is derived | [asset-category.js](server/src/main/asset-category.js) |
| `name` | string | Unique by normalized category/type | Required | UNKNOWN | Display category name | [asset-category.js](server/src/main/asset-category.js) |
| `assetType` | string enum | Composite uniqueness component | Required | UNKNOWN | `furniture`, `floor`, or `wall` | [asset-category.js](server/src/main/asset-category.js) |
| `iconKey` | string | — | Optional | NOT VERIFIED | Must belong to shared allowed icon-key set | [asset-category.js](server/src/main/asset-category.js) |
| `createdAt` | server timestamp/UNKNOWN | — | NOT VERIFIED | NOT VERIFIED | Category creation timestamp | [asset-category.js](server/src/main/asset-category.js) |

### 4.5 `projects`

| Field Name | Data Type | Key | Required/Optional | Default | Description | Source |
|---|---|---|---|---|---|---|
| Document ID | string | **PK** | Required | Generated | Generated project ID | [floorplan-publishing.js](server/src/main/floorplan-publishing.js#L1-L50) |
| `projectId` | string | Logical PK | Required | Document ID | Project ID repeated in data | [floorplan-publishing.js](server/src/main/floorplan-publishing.js#L1-L50) |
| `projectName` | string | — | Required | UNKNOWN | Project/design name | [floorplan-publishing.js](server/src/main/floorplan-publishing.js#L1-L50) |
| `ownerId` | string | Logical **FK** to `users.uid` | Required managed/optional legacy | UNKNOWN | Assigned client Firebase UID | [floorplan-publishing.js](server/src/main/floorplan-publishing.js#L1-L50) |
| `schemaVersion` | number | — | Written | `1` | Managed structure data schema version | [floorplan-publishing.js](server/src/main/floorplan-publishing.js#L1-L50) |
| `workflowType` | string enum | — | Optional legacy/current | Legacy default `legacy` | `legacy` or `admin-managed` | [managed-projects.js](server/src/main/managed-projects.js#L1024-L1041) |
| `structuralOwner` | string enum | — | Managed-only | `"admin"` | Current structural owner | [managed-projects.js](server/src/main/managed-projects.js#L1024-L1041) |
| `structuralStatus` | string enum | — | Managed-only | `"draft"` or `"published"` | Structural workflow state | [managed-projects.js](server/src/main/managed-projects.js#L1024-L1041) |
| `structuralRevision` | number | — | Managed-only | `0` in drafts; positive after save | Structure revision number | [managed-projects.js](server/src/main/managed-projects.js#L1180-L1325) |
| `publishedStructuralRevision` | number/null | — | Optional | NOT VERIFIED | Latest published structural revision | [managed-projects.js](server/src/main/managed-projects.js#L1024-L1041) |
| `structureInitialized` | boolean | — | Managed-only | `false` draft | Whether structure setup has initialized | [managed-projects.js](server/src/main/managed-projects.js#L390-L430) |
| `projectStatus` | string enum | — | Optional/derived | Computed from legacy fields | `available`, `ongoing`, `submitted`, `revision-requested`, `approved` | [project-workflow.js](server/src/main/project-workflow.js#L1-L25) |
| `createdBy` | string | Logical FK | Required managed | UNKNOWN | Creator/admin UID | [floorplan-publishing.js](server/src/main/floorplan-publishing.js#L1-L50) |
| `creatorName` | string | — | Optional | UNKNOWN | Creator display name | [floorplan-publishing.js](server/src/main/floorplan-publishing.js#L1-L50) |
| `deadline` | string or null | — | Optional | `""` or null by legacy variant | Manila date or local datetime | [project-workflow.js](server/src/main/project-workflow.js#L1-L50) |
| `deadlineExtensionRequest` | object or null | — | Optional | `null` | Pending/handled deadline extension details | [managed-projects.js](server/src/main/managed-projects.js#L604-L650) |
| `deadlineExtensionRequest.status` | string enum | — | Required inside object | UNKNOWN | `pending` or `handled` | [managed-projects.js](server/src/main/managed-projects.js#L604-L650) |
| `deadlineExtensionRequest.requestedBy` | string | Logical UID FK | Required inside object | UNKNOWN | Requesting user UID | [managed-projects.js](server/src/main/managed-projects.js#L604-L650) |
| `deadlineExtensionRequest.requestedByName` | string | — | Optional | UNKNOWN | Requesting user display name | [managed-projects.js](server/src/main/managed-projects.js#L604-L650) |
| `deadlineExtensionRequest.reason` | string or null | — | Optional | `null` | Extension reason | [managed-projects.js](server/src/main/managed-projects.js#L604-L650) |
| `deadlineExtensionRequest.requestedAt` | string or null | — | Optional | `null` | Request timestamp in ISO-like/string form | [managed-projects.js](server/src/main/managed-projects.js#L604-L650) |
| `deadlineExtensionRequest.handledAt` | string or null | — | Optional | `null` | Handling timestamp | [managed-projects.js](server/src/main/managed-projects.js#L604-L650) |
| `deadlineExtensionRequest.handledBy` | string or null | — | Optional | `null` | Admin UID | [managed-projects.js](server/src/main/managed-projects.js#L604-L650) |
| `accessAcknowledgement` | object or null | — | Optional | `null` | Project access acknowledgement | [managed-projects.js](server/src/main/managed-projects.js#L2369-L2375) |
| `accessAcknowledgement.projectId` | string | Logical FK | Required inside object | UNKNOWN | Project acknowledged | [managed-projects.js](server/src/main/managed-projects.js#L2369-L2375) |
| `accessAcknowledgement.ownerId` | string | Logical FK | Required inside object | UNKNOWN | Acknowledging client UID | [managed-projects.js](server/src/main/managed-projects.js#L2369-L2375) |
| `accessAcknowledgement.agreementVersion` | string | — | Required inside object | `2026-01` | Access agreement version | [managed-projects.js](server/src/main/managed-projects.js#L2369-L2375) |
| `accessAcknowledgement.acceptedAt` | server timestamp | — | Required inside object | Server timestamp | Acceptance timestamp | [managed-projects.js](server/src/main/managed-projects.js#L2369-L2375) |
| `submissionAgreement` | object or null | — | Optional | `null` | Submission agreement acknowledgement | [managed-projects.js](server/src/main/managed-projects.js#L2397-L2423) |
| `submissionAgreement.projectId` | string | Logical FK | Required inside object | UNKNOWN | Project acknowledged | [managed-projects.js](server/src/main/managed-projects.js#L2397-L2423) |
| `submissionAgreement.ownerId` | string | Logical FK | Required inside object | UNKNOWN | Client UID | [managed-projects.js](server/src/main/managed-projects.js#L2397-L2423) |
| `submissionAgreement.agreementVersion` | string | — | Required inside object | `2026-01` | Submission agreement version | [managed-projects.js](server/src/main/managed-projects.js#L2397-L2423) |
| `submissionAgreement.acceptedAt` | server timestamp | — | Required inside object | Server timestamp | Acceptance timestamp | [managed-projects.js](server/src/main/managed-projects.js#L2397-L2423) |
| `clientDesignStarted` | boolean | — | Optional | `false` | Whether a client started editing interior/design data | [managed-projects.js](server/src/main/managed-projects.js#L1388-L1493) |
| `clientDesignStartedAt` | server timestamp/null | — | Optional | `null` | Initial design-start timestamp | [managed-projects.js](server/src/main/managed-projects.js#L1388-L1493) |
| `jsonPath` | string or null | Storage FK | Optional | NOT VERIFIED | Published structure JSON path | [floorplan-publishing.js](server/src/main/floorplan-publishing.js#L1-L50) |
| `jsonUrl` | string or null | Storage URL | Optional; deleted when path exists | NOT VERIFIED | Legacy/direct published structure URL | [managed-projects.js](server/src/main/managed-projects.js#L1296-L1323) |
| `draftJsonPath` | string or null | Storage FK | Optional | NOT VERIFIED | Draft structure JSON path | [managed-projects.js](server/src/main/managed-projects.js#L960-L978) |
| `draftJsonUrl` | string or null | Storage URL | Optional | NOT VERIFIED | Legacy/direct draft structure URL | [managed-projects.js](server/src/main/managed-projects.js#L960-L978) |
| `interiorJsonPath` | string or null | Storage FK | Optional | NOT VERIFIED | Interior/design JSON path | [managed-projects.js](server/src/main/managed-projects.js#L1388-L1493) |
| `interiorJsonUrl` | string or null | Storage URL | Optional | NOT VERIFIED | Legacy/direct interior URL | [managed-projects.js](server/src/main/managed-projects.js#L1388-L1493) |
| `estimatedCost` | number | — | Optional | NOT VERIFIED | Latest estimated project cost | [managed-projects.js](server/src/main/managed-projects.js#L1388-L1493) |
| `publishedStructureAssetIds` | string[] | Logical FK array | Optional | `[]` by published management | Published structure asset IDs | [managed-projects.js](server/src/main/managed-projects.js#L1120-L1126) |
| `designAssetIds` | string[] | Logical FK array | Optional | `[]` by design save | Union of interior and published structure asset IDs | [managed-projects.js](server/src/main/managed-projects.js#L1388-L1493) |
| `currentDesignVersionId` | string or null | Logical FK to `projectVersions.versionId` | Optional | `null` | Latest design version ID | [managed-projects.js](server/src/main/managed-projects.js#L1480-L1493) |
| `currentDesignVersionNumber` | number or null | — | Optional | `0` inferred by fallback | Latest design version number | [managed-projects.js](server/src/main/managed-projects.js#L1480-L1493) |
| `submittedVersionId` | string or null | Logical FK to `projectVersions.versionId` | Optional | `null` | Submitted design version ID | [managed-projects.js](server/src/main/managed-projects.js#L2580-L2620) |
| `submittedVersionNumber` | number or null | — | Optional | `null` | Submitted design version number | [managed-projects.js](server/src/main/managed-projects.js#L2580-L2620) |
| `submittedSubmissionId` | string or null | Logical FK to `projectSubmissions.submissionId` | Optional | `null` | Latest submission ID | [managed-projects.js](server/src/main/managed-projects.js#L2580-L2620) |
| `submittedSnapshotPath` | string or null | Storage FK | Optional | NOT VERIFIED | Submitted snapshot Storage path | [managed-projects.js](server/src/main/managed-projects.js#L2580-L2620) |
| `submittedSnapshotUrl` | string or null | Storage URL | Optional | NOT VERIFIED | Legacy/direct submitted snapshot URL | [managed-projects.js](server/src/main/managed-projects.js#L2580-L2620) |
| `submittedAt` | server timestamp/null | — | Optional | `null` | Submission timestamp | [managed-projects.js](server/src/main/managed-projects.js#L2580-L2620) |
| `submittedBy` | string or null | Logical FK | Optional | `null` | Submitting client UID | [managed-projects.js](server/src/main/managed-projects.js#L2580-L2620) |
| `publicConsent` | boolean | — | Optional | `false` | Client consent for public display | [managed-projects.js](server/src/main/managed-projects.js#L2462-L2468) |
| `publicConsentAt` | server timestamp or null | — | Optional | `null` | Public consent timestamp | [managed-projects.js](server/src/main/managed-projects.js#L2462-L2468) |
| `isPublic` | boolean | — | Optional | `false` | Public visibility switch | [managed-projects.js](server/src/main/managed-projects.js#L2913-L2918) |
| `publicId` | string or null | — | Optional | `NOT VERIFIED` | Public design identifier | [managed-projects.js](server/src/main/managed-projects.js#L2913-L2918) |
| `publicNumber` | number or null | — | Optional | NOT VERIFIED | Public design sequential number | [managed-projects.js](server/src/main/managed-projects.js#L2913-L2918) |
| `approvedAt` | server timestamp/null | — | Optional | `null` | Approval timestamp | [managed-projects.js](server/src/main/managed-projects.js#L2717-L2731) |
| `approvedBy` | string or null | Logical FK | Optional | `null` | Approving admin UID | [managed-projects.js](server/src/main/managed-projects.js#L2717-L2731) |
| `approvedByName` | string or null | — | Optional | `null` | Approving admin name | [managed-projects.js](server/src/main/managed-projects.js#L2717-L2731) |
| `approvedVersionId` | string or null | Logical FK | Optional | `null` | Approved submitted version | [managed-projects.js](server/src/main/managed-projects.js#L2717-L2731) |
| `approvedVersionNumber` | number or null | — | Optional | `null` | Approved submitted version number | [managed-projects.js](server/src/main/managed-projects.js#L2717-L2731) |
| `approvedSubmissionId` | string or null | Logical FK | Optional | `null` | Approved submission ID | [managed-projects.js](server/src/main/managed-projects.js#L2717-L2731) |
| `approvedSnapshotPath` | string or null | Storage FK | Optional | `null` | Approved snapshot path | [managed-projects.js](server/src/main/managed-projects.js#L2717-L2731) |
| `approvedSnapshotUrl` | string or null | Storage URL | Optional | `null` | Legacy/direct approved snapshot URL | [managed-projects.js](server/src/main/managed-projects.js#L2717-L2731) |
| `reviewedAt` | server timestamp/null | — | Optional | `null` | Review timestamp | [managed-projects.js](server/src/main/managed-projects.js#L2717-L2731) |
| `reviewedBy` | string or null | Logical FK | Optional | `null` | Reviewing admin UID | [managed-projects.js](server/src/main/managed-projects.js#L2717-L2731) |
| `reviewSnapshotType` | string enum/null | — | Optional | NOT VERIFIED | Observed values `latest-saved`, `submitted`, `approved` | [Admin project interface](admin/src/services/assets/projectService.ts#L6-L50) |
| `revisionFeedback` | string or null | — | Optional | `null` | Revision-request feedback | [managed-projects.js](server/src/main/managed-projects.js#L2717-L2731) |
| `revisionRequestedAt` | server timestamp/null | — | Optional | `null` | Revision timestamp | [managed-projects.js](server/src/main/managed-projects.js#L2717-L2731) |
| `revisionRequestedBy` | string or null | Logical FK | Optional | `null` | Admin UID requesting revision | [managed-projects.js](server/src/main/managed-projects.js#L2717-L2731) |
| `removedAt` | server timestamp/string or null | — | Optional | `null` | Public design removal timestamp | [managed-projects.js](server/src/main/managed-projects.js#L2980-L3008) |
| `thumbnailPath` | string or null | Storage FK | Optional | NOT VERIFIED | Project thumbnail path | [managed-projects.js](server/src/main/managed-projects.js#L1480-L1493) |
| `thumbnailUrl` | string or null | Storage URL | Optional | NOT VERIFIED | Direct thumbnail URL | [managed-projects.js](server/src/main/managed-projects.js#L1480-L1493) |
| `totalCost` | number | — | Legacy/optional | NOT VERIFIED | Legacy project cost | [projectService.ts](admin/src/services/assets/projectService.ts#L6-L50) |
| `estimatedCost` | number | — | Optional | NOT VERIFIED | Estimated project cost | [managed-projects.js](server/src/main/managed-projects.js#L1388-L1493) |
| `createdAt` | server timestamp/Date | — | Written | Server timestamp | Creation timestamp | [floorplan-publishing.js](server/src/main/floorplan-publishing.js#L1-L50) |
| `updatedAt` | server timestamp/Date | — | Written | Server timestamp | Last update timestamp | [floorplan-publishing.js](server/src/main/floorplan-publishing.js#L1-L50) |

### 4.6 `adminManagedFloorPlanDrafts`

| Field Name | Data Type | Key | Required/Optional | Default | Description | Source |
|---|---|---|---|---|---|---|
| Document ID | string | **PK** | Required | UUID | Draft ID | [managed-projects.js](server/src/main/managed-projects.js#L390-L430) |
| `draftId` | string | Logical PK | Required | Document UUID | Draft ID repeated in document | [managed-projects.js](server/src/main/managed-projects.js#L390-L430) |
| `projectName` | string | — | Required | UNKNOWN | Draft display name | [managed-projects.js](server/src/main/managed-projects.js#L390-L430) |
| `intendedClientId` | string | Logical FK to `users.uid` | Required | UNKNOWN | Target client UID | [managed-projects.js](server/src/main/managed-projects.js#L390-L430) |
| `intendedClientAccountId` | string | Logical FK to `users` document ID | Optional | NOT VERIFIED | Target client profile document ID | [managed-projects.js](server/src/main/managed-projects.js#L390-L430) |
| `intendedClientEmail` | string | — | Optional/legacy | NOT VERIFIED | Target client email snapshot | [projectService.ts](admin/src/services/assets/projectService.ts#L6-L50) |
| `createdBy` | string | Logical FK to employee/user UID | Required | UNKNOWN | Admin UID | [managed-projects.js](server/src/main/managed-projects.js#L390-L430) |
| `creatorName` | string | — | Required | UNKNOWN | Admin display name | [managed-projects.js](server/src/main/managed-projects.js#L390-L430) |
| `workflowType` | string enum | — | Written | `"admin-managed"` | Workflow type | [managed-projects.js](server/src/main/managed-projects.js#L390-L430) |
| `structuralOwner` | string enum | — | Written | `"admin"` | Structure owner | [managed-projects.js](server/src/main/managed-projects.js#L390-L430) |
| `structuralStatus` | string enum | — | Written | `"draft"` | Structural state | [managed-projects.js](server/src/main/managed-projects.js#L390-L430) |
| `structuralRevision` | number | — | Written | `0` | Current draft revision | [managed-projects.js](server/src/main/managed-projects.js#L390-L430) |
| `structureInitialized` | boolean | — | Written | `false` | Whether structure setup occurred | [managed-projects.js](server/src/main/managed-projects.js#L390-L430) |
| `draftJsonPath` | string or null | Storage FK | Optional | NOT VERIFIED | Draft structure JSON path | [managed-projects.js](server/src/main/managed-projects.js#L960-L978) |
| `draftJsonUrl` | string or null | Storage URL | Optional | NOT VERIFIED | Legacy/direct draft URL | [managed-projects.js](server/src/main/managed-projects.js#L960-L978) |
| `publishedProjectId` | string or null | Logical FK to `projects.projectId` | Optional | `null` | Project created from draft | [floorplan-publishing.js](server/src/main/floorplan-publishing.js#L80-L120) |
| `publishedAt` | server timestamp/null | — | Optional | `null` | Publication timestamp | [floorplan-publishing.js](server/src/main/floorplan-publishing.js#L80-L120) |
| `deleting` | boolean | — | Optional | `false` | Draft deletion-in-progress flag | [managed-projects.js](server/src/main/managed-projects.js#L995-L1010) |
| `deadline` | string or null | — | Optional | NOT VERIFIED | Reserved publishing deadline | [managed-projects.js](server/src/main/managed-projects.js#L1010-L1041) |
| `createdAt` | server timestamp | — | Written | Server timestamp | Draft creation timestamp | [managed-projects.js](server/src/main/managed-projects.js#L390-L430) |
| `updatedAt` | server timestamp | — | Written | Server timestamp | Draft update timestamp | [managed-projects.js](server/src/main/managed-projects.js#L390-L430) |

### 4.7 `adminManagedProjectAssignments`

| Field Name | Data Type | Key | Required/Optional | Default | Description | Source |
|---|---|---|---|---|---|---|
| Document ID | string | **PK** | Required | Generated key | `draft_${encodedDraftId}`, `project_${encodedProjectId}`, or legacy owner ID key | [managed-project-assignment.js](server/src/main/managed-project-assignment.js#L1-L29) |
| `ownerId` | string | Logical FK to `users.uid` | Required | UNKNOWN | Assigned client UID | [managed-project-assignment.js](server/src/main/managed-project-assignment.js#L1-L29) |
| `draftId` | string | Logical FK | Draft-only | NOT VERIFIED | Assigned draft ID | [managed-project-assignment.js](server/src/main/managed-project-assignment.js#L1-L29) |
| `projectId` | string | Logical FK | Project-only | NOT VERIFIED | Assigned project ID | [managed-project-assignment.js](server/src/main/managed-project-assignment.js#L1-L29) |
| `status` | string enum | — | Required | `"draft"` or `"published"` | Assignment state | [managed-project-assignment.js](server/src/main/managed-project-assignment.js#L1-L29) |
| `createdBy` | string | Logical FK | Required | UNKNOWN | Admin UID | [managed-project-assignment.js](server/src/main/managed-project-assignment.js#L1-L29) |
| `creatorName` | string | — | Required | UNKNOWN | Admin display name | [managed-project-assignment.js](server/src/main/managed-project-assignment.js#L1-L29) |
| `createdAt` | server timestamp | — | Written | Server timestamp | Assignment creation timestamp | [managed-project-assignment.js](server/src/main/managed-project-assignment.js#L1-L29) |
| `updatedAt` | server timestamp | — | Written | Server timestamp | Assignment update timestamp | [managed-project-assignment.js](server/src/main/managed-project-assignment.js#L1-L29) |

### 4.8 `projectVersions`

| Field Name | Data Type | Key | Required/Optional | Default | Description | Source |
|---|---|---|---|---|---|---|
| Document ID | string | **PK** | Required | UUID | Version ID | [managed-projects.js](server/src/main/managed-projects.js#L1395-L1512) |
| `versionId` | string | Logical PK | Required | Document UUID | Version identifier repeated in document | [managed-projects.js](server/src/main/managed-projects.js#L1395-L1512) |
| `projectId` | string | Logical FK | Required | UNKNOWN | Parent project | [managed-projects.js](server/src/main/managed-projects.js#L1395-L1512) |
| `ownerId` | string | Logical FK | Required | UNKNOWN | Client UID | [managed-projects.js](server/src/main/managed-projects.js#L1395-L1512) |
| `versionNumber` | number | — | Required | Incremented by project state | Sequential design version | [managed-projects.js](server/src/main/managed-projects.js#L1395-L1512) |
| `createdBy` | string | Logical FK | Required | UNKNOWN | Creator UID | [managed-projects.js](server/src/main/managed-projects.js#L1395-L1512) |
| `actorRole` | string enum | — | Written | `"client"` | Observed `client`; other values NOT VERIFIED | [managed-projects.js](server/src/main/managed-projects.js#L1395-L1512) |
| `snapshotType` | string enum | — | Written | `"design"` | Snapshot category | [managed-projects.js](server/src/main/managed-projects.js#L1395-L1512) |
| `storagePath` | string | Storage FK | Required | NOT VERIFIED | Path to version JSON | [managed-projects.js](server/src/main/managed-projects.js#L1395-L1512) |
| `estimatedCost` | number | — | Optional | NOT VERIFIED | Estimated cost at save time | [managed-projects.js](server/src/main/managed-projects.js#L1395-L1512) |
| `createdAt` | server timestamp | — | Written | Server timestamp | Version creation timestamp | [managed-projects.js](server/src/main/managed-projects.js#L1395-L1512) |

### 4.9 `projectSubmissions`

| Field Name | Data Type | Key | Required/Optional | Default | Description | Source |
|---|---|---|---|---|---|---|
| Document ID | string | **PK** | Required | UUID | Submission ID | [managed-projects.js](server/src/main/managed-projects.js#L2550-L2630) |
| `submissionId` | string | Logical PK | Required | Document UUID | Submission ID repeated in document | [managed-projects.js](server/src/main/managed-projects.js#L2550-L2630) |
| `projectId` | string | Logical FK | Required | UNKNOWN | Submitted project | [managed-projects.js](server/src/main/managed-projects.js#L2550-L2630) |
| `ownerId` | string | Logical FK | Required | UNKNOWN | Submitting client UID | [managed-projects.js](server/src/main/managed-projects.js#L2550-L2630) |
| `versionId` | string | Logical FK | Required | NOT VERIFIED | Submitted design version | [managed-projects.js](server/src/main/managed-projects.js#L2550-L2630) |
| `versionNumber` | number | — | Required | NOT VERIFIED | Submitted design version number | [managed-projects.js](server/src/main/managed-projects.js#L2550-L2630) |
| `publicConsent` | boolean | — | Required in submission operation | `false` via helper | Public display consent | [managed-projects.js](server/src/main/managed-projects.js#L2462-L2468) |
| `publicConsentAt` | server timestamp or null | — | Required based on consent | `null` | Consent timestamp | [managed-projects.js](server/src/main/managed-projects.js#L2462-L2468) |
| `snapshotType` | string enum | — | Written | `"submission"` | Snapshot category | [managed-projects.js](server/src/main/managed-projects.js#L2550-L2630) |
| `snapshotPath` | string | Storage FK | Required | NOT VERIFIED | Combined submitted snapshot JSON path | [managed-projects.js](server/src/main/managed-projects.js#L2550-L2630) |
| `structurePath` | string | Storage FK | Required | NOT VERIFIED | Published structure snapshot path | [managed-projects.js](server/src/main/managed-projects.js#L2550-L2630) |
| `structureRevision` | number | — | Required | NOT VERIFIED | Published structure revision used | [managed-projects.js](server/src/main/managed-projects.js#L2550-L2630) |
| `assetManifestPath` | string | Storage FK | Required | NOT VERIFIED | Submission asset snapshot manifest path | [submission-asset-snapshot.js](server/src/main/submission-asset-snapshot.js#L205-L265) |
| `submittedBy` | string | Logical FK | Required | UNKNOWN | Submitting client UID | [managed-projects.js](server/src/main/managed-projects.js#L2550-L2630) |
| `submittedAt` | server timestamp | — | Written | Server timestamp | Submission timestamp | [managed-projects.js](server/src/main/managed-projects.js#L2550-L2630) |
| `agreementVersion` | string | — | Written | `2026-01` | Submission agreement version | [project-workflow.js](server/src/main/project-workflow.js#L1-L12) |

### 4.10 `designProjects`

| Field Name | Data Type | Key | Required/Optional | Default | Description | Source |
|---|---|---|---|---|---|---|
| Document ID | string | **PK** | Required | Project ID | Public design index/document ID | [managed-projects.js](server/src/main/managed-projects.js#L120-L138) |
| `projectId` | string | Logical FK | Required | UNKNOWN | Source project ID | [managed-projects.js](server/src/main/managed-projects.js#L120-L138) |
| Other public fields | object/UNKNOWN | — | NOT VERIFIED live shape | NOT VERIFIED | Server/public APIs copy project presentation fields; exact complete record shape is not fully defined in one writer | [managed-projects.js](server/src/main/managed-projects.js#L2080-L2120) |

### 4.11 `projectActivity`

| Field Name | Data Type | Key | Required/Optional | Default | Description | Source |
|---|---|---|---|---|---|---|
| Document ID | string | **PK** | Required | UUID or deterministic SHA-256 | Activity event ID | [activity-service.js](server/src/main/activity-service.js#L1-L28) |
| `projectId` | string or null | Logical FK | Optional for some events | `null` | Related project | [activity-service.js](server/src/main/activity-service.js#L1-L28) |
| `actorUid` | string or null | Logical FK | Optional | `null` | Actor Firebase UID | [activity-service.js](server/src/main/activity-service.js#L1-L28) |
| `actorId` | string or null | Logical FK/legacy alias | Optional | `actorUid` fallback | Legacy actor identifier | [activity-service.js](server/src/main/activity-service.js#L1-L28) |
| `actorRole` | string or null | — | Optional | `null` | Actor role | [activity-service.js](server/src/main/activity-service.js#L1-L28) |
| `actorName` | string | — | Optional | `""` | Actor display name | [activity-service.js](server/src/main/activity-service.js#L1-L28) |
| `targetUserUid` | string or null | Logical FK | Optional | `null` | Target client UID | [activity-service.js](server/src/main/activity-service.js#L1-L28) |
| `activityType` | string | — | Required by writer | `action` fallback | Machine-readable activity type | [activity-service.js](server/src/main/activity-service.js#L1-L28) |
| `action` | string | — | Optional/alias | NOT VERIFIED | Legacy or event action alias | [activity-service.js](server/src/main/activity-service.js#L1-L28) |
| `projectName` | string | — | Optional | NOT VERIFIED | Project name snapshot | [activity-service.js](server/src/main/activity-service.js#L1-L28) |
| `description` | string | — | Optional | NOT VERIFIED | Human-readable event description | [activity-service.js](server/src/main/activity-service.js#L1-L28) |
| `oldValue` | object/UNKNOWN | — | Optional | NOT VERIFIED | Before-state snapshot | [activity-service.js](server/src/main/activity-service.js#L1-L28) |
| `newValue` | object/UNKNOWN | — | Optional | NOT VERIFIED | After-state snapshot | [activity-service.js](server/src/main/activity-service.js#L1-L28) |
| `createdAt` | server timestamp | — | Written | Server timestamp | Activity timestamp | [activity-service.js](server/src/main/activity-service.js#L1-L28) |

### 4.12 `notifications`

| Field Name | Data Type | Key | Required/Optional | Default | Description | Source |
|---|---|---|---|---|---|---|
| Document ID | string | **PK** | Required | Generated ID | Daily sequence or grouped notification ID | [notification-service.js](server/src/main/notification-service.js#L1-L44) |
| `notificationId` | string | Logical PK | Required | Document ID | ID repeated in document | [notification-service.js](server/src/main/notification-service.js#L43-L56) |
| `eventType` | string | — | Required | UNKNOWN | Notification event category | [notification-service.js](server/src/main/notification-service.js#L26-L56) |
| `type` | string | — | Optional grouped variant | NOT VERIFIED | Observed `project_updated` | [notification-service.js](server/src/main/notification-service.js#L119-L178) |
| `category` | string | — | Required | UNKNOWN | Human-readable category | [notification-service.js](server/src/main/notification-service.js#L26-L56) |
| `title` | string | — | Required | UNKNOWN | Notification title | [notification-service.js](server/src/main/notification-service.js#L26-L56) |
| `message` | string | — | Required | UNKNOWN | Notification message | [notification-service.js](server/src/main/notification-service.js#L26-L56) |
| `actorUid` | string or null | Logical FK | Optional | `null` | Actor UID | [notification-service.js](server/src/main/notification-service.js#L26-L56) |
| `actorName` | string | — | Optional | `"Espasyo"` | Actor display name | [notification-service.js](server/src/main/notification-service.js#L26-L56) |
| `actorId` | string or null | Logical FK/legacy variant | Optional | NOT VERIFIED | Alternate actor ID | [notification-service.js](server/src/main/notification-service.js#L26-L56) |
| `targetType` | string | — | Required | UNKNOWN | Observed `project`, `account`, `asset` | [notification-service.js](server/src/main/notification-service.js#L26-L56) |
| `targetId` | string | Logical entity FK | Required | UNKNOWN | Target entity ID | [notification-service.js](server/src/main/notification-service.js#L26-L56) |
| `projectId` | string or null | Logical FK | Optional | `null` | Related project | [notification-service.js](server/src/main/notification-service.js#L26-L56) |
| `projectName` | string | — | Optional grouped variant | NOT VERIFIED | Project name snapshot | [notification-service.js](server/src/main/notification-service.js#L119-L178) |
| `clientId` | string | Logical FK | Optional grouped variant | NOT VERIFIED | Client UID | [notification-service.js](server/src/main/notification-service.js#L119-L178) |
| `clientName` | string | — | Optional grouped variant | NOT VERIFIED | Client name snapshot | [notification-service.js](server/src/main/notification-service.js#L119-L178) |
| `count` | number | — | Optional grouped variant | `1` | Grouped unread-update count | [notification-service.js](server/src/main/notification-service.js#L119-L178) |
| `lastActivityAt` | server timestamp | — | Optional grouped variant | NOT VERIFIED | Latest grouped activity | [notification-service.js](server/src/main/notification-service.js#L119-L178) |
| `createdAt` | server timestamp | — | Written | Server timestamp | Notification creation timestamp | [notification-service.js](server/src/main/notification-service.js#L26-L56) |
| `recipients` | string[] | NOT stored in parent | Optional input only | `[]` | Recipient UID list used to create subdocuments | [notification-service.js](server/src/main/notification-service.js#L26-L56) |

### 4.13 `notifications/{notificationId}/recipients/{recipientUid}`

| Field Name | Data Type | Key | Required/Optional | Default | Description | Source |
|---|---|---|---|---|---|---|
| Document ID | string | **PK** / recipient UID | Required | Recipient UID | Recipient identity | [notification-service.js](server/src/main/notification-service.js#L43-L56) |
| `recipientUid` | string | Logical FK | Required | UNKNOWN | Firebase UID | [notification-service.js](server/src/main/notification-service.js#L43-L56) |
| `notificationId` | string | Logical FK to parent | Required | Parent ID | Parent notification ID | [notification-service.js](server/src/main/notification-service.js#L43-L56) |
| `read` | boolean | — | Required in normal writer | `false` | Normal read-state field | [notification-service.js](server/src/main/notification-service.js#L43-L56) |
| `isRead` | boolean | — | Optional legacy/grouped variant | `false` | Legacy read-state alias | [notification-service.js](server/src/main/notification-service.js#L119-L178) |
| `readAt` | server timestamp or null | — | Written | `null` | Read timestamp | [notification-service.js](server/src/main/notification-service.js#L43-L56) |
| Copied parent fields | object fields | — | NOT VERIFIED exact variance | NOT VERIFIED | Recipient records copy notification title/message/project metadata | [notification-service.js](server/src/main/notification-service.js#L119-L178) |
| `createdAt` | server timestamp | — | Optional or copied | NOT VERIFIED | Recipient snapshot creation timestamp | [notification-service.js](server/src/main/notification-service.js#L119-L178) |

### 4.14 `notificationCounters`

| Field Name | Data Type | Key | Required/Optional | Default | Description | Source |
|---|---|---|---|---|---|---|
| Document ID | string | **PK** | Required | Manila date | Daily counter key | [notification-service.js](server/src/main/notification-service.js#L8-L16) |
| `lastSequence` | number | — | Required | `0` initial | Daily notification sequence | [notification-service.js](server/src/main/notification-service.js#L26-L44) |
| `updatedAt` | server timestamp | — | Written | Server timestamp | Counter update timestamp | [notification-service.js](server/src/main/notification-service.js#L26-L44) |

### 4.15 `notificationEventKeys`

| Field Name | Data Type | Key | Required/Optional | Default | Description | Source |
|---|---|---|---|---|---|---|
| Document ID | string | **PK** | Required | SHA-256 event-key hash | Deduplication key | [notification-service.js](server/src/main/notification-service.js#L20-L32) |
| `notificationId` | string | Logical FK | Required | UNKNOWN | Existing notification ID | [notification-service.js](server/src/main/notification-service.js#L26-L44) |
| `createdAt` | server timestamp | — | Written | Server timestamp | Key creation timestamp | [notification-service.js](server/src/main/notification-service.js#L26-L44) |

### 4.16 `deletedAssets`

| Field Name | Data Type | Key | Required/Optional | Default | Description | Source |
|---|---|---|---|---|---|---|
| Document ID | string | **PK** | Required | Asset ID | Asset audit record | [asset-deletion.js](server/src/main/asset-deletion.js#L64-L78) |
| `assetId` | string | Logical FK-like historical | Required | Asset ID | Deleted asset ID | [asset-deletion.js](server/src/main/asset-deletion.js#L64-L78) |
| `name` | string | — | Optional fallback | `""` | Deleted asset name snapshot | [asset-deletion.js](server/src/main/asset-deletion.js#L64-L78) |
| `category` | string | — | Optional fallback | `""` | Deleted asset category snapshot | [asset-deletion.js](server/src/main/asset-deletion.js#L64-L78) |
| `assetType` | string | — | Optional fallback | `""` | Deleted asset type snapshot | [asset-deletion.js](server/src/main/asset-deletion.js#L64-L78) |
| `deletedAt` | server timestamp | — | Written | Server timestamp | Deletion timestamp | [asset-deletion.js](server/src/main/asset-deletion.js#L64-L78) |
| `deletedBy` | string | Logical FK | Optional | `""` | Deleting actor UID | [asset-deletion.js](server/src/main/asset-deletion.js#L64-L78) |

### 4.17 `discontinued_assets`

| Field Name | Data Type | Key | Required/Optional | Default | Description | Source |
|---|---|---|---|---|---|---|
| Document ID | string | **PK** | Required | Asset ID | Tombstone asset ID | [asset-deletion.js](server/src/main/asset-deletion.js#L62-L78) |
| `assetId` | string | Logical historical ID | Required | Asset ID | Asset ID snapshot | [asset-deletion.js](server/src/main/asset-deletion.js#L62-L78) |
| `name` | string | — | Optional fallback | `""` | Asset name snapshot | [asset-deletion.js](server/src/main/asset-deletion.js#L62-L78) |
| `category` | string | — | Optional fallback | `""` | Asset category snapshot | [asset-deletion.js](server/src/main/asset-deletion.js#L62-L78) |
| `asset_type` | string | — | Optional fallback | `""` | Asset type snapshot | [asset-deletion.js](server/src/main/asset-deletion.js#L62-L78) |
| `discontinued_at` | server timestamp | — | Written | Server timestamp | Discontinuation timestamp | [asset-deletion.js](server/src/main/asset-deletion.js#L62-L78) |

### 4.18 `systemCounters`

| Field Name | Data Type | Key | Required/Optional | Default | Description | Source |
|---|---|---|---|---|---|---|
| Document ID | string | **PK** | Required | Counter key | Account or asset counter ID | [account-id.js](server/src/main/account-id.js#L12-L35), [create-asset.js](server/src/main/create-asset.js#L172-L194) |
| `value` | number | — | Required asset counters | NOT VERIFIED | Asset sequence | [create-asset.js](server/src/main/create-asset.js#L172-L194) |
| `lastSequence` | number | — | Required account counters | `0` | Account sequence | [account-id.js](server/src/main/account-id.js#L12-L35) |
| `year` | number | — | Optional account counter | NOT VERIFIED | Account year suffix | [account-id.js](server/src/main/account-id.js#L12-L35) |
| `year` or `yearSuffix` | number/string/UNKNOWN | — | Not consistently verified | NOT VERIFIED | Counter year variant; exact live shape unknown | [account-id.js](server/src/main/account-id.js#L12-L35) |
| `updatedAt` | server timestamp or Date | — | Written | NOT VERIFIED | Counter update timestamp | [account-id.js](server/src/main/account-id.js#L12-L35) |
| `updated_at` | Date/UNKNOWN | — | Optional/legacy variant | NOT VERIFIED | Alternate snake-case timestamp | [create-asset.js](server/src/main/create-asset.js#L172-L194) |

### 4.19 `idCounters`

| Field Name | Data Type | Key | Required/Optional | Default | Description | Source |
|---|---|---|---|---|---|---|
| Document ID | string | **PK** | Required | Counter key | Project/public counter ID | [managed-projects.js](server/src/main/managed-projects.js#L322-L341) |
| `lastSequence` | number | — | Required | `0` | Counter sequence | [managed-projects.js](server/src/main/managed-projects.js#L322-L341) |
| `year` | number | — | Optional project counter | NOT VERIFIED | Project year | [managed-projects.js](server/src/main/managed-projects.js#L322-L341) |
| `updatedAt` | server timestamp | — | Written | Server timestamp | Counter update timestamp | [managed-projects.js](server/src/main/managed-projects.js#L322-L341) |

### 4.20 `systemMigrations`

| Field Name | Data Type | Key | Required/Optional | Default | Description | Source |
|---|---|---|---|---|---|---|
| Document ID | string | **PK** | Required | Migration key | Migration state document ID | [project-asset-index-backfill.js](server/src/main/project-asset-index-backfill.js#L222-L222) |
| `complete` | boolean | — | Optional | `false` or NOT VERIFIED | Migration completion state | [project-asset-index-backfill.js](server/src/main/project-asset-index-backfill.js#L222-L222) |
| `updatedAt` | server timestamp | — | Optional | NOT VERIFIED | Migration update timestamp | [project-asset-index-backfill.js](server/src/main/project-asset-index-backfill.js#L222-L222) |
| Migration-specific fields | UNKNOWN | — | UNKNOWN | UNKNOWN | Exact fields vary by migration document | [project-asset-index-backfill.js](server/src/main/project-asset-index-backfill.js#L222-L222) |

### 4.21 `assetUsageLocks`

| Field Name | Data Type | Key | Required/Optional | Default | Description | Source |
|---|---|---|---|---|---|---|
| Document ID | string | **PK** | Required | Asset ID | Usage coordination key | [project-asset-usage.js](server/src/main/project-asset-usage.js#L1-L15) |
| Fields | UNKNOWN | — | UNKNOWN | UNKNOWN | Exact lock shape not fully defined in source outside coordination helper | [project-asset-usage.js](server/src/main/project-asset-usage.js#L1-L15) |

### 4.22 `adminComments`

| Field Name | Data Type | Key | Required/Optional | Default | Description | Source |
|---|---|---|---|---|---|---|
| All fields | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN | Named only by project reset tooling; no active schema or CRUD source was found | [cleanup.js](server/src/cleanup.js#L24-L31) |

## 5. Primary Key and Logical Foreign Key Inventory

### 5.1 Document identifiers

| Collection | Primary identifier |
|---|---|
| `users` | `users/{id or uid depending on code path}`; `uid` is the Authentication relationship |
| `adminEmployees` | `adminEmployees/{accountId}` |
| `assets` | `assets/{assetId}` |
| `assetCategories` | `assetCategories/{assetType_normalizedName}` |
| `projects` | `projects/{projectId}` |
| `adminManagedFloorPlanDrafts` | `adminManagedFloorPlanDrafts/{draftId}` |
| `adminManagedProjectAssignments` | Encoded draft/project/legacy assignment key |
| `projectVersions` | `projectVersions/{versionId}` |
| `projectSubmissions` | `projectSubmissions/{submissionId}` |
| `designProjects` | `designProjects/{projectId}` |
| `projectActivity` | `projectActivity/{activityId}` |
| `notifications` | `notifications/{notificationId}` |
| `notifications/{notificationId}/recipients` | Recipient UID |
| `notificationCounters` | Manila date key |
| `notificationEventKeys` | SHA-256 event-key hash |
| `deletedAssets` | Asset ID |
| `discontinued_assets` | Asset ID |
| `systemCounters` | Counter key |
| `idCounters` | Counter key |
| `systemMigrations` | Migration key |
| `assetUsageLocks` | Asset ID |

### 5.2 Logical foreign keys

| Source | Field | Logical target |
|---|---|---|
| Firebase Auth | UID | `users.uid` or `adminEmployees.uid` |
| `projects` | `ownerId` | `users.uid` |
| `projects` | `createdBy`, `reviewedBy`, `approvedBy`, `revisionRequestedBy` | Firebase UID in `users` or `adminEmployees` |
| `projects` | `currentDesignVersionId` | `projectVersions.versionId` |
| `projects` | `submittedVersionId` | `projectVersions.versionId` |
| `projects` | `submittedSubmissionId` | `projectSubmissions.submissionId` |
| `projects` | `approvedSubmissionId` | `projectSubmissions.submissionId` |
| Draft | `intendedClientId` | `users.uid` |
| Draft | `intendedClientAccountId` | `users` document ID |
| Draft | `publishedProjectId` | `projects.projectId` |
| Assignment | `ownerId` | `users.uid` |
| Assignment | `draftId` | draft document ID |
| Assignment | `projectId` | project document ID |
| Version | `projectId` | `projects.projectId` |
| Version | `ownerId`/`createdBy` | `users.uid` |
| Submission | `projectId` | `projects.projectId` |
| Submission | `ownerId`/`submittedBy` | `users.uid` |
| Submission | `versionId` | `projectVersions.versionId` |
| Activity | `projectId` | `projects.projectId` |
| Activity | `actorUid`, `targetUserUid` | Firebase UID / account collection |
| Notification | `projectId` | `projects.projectId` |
| Notification | `actorUid`, `clientId` | Account UID |
| Recipient | `recipientUid` | Firebase UID / account collection |
| Recipient parent path | Parent notification ID | `notifications.notificationId` |
| Project asset arrays | Asset IDs | `assets.id` / deleted tombstones |
| Structure JSON | `assetId` values and finishes | `assets.id` |

## 6. Relationship Inventory

| Parent Entity | Child Entity | Relationship | Parent Field | Child Field | Evidence |
|---|---|---|---|---|---|
| Firebase Auth | `users` | One-to-one logical | UID | `uid` | [account-creation.js](server/src/main/account-creation.js#L82-L100) |
| Firebase Auth | `adminEmployees` | One-to-one logical | UID | `uid` | [account-creation.js](server/src/main/account-creation.js#L184-L210) |
| `users` | `projects` | One-to-many logical | `uid` | `projects.ownerId` | [managed-projects.js](server/src/main/managed-projects.js#L830-L833) |
| `adminEmployees` | `projects` | One-to-many logical | `uid` | `projects.createdBy` | [floorplan-publishing.js](server/src/main/floorplan-publishing.js#L1-L50) |
| `users` | `adminManagedFloorPlanDrafts` | One-to-many logical | `uid` | `intendedClientId` | [managed-projects.js](server/src/main/managed-projects.js#L390-L430) |
| `adminManagedFloorPlanDrafts` | `projects` | Optional one-to-one logical | `draftId` / `publishedProjectId` | project document | [floorplan-publishing.js](server/src/main/floorplan-publishing.js#L80-L120) |
| `users` | `adminManagedProjectAssignments` | One-to-many logical | `uid` | `ownerId` | [managed-project-assignment.js](server/src/main/managed-project-assignment.js#L1-L29) |
| `projects` | `projectVersions` | One-to-many logical | `projectId` | `projectVersions.projectId` | [managed-projects.js](server/src/main/managed-projects.js#L1395-L1512) |
| `users` | `projectVersions` | One-to-many logical | `uid` | `ownerId`/`createdBy` | [managed-projects.js](server/src/main/managed-projects.js#L1395-L1512) |
| `projects` | `projectSubmissions` | One-to-many logical | `projectId` | `projectSubmissions.projectId` | [managed-projects.js](server/src/main/managed-projects.js#L2550-L2630) |
| `projectVersions` | `projectSubmissions` | One-to-many logical | `versionId` | `projectSubmissions.versionId` | [managed-projects.js](server/src/main/managed-projects.js#L2550-L2630) |
| `projects` | `projectActivity` | One-to-many logical | `projectId` | `projectActivity.projectId` | [activity-service.js](server/src/main/activity-service.js#L1-L28) |
| `projects` | `notifications` | One-to-many logical | `projectId` | `notifications.projectId` | [notification-service.js](server/src/main/notification-service.js#L26-L56) |
| `notifications` | recipient subdocuments | One-to-many embedded/subcollection | Notification document ID | Subcollection parent path | [notification-service.js](server/src/main/notification-service.js#L43-L56) |
| `users` | notification recipients | One-to-many logical | `uid` | `recipientUid` | [notification-service.js](server/src/main/notification-service.js#L43-L56) |
| `projects` | `designProjects` | Optional one-to-one logical/public index | `projectId` | `projectId` | [managed-projects.js](server/src/main/managed-projects.js#L120-L138) |
| `assets` | `projects` | Many-to-many via arrays | `assets.id` | `publishedStructureAssetIds`/`designAssetIds` | [managed-projects.js](server/src/main/managed-projects.js#L1120-L1126) |
| `assets` | `projectVersions/projectSubmissions` | Many-to-many through embedded/manifest references | `assets.id` | structure JSON or submission manifest | [submission-asset-snapshot.js](server/src/main/submission-asset-snapshot.js#L205-L265) |
| `projects` | Firebase Storage structure JSON | One-to-many Storage reference | `jsonPath`/`draftJsonPath`/`interiorJsonPath` | Object path | [managed-projects.js](server/src/main/managed-projects.js) |
| `projectVersions` | Firebase Storage JSON | One-to-one snapshot reference | `storagePath` | Object path | [managed-projects.js](server/src/main/managed-projects.js#L1395-L1512) |
| `projectSubmissions` | Firebase Storage JSON/manifest | One-to-one submission snapshot plus manifest | `snapshotPath`/`assetManifestPath` | Object paths | [managed-projects.js](server/src/main/managed-projects.js#L2550-L2630) |
| `assets` | Firebase Storage | One-to-many object references | Storage path fields | Object paths | [create-asset.js](server/src/main/create-asset.js#L611-L750) |

## 7. Embedded Data Structures

### 7.1 Managed structure JSON

Source: [structureTypes.ts](admin/src/components/project-editor/structureTypes.ts#L9-L117)

| Property | Data Type | Required/Optional | Description |
|---|---|---|---|
| `projectId` | string | Required | Project ID |
| `projectName` | string | Required | Project name |
| `ownerId` | string | Required | Client UID |
| `schemaVersion` | number | Required | Structure schema version; currently `1` |
| `structuralRevision` | number | Optional | Structure revision |
| `savedAt` | string ISO datetime | Required | Save timestamp |
| `wallHeight` | number | Required | Wall height |
| `wallThickness` | number | Required | Wall thickness |
| `gridSize` | number | Required | Editor grid size |
| `snapEnabled` | boolean | Required | Snap behavior |
| `layoutConfirmed` | boolean | Required | Whether layout is confirmed |
| `corners[]` | `StructureCorner[]` | Required | Structure corners |
| `walls[]` | `StructureWall[]` | Required | Structure walls |
| `doors[]` | `StructureElement[]` | Required | Door placements |
| `windows[]` | `StructureElement[]` | Required | Window placements |
| `openings[]` | `StructureOpening[]` | Required | Generic wall openings |
| `stairs[]` | `StructureStaircase[]` | Required | Stair placements |
| `stairLandings[]` | `StructureStaircaseLanding[]` | Required | Landing placements |
| `furniture[]` | unknown[] | Required | Furniture/interior objects |
| `floorFinishes` | `Record<string,string>` | Required | Region ID to asset ID |
| `wallFinishes` | `Record<string,Record<string,string>>` | Required | Wall/section finish mapping |
| `wallPaintSeparators` | object (Paint separator map) | Optional | Wall paint sections |
| `floorPaintSeparators` | object (Paint separator map) | Optional | Floor paint sections |
| `archRise` | number | Required | Opening arch rise |
| `openingWidth` | number | Required | Default opening width |
| `openingHeight` | number | Required | Default opening height |
| `blueprint` | null/object | Required/legacy | Blueprint state; normally `null` for saved managed structures |

Nested:

| Nested Type | Properties | Data Types |
|---|---|---|
| `SavedPoint` | `x`, `y`, `z` | number, number, number |
| `StructureCorner` | `id`, `position` | string, `SavedPoint` |
| `StructureWall` | `id`, `start`, `end` | string, endpoint, endpoint |
| `StructureWall.start/end` | `id`, `position` | string, `SavedPoint` |
| `StructureElement` | `id`, `assetId`, `wallId`, `position`, `rotationY`, `width`, `height`, `wallWidth`, `depth` | string, string, string, `SavedPoint`, number, number, number, number optional, number |
| `StructureOpening` | `id`, `wallId`, `position`, `rotationY`, `width`, `height`, `depth`, `shape`, `archRise` | string, string, `SavedPoint`, number, number, number, number, `rectangle|arch`, number optional |
| `StructureStaircase` | `id`, `floorId`, `destinationFloorId`, `stairConnectionId`, `position`, `rotationY`, `width`, `totalRise`, `riserCount`, `treadDepth`, `treadThickness`, `railings`, `shape`, `turnDirection`, `flights` | strings, `SavedPoint`, numbers, optional numbers/booleans, shape enums, optional turn enum, optional flight parameters |
| `StructureStaircaseLanding` | `id`, `stairId`, `stairConnectionId`, `floorId`, `position`, `rotationY`, `width`, `run` | string fields, `SavedPoint`, number, number, number |

### 7.2 Floor-plan project data

Source: [structureTypes.ts](admin/src/components/project-editor/structureTypes.ts#L106-L117), [ProjectTypes.ts](admin/src/components/project-loader/ProjectTypes.ts#L228-L260)

| Property | Data Type | Description |
|---|---|---|
| `floors[]` | `ManagedStructureFloor[]` | Floor plans belonging to project |
| `floors[].floorId` | string | Floor identifier |
| `floors[].id` | string | Legacy floor identifier variant |
| `floors[].name` | string | Display floor name |
| `floors[].structure` | `Partial<ManagedFloorStructure>` | Embedded structure for the floor |
| `activeFloorId` | string | Currently selected floor |

### 7.3 Project data

Verified project JSON combines project metadata with managed structure content:

- Project identity and workflow fields listed in `projects`.
- `floors[]` embedded floor structures.
- `activeFloorId`.
- `assetResolutionMode`: `live`, `submitted`, or `approved` when supplied to loaders.
- `submissionAssetManifest` for submitted/approved asset snapshot resolution.

### 7.4 User favorites

Source: [AssetFavoritesContext.ts](client/src/context/AssetFavoritesContext.ts), [AssetFavoritesProvider.tsx](client/src/context/AssetFavoritesProvider.tsx#L26-L76)

| Property | Data Type | Description |
|---|---|---|
| `asset_favorites` | object | User favorites envelope |
| `asset_favorites.furniture` | string[] | Furniture asset IDs |
| `asset_favorites.floor` | string[] | Floor asset IDs in server/legacy variants |
| `asset_favorites.flooring` | string[] | Flooring asset IDs in client parsed variant |
| `asset_favorites.wall` | string[] | Wall asset IDs in alternate variant |
| `asset_favorites.wallPaint` | string[] | Wall-paint asset IDs in client parsed variant |

### 7.5 Asset embedded data

Asset documents use shared fields plus subtype-specific fields. See the `assets` field dictionary. Furniture and build assets may also contain dimensions/scale objects or fields from legacy loaders:

| Nested/Variant Field | Data Type | Status |
|---|---|---|
| `dimensions` | object | Legacy/NOT VERIFIED exact shape |
| `floorPattern` | enum string | Verified |
| `snap_targets[]` | string[] | Verified |
| PBR paths | string/null | Verified variants |

### 7.6 Project snapshots

| Structure | Key fields | Source |
|---|---|---|
| Design snapshot | `projectId`, `ownerId`, interior data, asset references | [managed-projects.js](server/src/main/managed-projects.js#L1395-L1512) |
| Published structure snapshot | Published structure JSON, project metadata, asset IDs | [managed-projects.js](server/src/main/managed-projects.js#L1024-L1041) |
| Draft snapshot | Draft project structure JSON | [managed-projects.js](server/src/main/managed-projects.js#L960-L978) |

### 7.7 Submission snapshot and manifest

Source: [submissionAssetManifest.ts](shared/submissionAssetManifest.ts#L1-L30)

| Property | Data Type | Description |
|---|---|---|
| `schemaVersion` | number | Manifest schema, currently `1` |
| `projectId` | string | Parent project |
| `ownerId` | string | Client owner |
| `submissionId` | string | Submission ID |
| `assets[]` | object[] | Submitted asset snapshot entries |
| `assets[].assetId` | string | Asset ID |
| `assets[].snapshotStoragePaths` | `Record<string,string>` | Per-asset snapshot object paths |

### 7.8 Notification recipients

Recipient records duplicate selected parent notification fields and add:

- `recipientUid`: string
- `read`: boolean
- `isRead`: boolean legacy alias
- `readAt`: server timestamp or null

Source: [notification-service.js](server/src/main/notification-service.js#L43-L56), [notification-service.js](server/src/main/notification-service.js#L119-L178)

## 8. Firebase Storage Inventory

| Category | Storage path pattern | Related collection | Purpose |
|---|---|---|---|
| Furniture models | `assets/furniture/{category}/{assetId}/model.glb` | `assets` | 3D furniture models |
| Floor textures | `assets/floors/{category}/{assetId}/diffuse.png` | `assets` | Floor diffuse textures |
| Wall textures | `assets/walls/{category}/{assetId}/...` | `assets` | Wall textures/PBR inputs |
| Door/window models | `assets/furniture/doors/{assetId}/...` or asset subtype paths | `assets` | Build asset models |
| Asset thumbnails | `assets/.../{assetId}/...` or `{thumbnailPath}` | `assets` | Previews/thumbnails |
| PBR texture variants | `assets/.../{assetId}/{diffuse|normal|rough|ao|base-color}...` | `assets` | Material textures |
| Project structure | `projects/{ownerId}/{projectId}.json` | `projects` | Legacy or alternate structure JSON |
| Published structure | `projects/{ownerId}/{projectId}/published-r{revision}-{uuid}.json` | `projects` | Published structure snapshot |
| Draft structure | `adminManagedFloorPlanDrafts/{draftId}/...` or server-resolved draft path | Draft collection | Draft structure JSON |
| Interior/design | `projects/{ownerId}/{projectId}/versions/{versionId}.json` | `projectVersions`, `projects` | Client interior design snapshot |
| Submitted snapshot | `projects/{ownerId}/{projectId}/submissions/{submissionId}.json` | `projectSubmissions` | Submitted combined snapshot |
| Submission asset manifest | Server-generated path referenced by `assetManifestPath` | `projectSubmissions` | Asset snapshot manifest |
| Project thumbnails | `projects/{ownerId}/{projectId}.jpg` | `projects` | Client/project preview thumbnail |
| Public previews | Server-generated public thumbnail/preview paths | `designProjects`, `projects` | Public gallery snapshots |

Storage files are linked to Firestore by `jsonPath`, `draftJsonPath`, `interiorJsonPath`, `storagePath`, `snapshotPath`, `structurePath`, `assetManifestPath`, `thumbnailPath`, and asset path fields.

## 9. Complete Mermaid ER Diagram

```mermaid
erDiagram
    FIREBASE_AUTH ||--o| USERS : authenticates
    FIREBASE_AUTH ||--o| ADMIN_EMPLOYEES : authenticates

    USERS ||--o{ PROJECTS : owns
    ADMIN_EMPLOYEES ||--o{ PROJECTS : creates
    USERS ||--o{ ADMIN_MANAGED_FLOOR_PLAN_DRAFTS : receives
    ADMIN_EMPLOYEES ||--o{ ADMIN_MANAGED_FLOOR_PLAN_DRAFTS : creates

    ADMIN_MANAGED_FLOOR_PLAN_DRAFTS ||--o| PROJECTS : publishes
    USERS ||--o{ ADMIN_MANAGED_PROJECT_ASSIGNMENTS : assigned_to
    ADMIN_MANAGED_FLOOR_PLAN_DRAFTS ||--o{ ADMIN_MANAGED_PROJECT_ASSIGNMENTS : has_draft_assignment
    PROJECTS ||--o{ ADMIN_MANAGED_PROJECT_ASSIGNMENTS : has_project_assignment

    PROJECTS ||--o{ PROJECT_VERSIONS : has
    USERS ||--o{ PROJECT_VERSIONS : creates
    PROJECTS ||--o{ PROJECT_SUBMISSIONS : receives
    PROJECT_VERSIONS ||--o{ PROJECT_SUBMISSIONS : submitted_as
    USERS ||--o{ PROJECT_SUBMISSIONS : submits

    PROJECTS ||--o| DESIGN_PROJECTS : public_index
    PROJECTS ||--o{ PROJECT_ACTIVITY : audited_by
    USERS ||--o{ PROJECT_ACTIVITY : acts_or_is_targeted

    PROJECTS ||--o{ NOTIFICATIONS : referenced_by
    NOTIFICATIONS ||--|{ NOTIFICATION_RECIPIENTS : has
    USERS ||--o{ NOTIFICATION_RECIPIENTS : receives

    ASSETS ||--o{ ASSET_CATEGORIES : categorized_under
    ASSETS o{--o{ PROJECTS : referenced_by_asset_arrays
    ASSETS o{--o{ PROJECT_VERSIONS : referenced_by_embedded_json
    ASSETS o{--o{ PROJECT_SUBMISSIONS : referenced_by_manifest

    PROJECTS o|--|| FIREBASE_STORAGE : references_structure_files
    PROJECT_VERSIONS o|--|| FIREBASE_STORAGE : references_snapshot
    PROJECT_SUBMISSIONS o|--|| FIREBASE_STORAGE : references_submission_and_manifest
    ASSETS o|--o{ FIREBASE_STORAGE : references_media

    USERS {
        string document_id PK
        string uid UK "logical Firebase Auth relationship"
        string full_name
        string name "legacy variant"
        string email UK
        string phone_number
        string address
        string avatar
        string account_status
        bool isActive
        string role
        object asset_favorites
        object guides
        object legalAcceptance
        timestamp createdAt
        timestamp created_at "legacy variant"
        timestamp updated_at
    }

    ADMIN_EMPLOYEES {
        string document_id PK
        string uid UK "logical Firebase Auth relationship"
        string name
        string full_name "legacy variant"
        string email UK
        string role
        string account_status
        string avatar
        timestamp created_at
        timestamp updated_at
    }

    ASSETS {
        string document_id PK
        string id UK
        string name
        string asset_type
        string category
        string asset_status
        number price
        number pricePerPiece
        number length
        number width
        string storage_path
        string model_path
        string model_url
        string thumbnail_path
        string thumbnail_url
        string floorPattern
        bool shareWithWalls
        bool sharedOnWalls
        timestamp created_at
        timestamp updated_at
    }

    ASSET_CATEGORIES {
        string document_id PK
        string name
        string assetType
        string iconKey
    }

    PROJECTS {
        string document_id PK
        string projectId UK
        string projectName
        string ownerId FK
        number schemaVersion
        string workflowType
        string structuralOwner
        string structuralStatus
        number structuralRevision
        number publishedStructuralRevision
        string projectStatus
        string deadline
        object deadlineExtensionRequest
        object accessAcknowledgement
        object submissionAgreement
        bool clientDesignStarted
        string jsonPath "Firebase Storage reference"
        string draftJsonPath "Firebase Storage reference"
        string interiorJsonPath "Firebase Storage reference"
        string[] publishedStructureAssetIds
        string[] designAssetIds
        string currentDesignVersionId FK
        string submittedSubmissionId FK
        bool publicConsent
        bool isPublic
        timestamp createdAt
        timestamp updatedAt
    }

    ADMIN_MANAGED_FLOOR_PLAN_DRAFTS {
        string document_id PK
        string draftId UK
        string projectName
        string intendedClientId FK
        string intendedClientAccountId FK
        string createdBy FK
        number structuralRevision
        bool structureInitialized
        string draftJsonPath "Firebase Storage reference"
        string publishedProjectId FK
        bool deleting
        timestamp createdAt
        timestamp updatedAt
    }

    ADMIN_MANAGED_PROJECT_ASSIGNMENTS {
        string document_id PK
        string ownerId FK
        string draftId FK
        string projectId FK
        string status
        string createdBy
        timestamp createdAt
        timestamp updatedAt
    }

    PROJECT_VERSIONS {
        string document_id PK
        string versionId UK
        string projectId FK
        string ownerId FK
        number versionNumber
        string createdBy
        string actorRole
        string snapshotType
        string storagePath "Firebase Storage reference"
        number estimatedCost
        timestamp createdAt
    }

    PROJECT_SUBMISSIONS {
        string document_id PK
        string submissionId UK
        string projectId FK
        string ownerId FK
        string versionId FK
        number versionNumber
        bool publicConsent
        string snapshotType
        string snapshotPath "Firebase Storage reference"
        string structurePath "Firebase Storage reference"
        string assetManifestPath "Firebase Storage reference"
        number structureRevision
        string submittedBy FK
        timestamp submittedAt
    }

    DESIGN_PROJECTS {
        string document_id PK
        string projectId FK
    }

    PROJECT_ACTIVITY {
        string document_id PK
        string projectId FK
        string actorUid FK
        string actorId "legacy variant"
        string actorRole
        string targetUserUid FK
        string activityType
        object oldValue
        object newValue
        timestamp createdAt
    }

    NOTIFICATIONS {
        string document_id PK
        string notificationId UK
        string eventType
        string type "legacy/grouped variant"
        string category
        string title
        string message
        string actorUid FK
        string projectId FK
        number count
        timestamp createdAt
    }

    NOTIFICATION_RECIPIENTS {
        string recipient_uid PK
        string notification_id FK
        string recipientUid FK
        bool read
        bool isRead "legacy variant"
        timestamp readAt
    }

    NOTIFICATION_COUNTERS {
        string document_id PK
        number lastSequence
        timestamp updatedAt
    }

    NOTIFICATION_EVENT_KEYS {
        string document_id PK
        string notificationId FK
        timestamp createdAt
    }

    DELETED_ASSETS {
        string document_id PK
        string assetId
        string name
        string category
        string assetType
        timestamp deletedAt
        string deletedBy FK
    }

    DISCONTINUED_ASSETS {
        string document_id PK
        string assetId
        string name
        string category
        string asset_type
        timestamp discontinued_at
    }

    SYSTEM_COUNTERS {
        string document_id PK
        number value
        number lastSequence
        number year
        timestamp updatedAt
    }

    ID_COUNTERS {
        string document_id PK
        number lastSequence
        number year
        timestamp updatedAt
    }

    SYSTEM_MIGRATIONS {
        string document_id PK
        bool complete
        timestamp updatedAt
    }

    ASSET_USAGE_LOCKS {
        string document_id PK
    }

    FIREBASE_STORAGE {
        string object_path PK
        string bucket
        string media_type
    }

    FIREBASE_AUTH {
        string uid PK
        string email UK
    }

    MANAGED_STRUCTURE_JSON {
        string object_path PK
        string projectId FK
        string ownerId FK
        number schemaVersion
        object floors
        object corners
        object walls
        object stairs
        object furniture
        object floorFinishes
        object wallFinishes
    }

    SUBMISSION_ASSET_MANIFEST {
        string object_path PK
        number schemaVersion
        string projectId FK
        string ownerId FK
        string submissionId FK
        object assets
    }
```

## 10. Proposed Normalized Relational ER Diagram

This is a proposal only. It is not an existing SQL schema.

```mermaid
erDiagram
    USERS ||--o{ USER_ASSET_FAVORITES : stores
    ASSETS ||--o{ USER_ASSET_FAVORITES : favorited_as

    USERS ||--o{ PROJECTS : owns
    USERS ||--o{ USER_LEGAL_ACCEPTANCES : accepts
    ADMIN_EMPLOYEES ||--o{ PROJECTS : creates

    PROJECTS ||--o{ PROJECT_FLOORS : contains
    PROJECT_FLOORS ||--o{ STRUCTURE_WALLS : contains
    PROJECT_FLOORS ||--o{ STRUCTURE_CORNERS : contains
    PROJECT_FLOORS ||--o{ STRUCTURE_OPENINGS : contains
    PROJECT_FLOORS ||--o{ STRUCTURE_STAIRS : contains
    PROJECT_FLOORS ||--o{ STRUCTURE_LANDINGS : contains
    PROJECT_FLOORS ||--o{ STRUCTURE_FURNITURE : contains

    PROJECTS ||--o{ PROJECT_VERSIONS : has
    PROJECTS ||--o{ PROJECT_SUBMISSIONS : has
    PROJECT_VERSIONS ||--o{ PROJECT_SUBMISSIONS : generates

    PROJECTS ||--o{ PROJECT_ACTIVITY : audited_by
    PROJECTS ||--o{ PROJECT_ASSIGNMENTS : assigned_to
    USERS ||--o{ PROJECT_ASSIGNMENTS : receives

    PROJECTS ||--o{ PROJECT_ASSET_USAGE : uses
    ASSETS ||--o{ PROJECT_ASSET_USAGE : used_by

    PROJECTS ||--o{ PROJECT_FINISHES : has
    ASSETS ||--o{ PROJECT_FINISHES : finish_asset

    ASSETS ||--o{ ASSET_STORAGE_FILES : has
    ASSET_CATEGORIES ||--o{ ASSETS : categorizes

    PROJECTS ||--o{ NOTIFICATIONS : targets
    NOTIFICATIONS ||--o{ NOTIFICATION_RECIPIENTS : has
    USERS ||--o{ NOTIFICATION_RECIPIENTS : receives

    PROJECTS o|--o| DESIGN_PROJECTS : may_publish

    USERS {
        string uid PK
        string account_document_id UK
        string full_name
        string email UK
        string phone_number
        string address
        string avatar_url
        string account_status
        timestamp created_at
        timestamp updated_at
    }

    USER_LEGAL_ACCEPTANCES {
        int id PK
        string user_uid FK
        string terms_version
        string privacy_policy_version
        timestamp accepted_at
    }

    USER_ASSET_FAVORITES {
        string user_uid PK,FK
        string asset_id PK,FK
        string favorite_type
        timestamp created_at
    }

    ADMIN_EMPLOYEES {
        string uid PK
        string account_document_id UK
        string name
        string email UK
        string role
        string account_status
        timestamp created_at
    }

    ASSET_CATEGORIES {
        int id PK
        string asset_type
        string name
        string icon_key
        timestamp created_at
    }

    ASSETS {
        string id PK
        int category_id FK
        string name
        string asset_type
        string asset_status
        decimal price
        decimal price_per_piece
        decimal length
        decimal width
        string floor_pattern
        bool share_with_walls
        timestamp created_at
        timestamp updated_at
    }

    ASSET_STORAGE_FILES {
        int id PK
        string asset_id FK
        string file_role
        string storage_path UK
        string content_type
    }

    PROJECTS {
        string id PK
        string owner_uid FK
        string project_name
        string workflow_type
        string structural_status
        string project_status
        number structural_revision
        number published_structural_revision
        string deadline
        bool public_consent
        bool is_public
        timestamp created_at
        timestamp updated_at
    }

    PROJECT_ASSIGNMENTS {
        int id PK
        string project_id FK
        string owner_uid FK
        string status
        string created_by FK
        timestamp created_at
    }

    PROJECT_FLOORS {
        string id PK
        string project_id FK
        string name
        bool layout_confirmed
        number wall_height
        number wall_thickness
        number grid_size
        bool snap_enabled
    }

    STRUCTURE_CORNERS {
        string id PK
        string floor_id FK
        decimal position_x
        decimal position_y
        decimal position_z
    }

    STRUCTURE_WALLS {
        string id PK
        string floor_id FK
        string start_corner_id FK
        string end_corner_id FK
    }

    STRUCTURE_OPENINGS {
        string id PK
        string floor_id FK
        string wall_id FK
        decimal position_x
        decimal position_y
        decimal position_z
        decimal width
        decimal height
        decimal depth
        string shape
    }

    STRUCTURE_STAIRS {
        string id PK
        string floor_id FK
        string destination_floor_id FK
        string connection_id
        decimal position_x
        decimal position_z
        decimal width
        decimal total_rise
        int riser_count
        decimal tread_depth
        decimal tread_thickness
        bool railings
        string shape
        string turn_direction
    }

    STRUCTURE_LANDINGS {
        string id PK
        string stair_id FK
        string floor_id FK
        decimal position_x
        decimal position_z
        decimal width
        decimal run
    }

    STRUCTURE_FURNITURE {
        string id PK
        string floor_id FK
        string asset_id FK
        string wall_id FK
        decimal position_x
        decimal position_y
        decimal position_z
        decimal rotation_y
        decimal width
        decimal height
        decimal depth
    }

    PROJECT_FINISHES {
        int id PK
        string floor_id FK
        string target_type
        string target_id
        string asset_id FK
    }

    PROJECT_ASSET_USAGE {
        string project_id PK,FK
        string asset_id PK,FK
        string usage_context
    }

    PROJECT_VERSIONS {
        string id PK
        string project_id FK
        string owner_uid FK
        int version_number
        string snapshot_type
        string storage_path
        decimal estimated_cost
        timestamp created_at
    }

    PROJECT_SUBMISSIONS {
        string id PK
        string project_id FK
        string version_id FK
        string owner_uid FK
        string snapshot_path
        string structure_path
        string asset_manifest_path
        int structure_revision
        bool public_consent
        timestamp submitted_at
    }

    PROJECT_ACTIVITY {
        string id PK
        string project_id FK
        string actor_uid FK
        string target_user_uid FK
        string activity_type
        json old_value
        json new_value
        timestamp created_at
    }

    NOTIFICATIONS {
        string id PK
        string event_type
        string category
        string title
        string message
        string actor_uid FK
        string project_id FK
        timestamp created_at
    }

    NOTIFICATION_RECIPIENTS {
        string notification_id PK,FK
        string recipient_uid PK,FK
        bool read
        timestamp read_at
    }

    DESIGN_PROJECTS {
        string project_id PK,FK
        bool is_public
        bool public_consent
        string public_id UK
        int public_number UK
        timestamp created_at
    }
```

## 11. Database Design Observations

### 11.1 1NF observations

- Most Firestore top-level documents use scalar fields and arrays where appropriate.
- `asset_favorites` is a nested object containing category arrays.
- Managed structure JSON is a nested aggregate with arrays of objects.
- Notification recipient records duplicate parent notification data in a denormalized subcollection.
- Arrays of asset IDs are used instead of normalized joins.

### 11.2 2NF observations

A proposed relational model would need association tables because Firestore arrays do not enforce entity-level relationships.

Potential 2NF risks in embedded structure data:

- Furniture records repeat project/floor/asset identifiers.
- Walls repeat corner coordinates or references.
- Finish maps repeat region-to-asset relationships.
- Submission asset manifests repeat asset and snapshot path relationships.

### 11.3 3NF observations

The current project record repeats derived data:

- `projectStatus` and computed legacy state
- `structuralRevision` and `publishedStructuralRevision`
- Current/submitted/approved version IDs and version numbers
- Project and submission snapshot paths
- Notification title/message/count data
- Asset name/category snapshots in tombstones and deleted records

### 11.4 Duplicate and legacy fields

Examples:

- `name` versus `full_name`
- `createdAt` versus `created_at`
- `isActive` versus `account_status`
- `storage_path`, `model_path`, and `model_url`
- `sharedOnWalls` and `shareWithWalls`
- `read` and `isRead`
- `asset_type` versus `assetType`
- `thumbnail_path`/`thumbnail_url` variants
- Project `jsonPath`/`jsonUrl`, `draftJsonPath`/`draftJsonUrl`, and `interiorJsonPath`/`interiorJsonUrl`
- Actor fields `actorUid`/`actorId`

These should not be automatically removed until migration compatibility is complete.

## 12. Missing or Unverified Information

The following require live Firestore inspection or fuller migration history:

- Exact live document schemas for legacy projects and users
- Exact live fields inside `asset_favorites.guides`
- Exact live schema for `adminComments`
- Exact live fields in `assetUsageLocks`
- Exact live fields in `systemMigrations` beyond known migration state
- Exact live shape of `designProjects` documents
- Whether every legacy `name`, `full_name`, `createdAt`, `created_at`, `isActive`, and `account_status` variant remains written
- Whether every asset document contains all optional PBR fields
- Exact live size and completeness of project asset arrays
- Exact Storage object inventory for every active project/draft/submission
- Live Cardinality for asset favorites and project asset usage
- Which legacy URL fields remain referenced in production after migrations
- Exact live shape and requiredness of notification recipient copies

## 13. Source Code References

Primary source references:

- [Firebase app configuration](admin/src/firebase/firebase.ts#L1-L28)
- [Firebase client configuration](client/src/firebase/firebase.ts#L1-L27)
- [Firebase Admin configuration](server/src/firebase-admin.js#L1-L55)
- [Account creation](server/src/main/account-creation.js#L82-L210)
- [Account ID counter](server/src/main/account-id.js#L12-L35)
- [Authorization](server/src/main/authorization-core.js#L34-L49)
- [Asset catalog types](admin/src/services/assets/asset-types.ts#L12-L70)
- [Asset creation](server/src/main/create-asset.js#L611-L750)
- [Asset update](server/src/main/asset-update.js#L27-L150)
- [Asset categories](server/src/main/asset-category.js)
- [Asset deletion](server/src/main/asset-deletion.js#L1-L78)
- [Asset usage](server/src/main/project-asset-usage.js)
- [Managed project APIs](server/src/main/managed-projects.js)
- [Published project record](server/src/main/floorplan-publishing.js#L1-L120)
- [Project assignment](server/src/main/managed-project-assignment.js#L1-L29)
- [Project workflow](server/src/main/project-workflow.js#L1-L130)
- [Managed structure types](admin/src/components/project-editor/structureTypes.ts#L9-L117)
- [Managed structure serialization](admin/src/components/project-editor/structureTypes.ts#L260-L310)
- [Saved project types](admin/src/components/project-loader/ProjectTypes.ts#L228-L260)
- [Submission manifest](shared/submissionAssetManifest.ts#L1-L30)
- [Submission snapshot](server/src/main/submission-asset-snapshot.js#L205-L265)
- [Activity service](server/src/main/activity-service.js#L1-L130)
- [Notification service](server/src/main/notification-service.js#L1-L210)
- [Legal acceptance](server/src/main/legal-acceptance.js#L1-L100)
- [Favorites provider](client/src/context/AssetFavoritesProvider.tsx#L26-L76)
- [Firestore security fragments](security)
- [Managed project rules](security/managed-projects.firestore.rules.fragment)
- [Notification rules](security/notifications.firestore.rules.fragment)
- [Project rules](security/design-projects.firestore.rules.fragment)
- [Storage rules](security/managed-projects.storage.rules.fragment)
- [Firestore indexes](firestore.indexes.json)

**End of database documentation**
