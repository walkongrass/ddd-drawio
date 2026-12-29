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
 * Maps client coordinates onto the diagram's model coordinates: (client − rect) / zoom − pad.
 * `padX` / `padY` (default 0) are the paper's centered padding in view units: when the white
 * paper is larger than the content, world (0,0) sits at (padX × zoom, padY × zoom) inside the
 * paper's screen rectangle. With pad 0 the result is identical to the legacy mapping.
 * Returns the origin for a degenerate (not laid out) rectangle instead of NaN.
 */
export function clientToViewPoint(
    rect: { left: number; top: number; width: number },
    zoom: number,
    layoutWidth: number,
    clientX: number,
    clientY: number,
    padX = 0,
    padY = 0
): { x: number; y: number } {
    if (rect.width <= 0 || layoutWidth <= 0) {
        return { x: 0, y: 0 };
    }
    const scale = zoom > 0 ? zoom : rect.width / layoutWidth;
    return { x: (clientX - rect.left) / scale - padX, y: (clientY - rect.top) / scale - padY };
}

/** Size of the white paper drawn behind a use-case / sequence diagram (pure view state). */
export interface PaperSize {
    /** Paper width in view units (= screenW / zoom). */
    viewW: number;
    /** Paper height in view units (= screenH / zoom). */
    viewH: number;
    /** Paper width in screen pixels (≥ floor(areaW)). */
    screenW: number;
    /** Paper height in screen pixels (≥ floor(areaH)). */
    screenH: number;
    /** Horizontal centering padding in view units: world (0,0) sits at padX × zoom from the paper's left edge. */
    padX: number;
    /** Vertical centering padding in view units. */
    padY: number;
    /** True when the paper fills (at least) the available area: area > 0 && layout > 0. */
    filled: boolean;
}

/**
 * Paper size for a use-case / sequence canvas (spec v1.19 §27.2, AC-504). Pure view state: no DOM,
 * no model, never part of the layout or the export.
 *
 *   screenW = max(round(layoutW × zoom), floor(areaW));  screenH likewise
 *   viewW = screenW / zoom;  viewH = screenH / zoom;
 *   padX = (viewW − layoutW) / 2;  padY = (viewH − layoutH) / 2
 *
 * Degenerate inputs (missing/zero area or layout, jsdom / unmeasured) return the bare layout:
 * viewW = layoutW, screenW = round(layoutW × zoom), pad 0, filled false — so every existing
 * viewBox / width / height assertion is unchanged. A non-positive zoom falls back to 1 (the same
 * guard the legacy clientToViewPoint scale uses).
 */
export function computePaper(layoutW: number, layoutH: number, areaW: number, areaH: number, zoom: number): PaperSize {
    const z = zoom > 0 ? zoom : 1;
    const raw: PaperSize = {
        viewW: layoutW,
        viewH: layoutH,
        screenW: Math.round(layoutW * z),
        screenH: Math.round(layoutH * z),
        padX: 0,
        padY: 0,
        filled: false
    };
    if (!(layoutW > 0) || !(layoutH > 0) || !(areaW > 0) || !(areaH > 0)) {
        return raw;
    }
    const screenW = Math.max(Math.round(layoutW * z), Math.floor(areaW));
    const screenH = Math.max(Math.round(layoutH * z), Math.floor(areaH));
    const viewW = screenW / z;
    const viewH = screenH / z;
    return {
        viewW,
        viewH,
        screenW,
        screenH,
        padX: (viewW - layoutW) / 2,
        padY: (viewH - layoutH) / 2,
        filled: true
    };
}
