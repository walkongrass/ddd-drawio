import { describe, expect, it } from "vitest";
import { normalizeModel } from "@/model/uml/normalize";
import {
    clearClassifierOverride,
    clearLayoutOverrides,
    deleteClassifier,
    deletePackage,
    setClassifierLayoutOverride,
    setPackageLayoutOverride
} from "@/model/uml/operations";
import { parseModelFile } from "@/model/uml/storage";
import type { Model } from "@/model/uml/types";
import { cls, model, pkg } from "./fixtures";

function sizedModel(): Model {
    return model({
        packages: [pkg("p1", "限界上下文一")],
        classifiers: [cls("c1", "C1", "class", "p1"), cls("c2", "C2", "class", "p1")]
    });
}

describe("classifier size override (w / h) normalization — v0.2.0 §10.10", () => {
    it("keeps finite w / h rounded and clamped to [1, 100000]; key order is x, y, w, h", () => {
        const normalized = normalizeModel({
            classifiers: [{ id: "c1", packageId: null, name: "C1" }],
            layout: { classifiers: { c1: { x: 10.6, y: -20.4, w: 300.4, h: 180.5 } } }
        });
        expect(normalized.layout).toEqual({ classifiers: { c1: { x: 11, y: -20, w: 300, h: 181 } } });
        expect(Object.keys(normalized.layout!.classifiers!.c1)).toEqual(["x", "y", "w", "h"]);
    });

    it("clamps w / h: below 1 → 1, above 100000 → 100000 (independent of the bounded context 4000 cap)", () => {
        const normalized = normalizeModel({
            classifiers: [
                { id: "c1", packageId: null, name: "C1" },
                { id: "c2", packageId: null, name: "C2" }
            ],
            layout: {
                classifiers: {
                    c1: { x: 0, y: 0, w: 0.2, h: -50 },
                    c2: { x: 0, y: 0, w: 999999.6, h: 5000 }
                }
            }
        });
        expect(normalized.layout!.classifiers!.c1).toEqual({ x: 0, y: 0, w: 1, h: 1 });
        expect(normalized.layout!.classifiers!.c2).toEqual({ x: 0, y: 0, w: 100000, h: 5000 });
    });

    it("omits invalid / absent w / h keys (never null) so old position-only data is byte-identical", () => {
        const normalized = normalizeModel({
            classifiers: [{ id: "c1", packageId: null, name: "C1" }],
            layout: {
                classifiers: {
                    c1: { x: 12, y: 34, w: "wide", h: null }
                }
            }
        });
        expect(normalized.layout).toEqual({ classifiers: { c1: { x: 12, y: 34 } } });
        expect("w" in normalized.layout!.classifiers!.c1).toBe(false);
        expect("h" in normalized.layout!.classifiers!.c1).toBe(false);
        const nonFinite = normalizeModel({
            classifiers: [{ id: "c1", packageId: null, name: "C1" }],
            layout: { classifiers: { c1: { x: 12, y: 34, w: Number.POSITIVE_INFINITY, h: Number.NaN } } }
        });
        expect(nonFinite.layout).toEqual({ classifiers: { c1: { x: 12, y: 34 } } });
        // Only one of w / h present: keep only that one.
        const half = normalizeModel({
            classifiers: [{ id: "c1", packageId: null, name: "C1" }],
            layout: { classifiers: { c1: { x: 12, y: 34, w: 260 } } }
        });
        expect(half.layout).toEqual({ classifiers: { c1: { x: 12, y: 34, w: 260 } } });
    });

    it("drops entries with invalid x / y even when w / h are present (position rule unchanged)", () => {
        const normalized = normalizeModel({
            classifiers: [{ id: "c1", packageId: null, name: "C1" }],
            layout: { classifiers: { c1: { x: "1", y: 2, w: 300, h: 200 } } }
        });
        expect(normalized.layout).toBeUndefined();
    });

    it("round-trips w / h through parseModelFile for v2 / v3 files", () => {
        const m = sizedModel();
        m.layout = { classifiers: { c1: { x: 12, y: 34, w: 320, h: 210 } } };
        for (const version of [2, 3] as const) {
            const parsed = parseModelFile({ schemaVersion: version, rev: 2, updatedAt: "", model: m });
            expect(parsed.status).toBe("loaded");
            expect(parsed.file.model.layout).toEqual({ classifiers: { c1: { x: 12, y: 34, w: 320, h: 210 } } });
        }
    });
});

describe("classifier size override (w / h) operations — v0.2.0 §10.10", () => {
    it("setClassifierLayoutOverride stores w / h rounded and clamped to [1, 100000]", () => {
        const m = sizedModel();
        expect(setClassifierLayoutOverride(m, "c1", { x: 10.6, y: 20.2, w: 300.4, h: 180.6 })).toBe(true);
        expect(m.layout!.classifiers!.c1).toEqual({ x: 11, y: 20, w: 300, h: 181 });
        expect(setClassifierLayoutOverride(m, "c1", { x: 11, y: 20, w: 0, h: 999999 })).toBe(true);
        expect(m.layout!.classifiers!.c1).toEqual({ x: 11, y: 20, w: 1, h: 100000 });
    });

    it("a position-only patch (node-move) keeps the stored w / h and only changes x / y", () => {
        const m = sizedModel();
        setClassifierLayoutOverride(m, "c1", { x: 10, y: 20, w: 300, h: 180 });
        expect(setClassifierLayoutOverride(m, "c1", { x: 40, y: 50 })).toBe(true);
        expect(m.layout!.classifiers!.c1).toEqual({ x: 40, y: 50, w: 300, h: 180 });
        // A patch with only w keeps the stored h.
        expect(setClassifierLayoutOverride(m, "c1", { x: 40, y: 50, w: 350 })).toBe(true);
        expect(m.layout!.classifiers!.c1).toEqual({ x: 40, y: 50, w: 350, h: 180 });
        // Non-finite w / h fall back to the stored value.
        expect(setClassifierLayoutOverride(m, "c1", { x: 1, y: 2, w: Number.NaN, h: Number.POSITIVE_INFINITY })).toBe(true);
        expect(m.layout!.classifiers!.c1).toEqual({ x: 1, y: 2, w: 350, h: 180 });
        // A different classifier without a stored size gets no w / h keys.
        expect(setClassifierLayoutOverride(m, "c2", { x: 5, y: 6 })).toBe(true);
        expect(m.layout!.classifiers!.c2).toEqual({ x: 5, y: 6 });
        expect("w" in m.layout!.classifiers!.c2).toBe(false);
    });

    it("preserves bounded context overrides and cleanup paths remove the size override with the entry", () => {
        const m = sizedModel();
        setPackageLayoutOverride(m, "p1", { x: 1, y: 2, w: 300, h: 200 });
        setClassifierLayoutOverride(m, "c1", { x: 10, y: 20, w: 320, h: 180 });
        expect(m.layout!.packages).toEqual({ p1: { x: 1, y: 2, w: 300, h: 200 } });
        expect(m.layout!.classifiers).toEqual({ c1: { x: 10, y: 20, w: 320, h: 180 } });

        const only = sizedModel();
        setClassifierLayoutOverride(only, "c1", { x: 10, y: 20, w: 320, h: 180 });
        expect(clearClassifierOverride(only, "c1")).toBe(true);
        expect(only.layout).toBeUndefined();

        const cleared = sizedModel();
        setClassifierLayoutOverride(cleared, "c1", { x: 10, y: 20, w: 320, h: 180 });
        setPackageLayoutOverride(cleared, "p1", { x: 1, y: 2 });
        expect(clearLayoutOverrides(cleared)).toBe(true);
        expect(cleared.layout).toBeUndefined();

        const deleted = sizedModel();
        setClassifierLayoutOverride(deleted, "c1", { x: 10, y: 20, w: 320, h: 180 });
        setClassifierLayoutOverride(deleted, "c2", { x: 30, y: 40, w: 260, h: 140 });
        expect(deleteClassifier(deleted, "c1")).not.toBeNull();
        expect(deleted.layout!.classifiers).toEqual({ c2: { x: 30, y: 40, w: 260, h: 140 } });
        expect(deletePackage(deleted, "p1")).not.toBeNull();
        expect(deleted.layout).toBeUndefined();
    });
});
