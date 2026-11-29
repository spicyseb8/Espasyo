
import { useEffect } from "react";

import {
    DefaultLoadingManager
} from "three";

import {
    useGLTF
} from "@react-three/drei";

import {
    findAsset
} from "../assets/AssetLibrary";
import { BuildTool } from "../context/BuildTool";
import { resolveStorageAssetURL } from "../lib/assetLibraryCache";
import {
    resolveProjectAsset,
    type ProjectAssetResolutionMode,
    type SubmissionAssetEntry,
    type SubmissionAssetLookup
} from "../../../shared/submissionAssetManifest";
import type { ClientProjectAssetResolution } from "./ProjectAssetResolutionContext";

import {
    getFurnitureAssets
} from "./furniture/FirebaseFurnitureLibrary";

import {
    getDoorWindowAssets
} from "./build/FirebaseDoorWindowLibrary";

import {
    getFloorMaterials,
    preloadFloorTexture,
    LOCAL_DEFAULT_FLOOR_TEXTURE,
    type FloorMaterial
} from "./materials/floors";

import {
    getWallMaterials,
    preloadWallTexture
} from "./materials/walls";

import type {
    Asset
} from "../assets/Asset";

import type {
    Material
} from "./materials/MaterialTypes";
import { isFloorPattern } from "../../../shared/flooring/patterns";

//==================================================
// CONFIGURATION
//==================================================

const MODEL_BATCH_SIZE = 2;
const TEXTURE_BATCH_SIZE = 4;
const BATCH_TIMEOUT_MS = 45_000;
const BATCH_GAP_MS = 50;

//==================================================
// HELPERS
//==================================================

function uniqueUrls(
    values: unknown[]
): string[] {

    return [
        ...new Set(
            values.filter(
                (value): value is string =>
                    typeof value === "string" &&
                    value.trim() !== ""
            ).map(
                value => value.trim()
            )
        )
    ];
}

function getSettledValue<T>(
    result: PromiseSettledResult<T>,
    fallback: T,
    label: string
): T {

    if (result.status === "fulfilled") {
        return result.value;
    }

    console.error(
        `Failed to load ${label}:`,
        result.reason
    );

    return fallback;
}

function asRecord(
    value: unknown
): Record<string, unknown> | null {

    if (
        typeof value !== "object" ||
        value === null ||
        Array.isArray(value)
    ) {
        return null;
    }

    return value as Record<string, unknown>;
}

function splitIntoBatches<T>(
    items: T[],
    batchSize: number
): T[][] {

    const batches: T[][] = [];

    for (
        let i = 0;
        i < items.length;
        i += batchSize
    ) {

        batches.push(
            items.slice(
                i,
                i + batchSize
            )
        );
    }

    return batches;
}

// Give the browser time to process pending rendering
// and animation frames between batches.
function yieldToBrowser(): Promise<void> {

    return new Promise(resolve => {

        window.setTimeout(
            resolve,
            BATCH_GAP_MS
        );
    });
}

//==================================================
// PROJECT ASSET IDS
//==================================================

function getProjectAssetIds(
    projectData: unknown
): string[] {

    const project =
        asRecord(projectData);

    if (!project) {
        return [];
    }

    const ids =
        new Set<string>();

    const projectLayers = [project];
    if (Array.isArray(project.floors)) {
        for (const value of project.floors) {
            const floor = asRecord(value);
            if (!floor) continue;
            projectLayers.push(floor);
            const structure = asRecord(floor.structure);
            if (structure) projectLayers.push(structure);
        }
    }

    function collectItems(
        value: unknown
    ) {

        if (!Array.isArray(value)) {
            return;
        }

        for (const item of value) {

            const record =
                asRecord(item);

            const assetId =
                record?.assetId;

            if (
                typeof assetId === "string" &&
                assetId.trim() !== ""
            ) {

                ids.add(
                    assetId.trim()
                );
            }
        }
    }

    for (const layer of projectLayers) {
        collectItems(layer.furniture);
        collectItems(layer.doors);
        collectItems(layer.windows);
    }

    return [...ids];
}

//==================================================
// PROJECT MATERIAL IDS
//==================================================

function getProjectMaterialIds(
    projectData: unknown,
    field: "floorFinishes" | "wallFinishes"
): string[] {

    const project =
        asRecord(projectData);

    if (!project) {
        return [];
    }

    const result =
        new Set<string>();

    const projectLayers = [project];
    if (Array.isArray(project.floors)) {
        for (const value of project.floors) {
            const floor = asRecord(value);
            if (!floor) continue;
            projectLayers.push(floor);
            const structure = asRecord(floor.structure);
            if (structure) projectLayers.push(structure);
        }
    }

    function collect(
        value: unknown
    ) {

        if (typeof value === "string") {

            const text =
                value.trim();

            if (text !== "") {
                result.add(text);
            }

            return;
        }

        if (Array.isArray(value)) {

            for (const item of value) {
                collect(item);
            }

            return;
        }

        const record =
            asRecord(value);

        if (record) {

            for (
                const item of Object.values(record)
            ) {
                collect(item);
            }
        }
    }

    for (const layer of projectLayers) {
        collect(layer[field]);
    }

    return [...result];
}

//==================================================
// WAIT FOR A SMALL BATCH OF FILE REQUESTS
//==================================================
//
// useGLTF.preload() and useTexture.preload() do not
// return promises for their loaded resources.
//
// This tracks LoadingManager itemStart/itemEnd events
// for the requested URLs. It does not access
// itemsLoaded or itemsTotal.
//
// Note:
// itemEnd means the file request ended; GLTF parsing
// can continue briefly afterwards.
//==================================================

function loadTrackedBatch(
    urls: string[],
    startLoading: () => void,
    label: string
): Promise<void> {

    if (urls.length === 0) {
        return Promise.resolve();
    }

    return new Promise(resolve => {

        const manager =
            DefaultLoadingManager;

        const targetUrls =
            new Set(urls);

        const startedUrls =
            new Set<string>();

        const endedUrls =
            new Set<string>();

        const originalItemStart =
            manager.itemStart;

        const originalItemEnd =
            manager.itemEnd;

        let settled = false;

        let timeoutId:
            number | undefined;

        let installedItemStart:
            typeof manager.itemStart;

        let installedItemEnd:
            typeof manager.itemEnd;

        function restoreManager() {

            if (
                timeoutId !== undefined
            ) {

                window.clearTimeout(
                    timeoutId
                );

                timeoutId = undefined;
            }

            // Do not overwrite a handler installed by
            // another part of the app while this runs.
            if (
                manager.itemStart ===
                installedItemStart
            ) {

                manager.itemStart =
                    originalItemStart;
            }

            if (
                manager.itemEnd ===
                installedItemEnd
            ) {

                manager.itemEnd =
                    originalItemEnd;
            }
        }

        function finish(
            timedOut = false
        ) {

            if (settled) {
                return;
            }

            settled = true;

            restoreManager();

            if (timedOut) {

                console.warn(
                    `Timed out waiting for ${label} batch. Continuing.`
                );
            }

            resolve();
        }

        function checkFinished() {

            if (startedUrls.size === 0) {
                return;
            }

            const everyStartedRequestEnded =
                [...startedUrls].every(
                    url => endedUrls.has(url)
                );

            if (everyStartedRequestEnded) {
                finish();
            }
        }

        installedItemStart = function (
            url: string
        ) {

            if (
                targetUrls.has(url)
            ) {

                startedUrls.add(url);
            }

            originalItemStart.call(
                manager,
                url
            );
        };

        installedItemEnd = function (
            url: string
        ) {

            // Let Three.js update its own loading
            // state before checking our batch.
            originalItemEnd.call(
                manager,
                url
            );

            if (
                targetUrls.has(url) &&
                startedUrls.has(url)
            ) {

                endedUrls.add(url);

                checkFinished();
            }
        };

        manager.itemStart =
            installedItemStart;

        manager.itemEnd =
            installedItemEnd;

        timeoutId =
            window.setTimeout(
                () => finish(true),
                BATCH_TIMEOUT_MS
            );

        try {

            startLoading();

        } catch (error) {

            console.error(
                `Failed to start ${label} batch:`,
                error
            );

            finish();

            return;
        }

        // LoadingManager requests generally start
        // synchronously. If none started, these assets
        // may already be cached.
        if (startedUrls.size === 0) {

            finish();

            return;
        }

        checkFinished();
    });
}

//==================================================
// FIREBASE CATALOGS
//==================================================

let startupCatalogPromise:
    Promise<void> | null = null;

async function loadCatalogs(): Promise<void> {

    const [
        furnitureResult,
        doorWindowResult,
        floorResult,
        wallResult
    ] = await Promise.allSettled([

        getFurnitureAssets(),
        getDoorWindowAssets(),
        getFloorMaterials(),
        getWallMaterials()

    ]);

    getSettledValue(
        furnitureResult,
        [] as Asset[],
        "furniture catalog"
    );

    getSettledValue(
        doorWindowResult,
        [] as Asset[],
        "door/window catalog"
    );

    getSettledValue(
        floorResult,
        [] as Awaited<
            ReturnType<typeof getFloorMaterials>
        >,
        "floor catalog"
    );

    getSettledValue(
        wallResult,
        [] as Material[],
        "wall catalog"
    );
}

//==================================================
// APP STARTUP
//==================================================
//
// Load only Firebase catalog information here.
// Do not load every 3D model at app startup.
//==================================================

export function preloadFirebaseAssetsOnStartup():
    Promise<void> {

    if (startupCatalogPromise) {
        return startupCatalogPromise;
    }

    startupCatalogPromise =
        loadCatalogs().catch(
            error => {

                console.error(
                    "Failed to initialize Firebase asset catalogs:",
                    error
                );

                startupCatalogPromise = null;
            }
        );

    return startupCatalogPromise;
}

//==================================================
// PRELOAD PROJECT MODELS IN BATCHES
//==================================================

async function preloadProjectModels(
    modelUrls: string[]
): Promise<void> {

    const batches =
        splitIntoBatches(
            modelUrls,
            MODEL_BATCH_SIZE
        );

    for (
        let i = 0;
        i < batches.length;
        i++
    ) {

        const batch =
            batches[i];

        console.info(
            `Loading model batch ${i + 1}/${batches.length}`,
            batch
        );

        await loadTrackedBatch(
            batch,

            () => {

                for (const url of batch) {

                    useGLTF.preload(
                        url,
                        true,
                        true
                    );
                }
            },

            `model batch ${i + 1}`
        );

        // Yield before initiating another batch.
        if (i < batches.length - 1) {

            await yieldToBrowser();
        }
    }
}

//==================================================
// PRELOAD WALL TEXTURES IN BATCHES
//==================================================

async function preloadWallTextures(
    urls: string[]
): Promise<void> {

    const batches =
        splitIntoBatches(
            urls,
            TEXTURE_BATCH_SIZE
        );

    for (
        let i = 0;
        i < batches.length;
        i++
    ) {

        const batch =
            batches[i];

        const results = await Promise.allSettled(
            batch.map(url => preloadWallTexture(url))
        );

        results.forEach((result, index) => {
            if (result.status === "rejected") {
                console.error(
                    "Failed to preload wall texture:",
                    batch[index],
                    result.reason
                );
            }
        });

        if (i < batches.length - 1) {
            await yieldToBrowser();
        }
    }
}

//==================================================
// PRELOAD FLOOR TEXTURES IN BATCHES
//==================================================

async function preloadFloorTextures(
    urls: string[]
): Promise<void> {

    const batches =
        splitIntoBatches(
            urls,
            TEXTURE_BATCH_SIZE
        );

    for (
        let i = 0;
        i < batches.length;
        i++
    ) {

        const batch =
            batches[i];

        await Promise.allSettled(
            batch.map(
                url => preloadFloorTexture(url)
            )
        );

        if (i < batches.length - 1) {
            await yieldToBrowser();
        }
    }
}

//==================================================
// PRELOAD ASSETS FOR ONE PROJECT
//==================================================

async function snapshotFileUrl(
    asset: SubmissionAssetEntry,
    pathField: string,
    urlField: string
): Promise<string | undefined> {
    const directUrl = asset[urlField];
    if (typeof directUrl === "string" && /^https?:\/\//i.test(directUrl)) {
        return directUrl;
    }
    const path = asset[pathField] ??
        asset.snapshotStoragePaths?.[pathField];
    if (typeof path !== "string" || !path.trim()) return undefined;
    try {
        return await resolveStorageAssetURL(path);
    } catch (error) {
        console.error("Failed to resolve copied submission asset file:", asset.assetId, path, error);
        return undefined;
    }
}

async function buildSnapshotModelAsset(
    entry: SubmissionAssetEntry
): Promise<Asset | null> {
    const category = String(entry.category ?? "").trim().toLowerCase();
    const assetType = String(entry.asset_type ?? "").trim().toLowerCase();
    const type = category === "door" || category === "doors"
        ? BuildTool.Door
        : category === "window" || category === "windows"
            ? BuildTool.Window
            : assetType === "furniture"
                ? BuildTool.Furniture
                : null;
    if (!type) return null;

    const [model, thumbnail] = await Promise.all([
        snapshotFileUrl(entry, "model_path", "model_url"),
        snapshotFileUrl(entry, "thumbnail_path", "thumbnail_url")
    ]);
    const numeric = (value: unknown) =>
        typeof value === "number" && Number.isFinite(value) ? value : undefined;
    return {
        id: entry.assetId,
        name: typeof entry.name === "string" ? entry.name : entry.assetId,
        thumbnail: thumbnail ?? "",
        model: model ?? "",
        type,
        price: numeric(entry.price),
        rotationOffsetY: numeric(entry.rotation_offset_y) ??
            (type === BuildTool.Furniture ? 0 : Math.PI / 2),
        depthOffset: numeric(entry.depth_offset),
        scale: numeric(entry.scale) ??
            (type === BuildTool.Window ? 0.6 : 1),
        placementSurfaces: Array.isArray(entry.placement_surfaces)
            ? entry.placement_surfaces.filter((value): value is "floor" | "wall" | "furniture" =>
                value === "floor" || value === "wall" || value === "furniture")
            : typeof entry.placement_surface === "string"
                ? [entry.placement_surface as "floor" | "wall" | "furniture"]
                : undefined,
        snapTargets: Array.isArray(entry.snap_targets)
            ? entry.snap_targets.filter((value): value is "wall" | "furniture" =>
                value === "wall" || value === "furniture")
            : typeof entry.snap_target === "string"
                ? [entry.snap_target as "wall" | "furniture"]
                : undefined
    };
}

async function buildSnapshotMaterial(
    entry: SubmissionAssetEntry,
    kind: "floor" | "wall"
): Promise<FloorMaterial | Material | null> {
    const assetType = String(entry.asset_type ?? "").trim().toLowerCase();
    if (
        kind === "floor" && assetType !== "floor" ||
        kind === "wall" && assetType !== "wall" && entry.shareWithWalls !== true
    ) {
        return null;
    }
    const texture = await snapshotFileUrl(
        entry,
        "base_color_path",
        "base_color_url"
    ) ?? await snapshotFileUrl(entry, "diffuse_path", "diffuse_url");
    const thumbnail = await snapshotFileUrl(entry, "thumbnail_path", "thumbnail_url");
    const length = typeof entry.length === "number" && entry.length > 0
        ? entry.length
        : undefined;
    const width = typeof entry.width === "number" && entry.width > 0
        ? entry.width
        : undefined;
    const pricePerPiece = typeof entry.pricePerPiece === "number"
        ? entry.pricePerPiece
        : undefined;
    const price = typeof entry.price === "number" ? entry.price : 0;
    const pricePerSquareMeter = pricePerPiece !== undefined && length && width
        ? pricePerPiece / (length * width)
        : price;
    const floorPattern = isFloorPattern(entry.floorPattern)
        ? entry.floorPattern
        : undefined;
    const material: FloorMaterial = {
        id: entry.assetId,
        name: typeof entry.name === "string" ? entry.name : entry.assetId,
        category: kind === "floor" ? "flooring" : "wallFinish",
        sourceCategory: typeof entry.category === "string" ? entry.category : undefined,
        pricePerSquareMeter,
        pricePerPiece,
        priceConfigured: typeof entry.price === "number" || pricePerPiece !== undefined,
        length,
        width,
        floorMaterialMode: entry.floorMaterialMode === "single-tile" && floorPattern
            ? "single-tile"
            : undefined,
        floorPattern,
        thumbnail,
        texture,
        color: typeof entry.color === "string" ? entry.color : undefined,
        roughness: typeof entry.roughness === "number" ? entry.roughness : undefined,
        metalness: typeof entry.metalness === "number" ? entry.metalness : undefined,
        ...(kind === "wall" && String(entry.category ?? "").toLowerCase() === "paint"
            ? { pricePerLiter: price }
            : {})
    };
    return material;
}

export async function preloadProjectAssets(
    projectData: unknown,
    options: {
        mode?: ProjectAssetResolutionMode;
        manifest?: SubmissionAssetLookup | null;
    } = {}
): Promise<ClientProjectAssetResolution> {
    const mode = options.mode ?? "live";
    const manifest = options.manifest ?? null;

    // Load shared asset catalog data first.
    await preloadFirebaseAssetsOnStartup();

    const [
        furnitureResult,
        doorWindowResult,
        floorResult,
        wallResult
    ] = await Promise.allSettled([

        getFurnitureAssets(),
        getDoorWindowAssets(),
        getFloorMaterials(),
        getWallMaterials()

    ]);

    const furnitureAssets =
        getSettledValue(
            furnitureResult,
            [] as Asset[],
            "furniture catalog"
        );

    const doorWindowAssets =
        getSettledValue(
            doorWindowResult,
            [] as Asset[],
            "door/window catalog"
        );

    const floorMaterials =
        getSettledValue(
            floorResult,
            [] as Awaited<
                ReturnType<typeof getFloorMaterials>
            >,
            "floor catalog"
        );

    const wallMaterials =
        getSettledValue(
            wallResult,
            [] as Material[],
            "wall catalog"
        );

    //==================================================
    // IDENTIFY PROJECT MODELS
    //==================================================

    const assetById =
        new Map<string, Asset>();

    for (const asset of [
        ...furnitureAssets,
        ...doorWindowAssets
    ]) {

        assetById.set(
            asset.id,
            asset
        );
    }

    const projectAssetIds =
        getProjectAssetIds(projectData);

    const requiredAssets:
        Asset[] = [];
    const modelAssets = new Map<string, Asset>();
    const snapshotEntries = new Map(
        (manifest?.assets ?? []).map(asset => [asset.assetId, asset])
    );

    for (const assetId of projectAssetIds) {
        const catalogAsset = assetById.get(assetId) ?? findAsset(assetId);
        const resolved = resolveProjectAsset(assetId, mode, manifest, catalogAsset);
        const asset = resolved.source === "snapshot"
            ? await buildSnapshotModelAsset(resolved.asset)
            : resolved.source === "catalog"
                ? resolved.asset
                : undefined;
        if (!asset) {
            console.warn("Project asset no longer available:", assetId);
            continue;
        }
        modelAssets.set(assetId, asset);

        if (
            typeof asset.model !== "string" ||
            asset.model.trim() === ""
        ) {
            console.warn("Project snapshot asset has no usable model:", assetId);
            continue;
        }

        requiredAssets.push(asset);
    }

    const modelUrls =
        uniqueUrls(
            requiredAssets.map(
                asset => asset.model
            )
        );

    //==================================================
    // IDENTIFY PROJECT MATERIALS
    //==================================================

    const floorIds =
        new Set(
            getProjectMaterialIds(
                projectData,
                "floorFinishes"
            )
        );

    const wallIds =
        new Set(
            getProjectMaterialIds(
                projectData,
                "wallFinishes"
            )
        );

    const selectedFloorMaterials =
        await Promise.all([...floorIds].map(async id => {
            const catalogMaterial = floorMaterials.find(material => material.id === id);
            const resolved = resolveProjectAsset(id, mode, manifest, catalogMaterial);
            if (resolved.source === "snapshot") {
                const material = await buildSnapshotMaterial(resolved.asset, "floor");
                if (!material || (!material.texture && !material.color)) {
                    console.warn("Project floor finish no longer available:", id);
                    return null;
                }
                return material as FloorMaterial;
            }
            if (resolved.source === "catalog") return resolved.asset;
            console.warn("Project floor finish no longer available:", id);
            return null;
        }));

    const selectedWallMaterials =
        await Promise.all([...wallIds].map(async id => {
            const catalogMaterial = wallMaterials.find(material => material.id === id);
            const resolved = resolveProjectAsset(id, mode, manifest, catalogMaterial);
            if (resolved.source === "snapshot") {
                const material = await buildSnapshotMaterial(resolved.asset, "wall");
                if (!material || (!material.texture && !material.color)) {
                    console.warn("Project wall finish no longer available:", id);
                    return null;
                }
                return material as Material;
            }
            if (resolved.source === "catalog") return resolved.asset;
            console.warn("Project wall finish no longer available:", id);
            return null;
        }));
    const resolvedFloorMaterials = selectedFloorMaterials.filter(
        (material): material is FloorMaterial => material !== null
    );
    const resolvedWallMaterials = selectedWallMaterials.filter(
        (material): material is Material => material !== null
    );
    const floorMaterialOverrides = new Map<string, FloorMaterial>();
    const wallMaterialOverrides = new Map<string, Material>();
    for (const material of resolvedFloorMaterials) {
        if (snapshotEntries.has(material.id)) floorMaterialOverrides.set(material.id, material);
    }
    for (const material of resolvedWallMaterials) {
        if (snapshotEntries.has(material.id)) wallMaterialOverrides.set(material.id, material);
    }

    const floorTextureUrls =
        uniqueUrls([

            LOCAL_DEFAULT_FLOOR_TEXTURE,

            ...resolvedFloorMaterials.map(
                material => material.texture
            )

        ]);

    const wallTextureUrls =
        uniqueUrls(
            resolvedWallMaterials.map(
                material => material.texture
            )
        );

    //==================================================
    // LOAD ASSETS IN SMALL GROUPS
    //==================================================

    await Promise.all([

        preloadProjectModels(
            modelUrls
        ),

        preloadFloorTextures(
            floorTextureUrls
        ),

        preloadWallTextures(
            wallTextureUrls
        )

    ]);

    console.info(
        "Espasyo: project asset preloading finished.",
        {
            projectModels:
                modelUrls.length,

            modelBatchSize:
                MODEL_BATCH_SIZE,

            floorTextures:
                floorTextureUrls.length,

            wallTextures:
                wallTextureUrls.length,

            floorMaterialMatches:
                resolvedFloorMaterials.length,

            wallMaterialMatches:
                resolvedWallMaterials.length
        }
    );

    return {
        mode,
        manifest,
        modelAssets,
        floorMaterials: floorMaterialOverrides,
        wallMaterials: wallMaterialOverrides
    };
}

//==================================================
// APP STARTUP COMPONENT
//==================================================

export default function AssetPreloader() {

    useEffect(() => {

        // Fetch catalog data without blocking app startup
        // on all models in the library.
        void preloadFirebaseAssetsOnStartup();

    }, []);

    return null;
}
