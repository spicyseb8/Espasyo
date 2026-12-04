import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import type { Asset } from "@/components/project-loader/engine/assets/Asset";
import type { ManagedStructure } from "./structureTypes";
import type { AdminStructuralTool, BuildCategory } from "./Admintooldock";
import AdminAssetSection from "./AdminAssetSection";
import "./AdminBuildPanel.css";

const OPENING_ASSETS: Asset[] = [
    {
        id: "opening-rectangle",
        name: "Rectangle Opening",
        thumbnail: "/images/RectangleOpeningPreview.jpg",
        model: "",
        type: "opening",
        price: 0,
        openingShape: "rectangle"
    },
    {
        id: "opening-arch",
        name: "Arch Opening",
        thumbnail: "/images/ArcOpeningPreview.jpg",
        model: "",
        type: "opening",
        price: 0,
        openingShape: "arch"
    }
];

const CATEGORY_TITLES: Record<BuildCategory, string> = {
    openings: "Openings",
    doors: "Doors",
    windows: "Windows"
};

interface AdminBuildPanelProps {
    category: BuildCategory;
    structure: ManagedStructure;
    readOnly: boolean;
    doors: Asset[];
    windows: Asset[];
    loading: boolean;
    loadError: string;
    selectedAsset: Asset | null;
    tool: AdminStructuralTool;
    placementWidth: number;
    placementHeight: number;
    onSelectAsset: (asset: Asset) => void;
    onActivateAsset: (asset: Asset) => void;
    onPlacementWidthChange: (value: number) => void;
    onPlacementHeightChange: (value: number) => void;
    onOpeningWidthChange: (value: number) => void;
    onOpeningHeightChange: (value: number) => void;
    onArchRiseChange: (value: number) => void;
}

function assetTool(asset: Asset): AdminStructuralTool | null {
    if (asset.type === "door" || asset.type === "window" || asset.type === "opening") {
        return asset.type;
    }
    return null;
}

export default function AdminBuildPanel({
    category,
    structure,
    readOnly,
    doors,
    windows,
    loading,
    loadError,
    selectedAsset,
    tool,
    placementWidth,
    placementHeight,
    onSelectAsset,
    onActivateAsset,
    onPlacementWidthChange,
    onPlacementHeightChange,
    onOpeningWidthChange,
    onOpeningHeightChange,
    onArchRiseChange
}: AdminBuildPanelProps) {
    const [query, setQuery] = useState("");
    const normalizedQuery = query.trim().toLocaleLowerCase();
    const title = CATEGORY_TITLES[category];
    const lowerTitle = title.toLocaleLowerCase();
    const catalogWaiting = loading && category !== "openings";

    const assets = category === "openings" ? OPENING_ASSETS : category === "doors" ? doors : windows;
    const visibleAssets = useMemo(
        () => normalizedQuery
            ? assets.filter(asset => asset.name.toLocaleLowerCase().includes(normalizedQuery))
            : assets,
        [assets, normalizedQuery]
    );

    const placementDisabled = !structure.layoutConfirmed || selectedAsset === null;
    const disabledReason = !structure.layoutConfirmed
        ? "Confirm the floor plan before placing doors, windows, or openings."
        : "Move over a wall in the scene, then click to place the selected asset.";

    return (
        <div
            className="admin-build-panel"
            aria-disabled={readOnly}
            style={readOnly ? { pointerEvents: "none", opacity: 0.6 } : undefined}
        >
            {!structure.layoutConfirmed && (
                <p className="admin-build-lock-notice">
                    Confirm the floor plan before placing doors, windows, or openings.
                </p>
            )}
            <label className="admin-build-search">
                <Search size={14} aria-hidden="true" />
                <input
                    type="search"
                    placeholder={`Search ${lowerTitle}`}
                    value={query}
                    onChange={event => setQuery(event.target.value)}
                    aria-label={`Search ${lowerTitle}`}
                />
            </label>
            {catalogWaiting && (
                <p className="admin-build-catalog-status" role="status">
                    Loading {lowerTitle}...
                </p>
            )}
            {loadError && category !== "openings" && (
                <p className="admin-build-catalog-error" role="alert">{loadError}</p>
            )}
            {!catalogWaiting && visibleAssets.length === 0 ? (
                <p className="admin-build-empty">
                    {normalizedQuery ? `No ${lowerTitle} match "${query.trim()}".` : `No ${lowerTitle} yet.`}
                </p>
            ) : (
                <div className="admin-build-sections">
                    <AdminAssetSection
                        key={category}
                        title={title}
                        assets={visibleAssets}
                        selectedAsset={selectedAsset}
                        defaultOpen
                        forceOpen
                        statusMessage={catalogWaiting ? "Loading catalog..." : undefined}
                        placementDisabled={placementDisabled}
                        isPlacementActive={selectedAsset !== null && tool === assetTool(selectedAsset)}
                        placementWidth={placementWidth}
                        placementHeight={placementHeight}
                        openingWidth={structure.openingWidth}
                        openingHeight={structure.openingHeight}
                        archRise={structure.archRise}
                        onSelectAsset={onSelectAsset}
                        onActivatePlacement={() => {
                            if (selectedAsset) onActivateAsset(selectedAsset);
                        }}
                        onPlacementWidthChange={onPlacementWidthChange}
                        onPlacementHeightChange={onPlacementHeightChange}
                        onOpeningWidthChange={onOpeningWidthChange}
                        onOpeningHeightChange={onOpeningHeightChange}
                        onArchRiseChange={onArchRiseChange}
                        disabledReason={disabledReason}
                    />
                </div>
            )}
        </div>
    );
}