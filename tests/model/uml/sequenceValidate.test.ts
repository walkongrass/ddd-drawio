import { describe, expect, it } from "vitest";
import { createFullSampleModel, createSampleModel, createSequenceSample } from "@/model/uml/sample";
import { createEmptyModel, type Model, type SequenceDiagram } from "@/model/uml/types";
import { EMPTY_MODEL_MESSAGE, canExport, firstErrorMessage, validateModel } from "@/model/uml/validate";
import { localizeReason } from "@/ui/reasonI18n";

function baseDiagram(partial: Partial<SequenceDiagram> = {}): SequenceDiagram {
    return {
        id: "sd-1",
        name: "下单流程",
        participants: [
            { id: "sp-a", name: "顾客" },
            { id: "sp-b", name: "订单服务" }
        ],
        messages: [{ id: "sm-1", kind: "sync", fromId: "sp-a", toId: "sp-b", label: "placeOrder()" }],
        ...partial
    };
}

function modelOf(...diagrams: SequenceDiagram[]): Model {
    const model = createEmptyModel("时序图工程");
    model.sequence = diagrams;
    return model;
}

function issues(model: Model): Array<[string, string, string | undefined, string | undefined, string | undefined]> {
    return validateModel(model).map((issue) => [issue.code, issue.message, issue.ownerKind, issue.ownerId, issue.ownerDiagramId]);
}

describe("validateModel — sequence diagram gate (AC-451 / AC-452)", () => {
    it("accepts the full sample model and a sequence-only project", () => {
        expect(validateModel(createFullSampleModel())).toEqual([]);
        expect(canExport(createFullSampleModel())).toBe(true);
        expect(validateModel(modelOf(createSequenceSample()[0]))).toEqual([]);
        expect(canExport(modelOf(createSequenceSample()[0]))).toBe(true);
    });

    it("model.empty only when all three diagrams are empty; a diagram with participants lifts the gate, an empty diagram does not", () => {
        const empty = createEmptyModel("空模型");
        expect(validateModel(empty).map((i) => [i.code, i.message])).toEqual([["model.empty", EMPTY_MODEL_MESSAGE]]);
        expect(EMPTY_MODEL_MESSAGE).toBe("模型为空：至少添加 1 个类、接口或限界上下文，或 1 个用例、参与者或系统边界，或 1 张带参与者的时序图");
        expect(firstErrorMessage(empty)).toBe(EMPTY_MODEL_MESSAGE);

        // Sequence diagram with participants (no class / use case content) → exportable.
        const seqOnly = modelOf(baseDiagram());
        expect(validateModel(seqOnly).some((i) => i.code === "model.empty")).toBe(false);
        // Empty sequence diagram (0 participants) → still empty model.
        const emptyDiagram = modelOf(baseDiagram({ participants: [], messages: [] }));
        expect(validateModel(emptyDiagram).map((i) => i.code)).toEqual(["model.empty"]);
    });

    it("an empty sequence diagram still validates its own name (seq.name.required) and does not lift the empty-model gate on its own", () => {
        const model = modelOf(baseDiagram({ id: "sd-empty", name: "  ", participants: [], messages: [] }));
        expect(issues(model)).toEqual([
            ["model.empty", EMPTY_MODEL_MESSAGE, "model", undefined, undefined],
            ["seq.name.required", "时序图名称不能为空", "seqDiagram", "sd-empty", "sd-empty"]
        ]);
        // With class content present the empty diagram is allowed but its name is still checked.
        const withClass = createSampleModel();
        withClass.sequence = [baseDiagram({ id: "sd-empty", name: "", participants: [], messages: [], notes: [{ id: "sn-1", text: "   ", messageId: null }] })];
        expect(issues(withClass)).toEqual([
            ["seq.name.required", "时序图名称不能为空", "seqDiagram", "sd-empty", "sd-empty"],
            ["seq.note.text.required", "注释内容不能为空", "seqNote", "sn-1", "sd-empty"]
        ]);
    });

    it("reports the six sequence rules with ownerKind / ownerId / ownerDiagramId and the spec messages", () => {
        const model = modelOf(
            baseDiagram({
                id: "sd-bad",
                name: " ",
                participants: [
                    { id: "sp-a", name: "" },
                    { id: "sp-b", name: "订单服务" }
                ],
                messages: [
                    { id: "sm-label", kind: "sync", fromId: "sp-b", toId: "sp-a", label: "  " },
                    { id: "sm-dangling", kind: "sync", fromId: "sp-a", toId: "sp-missing", label: "x" },
                    { id: "sm-reply", kind: "reply", fromId: "sp-b", toId: "sp-b", label: "ret" },
                    { id: "sm-ok", kind: "sync", fromId: "sp-a", toId: "sp-b", label: "ok" }
                ],
                notes: [
                    { id: "sn-empty", text: "   ", messageId: null },
                    { id: "sn-ok", text: "正常注释", messageId: "sm-ok" }
                ]
            })
        );
        expect(issues(model)).toEqual([
            ["seq.name.required", "时序图名称不能为空", "seqDiagram", "sd-bad", "sd-bad"],
            ["seq.participant.name.required", "参与者名称不能为空", "seqParticipant", "sp-a", "sd-bad"],
            ["seq.message.label.required", "消息文字不能为空", "seqMessage", "sm-label", "sd-bad"],
            ["seq.message.endpoint.invalid", "消息的发送方 / 接收方不存在", "seqMessage", "sm-dangling", "sd-bad"],
            ["seq.message.reply.self", "返回消息不能发给自己", "seqMessage", "sm-reply", "sd-bad"],
            ["seq.note.text.required", "注释内容不能为空", "seqNote", "sn-empty", "sd-bad"]
        ]);
    });

    it("endpoint check wins over reply-self and label checks for the same message; reply-self wins over empty label", () => {
        const dangling = modelOf(
            baseDiagram({
                messages: [{ id: "sm-1", kind: "reply", fromId: "sp-a", toId: "sp-x", label: "" }]
            })
        );
        expect(validateModel(dangling).map((i) => i.code)).toEqual(["seq.message.endpoint.invalid"]);
        const selfReply = modelOf(
            baseDiagram({
                messages: [{ id: "sm-2", kind: "reply", fromId: "sp-a", toId: "sp-a", label: "" }]
            })
        );
        expect(validateModel(selfReply).map((i) => i.code)).toEqual(["seq.message.reply.self"]);
    });

    it("multiple messages between the same pair are allowed (no duplicate rule); sync / async self-calls are valid when labelled", () => {
        const model = modelOf(
            baseDiagram({
                messages: [
                    { id: "sm-1", kind: "sync", fromId: "sp-a", toId: "sp-b", label: "call()" },
                    { id: "sm-2", kind: "async", fromId: "sp-a", toId: "sp-b", label: "call()" },
                    { id: "sm-3", kind: "sync", fromId: "sp-a", toId: "sp-a", label: "self()" },
                    { id: "sm-4", kind: "async", fromId: "sp-b", toId: "sp-b", label: "self()" }
                ]
            })
        );
        expect(validateModel(model)).toEqual([]);
    });

    it("a referenced participant with a live target is valid even when its name snapshot is blank (display name follows the target)", () => {
        const model = createEmptyModel("引用校验");
        model.classifiers = [{ id: "c1", kind: "class", packageId: null, name: "订单服务", abstract: false, attributes: [], methods: [] }];
        model.sequence = [
            baseDiagram({
                participants: [
                    { id: "sp-a", name: "  ", ref: { kind: "classifier", id: "c1" } },
                    { id: "sp-b", name: "B" }
                ]
            })
        ];
        // Note: an empty snapshot falls back to the classifier name via seqParticipantDisplayName → valid.
        expect(validateModel(model)).toEqual([]);
    });

    it("reports issues per diagram in array order and keeps use case issues before sequence issues", () => {
        const model = createEmptyModel(" ");
        model.useCase = { actors: [{ id: "ac-1", name: "" }], boundaries: [], useCases: [], relations: [] };
        model.sequence = [
            baseDiagram({ id: "sd-1", name: "" }),
            baseDiagram({ id: "sd-2", name: "第二张", participants: [{ id: "sp-a", name: " " }], messages: [], notes: [] })
        ];
        expect(validateModel(model).map((i) => [i.code, i.ownerDiagramId])).toEqual([
            ["model.name.required", undefined],
            ["uc.actor.name.required", undefined],
            ["seq.name.required", "sd-1"],
            ["seq.participant.name.required", "sd-2"]
        ]);
    });

    it("class / use case issues keep their existing shape (no ownerDiagramId key)", () => {
        const model = createEmptyModel("空");
        model.classifiers = [{ id: "n-1", kind: "class", packageId: null, name: "", abstract: false, attributes: [], methods: [] }];
        expect(validateModel(model)).toEqual([
            { severity: "error", code: "classifier.name.required", path: "classifiers[0].name", message: "类名称不能为空", ownerKind: "classifier", ownerId: "n-1" }
        ]);
    });
});

describe("reasonI18n FIXED — sequence messages (AC-451)", () => {
    it("maps every new zh message (and the updated empty-model text) to English; zh returns as-is", () => {
        expect(localizeReason("时序图名称不能为空", true)).toBe("Sequence diagram name cannot be empty");
        expect(localizeReason("参与者名称不能为空", true)).toBe("Actor name cannot be empty");
        expect(localizeReason("消息文字不能为空", true)).toBe("Message text cannot be empty");
        expect(localizeReason("消息的发送方 / 接收方不存在", true)).toBe("The message sender or receiver does not exist");
        expect(localizeReason("返回消息不能发给自己", true)).toBe("A reply cannot target itself");
        expect(localizeReason("注释内容不能为空", true)).toBe("Note cannot be empty");
        expect(localizeReason(EMPTY_MODEL_MESSAGE, true)).toBe(
            "Empty model: add at least 1 class, interface or bounded context, or 1 use case, actor or system boundary, or 1 sequence diagram with participants"
        );
        expect(localizeReason("消息文字不能为空", false)).toBe("消息文字不能为空");
    });
});
