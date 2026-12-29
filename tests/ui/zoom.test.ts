import { describe, expect, it } from "vitest";
import {
    ZOOM_MAX,
    ZOOM_MIN,
    ZOOM_PRESETS,
    clampZoom,
    clientToViewPoint,
    computePaper,
    fitZoom,
    roundZoom5,
    stepZoom,
    wheelZoom,
    zoomPercent
} from "@/ui/zoom";

describe("canvas zoom helpers (spec v1.2 §2.8)", () => {
    it("exposes the 25%–400% range and the preset ladder including 25%", () => {
        expect(ZOOM_MIN).toBe(0.25);
        expect(ZOOM_MAX).toBe(4);
        expect([...ZOOM_PRESETS]).toEqual([0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4]);
        expect(clampZoom(0.1)).toBe(0.25);
        expect(clampZoom(5)).toBe(4);
        expect(clampZoom(1.25)).toBe(1.25);
    });

    it("rounds wheel zooms to the nearest 5% and clamps to the range", () => {
        expect(roundZoom5(1.21)).toBe(1.2);
        expect(roundZoom5(0.909)).toBe(0.9);
        expect(roundZoom5(9)).toBe(4);
        expect(roundZoom5(0.01)).toBe(0.25);
    });

    it("steps through presets in both directions and stops at the bounds", () => {
        expect(stepZoom(1, 1)).toBe(1.25);
        expect(stepZoom(1, -1)).toBe(0.75);
        expect(stepZoom(0.3, 1)).toBe(0.5);
        expect(stepZoom(0.3, -1)).toBe(0.25);
        expect(stepZoom(1.1, 1)).toBe(1.25);
        expect(stepZoom(1.1, -1)).toBe(1);
        expect(stepZoom(0.25, -1)).toBe(0.25);
        expect(stepZoom(4, 1)).toBe(4);
    });

    it("multiplies / divides by 1.1 per wheel notch, rounded to 5%", () => {
        expect(wheelZoom(1, 1)).toBe(1.1);
        expect(wheelZoom(1, -1)).toBe(0.9);
        expect(wheelZoom(1.1, 1)).toBe(1.2);
        expect(wheelZoom(3.9, 1)).toBe(4);
        expect(wheelZoom(0.25, -1)).toBe(0.25);
    });

    it("formats percentages as whole percents", () => {
        expect(zoomPercent(1)).toBe("100%");
        expect(zoomPercent(0.25)).toBe("25%");
        expect(zoomPercent(1.25)).toBe("125%");
        expect(zoomPercent(0.94)).toBe("94%");
    });

    it("fits to window: shrink only (max 100%), floor to 1%, clamp at 25%", () => {
        // 800×600 viewport → 772/1029 = 75.02% and 572/394 > 100% → 75%.
        expect(fitZoom(1029, 394, 800, 600)).toBe(0.75);
        // floor to 1%: 972/1029 = 94.46% → 94%.
        expect(fitZoom(1029, 394, 1000, 600)).toBe(0.94);
        // never enlarges small diagrams beyond 100%.
        expect(fitZoom(1029, 394, 2000, 2000)).toBe(1);
        expect(fitZoom(380, 240, 2000, 2000)).toBe(1);
        // clamped at 25% for tiny viewports.
        expect(fitZoom(2000, 2000, 300, 300)).toBe(0.25);
    });

    it("converts client coordinates to view coordinates by dividing by zoom", () => {
        const rect = { left: 100, top: 50, width: 1544 };
        expect(clientToViewPoint(rect, 1.5, 1029, 250, 200)).toEqual({ x: 100, y: 100 });
        const half = { left: 10, top: 20, width: 515 };
        expect(clientToViewPoint(half, 0.5, 1029, 110, 70)).toEqual({ x: 200, y: 100 });
        // Degenerate (unlaid-out) rect returns zero instead of NaN/Infinity.
        expect(clientToViewPoint({ left: 0, top: 0, width: 0 }, 1, 1029, 50, 50)).toEqual({ x: 0, y: 0 });
    });

    it("subtracts the paper pad on top of the zoom mapping; pad defaults to 0 (identical to legacy)", () => {
        const rect = { left: 100, top: 50, width: 1544 };
        // No pad → bit-identical to the legacy call.
        expect(clientToViewPoint(rect, 1.5, 1029, 250, 200, 0, 0)).toEqual(clientToViewPoint(rect, 1.5, 1029, 250, 200));
        expect(clientToViewPoint(rect, 1.5, 1029, 250, 200, 0, 0)).toEqual({ x: 100, y: 100 });
        // Centered paper: world (0,0) sits at (padX*zoom, padY*zoom) inside the paper rect.
        // padX=40, padY=20 at zoom 1.5 → screen (100+60, 50+30) maps back to world (0,0).
        expect(clientToViewPoint(rect, 1.5, 1029, 160, 80, 40, 20)).toEqual({ x: 0, y: 0 });
        expect(clientToViewPoint(rect, 1.5, 1029, 160 + 1.5 * 100, 80 + 1.5 * 50, 40, 20)).toEqual({ x: 100, y: 50 });
        // Fractional pad (odd paper) is applied without rounding: (client − rect)/z − pad.
        const p = clientToViewPoint(rect, 1.25, 521, 200, 60, 10.5, 2.25);
        expect(p).toEqual({ x: (200 - 100) / 1.25 - 10.5, y: (60 - 50) / 1.25 - 2.25 });
        // Degenerate rect still wins over the pad (returns the origin).
        expect(clientToViewPoint({ left: 0, top: 0, width: 0 }, 1, 1029, 50, 50, 40, 20)).toEqual({ x: 0, y: 0 });
    });
});

describe("computePaper — canvases fill the available area (spec v1.19 §27.2 / AC-504)", () => {
    it("fits the area: content smaller than the available area → screen = floor(area), centered pad, filled", () => {
        // 521×414 use-case sample inside a 1258×735 canvas area at 100%.
        const p = computePaper(521, 414, 1258, 735, 1);
        expect(p.screenW).toBe(1258);
        expect(p.screenH).toBe(735);
        expect(p.viewW).toBe(1258);
        expect(p.viewH).toBe(735);
        expect(p.padX).toBe((1258 - 521) / 2);
        expect(p.padY).toBe((735 - 414) / 2);
        expect(p.filled).toBe(true);
        // The paper is never smaller than the content: view = screen / zoom ≥ layout.
        expect(p.viewW).toBeGreaterThanOrEqual(521);
        expect(p.viewH).toBeGreaterThanOrEqual(414);
    });

    it("uses floor(area) so fractional available areas never overflow by a pixel", () => {
        const p = computePaper(300, 200, 1230.7, 707.9, 1);
        expect(p.screenW).toBe(1230);
        expect(p.screenH).toBe(707);
        expect(p.viewW).toBe(1230);
        expect(p.viewH).toBe(707);
        // 1219×300 content (layout×zoom ≤ area): round(1219)=1219 ≤ 1230 → screen = floor(area) = 1230.
        expect(computePaper(1219, 300, 1230, 800, 1).screenW).toBe(1230);
        // 1219.6×300 at 100% → round = 1220 ≤ 1230 → paper = 1230 (no 1px scrollbar from rounding up).
        const near = computePaper(1219.6, 300, 1230, 800, 1);
        expect(near.screenW).toBe(1230);
        expect(near.padX).toBe((1230 - 1219.6) / 2);
    });

    it("content = area − 0.4 does not produce a scrollbar: round(layout×zoom) ≤ floor(area) → screen = floor(area)", () => {
        // area 1230.4 → floor 1230; content 1229.6 × 1 → round 1230 → still fits (equal, not larger).
        const p = computePaper(1229.6, 300, 1230.4, 800, 1);
        expect(p.screenW).toBe(1230);
        expect(p.padX).toBe((1230 - 1229.6) / 2);
        // Just above: 1230.6 → round 1231 > floor(area) 1230 → paper grows to the content size (scroll).
        const over = computePaper(1230.6, 300, 1230.4, 800, 1);
        expect(over.screenW).toBe(1231);
        expect(over.padX).toBeCloseTo((1231 - 1230.6) / 2, 10);
    });

    it("content larger than the area → paper = content screen size, pad 0, still scrollable", () => {
        const p = computePaper(2000, 1500, 1258, 735, 1);
        expect(p.screenW).toBe(2000);
        expect(p.screenH).toBe(1500);
        expect(p.viewW).toBe(2000);
        expect(p.viewH).toBe(1500);
        expect(p.padX).toBe(0);
        expect(p.padY).toBe(0);
        // filled = paper screen ≥ area (area > 0 && layout > 0) → still true; the paper simply grew past the area.
        expect(p.filled).toBe(true);
    });

    it("single-axis overflow: the overflowing axis takes the content size, the other axis still fills the area", () => {
        // Wide content (2000 > 1258) but short (300 < 735).
        const wide = computePaper(2000, 300, 1258, 735, 1);
        expect(wide.screenW).toBe(2000);
        expect(wide.padX).toBe(0);
        expect(wide.screenH).toBe(735);
        expect(wide.padY).toBe((735 - 300) / 2);
        expect(wide.filled).toBe(true);
        // Tall content (2000 > 735) but narrow (300 < 1258).
        const tall = computePaper(300, 2000, 1258, 735, 1);
        expect(tall.screenW).toBe(1258);
        expect(tall.padX).toBe((1258 - 300) / 2);
        expect(tall.screenH).toBe(2000);
        expect(tall.padY).toBe(0);
        expect(tall.filled).toBe(true);
    });

    it("holds at every zoom step 25% / 100% / 125% / 200% / 400%", () => {
        const layoutW = 521;
        const layoutH = 414;
        const areaW = 1258;
        const areaH = 735;
        for (const zoom of [0.25, 1, 1.25, 2, 4]) {
            const p = computePaper(layoutW, layoutH, areaW, areaH, zoom);
            const expectedW = Math.max(Math.round(layoutW * zoom), Math.floor(areaW));
            const expectedH = Math.max(Math.round(layoutH * zoom), Math.floor(areaH));
            expect(p.screenW).toBe(expectedW);
            expect(p.screenH).toBe(expectedH);
            expect(p.viewW).toBeCloseTo(expectedW / zoom, 10);
            expect(p.viewH).toBeCloseTo(expectedH / zoom, 10);
            expect(p.padX).toBeCloseTo((expectedW / zoom - layoutW) / 2, 10);
            expect(p.padY).toBeCloseTo((expectedH / zoom - layoutH) / 2, 10);
            // Screen is never smaller than the available area, view is never smaller than layout.
            expect(p.screenW).toBeGreaterThanOrEqual(Math.floor(areaW));
            expect(p.screenH).toBeGreaterThanOrEqual(Math.floor(areaH));
            expect(p.viewW).toBeGreaterThanOrEqual(layoutW);
            expect(p.viewH).toBeGreaterThanOrEqual(layoutH);
        }
        // 25%: paper in view units = 4 × area, screen still exactly the area; content centered (zoomed out).
        const z25 = computePaper(layoutW, layoutH, areaW, areaH, 0.25);
        expect(z25.screenW).toBe(1258);
        expect(z25.viewW).toBeCloseTo(4 * 1258, 10);
        expect(z25.filled).toBe(true);
        // 400%: content overflows → paper = 4 × content screen size (scroll, not clipped).
        const z4 = computePaper(layoutW, layoutH, areaW, areaH, 4);
        expect(z4.screenW).toBe(2084);
        expect(z4.screenH).toBe(1656);
        expect(z4.viewW).toBeCloseTo(521, 10);
        expect(z4.padX).toBeCloseTo(0, 10);
        expect(z4.filled).toBe(true);
        // 125% on the sequence sample 646×436 inside 1258×735: 808×545 fits → paper = area.
        const z125 = computePaper(646, 436, 1258, 735, 1.25);
        expect(z125.screenW).toBe(1258);
        expect(z125.screenH).toBe(735);
        expect(z125.viewW).toBeCloseTo(1258 / 1.25, 10);
    });

    it("degrades to the bare layout when area or layout is missing (jsdom / unmeasured / empty)", () => {
        const base = computePaper(521, 414, 1258, 735, 1);
        const cases: ReadonlyArray<readonly [number, number, number, number, number]> = [
            [521, 414, 0, 735, 1],
            [521, 414, 1258, 0, 1],
            [521, 414, -10, -10, 1],
            [0, 414, 1258, 735, 1],
            [521, 0, 1258, 735, 1],
            [0, 0, 1258, 735, 1]
        ];
        for (const args of cases) {
            const p = computePaper(...args);
            expect(p.viewW).toBe(args[0]);
            expect(p.viewH).toBe(args[1]);
            expect(p.screenW).toBe(Math.round(args[0] * args[4]));
            expect(p.screenH).toBe(Math.round(args[1] * args[4]));
            expect(p.padX).toBe(0);
            expect(p.padY).toBe(0);
            expect(p.filled).toBe(false);
        }
        // Unmeasured, non-unit zoom keeps the legacy screen rounding.
        const z125 = computePaper(521, 414, 0, 0, 1.25);
        expect(z125.screenW).toBe(Math.round(521 * 1.25));
        expect(z125.screenH).toBe(Math.round(414 * 1.25));
        expect(base.filled).toBe(true);
    });

    it("guards a non-positive zoom the same way the existing clientToViewPoint scale fallback does (zoom 0 / negative → 1)", () => {
        for (const zoom of [0, -2]) {
            const p = computePaper(521, 414, 1258, 735, zoom);
            expect(p.screenW).toBe(1258);
            expect(p.screenH).toBe(735);
            expect(p.viewW).toBe(1258);
            expect(p.viewH).toBe(735);
            expect(p.padX).toBe((1258 - 521) / 2);
            expect(p.padY).toBe((735 - 414) / 2);
            expect(p.filled).toBe(true);
            const raw = computePaper(521, 414, 0, 0, zoom);
            expect(raw.screenW).toBe(521);
            expect(raw.viewW).toBe(521);
            expect(raw.padX).toBe(0);
            expect(raw.filled).toBe(false);
        }
    });

    it("is pure / deterministic: same inputs → same result; filled = paper screen ≥ area, i.e. area > 0 && layout > 0", () => {
        const a = computePaper(646, 436, 1230, 707, 1);
        const b = computePaper(646, 436, 1230, 707, 1);
        expect(a).toEqual(b);
        expect(a.filled).toBe(true);
        // Paper exactly = area: filled true, pads > 0.
        expect(computePaper(1230, 707, 1230, 707, 1)).toEqual({
            viewW: 1230,
            viewH: 707,
            screenW: 1230,
            screenH: 707,
            padX: 0,
            padY: 0,
            filled: true
        });
        // Paper = content (overflow): pads 0; filled still true (screen ≥ area, area > 0 && layout > 0).
        expect(computePaper(2000, 1500, 1230, 707, 1)).toEqual({
            viewW: 2000,
            viewH: 1500,
            screenW: 2000,
            screenH: 1500,
            padX: 0,
            padY: 0,
            filled: true
        });
    });
});
