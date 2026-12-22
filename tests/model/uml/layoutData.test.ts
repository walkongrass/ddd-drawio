import { describe, expect, it } from "vitest";
import { normalizeModel } from "@/model/uml/normalize";
import {
    clearLayoutOverrides,
    clearPackageOverride,
    deletePackage,
    movePackage,
    setPackageLayoutOverride
} from "@/model/uml/operations";
import { createModelStore } from "@/stores/modelStore";
import { parseModelFile, nextModelFile, createEmptyModelFile, SCHEMA_VERSION } from "@/model/uml/storage";
import { UML_SCHEMA_VERSION } from "@/model/uml/types";
import { cls, model, pkg, validModel } from "./fixtures";

function layoutModel(): ReturnType<typeof model> {
    const m = model({
        packages: [pkg("p1", "外层"), pkg("p2", "内层", "p1"), pkg("p3", "旁"), pkg("p4", "旁子", "p3")],
        classifiers: [cls("c1", "C1", "class", "p1")]
    });
    m.layout = { packages: { p1: { x: 40, y: 60, w: 300, h: 220 }, p2: { x: 20, y: 40 }, p3: { x: -30, y: 20 } } };
    return m;
}

describe("schema v3 — layout normalization", () => {
    it("targets schemaVersion 4 (multi-project storage envelope, #40)", () => {
        expect(UML_SCHEMA_VERSION).toBe(4);
        expect(SCHEMA_VERSION).toBe(4);
        expect(createEmptyModelFile().schemaVersion).toBe(4);
    });

    it("keeps valid bounded context overrides and omits layout when empty or absent", () => {
        const normalized = normalizeModel(layoutModel());
        expect(normalized.layout).toEqual({
            packages: {
                p1: { x: 40, y: 60, w: 300, h: 220 },
                p2: { x: 20, y: 40 },
                p3: { x: -30, y: 20 }
            }
        });
        // Without overrides the model stays shape-identical to v2 (no layout key at all).
        const plain = normalizeModel(validModel());
        expect(plain).toEqual(validModel());
        expect("layout" in plain).toBe(false);
        expect(normalizeModel({ name: "x", layout: {} })).toEqual({ name: "x", packages: [], classifiers: [], relations: [] });
        expect(normalizeModel({ name: "x", layout: { packages: {} } })).toEqual({ name: "x", packages: [], classifiers: [], relations: [] });
    });

    it("drops overrides for missing bounded contexts and invalid fields, rounds and clamps", () => {
        const normalized = normalizeModel({
            packages: [{ id: "p1", name: "限界上下文", parentId: null }],
            layout: {
                packages: {
                    missing: { x: 1, y: 2 },
                    p1: { x: 10.6, y: -20.4, w: 5000.2, h: 3.8 },
                    other: "nope"
                }
            }
        });
        expect(normalized.layout).toEqual({ packages: { p1: { x: 11, y: -20, w: 4000, h: 4 } } });
        const clamped = normalizeModel({
            packages: [{ id: "p1", name: "限界上下文", parentId: null }],
            layout: { packages: { p1: { x: -999999, y: 999999, w: -5, h: 0 } } }
        });
        expect(clamped.layout).toEqual({ packages: { p1: { x: -100000, y: 100000, w: 1, h: 1 } } });
    });

    it("keeps w/h-only overrides but drops an incomplete x/y pair", () => {
        const normalized = normalizeModel({
            packages: [{ id: "p1", name: "限界上下文", parentId: null }],
            layout: { packages: { p1: { x: 12, w: 320, h: 200 } } }
        });
        expect(normalized.layout).toEqual({ packages: { p1: { w: 320, h: 200 } } });
    });
});

describe("schema v3 — layout operations", () => {
    it("sets, merges and clears overrides through setBounded ContextLayoutOverride", () => {
        const m = model({ packages: [pkg("p1", "限界上下文")] });
        expect(setPackageLayoutOverride(m, "missing", { x: 1, y: 2 })).toBe(false);
        expect(setPackageLayoutOverride(m, "p1", { x: 10.4, y: -5.6 })).toBe(true);
        expect(m.layout).toEqual({ packages: { p1: { x: 10, y: -6 } } });
        // Moving again keeps an existing manual size.
        setPackageLayoutOverride(m, "p1", { w: 320, h: 260, x: 10, y: -6 });
        setPackageLayoutOverride(m, "p1", { x: 50, y: 60 });
        expect(m.layout!.packages!.p1).toEqual({ x: 50, y: 60, w: 320, h: 260 });
        // Resizing replaces all four.
        setPackageLayoutOverride(m, "p1", { x: 50, y: 60, w: 400, h: 300 });
        expect(m.layout!.packages!.p1).toEqual({ x: 50, y: 60, w: 400, h: 300 });

        expect(clearPackageOverride(m, "p1")).toBe(true);
        expect(m.layout).toBeUndefined();
        expect(clearPackageOverride(m, "p1")).toBe(false);
    });

    it("clearLayoutOverrides removes the whole layout field", () => {
        const m = layoutModel();
        expect(clearLayoutOverrides(m)).toBe(true);
        expect(m.layout).toBeUndefined();
        expect("layout" in m).toBe(false);
        expect(clearLayoutOverrides(m)).toBe(false);
    });

    it("deleteBounded Context removes overrides of the bounded context and all descendants", () => {
        const m = layoutModel();
        const result = deletePackage(m, "p1");
        expect(result).not.toBeNull();
        expect(m.layout).toEqual({ packages: { p3: { x: -30, y: 20 } } });
    });

    it("moveBounded Context clears the moved bounded context's own override but keeps its descendants' and siblings'", () => {
        const m = layoutModel();
        m.layout = { packages: { p1: { x: 1, y: 2 }, p2: { x: 20, y: 40 }, p3: { x: -30, y: 20 } } };
        expect(movePackage(m, "p1", null)).toBe(true);
        expect(m.layout).toEqual({ packages: { p2: { x: 20, y: 40 }, p3: { x: -30, y: 20 } } });
        // Moving the last overridden package cleans up the empty layout object.
        const only = model({ packages: [pkg("a", "A"), pkg("b", "B")] });
        setPackageLayoutOverride(only, "a", { x: 5, y: 6 });
        movePackage(only, "a", "b");
        expect(only.layout).toBeUndefined();
    });
});

describe("schema v3 — storage migration", () => {
    it("reads a v2 file as v3 (layout preserved if present, absent otherwise)", () => {
        const plainV2 = { schemaVersion: 2, rev: 4, updatedAt: "2026-12-16T08:00:00.000Z", model: validModel() };
        const result = parseModelFile(plainV2);
        expect(result.status).toBe("loaded");
        expect(result.file.schemaVersion).toBe(4);
        expect(result.file.rev).toBe(4);
        expect(result.file.model.layout).toBeUndefined();

        const m = layoutModel();
        const withLayout = { schemaVersion: 2, rev: 2, updatedAt: "", model: m };
        const migrated = parseModelFile(withLayout);
        expect(migrated.status).toBe("loaded");
        expect(migrated.file.schemaVersion).toBe(4);
        expect(migrated.file.model.layout).toEqual(m.layout);
    });

    it("writes v4 on the next save and never adds layout when there is none", () => {
        const next = nextModelFile(createEmptyModelFile(), validModel(), new Date("2026-12-16T08:30:00.000Z"));
        expect(next.schemaVersion).toBe(4);
        expect(next.model.layout).toBeUndefined();
    });

    it("modelStore migrates a legacy v2 model.json to prj-legacy and saves back as v4", async () => {
        const files: Record<string, unknown> = {
            "model.json": { schemaVersion: 2, rev: 1, updatedAt: "2026-12-16T08:00:00.000Z", model: validModel() }
        };
        const plugin = {
            files,
            data: {} as Record<string, unknown>,
            async loadData(name: string): Promise<unknown> {
                return structuredClone(files[name]);
            },
            async saveData(name: string, content: unknown): Promise<unknown> {
                files[name] = structuredClone(content);
                return { code: 0, msg: "", data: null };
            }
        };
        const store = createModelStore(plugin, { debounceMs: 5, now: () => new Date("2026-12-16T08:00:00.000Z") });
        await store.load();
        expect(store.getState().file.schemaVersion).toBe(4);
        expect(store.getState().activeProjectId).toBe("prj-legacy");
        // Migration wrote the project file + index; the legacy model.json is kept untouched.
        expect((files["projects/prj-legacy.json"] as { schemaVersion: number }).schemaVersion).toBe(4);
        expect(files["model.json"]).toMatchObject({ schemaVersion: 2, rev: 1 });
        store.update((m) => {
            m.name = "改名";
        });
        await new Promise((resolve) => setTimeout(resolve, 30));
        const saved = files["projects/prj-legacy.json"] as { schemaVersion: number; rev: number; model: { name: string } };
        expect(saved.schemaVersion).toBe(4);
        expect(saved.rev).toBe(2);
        expect(saved.model.name).toBe("改名");
        expect((files["model.json"] as { model: { name: string } }).model.name).toBe("电商订单系统");
    });
});
