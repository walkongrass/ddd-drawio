import { describe, expect, it } from "vitest";
import { assocDashGeometry, computeClassLayout, polylineMidpoint } from "@/model/drawio/classLayout";
import type { ClassRelation, Model } from "@/model/uml/types";

function cls(id: string, name = id.toUpperCase()): Model["classifiers"][number] {
    return { id, kind: "class", packageId: null, name, abstract: false, attributes: [], methods: [] };
}

function rel(id: string, fromId: string, toId: string, extra: Partial<ClassRelation> = {}): ClassRelation {
    return { id, kind: "ASSOCIATION", fromId, toId, label: "", fromMultiplicity: "", toMultiplicity: "", ...extra };
}

describe("polylineMidpoint", () => {
    it("returns the midpoint by arc length for straight and multi-segment polylines", () => {
        expect(polylineMidpoint([{ x: 0, y: 0 }, { x: 10, y: 0 }])).toEqual({ x: 5, y: 0 });
        // Lengths 10 + 10 + 20 = 40 → half = 20 → lands at the end of the second segment.
        expect(polylineMidpoint([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 30, y: 10 }])).toEqual({ x: 10, y: 10 });
        // Lengths 10 + 10 → half = 10 → end of the first segment.
        expect(polylineMidpoint([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }])).toEqual({ x: 10, y: 0 });
        expect(polylineMidpoint([])).toEqual({ x: 0, y: 0 });
    });
});

describe("association class anchoring (§10.8 / AC-77)", () => {
    it("anchors an unassigned, non-manual association class below the relation midpoint and leaves the auto column", () => {
        const model: Model = {
            name: "M",
            packages: [],
            classifiers: [cls("a"), cls("b"), cls("c")],
            relations: [rel("r1", "a", "b", { associationClassId: "c" })]
        };
        const layout = computeClassLayout(model, "zh");
        // a, b occupy the auto column (28,28) / (28,116); c is NOT in the column (would be y=204).
        expect(layout.boxes.a).toEqual({ x: 28, y: 28, w: 152, h: 58 });
        expect(layout.boxes.b).toEqual({ x: 28, y: 116, w: 152, h: 58 });
        // Relation a→b: straight vertical (28,28..86) → (28,116..174); midpoint (104, 101).
        expect(layout.edges.r1.points).toEqual([{ x: 104, y: 86 }, { x: 104, y: 116 }]);
        // Anchor x = round(104 − 76) = 28; y = round(101 + 36) = 137 → overlaps b (gap<8) → +8 until clear → 185.
        expect(layout.boxes.c).toEqual({ x: 28, y: 185, w: 152, h: 58 });
        // Dashed geometry: relation midpoint (104, 101) → top edge of c (104, 185).
        expect(layout.assocEdges.r1).toEqual({ ax: 104, ay: 101, sx: 104, sy: 101, ex: 104, ey: 185 });
        // Page includes the anchored node (bottom 243 + margin 28).
        expect(layout.height).toBe(271);
        expect(layout.width).toBe(380);
    });

    it("subtracts the polyline midpoint of the attached relation (length-based, not vertex average)", () => {
        // a and b far apart vertically: c fits between them without overlap (step ① routes a→b straight).
        const model: Model = {
            name: "M",
            packages: [],
            classifiers: [cls("a"), cls("b"), cls("c")],
            relations: [rel("r1", "a", "b", { associationClassId: "c" })],
            layout: { classifiers: { a: { x: 100, y: 28 }, b: { x: 100, y: 400 } } }
        };
        const layout = computeClassLayout(model, "zh");
        expect(layout.boxes.a).toEqual({ x: 100, y: 28, w: 152, h: 58 });
        expect(layout.boxes.b).toEqual({ x: 100, y: 400, w: 152, h: 58 });
        expect(layout.edges.r1.route).toBe("straight");
        expect(layout.edges.r1.points).toEqual([{ x: 176, y: 86 }, { x: 176, y: 400 }]);
        // Midpoint (176, 243) → c at x = 100, y = 243 + 36 = 279 (no overlap).
        expect(layout.boxes.c).toEqual({ x: 100, y: 279, w: 152, h: 58 });
        expect(layout.assocEdges.r1).toEqual({ ax: 176, ay: 243, sx: 176, sy: 243, ex: 176, ey: 279 });
    });

    it("routes the attached relation BEFORE anchoring: the anchored node is not an obstacle for it", () => {
        const model: Model = {
            name: "M",
            packages: [],
            classifiers: [cls("a"), cls("b"), cls("c")],
            relations: [rel("r1", "a", "b", { associationClassId: "c" }), rel("r2", "a", "c")],
            layout: { classifiers: { a: { x: 100, y: 28 }, b: { x: 100, y: 400 } } }
        };
        const layout = computeClassLayout(model, "zh");
        // c ends up directly on the a–b segment (x 100..252, y 279..337); a re-route after anchoring
        // would polyline around it — the two-step rule keeps r1 straight.
        expect(layout.boxes.c).toEqual({ x: 100, y: 279, w: 152, h: 58 });
        expect(layout.edges.r1.route).toBe("straight");
        expect(layout.edges.r1.points).toEqual([{ x: 176, y: 86 }, { x: 176, y: 400 }]);
        // Relations that involve the anchored node (r2 a→c) are computed after anchoring.
        expect(layout.edges.r2.points).toEqual([{ x: 176, y: 86 }, { x: 176, y: 279 }]);
        expect(layout.assocEdges.r1).toEqual({ ax: 176, ay: 243, sx: 176, sy: 243, ex: 176, ey: 279 });
    });

    it("keeps a manually positioned association class where it is and still draws the dashed line", () => {
        const model: Model = {
            name: "M",
            packages: [],
            classifiers: [cls("a"), cls("b"), cls("c")],
            relations: [rel("r1", "a", "b", { associationClassId: "c" })],
            layout: { classifiers: { c: { x: 300, y: 40 } } }
        };
        const layout = computeClassLayout(model, "zh");
        expect(layout.boxes.a).toEqual({ x: 28, y: 28, w: 152, h: 58 });
        expect(layout.boxes.c).toEqual({ x: 300, y: 40, w: 152, h: 58 });
        // Midpoint of a→b = (104, 101) → clamped to c's box edge: (300, 98).
        expect(layout.assocEdges.r1).toEqual({ ax: 104, ay: 101, sx: 104, sy: 101, ex: 300, ey: 98 });
    });

    it("keeps a bounded contextd association class in its bounded context (no anchoring, dashed line still computed)", () => {
        const model: Model = {
            name: "M",
            packages: [{ id: "p1", parentId: null, name: "P1" }],
            classifiers: [
                cls("a"),
                cls("b"),
                { ...cls("c"), packageId: "p1" },
                cls("d")
            ],
            relations: [rel("r1", "a", "b", { associationClassId: "c" })]
        };
        const layout = computeClassLayout(model, "zh");
        const pkg = layout.pkgBoxes.p1;
        expect(pkg).toBeTruthy();
        expect(layout.boxes.c.x).toBeGreaterThanOrEqual(pkg.x);
        expect(layout.boxes.c.x + layout.boxes.c.w).toBeLessThanOrEqual(pkg.x + pkg.w);
        expect(layout.assocEdges.r1).toBeTruthy();
        // c stays inside the package and is not placed below the relation midpoint.
        expect(layout.boxes.c.y).toBeLessThan(layout.boxes.b.y);
    });

    it("starts the dashed line at the box edge when the relation midpoint falls inside the box", () => {
        // Pure geometry: midpoint (104, 101) lies inside the box (40..192, 72..130); centre (116, 101)
        // → the ray from the centre toward the midpoint is (-1, 0) → start 2px outside the left edge.
        expect(assocDashGeometry({ x: 104, y: 101 }, { x: 40, y: 72, w: 152, h: 58 })).toEqual({
            ax: 104,
            ay: 101,
            sx: 38,
            sy: 101,
            ex: 40,
            ey: 101
        });
        // Midpoint outside the box: clamped to the nearest point on the box boundary (top edge here).
        expect(assocDashGeometry({ x: 176, y: 243 }, { x: 100, y: 279, w: 152, h: 58 })).toEqual({
            ax: 176,
            ay: 243,
            sx: 176,
            sy: 243,
            ex: 176,
            ey: 279
        });
    });

    it("returns to the anchor after the manual override is cleared (reset layout)", () => {
        const base: Model = {
            name: "M",
            packages: [],
            classifiers: [cls("a"), cls("b"), cls("c")],
            relations: [rel("r1", "a", "b", { associationClassId: "c" })]
        };
        const anchored = computeClassLayout(base, "zh");
        const manual = computeClassLayout({ ...base, layout: { classifiers: { c: { x: 300, y: 40 } } } }, "zh");
        expect(manual.boxes.c.x).toBe(300);
        expect(anchored.boxes.c).toEqual({ x: 28, y: 185, w: 152, h: 58 });
    });

    it("supports chained anchoring across rounds (association class of a relation touching another anchored node)", () => {
        const model: Model = {
            name: "M",
            packages: [],
            classifiers: [cls("a"), cls("b"), cls("c"), cls("d"), cls("e")],
            relations: [
                rel("r1", "a", "b", { associationClassId: "c" }),
                rel("r2", "c", "d", { associationClassId: "e" })
            ],
            layout: { classifiers: { a: { x: 100, y: 28 }, b: { x: 100, y: 400 }, d: { x: 480, y: 28 } } }
        };
        const layout = computeClassLayout(model, "zh");
        // Round 1 anchors c (below r1 midpoint); r2 (c→d) geometry is computed afterwards.
        expect(layout.boxes.c).toEqual({ x: 100, y: 279, w: 152, h: 58 });
        expect(layout.edges.r2).toBeTruthy();
        // Round 2 anchors e below r2's polyline midpoint.
        const mid = polylineMidpoint(layout.edges.r2.points);
        expect(layout.edges.r2.points.length).toBe(2);
        const expectedX = Math.round(mid.x - 76);
        const startY = Math.round(mid.y + 36);
        expect(layout.boxes.e.x).toBe(expectedX);
        expect(layout.boxes.e.y).toBeGreaterThanOrEqual(startY);
        expect((layout.boxes.e.y - startY) % 8).toBe(0);
        expect(layout.assocEdges.r2).toMatchObject({ ax: mid.x, ay: mid.y });
    });

    it("falls back to the right of the current content when anchoring cannot resolve (cycle)", () => {
        const model: Model = {
            name: "M",
            packages: [],
            classifiers: [cls("a"), cls("b"), cls("c")],
            relations: [
                rel("r1", "a", "b", { associationClassId: "c" }),
                rel("r2", "b", "c", { associationClassId: "a" }),
                rel("r3", "c", "a", { associationClassId: "b" })
            ]
        };
        const layout = computeClassLayout(model, "zh");
        // Neither relation can be routed before anchoring → all three fall back to the right edge, in order.
        expect(layout.boxes.a).toEqual({ x: 28, y: 28, w: 152, h: 58 });
        expect(layout.boxes.b).toEqual({ x: 206, y: 28, w: 152, h: 58 });
        expect(layout.boxes.c).toEqual({ x: 384, y: 28, w: 152, h: 58 });
        expect(layout.width).toBe(384 + 152 + 28);
    });

    it("shifts the anchored node and the dashed-line points with the page normalization shift", () => {
        const model: Model = {
            name: "M",
            packages: [{ id: "pkg-neg", parentId: null, name: "P" }],
            classifiers: [cls("a"), cls("b"), cls("c")],
            relations: [rel("r1", "a", "b", { associationClassId: "c" })],
            layout: { packages: { "pkg-neg": { x: -60, y: 28 } } }
        };
        const layout = computeClassLayout(model, "zh");
        // Negative manual root package → whole diagram shifts right by 88 (28 − (−60)).
        expect(layout.shift).toEqual({ x: 88, y: 0 });
        expect(layout.boxes.a.x).toBe(116);
        expect(layout.boxes.c).toEqual({ x: 116, y: 185, w: 152, h: 58 });
        expect(layout.assocEdges.r1).toEqual({ ax: 192, ay: 101, sx: 192, sy: 101, ex: 192, ey: 185 });
    });

    it("ignores a dangling associationClassId (not in model.classifiers)", () => {
        const model: Model = {
            name: "M",
            packages: [],
            classifiers: [cls("a"), cls("b")],
            relations: [rel("r1", "a", "b", { associationClassId: "ghost" })]
        };
        const layout = computeClassLayout(model, "zh");
        expect(layout.assocEdges).toEqual({});
        expect(Object.keys(layout.boxes).sort()).toEqual(["a", "b"]);
    });
});
