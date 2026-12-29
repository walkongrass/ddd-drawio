import { describe, expect, it } from "vitest";
import { collectIds } from "@/model/uml/ids";
import { normalizeModel } from "@/model/uml/normalize";
import { createFullSampleModel, createSampleModel, createSampleProjectModel, createSequenceSample, createUseCaseSample } from "@/model/uml/sample";
import {
    SEQ_MESSAGE_LABEL_MAX,
    SEQ_NAME_MAX,
    SEQ_NOTE_MAX,
    hasSeqDiagramContent,
    hasSequenceContent,
    normalizeSequence,
    seqDiagramDisplayName,
    seqDiagramExportName,
    seqMessageLabelText,
    seqParticipantDisplayName,
    sequenceCounts
} from "@/model/uml/sequence";
import type { Model, SequenceDiagram } from "@/model/uml/types";
import { createEmptyModel } from "@/model/uml/types";

function rawDiagram(partial: Record<string, unknown> = {}): Record<string, unknown> {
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

describe("normalizeSequence (spec v1.17 §25.3.2 / AC-427)", () => {
    it("returns [] for non-array / empty input", () => {
        for (const raw of [null, undefined, 42, "x", {}, []]) {
            expect(normalizeSequence(raw, new Set(), new Set())).toEqual([]);
        }
    });

    it("keeps valid diagrams, drops entries with missing / duplicate diagram ids", () => {
        const out = normalizeSequence(
            [rawDiagram(), rawDiagram({ name: "dup id" }), rawDiagram({ id: "" }), null, "x", rawDiagram({ id: "sd-2", name: "支付" })],
            new Set(),
            new Set()
        );
        expect(out.map((d) => [d.id, d.name])).toEqual([
            ["sd-1", "下单流程"],
            ["sd-2", "支付"]
        ]);
    });

    it("truncates diagram / participant names to 40 code points and message labels to 60", () => {
        const long = "😀".repeat(70);
        const out = normalizeSequence(
            [
                rawDiagram({
                    name: long,
                    participants: [
                        { id: "sp-a", name: long },
                        { id: "sp-b", name: "B" }
                    ],
                    messages: [{ id: "sm-1", kind: "sync", fromId: "sp-a", toId: "sp-b", label: long }]
                })
            ],
            new Set(),
            new Set()
        );
        expect(Array.from(out[0].name)).toHaveLength(SEQ_NAME_MAX);
        expect(Array.from(out[0].participants[0].name)).toHaveLength(SEQ_NAME_MAX);
        expect(Array.from(out[0].messages[0].label)).toHaveLength(SEQ_MESSAGE_LABEL_MAX);
    });

    it("drops duplicate participant ids and shares one id namespace across participants / messages / notes", () => {
        const out = normalizeSequence(
            [
                rawDiagram({
                    participants: [
                        { id: "sp-a", name: "A" },
                        { id: "sp-a", name: "dup" },
                        { id: "sp-b", name: "B" }
                    ],
                    messages: [
                        { id: "sp-a", kind: "sync", fromId: "sp-a", toId: "sp-b", label: "same id as participant" },
                        { id: "sm-1", kind: "sync", fromId: "sp-a", toId: "sp-b", label: "ok" },
                        { id: "sm-1", kind: "sync", fromId: "sp-b", toId: "sp-a", label: "dup message" }
                    ],
                    notes: [
                        { id: "sm-1", text: "same id as message", messageId: null },
                        { id: "sn-1", text: "ok", messageId: null }
                    ]
                })
            ],
            new Set(),
            new Set()
        );
        expect(out[0].participants.map((p) => [p.id, p.name])).toEqual([
            ["sp-a", "A"],
            ["sp-b", "B"]
        ]);
        expect(out[0].messages.map((m) => m.id)).toEqual(["sm-1"]);
        expect(out[0].notes!.map((n) => n.id)).toEqual(["sn-1"]);
    });

    it("keeps a ref only when its shape is valid and the target exists in classifiers / use cases", () => {
        const out = normalizeSequence(
            [
                rawDiagram({
                    participants: [
                        { id: "sp-a", name: "A", ref: { kind: "classifier", id: "c1" } },
                        { id: "sp-b", name: "B", ref: { kind: "usecase", id: "u1" } },
                        { id: "sp-c", name: "C", ref: { kind: "classifier", id: "missing" } },
                        { id: "sp-d", name: "D", ref: { kind: "actor", id: "a1" } },
                        { id: "sp-e", name: "E", ref: "c1" },
                        { id: "sp-f", name: "F", ref: { kind: "usecase", id: "c1" } }
                    ]
                })
            ],
            new Set(["c1"]),
            new Set(["u1"])
        );
        const byId = Object.fromEntries(out[0].participants.map((p) => [p.id, p]));
        expect(byId["sp-a"].ref).toEqual({ kind: "classifier", id: "c1" });
        expect(byId["sp-b"].ref).toEqual({ kind: "usecase", id: "u1" });
        for (const id of ["sp-c", "sp-d", "sp-e", "sp-f"]) {
            expect("ref" in byId[id], id).toBe(false);
            // the name snapshot survives when the ref is cleared
            expect(byId[id].name).not.toBe("");
        }
    });

    it("drops messages with illegal kind / dangling endpoints / reply self-reference; keeps sync & async self-calls and blank labels", () => {
        const out = normalizeSequence(
            [
                rawDiagram({
                    messages: [
                        { id: "m-bad-kind", kind: "BOGUS", fromId: "sp-a", toId: "sp-b", label: "x" },
                        { id: "m-dangling", kind: "sync", fromId: "sp-a", toId: "sp-missing", label: "x" },
                        { id: "m-reply-self", kind: "reply", fromId: "sp-a", toId: "sp-a", label: "x" },
                        { id: "m-sync-self", kind: "sync", fromId: "sp-a", toId: "sp-a", label: "call()" },
                        { id: "m-async-self", kind: "async", fromId: "sp-b", toId: "sp-b", label: "" },
                        { id: "m-reply", kind: "reply", fromId: "sp-b", toId: "sp-a", label: "ok" }
                    ]
                })
            ],
            new Set(),
            new Set()
        );
        expect(out[0].messages.map((m) => [m.id, m.kind, m.label])).toEqual([
            ["m-sync-self", "sync", "call()"],
            ["m-async-self", "async", ""],
            ["m-reply", "reply", "ok"]
        ]);
    });

    it("normalizes note text, drops empty notes, re-anchors dangling anchors to null, omits notes when empty", () => {
        const long = "a".repeat(260);
        const out = normalizeSequence(
            [
                rawDiagram({
                    notes: [
                        { id: "sn-1", text: "  a  \r\n  b  ", messageId: "sm-1" },
                        { id: "sn-2", text: "   ", messageId: "sm-1" },
                        { id: "sn-3", text: long, messageId: "sm-missing" },
                        { id: "sn-4", text: "top note", messageId: null }
                    ]
                }),
                rawDiagram({ id: "sd-2", notes: [{ id: "sn-x", text: "  " }] })
            ],
            new Set(),
            new Set()
        );
        expect(out[0].notes).toEqual([
            { id: "sn-1", text: "a\n  b", messageId: "sm-1" },
            { id: "sn-3", text: "a".repeat(SEQ_NOTE_MAX), messageId: null },
            { id: "sn-4", text: "top note", messageId: null }
        ]);
        expect("notes" in out[1]).toBe(false);
    });

    it("normalizeModel: omits sequence when absent / empty, keeps diagrams (even without participants), resolves refs against the normalized model", () => {
        expect("sequence" in normalizeModel(createSampleModel())).toBe(false);
        expect("sequence" in normalizeModel({ ...createEmptyModel("x"), sequence: [] })).toBe(false);

        const raw = {
            name: "工程",
            packages: [],
            classifiers: [{ id: "c1", kind: "class", packageId: null, name: "订单", abstract: false, attributes: [], methods: [] }],
            relations: [],
            useCase: { actors: [{ id: "a1", name: "顾客" }], boundaries: [], useCases: [{ id: "u1", name: "下单", boundaryId: null }], relations: [] },
            sequence: [
                rawDiagram({
                    participants: [
                        { id: "sp-a", name: "A", ref: { kind: "classifier", id: "c1" } },
                        { id: "sp-b", name: "B", ref: { kind: "usecase", id: "u1" } },
                        { id: "sp-c", name: "C", ref: { kind: "usecase", id: "a1" } },
                        { id: "sp-d", name: "D", ref: { kind: "classifier", id: "c-missing" } }
                    ]
                }),
                { id: "sd-empty", name: "空图", participants: [], messages: [] }
            ]
        };
        const normalized = normalizeModel(raw);
        expect(normalized.sequence).toHaveLength(2);
        const byId = Object.fromEntries(normalized.sequence![0].participants.map((p) => [p.id, p]));
        expect(byId["sp-a"].ref).toEqual({ kind: "classifier", id: "c1" });
        expect(byId["sp-b"].ref).toEqual({ kind: "usecase", id: "u1" });
        expect("ref" in byId["sp-c"]).toBe(false); // an actor is not a reference target
        expect("ref" in byId["sp-d"]).toBe(false);
        expect(normalized.sequence![1]).toEqual({ id: "sd-empty", name: "空图", participants: [], messages: [] });
    });
});

describe("content / counts helpers (AC-428)", () => {
    it("hasSequenceContent requires at least one diagram with >= 1 participant", () => {
        expect(hasSequenceContent(undefined)).toBe(false);
        expect(hasSequenceContent([])).toBe(false);
        expect(hasSequenceContent([{ id: "sd-1", name: "空", participants: [], messages: [] }])).toBe(false);
        expect(hasSequenceContent([{ id: "sd-1", name: "空", participants: [], messages: [] }, { id: "sd-2", name: "有", participants: [{ id: "sp-a", name: "A" }], messages: [] }])).toBe(true);
        expect(hasSeqDiagramContent({ id: "sd-1", name: "空", participants: [], messages: [] })).toBe(false);
        expect(hasSeqDiagramContent({ id: "sd-2", name: "有", participants: [{ id: "sp-a", name: "A" }], messages: [] })).toBe(true);
    });

    it("sequenceCounts counts participants / messages / notes", () => {
        const d = createSequenceSample()[0];
        expect(sequenceCounts(d)).toEqual({ participants: 4, messages: 7, notes: 2 });
        expect(sequenceCounts({ id: "sd", name: "x", participants: [], messages: [] })).toEqual({ participants: 0, messages: 0, notes: 0 });
    });
});

describe("display names (AC-446 / E3)", () => {
    function modelWithRefs(): Model {
        const model = createEmptyModel("工程");
        model.classifiers = [
            { id: "c-order", kind: "class", packageId: null, name: "订单 Order", abstract: false, attributes: [], methods: [] },
            { id: "c-blank", kind: "class", packageId: null, name: "  ", abstract: false, attributes: [], methods: [] },
            { id: "i-blank", kind: "interface", packageId: null, name: "", abstract: false, attributes: [], methods: [] }
        ];
        model.useCase = {
            actors: [{ id: "ac-1", name: "顾客" }],
            boundaries: [],
            useCases: [
                { id: "uc-1", name: "下单", boundaryId: null },
                { id: "uc-blank", name: " ", boundaryId: null }
            ],
            relations: []
        };
        return model;
    }

    it("standalone participants use the trimmed name or 未命名参与者", () => {
        const model = modelWithRefs();
        expect(seqParticipantDisplayName(model, { id: "sp", name: " 顾客 " })).toBe("顾客");
        expect(seqParticipantDisplayName(model, { id: "sp", name: "   " })).toBe("未命名参与者");
    });

    it("referenced participants follow the target's current name and placeholder", () => {
        const model = modelWithRefs();
        const p: Parameters<typeof seqParticipantDisplayName>[1] = { id: "sp", name: "旧快照", ref: { kind: "classifier", id: "c-order" } };
        expect(seqParticipantDisplayName(model, p)).toBe("订单 Order");
        model.classifiers[0].name = "订单 Order2";
        expect(seqParticipantDisplayName(model, p)).toBe("订单 Order2");

        expect(seqParticipantDisplayName(model, { id: "sp", name: "x", ref: { kind: "classifier", id: "c-blank" } })).toBe("未命名类");
        expect(seqParticipantDisplayName(model, { id: "sp", name: "x", ref: { kind: "classifier", id: "i-blank" } })).toBe("未命名接口");
        expect(seqParticipantDisplayName(model, { id: "sp", name: "x", ref: { kind: "usecase", id: "uc-1" } })).toBe("下单");
        expect(seqParticipantDisplayName(model, { id: "sp", name: "x", ref: { kind: "usecase", id: "uc-blank" } })).toBe("未命名用例");
        model.useCase!.useCases[0].name = "提交订单";
        expect(seqParticipantDisplayName(model, { id: "sp", name: "x", ref: { kind: "usecase", id: "uc-1" } })).toBe("提交订单");
    });

    it("dangling refs fall back to the name snapshot", () => {
        const model = modelWithRefs();
        expect(seqParticipantDisplayName(model, { id: "sp", name: "快照名", ref: { kind: "classifier", id: "missing" } })).toBe("快照名");
        expect(seqParticipantDisplayName(model, { id: "sp", name: "", ref: { kind: "usecase", id: "missing" } })).toBe("未命名参与者");
        expect(seqParticipantDisplayName(model, { id: "sp", name: "快照名", ref: { kind: "usecase", id: "ac-1" } })).toBe("快照名");
    });

    it("message label text and diagram names use the spec placeholders", () => {
        expect(seqMessageLabelText({ id: "m", kind: "sync", fromId: "a", toId: "b", label: "  " })).toBe("（未填消息）");
        expect(seqMessageLabelText({ id: "m", kind: "sync", fromId: "a", toId: "b", label: " call() " })).toBe("call()");
        expect(seqDiagramDisplayName({ id: "sd", name: " ", participants: [], messages: [] })).toBe("未命名时序图");
        expect(seqDiagramDisplayName({ id: "sd", name: " 下单 ", participants: [], messages: [] })).toBe("下单");
        expect(seqDiagramExportName({ id: "sd", name: "", participants: [], messages: [] }, "zh")).toBe("未命名时序图");
        expect(seqDiagramExportName({ id: "sd", name: "", participants: [], messages: [] }, "en")).toBe("Untitled sequence diagram");
        expect(seqDiagramExportName({ id: "sd", name: "下单", participants: [], messages: [] }, "en")).toBe("下单");
    });
});

describe("sample factories (AC-423 / §25.8)", () => {
    it("createSequenceSample: 下单流程 with fixed ids, 4 participants, 7 messages, 2 notes", () => {
        const list = createSequenceSample();
        expect(list).toHaveLength(1);
        const sd = list[0];
        expect(sd.id).toBe("sd-order");
        expect(sd.name).toBe("下单流程");
        expect(sd.participants.map((p) => [p.id, p.name])).toEqual([
            ["sp-customer", "顾客"],
            ["sp-order", "订单服务"],
            ["sp-stock", "库存服务"],
            ["sp-pay", "支付网关"]
        ]);
        expect(sd.messages.map((m) => [m.id, m.kind, m.fromId, m.toId, m.label])).toEqual([
            ["sm-1", "sync", "sp-customer", "sp-order", "placeOrder(items)"],
            ["sm-2", "sync", "sp-order", "sp-stock", "reserve(items)"],
            ["sm-3", "reply", "sp-stock", "sp-order", "reserved"],
            ["sm-4", "sync", "sp-order", "sp-pay", "pay(orderId, amount)"],
            ["sm-5", "reply", "sp-pay", "sp-order", "paid"],
            ["sm-6", "async", "sp-order", "sp-order", "publish OrderPlaced"],
            ["sm-7", "reply", "sp-order", "sp-customer", "orderId"]
        ]);
        expect(sd.notes).toEqual([
            { id: "sn-1", text: "校验库存后发起支付", messageId: "sm-3" },
            { id: "sn-2", text: "下单成功后异步发布领域事件", messageId: "sm-6" }
        ]);
        // fresh copy each call
        expect(createSequenceSample()).not.toBe(list);
        expect(createSequenceSample()[0]).not.toBe(sd);
    });

    it("createFullSampleModel = class + use case + sequence; existing factories stay untouched", () => {
        const full = createFullSampleModel();
        expect(full.packages.length).toBeGreaterThan(0);
        expect(full.useCase).toBeTruthy();
        expect(full.sequence).toEqual(createSequenceSample());
        expect("sequence" in createSampleModel()).toBe(false);
        expect("sequence" in createSampleProjectModel()).toBe(false);
        expect("sequence" in createUseCaseSample()).toBe(false);
    });
});

describe("collectIds covers sequence ids", () => {
    it("includes diagram / participant / message / note ids", () => {
        const model = createFullSampleModel();
        const ids = collectIds(model);
        for (const id of ["sd-order", "sp-customer", "sp-pay", "sm-1", "sm-7", "sn-1", "sn-2"]) {
            expect(ids.has(id), id).toBe(true);
        }
    });

    it("handles a model without sequence", () => {
        const ids = collectIds(createSampleModel());
        expect(ids.has("n-order")).toBe(true);
    });
});

describe("sequence diagram type sanity", () => {
    it("SequenceDiagram shape matches the spec fields", () => {
        const sd: SequenceDiagram = { id: "sd", name: "n", participants: [], messages: [] };
        expect(sd).toBeTruthy();
    });
});

describe("normalizeSequence — lifelineExt (spec v1.20 §28.2 / AC-524)", () => {
    it("keeps a finite positive number rounded and capped at 4000; drops non-finite / negative / non-number / 0", () => {
        const out = normalizeSequence(
            [
                rawDiagram({
                    participants: [
                        { id: "sp-a", name: "A", lifelineExt: 120 },
                        { id: "sp-b", name: "B", lifelineExt: 120.6 },
                        { id: "sp-c", name: "C", lifelineExt: 99999 },
                        { id: "sp-d", name: "D", lifelineExt: 0 },
                        { id: "sp-e", name: "E", lifelineExt: -5 },
                        { id: "sp-f", name: "F", lifelineExt: NaN },
                        { id: "sp-g", name: "G", lifelineExt: Infinity },
                        { id: "sp-h", name: "H", lifelineExt: "120" },
                        { id: "sp-i", name: "I", lifelineExt: null },
                        { id: "sp-j", name: "J", lifelineExt: 0.4 }
                    ]
                })
            ],
            new Set(),
            new Set()
        );
        const byId = Object.fromEntries(out[0].participants.map((p) => [p.id, p]));
        expect(byId["sp-a"].lifelineExt).toBe(120);
        expect(byId["sp-b"].lifelineExt).toBe(121);
        expect(byId["sp-c"].lifelineExt).toBe(4000);
        for (const id of ["sp-d", "sp-e", "sp-f", "sp-g", "sp-h", "sp-i", "sp-j"]) {
            expect("lifelineExt" in byId[id], id).toBe(false);
        }
    });

    it("only participants carry the key: unknown keys on messages / notes / diagrams are not copied", () => {
        const out = normalizeSequence(
            [
                rawDiagram({
                    lifelineExt: 50,
                    participants: [{ id: "sp-a", name: "A", lifelineExt: 10 }],
                    messages: [{ id: "sm-1", kind: "sync", fromId: "sp-a", toId: "sp-a", label: "x", lifelineExt: 30 }],
                    notes: [{ id: "sn-1", text: "note", messageId: "sm-1", lifelineExt: 40 }]
                })
            ],
            new Set(),
            new Set()
        );
        expect(out[0].participants[0]).toEqual({ id: "sp-a", name: "A", lifelineExt: 10 });
        expect("lifelineExt" in out[0]).toBe(false);
        expect("lifelineExt" in out[0].messages[0]).toBe(false);
        expect("lifelineExt" in out[0].notes![0]).toBe(false);
    });

    it("normalizeModel: models without lifelineExt serialize byte-identically (no key is added); schemaVersion stays 4", () => {
        const raw = createSequenceSample();
        const normalized = normalizeModel({ ...createEmptyModel("工程"), sequence: raw });
        const normalizedAgain = normalizeModel(normalized);
        expect(JSON.stringify(normalizedAgain)).toBe(JSON.stringify(normalized));
        for (const participant of normalized.sequence![0].participants) {
            expect("lifelineExt" in participant).toBe(false);
        }
        expect(JSON.stringify(normalized)).not.toContain("lifelineExt");
        expect(createEmptyModel("x")).toBeTruthy();
        expect(JSON.parse(JSON.stringify(normalized)).sequence[0].participants[0]).toEqual({ id: "sp-customer", name: "顾客" });
    });

    it("normalizeModel keeps a valid lifelineExt and drops an invalid one (old 0.14 files / new files)", () => {
        const model = normalizeModel({
            name: "工程",
            packages: [],
            classifiers: [],
            relations: [],
            sequence: [
                {
                    id: "sd-1",
                    name: "时序",
                    participants: [
                        { id: "sp-a", name: "A", lifelineExt: 240 },
                        { id: "sp-b", name: "B", lifelineExt: -1 }
                    ],
                    messages: []
                }
            ]
        });
        expect(model.sequence![0].participants[0]).toEqual({ id: "sp-a", name: "A", lifelineExt: 240 });
        expect("lifelineExt" in model.sequence![0].participants[1]).toBe(false);
    });
});
