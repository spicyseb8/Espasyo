import { useEffect, useMemo, useState } from "react";
import "./FurniturePanel.css";
import {
    Grid2X2,
} from "lucide-react";
import { Search, Star, X } from "lucide-react";
import AssetCard from "./AssetCard";
import type { Asset } from "../../../assets/Asset";
import useEditor from "../../../context/editor/useEditor";
import { BuildTool } from "../../../context/BuildTool";
import { getFurnitureAssets } from "../../../engine/furniture/FirebaseFurnitureLibrary";
import {
    FURNITURE_CATEGORY_SECTIONS,
} from "../../../engine/furniture/FurnitureCategory";
import { getFurnitureCategoryIconKeys } from "../../../engine/furniture/categoryIcons";
import { useAssetFavorites } from "../../../context/useAssetFavorites";
import { getCategoryIcon } from "../../../../../shared/categoryIcons";
import {
    buildFurnitureSidebarCategories,
    matchesFurnitureCategory,
} from "../../../../../shared/furnitureCategoryList";
import { normalizeAssetCategoryKey } from "../../../../../shared/assetCategories";

function filterFurniture(
    assets: Asset[],
    query: string
): Asset[] {
    const q = query.trim().toLowerCase();

    if (!q) {
        return assets;
    }

    return assets.filter(
        asset => asset.name.toLowerCase().includes(q)
    );
}

interface Props {
    onClose: () => void;
}

export default function FurniturePanel({ onClose }: Props) {
    const { state, dispatch } = useEditor();
    const { favorites } = useAssetFavorites();
    const [furnitureAssets, setFurnitureAssets] = useState<Asset[]>([]);
    const [categoryIconKeys, setCategoryIconKeys] =
        useState<ReadonlyMap<string, string>>(new Map());
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [searchQuery, setSearchQuery] = useState("");
    const [activeCategory, setActiveCategory] = useState("all");

    useEffect(() => {
        let cancelled = false;

        getFurnitureAssets()
            .then(assets => {
                if (cancelled) {
                    return;
                }

                setFurnitureAssets(assets);
            })
            .catch(error => {
                console.error("Failed to load Firebase furniture:", error);

                if (!cancelled) {
                    setLoadError("Unable to load furniture. Please try again.");
                }
            })
            .finally(() => {
                if (!cancelled) {
                    setLoading(false);
                }
            });

        return () => {
            cancelled = true;
        };
    }, []);

    useEffect(() => {
        let cancelled = false;

        getFurnitureCategoryIconKeys()
            .then((icons) => {
                if (!cancelled) setCategoryIconKeys(icons);
            })
            .catch((error: unknown) => {
                console.error("Failed to load furniture category icons:", error);
            });

        return () => {
            cancelled = true;
        };
    }, []);

    const furnitureCategories = useMemo(
        () => buildFurnitureSidebarCategories(
            furnitureAssets.map((asset) => asset.furnitureCategory),
            FURNITURE_CATEGORY_SECTIONS,
            categoryIconKeys
        ),
        [categoryIconKeys, furnitureAssets]
    );

    const visibleFurniture = useMemo(
        () => filterFurniture(
            furnitureAssets.filter(asset => {
                if (
                    activeCategory === "favorites" &&
                    !favorites.furniture.includes(asset.id)
                ) {
                    return false;
                }

                return activeCategory === "all" ||
                    activeCategory === "favorites" ||
                matchesFurnitureCategory(
                    asset.furnitureCategory,
                    activeCategory
                );
            }),
            searchQuery
        ),
        [activeCategory, favorites.furniture, furnitureAssets, searchQuery]
    );

    const hasResults = visibleFurniture.length > 0;
    const canApply = state.selectedAsset?.type === BuildTool.Furniture;

    const activeCategoryTitle =
        activeCategory === "all"
            ? "All furniture"
            : activeCategory === "favorites"
                ? "Favorites"
                : furnitureCategories.find(
                    section => section.category === activeCategory
                )?.title ?? "Furniture";

    const emptyMessage =
        activeCategory === "favorites" && !searchQuery.trim()
            ? "No favorites yet. Tap the star on a piece to save it here."
            : "No furniture found. Try a different search or category.";

    return (
        <div className="furniture-panel">
            <nav className="furniture-category-nav" aria-label="Furniture categories">
                <button
                    type="button"
                    className={`furniture-category-button${activeCategory === "all" ? " active" : ""}`}
                    aria-label="All furniture"
                    title="All furniture"
                    aria-pressed={activeCategory === "all"}
                    onClick={() => setActiveCategory("all")}
                >
                    <Grid2X2 size={16} aria-hidden="true" />
                    <span className="furniture-category-label">All</span>
                </button>
                <button
                    type="button"
                    className={`furniture-category-button${activeCategory === "favorites" ? " active" : ""}`}
                    aria-label="Favorite furniture"
                    title="Favorites"
                    aria-pressed={activeCategory === "favorites"}
                    onClick={() => setActiveCategory("favorites")}
                >
                    <Star size={16} aria-hidden="true" />
                    <span className="furniture-category-label">Favorites</span>
                </button>
                {furnitureCategories.map(section => {
                    const Icon = getCategoryIcon(section.category, section.iconKey);
                    return (
                        <button
                            key={section.category}
                            type="button"
                            className={`furniture-category-button${activeCategory === section.category ? " active" : ""}`}
                            aria-label={section.title}
                            title={section.title}
                            aria-pressed={activeCategory === section.category}
                            onClick={() => setActiveCategory(section.category)}
                        >
                            <Icon size={16} aria-hidden="true" />
                            <span className="furniture-category-label">{section.title}</span>
                        </button>
                    );
                })}
            </nav>

            <div className="furniture-panel-main">
                <div className="furniture-panel-search">
                    <Search
                        size={15}
                        className="furniture-panel-search-icon"
                        aria-hidden="true"
                    />
                    <input
                        type="text"
                        placeholder="Search furniture"
                        value={searchQuery}
                        onChange={e => setSearchQuery(e.target.value)}
                        aria-label="Search furniture"
                    />
                    {searchQuery && (
                        <button
                            type="button"
                            className="furniture-panel-search-clear"
                            aria-label="Clear search"
                            title="Clear search"
                            onClick={() => setSearchQuery("")}
                        >
                            <X size={14} aria-hidden="true" />
                        </button>
                    )}
                </div>

                {!loading && !loadError && (
                    <div className="furniture-panel-status" aria-live="polite">
                        <strong>{activeCategoryTitle}</strong>
                        <span>
                            {visibleFurniture.length}{" "}
                            {visibleFurniture.length === 1 ? "item" : "items"}
                        </span>
                    </div>
                )}

                {loading && (
                    <p className="asset-empty furniture-panel-empty">
                        Loading furniture...
                    </p>
                )}

                {!loading && loadError && (
                    <p className="asset-empty furniture-panel-empty">
                        {loadError}
                    </p>
                )}

                {!loading && !loadError && hasResults && (
                    <div className="furniture-panel-grid">
                        <div className="furniture-panel-grid-inner">
                            {visibleFurniture.map(asset => (
                                <AssetCard
                                    key={asset.id}
                                    asset={asset}
                                    showInformation={false}
                                    categoryLabel={
                                        furnitureCategories.find(
                                            section =>
                                                normalizeAssetCategoryKey(section.category) ===
                                                normalizeAssetCategoryKey(asset.furnitureCategory)
                                        )?.title ?? asset.furnitureCategory ?? "Furniture"
                                    }
                                />
                            ))}
                        </div>
                    </div>
                )}

                {!loading && !loadError && !hasResults && (
                    <p className="asset-empty furniture-panel-empty">
                        {emptyMessage}
                    </p>
                )}

                <footer className="furniture-panel-actions">
                    <span className="furniture-panel-hint">
                        {canApply
                            ? "Ready to place in your design"
                            : "Select a piece to place it"}
                    </span>
                    <button
                        type="button"
                        className="furniture-apply-button"
                        disabled={!canApply}
                        onClick={() => {
                            if (!canApply) {
                                return;
                            }
                            dispatch({ type: "APPLY_SELECTED_ASSET" });
                            onClose();
                        }}
                    >
                        Apply
                    </button>
                </footer>
            </div>
        </div>
    );
}