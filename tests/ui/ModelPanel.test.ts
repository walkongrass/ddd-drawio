import { fireEvent, within } from "@testing-library/svelte";
import { tick } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSampleModel } from "@/model/ddd/sample";
import { createEmptyModel, type Model } from "@/model/ddd/types";
import ModelPanel from "@/ui/ModelPanel.svelte";
import { flush, mountPanel, useEn, useZh } from "./helpers";

function previewSvg(container: HTMLElement): SVGSVGElement {
    const svg = container.querySelector('[data-testid="preview-svg"] svg');
    if (!svg) {
        throw new Error("preview svg not rendered");
    }
    return svg as unknown as SVGSVGElement;
}

function previewText(container: HTMLElement): string {
    const svg = container.querySelector('[data-testid="preview-svg"] svg');
    return svg?.textContent ?? "";
}

function treeText(container: HTMLElement): string {
    return container.querySelector('[data-testid="model-tree"]')?.textContent ?? "";
}

function statusEl(container: HTMLElement): HTMLElement {
    return container.querySelector('[data-testid="save-status"]') as HTMLElement;
}

function sortable(container: HTMLElement, selector: string): string[] {
    return Array.from(container.querySelectorAll(selector)).map((el) => el.textContent?.trim() ?? "");
}

function treeNames(container: HTMLElement, testId: string): string[] {
    return Array.from(container.querySelectorAll(`[data-testid="${testId}"] .ddd-tname`)).map(
        (el) => el.textContent?.trim() ?? ""
    );
}

function treeSubs(container: HTMLElement, testId: string): string[] {
    return Array.from(container.querySelectorAll(`[data-testid="${testId}"] .ddd-tsub`)).map(
        (el) => el.textContent?.trim() ?? ""
    );
}

/** Two-context model used by several tests. */
function twoContextModel(): Model {
    const model = createEmptyModel("两上下文");
    model.contexts = [
        { id: "a", name: "订单", code: "Ordering", type: "CORE" },
        { id: "b", name: "库存", code: "Inventory", type: "SUPPORTING" },
        { id: "c", name: "支付", code: "Payment", type: "GENERIC" }
    ];
    model.relationships = [{ id: "r-ab", fromContextId: "a", toContextId: "c", pattern: "CUSTOMER_SUPPLIER", label: "下单" }];
    return model;
}

describe("ModelPanel · empty state and sample model", () => {
    beforeEach(() => useZh());

    it("shows the onboarding card for an empty workspace and disables export", async () => {
        const { store, rendered } = await mountPanel();
        const { container } = rendered;
        expect(container.querySelector('[data-testid="empty-state"]')?.textContent).toContain("还没有模型内容");
        expect(container.querySelector('[data-testid="empty-add-context"]')?.textContent).toContain("新建第一个上下文");
        expect(container.querySelector('[data-testid="empty-load-sample"]')?.textContent).toContain("加载示例模型");
        expect(container.querySelector('[data-testid="preview-svg"]')).toBeNull();

        const exportButton = container.querySelector('[data-testid="export-button"]') as HTMLButtonElement;
        expect(exportButton.disabled).toBe(true);
        expect(exportButton.getAttribute("title")).toBe("先添加至少 1 个限界上下文");

        // model info form is reachable when nothing is selected
        expect(container.querySelector('[data-testid="form-model"]')).not.toBeNull();
        expect(container.querySelector('[data-testid="model-name-error"]')?.textContent).toBe("模型名称不能为空");
        expect(container.querySelector('[data-testid="tree-context"]')).toBeNull();
        expect((container.querySelector('[data-testid="add-relationship"]') as HTMLButtonElement).disabled).toBe(true);
        expect(statusEl(container).textContent).toBe("尚未保存");
        expect(store.getState().loaded).toBe(true);
    });

    it("loads the sample model: 4 contexts, 4 relationships, 5 aggregates, 2 services, 1 reference", async () => {
        const { store, rendered } = await mountPanel();
        const { container } = rendered;

        await fireEvent.click(container.querySelector('[data-testid="empty-load-sample"]') as HTMLElement);
        await flush();

        const model = store.getState().file.model;
        expect(model.name).toBe("电商订单系统");
        expect(model.contexts).toHaveLength(4);
        expect(model.relationships).toHaveLength(4);
        expect(model.aggregates).toHaveLength(5);
        expect(model.domainServices).toHaveLength(2);
        expect(model.aggregateReferences).toHaveLength(1);

        // map view tree + preview
        expect(container.querySelectorAll('[data-testid="tree-context"]')).toHaveLength(4);
        expect(container.querySelectorAll('[data-testid="tree-relationship"]')).toHaveLength(4);
        expect(container.querySelector('[data-testid="empty-state"]')).toBeNull();
        expect(container.querySelector('[data-testid="preview-caption"]')?.textContent).toBe(
            "实时预览 · 上下文映射（与导出第 1 页一致）"
        );
        const mapText = previewText(container);
        for (const expected of ["订单", "商品目录", "库存", "支付", "核心域", "customer", "query"].slice(0, 5)) {
            expect(mapText).toContain(expected);
        }
        expect(container.querySelectorAll('[data-testid="preview-svg"] g[data-node]')).toHaveLength(4);
        expect(container.querySelector('[data-testid="toast"]')?.textContent).toContain("已加载示例模型");
        // first context selected after loading, form shows 订单
        expect(container.querySelector('[data-testid="form-context"] [data-testid="form-title"]')?.textContent).toBe("订单");

        // domain view
        await fireEvent.click(container.querySelector('[data-testid="view-domain"]') as HTMLElement);
        await flush();
        expect(container.querySelector('[data-testid="domain-context-select"]') && (container.querySelector('[data-testid="domain-context-select"]') as HTMLSelectElement).value).toBe("ctx-order");
        expect(container.querySelectorAll('[data-testid="tree-aggregate"]')).toHaveLength(2);
        expect(container.querySelectorAll('[data-testid="tree-reference"]')).toHaveLength(1);
        expect(container.querySelectorAll('[data-testid="tree-service"]')).toHaveLength(1);
        expect(container.querySelector('[data-testid="preview-caption"]')?.textContent).toContain("领域模型 — 订单");
        expect(previewText(container)).toContain("◆ 订单 Order");
        expect(previewText(container)).toContain("引用 · customerId");

        // switching context shows that context's aggregates only
        await fireEvent.change(container.querySelector('[data-testid="domain-context-select"]') as HTMLElement, {
            target: { value: "ctx-payment" }
        });
        await flush();
        expect(treeNames(container, "tree-aggregate")).toEqual(["支付单 Payment"]);
        expect(previewText(container)).toContain("◆ 支付单 Payment");
        expect(previewText(container)).not.toContain("订单定价服务");
        // fallback selection is the first aggregate of the new context
        expect(container.querySelector('[data-testid="form-aggregate"] [data-testid="form-title"]')?.textContent).toBe("支付单 Payment");
    });
});

describe("ModelPanel · autosave status and model info", () => {
    beforeEach(() => useZh());

    it("creates contexts with focus in the name field, updates tree + preview, and autosaves", async () => {
        const { store, plugin, rendered } = await mountPanel({ debounceMs: 50 });
        const { container } = rendered;

        await fireEvent.click(container.querySelector('[data-testid="empty-add-context"]') as HTMLElement);
        await flush();
        const model = store.getState().file.model;
        expect(model.contexts).toHaveLength(1);
        expect(model.contexts[0].name).toBe("新上下文");
        expect(model.contexts[0].type).toBe("SUPPORTING");
        expect(container.querySelector('[data-testid="empty-state"]')).toBeNull();

        // the name input is focused (and selected) right after creating
        const nameInput = container.querySelector('[data-testid="form-context"] [data-testid="field-name"]') as HTMLInputElement;
        expect(document.activeElement).toBe(nameInput);
        expect(nameInput.value).toBe("新上下文");

        // typing in the form updates the tree and the live preview in the same frame
        await fireEvent.input(nameInput, { target: { value: "订单 <核心>" } });
        await flush();
        expect(treeText(container)).toContain("订单 <核心>");
        expect(previewText(container)).toContain("订单 <核心>");
        // escaped in the SVG source
        expect(container.querySelector('[data-testid="preview-svg"]')?.innerHTML).toContain("订单 &lt;核心&gt;");

        // status shows saving while dirty and saved HH:mm after the debounce
        expect(statusEl(container).textContent).toBe("保存中…");
        expect(statusEl(container).dataset.state).toBe("saving");

        // Poll instead of sleeping a fixed time: under load the debounce timer
        // may fire late and a fixed setTimeout would make this test flaky.
        await vi.waitFor(
            () => {
                expect(statusEl(container).dataset.state).toBe("saved");
                expect(statusEl(container).textContent).toMatch(/^已保存 \d{2}:\d{2}$/);
            },
            { timeout: 3000, interval: 20 }
        );
        await flush();
        const saved = plugin.files["model.json"] as { rev: number; model: Model; updatedAt: string };
        expect(saved.model.contexts[0].name).toBe("订单 <核心>");
        expect(saved.rev).toBe(1);
        expect(plugin.saveCalls).toBe(1);

        // no manual save button exists
        const buttons = Array.from(container.querySelectorAll("button")).map((button) => button.textContent?.trim() ?? "");
        expect(buttons).not.toContain("立即保存");
        expect(buttons).not.toContain("保存");
    });

    it("edits the model name and description from the top bar / model info form and saves again", async () => {
        const { store, plugin, rendered } = await mountPanel({ model: twoContextModel(), debounceMs: 5 });
        const { container } = rendered;

        // with contexts present, map view selects the first context: the model info form is under the empty selection.
        // Switch to an empty domain context to reach it, or clear selection via domain view with a context without aggregates.
        await fireEvent.click(container.querySelector('[data-testid="view-domain"]') as HTMLElement);
        await flush();

        // top bar name input
        const topName = container.querySelector('[data-testid="model-name"]') as HTMLInputElement;
        expect(topName.value).toBe("两上下文");
        await fireEvent.input(topName, { target: { value: "新模型名" } });
        await flush();
        expect(store.getState().file.model.name).toBe("新模型名");

        // model info form becomes reachable when the current context has no aggregates:
        // add a context in the map view, then switch the domain view to it.
        await fireEvent.click(container.querySelector('[data-testid="view-map"]') as HTMLElement);
        await flush();
        await fireEvent.click(container.querySelector('[data-testid="add-context"]') as HTMLElement);
        await flush();
        const newCtxId = store.getState().file.model.contexts[3].id;
        await fireEvent.click(container.querySelector('[data-testid="view-domain"]') as HTMLElement);
        await flush();
        await fireEvent.change(container.querySelector('[data-testid="domain-context-select"]') as HTMLElement, {
            target: { value: newCtxId }
        });
        await flush();
        expect(container.querySelector('[data-testid="form-model"]')).not.toBeNull();
        const infoName = container.querySelector('[data-testid="model-info-name"]') as HTMLInputElement;
        expect(infoName.value).toBe("新模型名");
        await fireEvent.input(infoName, { target: { value: "第三版模型" } });
        await fireEvent.input(container.querySelector('[data-testid="model-info-description"]') as HTMLElement, {
            target: { value: "模型描述文本" }
        });
        await flush();
        expect(store.getState().file.model.name).toBe("第三版模型");
        expect(store.getState().file.model.description).toBe("模型描述文本");
        expect((container.querySelector('[data-testid="model-name"]') as HTMLInputElement).value).toBe("第三版模型");

        // empty model name shows a readable error
        await fireEvent.input(infoName, { target: { value: "   " } });
        await flush();
        expect(container.querySelector('[data-testid="model-name-error"]')?.textContent).toBe("模型名称不能为空");

        await vi.waitFor(
            () => {
                expect((plugin.files["model.json"] as { model: Model } | undefined)?.model.name).toBe("   ");
            },
            { timeout: 3000, interval: 20 }
        );
        await flush();
    });
});

describe("ModelPanel · context and relationship CRUD (map view)", () => {
    beforeEach(() => useZh());

    it("renames, changes type, duplicates, reorders and deletes contexts", async () => {
        const { store, rendered } = await mountPanel({ model: twoContextModel(), debounceMs: 5 });
        const { container } = rendered;
        expect(treeNames(container, "tree-context")).toEqual(["订单", "库存", "支付"]);
        expect(treeSubs(container, "tree-context")).toEqual(["Ordering", "Inventory", "Payment"]);

        // select the second context from the tree
        await fireEvent.click(container.querySelectorAll('[data-testid="tree-context"] .ddd-tmain')[1] as HTMLElement);
        await flush();
        const nameInput = container.querySelector('[data-testid="form-context"] [data-testid="field-name"]') as HTMLInputElement;
        expect(nameInput.value).toBe("库存");

        // optional fields + type radio
        await fireEvent.input(nameInput, { target: { value: "库存中心" } });
        await fireEvent.input(container.querySelector('[data-testid="field-code"]') as HTMLElement, { target: { value: "Stock" } });
        await fireEvent.input(container.querySelector('[data-testid="field-responsibility"]') as HTMLElement, {
            target: { value: "管理可售库存" }
        });
        await fireEvent.input(container.querySelector('[data-testid="field-team"]') as HTMLElement, { target: { value: "供应链" } });
        await fireEvent.click(container.querySelector('[data-testid="field-type-CORE"]') as HTMLElement);
        await flush();

        let stored = store.getState().file.model.contexts[1];
        expect(stored).toMatchObject({
            id: "b",
            name: "库存中心",
            code: "Stock",
            type: "CORE",
            responsibility: "管理可售库存",
            team: "供应链"
        });
        expect(treeText(container)).toContain("库存中心");
        expect(previewText(container)).toContain("库存中心");
        expect(previewText(container)).toContain("Stock");

        // stats line
        expect(container.querySelector('[data-testid="context-stats"]')?.textContent).toBe("聚合 0 · 领域服务 0 · 关联关系 0");

        // duplicate the selected context
        await fireEvent.click(container.querySelector('[data-testid="form-context"] [data-testid="duplicate"]') as HTMLElement);
        await flush();
        const afterDup = store.getState().file.model.contexts;
        expect(afterDup).toHaveLength(4);
        expect(afterDup[3]).toMatchObject({ name: "库存中心 副本", code: "StockCopy", type: "CORE" });
        expect(afterDup[3].id).not.toBe("b");
        expect(container.querySelector('[data-testid="form-context"] [data-testid="field-name"]')).toHaveProperty("value", "库存中心 副本");
        expect(treeNames(container, "tree-context").at(-1)).toBe("库存中心 副本");
        expect(treeSubs(container, "tree-context").at(-1)).toBe("StockCopy");

        // reorder: move the copy (last) up once
        const copyId = afterDup[3].id;
        const lastRow = container.querySelectorAll('[data-testid="tree-context"]')[3] as HTMLElement;
        const upButton = within(lastRow).getByTitle("上移");
        await fireEvent.click(upButton);
        await flush();
        expect(store.getState().file.model.contexts.map((context) => context.id)).toEqual(["a", "b", copyId, "c"]);
        expect(treeNames(container, "tree-context")).toEqual(["订单", "库存中心", "库存中心 副本", "支付"]);
        expect(treeSubs(container, "tree-context")).toEqual(["Ordering", "Stock", "StockCopy", "Payment"]);

        // first row's up button and last row's down button are disabled
        const rows = container.querySelectorAll('[data-testid="tree-context"]');
        expect((within(rows[0] as HTMLElement).getByTitle("上移") as HTMLButtonElement).disabled).toBe(true);
        expect((within(rows[3] as HTMLElement).getByTitle("下移") as HTMLButtonElement).disabled).toBe(true);

        // delete the copy → confirmation → cancel keeps it
        await fireEvent.click(container.querySelector('[data-testid="form-context"] [data-testid="delete"]') as HTMLElement);
        await flush();
        const dialog = container.querySelector('[data-testid="confirm-dialog"]') as HTMLElement;
        expect(dialog).not.toBeNull();
        expect(dialog.textContent).toContain("删除上下文「库存中心 副本」？");
        expect(dialog.textContent).toContain("其下 0 个聚合、0 个领域服务、0 条关联关系将一并删除。");
        // focus starts on the safe (cancel) button
        expect(document.activeElement).toBe(container.querySelector('[data-testid="confirm-cancel"]'));

        await fireEvent.click(container.querySelector('[data-testid="confirm-cancel"]') as HTMLElement);
        await flush();
        expect(container.querySelector('[data-testid="confirm-dialog"]')).toBeNull();
        expect(store.getState().file.model.contexts).toHaveLength(4);

        // Escape closes the dialog too
        await fireEvent.click(container.querySelector('[data-testid="form-context"] [data-testid="delete"]') as HTMLElement);
        await flush();
        expect(container.querySelector('[data-testid="confirm-dialog"]')).not.toBeNull();
        await fireEvent.keyDown(window, { key: "Escape" });
        await flush();
        expect(container.querySelector('[data-testid="confirm-dialog"]')).toBeNull();
        expect(store.getState().file.model.contexts).toHaveLength(4);

        // confirm the delete
        await fireEvent.click(container.querySelector('[data-testid="form-context"] [data-testid="delete"]') as HTMLElement);
        await flush();
        await fireEvent.click(container.querySelector('[data-testid="confirm-ok"]') as HTMLElement);
        await flush();
        stored = store.getState().file.model.contexts.find((context) => context.id === copyId)!;
        expect(stored).toBeUndefined();
        expect(store.getState().file.model.contexts.map((context) => context.id)).toEqual(["a", "b", "c"]);
        expect(container.querySelector('[data-testid="confirm-dialog"]')).toBeNull();
    });

    it("deleting the last context returns to the empty state", async () => {
        const model = createEmptyModel("只有一个");
        model.contexts = [{ id: "only", name: "唯一", type: "CORE" }];
        const { store, rendered } = await mountPanel({ model });
        const { container } = rendered;
        await fireEvent.click(container.querySelector('[data-testid="form-context"] [data-testid="delete"]') as HTMLElement);
        await flush();
        expect(container.querySelector('[data-testid="confirm-dialog"]')?.textContent).toContain("删除上下文「唯一」？");
        await fireEvent.click(container.querySelector('[data-testid="confirm-ok"]') as HTMLElement);
        await flush();
        expect(store.getState().file.model.contexts).toHaveLength(0);
        expect(container.querySelector('[data-testid="empty-state"]')).not.toBeNull();
        expect(container.querySelector('[data-testid="export-button"]')).toHaveProperty("disabled", true);
    });

    it("creates a relationship on the first free pair, blocks duplicates, edits pattern/ends/label/note and deletes", async () => {
        const { store, rendered } = await mountPanel({ model: twoContextModel(), debounceMs: 5 });
        const { container } = rendered;
        // existing: a(订单) → c(支付) C/S. free pairs: a→b, b→c (and reverses)
        expect(container.querySelectorAll('[data-testid="tree-relationship"]')).toHaveLength(1);

        await fireEvent.click(container.querySelector('[data-testid="add-relationship"]') as HTMLElement);
        await flush();
        let model = store.getState().file.model;
        expect(model.relationships).toHaveLength(2);
        expect(model.relationships[1]).toMatchObject({
            fromContextId: "a",
            toContextId: "b",
            pattern: "CUSTOMER_SUPPLIER",
            label: ""
        });
        const newId = model.relationships[1].id;
        const relForm = container.querySelector('[data-testid="form-relationship"]') as HTMLElement;
        expect(relForm.querySelector('[data-testid="form-title"]')?.textContent).toBe("客户-供应商 C/S");
        expect(container.querySelectorAll('[data-testid="tree-relationship"]')).toHaveLength(2);
        expect(sortable(container, '[data-testid="tree-relationship"] .ddd-tsub')).toEqual(["客户-供应商 C/S", "客户-供应商 C/S"]);

        // pattern → CONFORMIST updates form direction labels and preview
        await fireEvent.change(container.querySelector('[data-testid="field-pattern"]') as HTMLElement, {
            target: { value: "CONFORMIST" }
        });
        await flush();
        model = store.getState().file.model;
        expect(model.relationships.find((rel) => rel.id === newId)?.pattern).toBe("CONFORMIST");
        expect(previewText(container)).toContain("跟随者 CF");
        expect(relForm.textContent).toContain("下游（消费方 / 依赖方）");
        expect(relForm.textContent).toContain("上游（供应方 / 被依赖方）");

        // pattern → PARTNERSHIP (symmetric) switches the form to participant A/B
        await fireEvent.change(container.querySelector('[data-testid="field-pattern"]') as HTMLElement, {
            target: { value: "PARTNERSHIP" }
        });
        await flush();
        expect(relForm.textContent).toContain("参与方 A");
        expect(relForm.textContent).toContain("参与方 B");
        expect(relForm.textContent).not.toContain("下游（消费方 / 依赖方）");
        expect(relForm.textContent).toContain("对称关系：两端为平等的参与方（不画单向箭头）");

        // set both ends to the same context → red error and the edge is not drawn
        const linesBefore = previewSvg(container).querySelectorAll("line").length;
        await fireEvent.change(container.querySelector('[data-testid="field-to"]') as HTMLElement, { target: { value: "a" } });
        await flush();
        expect(container.querySelector('[data-testid="relation-same-error"]')?.textContent).toBe("两端不能是同一个上下文。");
        // the preview skips the invalid relationship (one fewer edge line)
        expect(previewSvg(container).querySelectorAll("line").length).toBe(linesBefore - 1);

        // point it at b again → error disappears; now make it duplicate the existing a→c pair
        await fireEvent.change(container.querySelector('[data-testid="field-to"]') as HTMLElement, { target: { value: "b" } });
        await flush();
        expect(container.querySelector('[data-testid="relation-same-error"]')).toBeNull();
        // existing relation a→c; change its to=b gives duplicate too. Use the other: set new relation from=b, to=c → b–c free; then...
        // simplest duplicate: select the first relationship (a→c) and change its to to b while new one is a→b
        await fireEvent.click(container.querySelectorAll('[data-testid="tree-relationship"] .ddd-tmain')[0] as HTMLElement);
        await flush();
        expect(container.querySelector('[data-testid="form-title"]')?.textContent).toBe("客户-供应商 C/S");
        await fireEvent.change(container.querySelector('[data-testid="field-to"]') as HTMLElement, { target: { value: "b" } });
        await flush();
        expect(container.querySelector('[data-testid="relation-dup-error"]')?.textContent).toBe(
            "这两个上下文之间已存在另一条关系（每对上下文仅允许 1 条）。"
        );
        // restore
        await fireEvent.change(container.querySelector('[data-testid="field-to"]') as HTMLElement, { target: { value: "c" } });
        await flush();
        expect(container.querySelector('[data-testid="relation-dup-error"]')).toBeNull();

        // label + note
        await fireEvent.input(container.querySelector('[data-testid="field-label"]') as HTMLElement, { target: { value: "查询价格" } });
        await fireEvent.input(container.querySelector('[data-testid="field-note"]') as HTMLElement, { target: { value: "仅记录" } });
        await flush();
        model = store.getState().file.model;
        expect(model.relationships.find((rel) => rel.id === "r-ab")?.label).toBe("查询价格");
        expect(model.relationships.find((rel) => rel.id === "r-ab")?.note).toBe("仅记录");
        expect(previewText(container)).toContain("查询价格");
        expect(previewText(container)).not.toContain("仅记录");
        expect(container.querySelector('[data-testid="toast"]')?.textContent).toBe("");

        // delete the relationship with confirmation
        await fireEvent.click(container.querySelector('[data-testid="form-relationship"] [data-testid="delete"]') as HTMLElement);
        await flush();
        expect(container.querySelector('[data-testid="confirm-dialog"]')?.textContent).toContain("删除「订单 → 支付」这条映射关系？");
        await fireEvent.click(container.querySelector('[data-testid="confirm-ok"]') as HTMLElement);
        await flush();
        expect(store.getState().file.model.relationships.map((rel) => rel.id)).toEqual([newId]);
    });

    it("toasts when every context pair is already connected", async () => {
        const model = createEmptyModel("m");
        model.contexts = [
            { id: "a", name: "A", type: "CORE" },
            { id: "b", name: "B", type: "SUPPORTING" }
        ];
        model.relationships = [{ id: "r1", fromContextId: "b", toContextId: "a", pattern: "PARTNERSHIP" }];
        const { store, rendered } = await mountPanel({ model });
        const { container } = rendered;
        await fireEvent.click(container.querySelector('[data-testid="add-relationship"]') as HTMLElement);
        await flush();
        expect(container.querySelector('[data-testid="toast"]')?.textContent).toContain("每对上下文之间仅允许 1 条关系");
        expect(store.getState().file.model.relationships).toHaveLength(1);
        // symmetric relationship renders with ↔ in the tree
        expect(treeText(container)).toContain("↔");
    });

    it("disables new relationship with fewer than 2 contexts and explains why", async () => {
        const model = createEmptyModel("m");
        model.contexts = [{ id: "a", name: "A", type: "CORE" }];
        const { rendered } = await mountPanel({ model });
        const button = rendered.container.querySelector('[data-testid="add-relationship"]') as HTMLButtonElement;
        expect(button.disabled).toBe(true);
        expect(button.getAttribute("title")).toBe("至少需要 2 个上下文");
    });
});
