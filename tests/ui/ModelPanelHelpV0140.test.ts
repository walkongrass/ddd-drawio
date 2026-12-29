import { fireEvent } from "@testing-library/svelte";
import { describe, expect, it } from "vitest";
import { createSampleModel } from "@/model/uml/sample";
import { byTestId, enMessages, mountPanel, queryByTestId, zhMessages } from "./helpers";

// ---------------------------------------------------------------------------
// 0.14.0 D3 (task #161): help dialog v0.14.0 white-paper canvas fill section
// (spec v1.19 §27.9, AC-522). Pins the 4 new keys (heading + 2 items + footer),
// their position after the v0.13.0 section / helpFoot11, the helpOut2 sentence
// "white paper is a display layer only, not drawn into the export", and that
// the history sections stay untouched — zh and en.
// ---------------------------------------------------------------------------

async function openHelp(lang: "zh_CN" | "en_US" = "zh_CN"): Promise<{ container: HTMLElement }> {
    const { container } = await mountPanel({ model: createSampleModel(), lang });
    await fireEvent.click(container.querySelector("#uml-btn-help") as HTMLElement);
    expect(queryByTestId(container, "help-dialog")).not.toBeNull();
    return { container };
}

describe("help dialog v0.14.0 white-paper canvas fill section (AC-522)", () => {
    it("zh: heading + 2 items + helpFoot12 after the v0.13.0 section; history entries stay; helpOut2 gains the white-paper sentence", async () => {
        const { container } = await openHelp("zh_CN");
        const text = byTestId(container, "help-dialog").textContent ?? "";
        expect(text).toContain(zhMessages.helpH5V14S);
        expect(zhMessages.helpH5V14S).toBe("v0.14.0 用例图 / 时序图画布白纸撑满");
        for (const key of ["helpV14S_1", "helpV14S_2"] as const) {
            expect(text, key).toContain(zhMessages[key]);
        }
        expect(text).toContain(zhMessages.helpFoot12);
        // copy points from §27.9: fill in normal view + canvas fullscreen and adapt to the window,
        // content stays put and centred on the paper; overflow still scrolls; zoom 25%–400% and Fit to
        // window unchanged; class diagram untouched; export / model / layout unchanged; empty state stays.
        expect(zhMessages.helpV14S_1).toContain("普通视图与画布全屏都铺满");
        expect(zhMessages.helpV14S_1).toContain("随窗口");
        expect(zhMessages.helpV14S_1).toContain("内容保持原位并在纸内居中");
        expect(zhMessages.helpV14S_2).toContain("照旧滚动");
        expect(zhMessages.helpV14S_2).toContain("25%–400%");
        expect(zhMessages.helpV14S_2).toContain("适应窗口口径不变");
        expect(zhMessages.helpV14S_2).toContain("类图不改");
        expect(zhMessages.helpV14S_2).toContain("导出 .drawio、模型数据、布局不变");
        expect(zhMessages.helpV14S_2).toContain("空图仍是空态卡片");
        // helpOut2 gains the "white paper is a display layer only, not drawn into the export" sentence (0.13.0 wording kept)
        expect(text).toContain(zhMessages.helpOut2);
        expect(zhMessages.helpOut2).toContain("白纸只是显示层，不把白纸画进导出");
        expect(zhMessages.helpOut2).toContain("不做消息编号 / 网格吸附");
        // order: v0.14.0 heading after the v0.13.0 section and helpFoot11; helpFoot12 is the last footer
        const iV13 = text.indexOf(zhMessages.helpH5V13S);
        const iFoot11 = text.indexOf(zhMessages.helpFoot11);
        const iV14 = text.indexOf(zhMessages.helpH5V14S);
        const iItem1 = text.indexOf(zhMessages.helpV14S_1);
        const iItem2 = text.indexOf(zhMessages.helpV14S_2);
        const iFoot12 = text.indexOf(zhMessages.helpFoot12);
        expect(iV13).toBeGreaterThan(-1);
        expect(iV14).toBeGreaterThan(iV13);
        expect(iV14).toBeGreaterThan(iFoot11);
        expect(iItem1).toBeGreaterThan(iV14);
        expect(iItem2).toBeGreaterThan(iItem1);
        expect(iFoot12).toBeGreaterThan(iItem2);
        // history entries keep their original text
        expect(text).toContain(zhMessages.helpV13S_1);
        expect(text).toContain(zhMessages.helpV12S_2);
        await fireEvent.keyDown(window, { key: "Escape" });
        expect(queryByTestId(container, "help-dialog")).toBeNull();
    });

    it("en: the same section in English", async () => {
        const { container } = await openHelp("en_US");
        const text = byTestId(container, "help-dialog").textContent ?? "";
        expect(text).toContain(enMessages.helpH5V14S);
        for (const key of ["helpV14S_1", "helpV14S_2"] as const) {
            expect(text, key).toContain(enMessages[key]);
        }
        expect(text).toContain(enMessages.helpFoot12);
        expect(enMessages.helpV14S_1).toContain("normal view and canvas fullscreen");
        expect(enMessages.helpV14S_1).toContain("centred on the paper");
        expect(enMessages.helpV14S_2).toContain("still scrolls");
        expect(enMessages.helpV14S_2).toContain("25%–400%");
        expect(enMessages.helpV14S_2).toContain("class diagram is untouched");
        expect(enMessages.helpV14S_2).toContain("empty-state card");
        expect(text).toContain(enMessages.helpOut2);
        expect(enMessages.helpOut2).toContain("The white paper is a display layer only and is not drawn into the export");
        expect(enMessages.helpOut2).not.toContain("free canvas dragging");
        const iV13 = text.indexOf(enMessages.helpH5V13S);
        const iV14 = text.indexOf(enMessages.helpH5V14S);
        const iFoot12 = text.indexOf(enMessages.helpFoot12);
        expect(iV14).toBeGreaterThan(iV13);
        expect(iFoot12).toBeGreaterThan(iV14);
    });
});
