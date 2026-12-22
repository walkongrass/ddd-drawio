import { describe, expect, it } from "vitest";
import { legalizeModel } from "@/model/drawio/avoidance";
import { computeClassLayout } from "@/model/drawio/classLayout";
import { freezePackageDrag, type PackageDragPins } from "@/model/drawio/packageDrag";
import { createSampleModel } from "@/model/uml/sample";
import type { Classifier, MemberLine, Model, PackageNode } from "@/model/uml/types";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function lines(prefix: string, texts: string[]): MemberLine[] {
    return texts.map((text, index) => ({ id: `${prefix}-${index + 1}`, text }));
}

function cls(id: string, name: string, packageId: string | null, attrs: string[] = [], methods: string[] = []): Classifier {
    return { id, kind: "class", packageId, name, abstract: false, attributes: lines(`${id}-a`, attrs), methods: lines(`${id}-m`, methods) };
}

function pkg(id: string, name: string, parentId: string | null = null): PackageNode {
    return { id, parentId, name };
}

/**
 * Two root packages: p (nested c1/c2/c3 + own nodes n1/n2; x1 lives in c2), q (nested q1 with m1);
 * an automatic unassigned node u1.
 */
function complexModel(): Model {
    return {
        name: "complex",
        packages: [pkg("p", "P"), pkg("c1", "C1", "p"), pkg("c2", "C2", "p"), pkg("c3", "C3", "p"), pkg("q", "Q"), pkg("q1", "Q1", "q")],
        classifiers: [
            cls("n1", "N1", "p", ["- a: int"]),
            cls("n2", "N2", "p", ["- b: int", "- c: int"]),
            cls("m1", "M1", "q1", ["- d: int"]),
            cls("u1", "U1", null, ["- e: int"]),
            cls("x1", "X1", "c2", ["- f: int"])
        ],
        relations: []
    };
}

/** Applies the pinned snapshot + the active override + the solver result like the commit layer does. */
function commitCandidate(
    model: Model,
    pkgId: string,
    active: { x: number; y: number },
    pins: PackageDragPins,
    opts: { push?: boolean; movePkg?: string; movePkgStart?: { x: number; y: number } } = {}
): Model {
    const base: Model = {
        ...model,
        layout: {
            ...(model.layout ?? {}),
            packages: { ...pins.packages, [pkgId]: { ...(model.layout?.packages?.[pkgId] ?? {}), ...active } },
            classifiers: { ...(model.layout?.classifiers ?? {}), ...pins.classifiers }
        }
    };
    const result = legalizeModel(base, "zh", [`pkg:${pkgId}`], opts);
    return {
        ...model,
        layout: {
            ...(model.layout ?? {}),
            packages: { ...pins.packages, [pkgId]: { ...(model.layout?.packages?.[pkgId] ?? {}), ...active }, ...result.packages },
            classifiers: { ...(model.layout?.classifiers ?? {}), ...pins.classifiers, ...result.classifiers }
        }
    };
}

/** World-coordinate boxes (page box − normalization shift) for every package and node. */
function worldBoxes(model: Model): { pkgs: Record<string, string>; nodes: Record<string, string> } {
    const lay = computeClassLayout(model);
    const sh = lay.shift;
    return {
        pkgs: Object.fromEntries(Object.entries(lay.pkgBoxes).map(([id, b]) => [id, `${b.x - sh.x},${b.y - sh.y} ${b.w}x${b.h}`])),
        nodes: Object.fromEntries(Object.entries(lay.boxes).map(([id, b]) => [id, `${b.x - sh.x},${b.y - sh.y} ${b.w}x${b.h}`]))
    };
}

// ---------------------------------------------------------------------------
// Root package drag
// ---------------------------------------------------------------------------

describe("freezeBounded ContextDrag — root bounded context (v1.11 §2.5 / §5.7 / §17.3, #102)", () => {
    it("pins every other automatic root bounded context and automatic unassigned node at snapshot world coordinates", () => {
        const model = complexModel();
        const lay = computeClassLayout(model);
        const res = freezePackageDrag(model, lay, "p");
        expect(res).not.toBeNull();
        const { frozen, pins } = res!;
        // Pins: the other automatic root (q, world coords) + the automatic unassigned node (u1, world coords).
        expect(pins.packages).toEqual({ q: { x: 836, y: 28 } });
        expect(pins.classifiers).toEqual({ u1: { x: 28, y: 28 } });
        // Frozen preview frame: all root packages at their snapshot world box (with size); unassigned boxes frozen.
        expect(frozen.roots).toEqual({
            p: { x: 206, y: 28, w: 604, h: 350 },
            q: { x: 836, y: 28, w: 216, h: 162 }
        });
        expect(frozen.boxes).toEqual({ u1: { x: 28, y: 28, w: 152, h: 62 } });
        expect(frozen.nodeOverrides ?? {}).toEqual({});
        expect(frozen.shift).toEqual({ x: 0, y: 0 });
        expect(frozen.minWidth).toBe(lay.width);
        expect(frozen.minHeight).toBe(lay.height);
    });

    it("sample model: dragging 商品 pins 订单 (28,28) and 支付 (629,28); no unassigned nodes", () => {
        const model = createSampleModel();
        const lay = computeClassLayout(model);
        const res = freezePackageDrag(model, lay, "pkg-product")!;
        expect(res.pins).toEqual({ packages: { "pkg-order": { x: 28, y: 28 }, "pkg-pay": { x: 629, y: 28 } }, classifiers: {} });
        expect(res.frozen.roots["pkg-order"]).toEqual({ x: 28, y: 28, w: 332, h: 338 });
        expect(res.frozen.roots["pkg-pay"]).toEqual({ x: 629, y: 28, w: 372, h: 336 });
        expect(res.frozen.roots["pkg-product"]).toEqual({ x: 386, y: 28, w: 217, h: 152 });
        expect(res.frozen.boxes).toEqual({});
    });

    it("commit simulation: dragged 商品 moves; 订单 / 支付 and their nodes keep every world box", () => {
        const model = createSampleModel();
        const lay0 = computeClassLayout(model);
        const before = worldBoxes(model);
        const pins = freezePackageDrag(model, lay0, "pkg-product")!.pins;
        const next = commitCandidate(model, "pkg-product", { x: 416, y: 372 }, pins);
        const after = worldBoxes(next);
        for (const id of ["pkg-order", "pkg-pay"]) {
            expect(after.pkgs[id]).toBe(before.pkgs[id]);
        }
        for (const id of ["n-order-item", "n-order", "n-channel", "n-card", "n-alipay"]) {
            expect(after.nodes[id]).toBe(before.nodes[id]);
        }
        expect(after.pkgs["pkg-product"]).toBe("416,372 217x152");
        expect(after.nodes["n-product"]).toBe("432,406 185x102");
        expect(globalThis.Object.keys(next.layout?.packages ?? {}).sort()).toEqual(["pkg-order", "pkg-pay", "pkg-product"]);
    });
});

// ---------------------------------------------------------------------------
// Nested package drag
// ---------------------------------------------------------------------------

describe("freezeBounded ContextDrag — nested bounded context (v1.11 §2.5 / §5.7, #102)", () => {
    it("freezes the ancestor chain without w/h, pins automatic siblings and own nodes parent-relative", () => {
        const model = complexModel();
        const lay = computeClassLayout(model);
        const res = freezePackageDrag(model, lay, "c1")!;
        const { frozen, pins } = res;
        // Frozen preview frame: ancestor root p without w/h (its natural size follows the dragged child);
        // the other root q with its snapshot size; dragged child + automatic siblings parent-relative.
        expect(frozen.roots).toEqual({
            p: { x: 206, y: 28 },
            q: { x: 836, y: 28, w: 216, h: 162 },
            c1: { x: 16, y: 34 },
            c2: { x: 210, y: 34 },
            c3: { x: 416, y: 34 }
        });
        // Automatic own nodes of the ancestor are pinned via transient nodeOverrides (with packageId).
        expect(frozen.nodeOverrides).toEqual({
            n1: { packageId: "p", x: 226, y: 162 },
            n2: { packageId: "p", x: 226, y: 254 }
        });
        expect(frozen.boxes).toEqual({ u1: { x: 28, y: 28, w: 152, h: 62 } });
        // Commit pins: every automatic root package (world) + automatic siblings/own nodes (parent-relative)
        // + automatic unassigned node; the dragged package itself is never pinned.
        expect(pins.packages).toEqual({
            p: { x: 206, y: 28 },
            q: { x: 836, y: 28 },
            c2: { x: 210, y: 34 },
            c3: { x: 416, y: 34 }
        });
        expect(pins.classifiers).toEqual({
            n1: { x: 226, y: 162 },
            n2: { x: 226, y: 254 },
            u1: { x: 28, y: 28 }
        });
    });

    it("nested drag commit: only the dragged child moves; parent, siblings, own nodes and other roots stay", () => {
        const model = complexModel();
        const lay0 = computeClassLayout(model);
        const before = worldBoxes(model);
        const pins = freezePackageDrag(model, lay0, "c1")!.pins;
        const next = commitCandidate(model, "c1", { x: 16, y: 200 }, pins);
        const after = worldBoxes(next);
        for (const id of ["p", "c2", "c3", "q", "q1"]) {
            expect(after.pkgs[id], id).toBe(before.pkgs[id]);
        }
        for (const id of ["n1", "n2", "x1", "m1", "u1"]) {
            expect(after.nodes[id], id).toBe(before.nodes[id]);
        }
        // Dragged child sits at parent-relative (16, 200): abs (206+16, 28+200) = (222, 228).
        expect(after.pkgs["c1"]).toBe("222,228 172x50");
    });

    it("nested drag growing the parent rightwards: the dragged child yields; other roots stay pinned", () => {
        const model = complexModel();
        const lay0 = computeClassLayout(model);
        const before = worldBoxes(model);
        const pins = freezePackageDrag(model, lay0, "c1")!.pins;
        // Dropped at rel (1000,34) the parent would grow over the pinned root q → the dragged child yields
        // to the nearest spot clearing q (movePkg path), q / q1 / m1 and every sibling stay put.
        const next = commitCandidate(model, "c1", { x: 1000, y: 34 }, pins, { movePkg: "c1", movePkgStart: { x: 16, y: 34 } });
        const after = worldBoxes(next);
        expect(after.pkgs.q).toBe(before.pkgs.q);
        expect(after.pkgs.q1).toBe(before.pkgs.q1);
        expect(after.nodes.m1).toBe(before.nodes.m1);
        expect(after.nodes.u1).toBe(before.nodes.u1);
        expect(after.nodes.n1).toBe(before.nodes.n1);
        expect(after.nodes.n2).toBe(before.nodes.n2);
        expect(after.pkgs.c2).toBe(before.pkgs.c2);
        expect(after.pkgs.c3).toBe(before.pkgs.c3);
        // Yielded to parent-relative (432, 98) — below the pinned sibling c3 and narrow enough for p to
        // clear q (p 620 wide → right 826, gap 10 to q at 836).
        expect(after.pkgs.c1).toBe(`${206 + 432},${28 + 98} 172x50`);
        expect(after.pkgs.p).toBe(`206,28 620x350`);
    });

    it("deeper nesting: pins the automatic siblings and own nodes of every ancestor level", () => {
        const model: Model = {
            name: "deep",
            packages: [
                pkg("R", "R"),
                pkg("A", "A", "R"),
                pkg("A2", "A2", "R"),
                pkg("B", "B", "A"),
                pkg("B2", "B2", "A"),
                pkg("C", "C", "B")
            ],
            classifiers: [cls("r1", "R1", "R"), cls("a1", "A1", "A"), cls("b1", "B1", "B")],
            relations: []
        };
        const lay = computeClassLayout(model);
        const res = freezePackageDrag(model, lay, "B")!;
        const R = lay.pkgBoxes.R;
        const A = lay.pkgBoxes.A;
        // Frozen: R and A are ancestor chain entries without w/h; siblings A2 / B2 parent-relative; C is
        // inside the dragged package (not frozen); own nodes of R and A via nodeOverrides (with packageId).
        expect(res.frozen.roots.R).toEqual({ x: R.x, y: R.y });
        expect(res.frozen.roots.A).toEqual({ x: A.x - R.x, y: A.y - R.y });
        expect(res.frozen.roots.A2).toEqual({ x: lay.pkgBoxes.A2.x - R.x, y: lay.pkgBoxes.A2.y - R.y });
        expect(res.frozen.roots.B2).toEqual({ x: lay.pkgBoxes.B2.x - A.x, y: lay.pkgBoxes.B2.y - A.y });
        expect(res.frozen.roots.C).toBeUndefined();
        expect(Object.keys(res.frozen.nodeOverrides ?? {}).sort()).toEqual(["a1", "r1"]);
        expect(res.frozen.nodeOverrides!.r1).toEqual({ packageId: "R", x: lay.boxes.r1.x - R.x, y: lay.boxes.r1.y - R.y });
        expect(res.frozen.nodeOverrides!.a1).toEqual({ packageId: "A", x: lay.boxes.a1.x - A.x, y: lay.boxes.a1.y - A.y });
        // Pins: automatic ancestors + sibling packages + own nodes; descendants of the dragged package are not pinned.
        expect(res.pins.packages).toEqual({
            R: { x: R.x, y: R.y },
            A: { x: A.x - R.x, y: A.y - R.y },
            A2: { x: lay.pkgBoxes.A2.x - R.x, y: lay.pkgBoxes.A2.y - R.y },
            B2: { x: lay.pkgBoxes.B2.x - A.x, y: lay.pkgBoxes.B2.y - A.y }
        });
        expect(res.pins.classifiers).toEqual({
            r1: { x: lay.boxes.r1.x - R.x, y: lay.boxes.r1.y - R.y },
            a1: { x: lay.boxes.a1.x - A.x, y: lay.boxes.a1.y - A.y }
        });
    });
});

// ---------------------------------------------------------------------------
// Manual shapes, anchored association classes
// ---------------------------------------------------------------------------

describe("freezeBounded ContextDrag — manual shapes, committed size, anchored association classes", () => {
    it("skips manual bounded contexts / nodes; ancestors keep their committed w/h in the frozen frame", () => {
        const model = complexModel();
        // p is manual with a stored size; c2 is a manual child (placed clear of the auto row); q stays automatic.
        model.layout = { packages: { p: { x: 206, y: 28, w: 800, h: 400 }, c2: { x: 500, y: 34 } } };
        const lay = computeClassLayout(model);
        const res = freezePackageDrag(model, lay, "c1")!;
        // Ancestor p is manual: frozen entry keeps its committed w/h (frozen wins over committed).
        expect(res.frozen.roots.p).toEqual({ x: 206, y: 28, w: 800, h: 400 });
        // Committed shapes are never pinned again; the remaining automatic root q is pinned at its snapshot.
        expect(res.pins.packages.p).toBeUndefined();
        expect(res.pins.packages.c2).toBeUndefined();
        expect(res.pins.packages.q).toEqual({ x: lay.pkgBoxes.q.x - lay.shift.x, y: lay.pkgBoxes.q.y - lay.shift.y });
        // The remaining automatic sibling c3 is pinned at its snapshot parent-relative spot.
        expect(res.pins.packages.c3).toEqual({ x: lay.pkgBoxes.c3.x - lay.pkgBoxes.p.x, y: lay.pkgBoxes.c3.y - lay.pkgBoxes.p.y });
        expect(res.pins.classifiers.n1).toBeDefined();
        expect(res.pins.classifiers.u1).toEqual({ x: 28, y: 28 });
    });

    it("root drag of a manual bounded context does not pin already-manual roots; automatic ones are pinned", () => {
        const model = complexModel();
        model.layout = { packages: { q: { x: 900, y: 100 } } };
        const lay = computeClassLayout(model);
        const res = freezePackageDrag(model, lay, "p")!;
        expect(res.pins.packages).toEqual({});
        expect(res.pins.classifiers).toEqual({ u1: { x: 28, y: 28 } });
    });

    it("never pins an anchored association class (unassigned, attached as associationClassId)", () => {
        const model = complexModel();
        model.classifiers.push(cls("anchor", "Anchor", null));
        model.relations.push({
            id: "rel-a",
            kind: "ASSOCIATION",
            fromId: "n1",
            toId: "n2",
            label: "",
            fromMultiplicity: "",
            toMultiplicity: "",
            associationClassId: "anchor"
        });
        const lay = computeClassLayout(model);
        const res = freezePackageDrag(model, lay, "p")!;
        expect(res.pins.classifiers.anchor).toBeUndefined();
        expect(res.pins.classifiers.u1).toBeDefined();
        // Anchored association classes are not treated as regular manual nodes during the drag either.
        expect(res.frozen.nodeOverrides?.anchor).toBeUndefined();
    });
});
