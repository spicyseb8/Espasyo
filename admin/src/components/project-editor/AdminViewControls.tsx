import { Maximize, Minus, Plus } from "lucide-react";
import "./AdminViewControls.css";

interface AdminViewControlsProps {
    onZoomIn: () => void;
    onZoomOut: () => void;
    onFit: () => void;
}

export default function AdminViewControls({ onZoomIn, onZoomOut, onFit }: AdminViewControlsProps) {
    return (
        <div className="admin-view-controls" role="toolbar" aria-label="View controls">
            <button type="button" onClick={onZoomIn} title="Zoom in" aria-label="Zoom in">
                <Plus size={18} />
            </button>
            <button type="button" onClick={onZoomOut} title="Zoom out" aria-label="Zoom out">
                <Minus size={18} />
            </button>
            <span className="admin-view-controls-divider" aria-hidden="true" />
            <button type="button" onClick={onFit} title="Fit to view" aria-label="Fit to view">
                <Maximize size={18} />
            </button>
        </div>
    );
}