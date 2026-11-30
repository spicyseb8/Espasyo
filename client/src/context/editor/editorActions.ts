import { Tool } from "./tools";
import type { Wall } from "../../engine/walls/WallTypes";
import type { Corner } from "../../engine/walls/Corner";
import type { Asset } from "../../assets/Asset";
import { BuildTool } from "../BuildTool";
import type { Door } from "../../engine/doors/DoorTypes";
import type { Furniture } from "../../engine/furniture/FurnitureTypes";
import type { Window } from "../../engine/windows/WindowTypes";
import type { Opening } from "../../engine/openings/OpeningTypes";
import type { BlueprintState } from "../../engine/blueprint/BlueprintTypes";
import type { BlueprintCalibrationPoint } from "./types";
import type { SavedProjectData } from "./ProjectTypes";
import type {
    WallPaintFace,
    WallPaintSeparatorOrientation
} from "../../../../shared/wallPaintSeparators";

export type DiscontinuedAssetRemovalTarget =
    | { kind: "furniture"; floorId: string; itemId: string; }
    | { kind: "floor-finish"; floorId: string; regionId: string; }
    | {
        kind: "floor-section-finish";
        floorId: string;
        regionId: string;
        sectionId: string;
    }
    | {
        kind: "wall-finish";
        floorId: string;
        regionId: string;
        wallId: string;
        side: 1 | -1;
    }
    | {
        kind: "wall-section-finish";
        floorId: string;
        wallId: string;
        side: 1 | -1;
        sectionId: string;
        baseRegionId: string | null;
    };

export type EditorAction =
    | { type: "SET_PROJECT_LOCKED"; payload: boolean; }
    | { type: "SWITCH_FLOOR"; payload: string; }
    | { type: "CLEAR_PROJECT"; }
    | { type: "SET_PROJECT_BUDGET"; payload: number | null; }
    | { type: "SET_ACTIVE_TAB"; payload: string; }
    | { type: "SET_ACTIVE_TOOL"; payload: Tool; }
    | { type: "SET_BUILD_TOOL"; payload: BuildTool; }
    | { type: "ADD_WALL"; payload: Wall; }
    | { type: "SET_WALLS"; payload: Wall[]; }
    | { type: "REMOVE_WALL"; payload: string; }
    | { type: "SET_WALL_HEIGHT"; payload: number; }
    | { type: "SET_WALL_THICKNESS"; payload: number; }
    | { type: "ADD_CORNER"; payload: Corner; }
    | { type: "SET_CORNERS"; payload: Corner[]; }
    | { type: "REMOVE_CORNER"; payload: string; }
    | { type: "SELECT_WALL"; payload: string | null; }
    | { type: "SELECT_WALL_SECTION"; payload: { wallId: string; side: 1 | -1; sectionId: string; regionId?: string | null; }; }
    | { type: "SELECT_WALL_SEPARATOR"; payload: { wallId: string; side: 1 | -1; separatorId: string; regionId?: string | null; }; }
    | { type: "SELECT_FLOOR_SECTION"; payload: { regionId: string; sectionId: string; }; }
    | { type: "SELECT_FLOOR_SEPARATOR"; payload: { regionId: string; separatorId: string; }; }
    | { type: "SET_WALL_SEPARATOR_PLACEMENT"; payload: WallPaintSeparatorOrientation | null; }
    | { type: "SELECT_REGION"; payload: string | null; }
    | { type: "SELECT_CORNER"; payload: string | null; }
    | { type: "SELECT_OPENING"; payload: string | null; }
    | { type: "SELECT_FURNITURE"; payload: string | null; }
    | { type: "SELECT_DOOR"; payload: string | null; }
    | { type: "SELECT_WINDOW"; payload: string | null; }
    | { type: "CLEAR_SELECTION"; }
    | { type: "SET_SELECTED_ASSET"; payload: Asset | null; }
    | { type: "SET_MOVING_FURNITURE"; payload: string | null; }
    | { type: "SET_GRID_SIZE"; payload: number; }
    | { type: "TOGGLE_SNAP"; }
    | {type: "SELECT_WALL_SIDE"; payload: {wallId: string;regionId: string | null;side: 1 | -1;};}
    | { type: "SET_ACTIVE_FLOOR_MATERIAL"; payload: string | null; }
    | { type: "SET_ACTIVE_WALL_MATERIAL"; payload: string | null; }
    | { type: "SET_FLOOR_FINISH"; payload: { regionId: string; materialId: string; }; }
    | { type: "SET_FLOOR_FINISH_ALL"; payload: string; }
    |{ type: "SET_WALL_FINISH"; payload: {regionId: string | null; wallId: string; materialId: string; side?: 1 | -1;};}
    | { type: "SET_WALL_PAINT_FACE"; payload: { faceKey: string; face: WallPaintFace | null; }; }
    | { type: "SET_WALL_SECTION_MATERIAL"; payload: { faceKey: string; sectionId: string; materialId: string; }; }
    | { type: "SET_FLOOR_PAINT_FACE"; payload: { regionId: string; face: WallPaintFace | null; }; }
    | { type: "SET_FLOOR_SECTION_MATERIAL"; payload: { regionId: string; sectionId: string; materialId: string; }; }
    | {
        type: "SET_WALL_FINISHES";
        payload: Array<{
            wallId: string;
            materialId: string;
            side: 1 | -1;
        }>;
    }
    | { type: "CONFIRM_LAYOUT"; }
    | { type: "LOAD_PROJECT"; payload: SavedProjectData; }
    | { type: "ADD_DOOR"; payload: Door; }
    | { type: "UPDATE_DOOR"; payload: { id: string; changes: Partial<Door>; }; }
    | { type: "REMOVE_DOOR"; payload: string; }
    | { type: "ADD_WINDOW"; payload: Window; }
    | { type: "UPDATE_WINDOW"; payload: { id: string; changes: Partial<Window>; }; }
    | { type: "REMOVE_WINDOW"; payload: string; }
    | { type: "ADD_FURNITURE"; payload: Furniture; }
    | { type: "UPDATE_FURNITURE"; payload: { id: string; changes: Partial<Furniture>; }; }
    | { type: "REMOVE_FURNITURE"; payload: string; }
    | {
        type: "REMOVE_DISCONTINUED_ASSET";
        payload: {
            assetId: string;
            target?: DiscontinuedAssetRemovalTarget;
        };
    }
    | { type: "ADD_OPENING"; payload: Opening; }
    | { type: "SET_OPENING_WIDTH"; payload: number; }
    | { type: "SET_OPENING_HEIGHT"; payload: number; }
    | { type: "SET_ARCH_RISE"; payload: number; }
    | { type: "SET_DRAFT_WALL_LENGTH"; payload: number | null; }
    | { type: "SET_SHOW_WALL_MEASUREMENTS"; payload: boolean; }
    | { type: "APPLY_SELECTED_ASSET"; }
    | { type: "SET_BLUEPRINT"; payload: BlueprintState; }
    | { type: "REMOVE_BLUEPRINT"; }
    | { type: "HIDE_BLUEPRINT"; }
    | { type: "SHOW_BLUEPRINT"; }
    | { type: "UPDATE_BLUEPRINT"; payload: Partial<BlueprintState>; }
    | { type: "SET_BLUEPRINT_LOCKED"; payload: boolean; }
    | { type: "SET_BLUEPRINT_OPACITY"; payload: number; }
    | { type: "SET_BLUEPRINT_SELECTED"; payload: boolean; }
    | { type: "SET_BLUEPRINT_CALIBRATION_MODE"; payload: boolean; }
    | { type: "SET_BLUEPRINT_CALIBRATION_START"; payload: BlueprintCalibrationPoint | null; }
    | { type: "SET_BLUEPRINT_CALIBRATION_END"; payload: BlueprintCalibrationPoint | null; }
    | { type: "CLEAR_BLUEPRINT_CALIBRATION"; }
    | { type: "APPLY_BLUEPRINT_CALIBRATION"; payload: number; }
    | { type: "TOGGLE_WALKTHROUGH"; };

export function isProjectDeadlineExemptAction(
    action: EditorAction
): boolean {
    return action.type === "LOAD_PROJECT" ||
        action.type === "CLEAR_PROJECT" ||
        action.type === "TOGGLE_WALKTHROUGH" ||
        action.type === "SWITCH_FLOOR";
}
