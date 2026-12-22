import { afterEach, describe, expect, it } from "vitest";
import { createSampleModel } from "@/model/uml/sample";
import type { Model } from "@/model/uml/types";
import { appendAvoidSuffix, avoidMovedList, avoidNamesText, avoidSuffixText, avoidToastText, AVOID_LOAD_TOAST_DELAY_MS, AVOID_LOAD_TOAST_MS, type AvoidCommit } from "@/ui/avoid";
import { useEn, useZh } from "./helpers";

afterEach(() => {
    useZh();
});

describe("load-avoidance toast timing (§17.9, 0.5.0 F7)", () => {
    it("keeps the short 120ms deferral but shows the startup load-avoid toast long enough to be seen during boot", () => {
        expect(AVOID_LOAD_TOAST_DELAY_MS).toBe(120);
        // The restored-tab path shows this one-shot notice while SiYuan is still booting: it must stay
        // up clearly longer than the regular action feedback (2.6–3.6s) — see AC-184e / F7.
        expect(AVOID_LOAD_TOAST_MS).toBe(8000);
        expect(AVOID_LOAD_TOAST_MS).toBeGreaterThan(3600);
    });
});

function tinyModel(): Model {
    return {
        name: "小模型",
        packages: [
            { id: "p1", parentId: null, name: "订单限界上下文" },
            { id: "p2", parentId: null, name: "  " }
        ],
        classifiers: [
            { id: "n1", kind: "class", packageId: "p1", name: "订单 Order", abstract: false, attributes: [], methods: [] },
            { id: "n2", kind: "class", packageId: "p1", name: "", abstract: false, attributes: [], methods: [] },
            { id: "n3", kind: "interface", packageId: "p1", name: "  ", abstract: false, attributes: [], methods: [] }
        ],
        relations: []
    };
}

describe("avoid toast helpers (spec v1.8 §17.10 / §17.13)", () => {
    it("zh: formats moved names with 「」, bounded context suffix 限界上下文, dedupes by key and keeps the move order", () => {
        useZh();
        const model = createSampleModel();
        const moved = ["node:n-order-item", "pkg:pkg-product", "node:n-order-item", "pkg:pkg-pay", "pkg:pkg-product"];
        expect(avoidMovedList(model, moved)).toEqual(["「订单行 OrderItem」", "「商品」限界上下文", "「支付」限界上下文"]);
        expect(avoidNamesText(model, moved)).toBe("「订单行 OrderItem」、「商品」限界上下文、「支付」限界上下文");
        expect(avoidSuffixText(model, moved)).toBe("；已自动避让重叠：「订单行 OrderItem」、「商品」限界上下文、「支付」限界上下文 移到最近空位");
        expect(avoidToastText(model, moved)).toBe(
            "已自动避让重叠：「订单行 OrderItem」、「商品」限界上下文、「支付」限界上下文 移到最近空位（位置已保存、导出同步；「重置布局」可恢复自动布局）"
        );
    });

    it("zh: unnamed nodes use 未命名类 / 未命名接口 and unnamed bounded contexts use 未命名限界上下文", () => {
        useZh();
        const model = tinyModel();
        expect(avoidMovedList(model, ["node:n2", "node:n3", "pkg:p2"])).toEqual(["「未命名类」", "「未命名接口」", "「未命名限界上下文」限界上下文"]);
    });

    it("en: formats names with “”, bounded context prefix, comma separator and the en suffix / toast templates", () => {
        useEn();
        const model = createSampleModel();
        const moved = ["node:n-order-item", "pkg:pkg-product", "pkg:pkg-pay"];
        expect(avoidMovedList(model, moved)).toEqual(["“订单行 OrderItem”", "bounded context “商品”", "bounded context “支付”"]);
        expect(avoidNamesText(model, moved)).toBe("“订单行 OrderItem”, bounded context “商品”, bounded context “支付”");
        expect(avoidSuffixText(model, moved)).toBe(
            "; auto-avoided overlap: “订单行 OrderItem”, bounded context “商品”, bounded context “支付” moved to the nearest free spot"
        );
        expect(avoidToastText(model, moved)).toBe(
            'Auto-avoided overlap: “订单行 OrderItem”, bounded context “商品”, bounded context “支付” moved to the nearest free spot (saved and exported; "Reset layout" restores automatic layout)'
        );
    });

    it("returns empty strings for an empty moved list and ignores unknown keys", () => {
        useZh();
        const model = createSampleModel();
        expect(avoidMovedList(model, [])).toEqual([]);
        expect(avoidSuffixText(model, [])).toBe("");
        expect(avoidMovedList(model, ["node:missing", "pkg:missing", "bad-key"])).toEqual([]);
        expect(avoidSuffixText(model, ["node:missing"])).toBe("");
    });

    it("appendAvoidSuffix inserts the suffix before the trailing zh / en closing parenthesis", () => {
        expect(appendAvoidSuffix("已移动「订单 Order」（位置已保存、导出同步；「重置布局」可恢复自动布局）", "；已自动避让重叠：「订单行 OrderItem」 移到最近空位")).toBe(
            "已移动「订单 Order」（位置已保存、导出同步；「重置布局」可恢复自动布局；已自动避让重叠：「订单行 OrderItem」 移到最近空位）"
        );
        expect(appendAvoidSuffix("已将「订单行 OrderItem」移入「订单」限界上下文（停在落点，位置已保存）", "；已自动避让重叠：「订单 Order」 移到最近空位")).toBe(
            "已将「订单行 OrderItem」移入「订单」限界上下文（停在落点，位置已保存；已自动避让重叠：「订单 Order」 移到最近空位）"
        );
        expect(appendAvoidSuffix("Resized “订单 Order” (300 × 156, export in sync; “Reset layout” restores)", "; auto-avoided overlap: “X” moved to the nearest free spot")).toBe(
            "Resized “订单 Order” (300 × 156, export in sync; “Reset layout” restores; auto-avoided overlap: “X” moved to the nearest free spot)"
        );
    });

    it("appendAvoidSuffix returns the base string untouched for an empty suffix, and appends when there is no parenthesis", () => {
        const base = "已移动「订单 Order」（位置已保存、导出同步；「重置布局」可恢复自动布局）";
        expect(appendAvoidSuffix(base, "")).toBe(base);
        expect(appendAvoidSuffix("plain", "；已自动避让重叠：X 移到最近空位")).toBe("plain；已自动避让重叠：X 移到最近空位");
    });
});

describe("AvoidCommit type", () => {
    it("carries extra classifier / bounded context overrides plus the moved keys", () => {
        const commit: AvoidCommit = { classifiers: { a: { x: 1, y: 2 } }, packages: { p: { x: 3, y: 4 } }, moved: ["node:a"] };
        expect(commit.moved).toEqual(["node:a"]);
    });
});
