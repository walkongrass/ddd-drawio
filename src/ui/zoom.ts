/**
 * Canvas zoom helpers (product spec v1.2 §2.8, #25 §4). Zoom is a pure view
 * state: it never touches the model, the store, persistence or the export.
 */

export const ZOOM_MIN = 0.25;
export const ZOOM_MAX = 4;

/** Preset ladder used by the − / ＋ buttons (spec v1.2 adds the 25% bound step). */
export const ZOOM_PRESETS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4] as const;

export function clampZoom(value: number): number {
    return Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, value));
}

/** Rounds a zoom factor to the nearest 5% (Ctrl/⌘ + wheel steps multiply by 1.1). */
export function roundZoom5(value: number): number {
    return clampZoom(Math.round(value * 20) / 20);
}

/** Formats a zoom factor as a whole percent label, e.g. 1.25 → "125%". */
export function zoomPercent(zoom: number): string {
    return `${Math.round(zoom * 100)}%`;
}

/** Next / previous preset above (direction 1) or below (−1) the current zoom; stays put at the bounds. */
export function stepZoom(current: number, direction: 1 | -1): number {
    if (direction > 0) {
        const next = ZOOM_PRESETS.find((value) => value > current + 0.001);
        return next ?? current;
    }
    for (let i = ZOOM_PRESETS.length - 1; i >= 0; i -= 1) {
        if (ZOOM_PRESETS[i] < current - 0.001) {
            return ZOOM_PRESETS[i];
        }
    }
    return current;
}

/** Ctrl/⌘ + wheel notch: ×/÷ 1.1 per notch, rounded to 5%, clamped to 25%–400%. */
export function wheelZoom(current: number, direction: 1 | -1): number {
    return roundZoom5(direction > 0 ? current * 1.1 : current / 1.1);
}

/**
 * Fit-to-window zoom: clamp(floor(min((viewW − 28) / W, (viewH − 28) / H, 1) × 100) / 100, 0.25, 1).
 * Shrinks only (never enlarges past 100%), floors to 1% and clamps at 25%.
 */
export function fitZoom(layoutWidth: number, layoutHeight: number, viewportWidth: number, viewportHeight: number): number {
    const availW = Math.max(50, viewportWidth - 28);
    const availH = Math.max(50, viewportHeight - 28);
    const w = layoutWidth > 0 ? layoutWidth : 1;
    const h = layoutHeight > 0 ? layoutHeight : 1;
    const scale = Math.min(availW / w, availH / h, 1);
    return Math.max(ZOOM_MIN, Math.floor(scale * 100) / 100);
}

/**
 * Maps client coordinates onto the diagram's model coordinates: (client − rect) / zoom.
 * Returns the origin for a degenerate (not laid out) rectangle instead of NaN.
 */
export function clientToViewPoint(
    rect: { left: number; top: number; width: number },
    zoom: number,
    layoutWidth: number,
    clientX: number,
    clientY: number
): { x: number; y: number } {
    if (rect.width <= 0 || layoutWidth <= 0) {
        return { x: 0, y: 0 };
    }
    const scale = zoom > 0 ? zoom : rect.width / layoutWidth;
    return { x: (clientX - rect.left) / scale, y: (clientY - rect.top) / scale };
}
