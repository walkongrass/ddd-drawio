import { fireEvent, within } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSampleModel } from "@/model/ddd/sample";
import { createEmptyModel, type Model } from "@/model/ddd/types";
import { flush, mountPanel, useZh } from "./helpers";
import { openDomain, previewText, treeNames } from "./panelDom";

interface FakeRect {
    left: number;
    top: number;
    width: number;
    height: number;
}

/**
 * jsdom has no layout: fake the stage / canvas / node geometry and
 * document.elementFromPoint so the pointer drag state machine can run.
 */
function installPointerEnvironment(container: HTMLElement) {
    const stage = container.querySelector('[data-testid="preview-stage"]') as HTMLElement;
    const canvas = container.querySelector('[data-testid="canvas"]') as HTMLElement;
    const originalElementFromPoint = document.elementFromPoint;
    let hoveredKey: string | null = null;

    const toRect = (rect: FakeRect): DOMRect =>
        ({
            ...rect,
            right: rect.left + rect.width,
            bottom: rect.top + rect.height,
            x: rect.left,
            y: rect.top,
            toJSON: () => ({})
        }) as DOMRect;

    stage.getBoundingClientRect = () => toRect({ left: 0, top: 0, width: 800, height: 600 });
    canvas.getBoundingClientRect = () => toRect({ left: 0, top: 0, width: 800, height: 630 });
    const stubNodeRects = (): void => {
        Array.from(stage.querySelectorAll("g[data-node]")).forEach((el, index) => {
            const rect = { left: 40 + index * 170, top: 60 + (index % 2) * 200, width: 120, height: 80 };
            (el as unknown as HTMLElement).getBoundingClientRect = () => toRect(rect);
        });
    };
    stubNodeRects();

    (document as unknown as { elementFromPoint: unknown }).elementFromPoint = vi.fn(() => {
        if (hoveredKey !== null) {
            const el = stage.querySelector(`g[data-node="${hoveredKey}"]`);
            if (el) {
                return el;
            }
        }
        return stage;
    });

    const node = (key: string): Element => {
        const el = stage.querySelector(`g[data-node="${key}"]`);
        if (!el) {
            throw new Error(`preview node not found: ${key}`);
        }
        return el;
    };

    return {
        stage,
        canvas,
        node,
        hover: (key: string | null): void => {
            hoveredKey = key;
        },
        /** Resolves the element the preview will see under the pointer. */
        under: (): Element | null => (hoveredKey !== null ? stage.querySelector(`g[data-node="${hoveredKey}"]`) : null),
        restore: (): void => {
            (document as unknown as { elementFromPoint: unknown }).elementFromPoint = originalElementFromPoint;
            // stubNodeRects is deliberately left on replaced nodes only; nothing global to undo.
            stubNodeRects();
        }
    };
}

type Env = ReturnType<typeof installPointerEnvironment>;

async function dragStart(env: Env, key: string, x = 100, y = 100): Promise<void> {
    await fireEvent.pointerDown(env.node(key), { button: 0, clientX: x, clientY: y, pointerId: 1 });
}

async function dragMove(env: Env, hoverKey: string | null, x = 150, y = 120): Promise<void> {
    env.hover(hoverKey);
    await fireEvent.pointerMove(window, { clientX: x, clientY: y, pointerId: 1 });
}

async function dragEnd(env: Env, hoverKey: string | null, x = 150, y = 120): Promise<void> {
    env.hover(hoverKey);
    await fireEvent.pointerUp(window, { clientX: x, clientY: y, pointerId: 1 });
}

function ghost(container: HTMLElement): HTMLElement | null {
    return container.querySelector('[data-testid="link-ghost"]') as HTMLElement | null;
}

function popover(container: HTMLElement): HTMLElement | null {
    return container.querySelector('[data-testid="link-popover"]') as HTMLElement | null;
}

function toastText(container: HTMLElement): string {
    return container.querySelector('[data-testid="toast"]')?.textContent?.trim() ?? "";
}

function nodeClass(env: Env, key: string): string {
    return env.node(key).getAttribute("class") ?? "";
}

function mapModel(): Model {
    // 订单 a → 支付 c exists; a–b and b–c are free.
    const model = createEmptyModel("拖拽连线");
    model.contexts = [
        { id: "a", name: "订单", code: "Ordering", type: "CORE" },
        { id: "b", name: "库存", code: "Inventory", type: "SUPPORTING" },
        { id: "c", name: "支付", code: "Payment", type: "GENERIC" }
    ];
    model.relationships = [{ id: "r-ac", fromContextId: "a", toContextId: "c", pattern: "CUSTOMER_SUPPLIER", label: "下单" }];
    return model;
}

describe("ModelPanel · quick link drag in the context map preview (AC-20)", () => {
    let env: Env | null = null;
    beforeEach(() => useZh());
    afterEach(() => {
        env?.restore();
        env = null;
    });

    it("drags 订单 → 库存: ghost line, legal highlight, creation, selection, toast and popover", async () => {
        const { store, rendered } = await mountPanel({ model: mapModel() });
        const { container } = rendered;
        env = installPointerEnvironment(container);

        await dragStart(env, "ctx:a");
        env.hover("ctx:b");
        await fireEvent.pointerMove(window, { clientX: 130, clientY: 100, pointerId: 1 });
        // crossed the 5px threshold: ghost line appears, cursor over b → legal (blue, lnk-ok)
        expect(ghost(container)).not.toBeNull();
        expect(ghost(container)?.getAttribute("data-target")).toBe("ctx:b");
        expect(ghost(container)?.getAttribute("data-ok")).toBe("true");
        expect(ghost(container)?.querySelector("line")?.getAttribute("stroke")).toBe("#3575f0");
        expect(nodeClass(env, "ctx:b")).toContain("lnk-ok");
        expect(nodeClass(env, "ctx:a")).not.toContain("lnk-ok");
        // nothing has been created yet
        expect(store.getState().file.model.relationships).toHaveLength(1);
        expect(popover(container)).toBeNull();

        await dragEnd(env, "ctx:b", 150, 100);
        await flush();

        const relationships = store.getState().file.model.relationships;
        expect(relationships).toHaveLength(2);
        const created = relationships[1];
        expect(created).toMatchObject({
            fromContextId: "a", // dragged out = downstream / consumer
            toContextId: "b", // dropped on = upstream / supplier
            pattern: "CUSTOMER_SUPPLIER",
            label: ""
        });
        expect(ghost(container)).toBeNull();
        expect(toastText(container)).toBe("已新建映射关系：订单 → 库存");

        // left tree + right form select the new relationship
        const rows = container.querySelectorAll('[data-testid="tree-relationship"]');
        expect(rows).toHaveLength(2);
        expect(rows[1].className).toContain("on");
        const form = container.querySelector('[data-testid="form-relationship"]') as HTMLElement;
        expect(form).not.toBeNull();
        expect(form.querySelector('[data-testid="form-title"]')?.textContent).toBe("客户-供应商 C/S");
        expect((form.querySelector('[data-testid="field-from"]') as HTMLSelectElement).value).toBe("a");
        expect((form.querySelector('[data-testid="field-to"]') as HTMLSelectElement).value).toBe("b");

        // popover at the drop point with direction summary, 8 pattern pills, note input, undo/done
        const pop = popover(container) as HTMLElement;
        expect(pop.getAttribute("data-kind")).toBe("relationship");
        expect(pop.textContent).toContain("新建映射关系");
        expect(pop.querySelector(".ddd-lp-dir")?.textContent).toContain("订单");
        expect(pop.querySelector(".ddd-lp-dir")?.textContent).toContain("库存");
        expect(pop.querySelectorAll(".ddd-lp-pat")).toHaveLength(8);
        expect(pop.querySelector(".ddd-lp-pat.on")?.textContent).toBe("客户-供应商 C/S");
        expect(pop.querySelector(".ddd-lp-hint")?.textContent).toContain("拖出 = 下游（消费方）");
    });

    it("popover actions: pattern pills (remembered next time), note input, swap, done and undo", async () => {
        const { store, rendered } = await mountPanel({ model: mapModel() });
        const { container } = rendered;
        env = installPointerEnvironment(container);

        await dragStart(env, "ctx:a");
        await dragMove(env, "ctx:b");
        await dragEnd(env, "ctx:b");
        await flush();
        const createdId = store.getState().file.model.relationships[1].id;
        const pop = () => popover(container) as HTMLElement;

        // pattern pill → immediate effect
        await fireEvent.click(within(pop()).getByText("防腐层 ACL"));
        await flush();
        expect(store.getState().file.model.relationships.find((rel) => rel.id === createdId)?.pattern).toBe("ANTICORRUPTION_LAYER");
        expect(pop().querySelector('[data-pattern="ANTICORRUPTION_LAYER"]')?.getAttribute("aria-pressed")).toBe("true");
        expect(pop().querySelector('[data-pattern="CUSTOMER_SUPPLIER"]')?.getAttribute("aria-pressed")).toBe("false");
        expect(previewText(container)).toContain("防腐层 ACL");

        // note input → model label + preview second line + form input in sync
        const noteInput = pop().querySelector("input") as HTMLInputElement;
        await fireEvent.input(noteInput, { target: { value: "锁定库存" } });
        await flush();
        expect(store.getState().file.model.relationships.find((rel) => rel.id === createdId)?.label).toBe("锁定库存");
        expect(previewText(container)).toContain("锁定库存");
        expect((container.querySelector('[data-testid="field-label"]') as HTMLInputElement).value).toBe("锁定库存");

        // swap ends keeps the pattern and the label
        await fireEvent.click(within(pop()).getByTitle("互换两端"));
        await flush();
        const swapped = store.getState().file.model.relationships.find((rel) => rel.id === createdId)!;
        expect(swapped.fromContextId).toBe("b");
        expect(swapped.toContextId).toBe("a");
        expect(swapped.pattern).toBe("ANTICORRUPTION_LAYER");
        expect(swapped.label).toBe("锁定库存");
        expect(pop().querySelector(".ddd-lp-dir")?.textContent?.trim().startsWith("库存")).toBe(true);

        // done closes the popover; the link stays
        await fireEvent.click(pop().querySelector('[data-testid="link-done"]') as HTMLElement);
        await flush();
        expect(popover(container)).toBeNull();
        expect(store.getState().file.model.relationships).toHaveLength(2);
        expect(container.querySelector('[data-testid="field-label"]')).not.toBeNull();

        // second drag reuses the last chosen pattern (ACL)
        await dragStart(env, "ctx:b");
        await dragMove(env, "ctx:c");
        await dragEnd(env, "ctx:c");
        await flush();
        const second = store.getState().file.model.relationships[2];
        expect(second).toMatchObject({ fromContextId: "b", toContextId: "c", pattern: "ANTICORRUPTION_LAYER" });
        expect(toastText(container)).toBe("已新建映射关系：库存 → 支付");

        // undo removes only the link created by this drag
        await fireEvent.click(pop().querySelector('[data-testid="link-undo"]') as HTMLElement);
        await flush();
        expect(popover(container)).toBeNull();
        expect(store.getState().file.model.relationships.map((rel) => rel.id)).toEqual(["r-ac", createdId]);
        expect(toastText(container)).toBe("已撤销这条连线");
        expect(container.querySelectorAll('[data-testid="tree-relationship"]')).toHaveLength(2);
    });

    it("highlights illegal targets red, refuses duplicates / self / blank drops with readable toasts", async () => {
        const { store, rendered } = await mountPanel({ model: mapModel() });
        const { container } = rendered;
        env = installPointerEnvironment(container);

        // existing pair → illegal target
        await dragStart(env, "ctx:a");
        env.hover("ctx:c");
        await fireEvent.pointerMove(window, { clientX: 150, clientY: 120, pointerId: 1 });
        expect(ghost(container)?.getAttribute("data-target")).toBe("ctx:c");
        expect(ghost(container)?.getAttribute("data-ok")).toBe("false");
        expect(ghost(container)?.querySelector("line")?.getAttribute("stroke")).toBe("#c0392b");
        expect(nodeClass(env, "ctx:c")).toContain("lnk-bad");
        await dragEnd(env, "ctx:c", 150, 120);
        await flush();
        expect(toastText(container)).toBe("这两个上下文之间已有关系（每对上下文仅允许 1 条）");
        expect(store.getState().file.model.relationships).toHaveLength(1);
        expect(popover(container)).toBeNull();
        expect(ghost(container)).toBeNull();

        // hover back to self: no target highlight at all
        await dragStart(env, "ctx:a");
        await dragMove(env, "ctx:c");
        env.hover("ctx:a");
        await fireEvent.pointerMove(window, { clientX: 110, clientY: 110, pointerId: 1 });
        expect(ghost(container)?.getAttribute("data-target")).toBe("");
        expect(nodeClass(env, "ctx:a")).not.toContain("lnk-bad");
        // released on itself: nothing happens, no toast
        const toastBefore = toastText(container);
        await dragEnd(env, "ctx:a", 110, 110);
        await flush();
        expect(store.getState().file.model.relationships).toHaveLength(1);
        expect(toastText(container)).toBe(toastBefore);
        expect(popover(container)).toBeNull();

        // dropped on blank canvas
        await dragStart(env, "ctx:a");
        await dragMove(env, "ctx:b");
        env.hover(null);
        await fireEvent.pointerMove(window, { clientX: 700, clientY: 500, pointerId: 1 });
        expect(ghost(container)?.getAttribute("data-target")).toBe("");
        await dragEnd(env, null, 700, 500);
        await flush();
        expect(toastText(container)).toBe("拖到另一个节点上松开即可连线");
        expect(store.getState().file.model.relationships).toHaveLength(1);
        expect(popover(container)).toBeNull();
    });

    it("a press that moves less than 5px is a click and selects the node; Esc cancels an active drag", async () => {
        const { store, rendered } = await mountPanel({ model: mapModel() });
        const { container } = rendered;
        env = installPointerEnvironment(container);

        // press + tiny move + release = click: selects 支付
        await dragStart(env, "ctx:c", 100, 100);
        await dragMove(env, "ctx:c", 103, 102); // hypot(3,2) < 5
        expect(ghost(container)).toBeNull();
        await dragEnd(env, "ctx:c", 103, 102);
        await flush();
        expect(container.querySelector('[data-testid="form-context"] [data-testid="form-title"]')?.textContent).toBe("支付");
        expect(nodeClass(env, "ctx:c")).toContain("is-selected");
        expect(store.getState().file.model.relationships).toHaveLength(1);

        // Esc while dragging cancels: no ghost, no creation on release
        await dragStart(env, "ctx:a");
        await dragMove(env, "ctx:b");
        expect(ghost(container)).not.toBeNull();
        await fireEvent.keyDown(window, { key: "Escape" });
        await flush();
        expect(ghost(container)).toBeNull();
        await dragEnd(env, "ctx:b");
        await flush();
        expect(store.getState().file.model.relationships).toHaveLength(1);
        expect(popover(container)).toBeNull();
    });

    it("closes the popover on Esc and on the ✕ button while keeping the link", async () => {
        const { store, rendered } = await mountPanel({ model: mapModel() });
        const { container } = rendered;
        env = installPointerEnvironment(container);

        await dragStart(env, "ctx:a");
        await dragMove(env, "ctx:b");
        await dragEnd(env, "ctx:b");
        await flush();
        expect(popover(container)).not.toBeNull();
        await fireEvent.keyDown(window, { key: "Escape" });
        await flush();
        expect(popover(container)).toBeNull();
        expect(store.getState().file.model.relationships).toHaveLength(2);

        // remove the link through the tree + form to free the pair again
        await fireEvent.click(container.querySelectorAll('[data-testid="tree-relationship"] .ddd-tmain')[1] as HTMLElement);
        await flush();
        await fireEvent.click(container.querySelector('[data-testid="form-relationship"] [data-testid="delete"]') as HTMLElement);
        await flush();
        await fireEvent.click(container.querySelector('[data-testid="confirm-ok"]') as HTMLElement);
        await flush();
        expect(store.getState().file.model.relationships).toHaveLength(1);

        await dragStart(env, "ctx:a");
        await dragMove(env, "ctx:b");
        await dragEnd(env, "ctx:b");
        await flush();
        expect(popover(container)).not.toBeNull();
        await fireEvent.click(popover(container)?.querySelector(".ddd-pmx") as HTMLElement);
        await flush();
        expect(popover(container)).toBeNull();
        expect(store.getState().file.model.relationships).toHaveLength(2);
    });

    it("closes the popover on blank canvas press and on switching views, keeping the link", async () => {
        // fresh mount so the free pair a–b is available
        const { store, rendered } = await mountPanel({ model: mapModel() });
        const { container } = rendered;
        env = installPointerEnvironment(container);

        await dragStart(env, "ctx:a");
        await dragMove(env, "ctx:b");
        await dragEnd(env, "ctx:b");
        await flush();
        expect(popover(container)).not.toBeNull();
        const countAfterCreate = store.getState().file.model.relationships.length;

        // blank press on the stage (not on a node)
        await fireEvent.pointerDown(env.stage, { button: 0, clientX: 700, clientY: 500 });
        await flush();
        expect(popover(container)).toBeNull();
        expect(store.getState().file.model.relationships).toHaveLength(countAfterCreate);

        // undo the created link so we can drag again, then switch view to close
        await fireEvent.click(container.querySelectorAll('[data-testid="tree-relationship"] .ddd-tmain')[1] as HTMLElement);
        await flush();
        await fireEvent.click(container.querySelector('[data-testid="form-relationship"] [data-testid="delete"]') as HTMLElement);
        await flush();
        await fireEvent.click(container.querySelector('[data-testid="confirm-ok"]') as HTMLElement);
        await flush();
        expect(store.getState().file.model.relationships).toHaveLength(1);

        await dragStart(env, "ctx:a");
        await dragMove(env, "ctx:b");
        await dragEnd(env, "ctx:b");
        await flush();
        expect(popover(container)).not.toBeNull();
        await fireEvent.click(container.querySelector('[data-testid="view-domain"]') as HTMLElement);
        await flush();
        expect(popover(container)).toBeNull();
        expect(store.getState().file.model.relationships).toHaveLength(2);
    });
});

describe("ModelPanel · quick link drag in the domain model preview (AC-21)", () => {
    let env: Env | null = null;
    beforeEach(() => useZh());
    afterEach(() => {
        env?.restore();
        env = null;
    });

    it("drags aggregate → aggregate to create a reference, edits the label, swaps, undoes; rejects same-direction duplicates", async () => {
        const { store, rendered } = await mountPanel({ model: createSampleModel() });
        const { container } = rendered;
        await openDomain(container);
        env = installPointerEnvironment(container);

        // existing ref: agg-order → agg-customer (customerId). Drag the reverse: agg-customer → agg-order.
        await dragStart(env, "agg:agg-customer");
        env.hover("agg:agg-order");
        await fireEvent.pointerMove(window, { clientX: 150, clientY: 120, pointerId: 1 });
        expect(ghost(container)?.getAttribute("data-target")).toBe("agg:agg-order");
        expect(ghost(container)?.getAttribute("data-ok")).toBe("true");
        expect(nodeClass(env, "agg:agg-order")).toContain("lnk-ok");
        await dragEnd(env, "agg:agg-order", 150, 120);
        await flush();

        let refs = store.getState().file.model.aggregateReferences;
        expect(refs).toHaveLength(2);
        const created = refs[1];
        expect(created).toMatchObject({
            contextId: "ctx-order",
            fromAggregateId: "agg-customer",
            toAggregateId: "agg-order",
            label: ""
        });
        expect(toastText(container)).toBe("已新建聚合间引用：客户 Customer → 订单 Order");
        const pop = () => popover(container) as HTMLElement;
        expect(pop().getAttribute("data-kind")).toBe("reference");
        expect(pop().textContent).toContain("新建聚合间引用");
        expect(pop().querySelector(".ddd-lp-dir")?.textContent).toContain("客户 Customer");
        expect(pop().querySelector(".ddd-lp-dir")?.textContent).toContain("订单 Order");
        expect(pop().querySelectorAll(".ddd-lp-pat")).toHaveLength(0);
        // selected in tree + form
        expect(container.querySelectorAll('[data-testid="tree-reference"]')).toHaveLength(2);
        expect(container.querySelector('[data-testid="form-reference"]')).not.toBeNull();

        // label input → "引用 · orderId" in the preview
        const labelInput = pop().querySelector("input") as HTMLInputElement;
        await fireEvent.input(labelInput, { target: { value: "orderId" } });
        await flush();
        expect(store.getState().file.model.aggregateReferences[1].label).toBe("orderId");
        expect(previewText(container)).toContain("引用 · orderId");
        expect(previewText(container)).toContain("引用 · customerId");

        // swap → now same direction as ref-1, both labels merge into one edge
        await fireEvent.click(within(pop()).getByTitle("互换两端"));
        await flush();
        refs = store.getState().file.model.aggregateReferences;
        expect(refs[1]).toMatchObject({ fromAggregateId: "agg-order", toAggregateId: "agg-customer" });
        expect(previewText(container)).toContain("引用 · orderId");
        expect(previewText(container)).toContain("引用 · customerId");
        expect(container.querySelectorAll('[data-testid="preview-svg"] line[stroke-dasharray="5 4"]').length).toBe(1);

        // undo removes the created reference (with its label) and keeps the original one
        await fireEvent.click(pop().querySelector('[data-testid="link-undo"]') as HTMLElement);
        await flush();
        expect(popover(container)).toBeNull();
        expect(store.getState().file.model.aggregateReferences.map((ref) => ref.id)).toEqual(["ref-1"]);
        expect(previewText(container)).toContain("引用 · customerId");
        expect(previewText(container)).not.toContain("引用 · orderId");
        expect(toastText(container)).toBe("已撤销这条连线");

        // same-direction duplicate → red highlight + toast, nothing created
        await dragStart(env, "agg:agg-order");
        env.hover("agg:agg-customer");
        await fireEvent.pointerMove(window, { clientX: 200, clientY: 140, pointerId: 1 });
        expect(ghost(container)?.getAttribute("data-ok")).toBe("false");
        expect(nodeClass(env, "agg:agg-customer")).toContain("lnk-bad");
        await dragEnd(env, "agg:agg-customer", 200, 140);
        await flush();
        expect(toastText(container)).toBe("这两个聚合之间已有同方向的引用（可在右侧表单修改，或反向再连）");
        expect(store.getState().file.model.aggregateReferences).toHaveLength(1);
        expect(popover(container)).toBeNull();
    });

    it("drags service ↔ aggregate to add uses: non-anchor hint for an anchored service, anchored hint for a new one, duplicates rejected", async () => {
        const { store, rendered } = await mountPanel({ model: createSampleModel() });
        const { container } = rendered;
        await openDomain(container);
        env = installPointerEnvironment(container);

        // svc-pricing already uses agg-order (anchor). Dragging it to agg-customer adds a non-anchor use.
        await dragStart(env, "svc:svc-pricing");
        env.hover("agg:agg-customer");
        await fireEvent.pointerMove(window, { clientX: 150, clientY: 120, pointerId: 1 });
        expect(ghost(container)?.getAttribute("data-ok")).toBe("true");
        await dragEnd(env, "agg:agg-customer", 150, 120);
        await flush();

        let service = store.getState().file.model.domainServices.find((item) => item.id === "svc-pricing")!;
        expect(service.uses).toEqual(["agg-order", "agg-customer"]);
        expect(toastText(container)).toBe("已加入「使用的聚合」；图中「使用」虚线只画第一个有效聚合「订单 Order」");
        const pop = () => popover(container) as HTMLElement;
        expect(pop().getAttribute("data-kind")).toBe("use");
        expect(pop().textContent).toContain("已连接：领域服务使用聚合");
        expect(pop().querySelector(".ddd-lp-hint")?.textContent).toContain("只画第一个有效聚合「订单 Order」");
        expect(pop().querySelectorAll(".ddd-lp-pat")).toHaveLength(0);
        // service form is selected and its uses checkboxes are in sync
        expect(container.querySelector('[data-testid="form-service"]')).not.toBeNull();
        expect((container.querySelector('[data-testid="form-service"] [data-testid="uses-agg-customer"]') as HTMLInputElement).checked).toBe(true);

        // undo removes only the use added by this drag
        await fireEvent.click(pop().querySelector('[data-testid="link-undo"]') as HTMLElement);
        await flush();
        service = store.getState().file.model.domainServices.find((item) => item.id === "svc-pricing")!;
        expect(service.uses).toEqual(["agg-order"]);
        expect(popover(container)).toBeNull();
        expect(toastText(container)).toBe("已撤销这条连线");

        // already-used aggregate → rejected with a toast
        await dragStart(env, "agg:agg-order");
        env.hover("svc:svc-pricing");
        await fireEvent.pointerMove(window, { clientX: 150, clientY: 120, pointerId: 1 });
        expect(ghost(container)?.getAttribute("data-ok")).toBe("false");
        expect(nodeClass(env, "svc:svc-pricing")).toContain("lnk-bad");
        await dragEnd(env, "svc:svc-pricing", 150, 120);
        await flush();
        expect(toastText(container)).toBe("该领域服务已使用这个聚合");
        expect(popover(container)).toBeNull();

        // a new service (no uses yet) becomes anchored when linked to an aggregate
        await fireEvent.click(container.querySelector('[data-testid="add-service"]') as HTMLElement);
        await flush();
        const newService = store.getState().file.model.domainServices[2];
        expect(newService.name).toBe("新领域服务");
        await dragStart(env, `svc:${newService.id}`);
        await dragMove(env, "agg:agg-customer");
        await dragEnd(env, "agg:agg-customer");
        await flush();
        expect(store.getState().file.model.domainServices.find((item) => item.id === newService.id)?.uses).toEqual(["agg-customer"]);
        expect(toastText(container)).toBe("已连接：新领域服务 使用 客户 Customer");
        expect(pop().querySelector(".ddd-lp-hint")?.textContent).toContain("图中会画一条虚线箭头「使用」");
        expect(previewText(container)).toContain("使用");
    });

    it("never links domain events (toast reason) but a click selects them; clicks select aggregates and services", async () => {
        const { store, rendered } = await mountPanel({ model: createSampleModel() });
        const { container } = rendered;
        await openDomain(container);
        env = installPointerEnvironment(container);

        // dragging from an event is rejected
        await dragStart(env, "ev:ev-order-paid");
        env.hover("agg:agg-order");
        await fireEvent.pointerMove(window, { clientX: 150, clientY: 120, pointerId: 1 });
        expect(ghost(container)?.getAttribute("data-ok")).toBe("false");
        expect(nodeClass(env, "agg:agg-order")).toContain("lnk-bad");
        await dragEnd(env, "agg:agg-order", 150, 120);
        await flush();
        expect(toastText(container)).toBe("领域事件属于发出它的聚合，不能跨节点连线");
        expect(popover(container)).toBeNull();
        expect(store.getState().file.model.aggregateReferences).toHaveLength(1);

        // dragging onto an event is rejected too
        const before = toastText(container);
        await dragStart(env, "agg:agg-order");
        env.hover("ev:ev-order-paid");
        await fireEvent.pointerMove(window, { clientX: 180, clientY: 130, pointerId: 1 });
        expect(ghost(container)?.getAttribute("data-ok")).toBe("false");
        expect(nodeClass(env, "ev:ev-order-paid")).toContain("lnk-bad");
        await dragEnd(env, "ev:ev-order-paid", 180, 130);
        await flush();
        expect(toastText(container)).toBe("领域事件属于发出它的聚合，不能跨节点连线");
        expect(toastText(container)).toBe(before);
        expect(popover(container)).toBeNull();

        // click on an event selects it (tree + form)
        await dragStart(env, "ev:ev-order-paid", 100, 100);
        await dragEnd(env, "ev:ev-order-paid", 100, 100);
        await flush();
        expect(container.querySelector('[data-testid="form-event"] [data-testid="form-title"]')?.textContent).toBe("订单已支付 OrderPaid");
        expect(nodeClass(env, "ev:ev-order-paid")).toContain("is-selected");
        const selectedEventRows = Array.from(container.querySelectorAll('[data-testid="tree-event"]')).filter((row) =>
            (row as HTMLElement).className.split(/\s+/).includes("on")
        );
        expect(selectedEventRows.map((row) => row.getAttribute("data-id"))).toEqual(["ev-order-paid"]);

        // click on an aggregate selects it
        await dragStart(env, "agg:agg-customer", 100, 100);
        await dragEnd(env, "agg:agg-customer", 100, 100);
        await flush();
        expect(container.querySelector('[data-testid="form-aggregate"] [data-testid="form-title"]')?.textContent).toBe("客户 Customer");
        expect(nodeClass(env, "agg:agg-customer")).toContain("is-selected");

        // click on a service selects it
        await dragStart(env, "svc:svc-pricing", 100, 100);
        await dragEnd(env, "svc:svc-pricing", 100, 100);
        await flush();
        expect(container.querySelector('[data-testid="form-service"] [data-testid="form-title"]')?.textContent).toBe("订单定价服务 PricingService");
        expect(nodeClass(env, "svc:svc-pricing")).toContain("is-selected");

        // clicking a node while the popover is open closes the popover (link kept)
        await dragStart(env, "agg:agg-customer", 100, 100);
        await dragMove(env, "agg:agg-order");
        await dragEnd(env, "agg:agg-order");
        await flush();
        expect(popover(container)).not.toBeNull();
        expect(store.getState().file.model.aggregateReferences).toHaveLength(2);
        await dragStart(env, "svc:svc-pricing", 100, 100);
        await dragEnd(env, "svc:svc-pricing", 100, 100);
        await flush();
        expect(popover(container)).toBeNull();
        expect(store.getState().file.model.aggregateReferences).toHaveLength(2);
        expect(treeNames(container, "tree-service")).toEqual(["订单定价服务 PricingService"]);
    });
});
