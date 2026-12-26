import { describe, expect, it } from "vitest";
import { createEmptyModel } from "@/model/uml/types";
import {
    allowedRelationKinds,
    canExport,
    canLink,
    findDuplicateRelation,
    firstErrorMessage,
    validateModel
} from "@/model/uml/validate";
import { cls, model, pkg, rel, validModel } from "./fixtures";

function codes(m: ReturnType<typeof validModel>): string[] {
    return validateModel(m).map((issue) => issue.code);
}

describe("validateModel — baseline", () => {
    it("accepts the sample model with no issues", () => {
        expect(validateModel(validModel())).toEqual([]);
        expect(canExport(validModel())).toBe(true);
        expect(firstErrorMessage(validModel())).toBe("");
    });

    it("reports the empty model and helpers", () => {
        const empty = createEmptyModel("空模型");
        expect(validateModel(empty).map((i) => [i.code, i.message])).toEqual([
            ["model.empty", "模型为空：至少添加 1 个类、接口或限界上下文，或 1 个用例、参与者或系统边界，或 1 张带参与者的时序图"]
        ]);
        expect(canExport(empty)).toBe(false);
        expect(firstErrorMessage(empty)).toBe("模型为空：至少添加 1 个类、接口或限界上下文，或 1 个用例、参与者或系统边界，或 1 张带参与者的时序图");
    });

    it("orders issues: model name → bounded contexts → classifiers → empty model → relations", () => {
        const m = model({
            name: " ",
            packages: [pkg("p1", " ")],
            classifiers: [cls("c1", "")],
            relations: [rel("e1", "ASSOCIATION", "c1", "c1")]
        });
        expect(codes(m)).toEqual([
            "model.name.required",
            "package.name.required",
            "classifier.name.required",
            "relation.invalid"
        ]);
    });

    it("does not require a model name when the model is empty (empty-model message is later)", () => {
        const m = createEmptyModel();
        expect(codes(m)).toEqual(["model.name.required", "model.empty"]);
        expect(firstErrorMessage(m)).toBe("工程名称不能为空");
    });
});

describe("validateModel — names and limits", () => {
    it("rejects empty and over-long model names", () => {
        expect(validateModel(model({ name: "   " }))[0]).toMatchObject({ code: "model.name.required", message: "工程名称不能为空" });
        expect(validateModel(model({ name: "名".repeat(61) }))[0]).toMatchObject({
            code: "model.name.tooLong",
            message: "工程名称不能超过 60 个字符"
        });
        expect(validateModel(model({ name: "名".repeat(60), packages: [pkg("p1", "P")] }))).toEqual([]);
    });

    it("rejects empty bounded context names and points at the bounded context", () => {
        const issues = validateModel(model({ packages: [pkg("p1", "  ")] }));
        expect(issues).toHaveLength(1);
        expect(issues[0]).toMatchObject({
            code: "package.name.required",
            message: "限界上下文名称不能为空",
            ownerKind: "package",
            ownerId: "p1"
        });
        expect(validateModel(model({ packages: [pkg("p1", "限界上下文".repeat(41))] }))[0]).toMatchObject({
            code: "package.name.tooLong",
            message: "限界上下文名称不能超过 40 个字符"
        });
    });

    it("rejects empty class / interface names with kind-specific messages", () => {
        const m = model({
            classifiers: [cls("c1", " "), cls("c2", "", "interface")]
        });
        const issues = validateModel(m);
        expect(issues.map((i) => [i.code, i.message, i.ownerId])).toEqual([
            ["classifier.name.required", "类名称不能为空", "c1"],
            ["classifier.name.required", "接口名称不能为空", "c2"]
        ]);
    });

    it("rejects over-long class / interface names", () => {
        const m = model({
            classifiers: [cls("c1", "类".repeat(41)), cls("c2", "接".repeat(41), "interface")]
        });
        expect(validateModel(m).map((i) => i.message)).toEqual(["类名称不能超过 40 个字符", "接口名称不能超过 40 个字符"]);
    });

    it("flags dangling bounded context references and parent cycles", () => {
        const m = model({
            packages: [pkg("p1", "A", "missing"), pkg("p2", "B", "p3"), pkg("p3", "C", "p2")],
            classifiers: [cls("c1", "X", "class", "missing")]
        });
        const issues = validateModel(m);
        expect(issues.map((i) => i.code)).toEqual(["package.parent.invalid", "package.parent.cycle", "package.parent.cycle", "classifier.package.invalid"]);
        expect(issues[3]).toMatchObject({ ownerKind: "classifier", ownerId: "c1" });
    });
});

describe("validateModel — relation endpoint rules", () => {
    it("computes allowed kinds per endpoint pair", () => {
        expect(allowedRelationKinds("class", "class")).toEqual(["INHERITANCE", "ASSOCIATION", "DIRECTED_ASSOCIATION", "AGGREGATION", "COMPOSITION", "DEPENDENCY"]);
        expect(allowedRelationKinds("class", "interface")).toEqual(["REALIZATION", "ASSOCIATION", "DIRECTED_ASSOCIATION", "DEPENDENCY"]);
        expect(allowedRelationKinds("interface", "interface")).toEqual(["ASSOCIATION", "DIRECTED_ASSOCIATION", "DEPENDENCY"]);
        expect(allowedRelationKinds("interface", "class")).toEqual(["ASSOCIATION", "DIRECTED_ASSOCIATION", "DEPENDENCY"]);
    });

    it("canLink rejects missing endpoints and self-links", () => {
        const a = cls("a", "A");
        const b = cls("b", "B");
        const i = cls("i", "I", "interface");
        const j = cls("j", "J", "interface");
        expect(canLink("ASSOCIATION", a, b)).toBe(true);
        expect(canLink("ASSOCIATION", a, a)).toBe(false);
        expect(canLink("ASSOCIATION", a, null)).toBe(false);
        expect(canLink("INHERITANCE", a, i)).toBe(false);
        expect(canLink("REALIZATION", a, i)).toBe(true);
        expect(canLink("INHERITANCE", i, i)).toBe(false);
        expect(canLink("ASSOCIATION", i, j)).toBe(true);
        expect(canLink("ASSOCIATION", i, i)).toBe(false);
    });

    it("reports endpoint-type violations with the spec reasons", () => {
        const m = model({
            classifiers: [cls("a", "A"), cls("b", "B"), cls("i", "I", "interface")],
            relations: [
                rel("e1", "INHERITANCE", "a", "i"),
                rel("e2", "REALIZATION", "a", "b"),
                rel("e3", "AGGREGATION", "a", "i"),
                rel("e4", "COMPOSITION", "i", "b")
            ]
        });
        const issues = validateModel(m);
        expect(issues.map((i) => [i.code, i.message, i.ownerId])).toEqual([
            ["relation.endpointType", "「继承」只能从类指向类", "e1"],
            ["relation.endpointType", "「实现」只能从类指向接口", "e2"],
            ["relation.endpointType", "「聚合/组合」只能从类指向类", "e3"],
            ["relation.endpointType", "「聚合/组合」只能从类指向类", "e4"]
        ]);
    });

    it("flags dangling endpoints and self-links as invalid relations", () => {
        const m = model({
            classifiers: [cls("a", "A")],
            relations: [rel("e1", "ASSOCIATION", "a", "missing"), rel("e2", "ASSOCIATION", "a", "a")]
        });
        const issues = validateModel(m);
        expect(issues.map((i) => [i.code, i.message, i.ownerKind, i.ownerId])).toEqual([
            ["relation.invalid", "存在无效的关系", "relation", "e1"],
            ["relation.invalid", "存在无效的关系", "relation", "e2"]
        ]);
    });

    it("rejects duplicate same-kind same-direction pairs and shows names", () => {
        const m = model({
            name: "M",
            classifiers: [cls("a", "订单"), cls("b", "订单行")],
            relations: [rel("e1", "ASSOCIATION", "a", "b"), rel("e2", "ASSOCIATION", "a", "b")]
        });
        const issues = validateModel(m);
        expect(issues).toHaveLength(1);
        expect(issues[0]).toMatchObject({
            code: "relation.duplicate",
            message: "已存在相同的「关联」关系（订单 → 订单行）",
            ownerId: "e2"
        });
        expect(findDuplicateRelation(m, "ASSOCIATION", "a", "b")?.id).toBe("e1");
        expect(findDuplicateRelation(m, "ASSOCIATION", "a", "b", "e1")?.id).toBe("e2");
    });

    it("allows reverse direction and different kinds on the same pair", () => {
        const m = model({
            classifiers: [cls("a", "A"), cls("b", "B")],
            relations: [
                rel("e1", "ASSOCIATION", "a", "b"),
                rel("e2", "ASSOCIATION", "b", "a"),
                rel("e3", "DEPENDENCY", "a", "b"),
                rel("e4", "COMPOSITION", "a", "b")
            ]
        });
        expect(validateModel(m)).toEqual([]);
    });

    it("does not perform cycle checks on inheritance (spec §1.6)", () => {
        const m = model({
            classifiers: [cls("a", "A"), cls("b", "B")],
            relations: [rel("e1", "INHERITANCE", "a", "b"), rel("e2", "INHERITANCE", "b", "a")]
        });
        expect(validateModel(m)).toEqual([]);
    });

    it("rejects over-long labels and multiplicities", () => {
        const m = model({
            classifiers: [cls("a", "A"), cls("b", "B")],
            relations: [
                rel("e1", "ASSOCIATION", "a", "b", { label: "标".repeat(41), fromMultiplicity: "1".repeat(11) }),
                rel("e2", "ASSOCIATION", "b", "a", { toMultiplicity: "1".repeat(11) })
            ]
        });
        expect(validateModel(m).map((i) => [i.code, i.ownerId])).toEqual([
            ["relation.label.tooLong", "e1"],
            ["relation.multiplicity.tooLong", "e1"],
            ["relation.multiplicity.tooLong", "e2"]
        ]);
    });

    it("accepts a valid model using all seven relation kinds", () => {
        const m = model({
            classifiers: [cls("a", "A"), cls("b", "B"), cls("i", "I", "interface"), cls("d", "D")],
            relations: [
                rel("e1", "INHERITANCE", "a", "b"),
                rel("e2", "REALIZATION", "a", "i"),
                rel("e3", "ASSOCIATION", "b", "a"),
                rel("e4", "AGGREGATION", "b", "d"),
                rel("e5", "COMPOSITION", "d", "a"),
                rel("e6", "DEPENDENCY", "i", "b", { label: "调用", fromMultiplicity: "1", toMultiplicity: "0..*" }),
                rel("e7", "DIRECTED_ASSOCIATION", "d", "i", { label: "指向", fromMultiplicity: "1", toMultiplicity: "1" })
            ]
        });
        expect(validateModel(m)).toEqual([]);
    });

    it("treats DIRECTED_ASSOCIATION like ASSOCIATION for endpoints, duplicates and coexistence", () => {
        const a = cls("a", "A");
        const b = cls("b", "B");
        const i = cls("i", "I", "interface");
        expect(canLink("DIRECTED_ASSOCIATION", a, b)).toBe(true);
        expect(canLink("DIRECTED_ASSOCIATION", a, i)).toBe(true);
        expect(canLink("DIRECTED_ASSOCIATION", i, b)).toBe(true);
        expect(canLink("DIRECTED_ASSOCIATION", i, i)).toBe(false);
        expect(canLink("DIRECTED_ASSOCIATION", a, a)).toBe(false);
        // Association and directed association may coexist on the same ordered pair; direction matters.
        const m = model({
            classifiers: [a, b],
            relations: [
                rel("e1", "ASSOCIATION", "a", "b"),
                rel("e2", "DIRECTED_ASSOCIATION", "a", "b"),
                rel("e3", "DIRECTED_ASSOCIATION", "b", "a")
            ]
        });
        expect(validateModel(m)).toEqual([]);
        // Same kind + same direction is a duplicate.
        const dup = model({
            classifiers: [a, b],
            relations: [rel("e1", "DIRECTED_ASSOCIATION", "a", "b"), rel("e2", "DIRECTED_ASSOCIATION", "a", "b")]
        });
        expect(validateModel(dup).map((issue) => issue.code)).toEqual(["relation.duplicate"]);
        expect(validateModel(dup)[0].message).toBe("已存在相同的「有向关联」关系（A → B）");
    });
});
