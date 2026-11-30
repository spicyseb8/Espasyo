import UnavailableAssetLabel from "./UnavailableAssetLabel";

interface UnavailableAssetPlaceholderProps {
    position: { x: number; y: number; z: number };
    width: number;
    depth: number;
    height: number;
    rotationY?: number;
    itemId: string;
    onRemove?: () => void;
}

function dimension(value: number): number {
    return Number.isFinite(value) && value > 0 ? value : 0.25;
}

export default function UnavailableAssetPlaceholder({
    position,
    width,
    depth,
    height,
    rotationY = 0,
    itemId,
    onRemove
}: UnavailableAssetPlaceholderProps) {
    const safeWidth = dimension(width);
    const safeDepth = dimension(depth);
    const safeHeight = dimension(height);
    return (
        <group
            position={[position.x, position.y, position.z]}
            rotation={[0, rotationY, 0]}
            userData={{ unavailableAssetItemId: itemId }}
        >
            <mesh>
                <boxGeometry args={[safeWidth, safeHeight, safeDepth]} />
                <meshStandardMaterial
                    color="#d7dce2"
                    roughness={0.85}
                    metalness={0}
                    transparent
                    opacity={0.78}
                />
            </mesh>
            <UnavailableAssetLabel
                distanceFactor={8}
                onRemove={onRemove}
            />
        </group>
    );
}
