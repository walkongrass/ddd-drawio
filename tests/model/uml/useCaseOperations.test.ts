import { describe, expect, it } from "vitest";
import { createSampleProjectModel, createUseCaseSample } from "@/model/uml/sample";
import {
    addActor,
    addBoundary,
    addUseCase,
    addUseCaseRelation,
    boundaryUseCaseCount,
    clearUseCaseLayout,
    clearUseCaseLayoutOverride,
    deleteActor,
    deleteBoundary,
    deleteUseCase,
    deleteUseCaseRelation,
    duplicateActor,
    duplicateUseCase,
    findActor,
    findBoundary,
    findUseCase,
    findUseCaseRelation,
    getUseCaseBoundaryLayoutOverride,
    getUseCaseLayoutOverride,
    hasUseCaseManualLayout,
    setActorName,
    setBoundaryName,
    setUseCaseBoundary,
    setUseCaseBoundaryLayoutOverride,
    setUseCaseLayoutOverride,
    setUseCaseName,
    setUseCaseRelationKind,
    setUseCaseRelationLabel,
    updateUseCaseRelationEndpoints,
    useCaseRelationCountForNode
} from "@/model/uml/useCaseOperations";
import { createEmptyModel, type Model } from "@/model/uml/types";

function sampleModel(): Model {
    return createSampleProjectModel();
}

function miniModel(): Model {
    const model = createEmptyModel("测试");
    model.useCase = {
        actors: [
            { id: "ac-a", name: "顾客" },
            { id: "ac-b", name: "管理员" }
        ],
        boundaries: [{ id: "sb-1", name: "系统" }],
        useCases: [
            { id: "uc-1", name: "下单", boundaryId: "sb-1" },
            { id: "uc-2", name: "支付", boundaryId: "sb-1" },
            { id: "uc-3", name: "退款", boundaryId: null }
        ],
        relations: [
            { id: "ur-a1", kind: "ASSOCIATION", fromId: "ac-a", toId: "uc-1", label: "发起" },
            { id: "ur-12", kind: "INCLUDE", fromId: "uc-1", toId: "uc-2", label: "" },
            { id: "ur-13", kind: "EXTEND", fromId: "uc-3", toId: "uc-1", label: "" },
            { id: "ur-aa", kind: "GENERALIZATION", fromId: "ac-b", toId: "ac-a", label: "" }
        ]
    };
    return model;
}

describe("use case operations — create / rename", () => {
    it("auto-creates model.useCase and appends actors, boundaries and use cases with default names", () => {
        const model = createEmptyModel("空");
        const actor = addActor(model);
        expect(actor.name).toBe("新参与者");
        expect(actor.id.startsWith("ac-")).toBe(true);
        const boundary = addBoundary(model);
        expect(boundary.name).toBe("新系统边界");
        expect(boundary.id.startsWith("sb-")).toBe(true);
        const uc = addUseCase(model, boundary.id);
        expect(uc).toMatchObject({ name: "新用例", boundaryId: boundary.id });
        expect(uc!.id.startsWith("uc-")).toBe(true);
        expect(model.useCase?.actors).toHaveLength(1);
        expect(model.useCase?.boundaries).toHaveLength(1);
        expect(model.useCase?.useCases).toHaveLength(1);
        expect(JSON.parse(JSON.stringify(model)).useCase).toEqual(model.useCase);
    });

    it("supports explicit ids, names and nullable boundary; rejects a missing boundary", () => {
        const model = createEmptyModel("空");
        const actor = addActor(model, "甲".repeat(50), "ac-x");
        expect(actor.id).toBe("ac-x");
        expect(Array.from(actor.name)).toHaveLength(40);
        expect(addUseCase(model, "sb-missing", "孤儿")).toBeNull();
        expect(model.useCase?.useCases).toEqual([]);
        const empty = createEmptyModel("空");
        expect(addUseCase(empty, "sb-missing", "孤儿")).toBeNull();
        expect("useCase" in empty).toBe(false);
        const uc = addUseCase(model, null, "未归属用例", "uc-x");
        expect(uc).toEqual({ id: "uc-x", name: "未归属用例", boundaryId: null });
    });

    it("renames actors / boundaries / use cases (truncated to 40 code points)", () => {
        const model = miniModel();
        expect(setActorName(model, "ac-a", "新参与者名")).toBe(true);
        expect(findActor(model, "ac-a")?.name).toBe("新参与者名");
        expect(setBoundaryName(model, "sb-1", "乙".repeat(44))).toBe(true);
        expect(Array.from(findBoundary(model, "sb-1")!.name)).toHaveLength(40);
        expect(setUseCaseName(model, "uc-1", "下单 V2")).toBe(true);
        expect(findUseCase(model, "uc-1")?.name).toBe("下单 V2");
        expect(setActorName(model, "nope", "x")).toBe(false);
        expect(setBoundaryName(model, "nope", "x")).toBe(false);
        expect(setUseCaseName(model, "nope", "x")).toBe(false);
    });

    it("changes a use case's boundary and keeps its layout override", () => {
        const model = miniModel();
        setUseCaseLayoutOverride(model, "usecase", "uc-3", 120, 80);
        expect(setUseCaseBoundary(model, "uc-3", "sb-1")).toBe(true);
        expect(findUseCase(model, "uc-3")?.boundaryId).toBe("sb-1");
        expect(getUseCaseLayoutOverride(model, "usecase", "uc-3")).toEqual({ x: 120, y: 80 });
        expect(setUseCaseBoundary(model, "uc-3", null)).toBe(true);
        expect(findUseCase(model, "uc-3")?.boundaryId).toBeNull();
        expect(setUseCaseBoundary(model, "uc-3", "sb-missing")).toBe(false);
        expect(setUseCaseBoundary(model, "uc-missing", "sb-1")).toBe(false);
    });
});

describe("use case operations — relations (AC-254)", () => {
    it("picks the default kind from the endpoint types and reverses usecase → actor association", () => {
        const model = createEmptyModel("空");
        const a = addActor(model, "A");
        const b = addActor(model, "B");
        const u1 = addUseCase(model, null, "U1")!;
        const u2 = addUseCase(model, null, "U2")!;
        const r1 = addUseCaseRelation(model, { fromId: a.id, toId: u1.id });
        expect(r1.ok && r1.relation).toMatchObject({ kind: "ASSOCIATION", fromId: a.id, toId: u1.id, label: "" });
        expect(r1.ok && r1.relation.id.startsWith("ur-")).toBe(true);
        const r2 = addUseCaseRelation(model, { fromId: a.id, toId: b.id });
        expect(r2.ok && r2.relation.kind).toBe("GENERALIZATION");
        const r3 = addUseCaseRelation(model, { fromId: u1.id, toId: u2.id });
        expect(r3.ok && r3.relation.kind).toBe("INCLUDE");
        const r4 = addUseCaseRelation(model, { fromId: u2.id, toId: a.id });
        expect(r4.ok && r4.relation).toMatchObject({ kind: "ASSOCIATION", fromId: a.id, toId: u2.id });
        const r5 = addUseCaseRelation(model, { kind: "ASSOCIATION", fromId: u1.id, toId: b.id });
        expect(r5.ok && r5.relation).toMatchObject({ kind: "ASSOCIATION", fromId: b.id, toId: u1.id });
    });

    it("stores association labels and drops labels for include / extend / generalization", () => {
        const model = miniModel();
        const ok = addUseCaseRelation(model, { kind: "ASSOCIATION", fromId: "ac-b", toId: "uc-2", label: "标".repeat(50) });
        expect(ok.ok).toBe(true);
        if (ok.ok) {
            expect(Array.from(ok.relation.label)).toHaveLength(40);
        }
        const inc = addUseCaseRelation(model, { kind: "EXTEND", fromId: "uc-2", toId: "uc-1", label: "ignored" });
        expect(inc.ok).toBe(true);
        if (inc.ok) {
            expect(inc.relation.label).toBe("");
        }
    });

    it("rejects unknown kind, missing endpoint, self link, illegal endpoint types and duplicates", () => {
        const model = miniModel();
        const fail = (input: Parameters<typeof addUseCaseRelation>[1]) => {
            const res = addUseCaseRelation(model, input);
            return res.ok ? "" : res.reason;
        };
        expect(fail({ kind: "INHERITANCE" as never, fromId: "ac-a", toId: "uc-2" })).toBe("未知的关系类型");
        expect(fail({ fromId: "ac-a", toId: "uc-missing" })).toBe("元素不存在");
        expect(fail({ fromId: "sb-1", toId: "uc-2" })).toBe("元素不存在");
        expect(fail({ kind: "INCLUDE", fromId: "uc-2", toId: "uc-2" })).toBe("不能连到自身");
        expect(fail({ kind: "ASSOCIATION", fromId: "ac-a", toId: "ac-b" })).toBe("「关联」只能从参与者指向用例");
        expect(fail({ kind: "INCLUDE", fromId: "ac-a", toId: "uc-2" })).toBe("「包含」只能从用例指向用例");
        expect(fail({ kind: "GENERALIZATION", fromId: "ac-a", toId: "uc-2" })).toBe("「泛化」只能从参与者指向参与者，或从用例指向用例");
        expect(fail({ kind: "ASSOCIATION", fromId: "ac-a", toId: "uc-1" })).toBe("已存在相同的「关联」关系（顾客 → 下单）");
        expect(fail({ kind: "INCLUDE", fromId: "uc-1", toId: "uc-2" })).toBe("已存在相同的「包含」关系（下单 → 支付）");
        expect(model.useCase!.relations).toHaveLength(4);
    });

    it("does not create an empty useCase key when adding a relation to an empty model fails", () => {
        const model = createEmptyModel("空");
        const res = addUseCaseRelation(model, { fromId: "ac-x", toId: "uc-y" });
        expect(res.ok).toBe(false);
        expect("useCase" in model).toBe(false);
    });

    it("setUseCaseRelationKind switches kind only and preserves id / endpoints / label", () => {
        const model = miniModel();
        const res = setUseCaseRelationKind(model, "ur-12", "EXTEND");
        expect(res.ok).toBe(true);
        expect(findUseCaseRelation(model, "ur-12")).toEqual({ id: "ur-12", kind: "EXTEND", fromId: "uc-1", toId: "uc-2", label: "" });
        expect(setUseCaseRelationKind(model, "ur-12", "GENERALIZATION").ok).toBe(true);
        expect(findUseCaseRelation(model, "ur-12")?.kind).toBe("GENERALIZATION");
        const assoc = setUseCaseRelationKind(model, "ur-a1", "INCLUDE");
        expect(assoc).toEqual({ ok: false, reason: "「包含」只能从用例指向用例" });
        expect(findUseCaseRelation(model, "ur-a1")?.kind).toBe("ASSOCIATION");
        expect(setUseCaseRelationKind(model, "ur-aa", "INCLUDE")).toEqual({ ok: false, reason: "「包含」只能从用例指向用例" });
        expect(setUseCaseRelationKind(model, "ur-a1", "BOGUS" as never)).toEqual({ ok: false, reason: "未知的关系类型" });
        expect(setUseCaseRelationKind(model, "ur-missing", "INCLUDE")).toEqual({ ok: false, reason: "关系不存在" });
        // same kind is a no-op success
        expect(setUseCaseRelationKind(model, "ur-a1", "ASSOCIATION").ok).toBe(true);
        // duplicate: add EXTEND uc-1 → uc-2, then try switching ur-12 (uc-1 → uc-2) to EXTEND
        addUseCaseRelation(model, { kind: "EXTEND", fromId: "uc-1", toId: "uc-2" });
        const dup = setUseCaseRelationKind(model, "ur-12", "EXTEND");
        expect(dup.ok).toBe(false);
        if (!dup.ok) {
            expect(dup.reason).toContain("已存在相同的「扩展」关系");
        }
        expect(findUseCaseRelation(model, "ur-12")?.kind).toBe("GENERALIZATION");
    });

    it("updateUseCaseRelationEndpoints auto-switches kind when needed and rejects bad targets", () => {
        const model = miniModel();
        // INCLUDE (uc-1 → uc-2) re-pointed to (uc-2 → uc-3): stays INCLUDE
        const r1 = updateUseCaseRelationEndpoints(model, "ur-12", "uc-2", "uc-3");
        expect(r1.ok && r1.relation).toMatchObject({ kind: "INCLUDE", fromId: "uc-2", toId: "uc-3" });
        expect(r1.ok && "autoSwitched" in r1 ? r1.autoSwitched : undefined).toBeUndefined();
        // re-point to (ac-a, uc-3): kinds [ASSOCIATION] → auto switch
        const r2 = updateUseCaseRelationEndpoints(model, "ur-12", "ac-a", "uc-3");
        expect(r2.ok).toBe(true);
        if (r2.ok) {
            expect(r2.relation).toMatchObject({ kind: "ASSOCIATION", fromId: "ac-a", toId: "uc-3" });
            expect(r2.autoSwitched).toEqual({ from: "INCLUDE", to: "ASSOCIATION" });
        }
        // (uc-2, uc-1) → kinds [INCLUDE, EXTEND, GENERALIZATION]: current ASSOCIATION not allowed → first available INCLUDE
        const r3 = updateUseCaseRelationEndpoints(model, "ur-12", "uc-2", "uc-1");
        expect(r3.ok).toBe(true);
        if (r3.ok) {
            expect(r3.relation.kind).toBe("INCLUDE");
            expect(r3.autoSwitched).toEqual({ from: "ASSOCIATION", to: "INCLUDE" });
        }
        // same element
        expect(updateUseCaseRelationEndpoints(model, "ur-12", "uc-1", "uc-1")).toEqual({
            ok: false,
            reason: "关系的起点和终点不能是同一个元素"
        });
        // usecase → actor has no kinds
        expect(updateUseCaseRelationEndpoints(model, "ur-12", "uc-1", "ac-a")).toEqual({
            ok: false,
            reason: "这两个元素之间没有可用的关系类型"
        });
        // duplicate target: ur-13 is EXTEND uc-3 → uc-1. re-point ur-12 (currently INCLUDE uc-2 → uc-1) to (uc-3, uc-1)
        // first restore ur-12 to INCLUDE? it is INCLUDE uc-2→uc-1; uc-3→uc-1 EXTEND differs by kind so ok; make it EXTEND duplicate:
        expect(findUseCaseRelation(model, "ur-12")).toMatchObject({ kind: "INCLUDE", fromId: "uc-2", toId: "uc-1" });
        setUseCaseRelationKind(model, "ur-12", "EXTEND");
        const dup = updateUseCaseRelationEndpoints(model, "ur-12", "uc-3", "uc-1");
        expect(dup.ok).toBe(false);
        if (!dup.ok) {
            expect(dup.reason).toContain("已存在相同的「扩展」关系");
        }
        expect(findUseCaseRelation(model, "ur-12")).toMatchObject({ kind: "EXTEND", fromId: "uc-2", toId: "uc-1" });
        expect(updateUseCaseRelationEndpoints(model, "ur-nope", "uc-1", "uc-2")).toEqual({ ok: false, reason: "关系不存在" });
        expect(updateUseCaseRelationEndpoints(model, "ur-12", "uc-1", "uc-nope")).toEqual({ ok: false, reason: "元素不存在" });
    });

    it("setUseCaseRelationLabel updates and truncates; delete removes one relation", () => {
        const model = miniModel();
        expect(setUseCaseRelationLabel(model, "ur-a1", "新标签")).toBe(true);
        expect(findUseCaseRelation(model, "ur-a1")?.label).toBe("新标签");
        expect(setUseCaseRelationLabel(model, "ur-a1", "字".repeat(60))).toBe(true);
        expect(Array.from(findUseCaseRelation(model, "ur-a1")!.label)).toHaveLength(40);
        expect(setUseCaseRelationLabel(model, "ur-missing", "x")).toBe(false);
        expect(deleteUseCaseRelation(model, "ur-12")).toBe(true);
        expect(findUseCaseRelation(model, "ur-12")).toBeUndefined();
        expect(deleteUseCaseRelation(model, "ur-12")).toBe(false);
        expect(model.useCase!.relations.map((r) => r.id)).toEqual(["ur-a1", "ur-13", "ur-aa"]);
    });
});

describe("use case operations — duplicate / delete", () => {
    it("duplicates actors and use cases right after the original with the 「副本」 name", () => {
        const model = miniModel();
        const copyActor = duplicateActor(model, "ac-a")!;
        expect(copyActor.id.startsWith("ac-")).toBe(true);
        expect(copyActor.name).toBe("顾客 副本");
        expect(model.useCase!.actors.map((a) => a.id)).toEqual(["ac-a", copyActor.id, "ac-b"]);
        expect(copyActor.id).not.toBe("ac-a");
        setActorName(model, "ac-b", "   ");
        const copyUnnamed = duplicateActor(model, "ac-b")!;
        expect(copyUnnamed.name).toBe("未命名 副本");
        setActorName(model, "ac-a", "名".repeat(40));
        const copyLong = duplicateActor(model, "ac-a")!;
        expect(Array.from(copyLong.name)).toHaveLength(40);
        expect(copyLong.name).toBe("名".repeat(40));
        setActorName(model, "ac-a", "名".repeat(37));
        expect(duplicateActor(model, "ac-a")!.name).toBe(`${"名".repeat(37)} 副本`);

        setUseCaseLayoutOverride(model, "usecase", "uc-2", 300, 200);
        const copyUc = duplicateUseCase(model, "uc-2")!;
        expect(copyUc.id.startsWith("uc-")).toBe(true);
        expect(copyUc).toMatchObject({ name: "支付 副本", boundaryId: "sb-1" });
        expect(model.useCase!.useCases.map((u) => u.id)).toEqual(["uc-1", "uc-2", copyUc.id, "uc-3"]);
        expect(getUseCaseLayoutOverride(model, "usecase", copyUc.id)).toBeUndefined();
        expect(getUseCaseLayoutOverride(model, "usecase", "uc-2")).toEqual({ x: 300, y: 200 });
        expect(duplicateActor(model, "nope")).toBeNull();
        expect(duplicateUseCase(model, "nope")).toBeNull();
    });

    it("accepts localized suffix / unnamed options (English UI: 「Untitled copy」, 「X copy」)", () => {
        const model = miniModel();
        const options = { suffix: " copy", unnamed: "Untitled" };
        setActorName(model, "ac-b", "");
        const copyActor = duplicateActor(model, "ac-b", undefined, options)!;
        expect(copyActor.name).toBe("Untitled copy");
        expect(duplicateActor(model, "ac-a", undefined, options)!.name).toBe("顾客 copy");
        const copyUc = duplicateUseCase(model, "uc-2", undefined, options)!;
        expect(copyUc.name).toBe("支付 copy");
        expect(copyUc.boundaryId).toBe("sb-1");
        // default options keep the zh-CN wording
        expect(duplicateActor(model, "ac-a")!.name).toBe("顾客 副本");
    });

    it("deletes actors / use cases with cascade, layout cleanup and empty-diagram pruning", () => {
        const model = miniModel();
        setUseCaseLayoutOverride(model, "actor", "ac-a", 10, 20);
        setUseCaseLayoutOverride(model, "usecase", "uc-1", 30, 40);
        expect(useCaseRelationCountForNode(model, "ac-a")).toBe(2);
        expect(deleteActor(model, "ac-a")).toEqual({ removedRelations: 2 });
        expect(findActor(model, "ac-a")).toBeUndefined();
        expect(findUseCaseRelation(model, "ur-a1")).toBeUndefined();
        expect(findUseCaseRelation(model, "ur-aa")).toBeUndefined();
        expect(getUseCaseLayoutOverride(model, "actor", "ac-a")).toBeUndefined();
        expect(deleteActor(model, "ac-a")).toBeNull();

        expect(useCaseRelationCountForNode(model, "uc-1")).toBe(2); // ur-12 include + ur-13 extend
        expect(deleteUseCase(model, "uc-1")).toEqual({ removedRelations: 2 });
        expect(findUseCase(model, "uc-1")).toBeUndefined();
        expect(model.useCase!.relations).toEqual([]);
        expect(getUseCaseLayoutOverride(model, "usecase", "uc-1")).toBeUndefined();
        expect(deleteUseCase(model, "uc-1")).toBeNull();

        // delete last use case → relations cascade; actors/boundary still keep the diagram
        deleteUseCase(model, "uc-2");
        deleteUseCase(model, "uc-3");
        expect("useCase" in model).toBe(true);
        expect(model.useCase!.relations).toEqual([]);
        // remove last actor → diagram has only boundary → still present
        deleteActor(model, "ac-b");
        expect(model.useCase?.boundaries).toHaveLength(1);
        // empty boundary delete → diagram becomes empty → key removed entirely
        expect(deleteBoundary(model, "sb-1")).toEqual({ unassignedUseCases: 0 });
        expect("useCase" in model).toBe(false);
        expect(deleteBoundary(model, "sb-1")).toBeNull();
    });

    it("deleteBoundary keeps member use cases as unassigned and reports the count", () => {
        const model = miniModel();
        expect(boundaryUseCaseCount(model, "sb-1")).toBe(2);
        expect(deleteBoundary(model, "sb-1")).toEqual({ unassignedUseCases: 2 });
        expect(findBoundary(model, "sb-1")).toBeUndefined();
        expect(model.useCase!.useCases.map((u) => [u.id, u.boundaryId])).toEqual([
            ["uc-1", null],
            ["uc-2", null],
            ["uc-3", null]
        ]);
        expect(model.useCase!.relations).toHaveLength(4);
    });

    it("prunes layout when the last override is cleared by delete / clear", () => {
        const model = miniModel();
        setUseCaseLayoutOverride(model, "actor", "ac-a", 10, 20);
        deleteActor(model, "ac-a");
        expect("layout" in model.useCase!).toBe(false);
    });
});

describe("use case layout overrides", () => {
    it("sets, rounds, clamps and reads back world-coordinate overrides", () => {
        const model = miniModel();
        expect(hasUseCaseManualLayout(model)).toBe(false);
        expect(setUseCaseLayoutOverride(model, "actor", "ac-a", 12.6, -3.4)).toBe(true);
        expect(getUseCaseLayoutOverride(model, "actor", "ac-a")).toEqual({ x: 13, y: -3 });
        expect(setUseCaseLayoutOverride(model, "usecase", "uc-1", 99999, -99999)).toBe(true);
        expect(getUseCaseLayoutOverride(model, "usecase", "uc-1")).toEqual({ x: 50000, y: -50000 });
        expect(model.useCase!.layout).toEqual({
            actors: { "ac-a": { x: 13, y: -3 } },
            useCases: { "uc-1": { x: 50000, y: -50000 } }
        });
        expect(hasUseCaseManualLayout(model)).toBe(true);
        expect(setUseCaseLayoutOverride(model, "actor", "uc-1", 1, 2)).toBe(false);
        expect(setUseCaseLayoutOverride(model, "usecase", "sb-1", 1, 2)).toBe(false);
        expect(setUseCaseLayoutOverride(model, "actor", "ac-a", Number.NaN, 2)).toBe(false);
        expect(getUseCaseLayoutOverride(model, "actor", "ac-a")).toEqual({ x: 13, y: -3 });
    });

    it("clears one override, then the whole layout when the last one goes", () => {
        const model = miniModel();
        setUseCaseLayoutOverride(model, "actor", "ac-a", 1, 2);
        setUseCaseLayoutOverride(model, "usecase", "uc-1", 3, 4);
        expect(clearUseCaseLayoutOverride(model, "actor", "ac-a")).toBe(true);
        expect(getUseCaseLayoutOverride(model, "actor", "ac-a")).toBeUndefined();
        expect(model.useCase!.layout).toEqual({ useCases: { "uc-1": { x: 3, y: 4 } } });
        expect(clearUseCaseLayoutOverride(model, "actor", "ac-a")).toBe(false);
        expect(clearUseCaseLayoutOverride(model, "usecase", "uc-1")).toBe(true);
        expect("layout" in model.useCase!).toBe(false);
        expect(clearUseCaseLayout(model)).toBe(false);
        setUseCaseLayoutOverride(model, "actor", "ac-a", 1, 2);
        expect(clearUseCaseLayout(model)).toBe(true);
        expect(hasUseCaseManualLayout(model)).toBe(false);
    });

    it("treats the sample use case as having no manual layout", () => {
        const model = sampleModel();
        expect(hasUseCaseManualLayout(model)).toBe(false);
        expect(createUseCaseSample().relations).toHaveLength(10);
    });
});

describe("use case boundary layout overrides (v1.12 §21.4 / §21.7)", () => {
    it("sets, rounds, clamps and reads back boundary overrides (x/y ±50000, w/h [1, 4000]); invalid input returns false", () => {
        const model = miniModel();
        expect(getUseCaseBoundaryLayoutOverride(model, "sb-1")).toBeUndefined();
        expect(setUseCaseBoundaryLayoutOverride(model, "sb-1", { x: 12.6, y: -3.4, w: 5000, h: 0.4 })).toBe(true);
        expect(getUseCaseBoundaryLayoutOverride(model, "sb-1")).toEqual({ x: 13, y: -3, w: 4000, h: 1 });
        expect(model.useCase!.layout).toEqual({ boundaries: { "sb-1": { x: 13, y: -3, w: 4000, h: 1 } } });
        expect(hasUseCaseManualLayout(model)).toBe(true);

        // x/y only keeps the record without w/h (drag without resize)
        expect(setUseCaseBoundaryLayoutOverride(model, "sb-1", { x: 99999, y: -99999 })).toBe(true);
        expect(getUseCaseBoundaryLayoutOverride(model, "sb-1")).toEqual({ x: 50000, y: -50000 });

        // returned record is a copy — mutating it does not touch the model
        const copy = getUseCaseBoundaryLayoutOverride(model, "sb-1")!;
        copy.x = 1;
        expect(getUseCaseBoundaryLayoutOverride(model, "sb-1")).toEqual({ x: 50000, y: -50000 });

        expect(setUseCaseBoundaryLayoutOverride(model, "ghost", { x: 1, y: 2 })).toBe(false);
        expect(setUseCaseBoundaryLayoutOverride(model, "sb-1", { x: Number.NaN, y: 2 })).toBe(false);
        expect(setUseCaseBoundaryLayoutOverride(model, "sb-1", { x: 1, y: Number.POSITIVE_INFINITY })).toBe(false);
        expect(getUseCaseBoundaryLayoutOverride(model, "sb-1")).toEqual({ x: 50000, y: -50000 });
    });

    it("treats only-boundary overrides as manual layout; clearUseCaseLayoutOverride accepts the boundary kind and prunes the layout", () => {
        const model = miniModel();
        setUseCaseBoundaryLayoutOverride(model, "sb-1", { x: 10, y: 20 });
        expect(hasUseCaseManualLayout(model)).toBe(true);
        expect(clearUseCaseLayoutOverride(model, "boundary", "sb-1")).toBe(true);
        expect("layout" in model.useCase!).toBe(false);
        expect(clearUseCaseLayoutOverride(model, "boundary", "sb-1")).toBe(false);

        setUseCaseLayoutOverride(model, "actor", "ac-a", 1, 2);
        setUseCaseBoundaryLayoutOverride(model, "sb-1", { x: 10, y: 20, w: 300, h: 200 });
        expect(clearUseCaseLayoutOverride(model, "actor", "ac-a")).toBe(true);
        expect(model.useCase!.layout).toEqual({ boundaries: { "sb-1": { x: 10, y: 20, w: 300, h: 200 } } });
        expect(clearUseCaseLayoutOverride(model, "boundary", "sb-1")).toBe(true);
        expect("layout" in model.useCase!).toBe(false);
    });

    it("clearUseCaseLayout wipes boundary overrides too (reset layout)", () => {
        const model = miniModel();
        setUseCaseBoundaryLayoutOverride(model, "sb-1", { x: 10, y: 20, w: 300, h: 200 });
        expect(hasUseCaseManualLayout(model)).toBe(true);
        expect(clearUseCaseLayout(model)).toBe(true);
        expect("layout" in model.useCase!).toBe(false);
        expect(hasUseCaseManualLayout(model)).toBe(false);
    });

    it("deleteBoundary drops the boundary's own override and prunes empty layout, keeping other overrides", () => {
        const model = miniModel();
        setUseCaseBoundaryLayoutOverride(model, "sb-1", { x: 10, y: 20, w: 300, h: 200 });
        expect(deleteBoundary(model, "sb-1")).toEqual({ unassignedUseCases: 2 });
        expect("layout" in model.useCase!).toBe(false);

        const model2 = miniModel();
        setUseCaseLayoutOverride(model2, "usecase", "uc-3", 100, 200);
        setUseCaseBoundaryLayoutOverride(model2, "sb-1", { x: 10, y: 20 });
        deleteBoundary(model2, "sb-1");
        expect(model2.useCase!.layout).toEqual({ useCases: { "uc-3": { x: 100, y: 200 } } });
        expect(hasUseCaseManualLayout(model2)).toBe(true);
    });

    it("treats an empty boundaries record as no manual layout and cleans it up on delete", () => {
        const model = miniModel();
        model.useCase!.layout = { boundaries: {} };
        expect(hasUseCaseManualLayout(model)).toBe(false);
        expect(clearUseCaseLayoutOverride(model, "boundary", "sb-1")).toBe(false);
        deleteBoundary(model, "sb-1");
        expect("boundaries" in (model.useCase!.layout ?? {})).toBe(false);
    });
});
