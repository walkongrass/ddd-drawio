import { fireEvent, waitFor } from "@testing-library/svelte";
import { describe, expect, it } from "vitest";
import { createSampleModel } from "@/model/uml/sample";
import type { ClassRelation } from "@/model/uml/types";
import { byTestId, mountPanel, queryByTestId, svgTexts } from "./helpers";

const sample = createSampleModel;

async function openRelation(container: HTMLElement, relationId: string): Promise<void> {
    const edge = container.querySelector(`.uml-diagram [data-edge="${relationId}"]`);
    expect(edge, `edge ${relationId}`).not.toBeNull();
    await fireEvent.pointerDown(edge as Element, { button: 0 });
}

function getRelation(container: HTMLElement, store: { getState(): { file: { model: { relations: ClassRelation[] } } } }, id: string): ClassRelation | undefined {
    void container;
    return store.getState().file.model.relations.find((r) => r.id === id);
}

describe("RelationForm", () => {
    it("selecting an edge shows the relation form with allowed kinds only", async () => {
        const { container, store } = await mountPanel({ model: sample() });
        await openRelation(container, "e-order-pay");
        expect(byTestId(container, "form-title").textContent).toBe("订单 Order ──▷ 支付渠道 PaymentChannel");
        expect(container.querySelector(".uml-fkind")?.textContent).toContain("依赖");
        const kindSelect = container.querySelector('select[data-bind-change="edge.kind"]') as HTMLSelectElement;
        // class → interface: realization / association / directed association / dependency
        expect(Array.from(kindSelect.options).map((o) => o.value)).toEqual(["REALIZATION", "ASSOCIATION", "DIRECTED_ASSOCIATION", "DEPENDENCY"]);
        expect(kindSelect.value).toBe("DEPENDENCY");
        expect(byTestId(container, "rel-desc").textContent).toBe("使用方 → 被依赖方：虚线，开放箭头。类/接口之间均可。");
        const fromSelect = container.querySelector('select[data-bind-change="edge.from"]') as HTMLSelectElement;
        expect(fromSelect.value).toBe("n-order");
        const toSelect = container.querySelector('select[data-bind-change="edge.to"]') as HTMLSelectElement;
        expect(toSelect.value).toBe("n-channel");
        // Edge is highlighted as selected.
        expect(container.querySelector('[data-edge="e-order-pay"]')?.classList.contains("is-selected")).toBe(true);
        void store;
    });

    it("changes kind, label and endpoints; rejects self / duplicate endpoints with toasts", async () => {
        const { container, store } = await mountPanel({ model: sample() });
        await openRelation(container, "e-item-product");
        const kindSelect = () => container.querySelector('select[data-bind-change="edge.kind"]') as HTMLSelectElement;
        // class → class allows 6 kinds (v0.2.0 adds DIRECTED_ASSOCIATION).
        expect(Array.from(kindSelect().options).map((o) => o.value)).toEqual(["INHERITANCE", "ASSOCIATION", "DIRECTED_ASSOCIATION", "AGGREGATION", "COMPOSITION", "DEPENDENCY"]);
        await fireEvent.change(kindSelect(), { target: { value: "DEPENDENCY" } });
        expect(getRelation(container, store, "e-item-product")?.kind).toBe("DEPENDENCY");
        expect(byTestId(container, "rel-desc").textContent).toContain("虚线");

        // Label updates live in the preview.
        const labelInput = container.querySelector('input[data-bind="edge.label"]') as HTMLInputElement;
        await fireEvent.input(labelInput, { target: { value: "下单引用" } });
        expect(getRelation(container, store, "e-item-product")?.label).toBe("下单引用");
        expect(svgTexts(container)).toContain("下单引用");
        await fireEvent.input(labelInput, { target: { value: "  " } });
        expect(svgTexts(container)).not.toContain("下单引用");

        // Setting target = source is rejected with the spec message and the select is restored.
        const toSelect = container.querySelector('select[data-bind-change="edge.to"]') as HTMLSelectElement;
        await fireEvent.change(toSelect, { target: { value: "n-order-item" } });
        expect(byTestId(container, "toast").textContent).toBe("无法修改端点：关系的起点和终点不能是同一个节点");
        expect(toSelect.value).toBe("n-product");
        expect(getRelation(container, store, "e-item-product")?.toId).toBe("n-product");
    });

    it("auto-switches the kind to ASSOCIATION when a new endpoint makes the current kind invalid", async () => {
        const { container, store } = await mountPanel({ model: sample() });
        // e-order-items: COMPOSITION order → order-item. Move the target to the interface n-channel.
        await openRelation(container, "e-order-items");
        const toSelect = container.querySelector('select[data-bind-change="edge.to"]') as HTMLSelectElement;
        await fireEvent.change(toSelect, { target: { value: "n-channel" } });
        expect(byTestId(container, "toast").textContent).toBe("该组合下已自动切换为「关联」");
        expect(getRelation(container, store, "e-order-items")).toMatchObject({ kind: "ASSOCIATION", toId: "n-channel" });
        const kindSelect = container.querySelector('select[data-bind-change="edge.kind"]') as HTMLSelectElement;
        expect(kindSelect.value).toBe("ASSOCIATION");
        // Now class → interface: realization / association / directed association / dependency are listed.
        expect(Array.from(kindSelect.options).map((o) => o.value)).toEqual(["REALIZATION", "ASSOCIATION", "DIRECTED_ASSOCIATION", "DEPENDENCY"]);
    });

    it("rejects changing kind to a duplicate combination and restores the select", async () => {
        const { container, store } = await mountPanel({ model: sample() });
        // Add a second relation on the same pair with a different kind directly through the store.
        store.update((m) => {
            m.relations.push({
                id: "e-extra",
                kind: "DEPENDENCY",
                fromId: "n-order-item",
                toId: "n-product",
                label: "",
                fromMultiplicity: "",
                toMultiplicity: ""
            });
        });
        await waitFor(() => expect(container.querySelector('.uml-diagram [data-edge="e-extra"]')).not.toBeNull());
        await openRelation(container, "e-extra");
        const kindSelect = container.querySelector('select[data-bind-change="edge.kind"]') as HTMLSelectElement;
        await fireEvent.change(kindSelect, { target: { value: "ASSOCIATION" } });
        expect(byTestId(container, "toast").textContent).toBe("不能改为该类型：已存在相同的「关联」关系（订单行 OrderItem → 商品 Product）");
        expect(kindSelect.value).toBe("DEPENDENCY");
        expect(getRelation(container, store, "e-extra")?.kind).toBe("DEPENDENCY");
    });

    it("deletes a relation after confirmation", async () => {
        const { container, store } = await mountPanel({ model: sample() });
        await openRelation(container, "e-order-pay");
        await fireEvent.click(container.querySelector('[data-act="del-edge"]') as HTMLElement);
        const dialog = byTestId(container, "confirm-dialog");
        expect(dialog.textContent).toContain("删除这条「依赖」关系（订单 Order → 支付渠道 PaymentChannel）？");
        await fireEvent.click(byTestId(container, "confirm-ok"));
        expect(byTestId(container, "toast").textContent).toBe("已删除关系");
        expect(store.getState().file.model.relations.map((r) => r.id)).toEqual(["e-order-items", "e-item-product", "e-card-channel", "e-alipay-channel"]);
        expect(queryByTestId(container, "model-name-error")).not.toBeNull();
        expect(container.querySelectorAll(".uml-diagram .uml-edge-group")).toHaveLength(4);
    });

    it("creates a new relation from the classifier form with validation and toasts", async () => {
        const { container, store } = await mountPanel({ model: sample() });
        await fireEvent.click(container.querySelector('[data-sel="classifier:n-order"]') as HTMLElement);
        // Classifier form relation chips.
        const chips = Array.from(container.querySelectorAll("[data-rel-chip]")).map((el) => el.getAttribute("data-rel-chip"));
        expect(chips).toEqual(["e-order-items", "e-order-pay"]);
        await fireEvent.click(container.querySelector('[data-rel-chip="e-order-pay"]') as HTMLElement);
        expect(byTestId(container, "form-title").textContent).toContain("支付渠道");
        // Back to the classifier, open the new relation box.
        await fireEvent.click(container.querySelector('[data-sel="classifier:n-order"]') as HTMLElement);
        await fireEvent.click(container.querySelector('[data-act="toggle-relbox"]') as HTMLElement);
        const kindSelect = container.querySelector('[data-role="newrel-kind"]') as HTMLSelectElement;
        const targetSelect = container.querySelector('[data-role="newrel-target"]') as HTMLSelectElement;
        expect(kindSelect.value).toBe("ASSOCIATION");
        expect(Array.from(kindSelect.options).map((o) => o.value)).toEqual(["INHERITANCE", "REALIZATION", "ASSOCIATION", "DIRECTED_ASSOCIATION", "AGGREGATION", "COMPOSITION", "DEPENDENCY"]);
        // No target → toast, no relation.
        await fireEvent.click(container.querySelector('[data-act="add-rel-confirm"]') as HTMLElement);
        expect(byTestId(container, "toast").textContent).toBe("请选择目标节点");
        // Pick target n-product with default ASSOCIATION → created, selected, toast.
        await fireEvent.change(targetSelect, { target: { value: "n-product" } });
        await fireEvent.click(container.querySelector('[data-act="add-rel-confirm"]') as HTMLElement);
        expect(byTestId(container, "toast").textContent).toBe("已新建关联关系");
        const created = store.getState().file.model.relations.find((r) => r.fromId === "n-order" && r.toId === "n-product");
        expect(created).toMatchObject({ kind: "ASSOCIATION", label: "", fromMultiplicity: "", toMultiplicity: "" });
        expect(byTestId(container, "form-title").textContent).toContain("订单 Order ── 商品 Product");
        // Creating the same combination again is rejected with a duplicate toast.
        await fireEvent.click(container.querySelector('[data-sel="classifier:n-order"]') as HTMLElement);
        await fireEvent.click(container.querySelector('[data-act="toggle-relbox"]') as HTMLElement);
        await fireEvent.change(container.querySelector('[data-role="newrel-target"]') as HTMLSelectElement, { target: { value: "n-product" } });
        await fireEvent.click(container.querySelector('[data-act="add-rel-confirm"]') as HTMLElement);
        expect(byTestId(container, "toast").textContent).toBe("无法添加：已存在相同的「关联」关系（订单 Order → 商品 Product）");
        // Invalid endpoint combo (interface → class inheritance) is rejected.
        await fireEvent.click(container.querySelector('[data-sel="classifier:n-channel"]') as HTMLElement);
        await fireEvent.click(container.querySelector('[data-act="toggle-relbox"]') as HTMLElement);
        await fireEvent.change(container.querySelector('[data-role="newrel-kind"]') as HTMLSelectElement, { target: { value: "INHERITANCE" } });
        await fireEvent.change(container.querySelector('[data-role="newrel-target"]') as HTMLSelectElement, { target: { value: "n-order" } });
        await fireEvent.click(container.querySelector('[data-act="add-rel-confirm"]') as HTMLElement);
        expect(byTestId(container, "toast").textContent).toBe("无法添加：「继承」只能从类指向类");
    });
});

describe("Multiplicity combobox (spec §4)", () => {
    async function openMult(container: HTMLElement, relationId = "e-order-items") {
        await openRelation(container, relationId);
        const fromInput = container.querySelector("#uml-mult-from") as HTMLInputElement;
        const toInput = container.querySelector("#uml-mult-to") as HTMLInputElement;
        return { fromInput, toInput };
    }

    function listOf(input: HTMLInputElement): HTMLElement {
        return input.parentElement?.querySelector('[role="listbox"]') as HTMLElement;
    }

    it("renders two comboboxes with the right ARIA attributes and presets", async () => {
        const { container } = await mountPanel({ model: sample() });
        const { fromInput, toInput } = await openMult(container);
        for (const input of [fromInput, toInput]) {
            expect(input.getAttribute("role")).toBe("combobox");
            expect(input.getAttribute("aria-autocomplete")).toBe("list");
            expect(input.getAttribute("aria-haspopup")).toBe("listbox");
            expect(input.getAttribute("aria-expanded")).toBe("false");
            expect(input.getAttribute("maxlength")).toBe("10");
            const list = listOf(input);
            expect(input.getAttribute("aria-controls")).toBe(list.id);
            expect(list.getAttribute("role")).toBe("listbox");
            expect(list.hidden).toBe(true);
            expect(Array.from(list.querySelectorAll('[role="option"]')).map((o) => o.querySelector(".uml-co-val")?.textContent)).toEqual([
                "（不标注）",
                "1",
                "0..1",
                "0..*",
                "1..*",
                "*"
            ]);
            expect(Array.from(list.querySelectorAll(".uml-co-desc")).map((o) => o.textContent)).toEqual([
                "不标注",
                "恰好 1 个",
                "0 或 1 个（可选）",
                "0 到多个",
                "1 到多个（至少 1 个）",
                "多个（同 0..*）"
            ]);
        }
        // The to field already has "0..*": its option is highlighted + checked + aria-selected.
        const toOptions = Array.from(listOf(toInput).querySelectorAll('[role="option"]'));
        const selected = toOptions.filter((o) => o.getAttribute("aria-selected") === "true");
        expect(selected).toHaveLength(1);
        expect(selected[0].textContent).toContain("0..*");
        expect(selected[0].classList.contains("is-on")).toBe(true);
        expect(selected[0].querySelector(".uml-co-chk")?.textContent).toBe("✓");
        expect(fromInput.value).toBe("");
        expect(toInput.value).toBe("0..*");
    });

    it("opens on click / ▾ / ArrowDown, picks a preset, clears with （不标注）, and keeps focus on the input", async () => {
        const { container, store } = await mountPanel({ model: sample() });
        const { fromInput } = await openMult(container);
        const list = listOf(fromInput);
        await fireEvent.click(fromInput);
        expect(list.hidden).toBe(false);
        expect(fromInput.getAttribute("aria-expanded")).toBe("true");

        // Pick "1..*" via mousedown (the component commits on mousedown to keep focus).
        const opt1Star = Array.from(list.querySelectorAll('[role="option"]')).find((o) => o.querySelector(".uml-co-val")?.textContent === "1..*") as HTMLElement;
        await fireEvent.mouseDown(opt1Star);
        await waitFor(() => expect(getRelation(container, store, "e-order-items")?.fromMultiplicity).toBe("1..*"));
        expect(fromInput.value).toBe("1..*");
        expect(list.hidden).toBe(true);
        expect(fromInput.getAttribute("aria-expanded")).toBe("false");
        expect(document.activeElement).toBe(fromInput);
        expect(svgTexts(container)).toContain("1..*");

        // Toggle button opens; clicking again closes.
        const toggle = fromInput.parentElement?.querySelector(".uml-combo-btn") as HTMLElement;
        await fireEvent.mouseDown(toggle);
        await fireEvent.click(toggle);
        expect(list.hidden).toBe(false);
        await fireEvent.click(toggle);
        expect(list.hidden).toBe(true);

        // Selecting （不标注） clears the value.
        await fireEvent.click(fromInput);
        const noneOpt = list.querySelector('[role="option"]') as HTMLElement;
        await fireEvent.mouseDown(noneOpt);
        await waitFor(() => expect(getRelation(container, store, "e-order-items")?.fromMultiplicity).toBe(""));
        expect(fromInput.value).toBe("");
        expect(svgTexts(container)).not.toContain("1..*");
        expect(getRelation(container, store, "e-order-items")?.toMultiplicity).toBe("0..*");
    });

    it("accepts handwritten values live and shows the custom row at the end of the list", async () => {
        const { container, store } = await mountPanel({ model: sample() });
        const { fromInput } = await openMult(container);
        const list = listOf(fromInput);
        await fireEvent.click(fromInput);
        await fireEvent.input(fromInput, { target: { value: "2..5" } });
        expect(getRelation(container, store, "e-order-items")?.fromMultiplicity).toBe("2..5");
        expect(svgTexts(container)).toContain("2..5");
        const options = Array.from(list.querySelectorAll('[role="option"]'));
        // 6 presets + 1 custom row.
        expect(options).toHaveLength(7);
        expect(options.slice(0, 6).every((o) => o.getAttribute("aria-selected") === "false" && !o.classList.contains("is-on"))).toBe(true);
        const custom = options[6];
        expect(custom.classList.contains("is-custom")).toBe(true);
        expect(custom.getAttribute("aria-selected")).toBe("true");
        expect(custom.querySelector(".uml-co-val")?.textContent).toBe("2..5");
        expect(custom.querySelector(".uml-co-desc")?.textContent).toBe("当前手填值");
        expect(custom.querySelector(".uml-co-chk")?.textContent).toBe("✓");
        // Typing a preset value again switches selection back to the preset (no custom row).
        await fireEvent.input(fromInput, { target: { value: "1" } });
        expect(Array.from(list.querySelectorAll('[role="option"]')).map((o) => o.querySelector(".uml-co-val")?.textContent)).toEqual([
            "（不标注）",
            "1",
            "0..1",
            "0..*",
            "1..*",
            "*"
        ]);
        expect(list.querySelectorAll('[role="option"]')[1].getAttribute("aria-selected")).toBe("true");
        // Arbitrary text (e.g. "n") is stored verbatim and exported the same way.
        await fireEvent.input(fromInput, { target: { value: "n" } });
        expect(getRelation(container, store, "e-order-items")?.fromMultiplicity).toBe("n");
        expect(svgTexts(container)).toContain("n");
    });

    it("supports keyboard navigation: ↑↓ cycle, Enter picks, Esc closes only the list, Tab closes", async () => {
        const { container, store } = await mountPanel({ model: sample() });
        const { fromInput, toInput } = await openMult(container);
        const list = listOf(fromInput);
        // Closed + ArrowDown opens with the current value active (empty → first preset).
        await fireEvent.keyDown(fromInput, { key: "ArrowDown" });
        expect(list.hidden).toBe(false);
        const opts = () => Array.from(list.querySelectorAll('[role="option"]')) as HTMLElement[];
        expect(opts()[0].classList.contains("is-active")).toBe(true);
        expect(fromInput.getAttribute("aria-activedescendant")).toBe(opts()[0].id);
        // Move down twice → index 2 ("0..1"), wrap-around with ArrowUp.
        await fireEvent.keyDown(fromInput, { key: "ArrowDown" });
        await fireEvent.keyDown(fromInput, { key: "ArrowDown" });
        expect(opts()[2].classList.contains("is-active")).toBe(true);
        await fireEvent.keyDown(fromInput, { key: "ArrowUp" });
        expect(opts()[1].classList.contains("is-active")).toBe(true);
        // Enter picks the highlighted option "1".
        await fireEvent.keyDown(fromInput, { key: "Enter" });
        await waitFor(() => expect(getRelation(container, store, "e-order-items")?.fromMultiplicity).toBe("1"));
        expect(list.hidden).toBe(true);
        expect(document.activeElement).toBe(fromInput);
        // ArrowUp opens with the current value ("1", index 1) active; moving up twice wraps to the last preset (*).
        await fireEvent.keyDown(fromInput, { key: "ArrowUp" });
        expect(opts()[1].classList.contains("is-active")).toBe(true);
        await fireEvent.keyDown(fromInput, { key: "ArrowUp" });
        await fireEvent.keyDown(fromInput, { key: "ArrowUp" });
        expect(opts()[5].classList.contains("is-active")).toBe(true);

        // Esc closes the list without changing the value.
        await fireEvent.keyDown(fromInput, { key: "Escape" });
        expect(list.hidden).toBe(true);
        expect(fromInput.getAttribute("aria-expanded")).toBe("false");
        expect(getRelation(container, store, "e-order-items")?.fromMultiplicity).toBe("1");
        expect(document.activeElement).toBe(fromInput);

        // Tab closes.
        await fireEvent.click(fromInput);
        expect(list.hidden).toBe(false);
        await fireEvent.keyDown(fromInput, { key: "Tab" });
        expect(list.hidden).toBe(true);
        // to field: opens with the current "0..*" active.
        await fireEvent.keyDown(toInput, { key: "ArrowDown" });
        const toList = listOf(toInput);
        const toOpts = Array.from(toList.querySelectorAll('[role="option"]')) as HTMLElement[];
        expect(toOpts[3].classList.contains("is-active")).toBe(true);
    });

    it("opens only one list at a time and closes when clicking outside", async () => {
        const { container } = await mountPanel({ model: sample() });
        const { fromInput, toInput } = await openMult(container);
        const fromList = listOf(fromInput);
        const toList = listOf(toInput);
        await fireEvent.click(fromInput);
        expect(fromList.hidden).toBe(false);
        await fireEvent.click(toInput);
        expect(fromList.hidden).toBe(true);
        expect(toList.hidden).toBe(false);
        expect(fromInput.getAttribute("aria-expanded")).toBe("false");
        expect(toInput.getAttribute("aria-expanded")).toBe("true");
        // Click on the canvas caption (outside the combobox) closes the list.
        await fireEvent.mouseDown(container.querySelector(".uml-canvas-cap") as HTMLElement);
        expect(toList.hidden).toBe(true);
        expect(toInput.getAttribute("aria-expanded")).toBe("false");
        // Value is not reverted by closing.
        expect(toInput.value).toBe("0..*");
    });

    it("keeps the typed value when focus or click leaves the combobox", async () => {
        const { container, store } = await mountPanel({ model: sample() });
        const { toInput } = await openMult(container);
        await fireEvent.click(toInput);
        await fireEvent.input(toInput, { target: { value: "m" } });
        await fireEvent.mouseDown(container.querySelector(".uml-topbar") as HTMLElement);
        expect(listOf(toInput).hidden).toBe(true);
        expect(toInput.value).toBe("m");
        expect(getRelation(container, store, "e-order-items")?.toMultiplicity).toBe("m");
    });
});
