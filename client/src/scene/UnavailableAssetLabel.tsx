import type { PointerEvent as ReactPointerEvent } from "react";
import { Html } from "@react-three/drei";
import useEditor from "../context/editor/useEditor";
import { useProjectAssetResolution } from "../engine/ProjectAssetResolutionContext";
import { canRemoveUnavailableAsset } from "./unavailableAssetRemoval";

interface UnavailableAssetLabelProps {
    onRemove?: () => void;
    position?: [number, number, number];
    distanceFactor?: number;
}

function stopPointerEvent(event: ReactPointerEvent<HTMLElement>): void {
    event.stopPropagation();
}

export default function UnavailableAssetLabel({
    onRemove,
    position,
    distanceFactor
}: UnavailableAssetLabelProps) {
    const { state, viewOnly } = useEditor();
    const assetResolution = useProjectAssetResolution();
    const canRemove = canRemoveUnavailableAsset({
        workflowType: state.workflowType,
        hasRemoveAction: Boolean(onRemove),
        viewOnly,
        projectLocked: state.projectLocked,
        walkthroughMode: state.walkthroughMode,
        assetResolutionMode: assetResolution.mode
    });

    return (
        <Html
            center
            position={position}
            distanceFactor={distanceFactor}
            style={{ pointerEvents: canRemove ? "auto" : "none" }}
        >
            <div
                onPointerDownCapture={stopPointerEvent}
                onPointerUpCapture={stopPointerEvent}
                onPointerMoveCapture={stopPointerEvent}
                onClick={event => event.stopPropagation()}
                onDoubleClick={event => event.stopPropagation()}
                style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    width: "max-content",
                    padding: "5px 7px",
                    borderRadius: 4,
                    background: "rgba(35, 40, 48, 0.86)",
                    color: "white",
                    font: "600 11px/1.3 sans-serif",
                    whiteSpace: "nowrap",
                    pointerEvents: canRemove ? "auto" : "none"
                }}
            >
                <span>Asset no longer available</span>
                {canRemove && (
                    <button
                        type="button"
                        aria-label="Remove unavailable item"
                        title="Remove item"
                        onPointerDown={stopPointerEvent}
                        onPointerUp={stopPointerEvent}
                        onPointerCancel={stopPointerEvent}
                        onClick={event => {
                            event.preventDefault();
                            event.stopPropagation();
                            onRemove?.();
                        }}
                        style={{
                            display: "inline-flex",
                            alignItems: "center",
                            justifyContent: "center",
                            width: 18,
                            height: 18,
                            padding: 0,
                            border: "1px solid rgba(255,255,255,0.65)",
                            borderRadius: "50%",
                            background: "rgba(255,255,255,0.12)",
                            color: "white",
                            font: "600 13px/1 sans-serif",
                            cursor: "pointer",
                            pointerEvents: "auto"
                        }}
                    >
                        ×
                    </button>
                )}
            </div>
        </Html>
    );
}
