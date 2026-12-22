import { describe, expect, it } from "vitest";
import { normalizeModel } from "@/model/uml/normalize";
import {
    clearClassifierOverride,
    clearLayoutOverrides,
    deleteClassifier,
    deletePackage,
    duplicateClassifier,
    moveClassifier,
    movePackage,
    setClassifierLayoutOverride,
    setPackageLayoutOverride
} from "@/model/uml/operations";
import { parseModelFile } from "@/model/uml/storage";
import type { Model } from "@/model/uml/types";
import { cls, model, pkg } from "./fixtures";

function twoClassModel(): Model {
    return model({
        packages: [pkg("p1", "限界上下文一"), pkg("p2", "限界上下文二")],
        classifiers: [cls("c1", "C1", "class", "p1"), cls("c2", "C2", "class", "p2")]
    });
}

describe("schema v3 — classifier layout normalization (v1.3 §5.7)", () => {
    it("keeps a classifiers-only layout (layout survives when bounded contexts is absent)", () => {
        const normalized = normalizeModel({
            classifiers: [{ id: "c1", packageId: null, name: "C1" }],
            layout: { classifiers: { c1: { x: 10.6, y: -20.4 } } }
        });
        expect(normalized.layout).toEqual({ classifiers: { c1: { x: 11, y: -20 } } });
        expect("packages" in normalized.layout!).toBe(false);
    });

    it("keeps both keys when bounded contexts and classifiers overrides are present", () => {
        const normalized = normalizeModel({
            packages: [{ id: "p1", parentId: null, name: "限界上下文" }],
            classifiers: [{ id: "c1", packageId: "p1", name: "C1" }],
            layout: {
                packages: { p1: { x: 40, y: 60 } },
                classifiers: { c1: { x: 12, y: 34 } }
            }
        });
        expect(normalized.layout).toEqual({
            packages: { p1: { x: 40, y: 60 } },
            classifiers: { c1: { x: 12, y: 34 } }
        });
    });

    it("drops classifier overrides for missing classifiers, non-object values and incomplete/invalid x/y", () => {
        const normalized = normalizeModel({
            classifiers: [{ id: "c1", packageId: null, name: "C1" }],
            layout: {
                classifiers: {
                    missing: { x: 1, y: 2 },
                    c1: { x: 12 },
                    other: { x: 3, y: 4 }
                }
            }
        });
        expect(normalized.layout).toBeUndefined();
        const loneY = normalizeModel({
            classifiers: [{ id: "c1", packageId: null, name: "C1" }],
            layout: { classifiers: { c1: { y: 9 } } }
        });
        expect(loneY.layout).toBeUndefined();
        const nonFinite = normalizeModel({
            classifiers: [{ id: "c1", packageId: null, name: "C1" }],
            layout: { classifiers: { c1: { x: "1", y: null } } }
        });
        expect(nonFinite.layout).toBeUndefined();
        const badValue = normalizeModel({
            classifiers: [{ id: "c1", packageId: null, name: "C1" }],
            layout: { classifiers: { c1: "nope" } }
        });
        expect(badValue.layout).toBeUndefined();
    });

    it("rounds and clamps classifier coordinates to ±100000", () => {
        const normalized = normalizeModel({
            classifiers: [
                { id: "c1", packageId: null, name: "C1" },
                { id: "c2", packageId: null, name: "C2" }
            ],
            layout: { classifiers: { c1: { x: -999999.4, y: 999999.6 }, c2: { x: 3.5, y: -4.5 } } }
        });
        expect(normalized.layout).toEqual({
            classifiers: { c1: { x: -100000, y: 100000 }, c2: { x: 4, y: -4 } }
        });
    });

    it("omits layout when both keys are empty", () => {
        expect(normalizeModel({ name: "x", layout: { classifiers: {} } })).toEqual({ name: "x", packages: [], classifiers: [], relations: [] });
        expect(normalizeModel({ name: "x", layout: { packages: {}, classifiers: {} } })).toEqual({ name: "x", packages: [], classifiers: [], relations: [] });
    });

    it("upgrades a v2 file carrying classifier overrides to v3 and keeps them", () => {
        const m = model({ classifiers: [cls("c1", "C1", "class", null)] });
        m.layout = { classifiers: { c1: { x: 5, y: 6 } } };
        const migrated = parseModelFile({ schemaVersion: 2, rev: 3, updatedAt: "", model: m });
        expect(migrated.status).toBe("loaded");
        expect(migrated.file.schemaVersion).toBe(4);
        expect(migrated.file.model.layout).toEqual({ classifiers: { c1: { x: 5, y: 6 } } });
    });

    it("reads an old v3 file that only has bounded contexts overrides unchanged", () => {
        const m = model({ packages: [pkg("p1", "限界上下文")], classifiers: [cls("c1", "C1", "class", "p1")] });
        m.layout = { packages: { p1: { x: 10, y: 20, w: 300, h: 200 } } };
        const parsed = parseModelFile({ schemaVersion: 3, rev: 7, updatedAt: "", model: m });
        expect(parsed.status).toBe("loaded");
        expect(parsed.file.schemaVersion).toBe(4);
        expect(parsed.file.model.layout).toEqual({ packages: { p1: { x: 10, y: 20, w: 300, h: 200 } } });
        expect("classifiers" in parsed.file.model.layout!).toBe(false);
    });
});

describe("schema v3 — classifier layout operations (v1.3 §2.9 / §5.7)", () => {
    it("setClassifierLayoutOverride sets, rounds, clamps and preserves bounded context overrides", () => {
        const m = model({ packages: [pkg("p1", "限界上下文")], classifiers: [cls("c1", "C1", "class", "p1")] });
        expect(setClassifierLayoutOverride(m, "missing", { x: 1, y: 2 })).toBe(false);
        expect(setClassifierLayoutOverride(m, "c1", { x: 10.6, y: -20.4 })).toBe(true);
        expect(m.layout).toEqual({ classifiers: { c1: { x: 11, y: -20 } } });
        expect(setClassifierLayoutOverride(m, "c1", { x: -999999, y: 999999 })).toBe(true);
        expect(m.layout!.classifiers!.c1).toEqual({ x: -100000, y: 100000 });
        // package overrides coexist and are preserved in both directions
        expect(setPackageLayoutOverride(m, "p1", { x: 40, y: 50 })).toBe(true);
        expect(m.layout).toEqual({
            packages: { p1: { x: 40, y: 50 } },
            classifiers: { c1: { x: -100000, y: 100000 } }
        });
        expect(setClassifierLayoutOverride(m, "c1", { x: 7, y: 8 })).toBe(true);
        expect(m.layout!.packages).toEqual({ p1: { x: 40, y: 50 } });
        expect(setPackageLayoutOverride(m, "p1", { x: 41, y: 51 })).toBe(true);
        expect(m.layout!.classifiers).toEqual({ c1: { x: 7, y: 8 } });
    });

    it("clearClassifierOverride removes one entry and drops layout when it was the last override", () => {
        const m = twoClassModel();
        m.layout = { classifiers: { c1: { x: 1, y: 2 }, c2: { x: 3, y: 4 } } };
        expect(clearClassifierOverride(m, "c1")).toBe(true);
        expect(m.layout).toEqual({ classifiers: { c2: { x: 3, y: 4 } } });
        expect(clearClassifierOverride(m, "c2")).toBe(true);
        expect(m.layout).toBeUndefined();
        expect("layout" in m).toBe(false);
        expect(clearClassifierOverride(m, "c2")).toBe(false);
    });

    it("moveClassifier clears that node's manual position (dropdown path) and keeps others", () => {
        const m = twoClassModel();
        m.layout = { packages: { p1: { x: 10, y: 20 } }, classifiers: { c1: { x: 1, y: 2 }, c2: { x: 3, y: 4 } } };
        expect(moveClassifier(m, "c1", "p2")).toBe(true);
        expect(m.classifiers.find((c) => c.id === "c1")!.packageId).toBe("p2");
        expect(m.layout).toEqual({ packages: { p1: { x: 10, y: 20 } }, classifiers: { c2: { x: 3, y: 4 } } });
        // Moving the last overridden node to root clears it and drops the empty layout.
        m.layout = { classifiers: { c1: { x: 5, y: 6 } } };
        expect(moveClassifier(m, "c1", null)).toBe(true);
        expect(m.layout).toBeUndefined();
    });

    it("deleteClassifier removes its override and cleans up an empty layout", () => {
        const m = twoClassModel();
        m.layout = { classifiers: { c1: { x: 1, y: 2 } } };
        expect(deleteClassifier(m, "c1")).toBe(0);
        expect(m.layout).toBeUndefined();
        const m2 = twoClassModel();
        m2.layout = { classifiers: { c1: { x: 1, y: 2 }, c2: { x: 3, y: 4 } } };
        deleteClassifier(m2, "c1");
        expect(m2.layout).toEqual({ classifiers: { c2: { x: 3, y: 4 } } });
    });

    it("deleteBounded Context cascades to overrides of classifiers inside the bounded context and its descendants", () => {
        const m = model({
            packages: [pkg("p1", "外"), pkg("p1a", "子", "p1"), pkg("p2", "旁")],
            classifiers: [
                cls("c1", "C1", "class", "p1"),
                cls("c2", "C2", "class", "p1a"),
                cls("c3", "C3", "class", "p2"),
                cls("c4", "C4", "class", null)
            ]
        });
        m.layout = {
            packages: { p1: { x: 1, y: 2 } },
            classifiers: { c1: { x: 1, y: 1 }, c2: { x: 2, y: 2 }, c3: { x: 3, y: 3 }, c4: { x: 4, y: 4 } }
        };
        expect(deletePackage(m, "p1")).not.toBeNull();
        expect(m.layout).toEqual({ classifiers: { c3: { x: 3, y: 3 }, c4: { x: 4, y: 4 } } });
        // When nothing remains the whole layout field is removed.
        const only = model({ packages: [pkg("p1", "外")], classifiers: [cls("c1", "C1", "class", "p1")] });
        only.layout = { classifiers: { c1: { x: 1, y: 2 } } };
        deletePackage(only, "p1");
        expect(only.layout).toBeUndefined();
    });

    it("clearLayoutOverrides (reset layout) clears bounded contexts and classifiers together", () => {
        const m = twoClassModel();
        m.layout = { packages: { p1: { x: 10, y: 20 } }, classifiers: { c1: { x: 1, y: 2 } } };
        expect(clearLayoutOverrides(m)).toBe(true);
        expect(m.layout).toBeUndefined();
        const onlyNodes = twoClassModel();
        onlyNodes.layout = { classifiers: { c1: { x: 1, y: 2 } } };
        expect(clearLayoutOverrides(onlyNodes)).toBe(true);
        expect(onlyNodes.layout).toBeUndefined();
    });

    it("moveBounded Context clears the moved bounded context's own override but keeps descendant bounded context and node overrides", () => {
        const m = model({
            packages: [pkg("p1", "外"), pkg("p1a", "子", "p1"), pkg("p2", "旁")],
            classifiers: [cls("c1", "C1", "class", "p1a")]
        });
        m.layout = {
            packages: { p1: { x: 1, y: 2 }, p1a: { x: 3, y: 4 } },
            classifiers: { c1: { x: 5, y: 6 } }
        };
        expect(movePackage(m, "p1", "p2")).toBe(true);
        expect(m.layout).toEqual({ packages: { p1a: { x: 3, y: 4 } }, classifiers: { c1: { x: 5, y: 6 } } });
    });

    it("duplicateClassifier gives the copy no override and keeps the original's", () => {
        const m = twoClassModel();
        m.layout = { classifiers: { c1: { x: 10, y: 20 } } };
        const copy = duplicateClassifier(m, "c1", "c1-copy");
        expect(copy).not.toBeNull();
        expect(m.layout).toEqual({ classifiers: { c1: { x: 10, y: 20 } } });
    });
});
