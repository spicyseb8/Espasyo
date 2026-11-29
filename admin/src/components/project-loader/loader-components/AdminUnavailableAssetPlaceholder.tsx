import { Html } from "@react-three/drei";
import type { SavedVector3 } from "../ProjectTypes";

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

export default function AdminUnavailableAssetPlaceholder({
    itemId,
    position,
    width,
    depth,
    height,
    rotationY = 0
}: AdminUnavailableAssetPlaceholderProps) {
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
            <Html center distanceFactor={8} style={{ pointerEvents: "none" }}>
                <div style={{
                    width: 140,
                    padding: "5px 7px",
                    borderRadius: 4,
                    background: "rgba(35, 40, 48, 0.86)",
                    color: "white",
                    font: "600 11px/1.3 sans-serif",
                    textAlign: "center",
                    whiteSpace: "normal"
                }}>
                    Asset no longer available
                </div>
            </Html>
        </group>
    );
}
