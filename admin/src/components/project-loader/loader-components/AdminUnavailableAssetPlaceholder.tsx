import { useState, type PointerEvent as ReactPointerEvent } from "react";
import { Html } from "@react-three/drei";
import type { SavedVector3 } from "../ProjectTypes";
import { useAdminProjectAssetResolution } from "../ProjectAssetResolutionContext";
import {
    canDismissAdminUnavailableAsset,
    isAdminUnavailableAssetHidden
} from "./adminUnavailableAssetPlaceholderState";

interface AdminUnavailableAssetPlaceholderProps {
    itemId: string;
    position: SavedVector3;
    width: number;
    depth: number;
    height: number;
    rotationY?: number;
}

function dimension(value: number): number {
    return Number.isFinite(value) && value > 0 ? value : 0.25;
}

function stopPointerEvent(event: ReactPointerEvent<HTMLElement>): void {
    event.stopPropagation();
}

export default function AdminUnavailableAssetPlaceholder({
    itemId,
    position,
    width,
    depth,
    height,
    rotationY = 0
}: AdminUnavailableAssetPlaceholderProps) {
    const { mode } = useAdminProjectAssetResolution();
    const [hiddenItemId, setHiddenItemId] = useState<string | null>(null);
    const dismissed = isAdminUnavailableAssetHidden(hiddenItemId, itemId);
    const canDismiss = canDismissAdminUnavailableAsset(mode);

    if (dismissed) {
        return null;
    }

    return (
        <group
            position={[position.x, position.y, position.z]}
            rotation={[0, rotationY, 0]}
            userData={{ unavailableAssetItemId: itemId }}
        >
            <mesh>
                <boxGeometry args={[
                    dimension(width),
                    dimension(height),
                    dimension(depth)
                ]} />
                <meshStandardMaterial
                    color="#d7dce2"
                    roughness={0.85}
                    transparent
                    opacity={0.78}
                />
            </mesh>
            <Html
                center
                distanceFactor={8}
                style={{ pointerEvents: canDismiss ? "auto" : "none" }}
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
                        pointerEvents: canDismiss ? "auto" : "none"
                    }}
                >
                    <span>Asset no longer available</span>
                    {canDismiss && (
                        <button
                            type="button"
                            aria-label="Hide unavailable asset placeholder"
                            title="Hide for this session"
                            onPointerDown={stopPointerEvent}
                            onPointerUp={stopPointerEvent}
                            onPointerCancel={stopPointerEvent}
                            onClick={event => {
                                event.preventDefault();
                                event.stopPropagation();
                                setHiddenItemId(itemId);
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
        </group>
    );
}
