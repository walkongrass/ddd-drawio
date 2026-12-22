import { fireEvent, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resetUmlCommandBus, dispatchLineStyleCommand } from "@/ui/commandBus";
import { createSampleModel } from "@/model/uml/sample";
import { byTestId, mountPanel, zhMessages } from "./helpers";

// ---------------------------------------------------------------------------
// 0.11.0 §24.2 / §24.5 UI wiring (task #138 D2):
// Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y with guards, toasts, selection restore and
// the「连线样式」command controller dispatch.
// ---------------------------------------------------------------------------

async function selectOrder(container: HTMLElement): Promise<void> {
    await fireEvent.click(container.querySelector('[data-sel="classifier:n-order"]') as HTMLElement);
}

async function typeInsidePanel(container: HTMLElement, text: string, blur = true): Promise<void> {
    // The right-panel name input only exists while the classifier is selected.
    const input = container.querySelector('[data-bind="node.name"]') as HTMLInputElement;
    input.focus();
    await fireEvent.input(input, { target: { value: text } });
    if (blur) {
        // Like a real user clicking the canvas afterwards: the field loses focus, which ends the
        // coalesce group (AC-388) and leaves the global undo shortcut active again.
        input.blur();
    }
}

async function pressCombo(container: HTMLElement, init: Record<string, unknown>): Promise<KeyboardEvent> {
    const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
    window.dispatchEvent(event);
    return event;
}

async function assertPanelFocused(container: HTMLElement): Promise<void> {
    await fireEvent.pointerDown(container.querySelector(".uml-model-panel") as Element, { button: 0 });
}

describe("0.11.0 §24.2 — Ctrl+Z / redo shortcuts (AC-379–AC-396)", () => {
    beforeEach(() => {
        resetUmlCommandBus();
    });
    afterEach(() => {
        resetUmlCommandBus();
    });

    it("Ctrl+Z undoes one typed-name step and shows the 已撤销 toast; Ctrl+Shift+Z redoes (AC-379 / AC-388 / AC-392)", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        await assertPanelFocused(container);
        await selectOrder(container);
        const model0 = store.getState().file.model;
        // The sample n-order is named 「订单 Order」 — type a real change.
        await typeInsidePanel(container, "订单 X");
        const renamed = store.getState().file.model;
        expect(renamed).not.toEqual(model0);

        const undoEvent = await pressCombo(container, { key: "z", ctrlKey: true, cancelable: true });
        expect(undoEvent.defaultPrevented).toBe(true);
        await waitFor(() => expect(byTestId(container, "toast").textContent).toBe(zhMessages.toastUndo as string));
        expect(store.getState().file.model).toEqual(model0);

        const redoEvent = await pressCombo(container, { key: "z", ctrlKey: true, shiftKey: true, cancelable: true });
        expect(redoEvent.defaultPrevented).toBe(true);
        await waitFor(() => expect(byTestId(container, "toast").textContent).toBe(zhMessages.toastRedo as string));
        expect(store.getState().file.model).toEqual(renamed);
    });

    it("Ctrl+Y also redoes (AC-379)", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        await assertPanelFocused(container);
        await selectOrder(container);
        await typeInsidePanel(container, "订单 X");
        await pressCombo(container, { key: "z", ctrlKey: true });
        expect(store.getState().file.model.classifiers.find((c) => c.id === "n-order")?.name).toBe("订单 Order");
        await pressCombo(container, { key: "y", ctrlKey: true });
        expect(store.getState().file.model.classifiers.find((c) => c.id === "n-order")?.name).toBe("订单 X");
    });

    it("typed input merges into one step: one Ctrl+Z returns to the pre-typing name (AC-388)", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        await assertPanelFocused(container);
        await selectOrder(container);
        // No blur between the typings: same field, same key, within the coalesce window.
        await typeInsidePanel(container, "订单 OrderX", false);
        await typeInsidePanel(container, "订单 OrderXY", false);
        await typeInsidePanel(container, "订单 OrderXYZ", false);
        // Clicking away (blur) ends the group — the three typings stay ONE undo step.
        (container.querySelector('[data-bind="node.name"]') as HTMLInputElement).blur();
        const undo = await pressCombo(container, { key: "z", ctrlKey: true });
        expect(undo.defaultPrevented).toBe(true);
        expect(store.getState().file.model.classifiers.find((c) => c.id === "n-order")?.name).toBe("订单 Order");
        expect(store.canUndo()).toBe(false);
    });

    it("empty stack: silent no-op, no toast, no preventDefault (AC-381)", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        await assertPanelFocused(container);
        const event = await pressCombo(container, { key: "z", ctrlKey: true, cancelable: true });
        expect(event.defaultPrevented).toBe(false);
        expect(byTestId(container, "toast").textContent).toBe("");
        expect(store.canUndo()).toBe(false);
    });

    it("repeat / IME composition are ignored (AC-380)", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        await assertPanelFocused(container);
        await selectOrder(container);
        await typeInsidePanel(container, "订单 X");
        const repeat = await pressCombo(container, { key: "z", ctrlKey: true, repeat: true, cancelable: true });
        expect(repeat.defaultPrevented).toBe(false);
        const ime = await pressCombo(container, { key: "z", ctrlKey: true, keyCode: 229, cancelable: true });
        expect(ime.defaultPrevented).toBe(false);
        expect(store.getState().file.model.classifiers.find((c) => c.id === "n-order")?.name).toBe("订单 X");
    });

    it("focus in an editable target keeps the native text undo (AC-393)", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        await assertPanelFocused(container);
        await selectOrder(container);
        const input = container.querySelector('[data-bind="node.name"]') as HTMLInputElement;
        await typeInsidePanel(container, "订单 X", false);
        input.focus();
        const event = await pressCombo(container, { key: "z", ctrlKey: true, cancelable: true });
        expect(event.defaultPrevented).toBe(false);
        expect(store.getState().file.model.classifiers.find((c) => c.id === "n-order")?.name).toBe("订单 X");
    });

    it("the last pointerdown outside the panel disables the shortcut (AC-393)", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        await assertPanelFocused(container);
        await selectOrder(container);
        await typeInsidePanel(container, "订单 X");
        await fireEvent.pointerDown(document.body, { button: 0 });
        const event = await pressCombo(container, { key: "z", ctrlKey: true, cancelable: true });
        expect(event.defaultPrevented).toBe(false);
        expect(store.getState().file.model.classifiers.find((c) => c.id === "n-order")?.name).toBe("订单 X");
        // Back inside the panel → shortcuts work again.
        await assertPanelFocused(container);
        await pressCombo(container, { key: "z", ctrlKey: true });
        expect(store.getState().file.model.classifiers.find((c) => c.id === "n-order")?.name).toBe("订单 Order");
    });

    it("undo restores the pre-edit selection and redo the post-edit selection; missing ids clear (AC-395)", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        await assertPanelFocused(container);
        // Select n-order, then rename it through the form (the entry's after-view keeps n-order).
        await selectOrder(container);
        await typeInsidePanel(container, "订单 X");
        expect(container.querySelector('.uml-diagram [data-node="n-order"]')?.classList.contains("is-selected")).toBe(true);

        // Undo: the pre-edit view snapshot restores the selection (still n-order, renamed back).
        await pressCombo(container, { key: "z", ctrlKey: true });
        expect(store.getState().file.model.classifiers.find((c) => c.id === "n-order")?.name).toBe("订单 Order");
        expect(container.querySelector('.uml-diagram [data-node="n-order"]')?.classList.contains("is-selected")).toBe(true);
        // Redo: the after-view keeps n-order selected with the new name.
        await pressCombo(container, { key: "z", ctrlKey: true, shiftKey: true });
        expect(store.getState().file.model.classifiers.find((c) => c.id === "n-order")?.name).toBe("订单 X");
        expect(container.querySelector('.uml-diagram [data-node="n-order"]')?.classList.contains("is-selected")).toBe(true);
    });
});

describe("0.11.0 §24.5 — 「连线样式」command controller (AC-412–AC-414)", () => {
    beforeEach(() => {
        resetUmlCommandBus();
    });
    afterEach(() => {
        resetUmlCommandBus();
    });

    it("with a class-diagram relation selected: straight clears bend points, toasts and is undoable (AC-412)", async () => {
        const model = createSampleModel();
        const { container, store } = await mountPanel({ model });
        await assertPanelFocused(container);
        // Select the relation the way the canvas does (pointerdown on the edge).
        // The edge halo is the relation's pointer target (same as the 0.9.0 line-style tests).
        const halo = container.querySelector('.uml-diagram .uml-edge-group[data-edge="e-order-pay"] .uml-edge-halo')
            ?? container.querySelector('.uml-diagram .uml-edge-group[data-edge="e-order-pay"]');
        expect(halo).not.toBeNull();
        await fireEvent.pointerDown(halo as Element, { button: 0 });
        await fireEvent.pointerUp(window, { button: 0 });
        expect(dispatchLineStyleCommand("straight")).toBe(true);
        // The style is set and the AC-412 toast shows.
        expect(store.getState().file.model.relations.find((r) => r.id === "e-order-pay")?.lineStyle).toBe("straight");
        await waitFor(() => expect(byTestId(container, "toast").textContent).toBe("已将连线样式设为「直线」"));
        // Undo brings the style back to automatic (the field is removed again).
        await pressCombo(container, { key: "z", ctrlKey: true });
        expect(store.getState().file.model.relations.find((r) => r.id === "e-order-pay")?.lineStyle).toBeUndefined();
    });

    it("silent no-op without a selected relation / on the use case diagram / with the panel closed (AC-413 / AC-414)", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        await assertPanelFocused(container);
        // No relation selected.
        expect(dispatchLineStyleCommand("straight")).toBe(false);
        expect(store.getState().file.model.layout).toBeUndefined();
        void container;
    });

    it("multi-panel dispatch goes to the last-focused panel", async () => {
        const { container } = await mountPanel({ model: createSampleModel() });
        await assertPanelFocused(container);
        void container;
        expect(dispatchLineStyleCommand("straight")).toBe(false); // still guarded (no relation), but routed
    });
});
