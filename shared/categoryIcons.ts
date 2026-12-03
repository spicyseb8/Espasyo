import {
    Archive,
    Armchair,
    Bath,
    BedDouble,
    BedSingle,
    BookOpen,
    CookingPot,
    DoorClosed,
    DoorOpen,
    Fan,
    Frame,
    Grid3X3,
    Image,
    Lamp,
    LampDesk,
    Lightbulb,
    Monitor,
    Package,
    PanelsLeftBottom,
    PanelsTopLeft,
    Refrigerator,
    ScanFace,
    ShowerHead,
    Sofa,
    Sparkles,
    Sprout,
    Table2,
    Toilet,
    Tv,
    WashingMachine,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { CATEGORY_ICON_KEYS } from "./categoryIconKeys.mjs";
import { resolveCategoryIcon } from "./categoryIconResolution.ts";

const CATEGORY_ICON_COMPONENTS: Record<string, LucideIcon> = {
    tables: Table2,
    beds: BedDouble,
    decorations: Sparkles,
    toilets: Toilet,
    vanity: Bath,
    cabinets: Archive,
    appliances: Refrigerator,
    chairs: Armchair,
    sofas: Sofa,
    lavatory: Bath,
    shelves: BookOpen,
    lamp: Lamp,
    plant: Sprout,
    tv: Tv,
    desk: Monitor,
    wardrobe: DoorClosed,
    mirror: ScanFace,
    rug: Grid3X3,
    door: DoorOpen,
    window: PanelsTopLeft,
    fridge: Refrigerator,
    stove: CookingPot,
    bathtub: Bath,
    shower: ShowerHead,
    curtain: PanelsLeftBottom,
    storage: Archive,
    light: Lightbulb,
    fan: Fan,
    frame: Frame,
    nightstand: BedSingle,
    "desk-lamp": LampDesk,
    "coffee-table": Table2,
    bookshelf: BookOpen,
    washer: WashingMachine,
    dryer: WashingMachine,
    art: Image,
};

const registry: Record<string, LucideIcon> = {};

for (const key of CATEGORY_ICON_KEYS) {
    const icon = CATEGORY_ICON_COMPONENTS[key];
    if (!icon) {
        throw new Error(`Missing Lucide component for category icon "${key}".`);
    }
    registry[key] = icon;
}

export const CATEGORY_ICON_REGISTRY: Readonly<Record<string, LucideIcon>> =
    Object.freeze(registry);

const NAME_ICON_KEYS: Readonly<Record<string, string>> = {
    tables: "tables",
    beds: "beds",
    decorations: "decorations",
    toilets: "toilets",
    vanity: "vanity",
    cabinets: "cabinets",
    appliances: "appliances",
    chairs: "chairs",
    sofas: "sofas",
    lavatory: "lavatory",
    shelves: "shelves",
    bathroom: "bathtub",
    bathrooms: "bathtub",
    door: "door",
    doors: "door",
    window: "window",
    windows: "window",
};

export const CATEGORY_ICON_OPTIONS = CATEGORY_ICON_KEYS.map((key) => ({
    key,
    icon: CATEGORY_ICON_REGISTRY[key],
    label: key
        .split("-")
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join(" "),
}));

export function getCategoryIcon(
    categoryName: string | null | undefined,
    iconKey?: string | null
): LucideIcon {
    return resolveCategoryIcon(
        categoryName,
        iconKey,
        CATEGORY_ICON_REGISTRY,
        NAME_ICON_KEYS,
        Package
    );
}
