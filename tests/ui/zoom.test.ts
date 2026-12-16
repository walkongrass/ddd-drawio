import { describe, expect, it } from "vitest";
import {
    ZOOM_MAX,
    ZOOM_MIN,
    ZOOM_PRESETS,
    clampZoom,
    clientToViewPoint,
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
});
