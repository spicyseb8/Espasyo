import type { PlacedDimension } from "./dimensionGeometry";
import { worldToScreen } from "./floorPlanViewport";

interface DimensionLineProps {
    dimension: PlacedDimension;
    viewport: { x: number; z: number; scale: number };
    width: number;
    height: number;
}

export default function DimensionLine({
    dimension,
    viewport,
    width,
    height
}: DimensionLineProps) {
    const start = worldToScreen(dimension.start, viewport, width, height);
    const end = worldToScreen(dimension.end, viewport, width, height);
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const length = Math.hypot(dx, dy);
    if (length <= 0) return null;

    const normalLength = Math.hypot(dimension.normal.x, dimension.normal.z);
    const normalX = normalLength > 0 ? dimension.normal.x / normalLength : -dy / length;
    const normalY = normalLength > 0 ? -dimension.normal.z / normalLength : dx / length;
    const offset = dimension.offsetPx + dimension.collisionOffsetPx;
    const offsetX = normalX * offset;
    const offsetY = normalY * offset;
    const lineStartX = start.x + offsetX;
    const lineStartY = start.y + offsetY;
    const lineEndX = end.x + offsetX;
    const lineEndY = end.y + offsetY;
    const tangentX = dx / length;
    const tangentY = dy / length;
    const tickHalf = 3.5;
    const tickX = -tangentY * tickHalf;
    const tickY = tangentX * tickHalf;
    const labelPosition = dimension.labelPosition ?? 0.5;
    const labelX = start.x + dx * labelPosition + offsetX;
    const labelY = start.y + dy * labelPosition + offsetY;
    const rawAngle = Math.atan2(dy, dx) * 180 / Math.PI;
    const angle = rawAngle > 90 ? rawAngle - 180 : rawAngle < -90 ? rawAngle + 180 : rawAngle;
    const labelWidth = Math.max(24, dimension.label.length * 11 * 0.58 + 12);
    const isPreview = dimension.tone === "preview" ||
        dimension.tone === "drawing" ||
        dimension.tone === "split";
    const color = isPreview ? "#111827" : "#64748b";
    const pillFill = isPreview ? "#111827" : "#fff";
    const pillStroke = isPreview ? "#111827" : "#94a3b8";
    const textColor = isPreview ? "#fff" : "#1f2937";

    return (
        <g
            className={`admin-floorplan-dimension ${dimension.tone ?? "room"}`}
            data-dimension-id={dimension.id}
            pointerEvents="none"
            aria-hidden="true"
        >
            <line
                x1={start.x}
                y1={start.y}
                x2={lineStartX}
                y2={lineStartY}
                stroke={color}
                strokeWidth={1}
                strokeDasharray="2 2"
                opacity={0.75}
            />
            <line
                x1={end.x}
                y1={end.y}
                x2={lineEndX}
                y2={lineEndY}
                stroke={color}
                strokeWidth={1}
                strokeDasharray="2 2"
                opacity={0.75}
            />
            <line
                x1={lineStartX}
                y1={lineStartY}
                x2={lineEndX}
                y2={lineEndY}
                stroke={color}
                strokeWidth={1}
            />
            <line
                x1={lineStartX - tickX}
                y1={lineStartY - tickY}
                x2={lineStartX + tickX}
                y2={lineStartY + tickY}
                stroke={color}
                strokeWidth={1}
            />
            <line
                x1={lineEndX - tickX}
                y1={lineEndY - tickY}
                x2={lineEndX + tickX}
                y2={lineEndY + tickY}
                stroke={color}
                strokeWidth={1}
            />
            {dimension.visible && (
                <g transform={`translate(${labelX} ${labelY}) rotate(${angle})`}>
                    <rect
                        x={-labelWidth / 2}
                        y={-9}
                        width={labelWidth}
                        height={18}
                        rx={4}
                        fill={pillFill}
                        fillOpacity={0.96}
                        stroke={pillStroke}
                        strokeOpacity={0.8}
                    />
                    <text
                        x={0}
                        y={3.5}
                        textAnchor="middle"
                        fontSize={11}
                        fontWeight={600}
                        fill={textColor}
                    >
                        {dimension.label}
                    </text>
                </g>
            )}
        </g>
    );
}
