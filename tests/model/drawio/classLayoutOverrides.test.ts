import { describe, expect, it } from "vitest";
import { computeClassLayout, type Box } from "@/model/drawio/classLayout";
import type { Model } from "@/model/uml/types";

function cls(id: string, name: string, packageId: string | null) {
    return { id, kind: "class" as const, packageId, name, abstract: false, attributes: [], methods: [] };
}

/** Three equal root packages (184×108 each) in one row; one class (152×58) per package. */
function threeRoots(): Model {
    return {
        name: "roots",
        packages: [
            { id: "p1", parentId: null, name: "一" },
            { id: "p2", parentId: null, name: "二" },
            { id: "p3", parentId: null, name: "三" }
        ],
        classifiers: [cls("a", "A", "p1"), cls("b", "B", "p2"), cls("c", "C", "p3")],
        relations: []
    };
}

function right(box: Box): number {
    return box.x + box.w;
}
function bottom(box: Box): number {
    return box.y + box.h;
}

describe("class layout — manual bounded context overrides (spec v1.2 §5.1)", () => {
    it("case 1 — no overrides: pure auto layout with zero shift", () => {
        const layout = computeClassLayout(threeRoots(), "zh");
        expect(layout.shift).toEqual({ x: 0, y: 0 });
        expect([layout.width, layout.height]).toEqual([660, 240]);
        expect(layout.pkgBoxes.p1).toMatchObject({ x: 28, y: 28, w: 184, h: 108 });
        expect(layout.pkgBoxes.p2).toMatchObject({ x: 238, y: 28 });
        expect(layout.pkgBoxes.p3).toMatchObject({ x: 448, y: 28 });
        expect(layout.pkgNatural.p1).toEqual({ w: 184, h: 108 });
    });

    it("case 2 — right/bottom overflow: manual root exits the auto flow and the page grows (no shift)", () => {
        const model = threeRoots();
        model.layout = { packages: { p2: { x: 900, y: 28 } } };
        const layout = computeClassLayout(model, "zh");
        expect(layout.shift).toEqual({ x: 0, y: 0 });
        // p2 floats at its override; p1 + p3 re-pack compactly (no reserve for p2).
        expect(layout.pkgBoxes.p2).toMatchObject({ x: 900, y: 28, w: 184, h: 108 });
        expect(layout.pkgBoxes.p1.x).toBe(28);
        expect(layout.pkgBoxes.p3.x).toBe(238);
        expect(layout.width).toBe(Math.ceil(900 + 184 + 28));
        expect(layout.width).toBeGreaterThan(660);
    });

    it("case 3 — left overflow: world→page shift dx = 28 − worldMinX keeps every page coordinate non-negative", () => {
        const model = threeRoots();
        model.layout = { packages: { p3: { x: -60, y: 28 } } };
        const layout = computeClassLayout(model, "zh");
        expect(layout.shift).toEqual({ x: 88, y: 0 });
        // World: auto p1 at 28, p2 at 238; manual p3 at -60..124 → worldMinX = -60 → dx = 88.
        expect(layout.pkgBoxes.p1.x).toBe(28 + 88);
        expect(layout.pkgBoxes.p2.x).toBe(238 + 88);
        expect(layout.pkgBoxes.p3.x).toBe(-60 + 88);
        expect(layout.boxes.c.x).toBe(layout.pkgBoxes.p3.x + 16);
        // Page spans worldMaxX (p2 right = 422) + dx (88) + 28 margin.
        expect(layout.width).toBe(Math.ceil(422 + 88 + 28));
        for (const box of [...Object.values(layout.boxes), ...Object.values(layout.pkgBoxes)]) {
            expect(box.x).toBeGreaterThanOrEqual(0);
            expect(right(box)).toBeLessThanOrEqual(layout.width);
        }
    });

    it("case 4 — top overflow: dy = 28 − worldMinY shifts everything down and the page grows", () => {
        const model = threeRoots();
        model.layout = { packages: { p3: { x: 28, y: -60 } } };
        const layout = computeClassLayout(model, "zh");
        expect(layout.shift).toEqual({ x: 0, y: 88 });
        expect(layout.pkgBoxes.p3.y).toBe(-60 + 88);
        expect(layout.pkgBoxes.p1.y).toBe(28 + 88);
        expect(layout.height).toBe(Math.ceil(136 + 88 + 28));
        for (const box of [...Object.values(layout.boxes), ...Object.values(layout.pkgBoxes)]) {
            expect(box.y).toBeGreaterThanOrEqual(0);
            expect(bottom(box)).toBeLessThanOrEqual(layout.height);
        }
    });

    it("case 5 — only annotation boxes overflow: page size still includes label/multiplicity boxes", () => {
        const longLabel = "长长长长长长长长长长长长长长长长长长长长";
        const model: Model = {
            name: "ann",
            packages: [{ id: "p1", parentId: null, name: "限界上下文" }],
            classifiers: [cls("a", "A", "p1"), cls("b", "B", "p1")],
            relations: [{ id: "r", kind: "ASSOCIATION", fromId: "a", toId: "b", label: longLabel, fromMultiplicity: "", toMultiplicity: "" }]
        };
        const layout = computeClassLayout(model, "zh");
        const contentRight = Math.max(...Object.values(layout.pkgBoxes).map(right), ...Object.values(layout.boxes).map(right));
        const label = layout.labelBoxes.r!;
        expect(right(label)).toBeGreaterThan(contentRight);
        expect(layout.width).toBe(Math.max(380, Math.ceil(right(label) + 28)));
        expect(layout.width).toBeGreaterThan(Math.ceil(contentRight + 28));
    });

    it("w/h-only overrides stay in the auto flow with effective size; contents re-center / leave bottom space", () => {
        const model = threeRoots();
        model.layout = { packages: { p1: { w: 320, h: 160 } } };
        const layout = computeClassLayout(model, "zh");
        expect(layout.shift).toEqual({ x: 0, y: 0 });
        expect(layout.pkgBoxes.p1).toMatchObject({ x: 28, y: 28, w: 320, h: 160 });
        expect(layout.pkgNatural.p1).toEqual({ w: 184, h: 108 });
        // Next auto root starts after the effective width 320.
        expect(layout.pkgBoxes.p2.x).toBe(28 + 320 + 26);
        // Class A is horizontally re-centered in the wider inner frame (320 − 32 − 152)/2 = 68.
        expect(layout.boxes.a).toMatchObject({ x: 28 + 16 + 68, y: 28 + 34, w: 152, h: 58 });
    });

    it("supports transient overrides merged over the model layout (drag preview)", () => {
        const model = threeRoots();
        model.layout = { packages: { p2: { x: 900, y: 28 } } };
        const transient = computeClassLayout(model, "zh", { overrides: { p2: { x: 900, y: 200 } } });
        expect(transient.pkgBoxes.p2.y).toBe(200);
        expect(transient.pkgBoxes.p2.x).toBe(900);
        // The model itself is not mutated.
        expect(model.layout!.packages!.p2).toEqual({ x: 900, y: 28 });
    });

    it("clamps nested manual bounded contexts inside the parent frame and expands the parent's natural size", () => {
        const model: Model = {
            name: "nested",
            packages: [
                { id: "parent", parentId: null, name: "父" },
                { id: "child", parentId: "parent", name: "子" }
            ],
            classifiers: [cls("p", "P", "parent"), cls("c", "C", "child")],
            relations: []
        };
        const modelWith = (override: { x?: number; y?: number; w?: number; h?: number }): Model => ({ ...model, layout: { packages: { child: override } } });
        // Override beyond the parent's natural frame expands the parent to enclose it.
        const grown = computeClassLayout(modelWith({ x: 100, y: 120, w: 260, h: 140 }), "zh");
        const parent = grown.pkgBoxes.parent;
        const child = grown.pkgBoxes.child;
        expect(parent).toMatchObject({ w: 100 + 260 + 16, h: 120 + 140 + 16 });
        expect(child).toMatchObject({ x: parent.x + 100, y: parent.y + 120, w: 260, h: 140 });
        // Child class is centered inside the resized child frame.
        expect(grown.boxes.c.x).toBe(child.x + 16 + (260 - 32 - 152) / 2);
        expect(grown.boxes.c.y).toBe(child.y + 34);
        // Negative / too-small coordinates clamp to the parent's inner bounds.
        const clamped = computeClassLayout(modelWith({ x: -50, y: 0 }), "zh");
        const cp = clamped.pkgBoxes.parent;
        const cc = clamped.pkgBoxes.child;
        expect(cc.x - cp.x).toBe(16);
        expect(cc.y - cp.y).toBe(34);
        // A child resized larger is clamped so it never leaves the parent on the right / bottom.
        const huge = computeClassLayout(modelWith({ x: 16, y: 34, w: 2000, h: 2000 }), "zh");
        const hp = huge.pkgBoxes.parent;
        const hc = huge.pkgBoxes.child;
        expect(hc.x + hc.w).toBeLessThanOrEqual(hp.x + hp.w - 16);
        expect(hc.y + hc.h).toBeLessThanOrEqual(hp.y + hp.h - 16);
        expect(hp.w).toBeGreaterThanOrEqual(16 + 2000 + 16);
    });

    it("frozen frame: keeps other roots/page fixed, lets the dragged root leave the page bounds, never shrinks the page", () => {
        const base = computeClassLayout(threeRoots(), "zh");
        const roots: Record<string, { x: number; y: number; w: number; h: number }> = {};
        for (const p of threeRoots().packages) {
            const b = base.pkgBoxes[p.id];
            roots[p.id] = { x: b.x - base.shift.x, y: b.y - base.shift.y, w: b.w, h: b.h };
        }
        const frozen = {
            roots,
            shift: { ...base.shift },
            minWidth: base.width,
            minHeight: base.height
        };
        // Drag p1 far left / up past the page origin: page coords become negative, others stay put.
        const frame = computeClassLayout(threeRoots(), "zh", { overrides: { p1: { x: -150, y: -40, w: 184, h: 108 } }, frozen });
        expect(frame.shift).toEqual({ x: 0, y: 0 });
        expect(frame.pkgBoxes.p1).toMatchObject({ x: -150, y: -40 });
        expect(frame.pkgBoxes.p2).toMatchObject({ x: 238, y: 28 });
        expect(frame.pkgBoxes.p3).toMatchObject({ x: 448, y: 28 });
        expect(frame.width).toBe(base.width);
        expect(frame.height).toBe(base.height);
    });
});
