import { describe, expect, it } from "vitest";
import { NOTE_GEOM, noteMetrics } from "@/model/drawio/classLayout";
import {
    SEQ_GEOM,
    computeSequenceLayout,
    deriveActivations,
    seqInsertIndexAtY,
    seqParticipantIndexAtPoint,
    seqParticipantIndexAtX,
    seqReorderIndexByY
} from "@/model/drawio/sequenceLayout";
import { estTextWidth } from "@/model/drawio/textMetrics";
import { createSequenceSample } from "@/model/uml/sample";
import type { Model, SeqMessage, SeqMessageKind, SeqNote, SeqParticipant, SequenceDiagram } from "@/model/uml/types";
import { createEmptyModel } from "@/model/uml/types";

function diagram(participants: Array<[string, string]>, messages: Array<[string, SeqMessageKind, string, string, string]>, notes: SeqNote[] = []): SequenceDiagram {
    return {
        id: "sd-t",
        name: "测试",
        participants: participants.map(([id, name]) => ({ id, name })),
        messages: messages.map(([id, kind, fromId, toId, label]) => ({ id, kind, fromId, toId, label })),
        ...(notes.length ? { notes } : {})
    };
}

function modelOf(...diagrams: SequenceDiagram[]): Model {
    const model = createEmptyModel("测试工程");
    model.sequence = diagrams;
    return model;
}

function headerW(name: string): number {
    return Math.max(SEQ_GEOM.HEADER_MIN_W, Math.ceil(estTextWidth(name, SEQ_GEOM.HEADER_FS)) + 2 * SEQ_GEOM.HEADER_PAD_X);
}

describe("SEQ_GEOM constants (spec v1.17 §25.4)", () => {
    it("matches the frozen geometry table", () => {
        expect(SEQ_GEOM).toMatchObject({
            MARGIN: 28,
            HEADER_H: 36,
            HEADER_MIN_W: 120,
            HEADER_PAD_X: 24,
            HEADER_FS: 12,
            COL_GAP: 28,
            ROW_PITCH: 44,
            ROW_TOP_GAP: 28,
            ACT_W: 10,
            ACT_MIN_H: 16,
            SELF_W: 36,
            SELF_H: 18,
            LABEL_FS: 11,
            LABEL_H: 16,
            LIFELINE_TAIL: 24,
            MIN_PAGE_W: 380,
            MIN_PAGE_H: 240
        });
    });

    it("note geometry reuses NOTE_GEOM (56 / 222)", () => {
        expect(NOTE_GEOM.MIN_W).toBe(56);
        expect(NOTE_GEOM.MAX_W).toBe(222);
    });
});

describe("computeSequenceLayout — sample 下单流程 (golden numbers, §25.4.3 / AC-437)", () => {
    const sd = createSequenceSample()[0];
    const layout = computeSequenceLayout(sd, modelOf(sd));

    it("page size is 646 × 436 and lifelines end at bottom 408", () => {
        expect(layout.width).toBe(646);
        expect(layout.height).toBe(436);
        expect(layout.lifelineBottom).toBe(408);
        expect(layout.headerY).toBe(28);
        expect(layout.headerBottom).toBe(64);
    });

    it("header boxes and lifeline centres", () => {
        expect(layout.lifelineX).toEqual([88, 259, 410, 558]);
        expect(layout.headerBoxes["sp-customer"]).toEqual({ x: 28, y: 28, w: 120, h: 36, cx: 88 });
        expect(layout.headerBoxes["sp-order"]).toEqual({ x: 199, y: 28, w: 120, h: 36, cx: 259 });
        expect(layout.headerBoxes["sp-stock"]).toEqual({ x: 350, y: 28, w: 120, h: 36, cx: 410 });
        expect(layout.headerBoxes["sp-pay"]).toEqual({ x: 498, y: 28, w: 120, h: 36, cx: 558 });
    });

    it("row y: 92 / 136 / 180 / 238 / 282 / 326 / 384 (note bands replace the +44 pitch)", () => {
        expect([...layout.rowY.entries()]).toEqual([
            ["sm-1", 92],
            ["sm-2", 136],
            ["sm-3", 180],
            ["sm-4", 238],
            ["sm-5", 282],
            ["sm-6", 326],
            ["sm-7", 384]
        ]);
    });

    it("activations: nested sync, self-call single-row bar centred at center − 5", () => {
        expect(layout.activations).toEqual([
            { id: "seq-act-sm-1", opener: "sm-1", participantId: "sp-order", startY: 92, endY: 384, x: 254, y: 92, w: 10, h: 292, self: false },
            { id: "seq-act-sm-2", opener: "sm-2", participantId: "sp-stock", startY: 136, endY: 180, x: 405, y: 136, w: 10, h: 44, self: false },
            { id: "seq-act-sm-4", opener: "sm-4", participantId: "sp-pay", startY: 238, endY: 282, x: 553, y: 238, w: 10, h: 44, self: false },
            { id: "seq-act-sm-6", opener: "sm-6", participantId: "sp-order", startY: 326, endY: 344, x: 254, y: 326, w: 10, h: 18, self: true }
        ]);
    });

    it("message geometry: endpoints snap to activation edges (±5), labels sit 16px above the row", () => {
        expect(layout.messageGeo["sm-1"].pts).toEqual([
            { x: 88, y: 92 },
            { x: 254, y: 92 }
        ]);
        expect(layout.messageGeo["sm-1"].label).toEqual({ text: "placeOrder(items)", x: 110.5, y: 76, w: 121, h: 16 });
        expect(layout.messageGeo["sm-2"].pts).toEqual([
            { x: 264, y: 136 },
            { x: 405, y: 136 }
        ]);
        expect(layout.messageGeo["sm-3"].pts).toEqual([
            { x: 415, y: 180 },
            { x: 254, y: 180 }
        ]);
        expect(layout.messageGeo["sm-4"].pts).toEqual([
            { x: 264, y: 238 },
            { x: 553, y: 238 }
        ]);
        expect(layout.messageGeo["sm-4"].label).toEqual({ text: "pay(orderId, amount)", x: 338.5, y: 222, w: 140, h: 16 });
        expect(layout.messageGeo["sm-5"].pts).toEqual([
            { x: 563, y: 282 },
            { x: 254, y: 282 }
        ]);
        // self-call loop: 36 × 18 on the right of the lifeline, two waypoints
        expect(layout.messageGeo["sm-6"].pts).toEqual([
            { x: 264, y: 326 },
            { x: 300, y: 326 },
            { x: 300, y: 344 },
            { x: 264, y: 344 }
        ]);
        expect(layout.messageGeo["sm-6"].label).toEqual({ text: "publish OrderPlaced", x: 312, y: 310, w: 134, h: 16 });
        expect(layout.messageGeo["sm-7"].pts).toEqual([
            { x: 264, y: 384 },
            { x: 88, y: 384 }
        ]);
        expect(layout.messageGeo["sm-7"].label).toEqual({ text: "orderId", x: 146, y: 368, w: 60, h: 16 });
    });

    it("notes: anchored to sm-3 / sm-6, clamped 56..222 and measured with NOTE_GEOM", () => {
        expect(layout.noteGeo["sn-1"]).toEqual({ lines: ["校验库存后发起支付"], x: 410, y: 194, w: 126, h: 28 });
        expect(layout.noteGeo["sn-2"]).toEqual({ lines: ["下单成功后异步发布领域事件"], x: 259, y: 340, w: 172, h: 28 });
    });
});

describe("computeSequenceLayout — columns (§25.4.2 / AC-436)", () => {
    it("header width = max(120, ceil(est(name,12)) + 48)", () => {
        const name = "非常长的参与者名称测试"; // 11 CJK chars → 132 + 48 = 180
        const sd = diagram(
            [
                ["a", name],
                ["b", "短名"]
            ],
            []
        );
        const layout = computeSequenceLayout(sd, modelOf(sd));
        const expected = Math.max(120, Math.ceil(estTextWidth(name, 12)) + 48);
        expect(expected).toBe(180);
        expect(layout.headerBoxes["a"].w).toBe(expected);
        expect(layout.headerBoxes["b"].w).toBe(120);
        // gap = 180/2 + 120/2 + 28 = 178
        expect(layout.lifelineX[1] - layout.lifelineX[0]).toBe(178);
        expect(layout.lifelineX[0]).toBe(28 + 90);
    });

    it("long labels widen the column span between their endpoints; reserveW = max(24, ceil(est(label,12)) + 24)", () => {
        const label = "thisIsAVeryLongMessageLabelForReserve()"; // long enough to exceed the base span
        const sd = diagram(
            [
                ["a", "A"],
                ["b", "B"]
            ],
            [["m1", "sync", "a", "b", label]]
        );
        const layout = computeSequenceLayout(sd, modelOf(sd));
        const reserveW = Math.max(24, Math.ceil(estTextWidth(label, 12)) + 24);
        // base gap 120/2 + 120/2 + 28 = 148; need = reserveW + 32
        const need = reserveW + 32;
        expect(need).toBeGreaterThan(148);
        expect(layout.lifelineX[1] - layout.lifelineX[0]).toBeCloseTo(need, 6);
        const lw = Math.max(24, Math.ceil(estTextWidth(label, 11)) + 16);
        expect(layout.messageGeo["m1"].label.w).toBe(lw);
    });

    it("reverse messages (j < i) widen the same span a = min(i,j), b = max(i,j)", () => {
        const label = "aVeryLongReturnMessageLabelThatNeedsReserveSpace()";
        const sd = diagram(
            [
                ["a", "A"],
                ["b", "B"]
            ],
            [["m1", "reply", "b", "a", label]]
        );
        const layout = computeSequenceLayout(sd, modelOf(sd));
        const reserveW = Math.max(24, Math.ceil(estTextWidth(label, 12)) + 24);
        expect(layout.lifelineX[1] - layout.lifelineX[0]).toBeCloseTo(reserveW + 32, 6);
    });

    it("short labels keep the base gap; reserveW has a lower bound of 24", () => {
        const sd = diagram(
            [
                ["a", "A"],
                ["b", "B"]
            ],
            [["m1", "sync", "a", "b", "x"]]
        );
        const layout = computeSequenceLayout(sd, modelOf(sd));
        expect(layout.lifelineX[1] - layout.lifelineX[0]).toBe(148);
        expect(layout.messageGeo["m1"].label.w).toBe(Math.max(24, Math.ceil(estTextWidth("x", 11)) + 16));
        expect(layout.messageGeo["m1"].label.w).toBe(24);
    });

    it("differences are spread over the span columns in array order; later messages add on top", () => {
        const label = "aVeryLongMessageLabelThatNeedsReserveSpaceAcrossThreeColumns()";
        const sd = diagram(
            [
                ["a", "A"],
                ["b", "B"],
                ["c", "C"]
            ],
            [["m1", "sync", "a", "c", label]]
        );
        const layout = computeSequenceLayout(sd, modelOf(sd));
        const reserveW = Math.max(24, Math.ceil(estTextWidth(label, 12)) + 24);
        const need = reserveW + 32;
        // base gap = 148 each → span 296
        expect(need).toBeGreaterThan(296);
        const gap = (layout.lifelineX[1] - layout.lifelineX[0] + (layout.lifelineX[2] - layout.lifelineX[1])) / 2;
        expect(layout.lifelineX[1] - layout.lifelineX[0]).toBeCloseTo(gap, 6);
        expect(layout.lifelineX[2] - layout.lifelineX[1]).toBeCloseTo(gap, 6);
        expect(gap).toBeCloseTo(148 + (need - 296) / 2, 6);
        expect(layout.lifelineX[2] - layout.lifelineX[0]).toBeCloseTo(need, 6);
    });
});

describe("computeSequenceLayout — rows & page size (§25.4.3 / AC-437 / AC-439)", () => {
    it("empty diagram (no participants): min page 380 × 240, no shapes", () => {
        const sd = diagram([], []);
        const layout = computeSequenceLayout(sd, modelOf(sd));
        expect(layout.width).toBe(380);
        expect(layout.height).toBe(240);
        expect(layout.lifelineBottom).toBe(124);
        expect(layout.lifelineX).toEqual([]);
        expect(layout.activations).toEqual([]);
        expect(layout.messageGeo).toEqual({});
        expect(layout.noteGeo).toEqual({});
    });

    it("participants without messages: bottom = max(124, topEnd + 24), height = max(240, bottom + 28)", () => {
        const sd = diagram(
            [
                ["a", "A"],
                ["b", "B"]
            ],
            []
        );
        const layout = computeSequenceLayout(sd, modelOf(sd));
        expect(layout.lifelineBottom).toBe(124);
        expect(layout.height).toBe(240);
        // right = center[1] + headerW/2 = (28 + 60 + 148) + 60 = 296 → max(380, 324) = 380
        expect(layout.width).toBe(380);
    });

    it("top notes start at y = 80, stack with h + 12, and push the first message down (max(92, topEnd + 12))", () => {
        const sd = diagram(
            [
                ["a", "A"],
                ["b", "B"]
            ],
            [["m1", "sync", "a", "b", "x"]],
            [
                { id: "n1", text: "顶部注释一", messageId: null },
                { id: "n2", text: "顶部注释二\n第二行", messageId: null }
            ]
        );
        const layout = computeSequenceLayout(sd, modelOf(sd));
        // n1: single line, w = clamp(56,222, round(est) + 16 + 6); h = 16 + 12 = 28
        expect(layout.noteGeo["n1"]).toMatchObject({ y: 80, h: 28, x: 28 });
        // n2: 2 lines → h = 2*16 + 12 = 44, y = 80 + 28 + 12 = 120
        expect(layout.noteGeo["n2"]).toMatchObject({ y: 120, h: 44 });
        // topEnd = 120 + 44 + 12 = 176 → first message y = max(92, 176 + 12) = 188
        expect(layout.rowY.get("m1")).toBe(188);
        expect(layout.lifelineBottom).toBe(188 + 24);
        // height = max(240, bottom + 28) = 240
        expect(layout.height).toBe(240);
        expect(layout.width).toBe(380);
    });

    it("top notes with no messages: bottom = max(124, topEnd + 24)", () => {
        const sd = diagram(
            [
                ["a", "A"]
            ],
            [],
            [
                { id: "n1", text: "顶部", messageId: null },
                { id: "n2", text: "顶部二", messageId: null }
            ]
        );
        const layout = computeSequenceLayout(sd, modelOf(sd));
        // n1 y=80 h=28; n2 y=120 h=28; topEnd = 120+28+12 = 160 → bottom = max(124, 184) = 184
        expect(layout.lifelineBottom).toBe(184);
        expect(layout.height).toBe(Math.max(240, 184 + 28));
    });

    it("a message with a note band: next y = y + 14 + Σ(h + 12) + 4; without notes y + 44", () => {
        const sd = diagram(
            [
                ["a", "A"],
                ["b", "B"]
            ],
            [
                ["m1", "sync", "a", "b", "one"],
                ["m2", "reply", "b", "a", "two"],
                ["m3", "sync", "a", "b", "three"]
            ],
            [{ id: "n1", text: "挂在 m1 后", messageId: "m1" }]
        );
        const layout = computeSequenceLayout(sd, modelOf(sd));
        expect(layout.rowY.get("m1")).toBe(92);
        expect(layout.noteGeo["n1"]).toMatchObject({ y: 92 + 14, h: 28, x: 88 });
        // m2 y = 92 + 14 + (28 + 12) + 4 = 150
        expect(layout.rowY.get("m2")).toBe(150);
        expect(layout.rowY.get("m3")).toBe(150 + 44);
    });

    it("multiple notes on the same message stack in notes order", () => {
        const sd = diagram(
            [
                ["a", "A"],
                ["b", "B"]
            ],
            [
                ["m1", "sync", "a", "b", "one"],
                ["m2", "sync", "a", "b", "two"]
            ],
            [
                { id: "n1", text: "第一条", messageId: "m1" },
                { id: "n2", text: "第二条\n两行", messageId: "m1" }
            ]
        );
        const layout = computeSequenceLayout(sd, modelOf(sd));
        expect(layout.noteGeo["n1"]).toMatchObject({ y: 106, h: 28 });
        expect(layout.noteGeo["n2"]).toMatchObject({ y: 106 + 28 + 12, h: 44 });
        // m2 y = 92 + 14 + (28+12) + (44+12) + 4 = 206
        expect(layout.rowY.get("m2")).toBe(206);
    });

    it("page width takes the max of header right edges, label right edges, self-call loop + label reserve, and note right edges", () => {
        // single participant with a very long name → header right edge dominates
        const name = "很长很长很长很长的参与者名称用来撑宽页面";
        const sd = diagram([["a", name]], []);
        const layout = computeSequenceLayout(sd, modelOf(sd));
        const hw = headerW(name);
        const right = 28 + hw;
        expect(layout.width).toBe(Math.max(380, Math.ceil(right + 28)));
        expect(layout.headerBoxes["a"].w).toBe(hw);

        // self-call label right side: center + SELF_W + 12 + reserveW
        const label = "selfCallWithALongLabelThatExtendsRight()";
        const sd2 = diagram([["a", "A"]], [["m1", "async", "a", "a", label]]);
        const layout2 = computeSequenceLayout(sd2, modelOf(sd2));
        const cx = 28 + 60;
        const reserveW = Math.max(24, Math.ceil(estTextWidth(label, 12)) + 24);
        const right2 = Math.max(cx + 60, cx + SEQ_GEOM.SELF_W + 12 + reserveW);
        expect(layout2.width).toBe(Math.max(380, Math.ceil(right2 + 28)));

        // note to the right of the last column → note right edge dominates
        const sd3 = diagram(
            [
                ["a", "A"],
                ["b", "B"]
            ],
            [["m1", "sync", "a", "b", "x"]],
            [{ id: "n1", text: "这是一条足够长的注释，放在最右边的参与者后面，用来撑宽页面宽度", messageId: "m1" }]
        );
        const layout3 = computeSequenceLayout(sd3, modelOf(sd3));
        const g = layout3.noteGeo["n1"];
        expect(g.x).toBe(layout3.lifelineX[0]); // anchored to source participant center
        expect(layout3.width).toBe(Math.max(380, Math.ceil(g.x + g.w + 28)));
    });

    it("width/height round up with ceil and clamp to the minimum page size", () => {
        const sd = diagram(
            [
                ["a", "A"],
                ["b", "B"]
            ],
            [["m1", "sync", "a", "b", "x"]]
        );
        const layout = computeSequenceLayout(sd, modelOf(sd));
        expect(layout.width).toBe(380);
        expect(layout.height).toBe(240);
        expect(Number.isInteger(layout.width)).toBe(true);
        expect(Number.isInteger(layout.height)).toBe(true);
    });
});

describe("computeSequenceLayout — notes (§25.4.5 / AC-438)", () => {
    it("note width = clamp(56, 222, round(longest line) + 16 + 6), height = lines × 16 + 12", () => {
        const text = "短";
        const sd = diagram(
            [
                ["a", "A"],
                ["b", "B"]
            ],
            [],
            [{ id: "n1", text, messageId: null }]
        );
        const layout = computeSequenceLayout(sd, modelOf(sd));
        const m = noteMetrics(text);
        expect(layout.noteGeo["n1"].w).toBe(Math.min(222, Math.max(56, m.w)));
        expect(layout.noteGeo["n1"].h).toBe(m.h);
        expect(layout.noteGeo["n1"].lines).toEqual(m.lines);
    });

    it("long notes wrap at 200px and clamp to 222 wide", () => {
        const text = "这是一条非常非常长的注释文本，用来验证注释盒的换行和最大宽度限制是否按照规格实现并且不会超出222像素的宽度上限";
        const sd = diagram(
            [
                ["a", "A"]
            ],
            [],
            [{ id: "n1", text, messageId: null }]
        );
        const layout = computeSequenceLayout(sd, modelOf(sd));
        const g = layout.noteGeo["n1"];
        const longest = Math.max(...g.lines.map((line) => estTextWidth(line, 11.5)));
        expect(g.w).toBe(Math.min(222, Math.max(56, Math.round(longest) + 16 + 6)));
        expect(g.w).toBeLessThanOrEqual(222);
        expect(g.lines.length).toBeGreaterThan(1);
        expect(g.h).toBe(g.lines.length * 16 + 12);
    });

    it("latin text wraps so the longest line reaches the 222 clamp", () => {
        const text = "a".repeat(80);
        const sd = diagram([["a", "A"]], [], [{ id: "n1", text, messageId: null }]);
        const g = computeSequenceLayout(sd, modelOf(sd)).noteGeo["n1"];
        expect(g.w).toBe(222);
        expect(g.h).toBe(g.lines.length * 16 + 12);
    });

    it("a top note aligns to the first header's left edge; with no participants to MARGIN", () => {
        const withP = diagram(
            [
                ["a", "A"],
                ["b", "B"]
            ],
            [],
            [{ id: "n1", text: "顶部", messageId: null }]
        );
        expect(computeSequenceLayout(withP, modelOf(withP)).noteGeo["n1"].x).toBe(28);
        const noP = diagram([], [], [{ id: "n1", text: "顶部", messageId: null }]);
        expect(computeSequenceLayout(noP, modelOf(noP)).noteGeo["n1"].x).toBe(28);
    });
});

describe("deriveActivations (§25.4.4 / AC-440)", () => {
    function run(messages: Array<[string, SeqMessageKind, string, string, string]>, rowYs: number[], participants: Array<[string, string]> = [["a", "A"], ["b", "B"], ["c", "C"]]) {
        const sd = diagram(participants, messages);
        return deriveActivations(sd, new Map(sd.messages.map((m, i) => [m.id, rowYs[i]])));
    }

    it("D1 sync / async non-self pushes on the target stack; unclosed bars extend to the last row", () => {
        const acts = run(
            [
                ["m1", "sync", "a", "b", "x"],
                ["m2", "async", "b", "c", "y"]
            ],
            [100, 144]
        );
        expect(acts).toEqual([
            { id: "seq-act-m1", opener: "m1", participantId: "b", startY: 100, endY: 144, self: false },
            { id: "seq-act-m2", opener: "m2", participantId: "c", startY: 144, endY: 144, self: false }
        ]);
    });

    it("D2 self-call: single-row bar startY = rowY, endY = rowY + 18, not pushed", () => {
        const acts = run([["m1", "async", "a", "a", "self"]], [100]);
        expect(acts).toEqual([{ id: "seq-act-m1", opener: "m1", participantId: "a", startY: 100, endY: 118, self: true }]);
    });

    it("D3 reply pops the topmost activation on the sender opened by the receiver; nested calls close LIFO", () => {
        const acts = run(
            [
                ["m1", "sync", "a", "b", "a→b"], // b stack: [m1]
                ["m2", "sync", "b", "c", "b→c"], // c stack: [m2]
                ["m3", "sync", "c", "b", "c→b"], // b stack: [m1, m3]
                ["m4", "reply", "b", "c", "b→c reply"], // pops m3 (opener from c)
                ["m5", "reply", "b", "a", "b→a reply"], // pops m1 (opener from a)
                ["m6", "reply", "c", "b", "c→b reply"] // b stack empty → ignored
            ],
            [100, 144, 188, 232, 276, 320]
        );
        expect(acts).toEqual([
            { id: "seq-act-m1", opener: "m1", participantId: "b", startY: 100, endY: 276, self: false },
            { id: "seq-act-m2", opener: "m2", participantId: "c", startY: 144, endY: 320, self: false },
            { id: "seq-act-m3", opener: "m3", participantId: "b", startY: 188, endY: 232, self: false }
        ]);
    });

    it("reply searches the topmost matching opener even when a different caller is on top", () => {
        const acts = run(
            [
                ["m1", "sync", "a", "b", "a→b"], // b: [m1(from a)]
                ["m2", "sync", "c", "b", "c→b"], // b: [m1, m2(from c)]
                ["m3", "reply", "b", "a", "b→a reply"] // pops m1 (below m2)
            ],
            [100, 144, 188]
        );
        expect(acts).toEqual([
            { id: "seq-act-m1", opener: "m1", participantId: "b", startY: 100, endY: 188, self: false },
            { id: "seq-act-m2", opener: "m2", participantId: "b", startY: 144, endY: 188, self: false }
        ]);
    });

    it("minimum bar height is 16 even when endY − startY is smaller", () => {
        const sd = diagram(
            [
                ["a", "A"],
                ["b", "B"]
            ],
            [["m1", "sync", "a", "b", "x"]]
        );
        // endY = last row = startY (single row) → h = max(16, 0) = 16
        const layout = computeSequenceLayout(sd, modelOf(sd));
        expect(layout.activations).toHaveLength(1);
        expect(layout.activations[0].h).toBe(16);
        expect(layout.activations[0].y).toBe(92);
        expect(layout.activations[0].x).toBe(28 + 60 + 148 - 5); // target b centre − 5
    });

    it("a dangling reply (no matching opener) is ignored without throwing", () => {
        const acts = run([["m1", "reply", "a", "b", "nothing to close"]], [100]);
        expect(acts).toEqual([]);
    });

    it("empty message list yields no activations", () => {
        expect(run([], [])).toEqual([]);
    });

    it("activation endpoint snapping: source snaps to center + 5 when covered at that row, target to center − 5 including the bar opened on that row", () => {
        const sd = diagram(
            [
                ["a", "A"],
                ["b", "B"],
                ["c", "C"]
            ],
            [
                ["m1", "sync", "a", "b", "call"], // b opens at row 1 → target snaps to center − 5
                ["m2", "sync", "b", "c", "next"], // b covered at row 2 → source snaps to center + 5
                ["m3", "reply", "c", "b", "ret"] // c opens at row 2; at row 3 c is covered → source center + 5
            ]
        );
        const layout = computeSequenceLayout(sd, modelOf(sd));
        const cx = layout.lifelineX;
        expect(layout.messageGeo["m1"].pts).toEqual([
            { x: cx[0], y: 92 },
            { x: cx[1] - 5, y: 92 }
        ]);
        expect(layout.messageGeo["m2"].pts).toEqual([
            { x: cx[1] + 5, y: 136 },
            { x: cx[2] - 5, y: 136 }
        ]);
        // reply at row 3: source c covered (bar opened at row 2, still open) → cx[2] + 5; target b covered → cx[1] − 5
        expect(layout.messageGeo["m3"].pts).toEqual([
            { x: cx[2] + 5, y: 180 },
            { x: cx[1] - 5, y: 180 }
        ]);
    });
});

describe("computeSequenceLayout — display names & references (§25.6)", () => {
    it("referenced participants use the target's current name for width and box text", () => {
        const model = createEmptyModel("工程");
        model.classifiers = [{ id: "c1", kind: "class", packageId: null, name: "订单服务", abstract: false, attributes: [], methods: [] }];
        const sd: SequenceDiagram = {
            id: "sd-ref",
            name: "引用",
            participants: [
                { id: "p1", name: "旧快照", ref: { kind: "classifier", id: "c1" } },
                { id: "p2", name: "顾客" }
            ],
            messages: [["m1", "sync", "p2", "p1", "place()"] as [string, SeqMessageKind, string, string, string]].map(([id, kind, fromId, toId, label]) => ({ id, kind, fromId, toId, label }))
        };
        model.sequence = [sd];
        const layout = computeSequenceLayout(sd, model);
        expect(layout.headerBoxes["p1"].w).toBe(headerW("订单服务"));
        model.classifiers[0].name = "订单 Order Service 非常长的名称";
        const layout2 = computeSequenceLayout(sd, model);
        expect(layout2.headerBoxes["p1"].w).toBe(headerW("订单 Order Service 非常长的名称"));
        expect(layout2.headerBoxes["p1"].w).toBeGreaterThan(layout.headerBoxes["p1"].w);
    });

    it("blank participant names fall back to the placeholder for width", () => {
        const sd = diagram([["a", "   "]], []);
        const layout = computeSequenceLayout(sd, modelOf(sd));
        expect(layout.headerBoxes["a"].w).toBe(headerW("未命名参与者"));
    });

    it("layout is deterministic (same input → deep-equal output)", () => {
        const sd = createSequenceSample()[0];
        expect(computeSequenceLayout(sd, modelOf(sd))).toEqual(computeSequenceLayout(sd, modelOf(sd)));
    });

    it("dangling message endpoints are skipped defensively without throwing", () => {
        const sd: SequenceDiagram = {
            id: "sd-bad",
            name: "坏数据",
            participants: [{ id: "a", name: "A" }],
            messages: [{ id: "m1", kind: "sync", fromId: "a", toId: "missing", label: "x" }]
        };
        const layout = computeSequenceLayout(sd, modelOf(sd));
        expect(layout.messageGeo).toEqual({});
        expect(layout.rowY.get("m1")).toBe(92);
        expect(layout.activations).toEqual([]);
    });

    it("participant objects referenced by id lookup work when participants list is empty but messages exist", () => {
        const sd: SequenceDiagram = {
            id: "sd-weird",
            name: "无参与者",
            participants: [],
            messages: [{ id: "m1", kind: "sync", fromId: "x", toId: "y", label: "l" }]
        };
        const layout = computeSequenceLayout(sd, modelOf(sd));
        expect(layout.lifelineX).toEqual([]);
        expect(layout.messageGeo).toEqual({});
    });
});

// ---------------------------------------------------------------------------
// 0.13.0 D1 (task #150): bounded hit-test helpers (spec v1.18 §26.3–26.4,
// AC-483 / AC-487 / AC-492 / AC-493). Geometry itself is unchanged.
// ---------------------------------------------------------------------------

describe("hit-test helpers (0.13.0 §26.3–26.4)", () => {
    const sd = createSequenceSample()[0];
    const layout = computeSequenceLayout(sd, modelOf(sd));
    // sample lifelineX = [88, 259, 410, 558] → midpoints 173.5 / 334.5 / 484
    // outer edges mirror adjacent half-interval: left = 88 − 85.5 = 2.5, right = 558 + (558 − 484) = 632

    it("seqParticipantIndexAtX: columns are partitioned by midpoints between adjacent lifeline centres", () => {
        expect(seqParticipantIndexAtX(layout, 88)).toBe(0);
        expect(seqParticipantIndexAtX(layout, 173.5)).toBe(0); // midpoint belongs to the left column
        expect(seqParticipantIndexAtX(layout, 173.6)).toBe(1);
        expect(seqParticipantIndexAtX(layout, 259)).toBe(1);
        expect(seqParticipantIndexAtX(layout, 334.5)).toBe(1);
        expect(seqParticipantIndexAtX(layout, 334.6)).toBe(2);
        expect(seqParticipantIndexAtX(layout, 484)).toBe(2);
        expect(seqParticipantIndexAtX(layout, 484.1)).toBe(3);
        expect(seqParticipantIndexAtX(layout, 558)).toBe(3);
        expect(seqParticipantIndexAtX(layout, 632)).toBe(3); // right outer edge
        expect(seqParticipantIndexAtX(layout, 2.5)).toBe(0); // left outer edge
    });

    it("seqParticipantIndexAtX: outside the outer edges → null (AC-487: no draft on blank / outside)", () => {
        expect(seqParticipantIndexAtX(layout, -50)).toBeNull();
        expect(seqParticipantIndexAtX(layout, 0)).toBeNull();
        expect(seqParticipantIndexAtX(layout, 700)).toBeNull();
        expect(seqParticipantIndexAtX(layout, Number.NaN)).toBeNull();
        expect(seqParticipantIndexAtX(null, 100)).toBeNull();
        // empty diagram (no lifelines) → null
        const empty = computeSequenceLayout(diagram([], []), createEmptyModel("空"));
        expect(seqParticipantIndexAtX(empty, 100)).toBeNull();
    });

    it("seqParticipantIndexAtX: single participant uses its header box bounds", () => {
        const one = diagram([["sp-only", "唯一参与者"]], []);
        const lay = computeSequenceLayout(one, modelOf(one));
        const box = lay.headerBoxes["sp-only"];
        expect(seqParticipantIndexAtX(lay, box.x + box.w / 2)).toBe(0);
        expect(seqParticipantIndexAtX(lay, box.x)).toBe(0);
        expect(seqParticipantIndexAtX(lay, box.x + box.w)).toBe(0);
        expect(seqParticipantIndexAtX(lay, box.x - 1)).toBeNull();
        expect(seqParticipantIndexAtX(lay, box.x + box.w + 1)).toBeNull();
    });

    it("seqParticipantIndexAtPoint: Y must be within [headerY, lifelineBottom + 16]", () => {
        // sample: headerY = 28, lifelineBottom = 408 → valid Y ∈ [28, 424]
        expect(seqParticipantIndexAtPoint(layout, { x: 259, y: 28 })).toBe(1);
        expect(seqParticipantIndexAtPoint(layout, { x: 259, y: 200 })).toBe(1);
        expect(seqParticipantIndexAtPoint(layout, { x: 259, y: 408 })).toBe(1);
        expect(seqParticipantIndexAtPoint(layout, { x: 259, y: 424 })).toBe(1); // +16 tolerance
        expect(seqParticipantIndexAtPoint(layout, { x: 259, y: 27.9 })).toBeNull();
        expect(seqParticipantIndexAtPoint(layout, { x: 259, y: 424.1 })).toBeNull();
        expect(seqParticipantIndexAtPoint(layout, { x: 259, y: 500 })).toBeNull();
        // X outside columns → null even when Y is valid
        expect(seqParticipantIndexAtPoint(layout, { x: 900, y: 200 })).toBeNull();
        expect(seqParticipantIndexAtPoint(layout, { x: 259, y: Number.NaN })).toBeNull();
        expect(seqParticipantIndexAtPoint(layout, null)).toBeNull();
        expect(seqParticipantIndexAtPoint(null, { x: 259, y: 200 })).toBeNull();
    });

    // #173 ①: lifeline extended (D4 lifelineExt) — drop inside the extension zone must hit
    // the column (y bound = max(lifelineEnd, lifelineBottom) + PAD), keeping the original
    // [headerY, lifelineBottom + 16] behaviour intact when no extension is present.
    it("seqParticipantIndexAtPoint: extension zone (lifelineExt) accepts drops up to lifelineEnd + 16 (AC-563)", () => {
        const ext = diagram(
            [["sp-a", "甲方"], ["sp-b", "乙方"]],
            []
        );
        // 拉长乙方（sp-b）200：直接改 diagram（computeSequenceLayout 从 participants 读 ext）
        ext.participants = ext.participants.map((p) => (p.id === "sp-b" ? { ...p, lifelineExt: 200 } : p));
        const extLayout = computeSequenceLayout(ext, modelOf(ext));
        const bottom = extLayout.lifelineBottom;
        const aEnd = extLayout.lifelineEnd["sp-a"]; // 未拉长 → lifelineBottom
        const bEnd = extLayout.lifelineEnd["sp-b"]; // bottom + 200
        expect(bEnd).toBe(bottom + 200);
        const bx = extLayout.headerBoxes["sp-b"].x + extLayout.headerBoxes["sp-b"].w / 2;
        const ax = extLayout.headerBoxes["sp-a"].x + extLayout.headerBoxes["sp-a"].w / 2;
        // 拉长列：延长区内落点命中（原实现返回 null 的区间）
        expect(seqParticipantIndexAtPoint(extLayout, { x: bx, y: bottom + 100 })).toBe(1);
        expect(seqParticipantIndexAtPoint(extLayout, { x: bx, y: bEnd })).toBe(1);
        expect(seqParticipantIndexAtPoint(extLayout, { x: bx, y: bEnd + 16 })).toBe(1); // +16 pad
        expect(seqParticipantIndexAtPoint(extLayout, { x: bx, y: bEnd + 16.1 })).toBeNull();
        // 未拉长列：仍以 lifelineBottom + 16 为界
        expect(seqParticipantIndexAtPoint(extLayout, { x: ax, y: aEnd + 16 })).toBe(0);
        expect(seqParticipantIndexAtPoint(extLayout, { x: ax, y: bottom + 17 })).toBeNull();
        // 无 lifelineEnd 的调用（向后兼容路径）行为不变
        expect(seqParticipantIndexAtPoint({ ...extLayout, lifelineEnd: undefined as unknown as Record<string, number> }, { x: bx, y: bottom + 16 })).toBe(1);
        expect(seqParticipantIndexAtPoint({ ...extLayout, lifelineEnd: undefined as unknown as Record<string, number> }, { x: bx, y: bottom + 17 })).toBeNull();
    });

    it("seqInsertIndexAtY: first message whose rowY > dropY, else the end (AC-483)", () => {
        // sample rows: sm-1 92, sm-2 136, sm-3 180, sm-4 238, sm-5 282, sm-6 326, sm-7 384
        expect(seqInsertIndexAtY(layout, 0)).toBe(0); // above everything → before sm-1
        expect(seqInsertIndexAtY(layout, 91.9)).toBe(0);
        expect(seqInsertIndexAtY(layout, 92)).toBe(1); // exactly on sm-1's row → after it
        expect(seqInsertIndexAtY(layout, 136)).toBe(2);
        expect(seqInsertIndexAtY(layout, 180)).toBe(3);
        expect(seqInsertIndexAtY(layout, 200)).toBe(3); // between sm-3 and sm-4
        expect(seqInsertIndexAtY(layout, 383.9)).toBe(6);
        expect(seqInsertIndexAtY(layout, 384)).toBe(7); // exactly on the last row → append
        expect(seqInsertIndexAtY(layout, 1000)).toBe(7);
        // no messages → 0 (append into an empty list)
        const empty = computeSequenceLayout(diagram([["a", "A"]], []), createEmptyModel("空"));
        expect(seqInsertIndexAtY(empty, 100)).toBe(0);
        expect(seqInsertIndexAtY(null, 100)).toBe(0);
    });

    it("seqReorderIndexByY: counts other messages above dropY, excludes the dragged one, clamps to [0, n-1] (AC-493)", () => {
        // 7 messages; dragging sm-1 (index 0, y 92)
        expect(seqReorderIndexByY(layout, 0, "sm-1")).toBe(0); // above all → stays first
        expect(seqReorderIndexByY(layout, 93, "sm-1")).toBe(0); // still only itself above
        expect(seqReorderIndexByY(layout, 137, "sm-1")).toBe(1); // sm-2 above → index 1
        expect(seqReorderIndexByY(layout, 200, "sm-1")).toBe(2); // sm-2, sm-3 above → index 2
        expect(seqReorderIndexByY(layout, 1000, "sm-1")).toBe(6); // below all → last index
        // dragging a middle message: sm-4 (index 3, y 238) dropped above everything → 0
        expect(seqReorderIndexByY(layout, 0, "sm-4")).toBe(0);
        // dropped at its own row (238): sm-1/2/3 above (3) → stays index 3
        expect(seqReorderIndexByY(layout, 238, "sm-4")).toBe(3);
        // dropped after sm-5 (282): sm-1,2,3,5 above = 4 → index 4
        expect(seqReorderIndexByY(layout, 283, "sm-4")).toBe(4);
        // dropped at the very bottom → 6
        expect(seqReorderIndexByY(layout, 999, "sm-4")).toBe(6);
        // no messages → 0
        const empty = computeSequenceLayout(diagram([["a", "A"]], []), createEmptyModel("空"));
        expect(seqReorderIndexByY(empty, 100, "m1")).toBe(0);
        expect(seqReorderIndexByY(null, 100, "m1")).toBe(0);
    });

    it("hit-test helpers are deterministic and do not mutate the layout", () => {
        const snapshot = JSON.stringify({ lifelineX: layout.lifelineX, rowY: [...layout.rowY.entries()], headerY: layout.headerY, lifelineBottom: layout.lifelineBottom });
        seqParticipantIndexAtX(layout, 200);
        seqParticipantIndexAtPoint(layout, { x: 200, y: 200 });
        seqInsertIndexAtY(layout, 200);
        seqReorderIndexByY(layout, 200, "sm-1");
        expect(JSON.stringify({ lifelineX: layout.lifelineX, rowY: [...layout.rowY.entries()], headerY: layout.headerY, lifelineBottom: layout.lifelineBottom })).toBe(snapshot);
    });
});

describe("hit-test helpers — nearest mode for participant header reorder (AC-492)", () => {
    const sd = createSequenceSample()[0];
    const layout = computeSequenceLayout(sd, modelOf(sd));

    it("nearest mode always returns the closest column (no outer bound)", () => {
        expect(seqParticipantIndexAtX(layout, -500, "nearest")).toBe(0);
        expect(seqParticipantIndexAtX(layout, 5000, "nearest")).toBe(3);
        expect(seqParticipantIndexAtX(layout, 173.5, "nearest")).toBe(0);
        expect(seqParticipantIndexAtX(layout, 173.6, "nearest")).toBe(1);
        expect(seqParticipantIndexAtX(layout, 300, "nearest")).toBe(1);
        expect(seqParticipantIndexAtX(layout, 520, "nearest")).toBe(3);
        expect(seqParticipantIndexAtX(layout, 1, "nearest")).toBe(0);
        expect(seqParticipantIndexAtX(null, 100, "nearest")).toBeNull();
        const empty = computeSequenceLayout(diagram([], []), createEmptyModel("空"));
        expect(seqParticipantIndexAtX(empty, 100, "nearest")).toBeNull();
    });
});

describe("computeSequenceLayout — lifelineEnd / height with lifelineExt (spec v1.20 §28.2 / AC-525)", () => {
    const sd = createSequenceSample()[0];
    const model = modelOf(sd);

    it("without lifelineExt every participant's lifelineEnd equals lifelineBottom and height is unchanged (646 × 436 sample)", () => {
        const layout = computeSequenceLayout(sd, model);
        expect(layout.lifelineBottom).toBe(408);
        expect(layout.lifelineEnd).toEqual({
            "sp-customer": 408,
            "sp-order": 408,
            "sp-stock": 408,
            "sp-pay": 408
        });
        expect(layout.height).toBe(436);
    });

    it("lifelineEnd[id] = lifelineBottom + ext for the extended participant only; others stay at the content bottom", () => {
        const extended: SequenceDiagram = {
            ...sd,
            participants: sd.participants.map((p) => (p.id === "sp-order" ? { ...p, lifelineExt: 120 } : p))
        };
        const layout = computeSequenceLayout(extended, modelOf(extended));
        expect(layout.lifelineBottom).toBe(408);
        expect(layout.lifelineEnd).toEqual({
            "sp-customer": 408,
            "sp-order": 528,
            "sp-stock": 408,
            "sp-pay": 408
        });
        // height = max(240, ceil(max endY + MARGIN)) = ceil(528 + 28) = 556
        expect(layout.height).toBe(556);
        // messages / activations / notes are unaffected by ext
        expect(layout.activations).toEqual(computeSequenceLayout(sd, model).activations);
        expect(layout.messageGeo).toEqual(computeSequenceLayout(sd, model).messageGeo);
        expect(layout.noteGeo).toEqual(computeSequenceLayout(sd, model).noteGeo);
    });

    it("height follows the largest endY across participants, not global lifelineBottom + maxExt", () => {
        const mixed: SequenceDiagram = {
            ...sd,
            participants: sd.participants.map((p) => (p.id === "sp-customer" ? { ...p, lifelineExt: 50 } : p.id === "sp-pay" ? { ...p, lifelineExt: 300 } : p))
        };
        const layout = computeSequenceLayout(mixed, modelOf(mixed));
        expect(layout.lifelineEnd["sp-customer"]).toBe(458);
        expect(layout.lifelineEnd["sp-pay"]).toBe(708);
        expect(layout.lifelineEnd["sp-order"]).toBe(408);
        expect(layout.height).toBe(708 + 28);
    });

    it("the minimum page height still applies when ext is small", () => {
        const sd2 = diagram(
            [
                ["a", "A"],
                ["b", "B"]
            ],
            []
        );
        const layout = computeSequenceLayout(sd2, modelOf(sd2));
        expect(layout.lifelineBottom).toBe(124);
        expect(layout.lifelineEnd).toEqual({ a: 124, b: 124 });
        expect(layout.height).toBe(240);
        const sd3: SequenceDiagram = { ...sd2, participants: [{ id: "a", name: "A", lifelineExt: 20 }, { id: "b", name: "B" }] };
        const layout3 = computeSequenceLayout(sd3, modelOf(sd3));
        expect(layout3.lifelineEnd).toEqual({ a: 144, b: 124 });
        expect(layout3.height).toBe(240); // 144 + 28 = 172 < 240
        const sd4: SequenceDiagram = { ...sd2, participants: [{ id: "a", name: "A", lifelineExt: 400 }, { id: "b", name: "B" }] };
        expect(computeSequenceLayout(sd4, modelOf(sd4)).height).toBe(124 + 400 + 28);
    });

    // #173 ① reversed the 0.15.0 behaviour: the hit test now follows the VISUALLY extended
    // lifeline (lifelineEnd + PAD), so drops inside the extension zone resolve to the column.
    it("seqParticipantIndexAtPoint follows the extended end (lifelineEnd + 16), not bare lifelineBottom", () => {
        const extended: SequenceDiagram = {
            ...sd,
            participants: sd.participants.map((p) => (p.id === "sp-order" ? { ...p, lifelineExt: 200 } : p))
        };
        const layout = computeSequenceLayout(extended, modelOf(extended));
        const extEnd = layout.lifelineEnd["sp-order"]; // lifelineBottom + 200 = 608
        expect(extEnd).toBe(layout.lifelineBottom + 200);
        // inside the original interval still resolves
        expect(seqParticipantIndexAtPoint(layout, { x: layout.lifelineX[1], y: layout.lifelineBottom + 16 })).toBe(1);
        // extension zone now HITS (0.15.0 returned null here — the #173 bug)
        expect(seqParticipantIndexAtPoint(layout, { x: layout.lifelineX[1], y: layout.lifelineBottom + 17 })).toBe(1);
        expect(seqParticipantIndexAtPoint(layout, { x: layout.lifelineX[1], y: extEnd })).toBe(1);
        expect(seqParticipantIndexAtPoint(layout, { x: layout.lifelineX[1], y: extEnd + 16 })).toBe(1);
        // beyond the extended end + PAD → null
        expect(seqParticipantIndexAtPoint(layout, { x: layout.lifelineX[1], y: extEnd + 16.1 })).toBeNull();
        // a NON-extended column keeps the lifelineBottom + 16 bound (column-scoped)
        const otherX = layout.lifelineX[0];
        expect(seqParticipantIndexAtPoint(layout, { x: otherX, y: layout.lifelineBottom + 16 })).toBe(0);
        expect(seqParticipantIndexAtPoint(layout, { x: otherX, y: layout.lifelineBottom + 17 })).toBeNull();
    });
});
