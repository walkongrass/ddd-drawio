import { fireEvent, waitFor, within } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import { createSampleModel } from "@/model/uml/sample";
import { byTestId, mountPanel, queryByTestId, svgTexts, wait } from "./helpers";

const sample = createSampleModel;

async function flushSave(ms = 25): Promise<void> {
    await wait(ms);
}

describe("ModelPanel — empty state and sample model", () => {
    it("shows the empty state, tree empty text, counts and required model-name error", async () => {
        const { container } = await mountPanel();
        expect(queryByTestId(container, "empty-state")).not.toBeNull();
        expect(queryByTestId(container, "tree-empty")).not.toBeNull();
        expect(byTestId(container, "tree-counts").textContent).toBe("0 限界上下文 · 0 类 · 0 接口");
        expect(byTestId(container, "canvas-caption").textContent).toContain("实时预览 · 类图（与导出 .drawio 同布局）");
        expect(container.querySelector(".uml-diagram")).toBeNull();
        // Model info form: red bar until a name is entered.
        const err = byTestId(container, "model-name-error");
        expect(err.hidden).toBe(false);
        expect(err.textContent).toBe("工程名称不能为空");
        // v1.10 §20.2 / v1.17 §25.2 (0.12.0): three real diagram tabs (类图 | 用例图 | 时序图).
        const tabs = container.querySelectorAll('[role="tab"]');
        expect(tabs).toHaveLength(3);
        expect(container.querySelector('[role="tablist"]')).not.toBeNull();
        expect(tabs[0].getAttribute("data-view")).toBe("class");
        expect(tabs[0].getAttribute("aria-selected")).toBe("true");
        expect(tabs[1].getAttribute("data-view")).toBe("usecase");
        expect(tabs[2].getAttribute("data-view")).toBe("sequence");
    });

    it("loads the sample model from the empty state (AC-01)", async () => {
        const { container, store } = await mountPanel();
        await fireEvent.click(byTestId(container, "empty-sample"));
        expect(byTestId(container, "tree-counts").textContent).toBe("3 限界上下文 · 5 类 · 1 接口");
        expect(queryByTestId(container, "empty-state")).toBeNull();
        expect(byTestId(container, "toast").textContent).toBe("已加载示例模型");
        // v0.2.0 §10.4 作用域: loading the sample replaces only the project's content — the project name is kept ("" here).
        expect(store.getState().file.model.name).toBe("");
        expect((container.querySelector("#uml-model-name") as HTMLInputElement).value).toBe("");

        const diagram = container.querySelector(".uml-diagram") as SVGElement;
        expect(diagram).not.toBeNull();
        expect(diagram.querySelectorAll(".uml-pkg-frame")).toHaveLength(3);
        expect(diagram.querySelectorAll(".uml-node")).toHaveLength(6);
        expect(diagram.querySelectorAll(".uml-edge-group")).toHaveLength(5);
        expect(byTestId(container, "canvas-caption").textContent).toContain("1029×394");
        expect(svgTexts(container)).toEqual(
            expect.arrayContaining(["«package» 订单", "«package» 商品", "«package» 支付", "订单项", "0..*", "1", "发起支付"])
        );
        // Model info form stats.
        expect(byTestId(container, "model-info-stats").textContent).toBe("3 个限界上下文 · 5 个类 · 1 个接口 · 5 条关系");
    });

    it("asks for confirmation before merging the sample into a non-empty model (0.13.0 §26.2)", async () => {
        const { container, store } = await mountPanel({ model: sample() });
        const before = structuredClone(store.getState().file.model);
        await fireEvent.click(container.querySelector("#uml-btn-sample") as HTMLElement);
        const dialog = byTestId(container, "confirm-dialog");
        expect(dialog.textContent).toContain("加载示例（并入当前工程）");
        expect(within(dialog).getAllByTestId("confirm-line")[0].textContent).toBe(
            "将把示例模型作为新内容并入当前工程（类图：3 个限界上下文 / 6 个类 / 接口 / 5 条关系；用例图：4 个参与者 / 1 个系统边界 / 8 个用例 / 10 条关系；时序图：「下单流程」1 张 / 4 个参与者 / 7 条消息 / 2 条注释），放在已有内容下方。已有的包、类、接口、用例、参与者、消息与连线不会被删除、移动或改名；重名的新对象自动加后缀；可 Ctrl+Z 一步撤销。"
        );
        expect(byTestId(dialog, "confirm-ok").textContent).toBe("并入示例");
        // Cancel keeps the model untouched.
        await fireEvent.click(byTestId(container, "confirm-cancel"));
        expect(queryByTestId(container, "confirm-dialog")).toBeNull();
        expect(byTestId(container, "toast").textContent).toBe("");
        expect(store.getState().file.model).toEqual(before);
        // Confirm merges the sample as new content (existing objects kept, duplicates get a suffix).
        await fireEvent.click(container.querySelector("#uml-btn-sample") as HTMLElement);
        await fireEvent.click(byTestId(container, "confirm-ok"));
        expect(byTestId(container, "toast").textContent).toBe("已并入示例（新增 3 个限界上下文、6 个类 / 接口、5 条关系、13 个用例图元素、1 张时序图；已有图形未改动）");
        expect(byTestId(container, "tree-counts").textContent).toBe("6 限界上下文 · 10 类 · 2 接口");
        const merged = store.getState().file.model;
        expect(merged.packages.map((p) => p.name)).toEqual(["订单", "商品", "支付", "订单 2", "商品 2", "支付 2"]);
        // One Ctrl+Z restores the pre-merge model (AC-477).
        expect(store.undo()).toBe(true);
        expect(store.getState().file.model).toEqual(before);
    });

    it("clears the model after confirmation", async () => {
        const { container, store } = await mountPanel({ model: sample() });
        await fireEvent.click(container.querySelector('[data-act="clear-model"]') as HTMLElement);
        expect(byTestId(container, "confirm-dialog").textContent).toContain("清空模型");
        await fireEvent.click(byTestId(container, "confirm-ok"));
        expect(byTestId(container, "toast").textContent).toBe("已清空模型");
        expect(queryByTestId(container, "empty-state")).not.toBeNull();
        expect(byTestId(container, "tree-counts").textContent).toBe("0 限界上下文 · 0 类 · 0 接口");
        // Clearing keeps the project name (spec v1.4 §10.4 作用域).
        expect(store.getState().file.model.name).toBe("电商订单系统");
    });
});

describe("ModelPanel — tree, bounded context and classifier CRUD", () => {
    it("shows the tree in the spec order and respects the bounded context context for add buttons", async () => {
        const { container } = await mountPanel({ model: sample() });
        const rows = Array.from(container.querySelectorAll(".uml-tree [data-sel]")).map((el) => el.getAttribute("data-sel"));
        expect(rows).toEqual([
            "package:pkg-order",
            "classifier:n-order-item",
            "classifier:n-order",
            "package:pkg-product",
            "classifier:n-product",
            "package:pkg-pay",
            "classifier:n-channel",
            "classifier:n-card",
            "classifier:n-alipay"
        ]);
        // Select package 商品 → ＋类 creates inside it and focuses the name field.
        await fireEvent.click(container.querySelector('[data-sel="package:pkg-product"]') as HTMLElement);
        expect(byTestId(container, "form-title").textContent).toBe("商品");
        await fireEvent.click(byTestId(container, "add-class"));
        expect(byTestId(container, "form-title").textContent).toBe("新类");
        const nameInput = container.querySelector('input[data-bind="node.name"]') as HTMLInputElement;
        expect(document.activeElement).toBe(nameInput);
        const selectedRow = container.querySelector(".uml-tree [data-sel].on");
        expect(selectedRow?.textContent).toContain("新类");
        // It is created under 商品 (the 4th child row after 商品 package).
        const treeRows = Array.from(container.querySelectorAll(".uml-tree [data-sel]"));
        const productIdx = treeRows.findIndex((el) => el.getAttribute("data-sel") === "package:pkg-product");
        expect(treeRows[productIdx + 1].getAttribute("data-sel")?.startsWith("classifier:")).toBe(true);
    });

    it("creates top-level bounded contexts and nested nested contexts, focusing the name input", async () => {
        const { container, store } = await mountPanel();
        await fireEvent.click(byTestId(container, "add-package"));
        expect(byTestId(container, "form-title").textContent).toBe("新限界上下文");
        const pkgInput = container.querySelector('input[data-bind="pkg.name"]') as HTMLInputElement;
        expect(document.activeElement).toBe(pkgInput);
        await fireEvent.input(pkgInput, { target: { value: "订单" } });
        expect(byTestId(container, "form-title").textContent).toBe("订单");
        // Sub-package via the package form.
        await fireEvent.click(container.querySelector('[data-act="add-subpkg"]') as HTMLElement);
        expect(byTestId(container, "form-title").textContent).toBe("新子限界上下文");
        expect(store.getState().file.model.packages).toHaveLength(2);
        const child = store.getState().file.model.packages[1];
        expect(child.parentId).toBe(store.getState().file.model.packages[0].id);
        // Parent select excludes itself and descendants: only top-level parent available.
        const parentSelect = container.querySelector('select[data-bind-change="pkg.parentId"]') as HTMLSelectElement;
        const optionValues = Array.from(parentSelect.querySelectorAll("option")).map((o) => o.value);
        expect(optionValues).toEqual(["", store.getState().file.model.packages[0].id]);
    });

    it("renames bounded contexts live in tree and preview, and moves them via the parent select", async () => {
        const { container, store } = await mountPanel({ model: sample() });
        await fireEvent.click(container.querySelector('[data-sel="package:pkg-product"]') as HTMLElement);
        const pkgInput = container.querySelector('input[data-bind="pkg.name"]') as HTMLInputElement;
        await fireEvent.input(pkgInput, { target: { value: "商品目录" } });
        expect(container.querySelector('[data-sel="package:pkg-product"] .uml-t-name')?.textContent).toBe("商品目录");
        expect(svgTexts(container)).toContain("«package» 商品目录");
        // Move 商品目录 under 支付.
        const parentSelect = container.querySelector('select[data-bind-change="pkg.parentId"]') as HTMLSelectElement;
        await fireEvent.change(parentSelect, { target: { value: "pkg-pay" } });
        expect(store.getState().file.model.packages.find((p) => p.id === "pkg-product")?.parentId).toBe("pkg-pay");
        // The tree nests it (indent padding grows).
        const row = container.querySelector('[data-sel="package:pkg-product"]') as HTMLElement;
        expect(row.getAttribute("style")).toContain("padding-left: 34px");
    });

    it("deletes a bounded context after confirmation listing the cascade counts", async () => {
        const { container, store } = await mountPanel({ model: sample() });
        await fireEvent.click(container.querySelector('[data-sel="package:pkg-pay"]') as HTMLElement);
        await fireEvent.click(container.querySelector('[data-act="del-pkg"]') as HTMLElement);
        const dialog = byTestId(container, "confirm-dialog");
        const lines = within(dialog).getAllByTestId("confirm-line").map((el) => el.textContent);
        expect(lines).toEqual(["删除限界上下文「支付」？", "其下 0 个子限界上下文、2 个类、1 个接口、3 条关系将一并删除。"]);
        await fireEvent.click(byTestId(container, "confirm-ok"));
        expect(byTestId(container, "toast").textContent).toBe("已删除限界上下文");
        expect(store.getState().file.model.packages.map((p) => p.id)).toEqual(["pkg-order", "pkg-product"]);
        expect(store.getState().file.model.classifiers).toHaveLength(3);
        expect(store.getState().file.model.relations.map((r) => r.id)).toEqual(["e-order-items", "e-item-product"]);
        // Selection cleared → model info form.
        expect(queryByTestId(container, "model-name-error")).not.toBeNull();
    });

    it("edits classifier name, bounded context and abstract flag; interfaces have no abstract checkbox", async () => {
        const { container, store } = await mountPanel({ model: sample() });
        await fireEvent.click(container.querySelector('[data-sel="classifier:n-product"]') as HTMLElement);
        expect(byTestId(container, "form-title").textContent).toBe("商品 Product");
        const nameInput = container.querySelector('input[data-bind="node.name"]') as HTMLInputElement;
        await fireEvent.input(nameInput, { target: { value: "商品 Item" } });
        expect(container.querySelector('[data-sel="classifier:n-product"] .uml-t-name')?.textContent).toBe("商品 Item");
        expect(svgTexts(container)).toContain("商品 Item");
        // Clear → error visible, title placeholder.
        await fireEvent.input(nameInput, { target: { value: "  " } });
        expect(byTestId(container, "name-error").hidden).toBe(false);
        expect(byTestId(container, "form-title").textContent).toBe("未命名类");
        await fireEvent.input(nameInput, { target: { value: "商品 Product" } });
        // Abstract checkbox.
        const abstract = container.querySelector('input[data-bind-change="node.isAbstract"]') as HTMLInputElement;
        expect(abstract.checked).toBe(false);
        await fireEvent.click(abstract);
        expect(store.getState().file.model.classifiers.find((c) => c.id === "n-product")?.abstract).toBe(true);
        // Move to 支付 package.
        const pkgSelect = container.querySelector('select[data-bind-change="node.packageId"]') as HTMLSelectElement;
        await fireEvent.change(pkgSelect, { target: { value: "pkg-pay" } });
        expect(store.getState().file.model.classifiers.find((c) => c.id === "n-product")?.packageId).toBe("pkg-pay");
        // Interface has no abstract checkbox.
        await fireEvent.click(container.querySelector('[data-sel="classifier:n-channel"]') as HTMLElement);
        expect(container.querySelector('input[data-bind-change="node.isAbstract"]')).toBeNull();
        expect(container.querySelector(".uml-fkind")?.textContent).toContain("接口");
    });

    it("duplicates a classifier after the original and selects it", async () => {
        const { container, store } = await mountPanel({ model: sample() });
        await fireEvent.click(container.querySelector('[data-sel="classifier:n-order-item"]') as HTMLElement);
        await fireEvent.click(container.querySelector('[data-act="dup-node"]') as HTMLElement);
        expect(byTestId(container, "toast").textContent).toBe("已复制");
        expect(byTestId(container, "form-title").textContent).toBe("订单行 OrderItem 副本");
        const model = store.getState().file.model;
        const idx = model.classifiers.findIndex((c) => c.id === "n-order-item");
        expect(model.classifiers[idx + 1].name).toBe("订单行 OrderItem 副本");
        expect(model.classifiers[idx + 1].attributes.map((a) => a.text)).toEqual(["- productId: UUID", "- quantity: int", "- unitPrice: Money"]);
        expect(model.relations).toHaveLength(5);
    });

    it("deletes a classifier after confirmation listing its relations", async () => {
        const { container, store } = await mountPanel({ model: sample() });
        await fireEvent.click(container.querySelector('[data-sel="classifier:n-channel"]') as HTMLElement);
        await fireEvent.click(container.querySelector('[data-act="del-node"]') as HTMLElement);
        const lines = within(byTestId(container, "confirm-dialog")).getAllByTestId("confirm-line").map((el) => el.textContent);
        expect(lines).toEqual(["删除接口「支付渠道 PaymentChannel」？", "与它相连的 3 条关系将一并删除。"]);
        await fireEvent.click(byTestId(container, "confirm-ok"));
        expect(byTestId(container, "toast").textContent).toBe("已删除接口");
        expect(store.getState().file.model.classifiers.find((c) => c.id === "n-channel")).toBeUndefined();
        expect(store.getState().file.model.relations.map((r) => r.id)).toEqual(["e-order-items", "e-item-product"]);
    });
});

describe("ModelPanel — model name and save status", () => {
    it("keeps the top bar name and the model info form in sync and shows the required error", async () => {
        const { container, store } = await mountPanel({ model: sample() });
        const topInput = container.querySelector("#uml-model-name") as HTMLInputElement;
        expect(topInput.value).toBe("电商订单系统");
        await fireEvent.input(topInput, { target: { value: "订单系统" } });
        const formInput = container.querySelector('input[data-bind="model.name"]') as HTMLInputElement;
        expect(formInput.value).toBe("订单系统");
        await fireEvent.input(formInput, { target: { value: "" } });
        expect(topInput.value).toBe("");
        expect(byTestId(container, "model-name-error").hidden).toBe(false);
        expect(store.getState().file.model.name).toBe("");
    });

    it("autosaves edits and shows the saved time", async () => {
        const { container, plugin, store } = await mountPanel({ model: sample() });
        await fireEvent.input(container.querySelector("#uml-model-name") as HTMLInputElement, { target: { value: "改名" } });
        await flushSave();
        expect((plugin.files["projects/prj-legacy.json"] as { model: { name: string } }).model.name).toBe("改名");
        expect((plugin.files["index.json"] as { projects: { name: string }[] }).projects[0].name).toBe("改名");
        expect(byTestId(container, "save-status").getAttribute("data-state")).toBe("saved");
        expect(byTestId(container, "save-status").textContent).toContain("已保存");
        expect(store.getState().dirty).toBe(false);
    });

    it("shows a save failure with a retry button", async () => {
        const { container, plugin, store } = await mountPanel({ model: sample() });
        plugin.failSave = true;
        await fireEvent.input(container.querySelector("#uml-model-name") as HTMLInputElement, { target: { value: "失败" } });
        await flushSave();
        expect(byTestId(container, "save-status").getAttribute("data-state")).toBe("error");
        expect(byTestId(container, "save-status").textContent).toContain("保存失败");
        expect(byTestId(container, "save-retry")).toBeTruthy();
        plugin.failSave = false;
        await fireEvent.click(byTestId(container, "save-retry"));
        await waitFor(() => expect(byTestId(container, "save-status").getAttribute("data-state")).toBe("saved"));
        expect(store.getState().error).toBe("");
    });

    it("shows the legacy DDD backup notice once and lets it be dismissed", async () => {
        const legacy = {
            schemaVersion: 1,
            rev: 1,
            updatedAt: "",
            model: { name: "旧", contexts: [{ id: "c" }], relationships: [], aggregates: [], domainServices: [] }
        };
        const { container, plugin } = await mountPanel({ plugin: (await import("./helpers")).fakePlugin({ "model.json": legacy }) });
        const notice = byTestId(container, "notice-bar");
        expect(notice.textContent).toContain("旧版 DDD 模型已备份到 model.v1.backup.json，当前为空模型");
        expect(plugin.files["model.v1.backup.json"]).toEqual(legacy);
        await fireEvent.click(notice.querySelector(".uml-x-btn") as HTMLElement);
        expect(queryByTestId(container, "notice-bar")).toBeNull();
    });
});

describe("ModelPanel — member line editor", () => {
    it("adds lines with Enter, keeps focus on the quick input, and updates counts/preview", async () => {
        const { container, store } = await mountPanel({ model: sample() });
        await fireEvent.click(container.querySelector('[data-sel="classifier:n-product"]') as HTMLElement);
        const quick = container.querySelector('[data-role="quick"][data-list="attributes"]') as HTMLInputElement;
        expect(quick.placeholder).toBe("- id: UUID");
        await fireEvent.input(quick, { target: { value: "- stock: int" } });
        await fireEvent.keyDown(quick, { key: "Enter" });
        expect(quick.value).toBe("");
        expect(document.activeElement).toBe(quick);
        expect(byTestId(container, "toast").textContent).toBe("已添加");
        expect(store.getState().file.model.classifiers.find((c) => c.id === "n-product")?.attributes.map((a) => a.text)).toEqual([
            "- id: UUID",
            "- name: String",
            "- price: Money",
            "- stock: int"
        ]);
        expect(container.querySelector('[data-count="attributes"]')?.textContent).toBe("4");
        expect(svgTexts(container)).toContain("- stock: int");
        // Empty Enter is a no-op and keeps focus.
        await fireEvent.keyDown(quick, { key: "Enter" });
        expect(store.getState().file.model.classifiers.find((c) => c.id === "n-product")?.attributes).toHaveLength(4);
        expect(document.activeElement).toBe(quick);
        // The ＋ button behaves the same.
        await fireEvent.input(quick, { target: { value: "- tag: String" } });
        await fireEvent.click(quick.parentElement?.querySelector(".uml-ibtn") as HTMLElement);
        expect(byTestId(container, "toast").textContent).toBe("已添加");
        expect(store.getState().file.model.classifiers.find((c) => c.id === "n-product")?.attributes).toHaveLength(5);
    });

    it("adds several lines at once from multi-line paste, merging the typed prefix", async () => {
        const { container, store } = await mountPanel({ model: sample() });
        await fireEvent.click(container.querySelector('[data-sel="classifier:n-product"]') as HTMLElement);
        const quick = container.querySelector('[data-role="quick"][data-list="attributes"]') as HTMLInputElement;
        await fireEvent.input(quick, { target: { value: "- prefix: int" } });
        await fireEvent.paste(quick, { clipboardData: { getData: () => "- one: int\n\n  - two: int  \r\n- three: int\n" } });
        expect(quick.value).toBe("");
        expect(byTestId(container, "toast").textContent).toBe("已添加 4 条");
        expect(store.getState().file.model.classifiers.find((c) => c.id === "n-product")?.attributes.slice(3).map((a) => a.text)).toEqual([
            "- prefix: int",
            "- one: int",
            "- two: int",
            "- three: int"
        ]);
        // Single-line paste is left to the normal input path (no preventDefault / no batch add).
        await fireEvent.paste(quick, { clipboardData: { getData: () => "- single: int" } });
        expect(store.getState().file.model.classifiers.find((c) => c.id === "n-product")?.attributes).toHaveLength(7);
    });

    it("supports inline edit, Enter-to-insert blank line, Backspace-to-remove, reorder and delete", async () => {
        const { container, store } = await mountPanel({ model: sample() });
        await fireEvent.click(container.querySelector('[data-sel="classifier:n-order-item"]') as HTMLElement);
        const getAttrs = () => store.getState().file.model.classifiers.find((c) => c.id === "n-order-item")?.attributes ?? [];
        const inlineInputs = () => Array.from(container.querySelectorAll('input[data-role="inline"][data-list="attributes"]')) as HTMLInputElement[];
        expect(inlineInputs()).toHaveLength(3);
        // Inline edit updates model + preview.
        await fireEvent.input(inlineInputs()[0], { target: { value: "- productId: String" } });
        expect(getAttrs()[0].text).toBe("- productId: String");
        expect(svgTexts(container)).toContain("- productId: String");

        // Enter on a non-empty row inserts a blank line after it and focuses it.
        const first = inlineInputs()[0];
        first.value = "- productId: String";
        await fireEvent.keyDown(first, { key: "Enter" });
        await wait(0);
        expect(getAttrs().map((a) => a.text)).toEqual(["- productId: String", "", "- quantity: int", "- unitPrice: Money"]);
        const afterInsert = inlineInputs();
        expect(afterInsert).toHaveLength(4);
        expect(document.activeElement).toBe(afterInsert[1]);
        expect(byTestId(container, "toast").textContent).toBe("");

        // Enter on an empty row does nothing.
        afterInsert[1].value = "";
        await fireEvent.keyDown(afterInsert[1], { key: "Enter" });
        expect(getAttrs()).toHaveLength(4);

        // Backspace on an empty row removes it and focuses the previous row.
        await fireEvent.keyDown(afterInsert[1], { key: "Backspace" });
        await wait(0);
        expect(getAttrs().map((a) => a.text)).toEqual(["- productId: String", "- quantity: int", "- unitPrice: Money"]);
        expect(document.activeElement).toBe(inlineInputs()[0]);

        // Move down / up and delete.
        const attrList = () => container.querySelector('.uml-ilist[data-list="attributes"]') as HTMLElement;
        const rowButtons = () => Array.from(attrList().querySelectorAll(".uml-irow .uml-ibtn")) as HTMLButtonElement[];
        // First row: up disabled; last row: down disabled.
        expect(rowButtons()[0].disabled).toBe(true);
        expect(rowButtons()[2].disabled).toBe(false);
        // Down on first row (buttons: [up, down, del] per row).
        await fireEvent.click(rowButtons()[1]);
        expect(getAttrs().map((a) => a.text)).toEqual(["- quantity: int", "- productId: String", "- unitPrice: Money"]);
        // Up on the row now at index 1.
        await fireEvent.click(rowButtons()[3]);
        expect(getAttrs().map((a) => a.text)).toEqual(["- productId: String", "- quantity: int", "- unitPrice: Money"]);
        // Last row's down is disabled.
        expect(rowButtons()[7].disabled).toBe(true);
        // Delete second row.
        await fireEvent.click(rowButtons()[5]);
        expect(getAttrs().map((a) => a.text)).toEqual(["- productId: String", "- unitPrice: Money"]);
    });

    it("parses visibility, {static} and {abstract} markers in the preview and keeps raw text in the model", async () => {
        const { container, store } = await mountPanel({ model: sample() });
        await fireEvent.click(container.querySelector('[data-sel="classifier:n-product"]') as HTMLElement);
        const quick = container.querySelector('[data-role="quick"][data-list="methods"]') as HTMLInputElement;
        await fireEvent.input(quick, { target: { value: "{static} + make(): Product" } });
        await fireEvent.keyDown(quick, { key: "Enter" });
        await fireEvent.input(quick, { target: { value: "{ABSTRACT} + check(): boolean" } });
        await fireEvent.keyDown(quick, { key: "Enter" });
        await fireEvent.input(quick, { target: { value: "- items: List<OrderItem>" } });
        // Add the generic line as an attribute instead: switch field.
        const attrQuick = container.querySelector('[data-role="quick"][data-list="attributes"]') as HTMLInputElement;
        await fireEvent.input(attrQuick, { target: { value: "- items: List<OrderItem>" } });
        await fireEvent.keyDown(attrQuick, { key: "Enter" });

        const product = store.getState().file.model.classifiers.find((c) => c.id === "n-product");
        // Raw text (with markers) is stored verbatim.
        expect(product?.methods.slice(-2).map((m) => m.text)).toEqual(["{static} + make(): Product", "{ABSTRACT} + check(): boolean"]);
        expect(product?.attributes.slice(-1)[0].text).toBe("- items: List<OrderItem>");

        const texts = svgTexts(container);
        expect(texts).toContain("+ make(): Product");
        expect(texts).toContain("+ check(): boolean");
        expect(texts).toContain("- items: List<OrderItem>");
        expect(texts.join("\n")).not.toContain("{static}");
        expect(texts.join("\n")).not.toContain("{ABSTRACT}");
        const staticEl = Array.from(container.querySelectorAll(".uml-diagram text")).find((el) => el.textContent?.includes("+ make(): Product"));
        const abstractEl = Array.from(container.querySelectorAll(".uml-diagram text")).find((el) => el.textContent?.includes("+ check(): boolean"));
        expect(staticEl?.getAttribute("style")).toContain("underline");
        expect(abstractEl?.getAttribute("style")).toContain("italic");
    });

    it("uses interface-specific placeholders", async () => {
        const { container } = await mountPanel({ model: sample() });
        await fireEvent.click(container.querySelector('[data-sel="classifier:n-channel"]') as HTMLElement);
        expect((container.querySelector('[data-role="quick"][data-list="attributes"]') as HTMLInputElement).placeholder).toBe("- timeout: int");
        expect((container.querySelector('[data-role="quick"][data-list="methods"]') as HTMLInputElement).placeholder).toBe("+ pay(amount: Money): Result");
        expect(container.querySelectorAll('input[data-role="quick"]')).toHaveLength(2);
    });
});
