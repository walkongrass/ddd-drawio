import { describe, expect, it } from "vitest";
import { computeClassLayout, type FrozenLayoutFrame } from "@/model/drawio/classLayout";
import type { Classifier, Model, PackageNode } from "@/model/uml/types";

function cls(id: string, name: string, packageId: string | null, extra: Partial<Classifier> = {}): Classifier {
    return { id, kind: "class", packageId, name, abstract: false, attributes: [], methods: [], ...extra };
}

function pkg(id: string, name: string, parentId: string | null = null): PackageNode {
    return { id, parentId, name };
}

/** Root package `p` with one member-less class `a` (natural 152×58). Base: p at (28,28) 184×108, a at (44,62). */
function onePkgOneClass(): Model {
    return { name: "sized", packages: [pkg("p", "限界上下文")], classifiers: [cls("a", "A", "p")], relations: [] };
}

describe("class layout — classifier w / h size override (v0.2.0 §10.10)", () => {
    it("effective box = max(natural, w/h); metrics.maxInner and the bounded context natural size follow", () => {
        const model = onePkgOneClass();
        model.layout = { classifiers: { a: { x: 20, y: 40, w: 260, h: 140 } } };
        const layout = computeClassLayout(model, "zh");
        expect(layout.shift).toEqual({ x: 0, y: 0 });
        expect(layout.boxes.a).toEqual({ x: 48, y: 68, w: 260, h: 140 });
        // Natural metrics stay the floor for rows / header; only w / h / maxInner grow (extra height = bottom whitespace).
        const metrics = layout.metrics.a;
        expect(metrics.w).toBe(260);
        expect(metrics.h).toBe(140);
        expect(metrics.headerH).toBe(30);
        expect(metrics.attrH).toBe(14);
        expect(metrics.methH).toBe(14);
        expect(metrics.maxInner).toBe(260 - 24);
        // Package natural size encloses the manual sized node: 20 + 260 + 16 × 40 + 140 + 16.
        expect(layout.pkgNatural.p).toEqual({ w: 296, h: 196 });
        expect(layout.pkgBoxes.p).toMatchObject({ x: 28, y: 28, w: 296, h: 196 });
        expect([layout.width, layout.height]).toEqual([380, 252]);
    });

    it("a w / h override below the natural content size is ignored (the floor is always the natural size)", () => {
        const model: Model = {
            name: "floor",
            packages: [pkg("p", "限界上下文")],
            classifiers: [cls("a", "A", "p", { attributes: [{ id: "m1", text: "- id: UUID" }], methods: [{ id: "m2", text: "+ f(): void" }] })],
            relations: []
        };
        // Natural: width 152, height 30 + 18 + 18 = 66.
        const natural = computeClassLayout(model, "zh");
        expect(natural.boxes.a).toMatchObject({ w: 152, h: 66 });
        model.layout = { classifiers: { a: { x: 16, y: 34, w: 100, h: 20 } } };
        const layout = computeClassLayout(model, "zh");
        expect(layout.boxes.a).toMatchObject({ w: 152, h: 66 });
        expect(layout.metrics.a.w).toBe(152);
        expect(layout.metrics.a.h).toBe(66);
        expect(layout.metrics.a.maxInner).toBe(152 - 24);
        expect(layout.pkgNatural.p).toEqual({ w: 184, h: 116 });
    });

    it("grows one axis at a time (w only / h only)", () => {
        const model = onePkgOneClass();
        model.layout = { classifiers: { a: { x: 16, y: 34, w: 300 } } };
        const wide = computeClassLayout(model, "zh");
        expect(wide.boxes.a).toMatchObject({ w: 300, h: 58 });

        const model2 = onePkgOneClass();
        model2.layout = { classifiers: { a: { x: 16, y: 34, h: 120 } } };
        const tall = computeClassLayout(model2, "zh");
        expect(tall.boxes.a).toMatchObject({ w: 152, h: 120 });
        expect(tall.metrics.a.maxInner).toBe(152 - 24);
    });

    it("nested bounded context chain: a sized manual node expands its bounded context and every ancestor (+16 padding per level)", () => {
        const model: Model = {
            name: "chain",
            packages: [pkg("p", "外层"), pkg("q", "内层", "p")],
            classifiers: [cls("a", "A", "q")],
            relations: []
        };
        model.layout = { classifiers: { a: { x: 30, y: 50, w: 400, h: 200 } } };
        const layout = computeClassLayout(model, "zh");
        // q: max(172, 30 + 400 + 16) × max(50, 50 + 200 + 16) = 446 × 266.
        expect(layout.pkgNatural.q).toEqual({ w: 446, h: 266 });
        // p: q (auto child) 446 × 266 + 32 padding → 478 × 24 + 10 + 266 + 16 = 316.
        expect(layout.pkgNatural.p).toEqual({ w: 478, h: 316 });
        expect(layout.pkgBoxes.p).toMatchObject({ x: 28, y: 28, w: 478, h: 316 });
        expect(layout.pkgBoxes.q).toMatchObject({ x: 44, y: 62, w: 446, h: 266 });
        expect(layout.boxes.a).toEqual({ x: 74, y: 112, w: 400, h: 200 });
    });

    it("root-level manual nodes: effective boxes drive page bounds and relation routing", () => {
        const model: Model = {
            name: "root",
            packages: [],
            classifiers: [cls("a", "A", null), cls("b", "B", null)],
            relations: [{ id: "r1", kind: "ASSOCIATION", fromId: "a", toId: "b", label: "", fromMultiplicity: "", toMultiplicity: "" }]
        };
        model.layout = { classifiers: { a: { x: 28, y: 28, w: 300, h: 120 }, b: { x: 400, y: 28 } } };
        const layout = computeClassLayout(model, "zh");
        expect(layout.shift).toEqual({ x: 0, y: 0 });
        expect(layout.boxes.a).toEqual({ x: 28, y: 28, w: 300, h: 120 });
        expect(layout.boxes.b).toEqual({ x: 400, y: 28, w: 152, h: 58 });
        // Page right edge = b right edge 552 + 28 margin = 580; height hits the 240 minimum.
        expect([layout.width, layout.height]).toEqual([580, 240]);
        // The straight edge starts on the effective (enlarged) right edge x = 28 + 300 = 328.
        const geo = layout.edges.r1;
        expect(geo.route).toBe("straight");
        expect(geo.start.x).toBeCloseTo(328, 5);
        expect(geo.end.x).toBeCloseTo(400, 5);
        expect(layout.metrics.a.maxInner).toBe(276);
    });

    it("frozen node drag into a bounded context expands the target and ancestors live; other elements stay frozen (§10.6 / AC-71)", () => {
        const model: Model = {
            name: "frozen-expand",
            packages: [pkg("p", "外层"), pkg("q", "内层", "p")],
            classifiers: [cls("a", "A", "q"), cls("b", "B", "q")],
            relations: []
        };
        const base = computeClassLayout(model, "zh");
        expect(base.shift).toEqual({ x: 0, y: 0 });
        const packages: FrozenLayoutFrame["packages"] = {};
        for (const p of model.packages) {
            const box = base.pkgBoxes[p.id];
            packages[p.id] = { x: box.x, y: box.y, w: box.w, h: box.h };
        }
        const nodes: NonNullable<FrozenLayoutFrame["nodes"]> = {};
        for (const c of model.classifiers) {
            if (c.id === "b") {
                continue;
            }
            const box = base.boxes[c.id];
            nodes[c.id] = { x: box.x, y: box.y, w: box.w, h: box.h };
        }
        const roots: FrozenLayoutFrame["roots"] = { p: packages.p };
        const frozen: FrozenLayoutFrame = {
            roots,
            boxes: {},
            packages,
            nodes,
            shift: { ...base.shift },
            minWidth: base.width,
            minHeight: base.height
        };
        const b = base.boxes.b;
        const q = packages.q;
        const p = packages.p;
        const out = computeClassLayout(model, "zh", { frozen, nodeOverrides: { b: { packageId: "q", x: 400, y: 300 } } });

        // Target package q expands to rel + size + 16; parent p expands to enclose q + 16.
        const qW = Math.max(q.w, 400 + b.w + 16);
        const qH = Math.max(q.h, 300 + b.h + 16);
        const pW = Math.max(p.w, Math.round(q.x + qW + 16 - p.x));
        const pH = Math.max(p.h, Math.round(q.y + qH + 16 - p.y));
        expect(qW).toBeGreaterThan(q.w);
        expect(qH).toBeGreaterThan(q.h);
        expect(out.pkgBoxes.q).toMatchObject({ x: q.x, y: q.y, w: qW, h: qH });
        expect(out.pkgBoxes.p).toMatchObject({ x: p.x, y: p.y, w: pW, h: pH });
        // The dragged node follows 1:1 (relative 400, 300 against the frozen package origin).
        expect(out.boxes.b).toEqual({ x: q.x + 400, y: q.y + 300, w: b.w, h: b.h });
        // Other nodes keep their drag-start boxes.
        expect(out.boxes.a).toEqual(base.boxes.a);
        // The page grows with the expanded content (q bottom / p bottom + margin).
        expect(out.height).toBe(Math.max(240, base.height, Math.ceil(p.y + pH + 28)));
    });

    it("a node-move transient override without w/h keeps the committed size override and expands the bounded context with it (§10.10 保留规则)", () => {
        const model = onePkgOneClass();
        model.layout = {
            packages: { p: { x: 100, y: 28 } },
            classifiers: { a: { x: 20, y: 34, w: 300, h: 150 } }
        };
        const base = computeClassLayout(model, "zh");
        expect(base.boxes.a).toMatchObject({ w: 300, h: 150 });
        // Simulate the node-move drag preview: transient override carries packageId + position only.
        const moved = computeClassLayout(model, "zh", { nodeOverrides: { a: { packageId: "p", x: 60, y: 34 } } });
        expect(moved.boxes.a).toEqual({ x: 100 + 60, y: 28 + 34, w: 300, h: 150 });
        expect(moved.metrics.a.w).toBe(300);
        expect(moved.metrics.a.h).toBe(150);
        expect(moved.metrics.a.maxInner).toBe(276);
        // Package natural size expands with the moved sized node: 60 + 300 + 16 × 34 + 150 + 16.
        expect(moved.pkgNatural.p).toEqual({ w: 376, h: 200 });
        expect(moved.pkgBoxes.p).toMatchObject({ x: 100, y: 28, w: 376, h: 200 });
    });

    it("absolute (non-transient) size override on an auto node: manual override floats out of the auto column", () => {
        const model: Model = {
            name: "auto-col",
            packages: [pkg("p", "限界上下文")],
            classifiers: [cls("a", "A", "p"), cls("b", "B", "p")],
            relations: []
        };
        const plain = computeClassLayout(model, "zh");
        expect(plain.boxes.a).toMatchObject({ x: 44, y: 62, w: 152, h: 58 });
        model.layout = { classifiers: { a: { x: 16, y: 34, w: 240, h: 100 } } };
        const layout = computeClassLayout(model, "zh");
        expect(layout.boxes.a).toEqual({ x: 44, y: 62, w: 240, h: 100 });
        // Remaining auto node b re-centers in the widened package (inner 44..284, 152 wide → x = 88).
        expect(layout.boxes.b).toMatchObject({ x: 88, y: 62, w: 152, h: 58 });
        expect(layout.pkgNatural.p).toEqual({ w: 272, h: 34 + 100 + 16 });
    });
});
