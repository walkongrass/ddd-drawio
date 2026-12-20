import { describe, expect, it } from "vitest";
import {
    UC_COLORS,
    UC_GEOM,
    computeUseCaseLayout,
    fitUseCaseName,
    ucActorBox,
    ucBoundaryNaturalSize,
    ucBoundaryTitleWidth,
    ucClipEllipse,
    ucClipRect,
    ucUseCaseBox
} from "@/model/drawio/useCaseLayout";
import { estTextWidth } from "@/model/drawio/textMetrics";
import { createUseCaseSample } from "@/model/uml/sample";
import { createEmptyUseCase } from "@/model/uml/useCase";
import type { UseCaseDiagram } from "@/model/uml/types";

function expectNear(actual: number, expected: number, digits = 3): void {
    expect(Math.abs(actual - expected)).toBeLessThan(10 ** -digits);
}

/** Deterministic plugin measurement (textMetrics.ts: wide = fs, narrow = 0.56 fs; weight ignored). */
function tw(text: string, fs: number): number {
    return estTextWidth(text, fs);
}

describe("use case layout — geometry helpers (spec §20.4.1 / §20.5.1)", () => {
    it("exposes the spec constants", () => {
        expect(UC_GEOM).toMatchObject({
            MARGIN: 28,
            ACTOR_W_MIN: 46,
            ACTOR_ICON_W: 30,
            ACTOR_ICON_H: 42,
            ACTOR_H: 64,
            ACTOR_GAP: 34,
            ACTOR_COL_GAP: 104,
            ACTOR_FS: 12,
            USECASE_H: 46,
            USECASE_MIN_W: 112,
            USECASE_MAX_W: 280,
            USECASE_PAD_X: 46,
            USECASE_GAP_X: 28,
            USECASE_GAP_Y: 26,
            USECASE_FS: 12,
            BND_TAB_H: 34,
            BND_PAD: 24,
            BND_PAD_TOP: 20,
            BND_GAP: 44,
            BND_MIN_W: 220,
            BND_MIN_H: 84,
            UN_GAP: 40
        });
        expect(UC_COLORS).toMatchObject({
            fill: "#dae8fc",
            stroke: "#6c8ebf",
            bFill: "#fff2cc",
            bStroke: "#c9b25c",
            bText: "#7c5a12",
            actor: "#1f2328",
            edge: "#475569",
            label: "#334155",
            accent: "#2563eb"
        });
    });

    it("actor box: max(46, text width + 10) × 64 (placeholder name when blank)", () => {
        expect(ucActorBox("顾客")).toEqual({ w: 46, h: 64 });
        // "VIP 顾客": 4 narrow (0.56×12=6.72) + 2 wide (12) = 50.88 → ceil 51 + 10 = 61
        expect(ucActorBox("VIP 顾客")).toEqual({ w: 61, h: 64 });
        expect(ucActorBox("支付网关")).toEqual({ w: 58, h: 64 });
        expect(ucActorBox("未命名参与者")).toEqual({ w: 82, h: 64 });
        expect(ucActorBox("A".repeat(40))).toEqual({ w: Math.ceil(tw("A".repeat(40), 12)) + 10, h: 64 });
    });

    it("use case box: max(112, min(280, text width + 46)) × 46", () => {
        expect(ucUseCaseBox("下单")).toEqual({ w: 112, h: 46 });
        expect(ucUseCaseBox("浏览商品")).toEqual({ w: 112, h: 46 });
        const long = "用".repeat(19); // 228 + 46 = 274 ≤ 280
        expect(ucUseCaseBox(long).w).toBe(274);
        expect(ucUseCaseBox("用".repeat(25)).w).toBe(280);
        expect(ucUseCaseBox("未命名用例").w).toBe(112);
    });

    it("boundary title width = ceil(text width at 12px) + 32", () => {
        expect(ucBoundaryTitleWidth("电商订单系统")).toBe(6 * 12 + 32);
        expect(ucBoundaryTitleWidth("未命名边界")).toBe(5 * 12 + 32);
        expect(ucBoundaryTitleWidth("System")).toBe(Math.ceil(tw("System", 12)) + 32);
    });

    it("fitUseCaseName truncates only when wider than maxW", () => {
        expect(fitUseCaseName("下单", 94)).toBe("下单");
        const long = "用".repeat(30);
        const fit = fitUseCaseName(long, 94);
        expect(fit.endsWith("…")).toBe(true);
        expect(estTextWidth(fit, 12)).toBeLessThanOrEqual(94);
    });

    it("clips line endpoints to rectangles and ellipses", () => {
        // rectangle (0,0,100,60) center (50,30) → to (200,30): exits at right edge (100,30)
        expect(ucClipRect(50, 30, 100, 60, 200, 30)).toEqual({ x: 100, y: 30 });
        // ellipse center (100,100) rx 50 ry 25 → to (200,100): exits at (150,100)
        const p = ucClipEllipse(100, 100, 50, 25, 200, 100);
        expectNear(p.x, 150);
        expectNear(p.y, 100);
        // diagonal point lies on the ellipse: (dx/rx)^2 + (dy/ry)^2 = 1
        const q = ucClipEllipse(100, 100, 50, 25, 0, 0);
        expectNear(((q.x - 100) / 50) ** 2 + ((q.y - 100) / 25) ** 2, 1);
    });
});

describe("computeUseCaseLayout — sample use case diagram (AC-256)", () => {
    const layout = computeUseCaseLayout(createUseCaseSample());

    it("places actors in the left column (x=28, gap 34, row height 64)", () => {
        expect(layout.actorBoxes["ac-customer"]).toEqual({ x: 28, y: 28, w: 46, h: 64 });
        expect(layout.actorBoxes["ac-vip"]).toEqual({ x: 28, y: 126, w: 61, h: 64 });
        expect(layout.actorBoxes["ac-paygate"]).toEqual({ x: 28, y: 224, w: 58, h: 64 });
        expect(layout.actorBoxes["ac-admin"]).toEqual({ x: 28, y: 322, w: 46, h: 64 });
    });

    it("starts boundaries at 28 + actor column width + 104 and grids members in 2 columns (gap 28 / 26)", () => {
        // actorColW = 61 → contentStartX = 193; grid x = 193 + 24 = 217; cols at 217 and 357
        expect(layout.ucBoxes["uc-browse"]).toEqual({ x: 217, y: 82, w: 112, h: 46 });
        expect(layout.ucBoxes["uc-order"]).toEqual({ x: 357, y: 82, w: 112, h: 46 });
        expect(layout.ucBoxes["uc-pay"]).toEqual({ x: 217, y: 154, w: 112, h: 46 });
        expect(layout.ucBoxes["uc-ship"]).toEqual({ x: 357, y: 154, w: 112, h: 46 });
        expect(layout.ucBoxes["uc-cancel"]).toEqual({ x: 217, y: 226, w: 112, h: 46 });
        expect(layout.ucBoxes["uc-query"]).toEqual({ x: 357, y: 226, w: 112, h: 46 });
        expect(layout.ucBoxes["uc-refund"]).toEqual({ x: 217, y: 298, w: 112, h: 46 });
        expect(layout.ucBoxes["uc-manage"]).toEqual({ x: 357, y: 298, w: 112, h: 46 });
    });

    it("sizes the boundary box from its members union + padding + title band", () => {
        // union x 217..469 (w 252), y 82..344 (h 262); box = union + left/right/bottom 24 + top tab 34+20
        // width = max(220, 252 + 48 = 300, title 104) = 300
        expect(layout.boundaryBoxes["sb-shop"]).toEqual({ x: 193, y: 28, w: 300, h: 340 });
    });

    it("computes the page size = shapes union + 28 margin (min 380×240), no shift here", () => {
        expect(layout.shift).toEqual({ x: 0, y: 0 });
        expect(layout.width).toBe(521); // boundary right 193+300=493 → +28
        expect(layout.height).toBe(414); // 386 (actor column bottom 322+64) + 28
    });

    it("routes straight edges clipped at the actor box / use case ellipse and places label plates at the midpoint", () => {
        // association ac-customer (center 51,60) → uc-browse (center 273,105)
        const assoc = layout.edgeGeo["ur-c-browse"];
        expect(assoc.kind).toBe("ASSOCIATION");
        expect(assoc.label).toBeNull();
        expect(assoc.pts[0]).toEqual(ucClipRect(51, 60, 46, 64, 273, 105));
        const browseCenter = { x: 273, y: 105 };
        const end = ucClipEllipse(browseCenter.x, browseCenter.y, 56, 23, assoc.pts[0].x, assoc.pts[0].y);
        expectNear(assoc.pts[1].x, end.x);
        expectNear(assoc.pts[1].y, end.y);

        // include «include»: label plate w = ceil(text at 11px) + 12, h = 16, centered on the midpoint
        const inc = layout.edgeGeo["ur-order-ship"];
        expect(inc.kind).toBe("INCLUDE");
        expect(inc.label?.text).toBe("«include»");
        expect(inc.label?.w).toBe(Math.ceil(tw("«include»", 11)) + 12);
        expect(inc.label?.h).toBe(16);
        expectNear(inc.label!.x + inc.label!.w / 2, (inc.pts[0].x + inc.pts[1].x) / 2);
        expectNear(inc.label!.y + inc.label!.h / 2, (inc.pts[0].y + inc.pts[1].y) / 2);

        const ext = layout.edgeGeo["ur-cancel-order"];
        expect(ext.kind).toBe("EXTEND");
        expect(ext.label?.text).toBe("«extend»");
        expect(ext.label?.w).toBe(Math.ceil(tw("«extend»", 11)) + 12);

        // generalization actor → actor: no label; endpoints clipped on the two actor boxes
        const gen = layout.edgeGeo["ur-vip-gen"];
        expect(gen.kind).toBe("GENERALIZATION");
        expect(gen.label).toBeNull();
        expect(gen.pts[0]).toEqual(ucClipRect(58.5, 158, 61, 64, 51, 60));
        expect(gen.pts[1]).toEqual(ucClipRect(51, 60, 46, 64, 58.5, 158));
    });

    it("keeps every shape inside the page", () => {
        const boxes = [...Object.values(layout.actorBoxes), ...Object.values(layout.ucBoxes), ...Object.values(layout.boundaryBoxes)];
        for (const box of boxes) {
            expect(box.x).toBeGreaterThanOrEqual(0);
            expect(box.y).toBeGreaterThanOrEqual(0);
            expect(box.x + box.w).toBeLessThanOrEqual(layout.width);
            expect(box.y + box.h).toBeLessThanOrEqual(layout.height);
        }
    });
});

describe("computeUseCaseLayout — boundaries, unassigned and manual overrides (§20.5.1)", () => {
    it("handles an empty diagram with the minimum page 380×240", () => {
        const layout = computeUseCaseLayout(createEmptyUseCase());
        expect(layout.width).toBe(380);
        expect(layout.height).toBe(240);
        expect(layout.actorBoxes).toEqual({});
        expect(layout.boundaryBoxes).toEqual({});
        expect(layout.ucBoxes).toEqual({});
        expect(layout.edgeGeo).toEqual({});
        expect(computeUseCaseLayout(undefined).width).toBe(380);
    });

    it("sizes empty boundaries 220×84, places boundaries in a row with gap 44, single-member grid is 1 column", () => {
        const uc: UseCaseDiagram = {
            actors: [],
            boundaries: [
                { id: "sb-1", name: "空边界" },
                { id: "sb-2", name: "单用例边界" },
                { id: "sb-3", name: "空2" }
            ],
            useCases: [{ id: "uc-1", name: "下单", boundaryId: "sb-2" }],
            relations: []
        };
        const layout = computeUseCaseLayout(uc);
        // no actors → contentStartX = 28
        expect(layout.boundaryBoxes["sb-1"]).toEqual({ x: 28, y: 28, w: 220, h: 84 });
        // second boundary: x = 28 + 220 + 44 = 292; 1 member → grid 1 col at x 292+24=316, y 28+54=82
        expect(layout.ucBoxes["uc-1"]).toEqual({ x: 316, y: 82, w: 112, h: 46 });
        // box = member union (316..428, 82..128) + pad → x 292, y 28, w max(220,112+48=160) = 220, h 46+34+20+24=124
        expect(layout.boundaryBoxes["sb-2"]).toEqual({ x: 292, y: 28, w: 220, h: 124 });
        expect(layout.boundaryBoxes["sb-3"]).toEqual({ x: 292 + 220 + 44, y: 28, w: 220, h: 84 });
        // page: max right = 556+220=776, max bottom = 152 → width 804, height max(240,152+28=180)=240
        expect(layout.width).toBe(804);
        expect(layout.height).toBe(240);
    });

    it("widens a boundary for a long title without truncation", () => {
        const uc: UseCaseDiagram = {
            actors: [],
            boundaries: [{ id: "sb-1", name: "这是一个非常非常非常长的系统边界标题需要加宽" }],
            useCases: [{ id: "uc-1", name: "A", boundaryId: "sb-1" }],
            relations: []
        };
        const layout = computeUseCaseLayout(uc);
        const titleW = ucBoundaryTitleWidth(uc.boundaries[0].name);
        expect(titleW).toBeGreaterThan(220);
        expect(layout.boundaryBoxes["sb-1"].w).toBe(titleW);
    });

    it("places unassigned use cases below all boundaries (y = lowest bottom + 40), max 3 per row, gap 28", () => {
        const uc: UseCaseDiagram = {
            actors: [{ id: "ac-1", name: "甲" }],
            boundaries: [{ id: "sb-1", name: "系统" }],
            useCases: [
                { id: "u1", name: "A", boundaryId: "sb-1" },
                { id: "u2", name: "B", boundaryId: null },
                { id: "u3", name: "C", boundaryId: null },
                { id: "u4", name: "D", boundaryId: null },
                { id: "u5", name: "E", boundaryId: null }
            ],
            relations: []
        };
        const layout = computeUseCaseLayout(uc);
        // actor w 46 → contentStartX = 28 + 46 + 104 = 178; boundary at 178; member grid x=202, y=82;
        // boundary box: x 178, y 28, w 220, h 124 → bottom 152 → unassigned y = 192
        expect(layout.boundaryBoxes["sb-1"]).toEqual({ x: 178, y: 28, w: 220, h: 124 });
        expect(layout.ucBoxes["u2"]).toEqual({ x: 178, y: 192, w: 112, h: 46 });
        expect(layout.ucBoxes["u3"]).toEqual({ x: 178 + 112 + 28, y: 192, w: 112, h: 46 });
        expect(layout.ucBoxes["u4"]).toEqual({ x: 178 + 2 * (112 + 28), y: 192, w: 112, h: 46 });
        // 4th → wraps to next row (y + 46 + 26 = 264)
        expect(layout.ucBoxes["u5"]).toEqual({ x: 178, y: 264, w: 112, h: 46 });
    });

    it("places unassigned use cases at the right of the actor column when there are no boundaries", () => {
        const uc: UseCaseDiagram = {
            actors: [{ id: "ac-1", name: "甲" }],
            boundaries: [],
            useCases: [{ id: "u1", name: "A", boundaryId: null }],
            relations: []
        };
        const layout = computeUseCaseLayout(uc);
        expect(layout.ucBoxes["u1"]).toEqual({ x: 178, y: 28, w: 112, h: 46 });
        expect(layout.height).toBe(240);
    });

    it("uses manual overrides as world coordinates and recomputes boundary boxes from member positions", () => {
        const uc = createUseCaseSample();
        uc.layout = { useCases: { "uc-order": { x: 600, y: 500 } } };
        const layout = computeUseCaseLayout(uc);
        expect(layout.ucBoxes["uc-order"]).toEqual({ x: 600, y: 500, w: 112, h: 46 });
        // boundary union grows to include (600..712, 500..546): x 193, y 28, right 712 → w = (712-217)+48 = 543, bottom 546 → h 542
        expect(layout.boundaryBoxes["sb-shop"]).toEqual({ x: 193, y: 28, w: 543, h: 542 });
        // page: boundary right 193+543=736 → width 764; maxBottom = max(386, 570) = 570 → height 598
        expect(layout.width).toBe(764);
        expect(layout.height).toBe(598);
    });

    it("auto actors skip the slot of a manually placed actor (manual stream vs auto stream)", () => {
        const uc: UseCaseDiagram = {
            actors: [
                { id: "a1", name: "甲" },
                { id: "a2", name: "乙" }
            ],
            boundaries: [],
            useCases: [],
            relations: []
        };
        uc.layout = { actors: { a1: { x: 300, y: 10 } } };
        const layout = computeUseCaseLayout(uc);
        // shift: minX = 28 (a2) → 0; but minY = 10 < 28 → dy = 18, applied to both boxes
        expect(layout.shift).toEqual({ x: 0, y: 18 });
        expect(layout.actorBoxes["a1"]).toEqual({ x: 300, y: 28, w: 46, h: 64 });
        expect(layout.actorBoxes["a2"]).toEqual({ x: 28, y: 46, w: 46, h: 64 });
    });

    it("shifts the whole diagram when manual overrides produce negative coordinates", () => {
        const uc: UseCaseDiagram = {
            actors: [{ id: "a1", name: "甲" }],
            boundaries: [],
            useCases: [],
            relations: []
        };
        uc.layout = { actors: { a1: { x: -50, y: -30 } } };
        const layout = computeUseCaseLayout(uc);
        // raw box (-50,-30,46,64) → shift +78 / +58 so min = 28
        expect(layout.shift).toEqual({ x: 78, y: 58 });
        expect(layout.actorBoxes["a1"]).toEqual({ x: 28, y: 28, w: 46, h: 64 });
        // page = box (28..74, 28..92) + 28 → max(380, 102) × max(240, 120)
        expect(layout.width).toBe(380);
        expect(layout.height).toBe(240);
    });

    it("supports a live drag override without mutating the model", () => {
        const uc = createUseCaseSample();
        const before = JSON.stringify(uc);
        const layout = computeUseCaseLayout(uc, { live: { type: "actor", id: "ac-customer", x: 40, y: 500 } });
        expect(layout.actorBoxes["ac-customer"]).toMatchObject({ x: 40, y: 500 });
        expect(layout.height).toBeGreaterThanOrEqual(500 + 64 + 28);
        expect(JSON.stringify(uc)).toBe(before);
    });

    it("draws association label text only when trimmed non-empty; include / extend ignore label", () => {
        const uc: UseCaseDiagram = {
            actors: [{ id: "a", name: "甲" }],
            boundaries: [],
            useCases: [{ id: "u", name: "U", boundaryId: null }],
            relations: [
                { id: "r1", kind: "ASSOCIATION", fromId: "a", toId: "u", label: "  发起 " },
                { id: "r2", kind: "ASSOCIATION", fromId: "a", toId: "u", label: "   " }
            ]
        };
        // second association is a duplicate in normalize, but the layout is a pure function over its input
        const layout = computeUseCaseLayout(uc);
        expect(layout.edgeGeo["r1"].label?.text).toBe("发起");
        expect(layout.edgeGeo["r1"].label?.w).toBe(Math.ceil(tw("发起", 11)) + 12);
        expect(layout.edgeGeo["r2"].label).toBeNull();
    });
});

describe("computeUseCaseLayout — manual boundary overrides (v1.12 §21.5, AC-303)", () => {
    it("floats a manual boundary at its override origin with members anchored to the origin; auto boundaries skip it (cursor unchanged)", () => {
        const uc: UseCaseDiagram = {
            actors: [],
            boundaries: [
                { id: "sb-1", name: "自动一" },
                { id: "sb-2", name: "手动边界" },
                { id: "sb-3", name: "自动二" }
            ],
            useCases: [
                { id: "u1", name: "A", boundaryId: "sb-1" },
                { id: "u2", name: "B", boundaryId: "sb-3" },
                { id: "u3", name: "C", boundaryId: null }
            ],
            relations: [],
            layout: { boundaries: { "sb-2": { x: 600, y: 40, w: 500, h: 200 } } }
        };
        const layout = computeUseCaseLayout(uc);
        // sb-1 auto at contentStartX 28: member grid (52,82) → box (28,28,220,124); cursor → 28+220+44 = 292
        expect(layout.boundaryBoxes["sb-1"]).toEqual({ x: 28, y: 28, w: 220, h: 124 });
        expect(layout.ucBoxes["u1"]).toEqual({ x: 52, y: 82, w: 112, h: 46 });
        // sb-2 manual at (600,40), empty, title-aware width max(220, title 4×12+32=80, ov.w 500) = 500; height max(84, 200) = 200
        expect(layout.boundaryBoxes["sb-2"]).toEqual({ x: 600, y: 40, w: 500, h: 200 });
        // sb-3 auto continues the auto cursor at 292 (manual boundary does not occupy the auto row)
        expect(layout.boundaryBoxes["sb-3"]).toEqual({ x: 292, y: 28, w: 220, h: 124 });
        expect(layout.ucBoxes["u2"]).toEqual({ x: 316, y: 82, w: 112, h: 46 });
        // unassigned row starts below ALL boundaries (maxBottom = max(152, 40+200=240, 152) = 240) + 40
        expect(layout.ucBoxes["u3"]).toEqual({ x: 28, y: 280, w: 112, h: 46 });
        // page: right edge 600+500=1100 → width 1128; bottom = 280+46=326 → height 354
        expect(layout.width).toBe(1128);
        expect(layout.height).toBe(354);
        expect(layout.shift).toEqual({ x: 0, y: 0 });
    });

    it("effective size = max(natural size, manual w/h, member hull + padding): manual w/h grows the frame, natural size wins when larger", () => {
        const bigger = createUseCaseSample();
        bigger.layout = { boundaries: { "sb-shop": { x: 28, y: 28, w: 500, h: 100 } } };
        const lb = computeUseCaseLayout(bigger);
        // natural 300×340; bw = max(300, 500, 252+24=276) = 500; bh = max(340, 100, 262+24=286) = 340
        expect(lb.boundaryBoxes["sb-shop"]).toEqual({ x: 28, y: 28, w: 500, h: 340 });
        // members are re-anchored to the manual origin + padding (24; tab 34 + 20)
        expect(lb.ucBoxes["uc-browse"]).toEqual({ x: 52, y: 82, w: 112, h: 46 });
        expect(lb.ucBoxes["uc-order"]).toEqual({ x: 192, y: 82, w: 112, h: 46 });
        expect(lb.ucBoxes["uc-manage"]).toEqual({ x: 192, y: 298, w: 112, h: 46 });

        // manual member outside the grid enlarges the hull → boundary grows from the origin (maxX − originX + 24)
        const outside = createUseCaseSample();
        outside.layout = {
            boundaries: { "sb-shop": { x: 28, y: 28 } },
            useCases: { "uc-order": { x: 600, y: 500 } }
        };
        const lo = computeUseCaseLayout(outside);
        // members: grid at 52/192, y 82..344; uc-order manual at (600,500,112,46) → union 52..712 × 82..546
        expect(lo.ucBoxes["uc-order"]).toEqual({ x: 600, y: 500, w: 112, h: 46 });
        // natW = max(220, (712−52)+48 = 708, 104) = 708; natH = max(84, (546−82)+78 = 542) = 542
        // bw = max(708, 0, 712−28+24 = 708) = 708; bh = max(542, 0, 546−28+24 = 542) = 542
        expect(lo.boundaryBoxes["sb-shop"]).toEqual({ x: 28, y: 28, w: 708, h: 542 });
    });

    it("empty boundaries are title-aware (width = max(220, title width + 32)); manual w/h grow the empty frame", () => {
        const longTitle = "这是一个非常非常非常长的系统边界标题需要加宽";
        const uc: UseCaseDiagram = {
            actors: [],
            boundaries: [
                { id: "short", name: "短" },
                { id: "long", name: longTitle },
                { id: "longManual", name: longTitle }
            ],
            useCases: [],
            relations: [],
            layout: { boundaries: { longManual: { x: 400, y: 200, w: 500, h: 120 } } }
        };
        const layout = computeUseCaseLayout(uc);
        const titleW = ucBoundaryTitleWidth(longTitle);
        expect(titleW).toBe(264 + 32);
        expect(layout.boundaryBoxes["short"]).toEqual({ x: 28, y: 28, w: 220, h: 84 });
        // auto cursor: short (220) + gap 44 → 292; long takes titleW=296 → next cursor 292+296+44=632? manual skipped
        expect(layout.boundaryBoxes["long"]).toEqual({ x: 292, y: 28, w: titleW, h: 84 });
        // manual empty: bw = max(220, titleW 296, ov.w 500) = 500; bh = max(84, ov.h 120) = 120
        expect(layout.boundaryBoxes["longManual"]).toEqual({ x: 400, y: 200, w: 500, h: 120 });
    });

    it("shifts the whole diagram when a manual boundary has negative raw coordinates", () => {
        const uc: UseCaseDiagram = {
            actors: [],
            boundaries: [
                { id: "sb-1", name: "自动" },
                { id: "sb-2", name: "手动" }
            ],
            useCases: [
                { id: "u1", name: "A", boundaryId: "sb-1" },
                { id: "u2", name: "B", boundaryId: null }
            ],
            relations: [],
            layout: { boundaries: { "sb-2": { x: -100, y: -50 } } }
        };
        const layout = computeUseCaseLayout(uc);
        // raw: sb-1 (28,28,220,124); sb-2 (-100,-50,220,84); unassigned u2 at y = max(152, 34)+40 = 192 → (28,192)
        // minX = -100 → dx = 128; minY = -50 → dy = 78
        expect(layout.shift).toEqual({ x: 128, y: 78 });
        expect(layout.boundaryBoxes["sb-1"]).toEqual({ x: 156, y: 106, w: 220, h: 124 });
        expect(layout.boundaryBoxes["sb-2"]).toEqual({ x: 28, y: 28, w: 220, h: 84 });
        expect(layout.ucBoxes["u1"]).toEqual({ x: 180, y: 160, w: 112, h: 46 });
        expect(layout.ucBoxes["u2"]).toEqual({ x: 156, y: 270, w: 112, h: 46 });
    });

    it("supports a live boundary drag/resize override without mutating the model (w/h fall back to the stored override)", () => {
        const uc = createUseCaseSample();
        uc.layout = { boundaries: { "sb-shop": { x: 600, y: 100, w: 450, h: 380 } } };
        const before = JSON.stringify(uc);
        // drag only (no w/h in live) keeps the stored 450×380
        const dragged = computeUseCaseLayout(uc, { live: { type: "boundary", id: "sb-shop", x: 40, y: 50 } });
        expect(dragged.boundaryBoxes["sb-shop"]).toEqual({ x: 40, y: 50, w: 450, h: 380 });
        expect(dragged.ucBoxes["uc-browse"]).toEqual({ x: 64, y: 104, w: 112, h: 46 });
        // resize live overrides w/h
        const resized = computeUseCaseLayout(uc, { live: { type: "boundary", id: "sb-shop", x: 40, y: 50, w: 520, h: 420 } });
        expect(resized.boundaryBoxes["sb-shop"]).toEqual({ x: 40, y: 50, w: 520, h: 420 });
        // natural size still wins over a too-small live size
        const clamped = computeUseCaseLayout(uc, { live: { type: "boundary", id: "sb-shop", x: 40, y: 50, w: 100, h: 100 } });
        expect(clamped.boundaryBoxes["sb-shop"]).toEqual({ x: 40, y: 50, w: 300, h: 340 });
        expect(JSON.stringify(uc)).toBe(before);
    });

    it("ucBoundaryNaturalSize: empty is title-aware max(220, title+32)×84; membered = hull + padding + title band", () => {
        const sample = createUseCaseSample();
        const layout = computeUseCaseLayout(sample);
        expect(ucBoundaryNaturalSize(sample, layout, "sb-shop")).toEqual({ w: 300, h: 340 });

        const longTitle = "这是一个非常非常非常长的系统边界标题需要加宽";
        const empty: UseCaseDiagram = {
            actors: [],
            boundaries: [
                { id: "short", name: "短" },
                { id: "long", name: longTitle }
            ],
            useCases: [],
            relations: []
        };
        const el = computeUseCaseLayout(empty);
        expect(ucBoundaryNaturalSize(empty, el, "short")).toEqual({ w: 220, h: 84 });
        expect(ucBoundaryNaturalSize(empty, el, "long")).toEqual({ w: ucBoundaryTitleWidth(longTitle), h: 84 });
        expect(ucBoundaryNaturalSize(empty, el, "ghost")).toEqual({ w: UC_GEOM.BND_MIN_W, h: UC_GEOM.BND_MIN_H });
        // a manual member far outside is part of the natural hull (resize lower bound)
        const outside = createUseCaseSample();
        outside.layout = { boundaries: { "sb-shop": { x: 28, y: 28 } }, useCases: { "uc-order": { x: 600, y: 500 } } };
        const lo = computeUseCaseLayout(outside);
        expect(ucBoundaryNaturalSize(outside, lo, "sb-shop")).toEqual({ w: 708, h: 542 });
    });
});
