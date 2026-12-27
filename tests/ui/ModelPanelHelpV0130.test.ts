import { fireEvent } from "@testing-library/svelte";
import { describe, expect, it } from "vitest";
import { createSampleModel } from "@/model/uml/sample";
import { byTestId, enMessages, mountPanel, queryByTestId, zhMessages } from "./helpers";

// ---------------------------------------------------------------------------
// 0.13.0 D3 (task #152): help dialog v0.13.0 section (spec v1.18 §26.6.2, AC-500 / AC-501)
// The v0.13.0 section itself landed with D2; this pins its copy, its position after the
// v0.12.0 section / helpFoot10 and the compatibility wording (schemaVersion 4, no new fields,
// 0.12.0 opens the merged project with all three diagrams but no drag gestures).
// ---------------------------------------------------------------------------

async function openHelp(lang: "zh_CN" | "en_US" = "zh_CN"): Promise<{ container: HTMLElement }> {
    const { container } = await mountPanel({ model: createSampleModel(), lang });
    await fireEvent.click(container.querySelector("#uml-btn-help") as HTMLElement);
    expect(queryByTestId(container, "help-dialog")).not.toBeNull();
    return { container };
}

describe("help dialog v0.13.0 merge sample + quick sequence linking section (AC-500 / AC-501)", () => {
    it("zh: heading + 5 items + helpFoot11 after the v0.12.0 section; history entries stay; helpOut2 carries the 0.13.0 not-do list", async () => {
        const { container } = await openHelp("zh_CN");
        const text = byTestId(container, "help-dialog").textContent ?? "";
        expect(text).toContain(zhMessages.helpH5V13S);
        expect(text).toContain("v0.13.0 加载示例并入与时序图快速联线 / 布局");
        for (const key of ["helpV13S_1", "helpV13S_2", "helpV13S_3", "helpV13S_4", "helpV13S_5"] as const) {
            expect(text, key).toContain(zhMessages[key]);
        }
        expect(text).toContain(zhMessages.helpFoot11);
        // AC-501 compatibility wording in the help section
        expect(zhMessages.helpV13S_5).toContain("兼容：并入后的工程仍是 0.12.0 的既有字段");
        expect(zhMessages.helpV13S_5).toContain("0.12.0 打开可正常显示三图");
        expect(zhMessages.helpV13S_5).toContain("旧版没有拖拽能力，数据不受损");
        // helpOut2 no longer says "画布自由拖拽 / 拖拽换序"; it carries the 0.13.0 not-do list
        expect(text).toContain(zhMessages.helpOut2);
        expect(zhMessages.helpOut2).toContain("不做像素级手工坐标 / 任意折线");
        expect(zhMessages.helpOut2).toContain("不做消息编号 / 网格吸附");
        expect(zhMessages.helpOut2).not.toContain("画布自由拖拽");
        expect(zhMessages.helpOut2).not.toContain("画布拖拽换序");
        // order: v0.13.0 heading after the v0.12.0 section and helpFoot10; helpFoot11 is the last footer
        const iV12 = text.indexOf(zhMessages.helpH5V12S);
        const iFoot10 = text.indexOf(zhMessages.helpFoot10);
        const iV13 = text.indexOf(zhMessages.helpH5V13S);
        const iFoot11 = text.indexOf(zhMessages.helpFoot11);
        expect(iV12).toBeGreaterThan(-1);
        expect(iV13).toBeGreaterThan(iV12);
        expect(iV13).toBeGreaterThan(iFoot10);
        expect(iFoot11).toBeGreaterThan(iV13);
        // history entries keep their original text (v0.12.0 read-only wording untouched in history)
        expect(text).toContain(zhMessages.helpV12S_2);
        expect(text).toContain("v0.11.0 撤销 / 重做、调整限界上下文大小内部不动与「限界上下文」称呼");
        await fireEvent.keyDown(window, { key: "Escape" });
        expect(queryByTestId(container, "help-dialog")).toBeNull();
    });

    it("en: the same section in English", async () => {
        const { container } = await openHelp("en_US");
        const text = byTestId(container, "help-dialog").textContent ?? "";
        expect(text).toContain(enMessages.helpH5V13S);
        for (const key of ["helpV13S_1", "helpV13S_2", "helpV13S_3", "helpV13S_4", "helpV13S_5"] as const) {
            expect(text, key).toContain(enMessages[key]);
        }
        expect(text).toContain(enMessages.helpFoot11);
        expect(enMessages.helpV13S_5).toContain("0.12.0 opens it and shows all three diagrams");
        expect(enMessages.helpV13S_5).toContain("older versions have no drag gestures but the data stays intact");
        expect(text).toContain(enMessages.helpOut2);
        expect(enMessages.helpOut2).not.toContain("free canvas dragging");
        const iV12 = text.indexOf(enMessages.helpH5V12S);
        const iV13 = text.indexOf(enMessages.helpH5V13S);
        expect(iV13).toBeGreaterThan(iV12);
    });
});
