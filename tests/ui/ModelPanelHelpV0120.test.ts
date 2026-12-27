import { fireEvent } from "@testing-library/svelte";
import { describe, expect, it } from "vitest";
import { createSampleModel } from "@/model/uml/sample";
import { byTestId, enMessages, mountPanel, queryByTestId, zhMessages } from "./helpers";

// ---------------------------------------------------------------------------
// 0.12.0 D3 (task #145): help dialog v0.12.0 section (spec v1.17 §25.8, AC-460)
// ---------------------------------------------------------------------------

async function openHelp(lang: "zh_CN" | "en_US" = "zh_CN"): Promise<{ container: HTMLElement }> {
    const { container } = await mountPanel({ model: createSampleModel(), lang });
    await fireEvent.click(container.querySelector("#uml-btn-help") as HTMLElement);
    expect(queryByTestId(container, "help-dialog")).not.toBeNull();
    return { container };
}

describe("help dialog v0.12.0 sequence section (AC-460)", () => {
    it("zh: new v0.12.0 section (heading + 6 items), updated helpOut2 and footer; history entries stay", async () => {
        const { container } = await openHelp("zh_CN");
        const text = byTestId(container, "help-dialog").textContent ?? "";
        expect(text).toContain("v0.12.0 时序图（与类图、用例图并列）");
        for (const key of ["helpV12S_1", "helpV12S_2", "helpV12S_3", "helpV12S_4", "helpV12S_5", "helpV12S_6"] as const) {
            expect(text, key).toContain(zhMessages[key]);
        }
        expect(text).toContain(zhMessages.helpFoot10);
        // helpOut2 carries the 0.13.0 wording (no combined fragments / pixel coordinates / numbering)
        expect(text).toContain(zhMessages.helpOut2);
        expect(text).toContain("时序图不做组合片段（alt / opt / loop）、不做像素级手工坐标 / 任意折线、不做消息编号 / 网格吸附");
        // history entries keep their original text
        expect(text).toContain("v0.11.0 撤销 / 重做、调整限界上下文大小内部不动与「限界上下文」称呼");
        expect(text).toContain(zhMessages.helpV11_1);
        expect(text).toContain("兼容提示：时序图仅 0.12.0 及以上识别");
        // order: v0.12.0 heading after the v0.11.0 heading; its foot is the last footer
        const iV11 = text.indexOf("v0.11.0 撤销 / 重做、调整限界上下文大小内部不动与「限界上下文」称呼");
        const iV12 = text.indexOf("v0.12.0 时序图（与类图、用例图并列）");
        const iFoot9 = text.indexOf(zhMessages.helpFoot9);
        const iFoot10 = text.indexOf(zhMessages.helpFoot10);
        expect(iV11).toBeGreaterThan(-1);
        expect(iV12).toBeGreaterThan(iV11);
        expect(iFoot10).toBeGreaterThan(iFoot9);
        expect(iFoot10).toBeGreaterThan(iV12);
        await fireEvent.keyDown(window, { key: "Escape" });
        expect(queryByTestId(container, "help-dialog")).toBeNull();
    });

    it("en: the same section in English", async () => {
        const { container } = await openHelp("en_US");
        const text = byTestId(container, "help-dialog").textContent ?? "";
        expect(text).toContain("v0.12.0 sequence diagram (alongside class and use case diagrams)");
        for (const key of ["helpV12S_1", "helpV12S_2", "helpV12S_3", "helpV12S_4", "helpV12S_5", "helpV12S_6"] as const) {
            expect(text, key).toContain(enMessages[key]);
        }
        expect(text).toContain(enMessages.helpFoot10);
        expect(text).toContain(enMessages.helpOut2);
    });
});
