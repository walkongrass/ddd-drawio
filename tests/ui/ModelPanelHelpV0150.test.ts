import { fireEvent } from "@testing-library/svelte";
import { describe, expect, it } from "vitest";
import { createSampleModel } from "@/model/uml/sample";
import { byTestId, enMessages, mountPanel, queryByTestId, zhMessages } from "./helpers";

// ---------------------------------------------------------------------------
// 0.15.0 D5 (task #170): help dialog v0.15.0 lifeline extension / marquee /
// message-line drag section (spec v1.20 §28.9 + v1.21 §28.13 E, AC-549).
// Pins the 4 new keys (heading + 2 items + footer), their position after the
// v0.14.0 section / helpFoot12, the helpOut2 sentence "a lifeline can be
// extended downwards (an extra amount relative to the content bottom)", the
// §28.13 copy points folded into helpV14L_2, and that the history sections
// stay untouched — zh and en.
// ---------------------------------------------------------------------------

async function openHelp(lang: "zh_CN" | "en_US" = "zh_CN"): Promise<{ container: HTMLElement }> {
    const { container } = await mountPanel({ model: createSampleModel(), lang });
    await fireEvent.click(container.querySelector("#uml-btn-help") as HTMLElement);
    expect(queryByTestId(container, "help-dialog")).not.toBeNull();
    return { container };
}

describe("help dialog v0.15.0 lifeline extension + marquee + message drag section (AC-549)", () => {
    it("zh: heading + 2 items + helpFoot13 after the v0.14.0 section; history entries stay; helpOut2 gains the lifeline-extension sentence", async () => {
        const { container } = await openHelp("zh_CN");
        const text = byTestId(container, "help-dialog").textContent ?? "";
        expect(text).toContain(zhMessages.helpH5V14L);
        expect(zhMessages.helpH5V14L).toContain("v0.15.0");
        expect(zhMessages.helpH5V14L).toContain("生命线拉长");
        expect(zhMessages.helpH5V14L).toContain("框选");
        for (const key of ["helpV14L_1", "helpV14L_2"] as const) {
            expect(text, key).toContain(zhMessages[key]);
        }
        expect(text).toContain(zhMessages.helpFoot13);
        // §28.9 ①: lifeline extension via the round end cap (down only, 0 = content bottom, max 4000),
        // the right-panel field, saved + exported, old versions drop the extension.
        expect(zhMessages.helpV14L_1).toContain("圆形端帽");
        expect(zhMessages.helpV14L_1).toContain("只向下");
        expect(zhMessages.helpV14L_1).toContain("最小 0 = 内容底");
        expect(zhMessages.helpV14L_1).toContain("上限 4000");
        expect(zhMessages.helpV14L_1).toContain("生命线延长量（px）");
        expect(zhMessages.helpV14L_1).toContain("导出同步");
        // §28.9 ②: marquee in all three diagrams — leaf nodes intersect, containers fully enclosed,
        // relations never take part, Shift + blank drag adds, < 5px release clears, class / use case
        // group drag / batch delete, sequence only highlight + Esc, not in the undo stack.
        expect(zhMessages.helpV14L_2).toContain("三图鼠标框选");
        expect(zhMessages.helpV14L_2).toContain("相交即选");
        expect(zhMessages.helpV14L_2).toContain("完全框住");
        expect(zhMessages.helpV14L_2).toContain("连线不参与");
        expect(zhMessages.helpV14L_2).toContain("Shift + 空白拖 = 并入加选");
        expect(zhMessages.helpV14L_2).toContain("空白按下 < 5px 松手才清空选择");
        expect(zhMessages.helpV14L_2).toContain("整组拖动 / Delete 批量删");
        expect(zhMessages.helpV14L_2).toContain("只做高亮 + Esc 清空");
        expect(zhMessages.helpV14L_2).toContain("不进撤销栈");
        // §28.13: message-line selection shows the row band, drag reorders with the target row band +
        // bold insertion line, one undo step, and with ≥ 2 selected a message drag still moves one object.
        expect(zhMessages.helpV14L_2).toContain("消息优先于生命线命中带");
        expect(zhMessages.helpV14L_2).toContain("整行显示浅蓝底色");
        expect(zhMessages.helpV14L_2).toContain("加粗插入线");
        expect(zhMessages.helpV14L_2).toContain("松手一步撤销");
        expect(zhMessages.helpV14L_2).toContain("多选 ≥ 2 时拖消息仍是单对象换行");
        // helpFoot13 names both frozen specs (v1.20 §28 + v1.21 §28.13) and Demo v23 / v24
        expect(zhMessages.helpFoot13).toBe(
            "0.15.0 新增口径：规格 v1.20 正式版 §28（时序图生命线拉长 · 三图鼠标框选）+ v1.21 正式版 §28.13（时序图消息线选中并上下拖动），行为参照 Demo v23 / v24。"
        );
        // helpOut2 gains the lifeline-extension sentence (0.13.0 / 0.14.0 wording kept)
        expect(text).toContain(zhMessages.helpOut2);
        expect(zhMessages.helpOut2).toContain("生命线可向下延长（相对内容底的额外量）");
        expect(zhMessages.helpOut2).toContain("不做消息编号 / 网格吸附");
        expect(zhMessages.helpOut2).toContain("白纸只是显示层，不把白纸画进导出");
        // order: v0.15.0 heading after the v0.14.0 section and helpFoot12; helpFoot13 is the last footer
        const iV14S = text.indexOf(zhMessages.helpH5V14S);
        const iFoot12 = text.indexOf(zhMessages.helpFoot12);
        const iV14L = text.indexOf(zhMessages.helpH5V14L);
        const iItem1 = text.indexOf(zhMessages.helpV14L_1);
        const iItem2 = text.indexOf(zhMessages.helpV14L_2);
        const iFoot13 = text.indexOf(zhMessages.helpFoot13);
        expect(iV14S).toBeGreaterThan(-1);
        expect(iV14L).toBeGreaterThan(iV14S);
        expect(iV14L).toBeGreaterThan(iFoot12);
        expect(iItem1).toBeGreaterThan(iV14L);
        expect(iItem2).toBeGreaterThan(iItem1);
        expect(iFoot13).toBeGreaterThan(iItem2);
        // history entries keep their original text
        expect(text).toContain(zhMessages.helpV13S_1);
        expect(text).toContain(zhMessages.helpV12S_2);
        expect(text).toContain(zhMessages.helpV14S_1);
        await fireEvent.keyDown(window, { key: "Escape" });
        expect(queryByTestId(container, "help-dialog")).toBeNull();
    });

    it("en: the same section in English", async () => {
        const { container } = await openHelp("en_US");
        const text = byTestId(container, "help-dialog").textContent ?? "";
        expect(text).toContain(enMessages.helpH5V14L);
        expect(enMessages.helpH5V14L).toContain("v0.15.0");
        for (const key of ["helpV14L_1", "helpV14L_2"] as const) {
            expect(text, key).toContain(enMessages[key]);
        }
        expect(text).toContain(enMessages.helpFoot13);
        expect(enMessages.helpV14L_1).toContain("round cap");
        expect(enMessages.helpV14L_1).toContain("downwards only");
        expect(enMessages.helpV14L_1).toContain("maximum 4000");
        expect(enMessages.helpV14L_1).toContain("Lifeline extension (px)");
        expect(enMessages.helpV14L_2).toContain("Marquee selection in all three diagrams");
        expect(enMessages.helpV14L_2).toContain("relations never take part");
        expect(enMessages.helpV14L_2).toContain("Shift + drag on blank adds to the selection");
        expect(enMessages.helpV14L_2).toContain("Sequence message-line selection and drag");
        expect(enMessages.helpV14L_2).toContain("bold insertion line");
        expect(enMessages.helpFoot13).toBe(
            "0.15.0: spec v1.20 §28 (sequence lifeline extension · marquee selection in all three diagrams) + v1.21 §28.13 (sequence message-line select and drag), behaviour reference Demo v23 / v24."
        );
        expect(text).toContain(enMessages.helpOut2);
        expect(enMessages.helpOut2).toContain("A lifeline can be extended downwards (an extra amount relative to the content bottom)");
        expect(enMessages.helpOut2).toContain("The white paper is a display layer only and is not drawn into the export");
        expect(enMessages.helpOut2).not.toContain("free canvas dragging");
        const iV14S = text.indexOf(enMessages.helpH5V14S);
        const iV14L = text.indexOf(enMessages.helpH5V14L);
        const iFoot13 = text.indexOf(enMessages.helpFoot13);
        expect(iV14L).toBeGreaterThan(iV14S);
        expect(iFoot13).toBeGreaterThan(iV14L);
    });
});
