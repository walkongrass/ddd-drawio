import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const zh = JSON.parse(readFileSync("i18n/zh_CN.json", "utf8")) as Record<string, string>;
const en = JSON.parse(readFileSync("i18n/en_US.json", "utf8")) as Record<string, string>;

describe("0.10.0 §23.5 i18n keys (AC-374 / AC-378)", () => {
    it("defines the 9 new §23.5 keys with the exact frozen copy (zh + en)", () => {
        expect(zh.multiSelectedHint).toBe("已选 {n} 项 · 拖动任一项可整体移动 · Esc 取消");
        expect(en.multiSelectedHint).toBe("{n} selected · drag any of them to move them together · Esc to clear");
        expect(zh.toastGroupMoved).toBe("已移动 {n} 项（位置已保存、导出同步；「重置布局」可恢复自动布局）");
        expect(en.toastGroupMoved).toBe("Moved {n} items (positions saved and exported; “Reset layout” restores automatic layout)");
        expect(zh.toastGroupMoveFailed).toBe("未移动：找不到空位（全部回到拖动前位置）");
        expect(en.toastGroupMoveFailed).toBe("Not moved: no free space found (all items returned to their previous positions)");
        expect(zh.quickCreateTitle).toBe("新建并关联到「{name}」");
        expect(en.quickCreateTitle).toBe("Create and link to “{name}”");
        expect(zh.toastQuickCreated).toBe("已新建「{name}」并关联到「{source}」（可在右栏改名称）");
        expect(en.toastQuickCreated).toBe("Created “{name}” and linked it to “{source}” (rename it in the right panel)");
        expect(zh.deleteMultiTitle).toBe("删除选中的 {n} 项");
        expect(en.deleteMultiTitle).toBe("Delete {n} selected items");
        expect(zh.deleteMultiList).toBe("选中：{parts}。");
        expect(en.deleteMultiList).toBe("Selected: {parts}.");
        expect(zh.deleteMultiImpact).toBe("将一并删除：{parts}。");
        expect(en.deleteMultiImpact).toBe("Will also delete: {parts}.");
        expect(zh.toastMultiDeleted).toBe("已删除选中的 {n} 项");
        expect(en.toastMultiDeleted).toBe("Deleted {n} selected items");
    });

    it("defines the 9 delete-count fragments (§23.5 计数片段)", () => {
        const pairs: Array<[string, string, string]> = [
            ["delCountClass", "类 {n} 个", "{n} class(es)"],
            ["delCountInterface", "接口 {n} 个", "{n} interface(s)"],
            ["delCountPackage", "限界上下文 {n} 个", "{n} bounded context(s)"],
            ["delCountSubpackage", "子限界上下文 {n} 个", "{n} subbounded context(s)"],
            ["delCountNote", "备注 {n} 条", "{n} note(s)"],
            ["delCountRelation", "关系 {n} 条", "{n} relation(s)"],
            ["delCountActor", "参与者 {n} 个", "{n} actor(s)"],
            ["delCountUseCase", "用例 {n} 个", "{n} use case(s)"],
            ["delCountBoundary", "系统边界 {n} 个", "{n} boundary(ies)"]
        ];
        for (const [key, zhText, enText] of pairs) {
            expect(zh[key], `zh ${key}`).toBe(zhText);
            expect(en[key], `en ${key}`).toBe(enText);
        }
    });

    it("canvasHint (class) appends the 4 new hints; ucCanvasHint (use case) appends only the first 3 (no quick create)", () => {
        expect(zh.canvasHint).toContain("Shift+点击多选 · 拖动任一选中项整体移动 · Delete 批量删除 · ＋ 拖到空白处松手快速新建类 / 接口");
        expect(en.canvasHint).toContain(
            "Shift+click to multi-select · drag any selected item to move them together · Delete to batch-delete selected items · drag ＋ to blank space to quickly create a class / interface"
        );
        expect(zh.ucCanvasHint).toContain("Shift+点击多选 · 拖动任一选中项整体移动 · Delete 批量删除");
        expect(zh.ucCanvasHint).not.toContain("快速新建");
        expect(en.ucCanvasHint).toContain("Shift+click to multi-select · drag any selected item to move them together · Delete to batch-delete selected items");
        expect(en.ucCanvasHint).not.toContain("quickly create");
        // Existing prefixes are preserved (append-only edit).
        expect(zh.canvasHint.startsWith("拖节点自由移动")).toBe(true);
        expect(zh.ucCanvasHint.startsWith("双击空白新建")).toBe(true);
    });

    it("keeps zh / en key sets aligned (604 keys per locale)", () => {
        expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort());
        expect(Object.keys(zh)).toHaveLength(604);
    });
});
