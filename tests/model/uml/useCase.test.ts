import { describe, expect, it } from "vitest";
import { normalizeModel } from "@/model/uml/normalize";
import { createSampleModel, createSampleProjectModel, createUseCaseSample } from "@/model/uml/sample";
import {
    USE_CASE_COORD_MAX,
    USE_CASE_LABEL_MAX,
    USE_CASE_NAME_MAX,
    actorDisplayName,
    boundaryDisplayName,
    createEmptyUseCase,
    duplicateUseCaseRelationMessage,
    findDuplicateUseCaseRelation,
    hasUseCaseContent,
    isUseCaseRelationKind,
    normalizeUseCase,
    useCaseCounts,
    useCaseDisplayName,
    useCaseEndpointError,
    useCaseKindsFor,
    useCaseNodeKind,
    useCaseRelationLabelText
} from "@/model/uml/useCase";
import type { UseCaseDiagram } from "@/model/uml/types";

function miniUseCase(): UseCaseDiagram {
    return {
        actors: [{ id: "ac-a", name: "顾客" }],
        boundaries: [{ id: "sb-1", name: "系统" }],
        useCases: [{ id: "uc-1", name: "下单", boundaryId: "sb-1" }],
        relations: [{ id: "ur-1", kind: "ASSOCIATION", fromId: "ac-a", toId: "uc-1", label: "发起" }]
    };
}

describe("normalizeModel — useCase optional field (AC-238)", () => {
    it("omits the useCase key for class-only models (sample, empty)", () => {
        const sample = createSampleModel();
        const normalized = normalizeModel(sample);
        expect("useCase" in normalized).toBe(false);
        expect(JSON.stringify(normalized)).toBe(JSON.stringify(sample));
        expect("useCase" in normalizeModel({ name: "x", packages: [], classifiers: [], relations: [] })).toBe(false);
    });

    it("normalizes and keeps a non-empty useCase", () => {
        const uc = miniUseCase();
        const normalized = normalizeModel({ name: "x", packages: [], classifiers: [], relations: [], useCase: uc });
        expect(normalized.useCase).toEqual(uc);
        expect(normalized.useCase).not.toBe(uc);
    });

    it("drops empty useCase objects and keeps schemaVersion-independent class output", () => {
        for (const raw of [
            {},
            { actors: [], boundaries: [], useCases: [], relations: [] },
            { actors: [], boundaries: [], useCases: [], relations: [{ id: "ur-1", kind: "ASSOCIATION", fromId: "a", toId: "b" }] },
            { actors: [], boundaries: [], useCases: [], relations: [], layout: { actors: { "ac-x": { x: 1, y: 2 } } } },
            "not-an-object",
            null
        ]) {
            const normalized = normalizeModel({ name: "x", packages: [], classifiers: [], relations: [], useCase: raw });
            expect("useCase" in normalized, JSON.stringify(raw)).toBe(false);
        }
    });

    it("hasUseCaseContent is true only when actors / boundaries / useCases are non-empty", () => {
        expect(hasUseCaseContent(undefined)).toBe(false);
        expect(hasUseCaseContent(createEmptyUseCase())).toBe(false);
        expect(hasUseCaseContent(miniUseCase())).toBe(true);
        expect(hasUseCaseContent({ actors: [{ id: "ac-1", name: "" }], boundaries: [], useCases: [], relations: [] })).toBe(true);
        expect(hasUseCaseContent({ actors: [], boundaries: [{ id: "sb-1", name: "" }], useCases: [], relations: [] })).toBe(true);
        expect(hasUseCaseContent({ actors: [], boundaries: [], useCases: [{ id: "uc-1", name: "", boundaryId: null }], relations: [] })).toBe(true);
    });
});

describe("normalizeUseCase — fields and dropping rules (AC-239)", () => {
    it("returns empty arrays for non-object input and fills missing arrays", () => {
        expect(normalizeUseCase(null)).toEqual({ actors: [], boundaries: [], useCases: [], relations: [] });
        expect(normalizeUseCase(42)).toEqual({ actors: [], boundaries: [], useCases: [], relations: [] });
        expect(normalizeUseCase({ actors: [{ id: "ac-1", name: "A" }] })).toEqual({
            actors: [{ id: "ac-1", name: "A" }],
            boundaries: [],
            useCases: [],
            relations: []
        });
    });

    it("drops malformed entries and duplicate ids across actors / boundaries / useCases", () => {
        const out = normalizeUseCase({
            actors: [null, {}, { id: "" }, { id: "ac-1", name: "A" }, { id: "ac-1", name: "dup" }, { id: "shared", name: "actor-wins" }],
            boundaries: [{ id: "sb-1", name: "系统" }, { id: "sb-1", name: "dup" }],
            useCases: [{ id: "uc-1", name: "U" }, { id: "uc-1", name: "dup" }, { id: "shared", name: "uc-dropped" }]
        });
        expect(out.actors).toEqual([
            { id: "ac-1", name: "A" },
            { id: "shared", name: "actor-wins" }
        ]);
        expect(out.boundaries).toEqual([{ id: "sb-1", name: "系统" }]);
        expect(out.useCases).toEqual([{ id: "uc-1", name: "U", boundaryId: null }]);
    });

    it("coerces names to strings and truncates to 40 code points (CJK / emoji safe)", () => {
        const long = "甲".repeat(45);
        const emoji = "😀".repeat(45);
        const out = normalizeUseCase({
            actors: [{ id: "ac-1", name: long }, { id: "ac-2", name: emoji }, { id: "ac-3" }],
            boundaries: [{ id: "sb-1", name: 123 }],
            useCases: [{ id: "uc-1", name: null }]
        });
        expect(Array.from(out.actors[0].name)).toHaveLength(USE_CASE_NAME_MAX);
        expect(Array.from(out.actors[1].name)).toHaveLength(USE_CASE_NAME_MAX);
        expect(out.actors[1].name).toBe("😀".repeat(40));
        expect(out.actors[2].name).toBe("");
        expect(out.boundaries[0].name).toBe("123");
        expect(out.useCases[0].name).toBe("");
        expect(USE_CASE_NAME_MAX).toBe(40);
        expect(USE_CASE_LABEL_MAX).toBe(40);
        expect(USE_CASE_COORD_MAX).toBe(50000);
    });

    it("sets dangling boundaryId to null and keeps valid ones (including forward references)", () => {
        const out = normalizeUseCase({
            useCases: [
                { id: "uc-1", name: "A", boundaryId: "sb-1" },
                { id: "uc-2", name: "B", boundaryId: "sb-missing" },
                { id: "uc-3", name: "C" },
                { id: "uc-4", name: "D", boundaryId: "" }
            ],
            boundaries: [{ id: "sb-1", name: "系统" }]
        });
        expect(out.useCases.map((u) => u.boundaryId)).toEqual(["sb-1", null, null, null]);
    });

    it("keeps only relations with a valid kind, existing endpoints, legal endpoint types and no self loop", () => {
        const out = normalizeUseCase({
            actors: [{ id: "a1", name: "A1" }, { id: "a2", name: "A2" }],
            useCases: [{ id: "u1", name: "U1" }, { id: "u2", name: "U2" }],
            relations: [
                { id: "r1", kind: "ASSOCIATION", fromId: "a1", toId: "u1", label: "" }, // ok
                { id: "r2", kind: "INCLUDE", fromId: "u1", toId: "u2", label: "" }, // ok
                { id: "r3", kind: "extend", fromId: "u1", toId: "u2", label: "" }, // lowercase → unknown kind
                { id: "r4", kind: "ASSOCIATION", fromId: "u1", toId: "a1", label: "" }, // reversed association not legal
                { id: "r5", kind: "INCLUDE", fromId: "a1", toId: "u1", label: "" }, // actor → usecase include illegal
                { id: "r6", kind: "GENERALIZATION", fromId: "a1", toId: "u1", label: "" }, // cross-type generalization
                { id: "r7", kind: "GENERALIZATION", fromId: "a2", toId: "a1", label: "" }, // ok
                { id: "r8", kind: "GENERALIZATION", fromId: "u2", toId: "u1", label: "" }, // ok
                { id: "r9", kind: "ASSOCIATION", fromId: "a1", toId: "a1", label: "" }, // self
                { id: "r10", kind: "ASSOCIATION", fromId: "a1", toId: "uc-missing", label: "" }, // dangling
                { id: "r11", kind: "EXTEND", fromId: "u1", toId: "u2", label: "" }, // ok
                "junk",
                { kind: "ASSOCIATION", fromId: "a1", toId: "u1" } // missing id
            ]
        });
        expect(out.relations.map((r) => r.id)).toEqual(["r1", "r2", "r7", "r8", "r11"]);
        expect(out.relations.map((r) => r.kind)).toEqual(["ASSOCIATION", "INCLUDE", "GENERALIZATION", "GENERALIZATION", "EXTEND"]);
    });

    it("drops duplicate (kind + fromId + toId) relations but keeps different kinds between the same pair", () => {
        const out = normalizeUseCase({
            actors: [{ id: "a1", name: "A" }],
            useCases: [{ id: "u1", name: "U1" }, { id: "u2", name: "U2" }],
            relations: [
                { id: "r1", kind: "INCLUDE", fromId: "u1", toId: "u2" },
                { id: "r2", kind: "INCLUDE", fromId: "u1", toId: "u2" }, // duplicate
                { id: "r3", kind: "EXTEND", fromId: "u1", toId: "u2" }, // different kind
                { id: "r4", kind: "ASSOCIATION", fromId: "a1", toId: "u1" },
                { id: "r5", kind: "ASSOCIATION", fromId: "a1", toId: "u1" } // duplicate
            ]
        });
        expect(out.relations.map((r) => r.id)).toEqual(["r1", "r3", "r4"]);
    });

    it("keeps label only for ASSOCIATION, truncated to 40 code points", () => {
        const long = "标".repeat(50);
        const out = normalizeUseCase({
            actors: [{ id: "a1", name: "A" }],
            useCases: [{ id: "u1", name: "U1" }, { id: "u2", name: "U2" }],
            relations: [
                { id: "r1", kind: "ASSOCIATION", fromId: "a1", toId: "u1", label: long },
                { id: "r2", kind: "INCLUDE", fromId: "u1", toId: "u2", label: "ignored" },
                { id: "r3", kind: "EXTEND", fromId: "u2", toId: "u1", label: "ignored" }
            ]
        });
        expect(Array.from(out.relations[0].label)).toHaveLength(40);
        expect(out.relations[1].label).toBe("");
        expect(out.relations[2].label).toBe("");
    });

    it("normalizes layout: existing ids only, rounded, clamped ±50000, empty → key absent", () => {
        const out = normalizeUseCase({
            actors: [{ id: "a1", name: "A" }],
            useCases: [{ id: "u1", name: "U1", boundaryId: null }],
            boundaries: [{ id: "sb-1", name: "S" }],
            layout: {
                actors: {
                    a1: { x: 12.6, y: -3.4 },
                    ghost: { x: 1, y: 2 },
                    "sb-1": { x: 1, y: 2 }
                },
                useCases: {
                    u1: { x: 99999, y: -99999 },
                    bad: { x: "1", y: 2 },
                    nan: { x: Number.NaN, y: 0 },
                    onlyX: { x: 5 }
                },
                boundaries: { "sb-1": { x: 0, y: 0 } }
            } as never
        });
        expect(out.layout).toEqual({
            actors: { a1: { x: 13, y: -3 } },
            useCases: { u1: { x: 50000, y: -50000 } },
            boundaries: { "sb-1": { x: 0, y: 0 } }
        });
    });

    it("normalizes boundary overrides: x/y clamp, w/h finite positive round-clamped to [1, 4000], invalid w/h omitted (x/y kept) (§21.4, AC-302)", () => {
        const out = normalizeUseCase({
            boundaries: [
                { id: "sb-1", name: "S1" },
                { id: "sb-2", name: "S2" },
                { id: "sb-3", name: "S3" },
                { id: "sb-4", name: "S4" },
                { id: "sb-5", name: "S5" }
            ],
            layout: {
                boundaries: {
                    "sb-1": { x: 12.6, y: -3.4, w: 5000, h: 4000.6 },
                    "sb-2": { x: 40.4, y: 50, w: 0.4, h: 4001 },
                    "sb-3": { x: 10, y: 20, w: 0, h: -5 },
                    "sb-4": { x: 10, y: 20, w: "abc", h: Number.NaN },
                    "sb-5": { x: 99999, y: -99999, w: 300.6, h: 120.2 },
                    ghost: { x: 1, y: 2, w: 300, h: 300 },
                    badX: { x: Number.POSITIVE_INFINITY, y: 0 },
                    badY: { x: 1 },
                    notObj: 5
                }
            } as never
        });
        expect(out.layout).toEqual({
            boundaries: {
                "sb-1": { x: 13, y: -3, w: 4000, h: 4000 },
                "sb-2": { x: 40, y: 50, w: 1, h: 4000 },
                "sb-3": { x: 10, y: 20 },
                "sb-4": { x: 10, y: 20 },
                "sb-5": { x: 50000, y: -50000, w: 301, h: 120 }
            }
        });
        expect("ghost" in (out.layout?.boundaries ?? {})).toBe(false);
    });

    it("keeps layout when only boundary overrides exist, and drops empty boundary record / all-empty layout", () => {
        const onlyBoundary = normalizeUseCase({
            boundaries: [{ id: "sb-1", name: "S" }],
            layout: { boundaries: { "sb-1": { x: 5, y: 6 } } }
        });
        expect(onlyBoundary.layout).toEqual({ boundaries: { "sb-1": { x: 5, y: 6 } } });
        expect(normalizeUseCase(onlyBoundary)).toEqual(onlyBoundary); // idempotent

        const emptyRecord = normalizeUseCase({
            boundaries: [{ id: "sb-1", name: "S" }],
            layout: { boundaries: {}, actors: {} }
        });
        expect("layout" in emptyRecord).toBe(false);

        const badOnly = normalizeUseCase({
            boundaries: [{ id: "sb-1", name: "S" }],
            layout: { boundaries: { "sb-1": { x: "1", y: 2 }, ghost: { x: 1, y: 2 } } }
        });
        expect("layout" in badOnly).toBe(false);
    });

    it("deletes layout when no valid override remains", () => {
        const out = normalizeUseCase({
            actors: [{ id: "a1", name: "A" }],
            layout: { actors: { ghost: { x: 1, y: 2 } }, useCases: {} }
        });
        expect("layout" in out).toBe(false);
    });

    it("is idempotent on the sample use case and keeps the optional layout", () => {
        const sample = createUseCaseSample();
        const once = normalizeUseCase(sample);
        expect(once).toEqual(sample);
        expect(normalizeUseCase(once)).toEqual(once);
        const withLayout = normalizeUseCase({ ...sample, layout: { actors: { "ac-customer": { x: 40, y: 50 } } } });
        expect(withLayout.layout).toEqual({ actors: { "ac-customer": { x: 40, y: 50 } } });
        expect(normalizeUseCase(withLayout)).toEqual(withLayout);
    });
});

describe("use case relation rules (AC-254)", () => {
    it("validates relation kinds", () => {
        expect(isUseCaseRelationKind("ASSOCIATION")).toBe(true);
        expect(isUseCaseRelationKind("INCLUDE")).toBe(true);
        expect(isUseCaseRelationKind("EXTEND")).toBe(true);
        expect(isUseCaseRelationKind("GENERALIZATION")).toBe(true);
        expect(isUseCaseRelationKind("association")).toBe(false);
        expect(isUseCaseRelationKind("INHERITANCE")).toBe(false);
        expect(isUseCaseRelationKind(null)).toBe(false);
    });

    it("computes the legal kind table and canonical order", () => {
        expect(useCaseKindsFor("actor", "usecase")).toEqual(["ASSOCIATION"]);
        expect(useCaseKindsFor("actor", "actor")).toEqual(["GENERALIZATION"]);
        expect(useCaseKindsFor("usecase", "usecase")).toEqual(["INCLUDE", "EXTEND", "GENERALIZATION"]);
        expect(useCaseKindsFor("usecase", "actor")).toEqual([]);
    });

    it("returns zh-CN endpoint errors", () => {
        expect(useCaseEndpointError("ASSOCIATION", "actor", "usecase")).toBeNull();
        expect(useCaseEndpointError("ASSOCIATION", "usecase", "actor")).toBe("「关联」只能从参与者指向用例");
        expect(useCaseEndpointError("INCLUDE", "actor", "usecase")).toBe("「包含」只能从用例指向用例");
        expect(useCaseEndpointError("EXTEND", "actor", "actor")).toBe("「扩展」只能从用例指向用例");
        expect(useCaseEndpointError("GENERALIZATION", "actor", "usecase")).toBe("「泛化」只能从参与者指向参与者，或从用例指向用例");
    });

    it("computes label text per kind", () => {
        expect(useCaseRelationLabelText({ kind: "INCLUDE", label: "ignored" })).toBe("«include»");
        expect(useCaseRelationLabelText({ kind: "EXTEND", label: "" })).toBe("«extend»");
        expect(useCaseRelationLabelText({ kind: "GENERALIZATION", label: "x" })).toBe("");
        expect(useCaseRelationLabelText({ kind: "ASSOCIATION", label: "  " })).toBe("");
        expect(useCaseRelationLabelText({ kind: "ASSOCIATION", label: " 发起 " })).toBe("发起");
    });

    it("finds duplicates and builds the duplicate message with display names", () => {
        const uc = miniUseCase();
        expect(findDuplicateUseCaseRelation(uc, "ASSOCIATION", "ac-a", "uc-1")?.id).toBe("ur-1");
        expect(findDuplicateUseCaseRelation(uc, "ASSOCIATION", "ac-a", "uc-1", "ur-1")).toBeUndefined();
        expect(findDuplicateUseCaseRelation(uc, "INCLUDE", "ac-a", "uc-1")).toBeUndefined();
        expect(duplicateUseCaseRelationMessage(uc, "ASSOCIATION", "ac-a", "uc-1")).toBe("已存在相同的「关联」关系（顾客 → 下单）");
        const unnamed = normalizeUseCase({
            actors: [{ id: "ac-a", name: "" }],
            useCases: [{ id: "uc-1", name: "" }, { id: "uc-2", name: "" }],
            relations: [{ id: "ur-1", kind: "INCLUDE", fromId: "uc-1", toId: "uc-2" }, { id: "ur-2", kind: "EXTEND", fromId: "uc-1", toId: "uc-2" }]
        });
        expect(duplicateUseCaseRelationMessage(unnamed, "EXTEND", "uc-1", "uc-2")).toBe("已存在相同的「扩展」关系（未命名用例 → 未命名用例）");
    });

    it("resolves node kinds and placeholder display names", () => {
        const uc = miniUseCase();
        expect(useCaseNodeKind(uc, "ac-a")).toBe("actor");
        expect(useCaseNodeKind(uc, "uc-1")).toBe("usecase");
        expect(useCaseNodeKind(uc, "sb-1")).toBeNull();
        expect(useCaseNodeKind(uc, "missing")).toBeNull();
        expect(actorDisplayName({ name: "  " })).toBe("未命名参与者");
        expect(useCaseDisplayName({ name: "" })).toBe("未命名用例");
        expect(boundaryDisplayName({ name: "" })).toBe("未命名边界");
        expect(actorDisplayName({ name: " 顾客 " })).toBe("顾客");
    });

    it("counts the use case contents", () => {
        expect(useCaseCounts(createEmptyUseCase())).toEqual({ actors: 0, useCases: 0, boundaries: 0, relations: 0 });
        const uc = miniUseCase();
        expect(useCaseCounts(uc)).toEqual({ actors: 1, useCases: 1, boundaries: 1, relations: 1 });
    });
});

describe("sample use case diagram (AC-255)", () => {
    it("has 1 boundary / 4 actors / 8 use cases / 10 relations (6 association, 2 include, 1 extend, 1 generalization)", () => {
        const uc = createUseCaseSample();
        expect(uc.boundaries).toEqual([{ id: "sb-shop", name: "电商订单系统" }]);
        expect(uc.actors.map((a) => a.id)).toEqual(["ac-customer", "ac-vip", "ac-paygate", "ac-admin"]);
        expect(uc.useCases.map((u) => u.id)).toEqual([
            "uc-browse",
            "uc-order",
            "uc-pay",
            "uc-ship",
            "uc-cancel",
            "uc-query",
            "uc-refund",
            "uc-manage"
        ]);
        expect(uc.useCases.every((u) => u.boundaryId === "sb-shop")).toBe(true);
        expect(uc.relations.map((r) => r.id)).toEqual([
            "ur-c-browse",
            "ur-c-order",
            "ur-c-query",
            "ur-c-cancel",
            "ur-pay-pay",
            "ur-admin-manage",
            "ur-vip-gen",
            "ur-order-ship",
            "ur-refund-query",
            "ur-cancel-order"
        ]);
        const byKind = (kind: string) => uc.relations.filter((r) => r.kind === kind);
        expect(byKind("ASSOCIATION")).toHaveLength(6);
        expect(byKind("INCLUDE")).toHaveLength(2);
        expect(byKind("EXTEND")).toHaveLength(1);
        expect(byKind("GENERALIZATION")).toHaveLength(1);
        expect(uc.relations.find((r) => r.id === "ur-vip-gen")).toMatchObject({ fromId: "ac-vip", toId: "ac-customer" });
        expect(uc.relations.find((r) => r.id === "ur-cancel-order")).toMatchObject({ fromId: "uc-cancel", toId: "uc-order" });
        expect(useCaseCounts(uc)).toEqual({ actors: 4, useCases: 8, boundaries: 1, relations: 10 });
        expect(uc.layout).toBeUndefined();
    });

    it("createSampleModel stays class-only while createSampleProjectModel carries both diagrams", () => {
        expect("useCase" in createSampleModel()).toBe(false);
        const full = createSampleProjectModel();
        expect(full.useCase).toEqual(createUseCaseSample());
        expect(full.packages).toHaveLength(3);
        expect(full.classifiers).toHaveLength(6);
        expect(full.relations).toHaveLength(5);
        expect(normalizeModel(full)).toEqual(full);
    });
});
