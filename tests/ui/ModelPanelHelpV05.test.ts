import { fireEvent } from "@testing-library/svelte";
import { describe, expect, it } from "vitest";
import { createSampleModel } from "@/model/uml/sample";
import { byTestId, enMessages, mountPanel, queryByTestId, zhMessages } from "./helpers";

// ---------------------------------------------------------------------------
// v1.8 §15.5 / §16.5 / §17.13 (0.5.0 F6): help dialog v0.5.0 entries + foot,
// canvasHint pane sentence, i18n key set — AC-164 / AC-172 / AC-193 (docs)
// ---------------------------------------------------------------------------

const ZH = {
    heading: "v0.5.0 快捷键删除、左右栏隐藏与防重叠自动避让",
    v1: "快捷键删除：选中类 / 接口 / 限界上下文 / 关系 / 备注后按 Delete 或 Backspace 删除（Mac 键盘 delete 键 = Backspace）；类 / 接口 / 限界上下文 / 关系弹确认框，备注直接删除并回到挂靠对象；输入框 / 内联编辑 / 弹窗 / 菜单 / 拖动中不触发。",
    v2: "左右栏隐藏：非全屏模式画布工具条「◧ 左栏」「◨ 右栏」分别隐藏 / 显示左侧模型树与右侧属性表单（独立切换；隐藏后按钮变「显示左栏 / 显示右栏」）；纯视图状态不持久化；画布全屏下按钮隐藏、退出全屏恢复原侧栏状态。",
    v3: "防重叠自动避让：所有图形（除备注）不重叠、间隙 ≥ 8px；拖动松手被拖者避让到最近空位；改大小松手被压者让位；内容变大 / 打开旧工程同样自动避让；写回手动位置（「重置布局」清空）。",
    v4: "兼容说明：0.5.0 工程文件与 0.4.0 结构完全相同，0.4.0 / 0.3.0 / 0.2.0 打开 0.5.0 数据安全（避让结果只是普通手动位置）；旧工程含重叠图形时，0.5.0 打开会自动避让并写回保存（回退旧版后按普通手动位置渲染）。",
    foot: "0.5.0 新增口径：规格 v1.8 正式版 §15（快捷键删除）/ §16（非全屏左右栏隐藏）/ §17（图形防重叠自动避让），行为参照 Demo v11。",
    hint: "拖节点自由移动（落上下文内归入该限界上下文）· 拖 ＋ 把手连线 · 拖上下文框移动 · 选中限界上下文 / 类 / 接口拖手柄改大小 · 双击空白新建类 / 接口 / 限界上下文 · 双击连线切换类型 · 双击类 / 接口名称或上下文标签改名（选中后 F2）· 双击属性 / 方法分区加一行 · 选中后 Delete / Backspace 删除 · ◧ 左栏 / ◨ 右栏 隐藏侧栏 · Shift+点击多选 · 拖动任一选中项整体移动 · Delete 批量删除 · ＋ 拖到空白处松手快速新建类 / 接口 · Ctrl+Z 撤销 · Ctrl+Shift+Z 重做 · 空白拖拽框选（Shift 加选）"
};

const EN = {
    heading: "v0.5.0 keyboard delete, pane hiding & overlap avoidance",
    v1: "Keyboard delete: select a class / interface / bounded context / relation / note and press Delete or Backspace (the Mac keyboard delete key = Backspace); classes / interfaces / bounded contexts / relations ask for confirmation, notes are deleted directly and the selection returns to their target; never triggered in input fields, inline editors, dialogs, menus or during a drag.",
    v2: "Pane hiding: outside fullscreen the canvas toolbar buttons “◧ Left” and “◨ Right” hide / show the left model tree and the right property form independently (a hidden pane's button reads “◧ Show left” / “◨ Show right”); pure view state, never persisted; the buttons are hidden in canvas fullscreen and exiting fullscreen restores the previous pane state.",
    v3: "Overlap avoidance: all shapes (except notes) never overlap and keep a gap ≥ 8px; on drag release the dragged shape moves to the nearest free spot; on resize release the pressed shape yields; content growth / opening an old project avoids overlaps too; the result is written back as manual positions (“Reset layout” clears it).",
    v4: "Compatibility: 0.5.0 project files have exactly the same structure as 0.4.0, so 0.4.0 / 0.3.0 / 0.2.0 can safely open 0.5.0 data (avoided positions are ordinary manual positions); when an older project contains overlapping shapes, 0.5.0 avoids them on open and saves the result (older versions render them as ordinary manual positions).",
    foot: "New in 0.5.0: spec v1.8 (final) §15 (keyboard delete) / §16 (non-fullscreen left / right pane hide) / §17 (shape overlap avoidance); behaviour reference Demo v11.",
    hint: "Drag a node to move it freely (drop inside a bounded context to assign it) · drag the ＋ handle to link · drag a bounded context frame to move it · select a bounded context / class / interface and drag its handles to resize · double-click blank to create a class / interface / bounded context · double-click a relation to switch its type · double-click a class / interface name or bounded context tab to rename (F2 when selected) · double-click an attribute / method section to add a row · Delete / Backspace to delete the selected item · ◧ Left / ◨ Right to hide a pane · Shift+click to multi-select · drag any selected item to move them together · Delete to batch-delete selected items · drag ＋ to blank space to quickly create a class / interface · Ctrl+Z to undo · Ctrl+Shift+Z to redo · drag blank to marquee-select (Shift to add)"
};

async function openHelp(lang: "zh_CN" | "en_US" = "zh_CN"): Promise<{ container: HTMLElement }> {
    const { container } = await mountPanel({ model: createSampleModel(), lang });
    await fireEvent.click(container.querySelector("#uml-btn-help") as HTMLElement);
    expect(queryByTestId(container, "help-dialog")).not.toBeNull();
    return { container };
}

describe("help dialog v0.5.0 entries & foot (AC-164, AC-172, AC-193 docs)", () => {
    it("zh: lists the three v0.5.0 entries (keyboard delete / pane hiding / overlap avoidance), the compatibility note and the v1.8 foot, keeping old sections", async () => {
        const { container } = await openHelp("zh_CN");
        const text = byTestId(container, "help-dialog").textContent ?? "";

        // v0.5.0 section heading + the three §15.5 / §16.5 / §17.13 entries verbatim.
        expect(text).toContain(ZH.heading);
        expect(text).toContain(ZH.v1);
        expect(text).toContain(ZH.v2);
        expect(text).toContain(ZH.v3);
        // Compatibility note on its own line.
        expect(text).toContain(ZH.v4);
        // Key phrases of each entry.
        expect(text).toContain("按 Delete 或 Backspace 删除（Mac 键盘 delete 键 = Backspace）");
        expect(text).toContain("类 / 接口 / 限界上下文 / 关系弹确认框，备注直接删除并回到挂靠对象");
        expect(text).toContain("输入框 / 内联编辑 / 弹窗 / 菜单 / 拖动中不触发");
        expect(text).toContain("「◧ 左栏」「◨ 右栏」分别隐藏 / 显示左侧模型树与右侧属性表单");
        expect(text).toContain("隐藏后按钮变「显示左栏 / 显示右栏」");
        expect(text).toContain("纯视图状态不持久化");
        expect(text).toContain("画布全屏下按钮隐藏、退出全屏恢复原侧栏状态");
        expect(text).toContain("所有图形（除备注）不重叠、间隙 ≥ 8px");
        expect(text).toContain("拖动松手被拖者避让到最近空位");
        expect(text).toContain("改大小松手被压者让位");
        expect(text).toContain("内容变大 / 打开旧工程同样自动避让");
        expect(text).toContain("写回手动位置（「重置布局」清空）");
        // Foot names the frozen spec v1.8 and Demo v11, right after the old foot lines.
        expect(text).toContain(ZH.foot);
        expect(text).toContain("规格 v1.8 正式版 §15");
        expect(text).toContain("Demo v11");

        // Order: v0.5.0 heading comes after the v0.4.0 section, and its foot is the last foot line.
        const iV04 = text.indexOf("v0.4.0 画布全屏、＋ 把手与连线自由拖动");
        const iV05 = text.indexOf(ZH.heading);
        const iFoot3 = text.indexOf("规格 v1.7 正式版 §12");
        const iFoot4 = text.indexOf("0.5.0 新增口径：规格 v1.8 正式版");
        expect(iV04).toBeGreaterThan(-1);
        expect(iV05).toBeGreaterThan(iV04);
        expect(iFoot4).toBeGreaterThan(iFoot3);
        expect(iFoot4).toBeGreaterThan(iV05);

        // Old sections stay, no roadmap placeholder.
        expect(text).toContain("v0.4.0 画布全屏、＋ 把手与连线自由拖动");
        expect(text).toContain("v0.3.0 备注与兼容说明");
        expect(text).toContain("v0.2.0 多工程与兼容说明");
        expect(text).toContain("已确认口径");
        expect(text).not.toContain("后续规划");

        // Esc closes the dialog as before.
        await fireEvent.keyDown(window, { key: "Escape" });
        expect(queryByTestId(container, "help-dialog")).toBeNull();
    });

    it("en: lists the v0.5.0 entries, compatibility note and foot in English, keeping old sections", async () => {
        const { container } = await openHelp("en_US");
        const text = byTestId(container, "help-dialog").textContent ?? "";

        expect(text).toContain(EN.heading);
        expect(text).toContain(EN.v1);
        expect(text).toContain(EN.v2);
        expect(text).toContain(EN.v3);
        expect(text).toContain(EN.v4);
        expect(text).toContain(EN.foot);
        expect(text).toContain("the Mac keyboard delete key = Backspace");
        expect(text).toContain("notes are deleted directly and the selection returns to their target");
        expect(text).toContain("never triggered in input fields, inline editors, dialogs, menus or during a drag");
        expect(text).toContain("hide / show the left model tree and the right property form independently");
        expect(text).toContain("pure view state, never persisted");
        expect(text).toContain("exiting fullscreen restores the previous pane state");
        expect(text).toContain("never overlap and keep a gap ≥ 8px");
        expect(text).toContain("the dragged shape moves to the nearest free spot");
        expect(text).toContain("the pressed shape yields");
        expect(text).toContain("written back as manual positions (“Reset layout” clears it)");
        expect(text).toContain("spec v1.8 (final)");
        expect(text).toContain("Demo v11");

        // Order and old entries.
        const iV04 = text.indexOf("v0.4.0 canvas fullscreen, ＋ handle & route dragging");
        const iV05 = text.indexOf(EN.heading);
        expect(iV04).toBeGreaterThan(-1);
        expect(iV05).toBeGreaterThan(iV04);
        expect(text.indexOf(EN.foot)).toBeGreaterThan(text.indexOf("spec v1.7 (final) §12"));
        expect(text).toContain("v0.3.0 notes & compatibility");
        expect(text).toContain("v0.2.0 projects & compatibility");
    });
});

describe("v0.5.0 help i18n keys & canvasHint (AC-172)", () => {
    it("zh / en key sets stay aligned and the v0.5.0 help keys hold the exact copy", () => {
        expect(Object.keys(zhMessages).sort()).toEqual(Object.keys(enMessages).sort());
        const expected: Record<string, [string, string]> = {
            helpH5V05: [ZH.heading, EN.heading],
            helpV05_1: [ZH.v1, EN.v1],
            helpV05_2: [ZH.v2, EN.v2],
            helpV05_3: [ZH.v3, EN.v3],
            helpV05_4: [ZH.v4, EN.v4],
            helpFoot4: [ZH.foot, EN.foot]
        };
        for (const [key, [zh, en]] of Object.entries(expected)) {
            expect(zhMessages[key], `zh ${key}`).toBe(zh);
            expect(enMessages[key], `en ${key}`).toBe(en);
        }
        // Keys introduced in F1–F5 are present in both locales as well.
        for (const key of ["avoidToast", "avoidToastSuffix", "avoidMovedTo"]) {
            expect(typeof zhMessages[key], `zh ${key}`).toBe("string");
            expect(typeof enMessages[key], `en ${key}`).toBe("string");
        }
    });

    it("canvasHint appends the pane sentence after the Delete / Backspace sentence (zh + en)", async () => {
        const zh = await mountPanel({ model: createSampleModel() });
        const zhHint = (zh.container.querySelector(".uml-cap-hint")?.textContent ?? "").trim();
        expect(zhHint).toBe(ZH.hint);
        expect(zhHint).toContain("选中后 Delete / Backspace 删除 · ◧ 左栏 / ◨ 右栏 隐藏侧栏");

        const en = await mountPanel({ model: createSampleModel(), lang: "en_US" });
        const enHint = (en.container.querySelector(".uml-cap-hint")?.textContent ?? "").trim();
        expect(enHint).toBe(EN.hint);
        expect(enHint).toContain("Delete / Backspace to delete the selected item · ◧ Left / ◨ Right to hide a pane");
    });
});
