import { useEffect, useRef, useState } from "react";
import type { ChangeEvent, ReactNode } from "react";
import {
    AppWindow,
    ArrowUp,
    Check,
    DoorOpen,
    Eye,
    EyeOff,
    Frame,
    Hammer,
    Image as ImageIcon,
    Lock,
    MousePointer2,
    PenLine,
    Ruler,
    Scissors,
    SlidersHorizontal,
    Square,
    Trash2,
    Unlock,
    Upload
} from "lucide-react";
import type { ManagedStructure } from "./structureTypes";
import type { StaircaseShape, StaircaseTurnDirection } from "../../../../shared/staircaseGeometry.ts";
import "./AdminTooldock.css";

export type AdminStructuralTool =
    | "select"
    | "wall"
    | "split"
    | "room"
    | "door"
    | "window"
    | "opening"
    | "staircase";

export type BuildCategory = "openings" | "doors" | "windows";

type CalibrationStep =
    | "idle"
    | "first-point"
    | "second-point"
    | "enter-measurement";

type DockPopover = "blueprint" | "thickness" | "walltools" | "build" | "stairs";
type ManualPopover = DockPopover;

interface AdminToolDockProps {
    structure: ManagedStructure;
    readOnly: boolean;
    tool: AdminStructuralTool;
    blueprintUrl: string | null;
    blueprintName: string;
    blueprintVisible: boolean;
    blueprintOpacity: number;
    blueprintLocked: boolean;
    calibrationStep: CalibrationStep;
    measuredBlueprintLength: number | null;
    actualBlueprintLength: string;
    showWallMeasurements: boolean;
    /** Optional status line shown in the Blueprint popover. */
    status?: string;
    staircaseStepCount: number;
    staircaseRailings: boolean;
    staircaseShape: StaircaseShape;
    staircaseTurnDirection: StaircaseTurnDirection;
    staircasePlacementMessage: string | null;
    canConfirmLayout: boolean;
    onToolChange: (tool: AdminStructuralTool) => void;
    onBlueprintUpload: (event: ChangeEvent<HTMLInputElement>) => void;
    onBlueprintRemove: () => void;
    onBlueprintVisibilityChange: () => void;
    onBlueprintOpacityChange: (opacity: number) => void;
    onBlueprintLockChange: () => void;
    onCalibrationStart: () => void;
    onCalibrationCancel: () => void;
    onCalibrationLengthChange: (value: string) => void;
    onCalibrationApply: () => void;
    onWallThicknessChange: (thickness: number) => void;
    onShowWallMeasurementsChange: (show: boolean) => void;
    onConfirmLayout: () => void;
    onStaircaseStepCountChange: (count: number) => void;
    onStaircaseRailingsChange: (enabled: boolean) => void;
    onStaircaseShapeChange: (shape: StaircaseShape) => void;
    onStaircaseTurnDirectionChange: (direction: StaircaseTurnDirection) => void;
    /** Content of the Build library popover for one category. Call `close` after an asset is activated. */
    renderBuildLibrary: (category: BuildCategory, close: () => void) => ReactNode;
}

const WALL_TOOLS = [
    { id: "wall", label: "Draw", icon: PenLine },
    { id: "split", label: "Split", icon: Scissors },
    { id: "room", label: "Room", icon: Square }
] as const;

const BUILD_CATEGORIES = [
    { id: "openings", label: "Openings", icon: Frame },
    { id: "doors", label: "Doors", icon: DoorOpen },
    { id: "windows", label: "Windows", icon: AppWindow }
] as const;

const STAIRCASE_SHAPES = [
    { value: "straight", label: "Straight" },
    { value: "l-shaped", label: "L-shape" },
    { value: "u-shaped", label: "U-shape" }
] as { value: StaircaseShape; label: string }[];

const TURN_DIRECTIONS = [
    { value: "left", label: "Left" },
    { value: "right", label: "Right" }
] as { value: StaircaseTurnDirection; label: string }[];

const CALIBRATION_INSTRUCTIONS: Record<CalibrationStep, string> = {
    idle: "",
    "first-point": "Click the first point of a known length.",
    "second-point": "Click the other end of that length.",
    "enter-measurement": "Enter the real distance between the points."
};

interface DockButtonProps {
    label: string;
    icon: ReactNode;
    active?: boolean;
    expanded?: boolean;
    disabled?: boolean;
    variant?: "confirm";
    title?: string;
    onClick: () => void;
}

function DockButton({
    label,
    icon,
    active,
    expanded,
    disabled,
    variant,
    title,
    onClick
}: DockButtonProps) {
    return (
        <button
            type="button"
            className={`admin-dock-btn${active ? " active" : ""}${variant ? ` ${variant}` : ""}`}
            aria-pressed={expanded === undefined ? active : undefined}
            aria-expanded={expanded}
            disabled={disabled}
            title={title ?? label}
            onClick={onClick}
        >
            {icon}
            <span>{label}</span>
        </button>
    );
}

function Segmented<T extends string>({
    label,
    value,
    options,
    onChange
}: {
    label: string;
    value: T;
    options: { value: T; label: string }[];
    onChange: (value: T) => void;
}) {
    return (
        <div className="admin-dock-seg" role="group" aria-label={label}>
            {options.map(option => (
                <button
                    key={option.value}
                    type="button"
                    className={option.value === value ? "active" : ""}
                    aria-pressed={option.value === value}
                    onClick={() => onChange(option.value)}
                >
                    {option.label}
                </button>
            ))}
        </div>
    );
}

function Switch({
    label,
    checked,
    disabled,
    onChange
}: {
    label: string;
    checked: boolean;
    disabled?: boolean;
    onChange: (checked: boolean) => void;
}) {
    return (
        <div className="admin-dock-toggle-row">
            <span>{label}</span>
            <button
                type="button"
                role="switch"
                aria-checked={checked}
                aria-label={label}
                className={`admin-dock-switch${checked ? " on" : ""}`}
                disabled={disabled}
                onClick={() => onChange(!checked)}
            >
                <span />
            </button>
        </div>
    );
}

/**
 * Bottom-centre tool dock.
 *
 * Floor plan phase (layout not confirmed):
 *   Select · Walls (Draw / Split / Room) · Stairs · Blueprint · Thickness · Confirm
 * Build phase (layout confirmed):
 *   Select · Build (Openings / Doors / Windows)
 */
export default function AdminToolDock({
    structure,
    readOnly,
    tool,
    blueprintUrl,
    blueprintName,
    blueprintVisible,
    blueprintOpacity,
    blueprintLocked,
    calibrationStep,
    measuredBlueprintLength,
    actualBlueprintLength,
    showWallMeasurements,
    status,
    staircaseStepCount,
    staircaseRailings,
    staircaseShape,
    staircaseTurnDirection,
    staircasePlacementMessage,
    canConfirmLayout,
    onToolChange,
    onBlueprintUpload,
    onBlueprintRemove,
    onBlueprintVisibilityChange,
    onBlueprintOpacityChange,
    onBlueprintLockChange,
    onCalibrationStart,
    onCalibrationCancel,
    onCalibrationLengthChange,
    onCalibrationApply,
    onWallThicknessChange,
    onShowWallMeasurementsChange,
    onConfirmLayout,
    onStaircaseStepCountChange,
    onStaircaseRailingsChange,
    onStaircaseShapeChange,
    onStaircaseTurnDirectionChange,
    renderBuildLibrary
}: AdminToolDockProps) {
    const [openPopover, setOpenPopover] = useState<ManualPopover | null>(null);
    const [buildCategory, setBuildCategory] = useState<BuildCategory | null>(null);
    const rootRef = useRef<HTMLDivElement>(null);
    const layoutLocked = structure.layoutConfirmed;
    const popover: DockPopover | null = layoutLocked
        ? openPopover === "build" || openPopover === "stairs" ? openPopover : null
        : openPopover ?? (tool === "staircase" ? "stairs" : null);
    const placingAsset = tool === "door" || tool === "window" || tool === "opening";

    const activeWallTool = WALL_TOOLS.find(item => item.id === tool);
    const WallIcon = activeWallTool?.icon ?? PenLine;

    // Dismiss popovers on outside click / Escape. Not while calibrating: the
    // user has to click the scene to pick points and the popover holds the next step.
    useEffect(() => {
        if (!openPopover || calibrationStep !== "idle") return;
        const handlePointerDown = (event: PointerEvent) => {
            if (event.target instanceof Node && rootRef.current?.contains(event.target)) return;
            setOpenPopover(null);
            setBuildCategory(null);
        };
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === "Escape") {
                setOpenPopover(null);
                setBuildCategory(null);
            }
        };
        document.addEventListener("pointerdown", handlePointerDown);
        document.addEventListener("keydown", handleKeyDown);
        return () => {
            document.removeEventListener("pointerdown", handlePointerDown);
            document.removeEventListener("keydown", handleKeyDown);
        };
    }, [openPopover, calibrationStep]);

    const togglePopover = (name: ManualPopover) => {
        const next = openPopover === name ? null : name;
        setOpenPopover(next);
        if (next !== "build") setBuildCategory(null);
    };

    const selectTool = (id: AdminStructuralTool) => {
        setOpenPopover(null);
        setBuildCategory(null);
        onToolChange(id);
    };

    const confirmLayout = () => {
        setOpenPopover(null);
        setBuildCategory(null);
        if (tool !== "select") onToolChange("select");
        onConfirmLayout();
    };

    return (
        <div className={`admin-dock${readOnly ? " is-readonly" : ""}`} ref={rootRef}>
            {popover === "blueprint" && !layoutLocked && (
                <section className="admin-dock-popover" aria-label="Blueprint">
                    <h3 className="admin-dock-title">Blueprint</h3>
                    {!blueprintUrl ? (
                        <label className="admin-dock-upload">
                            <Upload size={20} />
                            <span>Upload blueprint</span>
                            <small>JPG or PNG</small>
                            <input
                                type="file"
                                accept="image/png,image/jpeg"
                                onChange={onBlueprintUpload}
                            />
                        </label>
                    ) : (
                        <>
                            <div className="admin-dock-file">
                                <span title={blueprintName}>{blueprintName}</span>
                                <button
                                    type="button"
                                    className="admin-dock-icon-btn danger"
                                    onClick={onBlueprintRemove}
                                    aria-label="Remove blueprint"
                                    title="Remove blueprint"
                                >
                                    <Trash2 size={15} />
                                </button>
                            </div>
                            <div className="admin-dock-actions">
                                <button type="button" className="admin-dock-line" onClick={onBlueprintVisibilityChange}>
                                    {blueprintVisible ? <EyeOff size={15} /> : <Eye size={15} />}
                                    {blueprintVisible ? "Hide" : "Show"}
                                </button>
                                <button type="button" className="admin-dock-line" onClick={onBlueprintLockChange}>
                                    {blueprintLocked ? <Unlock size={15} /> : <Lock size={15} />}
                                    {blueprintLocked ? "Unlock" : "Lock"}
                                </button>
                            </div>
                            <label className="admin-dock-field">
                                <span>Opacity</span>
                                <input
                                    type="range"
                                    min="0.05"
                                    max="1"
                                    step="0.05"
                                    value={blueprintOpacity}
                                    onChange={event => onBlueprintOpacityChange(Number(event.target.value))}
                                />
                            </label>
                            {calibrationStep === "idle" ? (
                                <button
                                    type="button"
                                    className="admin-dock-line"
                                    onClick={onCalibrationStart}
                                    disabled={blueprintLocked}
                                >
                                    <Ruler size={15} /> Calibrate scale
                                </button>
                            ) : (
                                <div className="admin-dock-calibration">
                                    <p>{CALIBRATION_INSTRUCTIONS[calibrationStep]}</p>
                                    {measuredBlueprintLength !== null && (
                                        <>
                                            <label className="admin-dock-field">
                                                <span>
                                                    Real distance ({measuredBlueprintLength.toFixed(2)} m measured)
                                                </span>
                                                <span className="admin-dock-input">
                                                    <input
                                                        type="number"
                                                        min="0.01"
                                                        step="0.1"
                                                        value={actualBlueprintLength}
                                                        onChange={event => onCalibrationLengthChange(event.target.value)}
                                                    />
                                                    <small>m</small>
                                                </span>
                                            </label>
                                            <button type="button" className="admin-dock-solid" onClick={onCalibrationApply}>
                                                Apply
                                            </button>
                                        </>
                                    )}
                                    <button type="button" className="admin-dock-line" onClick={onCalibrationCancel}>
                                        Cancel
                                    </button>
                                </div>
                            )}
                            <p className="admin-dock-hint">Drag to move, R to rotate. Not saved with the project.</p>
                        </>
                    )}
                    {status && <p className="admin-dock-status">{status}</p>}
                </section>
            )}

            {popover === "thickness" && !layoutLocked && (
                <section className="admin-dock-popover" aria-label="Wall thickness">
                    <h3 className="admin-dock-title">Wall thickness</h3>
                    <label className="admin-dock-field">
                        <span>Thickness</span>
                        <span className="admin-dock-input">
                            <input
                                type="number"
                                min="0.05"
                                step="0.05"
                                value={structure.wallThickness}
                                onChange={event => onWallThicknessChange(Number(event.target.value))}
                            />
                            <small>m</small>
                        </span>
                    </label>
                    <Switch
                        label="Show measurements"
                        checked={showWallMeasurements}
                        onChange={onShowWallMeasurementsChange}
                    />
                </section>
            )}

            {popover === "stairs" && (
                <section className="admin-dock-popover" aria-label="Staircase options">
                    <h3 className="admin-dock-title">Staircase</h3>
                    <Segmented
                        label="Shape"
                        value={staircaseShape}
                        options={STAIRCASE_SHAPES}
                        onChange={onStaircaseShapeChange}
                    />
                    {staircaseShape === "l-shaped" && (
                        <Segmented
                            label="Turn direction"
                            value={staircaseTurnDirection}
                            options={TURN_DIRECTIONS}
                            onChange={onStaircaseTurnDirectionChange}
                        />
                    )}
                    <label className="admin-dock-field">
                        <span>Steps</span>
                        <span className="admin-dock-input">
                            <input
                                type="number"
                                min="2"
                                max="80"
                                step="1"
                                value={staircaseStepCount}
                                onChange={event => onStaircaseStepCountChange(Number(event.target.value))}
                            />
                        </span>
                    </label>
                    <Switch
                        label="Railings"
                        checked={staircaseRailings}
                        onChange={onStaircaseRailingsChange}
                    />
                    {staircasePlacementMessage && (
                        <p className="admin-dock-error" role="alert">{staircasePlacementMessage}</p>
                    )}
                </section>
            )}

            {popover === "walltools" && !layoutLocked && (
                <div className="admin-dock-flyout" role="group" aria-label="Wall tools">
                    {WALL_TOOLS.map(({ id, label, icon: Icon }) => (
                        <button
                            key={id}
                            type="button"
                            className={`admin-dock-flyout-btn${tool === id ? " active" : ""}`}
                            aria-pressed={tool === id}
                            title={label}
                            onClick={() => selectTool(id)}
                        >
                            <Icon size={18} aria-hidden="true" />
                            <span>{label}</span>
                        </button>
                    ))}
                </div>
            )}

            {popover === "build" && layoutLocked && (
                <>
                    {buildCategory && (
                        <section
                            className="admin-dock-popover library"
                            aria-label={`${buildCategory} library`}
                        >
                            {renderBuildLibrary(buildCategory, () => {
                                setOpenPopover(null);
                                setBuildCategory(null);
                            })}
                        </section>
                    )}
                    <div className="admin-dock-flyout" role="group" aria-label="Build categories">
                        {BUILD_CATEGORIES.map(({ id, label, icon: Icon }) => (
                            <button
                                key={id}
                                type="button"
                                className={`admin-dock-flyout-btn${buildCategory === id ? " active" : ""}`}
                                aria-pressed={buildCategory === id}
                                title={label}
                                onClick={() => setBuildCategory(current => (current === id ? null : id))}
                            >
                                <Icon size={18} aria-hidden="true" />
                                <span>{label}</span>
                            </button>
                        ))}
                    </div>
                </>
            )}

            <div
                className="admin-dock-bar"
                role="toolbar"
                aria-label={layoutLocked ? "3D editor tools" : "2D floor plan tools"}
                data-workspace={layoutLocked ? "3d" : "2d"}
            >
                <DockButton
                    label="Select"
                    icon={<MousePointer2 size={20} />}
                    active={tool === "select"}
                    onClick={() => selectTool("select")}
                />

                {!layoutLocked ? (
                    <>
                        <DockButton
                            label="Walls"
                            icon={<WallIcon size={20} />}
                            active={Boolean(activeWallTool) || popover === "walltools"}
                            expanded={popover === "walltools"}
                            onClick={() => togglePopover("walltools")}
                        />
                        <span className="admin-dock-sep" aria-hidden="true" />
                        <DockButton
                            label="Blueprint"
                            icon={<ImageIcon size={20} />}
                            active={popover === "blueprint"}
                            expanded={popover === "blueprint"}
                            onClick={() => togglePopover("blueprint")}
                        />
                        <DockButton
                            label="Thickness"
                            icon={<SlidersHorizontal size={20} />}
                            active={popover === "thickness"}
                            expanded={popover === "thickness"}
                            onClick={() => togglePopover("thickness")}
                        />
                        <span className="admin-dock-sep" aria-hidden="true" />
                        <DockButton
                            label="Confirm layout"
                            icon={<Check size={20} />}
                            variant="confirm"
                            disabled={readOnly || !canConfirmLayout}
                            title={canConfirmLayout
                                ? "Confirm layout"
                                : "Resolve structural errors on every floor before confirming layout."}
                            onClick={confirmLayout}
                        />
                    </>
                ) : (
                    <>
                        <span className="admin-dock-sep" aria-hidden="true" />
                        <DockButton
                            label="Build"
                            icon={<Hammer size={20} />}
                            active={popover === "build" || placingAsset}
                            expanded={popover === "build"}
                            onClick={() => togglePopover("build")}
                        />
                        <DockButton
                            label="Stairs"
                            icon={<ArrowUp size={20} />}
                            active={tool === "staircase"}
                            expanded={popover === "stairs"}
                            onClick={() => {
                                setOpenPopover(current => current === "stairs" ? null : "stairs");
                                setBuildCategory(null);
                                onToolChange("staircase");
                            }}
                        />
                    </>
                )}
            </div>
        </div>
    );
}