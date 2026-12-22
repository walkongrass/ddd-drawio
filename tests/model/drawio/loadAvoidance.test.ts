import { describe, expect, it } from "vitest";
import { layoutConflicts } from "@/model/drawio/avoidance";
import { legalizeLoadedModel } from "@/model/drawio/avoidanceLoad";
import { computeClassLayout } from "@/model/drawio/classLayout";
import { createSampleModel } from "@/model/uml/sample";
import type { Classifier, Model, PackageNode } from "@/model/uml/types";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function cls(id: string, name: string, packageId: string | null = null, attrs: string[] = []): Classifier {
    return {
        id,
        kind: "class",
        packageId,
        name,
        abstract: false,
        attributes: attrs.map((text, index) => ({ id: `${id}-a${index + 1}`, text })),
        methods: []
    };
}

function clone<T>(value: T): T {
    return JSON.parse(JSON.stringify(value)) as T;
}

/** AC-184-style legacy old project: a manual package over the auto flow + a manual node over its sibling. */
function legacyOverlapSample(): Model {
    const model = createSampleModel();
    model.layout = {
        packages: { "pkg-product": { x: 386, y: 28 } },
        classifiers: { "n-order": { x: 16, y: 126 } }
    };
    return model;
}

// ---------------------------------------------------------------------------
// §17.9 打开含重叠的旧工程（默认模式，无 active；纯函数；幂等）
// ---------------------------------------------------------------------------

describe("legalizeLoadedModel — §17.9 load-time default-mode legalisation", () => {
    it("a legal model (no layout / pure auto) is returned untouched: same reference, changed false, no moved list", () => {
        const sample = createSampleModel();
        const res = legalizeLoadedModel(sample, "zh");
        expect(res.changed).toBe(false);
        expect(res.moved).toEqual([]);
        expect(res.model).toBe(sample);
        expect(layoutConflicts(res.model)).toEqual([]);
    });

    it("a legal manual layout (gap ≥ 8px to every non-containing shape) is a no-op — opening must not rewrite it", () => {
        const model = createSampleModel();
        model.layout = { packages: { "pkg-order": { x: 900, y: 420, w: 300, h: 200 } } };
        const before = clone(model.layout);
        const res = legalizeLoadedModel(model, "zh");
        expect(res.changed).toBe(false);
        expect(res.moved).toEqual([]);
        expect(res.model).toBe(model);
        expect(model.layout).toEqual(before);
        expect(layoutConflicts(model)).toEqual([]);
    });

    it("AC-184 analogue: overlapping legacy overrides are moved in default mode (manual yields; shape order) and written back as plain overrides", () => {
        const model = legacyOverlapSample();
        const original = clone(model);
        expect(layoutConflicts(model).length).toBeGreaterThan(0);
        // Layout keys and unrelated model content are untouched by the helper (input is not mutated).
        expect(model).toEqual(original);

        const res = legalizeLoadedModel(model, "zh");
        expect(res.changed).toBe(true);
        // Shape order: classifiers (n-order-item before n-order) then packages; manual vs auto → manual yields.
        expect(res.moved).toEqual(["node:n-order", "pkg:pkg-product"]);
        // Same values as legalizeModel(model, "zh", null) in the plugin geometry (Demo values differ by package widths).
        expect(res.model.layout).toEqual({
            classifiers: { "n-order": { x: 16, y: 150 } },
            packages: { "pkg-product": { x: 386, y: -132 } }
        });
        expect(layoutConflicts(res.model, "zh")).toEqual([]);
        // The legalised model is a fresh object; the input keeps its legacy conflicting layout.
        expect(res.model).not.toBe(model);
        expect(model.layout).toEqual(original.layout);
        expect(layoutConflicts(model).length).toBeGreaterThan(0);
    });

    it("is idempotent: legalising the legalised model reports changed false and returns the same reference", () => {
        const first = legalizeLoadedModel(legacyOverlapSample(), "zh");
        const before = clone(first.model.layout);
        const second = legalizeLoadedModel(first.model, "zh");
        expect(second.changed).toBe(false);
        expect(second.moved).toEqual([]);
        expect(second.model).toBe(first.model);
        expect(second.model.layout).toEqual(before);
        expect(layoutConflicts(second.model)).toEqual([]);
    });

    it("AC-197 load old data: in a manual bounded context P with manual b and auto a/c, only b yields (1 step); P keeps its override", () => {
        const model: Model = {
            name: "旧数据",
            packages: [{ id: "p1", parentId: null, name: "限界上下文P" }],
            classifiers: [cls("a", "订单 Order", "p1"), cls("b", "订单行 OrderItem", "p1"), cls("c", "客户 Customer", "p1")],
            relations: [],
            // Legacy conflict: b's manual spot (16,122) sits on top of the auto node c.
            layout: { packages: { p1: { x: 400, y: 28 } }, classifiers: { b: { x: 16, y: 122 } } }
        };
        const res = legalizeLoadedModel(model, "zh");
        expect(res.changed).toBe(true);
        expect(res.moved).toEqual(["node:b"]);
        // r2 yielding-unit validation (a): the manual package p1 contains the other side → b itself yields.
        expect(res.model.layout).toEqual({
            packages: { p1: { x: 400, y: 28 } },
            classifiers: { b: { x: 16, y: 194 } }
        });
        expect(layoutConflicts(res.model)).toEqual([]);
        // p1 never moved; only b received a new override.
        expect(res.model.layout?.packages).toEqual({ p1: { x: 400, y: 28 } });
        expect(legalizeLoadedModel(res.model, "zh").changed).toBe(false);
    });

    it("nested nested context overrides: iterated to 0 conflicts, existing bounded context overrides / w / h preserved", () => {
        const packages: PackageNode[] = [
            { id: "outer", parentId: null, name: "外" },
            { id: "inner", parentId: "outer", name: "内" }
        ];
        const model: Model = {
            name: "嵌套",
            packages,
            classifiers: [cls("m1", "M1", "outer"), cls("m2", "M2", "outer")],
            relations: [],
            layout: { classifiers: { m1: { x: 16, y: 34 }, m2: { x: 16, y: 50 } } }
        };
        const res = legalizeLoadedModel(model, "zh");
        expect(res.changed).toBe(true);
        expect(res.moved).toEqual(["node:m2", "node:m1"]);
        expect(res.model.layout).toEqual({ classifiers: { m2: { x: 16, y: 106 }, m1: { x: 16, y: 178 } } });
        expect(layoutConflicts(res.model)).toEqual([]);
        // Nested geometry still resolves inside the outer package (inner sub-package keeps its frame).
        const lay = computeClassLayout(res.model, "zh");
        expect(lay.pkgBoxes["outer"]).toBeDefined();
        expect(lay.pkgBoxes["inner"]).toBeDefined();
        expect(lay.boxes["m1"]).toMatchObject({ x: 44, y: 206 });
        expect(lay.boxes["m2"]).toMatchObject({ x: 44, y: 134 });
    });

    it("negative world coordinates: the yielded root node keeps a negative override and the page shift normalises every box ≥ 0", () => {
        // Both root-level nodes are manual (world coordinates, may be negative); document order → r2 yields.
        const model: Model = {
            name: "负坐标",
            packages: [{ id: "p", parentId: null, name: "限界上下文P" }],
            classifiers: [cls("r1", "R1"), cls("r2", "R2")],
            relations: [],
            layout: { classifiers: { r1: { x: -200, y: -100 }, r2: { x: -120, y: -100 } } }
        };
        const res = legalizeLoadedModel(model, "zh");
        expect(res.changed).toBe(true);
        expect(res.moved).toEqual(["node:r2"]);
        expect(res.model.layout).toEqual({ classifiers: { r1: { x: -200, y: -100 }, r2: { x: -120, y: -172 } } });
        expect(layoutConflicts(res.model)).toEqual([]);
        const lay = computeClassLayout(res.model, "zh");
        expect(lay.shift).toEqual({ x: 228, y: 200 });
        expect(lay.boxes["r1"]).toMatchObject({ x: 28, y: 100 });
        expect(lay.boxes["r2"]).toMatchObject({ x: 108, y: 28 });
        for (const box of Object.values(lay.boxes)) {
            expect(box.x).toBeGreaterThanOrEqual(0);
            expect(box.y).toBeGreaterThanOrEqual(0);
        }
        expect(legalizeLoadedModel(res.model, "zh").changed).toBe(false);
    });

    it("AC-188 data: only existing layout override keys are written — integers within ±100000, no new fields, w/h kept", () => {
        const model: Model = {
            name: "字段",
            packages: [{ id: "p", parentId: null, name: "限界上下文P" }],
            classifiers: [cls("b", "B", "p"), cls("c", "C", "p")],
            relations: [],
            // b and c both manual with sizes; c overlaps b (legacy) → c (later in document order) yields and keeps its w/h.
            layout: { classifiers: { b: { x: 16, y: 34, w: 200, h: 90 }, c: { x: 16, y: 60, w: 180, h: 70 } } }
        };
        const res = legalizeLoadedModel(model, "zh");
        expect(res.changed).toBe(true);
        expect(res.moved).toEqual(["node:c"]);
        const layout = res.model.layout!;
        expect(Object.keys(layout).sort()).toEqual(["classifiers"]);
        const entry = layout.classifiers!["c"];
        expect(entry).toEqual({ x: 16, y: 132, w: 180, h: 70 });
        // Size override preserved through the move.
        expect(entry.w).toBe(180);
        expect(entry.h).toBe(70);
        for (const value of [entry.x, entry.y, entry.w!, entry.h!]) {
            expect(Number.isInteger(value)).toBe(true);
            expect(Math.abs(value)).toBeLessThanOrEqual(100000);
        }
        // Unrelated override keeps its exact bytes / values.
        expect(layout.classifiers!["b"]).toEqual({ x: 16, y: 34, w: 200, h: 90 });
        // No new top-level model fields appear.
        expect(Object.keys(res.model).sort()).toEqual(["classifiers", "layout", "name", "packages", "relations"]);
        expect(layoutConflicts(res.model)).toEqual([]);
    });

    it("deterministic: two independent runs on equal inputs produce identical overrides and move order (AC-185)", () => {
        const a = legalizeLoadedModel(legacyOverlapSample(), "zh");
        const b = legalizeLoadedModel(legacyOverlapSample(), "zh");
        expect(a.moved).toEqual(b.moved);
        expect(a.model.layout).toEqual(b.model.layout);
        expect(JSON.stringify(a.model.layout)).toBe(JSON.stringify(b.model.layout));
    });
});
