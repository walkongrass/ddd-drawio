import { describe, expect, it } from "vitest";
import { layoutConflicts } from "@/model/drawio/avoidance";
import { computeClassLayout } from "@/model/drawio/classLayout";
import { quickCreateLinkedClassifier } from "@/model/drawio/quickCreate";
import { createSampleModel } from "@/model/uml/sample";
import type { Model } from "@/model/uml/types";

function clone<T>(value: T): T {
    return JSON.parse(JSON.stringify(value)) as T;
}

describe("0.10.0 §23.3.2 quick create kernel (AC-361 / AC-366)", () => {
    it("class at top-level blank: default name, manual world override, ASSOCIATION source → new, conflict-free, single mutation call", () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        // A blank point well below the automatic layout (top level, outside every package).
        const point = { x: 40, y: layout.height + 200 };
        const outcome = quickCreateLinkedClassifier(model, "n-order", "class", point);
        expect(outcome.ok).toBe(true);
        if (!outcome.ok) {
            return;
        }
        const created = model.classifiers.find((c) => c.id === outcome.id);
        expect(created).toBeTruthy();
        expect(created?.name).toBe("新类");
        expect(created?.kind).toBe("class");
        expect(created?.packageId).toBeNull();
        // Manual override written in world coordinates (page − shift) at the free spot.
        expect(model.layout?.classifiers?.[outcome.id]).toEqual({
            x: outcome.spot.x - layout.shift.x,
            y: outcome.spot.y - layout.shift.y
        });
        // ASSOCIATION source → new object, same draft.
        const relation = model.relations.find((r) => r.id === outcome.relationId);
        expect(relation).toMatchObject({ kind: "ASSOCIATION", fromId: "n-order", toId: outcome.id, label: "" });
        // The whole diagram stays legal and the new box sits on the found spot.
        expect(layoutConflicts(model, "zh")).toEqual([]);
        const nextLayout = computeClassLayout(model, "zh");
        expect(nextLayout.boxes[outcome.id].x).toBeCloseTo(outcome.spot.x, 0);
        expect(nextLayout.boxes[outcome.id].y).toBeCloseTo(outcome.spot.y, 0);
    });

    it("interface inside a package: belongs to that bounded context, relative override, default name / English names", () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        const pkgBox = layout.pkgBoxes["pkg-product"];
        // Blank area inside pkg-product (bottom-right corner inside padding).
        const point = { x: pkgBox.x + pkgBox.w - 40, y: pkgBox.y + pkgBox.h - 30 };
        // Move n-product far away so the bottom-right corner is free.
        model.layout = { classifiers: { "n-product": { x: 16, y: 34, w: 152, h: 58 } } };
        const layout2 = computeClassLayout(model, "zh");
        const box2 = layout2.pkgBoxes["pkg-product"];
        const outcome = quickCreateLinkedClassifier(model, "n-channel", "interface", { x: box2.x + box2.w - 40, y: box2.y + box2.h - 30 }, {
            lang: "en",
            interfaceName: "New interface"
        });
        expect(outcome.ok).toBe(true);
        if (!outcome.ok) {
            return;
        }
        const created = model.classifiers.find((c) => c.id === outcome.id);
        expect(created?.kind).toBe("interface");
        expect(created?.name).toBe("New interface");
        expect(created?.packageId).toBe("pkg-product");
        expect(outcome.packageId).toBe("pkg-product");
        // Relative to the drag-start package box (left / top padding minimums).
        expect(model.layout?.classifiers?.[outcome.id]).toEqual({
            x: Math.round(outcome.spot.x - box2.x),
            y: Math.round(outcome.spot.y - box2.y)
        });
        expect(layoutConflicts(model, "zh")).toEqual([]);
        // default zh names
        const model3 = createSampleModel();
        const o3 = quickCreateLinkedClassifier(model3, "n-order", "interface", { x: 40, y: computeClassLayout(model3, "zh").height + 200 });
        expect(o3.ok).toBe(true);
        if (o3.ok) {
            expect(model3.classifiers.find((c) => c.id === o3.id)?.name).toBe("新接口");
        }
    });

    it("reset layout keeps the new object and the relation (only manual positions are cleared)", () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        const outcome = quickCreateLinkedClassifier(model, "n-order", "class", { x: 40, y: layout.height + 200 });
        expect(outcome.ok).toBe(true);
        if (!outcome.ok) {
            return;
        }
        // Simulate 「重置布局」 (clearLayoutOverrides).
        delete model.layout;
        expect(model.classifiers.some((c) => c.id === outcome.id)).toBe(true);
        expect(model.relations.some((r) => r.id === outcome.relationId)).toBe(true);
    });

    it("missing source leaves the draft untouched", () => {
        const model = createSampleModel();
        const before = clone(model);
        const outcome = quickCreateLinkedClassifier(model, "does-not-exist", "class", { x: 10, y: 10 });
        expect(outcome).toEqual({ ok: false, reason: "source-missing" });
        expect(model).toEqual(before);
    });

    it("a duplicate relation cannot occur (new object has no other relations) and two quick creates yield two distinct objects", () => {
        const model: Model = {
            name: "small",
            packages: [],
            classifiers: [
                { id: "a", kind: "class", packageId: null, name: "A", abstract: false, attributes: [], methods: [] },
                { id: "b", kind: "class", packageId: null, name: "B", abstract: false, attributes: [], methods: [] }
            ],
            relations: []
        };
        const o1 = quickCreateLinkedClassifier(model, "a", "class", { x: 400, y: 300 });
        const o2 = quickCreateLinkedClassifier(model, "a", "class", { x: 400, y: 300 });
        expect(o1.ok && o2.ok).toBe(true);
        if (!o1.ok || !o2.ok) {
            return;
        }
        expect(o1.id).not.toBe(o2.id);
        expect(model.classifiers).toHaveLength(4);
        expect(model.relations).toHaveLength(2);
    });
});
