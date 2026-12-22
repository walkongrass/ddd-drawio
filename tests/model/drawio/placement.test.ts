import { describe, expect, it } from "vitest";
import { computeClassLayout } from "@/model/drawio/classLayout";
import { CREATE_GAP, findFreeSpot, innermostPackageAt, newElementSize, ringOffsets } from "@/model/drawio/placement";
import type { Classifier, Model, PackageNode } from "@/model/uml/types";

function cls(id: string, name: string, packageId: string | null): Classifier {
    return { id, kind: "class", packageId, name, abstract: false, attributes: [], methods: [] };
}

function pkg(id: string, name: string, parentId: string | null = null): PackageNode {
    return { id, parentId, name };
}

function gapOk(
    a: { x: number; y: number; w: number; h: number },
    b: { x: number; y: number; w: number; h: number },
    gap = CREATE_GAP
): boolean {
    return !(a.x < b.x + b.w + gap && a.x + a.w + gap > b.x && a.y < b.y + b.h + gap && a.y + a.h + gap > b.y);
}

describe("placement helpers (v0.2.0 §10.2 / AC-59)", () => {
    it("newElementSize: new class 152×58, new interface 152×72, new bounded context 172×50 (zh and en)", () => {
        expect(newElementSize({ kind: "class", name: "新类" }, "zh")).toEqual({ w: 152, h: 58 });
        expect(newElementSize({ kind: "interface", name: "新接口" }, "zh")).toEqual({ w: 152, h: 72 });
        expect(newElementSize({ kind: "pkg", name: "新限界上下文" }, "zh")).toEqual({ w: 172, h: 50 });
        expect(newElementSize({ kind: "class", name: "New class" }, "en")).toEqual({ w: 152, h: 58 });
        expect(newElementSize({ kind: "interface", name: "New interface" }, "en")).toEqual({ w: 152, h: 72 });
        expect(newElementSize({ kind: "pkg", name: "New bounded context" }, "en")).toEqual({ w: 219, h: 50 });
    });

    it("ringOffsets(1): dx²+dy² ascending, then dy (up), then dx (left)", () => {
        expect(ringOffsets(1)).toEqual([
            [0, -1],
            [-1, 0],
            [1, 0],
            [0, 1],
            [-1, -1],
            [1, -1],
            [-1, 1],
            [1, 1]
        ]);
    });

    it("ringOffsets(k) lists exactly the 8k Chebyshev-ring cells in deterministic order", () => {
        for (const k of [1, 2, 3, 7, 20]) {
            const cells = ringOffsets(k);
            expect(cells).toHaveLength(8 * k);
            expect(new Set(cells.map(([dx, dy]) => `${dx},${dy}`)).size).toBe(8 * k);
            for (const [dx, dy] of cells) {
                expect(Math.max(Math.abs(dx), Math.abs(dy))).toBe(k);
            }
            const sorted = [...cells].sort(
                (a, b) => a[0] * a[0] + a[1] * a[1] - (b[0] * b[0] + b[1] * b[1]) || a[1] - b[1] || a[0] - b[0]
            );
            expect(cells).toEqual(sorted);
        }
        expect(ringOffsets(20).slice(0, 4)).toEqual([
            [0, -20],
            [-20, 0],
            [20, 0],
            [0, 20]
        ]);
    });

    it("innermostBounded ContextAt: deepest bounded context wins, outside → null, boundary inclusive", () => {
        const model: Model = {
            name: "n",
            packages: [pkg("outer", "外层"), pkg("inner", "内层", "outer"), pkg("other", "另一个")],
            classifiers: [],
            relations: []
        };
        const boxes = {
            outer: { x: 0, y: 0, w: 300, h: 200 },
            inner: { x: 20, y: 20, w: 100, h: 80 },
            other: { x: 400, y: 0, w: 100, h: 100 }
        };
        expect(innermostPackageAt(model, boxes, { x: 50, y: 50 })).toBe("inner");
        expect(innermostPackageAt(model, boxes, { x: 0, y: 0 })).toBe("outer");
        expect(innermostPackageAt(model, boxes, { x: 250, y: 150 })).toBe("outer");
        expect(innermostPackageAt(model, boxes, { x: 350, y: 150 })).toBeNull();
        expect(innermostPackageAt(model, boxes, { x: 120, y: 20 })).toBe("inner");
        expect(innermostPackageAt(model, boxes, { x: 400, y: 0 })).toBe("other");
    });
});

describe("findFreeSpot (v0.2.0 §10.2 / AC-59, AC-60)", () => {
    it("root-level ideal position: top-left = round(P − size/2) when the spot is free", () => {
        const empty: Model = { name: "empty", packages: [], classifiers: [], relations: [] };
        expect(findFreeSpot(empty, "zh", { kind: "class", name: "新类" }, { x: 300, y: 200 }, null)).toEqual({ x: 224, y: 171 });
        // Interface is 152×72: center 200 → top-left round(200 − 36) = 164.
        expect(findFreeSpot(empty, "zh", { kind: "interface", name: "新接口" }, { x: 300, y: 200 }, null)).toEqual({ x: 224, y: 164 });
        // Near the top-left page margin the center is clamped to 28 + size/2.
        expect(findFreeSpot(empty, "zh", { kind: "class", name: "新类" }, { x: 5, y: 5 }, null)).toEqual({ x: 28, y: 28 });
    });

    it("walking 8px rings: nearest non-overlapping spot keeps the ≥ 8px gap (ring order fixed)", () => {
        // Existing class occupies the ideal position (224,171,152×58). Nearest free candidate on the
        // ring walk: (0,−9) on ring 9 → (224, 171 − 72) = (224, 99); gap to the existing box is 14 ≥ 8.
        const model: Model = {
            name: "one",
            packages: [],
            classifiers: [cls("a", "A", null)],
            relations: [],
            layout: { classifiers: { a: { x: 224, y: 171 } } }
        };
        const spot = findFreeSpot(model, "zh", { kind: "class", name: "新类" }, { x: 300, y: 200 }, null);
        expect(spot).toEqual({ x: 224, y: 99 });
        expect(gapOk({ ...spot, w: 152, h: 58 }, { x: 224, y: 171, w: 152, h: 58 })).toBe(true);
        // Deterministic: same input → same spot.
        expect(findFreeSpot(model, "zh", { kind: "class", name: "新类" }, { x: 300, y: 200 }, null)).toEqual(spot);
    });

    it("inside a package: the ideal center is clamped into the 16 / 34 inner padding; right / bottom may grow the bounded context", () => {
        const model: Model = {
            name: "pkg-empty",
            packages: [pkg("p", "限界上下文")],
            classifiers: [],
            relations: []
        };
        const base = computeClassLayout(model, "zh");
        expect(base.pkgBoxes.p).toMatchObject({ x: 28, y: 28, w: 172, h: 50 });
        // Double-click near the package origin (30, 30) → clamped to (p.x + 16, p.y + 34) = (44, 62);
        // the empty package then grows to 16 + 152 + 16 × 34 + 58 + 16 = 184 × 108.
        const spot = findFreeSpot(model, "zh", { kind: "class", name: "新类" }, { x: 30, y: 30 }, "p");
        expect(spot).toEqual({ x: 44, y: 62 });
        const withProbe: Model = {
            ...model,
            classifiers: [cls("probe", "新类", "p")],
            layout: { classifiers: { probe: { x: spot.x - base.pkgBoxes.p.x, y: spot.y - base.pkgBoxes.p.y } } }
        };
        const after = computeClassLayout(withProbe, "zh");
        expect(after.boxes.probe).toMatchObject({ x: 44, y: 62, w: 152, h: 58 });
        expect(after.pkgNatural.p).toEqual({ w: 184, h: 108 });
    });

    it("post-insert verification: a static-passing candidate that would collide after auto nodes re-center is rejected (AC-59)", () => {
        // Package p (natural 184 wide) with two auto classes a, b (44,62) and (44,150).
        // Ideal/clamped center is (120, 91) → first candidate (44, 62) overlaps a.
        // Ring 20 first cell (20,0) → (204, 62): passes the static gap check (a right edge 196 + 8 = 204),
        // but inserting the manual probe widens p to 344 so a re-centers to x = 124 and overlaps (204,62) → rejected.
        // Next cell (0,20) → (44, 222): below b (bottom 208) with a 14px gap → accepted.
        const model: Model = {
            name: "two",
            packages: [pkg("p", "限界上下文")],
            classifiers: [cls("a", "A", "p"), cls("b", "B", "p")],
            relations: []
        };
        const base = computeClassLayout(model, "zh");
        expect(base.pkgBoxes.p).toMatchObject({ x: 28, y: 28, w: 184, h: 196 });
        expect(base.boxes.a).toMatchObject({ x: 44, y: 62, w: 152, h: 58 });
        expect(base.boxes.b).toMatchObject({ x: 44, y: 150, w: 152, h: 58 });

        const spot = findFreeSpot(model, "zh", { kind: "class", name: "新类" }, { x: 100, y: 70 }, "p");
        expect(spot).toEqual({ x: 44, y: 222 });

        // The chosen spot really lands there and keeps the ≥ 8px gap in the committed layout.
        const committed: Model = {
            ...model,
            classifiers: [...model.classifiers, cls("probe", "新类", "p")],
            layout: { classifiers: { probe: { x: spot.x - 28, y: spot.y - 28 } } }
        };
        const after = computeClassLayout(committed, "zh");
        expect(after.boxes.probe).toMatchObject({ x: 44, y: 222, w: 152, h: 58 });
        for (const id of ["a", "b"]) {
            expect(gapOk(after.boxes.probe, after.boxes[id])).toBe(true);
        }
        expect(after.pkgNatural.p).toEqual({ w: 184, h: 194 + 58 + 16 });
    });

    it("inside a bounded context the target bounded context and its ancestors are excluded, but the target's nested contexts stay obstacles", () => {
        const model: Model = {
            name: "nested",
            packages: [pkg("outer", "外层"), pkg("inner", "内层", "outer")],
            classifiers: [],
            relations: []
        };
        const base = computeClassLayout(model, "zh");
        expect(base.pkgBoxes.outer).toMatchObject({ x: 28, y: 28, w: 204, h: 100 });
        expect(base.pkgBoxes.inner).toMatchObject({ x: 44, y: 62, w: 172, h: 50 });
        const spot = findFreeSpot(model, "zh", { kind: "class", name: "新类" }, { x: 100, y: 70 }, "outer");
        // The ideal spot (44, 62) overlaps the sub-package inner → a different spot is chosen.
        expect(spot).not.toEqual({ x: 44, y: 62 });
        expect(gapOk({ ...spot, w: 152, h: 58 }, base.pkgBoxes.inner)).toBe(true);
        // The spot keeps the outer inner padding.
        expect(spot.x).toBeGreaterThanOrEqual(base.pkgBoxes.outer.x + 16);
        expect(spot.y).toBeGreaterThanOrEqual(base.pkgBoxes.outer.y + 34);
    });

    it("new bounded context inside a bounded context gets a free spot beside sibling boxes / bounded contexts (gap ≥ 8px)", () => {
        const model: Model = {
            name: "pkg-in-pkg",
            packages: [pkg("p", "限界上下文")],
            classifiers: [cls("a", "A", "p")],
            relations: []
        };
        const base = computeClassLayout(model, "zh");
        expect(base.boxes.a).toMatchObject({ x: 44, y: 62, w: 152, h: 58 });
        const spot = findFreeSpot(model, "zh", { kind: "pkg", name: "新限界上下文" }, { x: 100, y: 80 }, "p");
        const candidate = { ...spot, w: 172, h: 50 };
        expect(gapOk(candidate, base.boxes.a)).toBe(true);
        expect(spot.x).toBeGreaterThanOrEqual(base.pkgBoxes.p.x + 16);
        expect(spot.y).toBeGreaterThanOrEqual(base.pkgBoxes.p.y + 34);
        // Post-insert check: the nested package lands exactly at the spot and the parent expands to enclose it.
        const withProbe: Model = {
            ...model,
            packages: [...model.packages, pkg("probe", "新限界上下文", "p")],
            layout: { packages: { probe: { x: spot.x - base.pkgBoxes.p.x, y: spot.y - base.pkgBoxes.p.y } } }
        };
        const after = computeClassLayout(withProbe, "zh");
        expect(after.pkgBoxes.probe).toMatchObject({ x: spot.x, y: spot.y, w: 172, h: 50 });
    });

    it("consecutive creations never overlap: feeding each spot into the model keeps ≥ 8px gaps", () => {
        let model: Model = {
            name: "many",
            packages: [pkg("p", "限界上下文")],
            classifiers: [],
            relations: []
        };
        const placed: Array<{ x: number; y: number; w: number; h: number }> = [];
        for (let i = 0; i < 6; i += 1) {
            const spec = { kind: (i % 2 === 0 ? "class" : "interface") as "class" | "interface", name: i % 2 === 0 ? "新类" : "新接口" };
            const size = newElementSize(spec, "zh");
            const lay = computeClassLayout(model, "zh");
            // Double-click near the bottom-right corner inside the (growing) package every time.
            const pBox = lay.pkgBoxes.p;
            const P = { x: pBox.x + pBox.w - 8, y: pBox.y + pBox.h - 8 };
            const id = `n${i}`;
            // target = innermost package under P in the current layout.
            const target = innermostPackageAt(model, lay.pkgBoxes, P);
            expect(target).toBe("p");
            const spot = findFreeSpot(model, "zh", spec, P, target);
            const cur = target ? lay.pkgBoxes[target] : null;
            const rel = cur ? { x: spot.x - cur.x, y: spot.y - cur.y } : { x: spot.x - lay.shift.x, y: spot.y - lay.shift.y };
            placed.push({ ...spot, ...size });
            model = {
                ...model,
                classifiers: [...model.classifiers, { id, kind: spec.kind === "interface" ? "interface" : "class", packageId: target, name: spec.name, abstract: false, attributes: [], methods: [] }],
                layout: { classifiers: { ...(model.layout?.classifiers ?? {}), [id]: rel } }
            };
        }
        // Every placed box actually sits at its spot.
        const finalLayout = computeClassLayout(model, "zh");
        placed.forEach((box, i) => {
            const actual = finalLayout.boxes[`n${i}`];
            expect(Math.abs(actual.x - box.x)).toBeLessThanOrEqual(1);
            expect(Math.abs(actual.y - box.y)).toBeLessThanOrEqual(1);
        });
        // Pairwise gap ≥ 8px between every pair of classifier boxes.
        for (let i = 0; i < placed.length; i += 1) {
            for (let j = i + 1; j < placed.length; j += 1) {
                expect(gapOk(placed[i], placed[j]), `pair ${i}-${j}`).toBe(true);
            }
        }
        // All six sit inside the package's inner padding and the package grew to enclose them.
        const pkgBox = finalLayout.pkgBoxes.p;
        for (const box of placed) {
            expect(box.x).toBeGreaterThanOrEqual(pkgBox.x + 16);
            expect(box.y).toBeGreaterThanOrEqual(pkgBox.y + 34);
            expect(box.x + box.w).toBeLessThanOrEqual(pkgBox.x + pkgBox.w - 16 + 0.5);
            expect(box.y + box.h).toBeLessThanOrEqual(pkgBox.y + pkgBox.h - 16 + 0.5);
        }
        expect(pkgBox.h).toBeGreaterThan(194);
    });
});
