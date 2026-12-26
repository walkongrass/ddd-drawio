import { describe, expect, it } from "vitest";
import { createSampleProjectModel, createUseCaseSample } from "@/model/uml/sample";
import { createEmptyModel, type Model } from "@/model/uml/types";
import { canExport, firstErrorMessage, validateModel } from "@/model/uml/validate";

export const EMPTY_MODEL_MESSAGE_V110 = "模型为空：至少添加 1 个类、接口或限界上下文，或 1 个用例、参与者或系统边界，或 1 张带参与者的时序图";

function useCaseOnlyModel(): Model {
    const model = createEmptyModel("用例图工程");
    model.useCase = createUseCaseSample();
    return model;
}

function issues(model: Model): Array<[string, string, string | undefined, string | undefined]> {
    return validateModel(model).map((issue) => [issue.code, issue.message, issue.ownerKind, issue.ownerId]);
}

describe("validateModel — use case diagram merged gate (AC-278)", () => {
    it("accepts a valid class + use case project and a use-case-only project", () => {
        expect(validateModel(createSampleProjectModel())).toEqual([]);
        expect(validateModel(useCaseOnlyModel())).toEqual([]);
        expect(canExport(useCaseOnlyModel())).toBe(true);
    });

    it("reports the new empty-model message only when BOTH diagrams are empty", () => {
        const empty = createEmptyModel("空模型");
        expect(issues(empty)).toEqual([["model.empty", EMPTY_MODEL_MESSAGE_V110, "model", undefined]]);
        expect(firstErrorMessage(empty)).toBe(EMPTY_MODEL_MESSAGE_V110);

        // Class diagram empty, use case diagram has content → no model.empty.
        const ucOnly = useCaseOnlyModel();
        expect(validateModel(ucOnly).some((i) => i.code === "model.empty")).toBe(false);

        // Class diagram has content, use case diagram empty/absent → no model.empty.
        const classOnly = createSampleProjectModel();
        delete classOnly.useCase;
        expect(validateModel(classOnly)).toEqual([]);
    });

    it("reports empty actor / use case / boundary names with owner location in actors → useCases → boundaries order", () => {
        const model = useCaseOnlyModel();
        model.useCase!.boundaries[0].name = "  ";
        model.useCase!.actors[1].name = "";
        model.useCase!.useCases[2].name = " ";
        expect(issues(model)).toEqual([
            ["uc.actor.name.required", "参与者名称不能为空", "ucActor", "ac-vip"],
            ["uc.usecase.name.required", "用例名称不能为空", "ucUseCase", "uc-pay"],
            ["uc.boundary.name.required", "系统边界名称不能为空", "ucBoundary", "sb-shop"]
        ]);
        expect(firstErrorMessage(model)).toBe("参与者名称不能为空");
    });

    it("reports invalid relations (dangling / self / illegal kind / illegal endpoint types) and duplicate relations", () => {
        const model = useCaseOnlyModel();
        // Hand-edited data that normalize would have dropped.
        model.useCase!.relations.push(
            { id: "ur-dangling", kind: "ASSOCIATION", fromId: "ac-customer", toId: "uc-missing", label: "" },
            { id: "ur-self", kind: "GENERALIZATION", fromId: "ac-customer", toId: "ac-customer", label: "" },
            { id: "ur-reversed", kind: "ASSOCIATION", fromId: "uc-order", toId: "ac-customer", label: "" },
            { id: "ur-kind", kind: "BOGUS" as never, fromId: "ac-customer", toId: "uc-order", label: "" },
            { id: "ur-dup", kind: "ASSOCIATION", fromId: "ac-customer", toId: "uc-browse", label: "" }
        );
        expect(issues(model)).toEqual([
            ["uc.relation.invalid", "存在无效的关系", "ucRelation", "ur-dangling"],
            ["uc.relation.invalid", "存在无效的关系", "ucRelation", "ur-self"],
            ["uc.relation.invalid", "存在无效的关系", "ucRelation", "ur-reversed"],
            ["uc.relation.invalid", "存在无效的关系", "ucRelation", "ur-kind"],
            ["uc.relation.duplicate", "存在重复的关系", "ucRelation", "ur-dup"]
        ]);
    });

    it("orders issues: class items → both-empty → class relations → class notes → use case issues", () => {
        const model = createEmptyModel(" ");
        model.packages = [{ id: "pkg-1", parentId: null, name: " " }];
        model.classifiers = [{ id: "n-1", kind: "class", packageId: null, name: " ", abstract: false, attributes: [], methods: [] }];
        model.relations = [{ id: "e-1", kind: "ASSOCIATION", fromId: "n-1", toId: "n-1", label: "", fromMultiplicity: "", toMultiplicity: "" }];
        model.notes = [{ id: "nt-1", text: "", targetKind: "classifier", targetId: "n-1" }];
        model.useCase = {
            actors: [{ id: "ac-1", name: "" }],
            boundaries: [],
            useCases: [],
            relations: []
        };
        expect(validateModel(model).map((i) => i.code)).toEqual([
            "model.name.required",
            "package.name.required",
            "classifier.name.required",
            "relation.invalid",
            "note.text.required",
            "uc.actor.name.required"
        ]);
    });

    it("puts the both-empty error before class relations and notes", () => {
        const model = createEmptyModel("空");
        model.relations = [{ id: "e-1", kind: "ASSOCIATION", fromId: "n-1", toId: "n-2", label: "", fromMultiplicity: "", toMultiplicity: "" }];
        model.notes = [{ id: "nt-1", text: "", targetKind: "classifier", targetId: "n-1" }];
        expect(validateModel(model).map((i) => i.code)).toEqual([
            "model.empty",
            "relation.invalid",
            "note.text.required",
            "note.target.invalid"
        ]);
    });
});
