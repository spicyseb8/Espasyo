import {
    isWallPaintSeparatorMap,
    type FloorPaintSeparatorMap,
    type WallPaintSeparatorMap
} from "../../../../shared/wallPaintSeparators.ts";
import {
    isSubmissionAssetManifest,
    type SubmissionAssetManifest
} from "../../../../shared/submissionAssetManifest.ts";

export interface AdminManagedInteriorPayload {
    projectId?: string;
    ownerId?: string;
    furniture?: unknown[];
    floorFinishes?: Record<string, string>;
    wallFinishes?: Record<string, Record<string, string>>;
    wallPaintSeparators?: WallPaintSeparatorMap;
    floorPaintSeparators?: FloorPaintSeparatorMap;
    floors?: Array<{
        floorId: string;
        furniture?: unknown[];
        floorFinishes?: Record<string, string>;
        wallFinishes?: Record<string, Record<string, string>>;
        wallPaintSeparators?: WallPaintSeparatorMap;
        floorPaintSeparators?: FloorPaintSeparatorMap;
    }>;
    costEstimate?: unknown;
}

export interface AdminManagedProjectMetadata {
    projectId: string;
    ownerId: string;
    workflowType?: string;
    structuralStatus?: string;
    structuralRevision?: number;
    publishedStructuralRevision?: number;
    hasInterior?: boolean;
    submittedSubmissionId?: string;
    approvedSubmissionId?: string;
    projectStatus?: "available" | "ongoing" | "submitted" | "revision-requested" | "approved";
    reviewSnapshotType?: "latest-saved" | "submitted" | "approved";
}

export interface AdminReviewProjectData extends Record<string, unknown> {
    projectId: string;
    ownerId: string;
    workflowType: "admin-managed";
    structuralStatus: "published";
    structuralRevision: number;
    publishedStructuralRevision: number;
    corners: unknown[];
    walls: unknown[];
    doors: unknown[];
    windows: unknown[];
    openings: unknown[];
    submissionAssetManifest?: SubmissionAssetManifest;
    assetResolutionMode?: "live" | "submitted" | "approved";
    projectStatus?: AdminManagedProjectMetadata["projectStatus"];
}

export function mergeManagedInteriorData<T extends Record<string, unknown>>(
    publishedStructure: T,
    interiorPayload: AdminManagedInteriorPayload | null
): T & Omit<AdminManagedInteriorPayload, "floors"> {
    const publishedInteriorFields = publishedStructure as T & Partial<AdminManagedInteriorPayload>;
    const projectFloors = Array.isArray(publishedStructure.floors)
        ? publishedStructure.floors as Array<Record<string, unknown> & { floorId?: string; id?: string }>
        : undefined;
    const interiorFloors = new Map(
        (interiorPayload?.floors ?? []).map(floor => [floor.floorId, floor])
    );
    const floors = projectFloors?.map((floor, index) => {
        const floorId = floor.floorId ?? floor.id ?? (index === 0 ? "first-floor" : "");
        const interiorFloor = interiorFloors.get(floorId);
        return interiorFloor
            ? {
                ...floor,
                floorId,
                ...(interiorFloor.furniture !== undefined
                    ? { furniture: interiorFloor.furniture }
                    : {}),
                ...(interiorFloor.floorFinishes !== undefined
                    ? { floorFinishes: interiorFloor.floorFinishes }
                    : {}),
                ...(interiorFloor.wallFinishes !== undefined
                    ? { wallFinishes: interiorFloor.wallFinishes }
                    : {}),
                ...(interiorFloor.wallPaintSeparators !== undefined
                    ? { wallPaintSeparators: interiorFloor.wallPaintSeparators }
                    : {}),
                ...(interiorFloor.floorPaintSeparators !== undefined
                    ? { floorPaintSeparators: interiorFloor.floorPaintSeparators }
                    : {})
            }
            : floor;
    });
    const firstFloor = floors?.[0];
    const firstInteriorFloor = firstFloor
        ? interiorFloors.get(String(firstFloor.floorId))
        : undefined;
    return {
        ...publishedStructure,
        ...(floors ? { floors } : {}),
        furniture: interiorPayload?.furniture ??
            firstInteriorFloor?.furniture ??
            publishedInteriorFields.furniture ??
            [],
        floorFinishes: interiorPayload?.floorFinishes ??
            firstInteriorFloor?.floorFinishes ??
            publishedInteriorFields.floorFinishes ??
            {},
        wallFinishes: interiorPayload?.wallFinishes ??
            firstInteriorFloor?.wallFinishes ??
            publishedInteriorFields.wallFinishes ??
            {},
        wallPaintSeparators:
            interiorPayload?.wallPaintSeparators ??
            firstInteriorFloor?.wallPaintSeparators ??
            publishedInteriorFields.wallPaintSeparators ??
            {},
        floorPaintSeparators:
            interiorPayload?.floorPaintSeparators ??
            firstInteriorFloor?.floorPaintSeparators ??
            publishedInteriorFields.floorPaintSeparators ??
            {},
        costEstimate: interiorPayload
            ? interiorPayload.costEstimate
            : publishedStructure.costEstimate
    };
}

export async function loadAdminManagedProjectForReview(
    metadata: AdminManagedProjectMetadata,
    loadFile?: (
        kind: "structure" | "interior" | "submitted" | "approved" |
            "submitted-structure" | "approved-structure" |
            "submitted-assets" | "approved-assets"
    ) => Promise<unknown>
): Promise<AdminReviewProjectData> {
    if (
        metadata.workflowType !== "admin-managed" ||
        metadata.structuralStatus !== "published" ||
        !Number.isSafeInteger(metadata.publishedStructuralRevision) ||
        (metadata.publishedStructuralRevision ?? 0) < 1
    ) {
        throw new Error("Only a published admin-managed project can be reviewed.");
    }

    const fetchProjectFile = loadFile ?? (async kind => {
        const { projectApi } = await import("./projectApi.ts");
        return projectApi<unknown>(
            `/admin/projects/${encodeURIComponent(metadata.projectId)}/files/${kind}`
        );
    });
    const snapshotType = metadata.reviewSnapshotType ??
        (metadata.projectStatus === "submitted" || metadata.projectStatus === "revision-requested"
            ? "submitted"
            : metadata.projectStatus === "approved"
                ? "approved"
                : "latest-saved");
    const isSubmissionSnapshot =
        snapshotType === "submitted" || snapshotType === "approved";
    const structureKind = isSubmissionSnapshot
        ? `${snapshotType}-structure` as "submitted-structure" | "approved-structure"
        : "structure";
    const structure: unknown = await fetchProjectFile(structureKind);
    if (!isRecord(structure)) {
        throw new Error("Published project JSON is invalid.");
    }
    if (
        structure.projectId !== metadata.projectId ||
        structure.ownerId !== metadata.ownerId ||
        structure.workflowType !== "admin-managed" ||
        structure.structuralStatus !== "published" ||
        !Number.isSafeInteger(structure.structuralRevision) ||
        structure.structuralRevision !== structure.publishedStructuralRevision ||
        (!isSubmissionSnapshot &&
            (structure.structuralRevision !== metadata.publishedStructuralRevision ||
                structure.publishedStructuralRevision !== metadata.publishedStructuralRevision))
    ) {
        throw new Error("The published structure does not match this project's owner, ID, or revision.");
    }
    for (const field of ["corners", "walls", "doors", "windows", "openings"]) {
        if (!Array.isArray(structure[field])) {
            throw new Error(`Published project JSON is missing ${field}.`);
        }
    }
    if (structure.floors !== undefined) {
        if (!Array.isArray(structure.floors) || structure.floors.length === 0) {
            throw new Error("Published project floors are invalid.");
        }
        const floorIds = new Set<string>();
        for (const [index, floorValue] of structure.floors.entries()) {
            if (!isRecord(floorValue)) {
                throw new Error(`Published project floor ${index + 1} is invalid.`);
            }
            const floorId = floorValue.floorId ?? floorValue.id;
            const floorStructure = floorValue.structure;
            if (
                typeof floorId !== "string" ||
                !floorId.trim() ||
                floorIds.has(floorId) ||
                typeof floorValue.name !== "string" ||
                !floorValue.name.trim() ||
                !isRecord(floorStructure)
            ) {
                throw new Error(`Published project floor ${index + 1} is invalid.`);
            }
            floorIds.add(floorId);
            for (const field of ["corners", "walls", "doors", "windows", "openings"]) {
                if (!Array.isArray(floorStructure[field])) {
                    throw new Error(`Published project floor ${index + 1} is missing ${field}.`);
                }
            }
        }
    }

    if (snapshotType === "submitted" && !metadata.submittedSubmissionId) {
        throw new Error("The submitted project snapshot is unavailable.");
    }
    if (snapshotType === "approved" && !metadata.approvedSubmissionId) {
        throw new Error("The approved project snapshot is unavailable.");
    }
    const interiorPayload = await loadInteriorPayload(
        metadata,
        snapshotType === "submitted" || snapshotType === "approved"
            ? snapshotType
            : "interior",
        fetchProjectFile
    );
    const merged = mergeManagedInteriorData(
        structure as AdminReviewProjectData,
        interiorPayload
    );
    if (!isSubmissionSnapshot) {
        return {
            ...merged,
            assetResolutionMode: "live",
            projectStatus: metadata.projectStatus
        };
    }

    let manifestValue: unknown;
    try {
        manifestValue = await fetchProjectFile(`${snapshotType}-assets`);
    } catch (error) {
        const isMissingManifest = error instanceof Error && (
            error.message.includes("does not exist") ||
            (isRecord(error) && error.status === 404)
        );
        if (!isMissingManifest) throw error;
        return {
            ...merged,
            assetResolutionMode: snapshotType,
            projectStatus: metadata.projectStatus
        };
    }
    if (!isSubmissionAssetManifest(manifestValue, metadata.projectId, metadata.ownerId)) {
        throw new Error("The submission asset manifest is invalid.");
    }
    return {
        ...merged,
        submissionAssetManifest: manifestValue,
        assetResolutionMode: snapshotType,
        projectStatus: metadata.projectStatus
    };
}

async function loadInteriorPayload(
    metadata: AdminManagedProjectMetadata,
    kind: "interior" | "submitted" | "approved",
    loadFile: (
        kind: "structure" | "interior" | "submitted" | "approved" |
            "submitted-structure" | "approved-structure" |
            "submitted-assets" | "approved-assets"
    ) => Promise<unknown>
): Promise<AdminManagedInteriorPayload | null> {
    if (kind === "interior" && !metadata.hasInterior) {
        return null;
    }
    let value: unknown;
    try {
        value = await loadFile(kind);
    } catch (error) {
        if (kind === "interior" &&
            error instanceof Error &&
            error.message.includes("does not exist")) {
            return null;
        }
        throw error;
    }
    if (!isRecord(value)) {
        throw new Error("Interior design JSON is invalid.");
    }
    if (
        value.projectId !== undefined &&
        value.projectId !== metadata.projectId
    ) {
        throw new Error("Interior design project ID does not match the selected project.");
    }
    if (
        value.ownerId !== undefined &&
        value.ownerId !== metadata.ownerId
    ) {
        throw new Error("Interior design owner UID does not match the client project.");
    }
    if (
        value.furniture !== undefined &&
        (!Array.isArray(value.furniture) || !value.furniture.every(isSavedFurniture))
    ) {
        throw new Error("Interior design furniture placements are invalid.");
    }
    if (value.floorFinishes !== undefined && !isStringRecord(value.floorFinishes)) {
        throw new Error("Interior design floor finishes are invalid.");
    }
    if (
        value.wallFinishes !== undefined &&
        !isStringRecordOfStringRecords(value.wallFinishes)
    ) {
        throw new Error("Interior design wall finishes are invalid.");
    }
    if (
        value.wallPaintSeparators !== undefined &&
        !isWallPaintSeparatorMap(value.wallPaintSeparators)
    ) {
        throw new Error("Interior design wall paint separators are invalid.");
    }
    if (
        value.floorPaintSeparators !== undefined &&
        !isWallPaintSeparatorMap(value.floorPaintSeparators)
    ) {
        throw new Error("Interior design floor separators are invalid.");
    }
    if (value.floors !== undefined && (
        !Array.isArray(value.floors) ||
        !value.floors.every(floor =>
            isRecord(floor) &&
            typeof floor.floorId === "string" &&
            floor.floorId.trim() !== "" &&
            (floor.furniture === undefined ||
                Array.isArray(floor.furniture) &&
                floor.furniture.every(isSavedFurniture)) &&
            (floor.floorFinishes === undefined ||
                isStringRecord(floor.floorFinishes)) &&
            (floor.wallFinishes === undefined ||
                isStringRecordOfStringRecords(floor.wallFinishes)) &&
            (floor.wallPaintSeparators === undefined ||
                isWallPaintSeparatorMap(floor.wallPaintSeparators)) &&
            (floor.floorPaintSeparators === undefined ||
                isWallPaintSeparatorMap(floor.floorPaintSeparators))
        )
    )) {
        throw new Error("Interior design floor data is invalid.");
    }
    if (
        value.costEstimate !== undefined &&
        !isSavedCostEstimate(value.costEstimate)
    ) {
        throw new Error("Interior design cost estimate is invalid.");
    }

    return value as AdminManagedInteriorPayload;
}

function isSavedCostEstimate(value: unknown): boolean {
    if (
        !isRecord(value) ||
        !Array.isArray(value.items) ||
        !Number.isFinite(value.subtotal) ||
        !Number.isFinite(value.total)
    ) {
        return false;
    }

    return value.items.every(item =>
        isRecord(item) &&
        ["furniture", "flooring", "wallFinish", "doors", "windows"].includes(
            String(item.category)
        ) &&
        typeof item.name === "string" &&
        Number.isFinite(item.quantity) &&
        typeof item.unit === "string" &&
        Number.isFinite(item.rate) &&
        Number.isFinite(item.subtotal)
    );
}

function isSavedFurniture(value: unknown): boolean {
    if (!isRecord(value)) return false;
    return (
        typeof value.id === "string" &&
        typeof value.assetId === "string" &&
        isPoint(value.position) &&
        isPoint(value.modelOffset) &&
        Number.isFinite(value.rotationY) &&
        Number.isFinite(value.width) &&
        Number.isFinite(value.depth) &&
        Number.isFinite(value.height)
    );
}

function isPoint(value: unknown): boolean {
    return (
        isRecord(value) &&
        Number.isFinite(value.x) &&
        Number.isFinite(value.y) &&
        Number.isFinite(value.z)
    );
}

function isStringRecord(value: unknown): value is Record<string, string> {
    return Boolean(
        isRecord(value) &&
        Object.values(value).every(item => typeof item === "string")
    );
}

function isStringRecordOfStringRecords(
    value: unknown
): value is Record<string, Record<string, string>> {
    return Boolean(
        isRecord(value) &&
        Object.values(value).every(isStringRecord)
    );
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value && typeof value === "object" && !Array.isArray(value));
}
