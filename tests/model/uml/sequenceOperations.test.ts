import { describe, expect, it } from "vitest";
import { deleteClassifier, deletePackage } from "@/model/uml/operations";
import { createEmptyModel, type Model } from "@/model/uml/types";
import { deleteUseCase } from "@/model/uml/useCaseOperations";
import {
    SEQ_MESSAGE_LABEL_MAX,
    SEQ_NAME_MAX,
    SEQ_NOTE_MAX,
    addSeqMessage,
    addSeqNote,
    addSeqParticipant,
    addSequenceDiagram,
    deleteSeqDiagram,
    deleteSeqMessage,
    deleteSeqNote,
    deleteSeqParticipant,
    moveSeqMessage,
    moveSeqMessageTo,
    moveSeqParticipant,
    moveSeqParticipantTo,
    renameSequenceDiagram,
    seqParticipantImpact,
    setSeqMessageEndpoints,
    setSeqMessageKind,
    setSeqMessageLabel,
    setSeqNoteAnchor,
    setSeqNoteText,
    setSeqParticipantLifeline,
    setSeqParticipantName,
    setSeqParticipantRef
} from "@/model/uml/sequenceOperations";
import { createFullSampleModel, createSequenceSample } from "@/model/uml/sample";
import type { SeqMessage, SeqNote, SeqParticipant, SequenceDiagram } from "@/model/uml/types";

function baseModel(): Model {
    const model = createEmptyModel("测试工程");
    model.classifiers = [
        { id: "c-order", kind: "class", packageId: "pkg-1", name: "订单 Order", abstract: false, attributes: [], methods: [] },
        { id: "i-pay", kind: "interface", packageId: null, name: "支付接口", abstract: false, attributes: [], methods: [] }
    ];
    model.packages = [{ id: "pkg-1", parentId: null, name: "订单上下文" }];
    model.useCase = {
        actors: [{ id: "ac-1", name: "顾客" }],
        boundaries: [],
        useCases: [{ id: "uc-order", name: "下单", boundaryId: null }],
        relations: []
    };
    model.sequence = [
        {
            id: "sd-1",
            name: "下单流程",
            participants: [
                { id: "sp-a", name: "顾客" },
                { id: "sp-b", name: "订单服务" },
                { id: "sp-c", name: "库存服务" }
            ],
            messages: [
                { id: "sm-1", kind: "sync", fromId: "sp-a", toId: "sp-b", label: "placeOrder()" },
                { id: "sm-2", kind: "reply", fromId: "sp-b", toId: "sp-a", label: "orderId" }
            ],
            notes: [{ id: "sn-1", text: "校验库存", messageId: "sm-1" }]
        }
    ];
    return model;
}

function diagram(model: Model, id = "sd-1"): SequenceDiagram {
    const d = model.sequence?.find((item) => item.id === id);
    if (!d) {
        throw new Error(`missing diagram ${id}`);
    }
    return d;
}

function participant(model: Model, id: string): SeqParticipant | undefined {
    return diagram(model).participants.find((p) => p.id === id);
}

function message(model: Model, id: string): SeqMessage | undefined {
    return diagram(model).messages.find((m) => m.id === id);
}

function note(model: Model, id: string): SeqNote | undefined {
    return diagram(model).notes?.find((n) => n.id === id);
}

describe("sequence diagram operations (§25.3.2)", () => {
    it("addSequenceDiagram creates the array / appends with default name and a fresh unique id", () => {
        const model = createEmptyModel("空");
        expect("sequence" in model).toBe(false);
        const first = addSequenceDiagram(model);
        expect(first).not.toBeNull();
        expect(first!.name).toBe("新时序图");
        expect(first!.participants).toEqual([]);
        expect(first!.messages).toEqual([]);
        expect("notes" in first!).toBe(false);
        expect(first!.id).toMatch(/^sd-/);
        expect(model.sequence).toHaveLength(1);

        const second = addSequenceDiagram(model, "支付流程", "sd-pay");
        expect(second).toEqual({ id: "sd-pay", name: "支付流程", participants: [], messages: [] });
        expect(model.sequence!.map((d) => d.id)).toEqual([first!.id, "sd-pay"]);
    });

    it("renameSequenceDiagram truncates to 40 code points and rejects missing diagrams", () => {
        const model = baseModel();
        expect(renameSequenceDiagram(model, "sd-1", "😀".repeat(50))).toBe(true);
        expect(Array.from(diagram(model).name)).toHaveLength(SEQ_NAME_MAX);
        expect(renameSequenceDiagram(model, "sd-missing", "x")).toBe(false);
        expect(renameSequenceDiagram(model, "sd-1", "  ")).toBe(true);
        expect(diagram(model).name).toBe("  ");
    });

    it("deleteSeqDiagram removes the diagram and drops the sequence key when the last one is gone", () => {
        const model = baseModel();
        expect(deleteSeqDiagram(model, "sd-missing")).toBe(false);
        expect(deleteSeqDiagram(model, "sd-1")).toBe(true);
        expect("sequence" in model).toBe(false);
    });

    it("addSeqParticipant appends with default name; rejects missing diagram; ids are unique", () => {
        const model = baseModel();
        const p = addSeqParticipant(model, "sd-1");
        expect(p).not.toBeNull();
        expect(p!.name).toBe("新参与者");
        expect(p!.id).toMatch(/^sp-/);
        expect(diagram(model).participants.map((x) => x.id)).toContain(p!.id);
        expect(addSeqParticipant(model, "sd-missing")).toBeNull();

        const named = addSeqParticipant(model, "sd-1", "支付网关", "sp-pay");
        expect(named).toEqual({ id: "sp-pay", name: "支付网关" });
    });

    it("setSeqParticipantName truncates to 40 code points", () => {
        const model = baseModel();
        expect(setSeqParticipantName(model, "sd-1", "sp-a", "x".repeat(60))).toBe(true);
        expect(Array.from(participant(model, "sp-a")!.name)).toHaveLength(SEQ_NAME_MAX);
        expect(setSeqParticipantName(model, "sd-1", "sp-missing", "x")).toBe(false);
        expect(setSeqParticipantName(model, "sd-missing", "sp-a", "x")).toBe(false);
    });

    it("setSeqParticipantRef binds a classifier / use case and writes the target name as snapshot; rejects invalid targets; unbind keeps the display name snapshot", () => {
        const model = baseModel();
        expect(setSeqParticipantRef(model, "sd-1", "sp-a", { kind: "classifier", id: "c-order" })).toBe(true);
        expect(participant(model, "sp-a")!.ref).toEqual({ kind: "classifier", id: "c-order" });
        expect(participant(model, "sp-a")!.name).toBe("订单 Order");

        expect(setSeqParticipantRef(model, "sd-1", "sp-b", { kind: "usecase", id: "uc-order" })).toBe(true);
        expect(participant(model, "sp-b")!.ref).toEqual({ kind: "usecase", id: "uc-order" });
        expect(participant(model, "sp-b")!.name).toBe("下单");

        // actor ids are not valid reference targets; missing targets are rejected
        expect(setSeqParticipantRef(model, "sd-1", "sp-c", { kind: "usecase", id: "ac-1" })).toBe(false);
        expect(setSeqParticipantRef(model, "sd-1", "sp-c", { kind: "classifier", id: "uc-order" })).toBe(false);
        expect(setSeqParticipantRef(model, "sd-1", "sp-c", { kind: "classifier", id: "missing" })).toBe(false);
        expect(participant(model, "sp-c")!.ref).toBeUndefined();
        expect(participant(model, "sp-c")!.name).toBe("库存服务");

        // renaming the target does not rewrite the snapshot; the display name follows live
        model.classifiers[0].name = "订单 Order v2";
        expect(participant(model, "sp-a")!.name).toBe("订单 Order");

        // unbinding keeps the current display name as the snapshot and removes the ref key
        expect(setSeqParticipantRef(model, "sd-1", "sp-a", null)).toBe(true);
        expect("ref" in participant(model, "sp-a")!).toBe(false);
        expect(participant(model, "sp-a")!.name).toBe("订单 Order v2");

        // rebinding writes the new target's current name
        expect(setSeqParticipantRef(model, "sd-1", "sp-a", { kind: "classifier", id: "i-pay" })).toBe(true);
        expect(participant(model, "sp-a")!.name).toBe("支付接口");
        expect(setSeqParticipantRef(model, "sd-missing", "sp-a", null)).toBe(false);
        expect(setSeqParticipantRef(model, "sd-1", "sp-missing", null)).toBe(false);
    });

    it("seqParticipantImpact counts related messages and notes anchored to them; deleteSeqParticipant cascades and re-anchors notes to top", () => {
        const model = baseModel();
        diagram(model).notes!.push({ id: "sn-2", text: "挂 sm-2", messageId: "sm-2" }, { id: "sn-3", text: "顶部", messageId: null });
        expect(seqParticipantImpact(model, "sd-1", "sp-b")).toEqual({ msgs: 2, notes: 2 });
        expect(seqParticipantImpact(model, "sd-1", "sp-c")).toEqual({ msgs: 0, notes: 0 });
        expect(seqParticipantImpact(model, "sd-1", "missing")).toEqual({ msgs: 0, notes: 0 });

        const impact = deleteSeqParticipant(model, "sd-1", "sp-b");
        expect(impact).toEqual({ msgs: 2, notes: 2 });
        expect(diagram(model).participants.map((p) => p.id)).toEqual(["sp-a", "sp-c"]);
        expect(diagram(model).messages).toEqual([]);
        expect(note(model, "sn-1")!.messageId).toBeNull();
        expect(note(model, "sn-2")!.messageId).toBeNull();
        expect(note(model, "sn-3")!.messageId).toBeNull();
        expect(deleteSeqParticipant(model, "sd-1", "sp-missing")).toBeNull();
        expect(deleteSeqParticipant(model, "sd-missing", "sp-a")).toBeNull();
    });

    it("moveSeqParticipant swaps neighbours and refuses to move past the ends", () => {
        const model = baseModel();
        expect(moveSeqParticipant(model, "sd-1", "sp-a", "left")).toBe(false);
        expect(moveSeqParticipant(model, "sd-1", "sp-c", "right")).toBe(false);
        expect(moveSeqParticipant(model, "sd-1", "sp-b", "left")).toBe(true);
        expect(diagram(model).participants.map((p) => p.id)).toEqual(["sp-b", "sp-a", "sp-c"]);
        expect(moveSeqParticipant(model, "sd-1", "sp-a", "right")).toBe(true);
        expect(diagram(model).participants.map((p) => p.id)).toEqual(["sp-b", "sp-c", "sp-a"]);
        expect(moveSeqParticipant(model, "sd-1", "sp-missing", "left")).toBe(false);
        expect(moveSeqParticipant(model, "sd-missing", "sp-a", "left")).toBe(false);
    });

    it("addSeqMessage defaults: sync, first → second participant (self-call when only one); null when diagram missing or no participants", () => {
        const model = baseModel();
        const added = addSeqMessage(model, "sd-1");
        expect(added).not.toBeNull();
        expect(added!.kind).toBe("sync");
        expect(added!.fromId).toBe("sp-a");
        expect(added!.toId).toBe("sp-b");
        expect(added!.label).toBe("");
        expect(added!.id).toMatch(/^sm-/);
        expect(diagram(model).messages.map((m) => m.id)).toContain(added!.id);

        const single = addSequenceDiagram(model, "单参与者", "sd-single");
        addSeqParticipant(model, single!.id, "A", "sp-only");
        const selfMsg = addSeqMessage(model, "sd-single");
        expect(selfMsg).toMatchObject({ kind: "sync", fromId: "sp-only", toId: "sp-only", label: "" });

        const empty = addSequenceDiagram(model, "空", "sd-empty");
        expect(addSeqMessage(model, empty!.id)).toBeNull();
        expect(addSeqMessage(model, "sd-missing")).toBeNull();

        const custom = addSeqMessage(model, "sd-1", { kind: "async", fromId: "sp-b", toId: "sp-c", label: "notify()" }, "sm-x");
        expect(custom).toEqual({ id: "sm-x", kind: "async", fromId: "sp-b", toId: "sp-c", label: "notify()" });
        // invalid custom input is rejected without touching the model
        expect(addSeqMessage(model, "sd-1", { kind: "reply", fromId: "sp-a", toId: "sp-a", label: "x" })).toBeNull();
        expect(addSeqMessage(model, "sd-1", { kind: "sync", fromId: "sp-a", toId: "sp-missing", label: "x" })).toBeNull();
        expect(diagram(model).messages.some((m) => m.id === "sm-x")).toBe(true);
    });

    it("setSeqMessageKind switches kind; reply on a self-call is rejected with the reply-self reason", () => {
        const model = baseModel();
        const selfCall = addSeqMessage(model, "sd-1", { kind: "sync", fromId: "sp-a", toId: "sp-a", label: "loop()" }, "sm-self")!;
        expect(selfCall).toBeTruthy();

        expect(setSeqMessageKind(model, "sd-1", "sm-1", "async")).toEqual({ ok: true, message: expect.objectContaining({ kind: "async" }) });
        expect(message(model, "sm-1")!.kind).toBe("async");

        const rejected = setSeqMessageKind(model, "sd-1", "sm-self", "reply");
        expect(rejected.ok).toBe(false);
        if (!rejected.ok) {
            expect(rejected.reason).toBe("reply-self");
            expect(rejected.message).toBe("返回消息不能发给自己：请先改发送方或接收方");
        }
        expect(message(model, "sm-self")!.kind).toBe("sync");

        // same kind is a no-op success
        expect(setSeqMessageKind(model, "sd-1", "sm-self", "sync").ok).toBe(true);
        // missing message / illegal kind
        expect(setSeqMessageKind(model, "sd-1", "sm-missing", "sync").ok).toBe(false);
        expect(setSeqMessageKind(model, "sd-1", "sm-1", "bogus" as never).ok).toBe(false);
    });

    it("setSeqMessageEndpoints updates endpoints; reply self / missing endpoints are rejected with reasons", () => {
        const model = baseModel();
        expect(setSeqMessageEndpoints(model, "sd-1", "sm-1", "sp-b", "sp-c")).toEqual({
            ok: true,
            message: expect.objectContaining({ fromId: "sp-b", toId: "sp-c" })
        });
        expect(message(model, "sm-1")).toMatchObject({ fromId: "sp-b", toId: "sp-c" });

        const same = setSeqMessageEndpoints(model, "sd-1", "sm-2", "sp-a", "sp-a");
        expect(same.ok).toBe(false);
        if (!same.ok) {
            expect(same.reason).toBe("reply-self-same");
            expect(same.message).toBe("返回消息不能发给自己：发送方与接收方不能相同");
        }
        expect(message(model, "sm-2")).toMatchObject({ fromId: "sp-b", toId: "sp-a" });

        const missing = setSeqMessageEndpoints(model, "sd-1", "sm-1", "sp-a", "sp-missing");
        expect(missing.ok).toBe(false);
        if (!missing.ok) {
            expect(missing.reason).toBe("endpoint-missing");
            expect(missing.message).toBe("消息的发送方 / 接收方不存在");
        }
        expect(setSeqMessageEndpoints(model, "sd-1", "sm-missing", "sp-a", "sp-b").ok).toBe(false);

        // sync / async may target itself
        expect(setSeqMessageEndpoints(model, "sd-1", "sm-1", "sp-a", "sp-a").ok).toBe(true);
        expect(message(model, "sm-1")).toMatchObject({ fromId: "sp-a", toId: "sp-a" });
    });

    it("setSeqMessageLabel truncates to 60 code points; empty is allowed at the data layer", () => {
        const model = baseModel();
        expect(setSeqMessageLabel(model, "sd-1", "sm-1", "y".repeat(80))).toBe(true);
        expect(Array.from(message(model, "sm-1")!.label)).toHaveLength(SEQ_MESSAGE_LABEL_MAX);
        expect(setSeqMessageLabel(model, "sd-1", "sm-1", "")).toBe(true);
        expect(message(model, "sm-1")!.label).toBe("");
        expect(setSeqMessageLabel(model, "sd-1", "sm-missing", "x")).toBe(false);
    });

    it("moveSeqMessage swaps neighbours and refuses to move past the ends", () => {
        const model = baseModel();
        expect(moveSeqMessage(model, "sd-1", "sm-1", "up")).toBe(false);
        expect(moveSeqMessage(model, "sd-1", "sm-2", "down")).toBe(false);
        expect(moveSeqMessage(model, "sd-1", "sm-2", "up")).toBe(true);
        expect(diagram(model).messages.map((m) => m.id)).toEqual(["sm-2", "sm-1"]);
        expect(moveSeqMessage(model, "sd-1", "sm-2", "down")).toBe(true);
        expect(diagram(model).messages.map((m) => m.id)).toEqual(["sm-1", "sm-2"]);
        expect(moveSeqMessage(model, "sd-1", "sm-missing", "up")).toBe(false);
    });

    it("deleteSeqMessage removes the message and re-anchors its notes to the top; last note removal drops the notes key", () => {
        const model = baseModel();
        expect(deleteSeqMessage(model, "sd-1", "sm-1")).toBe(true);
        expect(diagram(model).messages.map((m) => m.id)).toEqual(["sm-2"]);
        expect(note(model, "sn-1")!.messageId).toBeNull();
        expect(deleteSeqMessage(model, "sd-1", "sm-missing")).toBe(false);

        expect(deleteSeqNote(model, "sd-1", "sn-1")).toBe(true);
        expect("notes" in diagram(model)).toBe(false);
        expect(deleteSeqNote(model, "sd-1", "sn-1")).toBe(false);
    });

    it("addSeqNote defaults to top or anchors to an existing message; invalid anchors fall back to top; missing diagram → null", () => {
        const model = baseModel();
        const top = addSeqNote(model, "sd-1")!;
        expect(top.text).toBe("新注释");
        expect(top.messageId).toBeNull();
        expect(top.id).toMatch(/^sn-/);

        const anchored = addSeqNote(model, "sd-1", "sm-2", "挂 sm-2", "sn-9")!;
        expect(anchored).toEqual({ id: "sn-9", text: "挂 sm-2", messageId: "sm-2" });

        const fallback = addSeqNote(model, "sd-1", "sm-missing")!;
        expect(fallback.messageId).toBeNull();

        expect(addSeqNote(model, "sd-missing")).toBeNull();
        // creates the notes array when absent
        const fresh = addSequenceDiagram(model, "新", "sd-new")!;
        expect("notes" in fresh).toBe(false);
        const freshNote = addSeqNote(model, fresh.id, null, "x")!;
        expect(diagram(model, fresh.id).notes).toEqual([freshNote]);
    });

    it("setSeqNoteText normalizes / truncates to 200 code points; setSeqNoteAnchor validates the message", () => {
        const model = baseModel();
        expect(setSeqNoteText(model, "sd-1", "sn-1", "  a  \r\n b  ")).toBe(true);
        expect(note(model, "sn-1")!.text).toBe("a\n b");
        expect(setSeqNoteText(model, "sd-1", "sn-1", "z".repeat(260))).toBe(true);
        expect(Array.from(note(model, "sn-1")!.text)).toHaveLength(SEQ_NOTE_MAX);
        expect(setSeqNoteText(model, "sd-1", "sn-missing", "x")).toBe(false);

        expect(setSeqNoteAnchor(model, "sd-1", "sn-1", "sm-2")).toBe(true);
        expect(note(model, "sn-1")!.messageId).toBe("sm-2");
        expect(setSeqNoteAnchor(model, "sd-1", "sn-1", null)).toBe(true);
        expect(note(model, "sn-1")!.messageId).toBeNull();
        expect(setSeqNoteAnchor(model, "sd-1", "sn-1", "sm-missing")).toBe(false);
        expect(note(model, "sn-1")!.messageId).toBeNull();
        expect(setSeqNoteAnchor(model, "sd-1", "sn-missing", "sm-1")).toBe(false);
    });

    it("does not mutate when the diagram is missing", () => {
        const model = baseModel();
        const snapshot = JSON.stringify(model);
        expect(setSeqMessageKind(model, "sd-missing", "sm-1", "async").ok).toBe(false);
        expect(setSeqMessageEndpoints(model, "sd-missing", "sm-1", "sp-a", "sp-b").ok).toBe(false);
        expect(setSeqMessageLabel(model, "sd-missing", "sm-1", "x")).toBe(false);
        expect(deleteSeqMessage(model, "sd-missing", "sm-1")).toBe(false);
        expect(moveSeqMessage(model, "sd-missing", "sm-1", "up")).toBe(false);
        expect(setSeqNoteText(model, "sd-missing", "sn-1", "x")).toBe(false);
        expect(setSeqNoteAnchor(model, "sd-missing", "sn-1", null)).toBe(false);
        expect(deleteSeqNote(model, "sd-missing", "sn-1")).toBe(false);
        expect(JSON.stringify(model)).toBe(snapshot);
    });
});

describe("reference cleanup when the referenced object is deleted (AC-429 / E5)", () => {
    it("deleteClassifier clears matching classifier refs and keeps the name snapshot", () => {
        const model = baseModel();
        setSeqParticipantRef(model, "sd-1", "sp-a", { kind: "classifier", id: "c-order" });
        setSeqParticipantRef(model, "sd-1", "sp-b", { kind: "usecase", id: "uc-order" });
        deleteClassifier(model, "c-order");
        const a = participant(model, "sp-a")!;
        expect("ref" in a).toBe(false);
        expect(a.name).toBe("订单 Order");
        expect(participant(model, "sp-b")!.ref).toEqual({ kind: "usecase", id: "uc-order" });
    });

    it("deletePackage (cascade) clears refs to every classifier inside", () => {
        const model = baseModel();
        setSeqParticipantRef(model, "sd-1", "sp-a", { kind: "classifier", id: "c-order" });
        deletePackage(model, "pkg-1");
        const a = participant(model, "sp-a")!;
        expect("ref" in a).toBe(false);
        expect(a.name).toBe("订单 Order");
    });

    it("deleteUseCase clears matching usecase refs and keeps the name snapshot", () => {
        const model = baseModel();
        setSeqParticipantRef(model, "sd-1", "sp-b", { kind: "usecase", id: "uc-order" });
        deleteUseCase(model, "uc-order");
        const b = participant(model, "sp-b")!;
        expect("ref" in b).toBe(false);
        expect(b.name).toBe("下单");
    });

    it("deleting an unreferenced object leaves sequence untouched", () => {
        const model = baseModel();
        const before = JSON.stringify(model.sequence);
        deleteClassifier(model, "i-pay");
        expect(JSON.stringify(model.sequence)).toBe(before);
    });

    it("sample model refs clear cleanly on cascade", () => {
        const model = createFullSampleModel();
        setSeqParticipantRef(model, "sd-order", "sp-order", { kind: "classifier", id: "n-order" });
        deletePackage(model, "pkg-order");
        const p = diagram(model, "sd-order").participants.find((x) => x.id === "sp-order")!;
        expect("ref" in p).toBe(false);
        expect(p.name).toBe("订单 Order");
    });

    it("createSequenceSample ids stay unique inside the model", () => {
        const model = baseModel();
        model.sequence = createSequenceSample();
        const ids = new Set<string>();
        for (const d of model.sequence) {
            for (const x of [...d.participants, ...d.messages, ...(d.notes ?? [])]) {
                expect(ids.has(x.id), x.id).toBe(false);
                ids.add(x.id);
            }
        }
    });
});

// ---------------------------------------------------------------------------
// 0.13.0 D1 (task #150): B operations — positional insert + move-to reorder
// (spec v1.18 §26.3–§26.4, AC-483/492/493). Old ±1 helpers delegate to move-to.
// ---------------------------------------------------------------------------

describe("sequence operations — positional insert & move-to (0.13.0 §26.3–26.4)", () => {
    it("addSeqMessage with index inserts at that position (0..messages.length); default appends", () => {
        const model = baseModel();
        const before = diagram(model).messages.map((m) => m.id);
        expect(before).toEqual(["sm-1", "sm-2"]);

        const atStart = addSeqMessage(model, "sd-1", { kind: "sync", fromId: "sp-a", toId: "sp-c", label: "first()" }, "sm-first", 0);
        expect(atStart).not.toBeNull();
        expect(diagram(model).messages.map((m) => m.id)).toEqual(["sm-first", "sm-1", "sm-2"]);

        const inMiddle = addSeqMessage(model, "sd-1", { kind: "async", fromId: "sp-b", toId: "sp-c", label: "mid()" }, "sm-mid", 2);
        expect(inMiddle).not.toBeNull();
        expect(diagram(model).messages.map((m) => m.id)).toEqual(["sm-first", "sm-1", "sm-mid", "sm-2"]);

        const atEnd = addSeqMessage(model, "sd-1", { kind: "reply", fromId: "sp-c", toId: "sp-a", label: "last()" }, "sm-last", 4);
        expect(atEnd).not.toBeNull();
        expect(diagram(model).messages.map((m) => m.id)).toEqual(["sm-first", "sm-1", "sm-mid", "sm-2", "sm-last"]);

        const appended = addSeqMessage(model, "sd-1", { kind: "sync", fromId: "sp-a", toId: "sp-b", label: "tail()" }, "sm-tail");
        expect(appended).not.toBeNull();
        expect(diagram(model).messages.map((m) => m.id)).toEqual(["sm-first", "sm-1", "sm-mid", "sm-2", "sm-last", "sm-tail"]);
    });

    it("addSeqMessage clamps an out-of-range index (negative → 0, too large → append) and keeps invalid input rejected", () => {
        const model = baseModel();
        expect(addSeqMessage(model, "sd-1", { kind: "sync", fromId: "sp-a", toId: "sp-b", label: "neg()" }, "sm-neg", -3)).not.toBeNull();
        expect(diagram(model).messages[0].id).toBe("sm-neg");
        expect(addSeqMessage(model, "sd-1", { kind: "sync", fromId: "sp-a", toId: "sp-b", label: "big()" }, "sm-big", 999)).not.toBeNull();
        expect(diagram(model).messages[diagram(model).messages.length - 1].id).toBe("sm-big");
        const count = diagram(model).messages.length;
        // invalid draft (reply self-call, unknown endpoint, bad kind) is rejected without touching the list
        expect(addSeqMessage(model, "sd-1", { kind: "reply", fromId: "sp-a", toId: "sp-a", label: "x" }, "sm-bad", 0)).toBeNull();
        expect(addSeqMessage(model, "sd-1", { kind: "sync", fromId: "sp-a", toId: "sp-missing", label: "x" }, "sm-bad2", 0)).toBeNull();
        expect(diagram(model).messages).toHaveLength(count);
    });

    it("addSeqMessage supports self-call drafts at any index; label is truncated to 60 code points", () => {
        const model = baseModel();
        const self = addSeqMessage(model, "sd-1", { kind: "async", fromId: "sp-b", toId: "sp-b", label: "长".repeat(80) }, "sm-self", 1);
        expect(self).not.toBeNull();
        expect(self!.fromId).toBe("sp-b");
        expect(self!.toId).toBe("sp-b");
        expect(Array.from(self!.label)).toHaveLength(SEQ_MESSAGE_LABEL_MAX);
        expect(diagram(model).messages.map((m) => m.id)).toEqual(["sm-1", "sm-self", "sm-2"]);
    });

    it("moveSeqParticipantTo reorders to an absolute target index; same index / missing ids → false without mutation", () => {
        const model = baseModel();
        expect(diagram(model).participants.map((p) => p.id)).toEqual(["sp-a", "sp-b", "sp-c"]);
        expect(moveSeqParticipantTo(model, "sd-1", "sp-a", 2)).toBe(true);
        expect(diagram(model).participants.map((p) => p.id)).toEqual(["sp-b", "sp-c", "sp-a"]);
        expect(moveSeqParticipantTo(model, "sd-1", "sp-a", 0)).toBe(true);
        expect(diagram(model).participants.map((p) => p.id)).toEqual(["sp-a", "sp-b", "sp-c"]);
        // same index → false (no change)
        expect(moveSeqParticipantTo(model, "sd-1", "sp-b", 1)).toBe(false);
        expect(moveSeqParticipantTo(model, "sd-1", "sp-missing", 0)).toBe(false);
        expect(moveSeqParticipantTo(model, "sd-missing", "sp-a", 0)).toBe(false);
        // out-of-range targets clamp to the ends
        expect(moveSeqParticipantTo(model, "sd-1", "sp-a", 99)).toBe(true);
        expect(diagram(model).participants.map((p) => p.id)).toEqual(["sp-b", "sp-c", "sp-a"]);
        expect(moveSeqParticipantTo(model, "sd-1", "sp-a", -5)).toBe(true);
        expect(diagram(model).participants.map((p) => p.id)).toEqual(["sp-a", "sp-b", "sp-c"]);
    });

    it("moveSeqMessageTo reorders to an absolute target index (index = final position after removing the dragged item)", () => {
        const model = baseModel();
        // three messages: sm-1, sm-2, sm-3
        addSeqMessage(model, "sd-1", { kind: "sync", fromId: "sp-a", toId: "sp-c", label: "m3()" }, "sm-3");
        expect(diagram(model).messages.map((m) => m.id)).toEqual(["sm-1", "sm-2", "sm-3"]);
        expect(moveSeqMessageTo(model, "sd-1", "sm-1", 2)).toBe(true);
        expect(diagram(model).messages.map((m) => m.id)).toEqual(["sm-2", "sm-3", "sm-1"]);
        expect(moveSeqMessageTo(model, "sd-1", "sm-1", 0)).toBe(true);
        expect(diagram(model).messages.map((m) => m.id)).toEqual(["sm-1", "sm-2", "sm-3"]);
        expect(moveSeqMessageTo(model, "sd-1", "sm-2", 1)).toBe(false);
        expect(moveSeqMessageTo(model, "sd-1", "sm-missing", 0)).toBe(false);
        expect(moveSeqMessageTo(model, "sd-missing", "sm-1", 0)).toBe(false);
        // clamp
        expect(moveSeqMessageTo(model, "sd-1", "sm-1", 99)).toBe(true);
        expect(diagram(model).messages.map((m) => m.id)).toEqual(["sm-2", "sm-3", "sm-1"]);
        expect(moveSeqMessageTo(model, "sd-1", "sm-1", -1)).toBe(true);
        expect(diagram(model).messages.map((m) => m.id)).toEqual(["sm-1", "sm-2", "sm-3"]);
    });

    it("notes stay anchored to their message after move-to reorders (anchor id untouched)", () => {
        const model = baseModel();
        addSeqMessage(model, "sd-1", { kind: "sync", fromId: "sp-a", toId: "sp-c", label: "m3()" }, "sm-3");
        expect(note(model, "sn-1")!.messageId).toBe("sm-1");
        expect(moveSeqMessageTo(model, "sd-1", "sm-1", 2)).toBe(true);
        expect(note(model, "sn-1")!.messageId).toBe("sm-1");
        expect(diagram(model).messages.map((m) => m.id)).toEqual(["sm-2", "sm-3", "sm-1"]);
    });

    it("old ±1 helpers delegate to move-to (left/right and up/down)", () => {
        const model = baseModel();
        addSeqMessage(model, "sd-1", { kind: "sync", fromId: "sp-a", toId: "sp-c", label: "m3()" }, "sm-3");
        expect(moveSeqParticipant(model, "sd-1", "sp-c", "left")).toBe(true);
        expect(diagram(model).participants.map((p) => p.id)).toEqual(["sp-a", "sp-c", "sp-b"]);
        expect(moveSeqParticipant(model, "sd-1", "sp-c", "right")).toBe(true);
        expect(diagram(model).participants.map((p) => p.id)).toEqual(["sp-a", "sp-b", "sp-c"]);
        expect(moveSeqMessage(model, "sd-1", "sm-3", "up")).toBe(true);
        expect(diagram(model).messages.map((m) => m.id)).toEqual(["sm-1", "sm-3", "sm-2"]);
        expect(moveSeqMessage(model, "sd-1", "sm-3", "down")).toBe(true);
        expect(diagram(model).messages.map((m) => m.id)).toEqual(["sm-1", "sm-2", "sm-3"]);
    });
});

describe("setSeqParticipantLifeline (spec v1.20 §28.2 / AC-526)", () => {
    it("writes a positive rounded value in place and returns true; ext 0 deletes the key", () => {
        const model = baseModel();
        expect(setSeqParticipantLifeline(model, "sd-1", "sp-a", 120)).toBe(true);
        expect(participant(model, "sp-a")).toEqual({ id: "sp-a", name: "顾客", lifelineExt: 120 });
        expect(setSeqParticipantLifeline(model, "sd-1", "sp-a", 0)).toBe(true);
        expect("lifelineExt" in participant(model, "sp-a")!).toBe(false);
        expect(participant(model, "sp-a")).toEqual({ id: "sp-a", name: "顾客" });
    });

    it("rounds and clamps to [0, 4000]: 1 → 1, 4000 → 4000, 4001 / 99999 → 4000, -5 / NaN / Infinity → 0 (key deleted)", () => {
        const model = baseModel();
        expect(setSeqParticipantLifeline(model, "sd-1", "sp-a", 1)).toBe(true);
        expect(participant(model, "sp-a")!.lifelineExt).toBe(1);
        expect(setSeqParticipantLifeline(model, "sd-1", "sp-a", 4000)).toBe(true);
        expect(participant(model, "sp-a")!.lifelineExt).toBe(4000);
        expect(setSeqParticipantLifeline(model, "sd-1", "sp-a", 4001)).toBe(true);
        expect(participant(model, "sp-a")!.lifelineExt).toBe(4000);
        expect(setSeqParticipantLifeline(model, "sd-1", "sp-a", 99999)).toBe(true);
        expect(participant(model, "sp-a")!.lifelineExt).toBe(4000);
        expect(setSeqParticipantLifeline(model, "sd-1", "sp-a", -5)).toBe(true);
        expect("lifelineExt" in participant(model, "sp-a")!).toBe(false);
        expect(setSeqParticipantLifeline(model, "sd-1", "sp-a", NaN)).toBe(true);
        expect("lifelineExt" in participant(model, "sp-a")!).toBe(false);
        expect(setSeqParticipantLifeline(model, "sd-1", "sp-a", Infinity)).toBe(true);
        expect("lifelineExt" in participant(model, "sp-a")!).toBe(false);
        // rounding of a finite value
        expect(setSeqParticipantLifeline(model, "sd-1", "sp-a", 12.6)).toBe(true);
        expect(participant(model, "sp-a")!.lifelineExt).toBe(13);
    });

    it("only the target participant changes; other participants stay untouched", () => {
        const model = baseModel();
        expect(setSeqParticipantLifeline(model, "sd-1", "sp-b", 80)).toBe(true);
        expect(participant(model, "sp-b")).toEqual({ id: "sp-b", name: "订单服务", lifelineExt: 80 });
        expect(participant(model, "sp-a")).toEqual({ id: "sp-a", name: "顾客" });
        expect(participant(model, "sp-c")).toEqual({ id: "sp-c", name: "库存服务" });
    });

    it("returns false without touching the model when the diagram or participant is missing", () => {
        const model = baseModel();
        const snapshot = JSON.stringify(model);
        expect(setSeqParticipantLifeline(model, "sd-missing", "sp-a", 100)).toBe(false);
        expect(setSeqParticipantLifeline(model, "sd-1", "sp-missing", 100)).toBe(false);
        expect(setSeqParticipantLifeline(model, "sd-1", "sm-1", 100)).toBe(false);
        expect(JSON.stringify(model)).toBe(snapshot);
    });

    it("returns false when the model has no sequence at all", () => {
        const model = createEmptyModel("空");
        expect(setSeqParticipantLifeline(model, "sd-1", "sp-a", 100)).toBe(false);
        expect("sequence" in model).toBe(false);
    });
});
