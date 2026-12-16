import { fireEvent, within } from "@testing-library/svelte";
import { tick } from "svelte";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createSampleModel } from "@/model/ddd/sample";
import { createEmptyModel } from "@/model/ddd/types";
import { flush, mountPanel, useEn, useZh } from "./helpers";
import { aggGroup, openDomain, previewText, treeNames, treeSubs, treeText } from "./panelDom";

describe("ModelPanel · domain model view CRUD (AC-03)", () => {
    beforeEach(() => useZh());

    it("lists the current context's aggregates, members, references and services", async () => {
        const { rendered } = await mountPanel({ model: createSampleModel() });
        const { container } = rendered;
        await openDomain(container);

        expect(treeNames(container, "tree-aggregate")).toEqual(["订单 Order", "客户 Customer"]);
        expect(treeNames(container, "tree-entity")).toEqual(["订单项 OrderItem"]);
        expect(treeNames(container, "tree-vo")).toEqual(["收货地址 Address", "金额 Money", "订单状态 OrderStatus", "联系方式 Contact"]);
        expect(treeNames(container, "tree-event")).toEqual([
            "订单已创建 OrderPlaced",
            "订单已支付 OrderPaid",
            "订单已取消 OrderCancelled",
            "客户已注册 CustomerRegistered"
        ]);
        expect(treeNames(container, "tree-repo")).toEqual(["OrderRepository", "CustomerRepository"]);
        expect(treeNames(container, "tree-service")).toEqual(["订单定价服务 PricingService"]);
        expect(treeText(container)).toContain("订单 Order");
        expect(treeText(container)).toContain("→");
        expect(treeText(container)).toContain("客户 Customer");
        expect(treeSubs(container, "tree-reference")).toEqual(["customerId"]);
        expect(container.querySelector('[data-testid="form-aggregate"] [data-testid="form-title"]')?.textContent).toBe("订单 Order");
    });

    it("adds aggregates and members, renames, duplicates and reorders them", async () => {
        const { store, rendered } = await mountPanel({ model: createSampleModel() });
        const { container } = rendered;
        await openDomain(container);

        await fireEvent.click(container.querySelector('[data-testid="add-aggregate"]') as HTMLElement);
        await flush();
        let model = store.getState().file.model;
        expect(model.aggregates).toHaveLength(6);
        const newAgg = model.aggregates[5];
        expect(newAgg).toMatchObject({ name: "新聚合", contextId: "ctx-order", entities: [], valueObjects: [], events: [], repository: null });
        expect(treeNames(container, "tree-aggregate")).toEqual(["订单 Order", "客户 Customer", "新聚合"]);
        const nameInput = container.querySelector('[data-testid="form-aggregate"] [data-testid="field-name"]') as HTMLInputElement;
        expect(document.activeElement).toBe(nameInput);

        await fireEvent.input(nameInput, { target: { value: "购物车 Cart" } });
        await flush();
        expect(treeNames(container, "tree-aggregate").at(-1)).toBe("购物车 Cart");
        expect(previewText(container)).toContain("◆ 购物车 Cart");
        expect(container.querySelector(`[data-testid="preview-svg"] g[data-node="agg:${newAgg.id}"]`)).not.toBeNull();

        const groupEl = () => aggGroup(container, newAgg.id);

        // entity
        await fireEvent.click(within(groupEl()).getByTitle("添加实体"));
        await flush();
        const entity = store.getState().file.model.aggregates.find((agg) => agg.id === newAgg.id)!.entities[0];
        expect(entity).toMatchObject({ name: "新实体", attributes: [], methods: [] });
        expect(container.querySelector('[data-testid="form-entity"]')).not.toBeNull();
        const entityName = container.querySelector('[data-testid="form-entity"] [data-testid="field-name"]') as HTMLInputElement;
        expect(document.activeElement).toBe(entityName);
        await fireEvent.input(entityName, { target: { value: "购物车项 CartItem" } });
        await flush();
        expect(treeNames(container, "tree-entity")).toContain("购物车项 CartItem");
        expect(previewText(container)).toContain("购物车项 CartItem");

        // value object
        await fireEvent.click(within(groupEl()).getByTitle("添加值对象"));
        await flush();
        expect(store.getState().file.model.aggregates.find((agg) => agg.id === newAgg.id)!.valueObjects[0]).toMatchObject({ name: "新值对象" });
        expect(container.querySelector('[data-testid="form-vo"]')).not.toBeNull();
        await fireEvent.input(container.querySelector('[data-testid="form-vo"] [data-testid="field-name"]') as HTMLElement, {
            target: { value: "优惠 Coupon" }
        });
        await flush();
        expect(previewText(container)).toContain("优惠 Coupon");

        // domain event
        await fireEvent.click(within(groupEl()).getByTitle("添加领域事件"));
        await flush();
        expect(store.getState().file.model.aggregates.find((agg) => agg.id === newAgg.id)!.events[0]).toMatchObject({ name: "新领域事件" });
        expect(container.querySelector('[data-testid="form-event"]')).not.toBeNull();
        await fireEvent.input(container.querySelector('[data-testid="form-event"] [data-testid="field-name"]') as HTMLElement, {
            target: { value: "购物车已更新 CartUpdated" }
        });
        await flush();
        expect(previewText(container)).toContain("购物车已更新");

        // repository (0..1)
        await fireEvent.click(within(groupEl()).getByTitle("添加仓储"));
        await flush();
        expect(store.getState().file.model.aggregates.find((agg) => agg.id === newAgg.id)!.repository).toEqual({
            name: "新仓储",
            description: ""
        });
        expect(container.querySelector('[data-testid="form-repo"]')).not.toBeNull();
        expect(within(groupEl()).queryByTitle("添加仓储")).toBeNull();
        const repoRow = groupEl().querySelector('[data-testid="tree-repo"]') as HTMLElement;
        expect(repoRow.textContent).toContain("仓储");
        expect(repoRow.textContent).toContain("新仓储");
        await fireEvent.input(container.querySelector('[data-testid="form-repo"] [data-testid="field-name"]') as HTMLElement, {
            target: { value: "CartRepository" }
        });
        await flush();
        expect(previewText(container)).toContain("CartRepository");
        expect(groupEl().querySelector('[data-testid="tree-repo"]')?.textContent).toContain("CartRepository");

        // duplicate the first aggregate
        const orderGroup = aggGroup(container, "agg-order");
        await fireEvent.click(within(orderGroup).getByTitle("复制聚合"));
        await flush();
        model = store.getState().file.model;
        expect(model.aggregates).toHaveLength(7);
        const copy = model.aggregates[6];
        expect(copy).toMatchObject({ name: "订单 Order 副本", contextId: "ctx-order" });
        expect(copy.id).not.toBe("agg-order");
        expect(copy.entities[0].id).not.toBe("ent-order-item");
        expect(copy.valueObjects.map((vo) => vo.id)).not.toContain("vo-money");
        expect(copy.events.map((event) => event.id)).not.toContain("ev-order-paid");
        expect(copy.repository).toEqual({ name: "OrderRepository", description: "按订单号 / 客户查询并保存订单。" });
        expect(treeNames(container, "tree-aggregate")).toEqual(["订单 Order", "客户 Customer", "购物车 Cart", "订单 Order 副本"]);
        expect(container.querySelector('[data-testid="form-aggregate"] [data-testid="form-title"]')?.textContent).toBe("订单 Order 副本");
        expect(previewText(container)).toContain("◆ 订单 Order 副本");

        // reorder: move 订单 Order down among ctx-order's aggregates
        const orderRow = aggGroup(container, "agg-order").querySelector(".ddd-trow.is-lv0") as HTMLElement;
        await fireEvent.click(within(orderRow).getByTitle("下移"));
        await flush();
        expect(treeNames(container, "tree-aggregate")).toEqual(["客户 Customer", "订单 Order", "购物车 Cart", "订单 Order 副本"]);
        const firstAggButtons = aggGroup(container, "agg-customer").querySelectorAll(".ddd-trow.is-lv0 button");
        const lastAggButtons = aggGroup(container, copy.id).querySelectorAll(".ddd-trow.is-lv0 button");
        // button order inside an aggregate row: [select, ↑, ↓, duplicate, delete]
        expect((firstAggButtons[1] as HTMLButtonElement).disabled).toBe(true);
        expect((firstAggButtons[2] as HTMLButtonElement).disabled).toBe(false);
        expect((lastAggButtons[1] as HTMLButtonElement).disabled).toBe(false);
        expect((lastAggButtons[2] as HTMLButtonElement).disabled).toBe(true);
        const ids = store.getState().file.model.aggregates.map((agg) => agg.id);
        expect(ids.indexOf("agg-customer")).toBeLessThan(ids.indexOf("agg-order"));
        expect(ids.indexOf("agg-order")).toBeLessThan(ids.indexOf("agg-stock"));
    });

    it("deletes members and the repository with confirmation and updates the preview", async () => {
        const { store, rendered } = await mountPanel({ model: createSampleModel() });
        const { container } = rendered;
        await openDomain(container);

        await fireEvent.click(container.querySelector('[data-testid="tree-entity"] .ddd-tmain') as HTMLElement);
        await flush();
        expect(container.querySelector('[data-testid="form-entity"] [data-testid="form-title"]')?.textContent).toBe("订单项 OrderItem");
        await fireEvent.click(container.querySelector('[data-testid="form-entity"] [data-testid="delete"]') as HTMLElement);
        await flush();
        expect(container.querySelector('[data-testid="confirm-dialog"]')?.textContent).toContain("删除实体「订单项 OrderItem」？");
        await fireEvent.click(container.querySelector('[data-testid="confirm-ok"]') as HTMLElement);
        await flush();
        expect(store.getState().file.model.aggregates[0].entities).toEqual([]);
        expect(treeNames(container, "tree-entity")).not.toContain("订单项 OrderItem");
        expect(previewText(container)).not.toContain("订单项 OrderItem");

        await fireEvent.click(container.querySelectorAll('[data-testid="tree-vo"] .ddd-tmain')[1] as HTMLElement);
        await flush();
        await fireEvent.click(container.querySelector('[data-testid="form-vo"] [data-testid="delete"]') as HTMLElement);
        await flush();
        expect(container.querySelector('[data-testid="confirm-dialog"]')?.textContent).toContain("删除值对象「金额 Money」？");
        await fireEvent.click(container.querySelector('[data-testid="confirm-ok"]') as HTMLElement);
        await flush();
        expect(store.getState().file.model.aggregates[0].valueObjects.map((vo) => vo.name)).toEqual([
            "收货地址 Address",
            "订单状态 OrderStatus"
        ]);
        expect(previewText(container)).not.toContain("金额 Money");

        await fireEvent.click(container.querySelectorAll('[data-testid="tree-event"] .ddd-tmain')[2] as HTMLElement);
        await flush();
        await fireEvent.click(container.querySelector('[data-testid="form-event"] [data-testid="delete"]') as HTMLElement);
        await flush();
        expect(container.querySelector('[data-testid="confirm-dialog"]')?.textContent).toContain("删除领域事件「订单已取消 OrderCancelled」？");
        await fireEvent.click(container.querySelector('[data-testid="confirm-ok"]') as HTMLElement);
        await flush();
        expect(store.getState().file.model.aggregates[0].events.map((event) => event.id)).toEqual(["ev-order-placed", "ev-order-paid"]);
        expect(previewText(container)).not.toContain("OrderCancelled");

        const orderGroup = aggGroup(container, "agg-order");
        await fireEvent.click(orderGroup.querySelector('[data-testid="tree-repo"] .ddd-tmain') as HTMLElement);
        await flush();
        expect(container.querySelector('[data-testid="form-repo"] [data-testid="form-title"]')?.textContent).toBe("OrderRepository");
        await fireEvent.click(container.querySelector('[data-testid="form-repo"] [data-testid="delete"]') as HTMLElement);
        await flush();
        expect(container.querySelector('[data-testid="confirm-dialog"]')?.textContent).toContain("移除仓储「OrderRepository」？");
        await fireEvent.click(container.querySelector('[data-testid="confirm-ok"]') as HTMLElement);
        await flush();
        expect(store.getState().file.model.aggregates[0].repository).toBeNull();
        expect(previewText(container)).not.toContain("OrderRepository");
        expect(within(aggGroup(container, "agg-order")).queryByTitle("添加仓储")).not.toBeNull();
    });

    it("deletes an aggregate with cascade details and moves the selection to a valid aggregate", async () => {
        const { store, rendered } = await mountPanel({ model: createSampleModel() });
        const { container } = rendered;
        await openDomain(container);
        expect(container.querySelector('[data-testid="form-aggregate"] [data-testid="form-title"]')?.textContent).toBe("订单 Order");

        await fireEvent.click(container.querySelector('[data-testid="form-aggregate"] [data-testid="delete"]') as HTMLElement);
        await flush();
        const dialog = container.querySelector('[data-testid="confirm-dialog"]') as HTMLElement;
        const lines = Array.from(dialog.querySelectorAll('[data-testid="confirm-line"]')).map((line) => line.textContent?.trim());
        expect(lines).toEqual([
            "删除聚合「订单 Order」？",
            "其下 1 个实体、3 个值对象、3 个领域事件、仓储将一并删除；引用它的关系/聚合间引用也会移除。"
        ]);

        await fireEvent.click(container.querySelector('[data-testid="confirm-ok"]') as HTMLElement);
        await flush();
        const model = store.getState().file.model;
        expect(model.aggregates.map((agg) => agg.id)).toEqual(["agg-customer", "agg-stock", "agg-payment", "agg-product"]);
        expect(model.aggregateReferences).toEqual([]);
        expect(model.domainServices.find((service) => service.id === "svc-pricing")?.uses).toEqual([]);
        expect(container.querySelector('[data-testid="form-aggregate"] [data-testid="form-title"]')?.textContent).toBe("客户 Customer");
        const text = previewText(container);
        expect(text).not.toContain("◆ 订单 Order");
        expect(text).not.toContain("引用 · customerId");
        expect(text).not.toContain("OrderRepository");
        expect(text).toContain("订单定价服务");
        expect(text).not.toContain("使用");
    });

    it("edits a domain service: uses checkboxes drive the 使用 edge; renames and deletes", async () => {
        const { store, rendered } = await mountPanel({ model: createSampleModel() });
        const { container } = rendered;
        await openDomain(container);

        await fireEvent.click(container.querySelector('[data-testid="tree-service"] .ddd-tmain') as HTMLElement);
        await flush();
        const form = container.querySelector('[data-testid="form-service"]') as HTMLElement;
        expect(form.querySelector('[data-testid="form-title"]')?.textContent).toBe("订单定价服务 PricingService");
        const orderBox = form.querySelector('[data-testid="uses-agg-order"]') as HTMLInputElement;
        const customerBox = form.querySelector('[data-testid="uses-agg-customer"]') as HTMLInputElement;
        expect(orderBox.checked).toBe(true);
        expect(customerBox.checked).toBe(false);
        expect(form.querySelectorAll('input[data-field="uses"]')).toHaveLength(2);
        expect(previewText(container)).toContain("使用");

        await fireEvent.click(orderBox);
        await flush();
        expect(store.getState().file.model.domainServices.find((service) => service.id === "svc-pricing")?.uses).toEqual([]);
        expect(previewText(container)).not.toContain("使用");
        expect(previewText(container)).toContain("订单定价服务");

        await fireEvent.click(container.querySelector('[data-testid="form-service"] [data-testid="uses-agg-customer"]') as HTMLElement);
        await flush();
        expect(store.getState().file.model.domainServices.find((service) => service.id === "svc-pricing")?.uses).toEqual(["agg-customer"]);
        expect(previewText(container)).toContain("使用");

        await fireEvent.input(container.querySelector('[data-testid="form-service"] [data-testid="field-name"]') as HTMLElement, {
            target: { value: "定价服务 PricingService" }
        });
        await fireEvent.input(container.querySelector('[data-testid="form-service"] [data-testid="field-description"]') as HTMLElement, {
            target: { value: "服务说明" }
        });
        await flush();
        expect(treeNames(container, "tree-service")).toEqual(["定价服务 PricingService"]);
        expect(previewText(container)).toContain("定价服务");
        expect(store.getState().file.model.domainServices[0].description).toBe("服务说明");

        const nameInput = container.querySelector('[data-testid="form-service"] [data-testid="field-name"]') as HTMLInputElement;
        await fireEvent.input(nameInput, { target: { value: "" } });
        await flush();
        expect(container.querySelector('[data-testid="form-service"] [data-testid="name-error"]')?.textContent).toBe("名称不能为空");
        await fireEvent.input(nameInput, { target: { value: "定价服务 PricingService" } });
        await flush();

        await fireEvent.click(container.querySelector('[data-testid="form-service"] [data-testid="delete"]') as HTMLElement);
        await flush();
        expect(container.querySelector('[data-testid="confirm-dialog"]')?.textContent).toContain("删除领域服务「定价服务 PricingService」？");
        await fireEvent.click(container.querySelector('[data-testid="confirm-ok"]') as HTMLElement);
        await flush();
        expect(store.getState().file.model.domainServices.map((service) => service.id)).toEqual(["svc-allocation"]);
        expect(treeNames(container, "tree-service")).toEqual([]);
        expect(previewText(container)).not.toContain("定价服务");
    });

    it("edits aggregate references: self-reference error, label live preview, delete and add", async () => {
        const { store, rendered } = await mountPanel({ model: createSampleModel() });
        const { container } = rendered;
        await openDomain(container);

        await fireEvent.click(container.querySelector('[data-testid="tree-reference"] .ddd-tmain') as HTMLElement);
        await flush();
        const form = container.querySelector('[data-testid="form-reference"]') as HTMLElement;
        expect((form.querySelector('[data-testid="field-from"]') as HTMLSelectElement).value).toBe("agg-order");
        expect((form.querySelector('[data-testid="field-to"]') as HTMLSelectElement).value).toBe("agg-customer");
        expect((form.querySelector('[data-testid="field-label"]') as HTMLInputElement).value).toBe("customerId");

        await fireEvent.change(form.querySelector('[data-testid="field-to"]') as HTMLElement, { target: { value: "agg-order" } });
        await flush();
        expect(container.querySelector('[data-testid="reference-self-error"]')?.textContent).toBe("聚合不能引用自己。");
        expect(previewText(container)).not.toContain("引用 · customerId");
        expect(container.querySelectorAll('[data-testid="preview-svg"] line[stroke-dasharray="5 4"]').length).toBe(0);

        await fireEvent.change(container.querySelector('[data-testid="field-to"]') as HTMLElement, { target: { value: "agg-customer" } });
        await flush();
        expect(container.querySelector('[data-testid="reference-self-error"]')).toBeNull();
        await fireEvent.input(container.querySelector('[data-testid="field-label"]') as HTMLElement, { target: { value: "orderId" } });
        await fireEvent.input(container.querySelector('[data-testid="field-note"]') as HTMLElement, { target: { value: "仅记录" } });
        await flush();
        expect(store.getState().file.model.aggregateReferences[0]).toMatchObject({ label: "orderId", note: "仅记录" });
        expect(previewText(container)).toContain("引用 · orderId");
        expect(previewText(container)).not.toContain("仅记录");
        expect(treeSubs(container, "tree-reference")).toEqual(["orderId"]);

        await fireEvent.click(form.querySelector('[data-testid="delete"]') as HTMLElement);
        await flush();
        const dialog = container.querySelector('[data-testid="confirm-dialog"]') as HTMLElement;
        expect(dialog.textContent).toContain("删除这条聚合间引用？");
        expect(dialog.textContent).toContain("「订单 Order → 客户 Customer」");
        await fireEvent.click(container.querySelector('[data-testid="confirm-ok"]') as HTMLElement);
        await flush();
        expect(store.getState().file.model.aggregateReferences).toEqual([]);
        expect(treeNames(container, "tree-reference")).toEqual([]);

        const addRef = container.querySelector('[data-testid="add-reference"]') as HTMLButtonElement;
        expect(addRef.disabled).toBe(false);
        await fireEvent.click(addRef);
        await flush();
        expect(store.getState().file.model.aggregateReferences[0]).toMatchObject({
            contextId: "ctx-order",
            fromAggregateId: "agg-order",
            toAggregateId: "agg-customer"
        });
        expect(container.querySelector('[data-testid="form-reference"]')).not.toBeNull();
        expect(container.querySelectorAll('[data-testid="tree-reference"]')).toHaveLength(1);
        // the reverse pair is also free; a third click finds no pair left and toasts
        await fireEvent.click(container.querySelector('[data-testid="add-reference"]') as HTMLElement);
        await flush();
        expect(store.getState().file.model.aggregateReferences).toHaveLength(2);
        await fireEvent.click(container.querySelector('[data-testid="add-reference"]') as HTMLElement);
        await flush();
        expect(container.querySelector('[data-testid="toast"]')?.textContent).toContain("已有引用覆盖了所有聚合对");
        expect(store.getState().file.model.aggregateReferences).toHaveLength(2);
    });

    it("disables new aggregate reference with fewer than 2 aggregates in the current context", async () => {
        const model = createEmptyModel("m");
        model.contexts = [{ id: "c", name: "C", type: "CORE" }];
        model.aggregates = [{ id: "a", contextId: "c", name: "A", entities: [], valueObjects: [], events: [], repository: null }];
        const { rendered } = await mountPanel({ model });
        const { container } = rendered;
        await openDomain(container, "c");
        const addRef = container.querySelector('[data-testid="add-reference"]') as HTMLButtonElement;
        expect(addRef.disabled).toBe(true);
        expect(addRef.getAttribute("title")).toBe("至少需要 2 个聚合");
    });
});

describe("ModelPanel · attribute / method quick entry (AC-19)", () => {
    beforeEach(() => useZh());

    it("adds attributes and methods from the aggregate form without touching the preview", async () => {
        const { store, rendered } = await mountPanel({ model: createSampleModel() });
        const { container } = rendered;
        await openDomain(container);
        const svgBefore = container.querySelector('[data-testid="preview-svg"]')?.innerHTML;

        expect(container.querySelector('[data-testid="list-count-attributes"]')?.textContent).toBe("4");
        expect(container.querySelector('[data-testid="list-count-methods"]')?.textContent).toBe("3");

        const attrQuick = container.querySelector('[data-testid="list-editor-attributes"] input[data-role="quick"]') as HTMLInputElement;
        attrQuick.focus();
        await fireEvent.input(attrQuick, { target: { value: "  note: string  " } });
        await fireEvent.keyDown(attrQuick, { key: "Enter" });
        await flush();
        expect(store.getState().file.model.aggregates[0].attributes).toEqual([
            "id: OrderId",
            "customerId: CustomerId",
            "status: OrderStatus",
            "totalAmount: Money",
            "note: string"
        ]);
        expect(container.querySelector('[data-testid="list-count-attributes"]')?.textContent).toBe("5");
        expect(container.querySelector('[data-testid="toast"]')?.textContent).toBe("已添加");
        const quickAfter = container.querySelector('[data-testid="list-editor-attributes"] input[data-role="quick"]') as HTMLInputElement;
        expect(quickAfter.value).toBe("");
        expect(document.activeElement).toBe(quickAfter);

        const methodQuick = container.querySelector('[data-testid="list-editor-methods"] input[data-role="quick"]') as HTMLInputElement;
        await fireEvent.input(methodQuick, { target: { value: "removeItem(id): void" } });
        await fireEvent.keyDown(methodQuick, { key: "Enter" });
        await flush();
        expect(store.getState().file.model.aggregates[0].methods).toContain("removeItem(id): void");

        expect(container.querySelector('[data-testid="preview-svg"]')?.innerHTML).toBe(svgBefore);
    });

    it("inline Enter inserts a row, Backspace on an empty row removes it, and rows can be edited, reordered and deleted", async () => {
        const { store, rendered } = await mountPanel({ model: createSampleModel() });
        const { container } = rendered;
        await openDomain(container);
        const row = (index: number) =>
            container.querySelector(`[data-testid="list-editor-attributes"] input[data-role="inline"][data-idx="${index}"]`) as HTMLInputElement;
        const rows = () => Array.from(container.querySelectorAll('[data-testid="list-editor-attributes"] input[data-role="inline"]'));

        row(0).focus();
        await fireEvent.keyDown(row(0), { key: "Enter" });
        await tick();
        await flush();
        await tick();
        expect(store.getState().file.model.aggregates[0].attributes?.[1]).toBe("");
        expect(rows()).toHaveLength(5);
        expect(document.activeElement).toBe(row(1));

        await fireEvent.keyDown(row(1), { key: "Backspace" });
        await tick();
        await flush();
        await tick();
        expect(store.getState().file.model.aggregates[0].attributes).toHaveLength(4);
        expect(rows()).toHaveLength(4);
        expect(document.activeElement).toBe(row(0));

        await fireEvent.input(row(0), { target: { value: "orderId: OrderId" } });
        await flush();
        expect(store.getState().file.model.aggregates[0].attributes?.[0]).toBe("orderId: OrderId");

        const rowButtons = (index: number) =>
            Array.from(container.querySelectorAll(`[data-testid="list-row-attributes-${index}"] button`)) as HTMLButtonElement[];
        await fireEvent.click(rowButtons(0)[1]);
        await flush();
        expect(store.getState().file.model.aggregates[0].attributes?.slice(0, 2)).toEqual(["customerId: CustomerId", "orderId: OrderId"]);
        await fireEvent.click(rowButtons(3)[2]);
        await flush();
        expect(store.getState().file.model.aggregates[0].attributes).toHaveLength(3);

        const long = "k".repeat(81);
        await fireEvent.input(row(0), { target: { value: long } });
        await flush();
        expect(container.querySelector('[data-testid="list-warn-attributes"]')).not.toBeNull();
        expect(store.getState().file.model.aggregates[0].attributes?.[0]).toBe(long);
    });

    it("invariants textarea keeps a trailing newline while typing and updates the card bullets live", async () => {
        const { store, rendered } = await mountPanel({ model: createSampleModel() });
        const { container } = rendered;
        await openDomain(container);
        const textarea = container.querySelector('[data-testid="field-invariants"]') as HTMLTextAreaElement;
        expect(textarea.value).toBe("订单至少包含 1 个订单项\n已支付订单不可修改商品或金额\n订单总金额 = 各订单项小计之和");

        await fireEvent.input(textarea, { target: { value: "规则一\n" } });
        await flush();
        expect(textarea.value).toBe("规则一\n");
        expect(store.getState().file.model.aggregates[0].invariants).toEqual(["规则一"]);
        expect(previewText(container)).toContain("• 规则一");
        expect(previewText(container)).not.toContain("订单至少包含 1 个订单项");

        await fireEvent.input(textarea, { target: { value: "规则一\n规则二\n\n规则三" } });
        await flush();
        expect(store.getState().file.model.aggregates[0].invariants).toEqual(["规则一", "规则二", "规则三"]);
        expect(previewText(container)).toContain("• 规则二");
        expect(previewText(container)).toContain("• 规则三");
    });

    it("entity and value object forms have their own attributes / methods list editors", async () => {
        const { store, rendered } = await mountPanel({ model: createSampleModel() });
        const { container } = rendered;
        await openDomain(container);

        await fireEvent.click(container.querySelector('[data-testid="tree-entity"] .ddd-tmain') as HTMLElement);
        await flush();
        expect(container.querySelector('[data-testid="list-count-attributes"]')?.textContent).toBe("3");
        expect(container.querySelector('[data-testid="list-count-methods"]')?.textContent).toBe("1");
        const quick = container.querySelector('[data-testid="form-entity"] [data-testid="list-editor-attributes"] input[data-role="quick"]') as HTMLInputElement;
        await fireEvent.input(quick, { target: { value: "sku: string" } });
        await fireEvent.keyDown(quick, { key: "Enter" });
        await flush();
        expect(store.getState().file.model.aggregates[0].entities[0].attributes).toEqual([
            "productId: ProductId",
            "quantity: int",
            "unitPrice: Money",
            "sku: string"
        ]);

        await fireEvent.click(container.querySelector('[data-testid="tree-vo"] .ddd-tmain') as HTMLElement);
        await flush();
        expect(container.querySelector('[data-testid="list-count-attributes"]')?.textContent).toBe("1");
        expect(container.querySelector('[data-testid="list-count-methods"]')?.textContent).toBe("0");
        const voQuick = container.querySelector('[data-testid="form-vo"] [data-testid="list-editor-methods"] input[data-role="quick"]') as HTMLInputElement;
        await fireEvent.input(voQuick, { target: { value: "equals(other): bool" } });
        await fireEvent.keyDown(voQuick, { key: "Enter" });
        await flush();
        expect(store.getState().file.model.aggregates[0].valueObjects[0].methods).toEqual(["equals(other): bool"]);
    });
});

describe("ModelPanel · English UI (AC-15 / i18n)", () => {
    beforeEach(() => useEn());
    afterEach(() => useZh());

    it("renders fixed UI text and preview labels in English while keeping user data as entered", async () => {
        const { rendered } = await mountPanel({ model: createSampleModel(), lang: "en_US" });
        const { container } = rendered;
        expect(container.querySelector('[data-testid="view-map"]')?.textContent).toBe("Context Map");
        expect(container.querySelector('[data-testid="view-domain"]')?.textContent).toBe("Domain Model");
        expect(container.querySelector('[data-testid="export-button"]')?.textContent).toBe("Export .drawio");
        expect(container.querySelector('[data-testid="preview-caption"]')?.textContent).toBe(
            "Live preview · Context map (identical to export page 1)"
        );
        expect(treeText(container)).toContain("Bounded contexts");
        expect(treeText(container)).toContain("Relationships");
        expect(container.querySelector('[data-testid="add-context"]')?.textContent).toBe("＋ New context");
        expect(container.querySelector('[data-testid="add-relationship"]')?.textContent).toBe("＋ New relationship");
        expect(container.querySelector('[data-testid="save-status"]')?.textContent).toMatch(/^Saved \d{2}:\d{2}$/);
        const mapText = previewText(container);
        expect(mapText).toContain("Core");
        expect(mapText).toContain("Supporting");
        expect(mapText).toContain("Generic");
        expect(mapText).toContain("Customer/Supplier (C/S)");
        expect(mapText).toContain("Legend");
        expect(mapText).toContain("订单");

        await fireEvent.click(container.querySelector('[data-testid="view-domain"]') as HTMLElement);
        await flush();
        expect(container.querySelector('[data-testid="preview-caption"]')?.textContent).toBe(
            "Live preview · Domain model — 订单 (export page 2 includes every context with content)"
        );
        const domainText = previewText(container);
        expect(domainText).toContain("Aggregate Root");
        expect(container.querySelector('[data-testid="form-aggregate"] .ddd-fkind')?.textContent).toBe("Aggregate (aggregate root)");
        expect(domainText).toContain("Invariants");
        expect(domainText).toContain("references · customerId");

        await fireEvent.click(container.querySelector('[data-testid="view-map"]') as HTMLElement);
        await flush();
        await fireEvent.click(container.querySelector('[data-testid="form-context"] [data-testid="delete"]') as HTMLElement);
        await flush();
        const lines = Array.from(container.querySelectorAll('[data-testid="confirm-line"]')).map((el) => el.textContent?.trim());
        expect(lines[0]).toBe("Delete context “订单”?");
        expect(lines[1]).toBe("2 aggregate(s), 1 domain service(s) and 3 relationship(s) under it will be deleted as well.");
    });
});
