import { describe, expect, it } from "vitest";
import { estTextWidth, isWideChar, wrapLines, wrapMaxLines } from "@/model/drawio/textMetrics";

describe("estTextWidth", () => {
    it("counts CJK / full-width code points as one em and the rest as 0.56 em", () => {
        expect(isWideChar("中")).toBe(true);
        expect(isWideChar("，")).toBe(true);
        expect(isWideChar("Ａ")).toBe(true);
        expect(isWideChar("A")).toBe(false);
        expect(isWideChar(" ")).toBe(false);
        expect(isWideChar("Σ")).toBe(false);
        expect(estTextWidth("订单", 10)).toBe(20);
        expect(estTextWidth("Ordering", 10)).toBeCloseTo(8 * 5.6, 6);
        expect(estTextWidth("中A", 10)).toBeCloseTo(10 + 5.6, 6);
        expect(estTextWidth("", 12)).toBe(0);
    });
});

describe("wrapLines", () => {
    it("breaks CJK text per character at the width limit", () => {
        expect(wrapLines("一二三四五六", 30, 10)).toEqual(["一二三", "四五六"]);
        expect(wrapLines("订单已支付", 50, 10)).toEqual(["订单已支付"]);
        expect(wrapLines("订单已支付通知", 40, 10)).toEqual(["订单已支", "付通知"]);
    });

    it("prefers whole Latin words and hard-breaks over-long words", () => {
        const fs = 10;
        // "Order Paid ok": each char 5.6; width 60 fits "Order Paid" (56) not + " ok"
        expect(wrapLines("Order Paid ok", 60, fs)).toEqual(["Order Paid", "ok"]);
        // 7 narrow chars = 39.2px at fs 10; 8 chars = 44.8px.
        expect(wrapLines("supercalifragilistic", 40, fs)).toEqual(["superca", "lifragi", "listic"]);
        expect(wrapLines("abcdefghijklmnop", 50, 10)).toEqual(["abcdefgh", "ijklmnop"]);
        const broken = wrapLines("abcdefghijklmnop", 50, 10);
        for (const line of broken) {
            expect(estTextWidth(line, 10)).toBeLessThanOrEqual(50);
        }
    });

    it("mixed CJK and Latin keeps words together where possible", () => {
        const lines = wrapLines("订单 OrderItem 已创建", 90, 10);
        expect(lines.join("").replace(/\s/g, "")).toBe("订单OrderItem已创建");
        for (const line of lines) {
            expect(estTextWidth(line, 10)).toBeLessThanOrEqual(90 + 1e-9);
        }
    });

    it("honours explicit newlines, blank paragraphs and empty input", () => {
        expect(wrapLines("一\n二", 100, 10)).toEqual(["一", "二"]);
        expect(wrapLines("a\n\nb", 100, 10)).toEqual(["a", "", "b"]);
        expect(wrapLines("", 100, 10)).toEqual([""]);
        expect(wrapLines("   ", 100, 10)).toEqual([""]);
    });

    it("never returns a line wider than the limit (except a single oversized glyph)", () => {
        const lines = wrapLines("超级长的订单名称需要换行处理", 50, 10);
        expect(lines.join("")).toBe("超级长的订单名称需要换行处理");
        for (const line of lines) {
            expect(estTextWidth(line, 10)).toBeLessThanOrEqual(50);
        }
    });
});

describe("wrapMaxLines", () => {
    it("returns all lines when within the cap", () => {
        expect(wrapMaxLines("一二三", 30, 10, 2)).toEqual(["一二三"]);
    });

    it("ellipsizes the last kept line and keeps it within the width", () => {
        const lines = wrapMaxLines("一二三四五六七八", 30, 10, 2);
        expect(lines).toHaveLength(2);
        expect(lines[0]).toBe("一二三");
        expect(lines[1].endsWith("…")).toBe(true);
        expect(estTextWidth(lines[1], 10)).toBeLessThanOrEqual(30);
        expect(lines[1]).toBe("四五…");
    });

    it("ellipsizes long Latin text too", () => {
        const lines = wrapMaxLines("OrderPaidSuccessfullyNow", 60, 10, 2);
        expect(lines).toHaveLength(2);
        expect(lines[1].endsWith("…")).toBe(true);
        expect(estTextWidth(lines[1], 10)).toBeLessThanOrEqual(60);
    });
});
