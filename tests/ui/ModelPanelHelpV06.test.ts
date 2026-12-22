import { fireEvent } from "@testing-library/svelte";
import { describe, expect, it } from "vitest";
import { createSampleModel } from "@/model/uml/sample";
import { byTestId, enMessages, mountPanel, queryByTestId, zhMessages } from "./helpers";

// ---------------------------------------------------------------------------
// v1.9 §18.7 / §19.7 (0.6.0 F3): help dialog v0.6.0 entries + foot — AC-216 / AC-236
// ---------------------------------------------------------------------------

const ZH = {
    heading: "v0.6.0 双击连线切换关系类型与模型结构树收缩 / 展开",
    v1: zhMessages.helpV06_1,
    v2: zhMessages.helpV06_2,
    v3: zhMessages.helpV06_3,
    foot: zhMessages.helpFoot5
};

const EN = {
    heading: "v0.6.0 relation kind switching & model tree collapse / expand",
    v1: enMessages.helpV06_1,
    v2: enMessages.helpV06_2,
    v3: enMessages.helpV06_3,
    foot: enMessages.helpFoot5
};

async function openHelp(lang: "zh_CN" | "en_US" = "zh_CN"): Promise<{ container: HTMLElement }> {
    const { container } = await mountPanel({ model: createSampleModel(), lang });
    await fireEvent.click(container.querySelector("#uml-btn-help") as HTMLElement);
    expect(queryByTestId(container, "help-dialog")).not.toBeNull();
    return { container };
}

describe("help dialog v0.6.0 entries & foot (AC-216 / AC-236)", () => {
    it("zh: lists the §18 (switch relation kind) and §19 (tree collapse) entries + compatibility note + v1.9 foot, keeping old sections", async () => {
        const { container } = await openHelp("zh_CN");
        const text = byTestId(container, "help-dialog").textContent ?? "";

        expect(text).toContain(ZH.heading);
        expect(text).toContain(ZH.v1);
        expect(text).toContain(ZH.v2);
        expect(text).toContain(ZH.v3);
        // §18 key phrases.
        expect(text).toContain("双击连线切换关系类型");
        expect(text).toContain("只列出当前两端节点合法的类型");
        expect(text).toContain("当前类型高亮 ✓ 并默认聚焦");
        expect(text).toContain("已有同类型同方向关系的类型置灰不可点（「已存在相同关系」）");
        expect(text).toContain("点当前类型只关闭");
        expect(text).toContain("折点手柄位置双击仍为删除折点");
        // §19 key phrases.
        expect(text).toContain("模型结构树收缩 / 展开");
        expect(text).toContain("点箭头只切换折叠，不改变选中");
        expect(text).toContain("折叠状态为纯视图而不持久化");
        expect(text).toContain("手动折叠含当前选中项的限界上下文时保持折叠（画布 / 右栏仍高亮，树中无高亮行）");
        // Foot names the frozen spec v1.9 and Demo v12.
        expect(text).toContain(ZH.foot);
        expect(text).toContain("规格 v1.9 正式版 §18（双击连线切换关系类型）/ §19（模型结构树收缩 / 展开）");
        expect(text).toContain("Demo v12");

        // Order: v0.6.0 heading after v0.5.0; v0.6.0 foot after the old foot lines (last foot).
        const iV05 = text.indexOf("v0.5.0 快捷键删除、左右栏隐藏与防重叠自动避让");
        const iV06 = text.indexOf(ZH.heading);
        const iFoot4 = text.indexOf("0.5.0 新增口径：规格 v1.8 正式版");
        const iFoot5 = text.indexOf(ZH.foot);
        expect(iV05).toBeGreaterThan(-1);
        expect(iV06).toBeGreaterThan(iV05);
        expect(iFoot5).toBeGreaterThan(iFoot4);
        expect(iFoot5).toBeGreaterThan(iV06);

        // Old sections stay, no roadmap placeholder.
        expect(text).toContain("v0.5.0 快捷键删除、左右栏隐藏与防重叠自动避让");
        expect(text).toContain("v0.4.0 画布全屏、＋ 把手与连线自由拖动");
        expect(text).toContain("v0.3.0 备注与兼容说明");
        expect(text).toContain("已确认口径");
        expect(text).not.toContain("后续规划");

        // Esc closes the dialog as before.
        await fireEvent.keyDown(window, { key: "Escape" });
        expect(queryByTestId(container, "help-dialog")).toBeNull();
    });

    it("en: lists the §18 / §19 entries, compatibility note and foot in English, keeping old sections", async () => {
        const { container } = await openHelp("en_US");
        const text = byTestId(container, "help-dialog").textContent ?? "";

        expect(text).toContain(EN.heading);
        expect(text).toContain(EN.v1);
        expect(text).toContain(EN.v2);
        expect(text).toContain(EN.v3);
        expect(text).toContain(EN.foot);
        expect(text).toContain("Switch relation kind by double-clicking a relation");
        expect(text).toContain("clicking the current kind only closes");
        expect(text).toContain("Model tree collapse / expand");
        expect(text).toContain("pure view state and never persisted");
        expect(text).toContain("spec v1.9 (final) §18");
        expect(text).toContain("Demo v12");

        const iV05 = text.indexOf("v0.5.0 keyboard delete, pane hiding & overlap avoidance");
        const iV06 = text.indexOf(EN.heading);
        expect(iV05).toBeGreaterThan(-1);
        expect(iV06).toBeGreaterThan(iV05);
        expect(text.indexOf(EN.foot)).toBeGreaterThan(text.indexOf("spec v1.8 (final) §15"));
        expect(text).toContain("v0.4.0 canvas fullscreen, ＋ handle & route dragging");
    });
});

describe("v0.6.0 help i18n keys", () => {
    it("zh / en key sets stay aligned and the v0.6.0 help keys hold the exact copy", () => {
        expect(Object.keys(zhMessages).sort()).toEqual(Object.keys(enMessages).sort());
        expect(Object.keys(zhMessages).length).toBe(Object.keys(enMessages).length);
        const expected: Record<string, [string, string]> = {
            helpH5V06: [ZH.heading, EN.heading],
            helpV06_1: [ZH.v1, EN.v1],
            helpV06_2: [ZH.v2, EN.v2],
            helpV06_3: [ZH.v3, EN.v3],
            helpFoot5: [ZH.foot, EN.foot]
        };
        for (const [key, [zh, en]] of Object.entries(expected)) {
            expect(zhMessages[key], `zh ${key}`).toBe(zh);
            expect(enMessages[key], `en ${key}`).toBe(en);
            expect(zh.length).toBeGreaterThan(10);
            expect(en.length).toBeGreaterThan(10);
        }
        // v1.9 keys from F1 / F2 are present in both locales as well.
        for (const key of [
            "edgeKindPickerTitle",
            "edgeKindPickerAria",
            "edgeKindDuplicateNote",
            "edgeKindDuplicateTitle",
            "toastEdgeKindSwitched",
            "treeCollapse",
            "treeExpand",
            "treeToggleAria",
            "treeToggleAriaExpand",
            "treeToggleGroupAria",
            "treeToggleGroupAriaExpand"
        ]) {
            expect(typeof zhMessages[key], `zh ${key}`).toBe("string");
            expect(typeof enMessages[key], `en ${key}`).toBe("string");
        }
    });
});
