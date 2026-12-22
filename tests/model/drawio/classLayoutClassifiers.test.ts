import { describe, expect, it } from "vitest";
import { computeClassLayout, type FrozenLayoutFrame } from "@/model/drawio/classLayout";
import type { Classifier, Model } from "@/model/uml/types";
import { nodeOverridesModel } from "./umlFixtures";

function cls(id: string, name: string, packageId: string | null): Classifier {
    return { id, kind: "class", packageId, name, abstract: false, attributes: [], methods: [] };
}

/** One root package `p` with three member-less classes a, b, c (each 152×58; natural package 184×284). */
function onePkgThree(): Model {
    return {
        name: "one",
        packages: [{ id: "p", parentId: null, name: "限界上下文" }],
        classifiers: [cls("a", "A", "p"), cls("b", "B", "p"), cls("c", "C", "p")],
        relations: []
    };
}

/** Two root packages: p1 (a, b) and p2 (c). Base layout: 450×252, p1 at (28,28) 184×196, p2 at (238,28) 184×108. */
function twoPkgs(): Model {
    return {
        name: "two",
        packages: [
            { id: "p1", parentId: null, name: "限界上下文一" },
            { id: "p2", parentId: null, name: "限界上下文二" }
        ],
        classifiers: [cls("a", "A", "p1"), cls("b", "B", "p1"), cls("c", "C", "p2")],
        relations: []
    };
}

/** A root package `p` with class `a` plus one unassigned class `u`. */
function pkgAndUnassigned(): Model {
    return {
        name: "u",
        packages: [{ id: "p", parentId: null, name: "限界上下文" }],
        classifiers: [cls("a", "A", "p"), cls("u", "U", null)],
        relations: []
    };
}

function frozenFrom(layout: ReturnType<typeof computeClassLayout>, roots: string[]): FrozenLayoutFrame {
    const snap: FrozenLayoutFrame["roots"] = {};
    for (const id of roots) {
        const b = layout.pkgBoxes[id];
        snap[id] = { x: b.x - layout.shift.x, y: b.y - layout.shift.y, w: b.w, h: b.h };
    }
    return { roots: snap, boxes: {}, shift: { ...layout.shift }, minWidth: layout.width, minHeight: layout.height };
}

describe("class layout — manual classifier positions (spec v1.3 §5.7)", () => {
    it("auto layout without classifier overrides is unchanged (three classes: 184×284, stacked at y=62/150/238)", () => {
        const layout = computeClassLayout(onePkgThree(), "zh");
        expect(layout.shift).toEqual({ x: 0, y: 0 });
        expect([layout.width, layout.height]).toEqual([380, 340]);
        expect(layout.pkgBoxes.p).toMatchObject({ x: 28, y: 28, w: 184, h: 284 });
        expect(layout.boxes.a).toMatchObject({ x: 44, y: 62, w: 152, h: 58 });
        expect(layout.boxes.b).toMatchObject({ x: 44, y: 150 });
        expect(layout.boxes.c).toMatchObject({ x: 44, y: 238 });
        expect(layout.pkgNatural.p).toEqual({ w: 184, h: 284 });
    });

    it("in-bounded context manual node floats out of the auto flow and expands the bounded context natural size", () => {
        const model = onePkgThree();
        model.layout = { classifiers: { b: { x: 300, y: 200 } } };
        const layout = computeClassLayout(model, "zh");
        expect(layout.shift).toEqual({ x: 0, y: 0 });
        // Natural size grows to enclose the manual node: max(184, 300+152+16) × max(196, 200+58+16).
        expect(layout.pkgNatural.p).toEqual({ w: 468, h: 274 });
        expect(layout.pkgBoxes.p).toMatchObject({ x: 28, y: 28, w: 468, h: 274 });
        // Remaining auto nodes compact below each other and re-center in the wider frame.
        expect(layout.boxes.a).toMatchObject({ x: 186, y: 62 });
        expect(layout.boxes.c).toMatchObject({ x: 186, y: 150 });
        // Manual node placed at pkg origin + (300, 200).
        expect(layout.boxes.b).toMatchObject({ x: 328, y: 228, w: 152, h: 58 });
        expect([layout.width, layout.height]).toEqual([524, 330]);
    });

    it("clamps in-bounded context manual nodes inside the bounded context frame (low and high overrides)", () => {
        const low = onePkgThree();
        low.layout = { classifiers: { b: { x: -50, y: 0 } } };
        const l1 = computeClassLayout(low, "zh");
        // Base natural without b: 184×196; manual node clamps to the inner padding (16, 34).
        expect(l1.pkgNatural.p).toEqual({ w: 184, h: 196 });
        expect(l1.pkgBoxes.p).toMatchObject({ x: 28, y: 28, w: 184, h: 196 });
        expect(l1.boxes.b).toMatchObject({ x: 44, y: 62 });

        const high = onePkgThree();
        high.layout = { classifiers: { b: { x: 5000, y: 5000 } } };
        const l2 = computeClassLayout(high, "zh");
        // Natural size grows to max(16,5000)+152+16 × max(34,5000)+58+16 = 5168×5074.
        expect(l2.pkgNatural.p).toEqual({ w: 5168, h: 5074 });
        expect(l2.pkgBoxes.p).toMatchObject({ x: 28, y: 28, w: 5168, h: 5074 });
        // Placed at (5000, 5000) relative to the package: right/bottom stay 16px inside the frame.
        expect(l2.boxes.b).toMatchObject({ x: 5028, y: 5028 });
        expect(l2.boxes.b.x + l2.boxes.b.w).toBe(l2.pkgBoxes.p.x + l2.pkgBoxes.p.w - 16);
        expect(l2.boxes.b.y + l2.boxes.b.h).toBe(l2.pkgBoxes.p.y + l2.pkgBoxes.p.h - 16);
    });

    it("bounded context size override cannot shrink below the natural size that includes manual nodes", () => {
        const model = onePkgThree();
        model.layout = {
            packages: { p: { x: 28, y: 28, w: 600, h: 300 } },
            classifiers: { b: { x: 300, y: 200 } }
        };
        // Natural 468×274 wins over the smaller override height 300 (effH = max(274, 300) = 300) and width 600.
        const wide = computeClassLayout(model, "zh");
        expect(wide.pkgNatural.p).toEqual({ w: 468, h: 274 });
        expect(wide.pkgBoxes.p).toMatchObject({ x: 28, y: 28, w: 600, h: 300 });
        expect(wide.boxes.b).toMatchObject({ x: 328, y: 228 });

        model.layout.packages = { p: { x: 28, y: 28, w: 300, h: 200 } };
        const shrunk = computeClassLayout(model, "zh");
        // Both override dimensions are below the natural size → effective size = natural 468×274.
        expect(shrunk.pkgBoxes.p).toMatchObject({ x: 28, y: 28, w: 468, h: 274 });
        expect(shrunk.boxes.b).toMatchObject({ x: 328, y: 228 });
    });

    it("moving / resizing a bounded context keeps its manual nodes at the same relative coordinates", () => {
        const model = onePkgThree();
        model.layout = {
            packages: { p: { x: 500, y: 120 } },
            classifiers: { b: { x: 300, y: 200 } }
        };
        const moved = computeClassLayout(model, "zh");
        expect(moved.pkgBoxes.p).toMatchObject({ x: 500, y: 120, w: 468, h: 274 });
        expect(moved.boxes.b).toMatchObject({ x: 800, y: 320 });
        expect(moved.boxes.b.x - moved.pkgBoxes.p.x).toBe(300);
        expect(moved.boxes.b.y - moved.pkgBoxes.p.y).toBe(200);
        // Auto nodes stay centered inside the wider frame relative to the moved package.
        expect(moved.boxes.a).toMatchObject({ x: 500 + 158, y: 120 + 34 });

        model.layout.packages = { p: { x: 28, y: 28, w: 640, h: 420 } };
        const resized = computeClassLayout(model, "zh");
        expect(resized.pkgBoxes.p).toMatchObject({ x: 28, y: 28, w: 640, h: 420 });
        expect(resized.boxes.b.x - resized.pkgBoxes.p.x).toBe(300);
        expect(resized.boxes.b.y - resized.pkgBoxes.p.y).toBe(200);
    });

    it("nested bounded contexts grow step by step to enclose a manual node", () => {
        const model: Model = {
            name: "nested",
            packages: [
                { id: "parent", parentId: null, name: "父" },
                { id: "child", parentId: "parent", name: "子" }
            ],
            classifiers: [cls("x", "X", "child")],
            relations: [],
            layout: { classifiers: { x: { x: 300, y: 200 } } }
        };
        const layout = computeClassLayout(model, "zh");
        // Child natural: max(184, 300+152+16) × max(108, 200+58+16) = 468×274.
        expect(layout.pkgNatural.child).toEqual({ w: 468, h: 274 });
        // Parent natural: child + 32 padding × 34 top + child height + 16 bottom = 500×324.
        expect(layout.pkgNatural.parent).toEqual({ w: 500, h: 324 });
        expect(layout.pkgBoxes.child).toMatchObject({ x: 28 + 16, y: 28 + 34, w: 468, h: 274 });
        expect(layout.boxes.x).toMatchObject({ x: 28 + 16 + 300, y: 28 + 34 + 200 });
    });

    it("root-level (unassigned) manual node leaves the auto unassigned column and is placed at world coordinates", () => {
        // Base: unassigned column + package p are laid out side by side from x=28.
        const base = computeClassLayout(pkgAndUnassigned(), "zh");
        expect(base.boxes.u).toMatchObject({ x: 28, y: 28 });
        expect(base.pkgBoxes.p).toMatchObject({ x: 206, y: 28 });

        // Positive override: no auto unassigned column remains, p moves to x=28, node floats at (300, 28).
        const positive = pkgAndUnassigned();
        positive.layout = { classifiers: { u: { x: 300, y: 28 } } };
        const lp = computeClassLayout(positive, "zh");
        expect(lp.shift).toEqual({ x: 0, y: 0 });
        expect(lp.pkgBoxes.p).toMatchObject({ x: 28, y: 28, w: 184, h: 108 });
        expect(lp.boxes.u).toMatchObject({ x: 300, y: 28, w: 152, h: 58 });
        expect([lp.width, lp.height]).toEqual([480, 240]);
    });

    it("root-level manual node with negative world coordinates triggers dx/dy normalization (all page coords ≥ 0)", () => {
        const model = pkgAndUnassigned();
        model.layout = { classifiers: { u: { x: -60, y: -40 } } };
        const layout = computeClassLayout(model, "zh");
        // World: p at (28,28), u at (-60,-40) → dx = 28−(-60) = 88, dy = 28−(-40) = 68.
        expect(layout.shift).toEqual({ x: 88, y: 68 });
        expect(layout.boxes.u).toMatchObject({ x: 28, y: 28, w: 152, h: 58 });
        expect(layout.pkgBoxes.p).toMatchObject({ x: 116, y: 96, w: 184, h: 108 });
        expect(layout.boxes.a).toMatchObject({ x: 116 + 16, y: 96 + 34 });
        // Page grows to include everything with the 28px margin (min sizes still apply).
        expect([layout.width, layout.height]).toEqual([380, 240]);
        for (const box of [...Object.values(layout.boxes), ...Object.values(layout.pkgBoxes)]) {
            expect(box.x).toBeGreaterThanOrEqual(0);
            expect(box.y).toBeGreaterThanOrEqual(0);
            expect(box.x + box.w).toBeLessThanOrEqual(layout.width);
            expect(box.y + box.h).toBeLessThanOrEqual(layout.height);
        }
    });

    it("mixed auto and manual unassigned nodes: only auto nodes join the unassigned column", () => {
        const model: Model = {
            name: "mix",
            packages: [{ id: "p", parentId: null, name: "限界上下文" }],
            classifiers: [cls("a", "A", "p"), cls("u1", "U1", null), cls("u2", "U2", null)],
            relations: [],
            layout: { classifiers: { u2: { x: 400, y: 28 } } }
        };
        const layout = computeClassLayout(model, "zh");
        // Auto column holds only u1 → column height 58 (not 58 + 30 + 58).
        expect(layout.boxes.u1).toMatchObject({ x: 28, y: 28 });
        // p follows the narrower auto column: 28 + 152 + 26 = 206.
        expect(layout.pkgBoxes.p).toMatchObject({ x: 206, y: 28 });
        expect(layout.boxes.u2).toMatchObject({ x: 400, y: 28 });
        expect([layout.width, layout.height]).toEqual([580, 240]);
    });

    it("transient nodeOverrides win over committed overrides and can move a node into another bounded context", () => {
        // Base: p1 (×2 classes) 184×196 at (28,28), p2 184×108 at (238,28), page 450×252.
        const base = computeClassLayout(twoPkgs(), "zh");
        expect(base.pkgBoxes.p1).toMatchObject({ x: 28, y: 28, w: 184, h: 196 });
        expect(base.pkgBoxes.p2).toMatchObject({ x: 238, y: 28, w: 184, h: 108 });
        expect([base.width, base.height]).toEqual([450, 252]);

        // Committed override: b manual in p1 at (300, 100) → p1 grows to 468×174, p2 starts at 28+468+26=522.
        const committedModel = twoPkgs();
        committedModel.layout = { classifiers: { b: { x: 300, y: 100 } } };
        const committed = computeClassLayout(committedModel, "zh");
        expect(committed.pkgBoxes.p1).toMatchObject({ x: 28, y: 28, w: 468, h: 174 });
        expect(committed.pkgBoxes.p2).toMatchObject({ x: 522, y: 28 });
        expect(committed.boxes.b).toMatchObject({ x: 328, y: 128 });
        expect(committed.boxes.a).toMatchObject({ x: 186, y: 62 });

        // Transient override wins: b moves into p2 at relative (20, 40) → p2 natural 188×114, placed at 238,28.
        const trans = computeClassLayout(committedModel, "zh", {
            nodeOverrides: { b: { packageId: "p2", x: 20, y: 40 } }
        });
        expect(trans.pkgBoxes.p1).toMatchObject({ x: 28, y: 28, w: 184, h: 108 }); // only a remains
        expect(trans.pkgBoxes.p2).toMatchObject({ x: 238, y: 28, w: 188, h: 114 });
        expect(trans.boxes.b).toMatchObject({ x: 238 + 20, y: 28 + 40 });
        expect(trans.boxes.c).toMatchObject({ x: 256, y: 62 });
        expect([trans.width, trans.height]).toEqual([454, 240]);
        // The model itself is untouched.
        expect(committedModel.layout!.classifiers!.b).toEqual({ x: 300, y: 100 });
    });

    it("frozen frame + transient nodeOverride: other roots and the page stay fixed while the dragged node may go negative", () => {
        const base = computeClassLayout(twoPkgs(), "zh");
        const frozen = frozenFrom(base, ["p1", "p2"]);
        const dragged = twoPkgs();
        const layout = computeClassLayout(dragged, "zh", {
            frozen,
            nodeOverrides: { b: { packageId: null, x: -60, y: 300 } }
        });
        // Frozen roots keep their drag-start frame (p1 stays 184×196 even though only a is auto now).
        expect(layout.shift).toEqual({ x: 0, y: 0 });
        expect(layout.pkgBoxes.p1).toMatchObject({ x: 28, y: 28, w: 184, h: 196 });
        expect(layout.pkgBoxes.p2).toMatchObject({ x: 238, y: 28, w: 184, h: 108 });
        expect(layout.boxes.a).toMatchObject({ x: 44, y: 62 });
        expect(layout.boxes.c).toMatchObject({ x: 254, y: 62 });
        // Dragged node follows the transient world position, negative page coordinates allowed during the drag.
        expect(layout.boxes.b).toMatchObject({ x: -60, y: 300, w: 152, h: 58 });
        // Page never shrinks below the frozen minimum, grows for content beyond it.
        expect(layout.width).toBe(450);
        expect(layout.height).toBe(386);
    });

    it("full-scene frozen frame (v1.3 node drag): other nodes and bounded context frames stay at the drag-start snapshot", () => {
        const base = computeClassLayout(onePkgThree(), "zh");
        const frozen: FrozenLayoutFrame = {
            roots: { p: { x: 28, y: 28, w: 184, h: 284 } },
            boxes: {},
            packages: { p: { x: 28, y: 28, w: 184, h: 284 } },
            nodes: {
                a: { x: 44, y: 62, w: 152, h: 58 },
                c: { x: 44, y: 238, w: 152, h: 58 }
            },
            shift: { x: 0, y: 0 },
            minWidth: base.width,
            minHeight: base.height
        };
        // Drag b inside the same package: package frame stays 184×284, a and c do not re-center / compact.
        const inside = computeClassLayout(onePkgThree(), "zh", {
            frozen,
            nodeOverrides: { b: { packageId: "p", x: 16, y: 100 } }
        });
        expect(inside.pkgBoxes.p).toMatchObject({ x: 28, y: 28, w: 184, h: 284 });
        expect(inside.boxes.a).toMatchObject({ x: 44, y: 62 });
        expect(inside.boxes.c).toMatchObject({ x: 44, y: 238 });
        expect(inside.boxes.b).toMatchObject({ x: 44, y: 128, w: 152, h: 58 });
        expect(inside.shift).toEqual({ x: 0, y: 0 });
        expect([inside.width, inside.height]).toEqual([380, 340]);

        // Drag b out to a negative world position: a / c / package stay frozen, the page grows only downward.
        const out = computeClassLayout(onePkgThree(), "zh", {
            frozen,
            nodeOverrides: { b: { packageId: null, x: -60, y: 300 } }
        });
        expect(out.boxes.b).toMatchObject({ x: -60, y: 300, w: 152, h: 58 });
        expect(out.boxes.a).toMatchObject({ x: 44, y: 62 });
        expect(out.boxes.c).toMatchObject({ x: 44, y: 238 });
        expect(out.pkgBoxes.p).toMatchObject({ x: 28, y: 28, w: 184, h: 284 });
        expect(out.shift).toEqual({ x: 0, y: 0 });
        expect([out.width, out.height]).toEqual([380, 386]);
    });

    it("full-scene frozen frame freezes nested bounded context frames and their auto nodes too", () => {
        const model: Model = {
            name: "nested",
            packages: [
                { id: "parent", parentId: null, name: "父" },
                { id: "child", parentId: "parent", name: "子" }
            ],
            classifiers: [cls("x", "X", "child"), cls("y", "Y", "child")],
            relations: []
        };
        const base = computeClassLayout(model, "zh");
        const sh = base.shift;
        const worldPkg = (id: string) => {
            const b = base.pkgBoxes[id];
            return { x: b.x - sh.x, y: b.y - sh.y, w: b.w, h: b.h };
        };
        const worldNode = (id: string) => {
            const b = base.boxes[id];
            return { x: b.x - sh.x, y: b.y - sh.y, w: b.w, h: b.h };
        };
        const frozen: FrozenLayoutFrame = {
            roots: { parent: worldPkg("parent") },
            boxes: {},
            packages: { parent: worldPkg("parent"), child: worldPkg("child") },
            nodes: { y: worldNode("y") },
            shift: { ...sh },
            minWidth: base.width,
            minHeight: base.height
        };
        const layout = computeClassLayout(model, "zh", {
            frozen,
            nodeOverrides: { x: { packageId: "child", x: 16, y: 120 } }
        });
        // Child frame and the auto sibling y keep their drag-start snapshot while x moves to (16, 120).
        expect(layout.pkgBoxes.child).toMatchObject({ w: base.pkgBoxes.child.w, h: base.pkgBoxes.child.h });
        expect(layout.boxes.y.x).toBe(base.boxes.y.x);
        expect(layout.boxes.y.y).toBe(base.boxes.y.y);
        expect(layout.boxes.x.x).toBe(base.pkgBoxes.child.x + 16);
        expect(layout.boxes.x.y).toBe(base.pkgBoxes.child.y + 120);
    });

    it("locks the seventh golden fixture geometry (in-bounded context manual node + root negative x/y)", () => {
        const layout = computeClassLayout(nodeOverridesModel(), "zh");
        // Root manual node at world (-60,-40) drives dx=88, dy=68; its page cell is non-negative.
        expect(layout.shift).toEqual({ x: 88, y: 68 });
        expect(layout.boxes["n-product"]).toMatchObject({ x: 28, y: 28, w: 185, h: 102 });
        // In-package manual node expands 订单包 to enclose (420+152+16) × (360+102+16) and stays relative.
        expect(layout.pkgNatural["pkg-order"]).toEqual({ w: 588, h: 478 });
        expect(layout.pkgBoxes["pkg-order"]).toMatchObject({ x: 116, y: 96, w: 588, h: 478 });
        expect(layout.boxes["n-order-item"]).toMatchObject({ x: 116 + 420, y: 96 + 360, w: 152, h: 102 });
        // Page size includes both manual nodes.
        expect([layout.width, layout.height]).toEqual([930, 964]);
    });
});
