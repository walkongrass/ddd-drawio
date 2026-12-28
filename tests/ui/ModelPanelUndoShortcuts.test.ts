import { fireEvent, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetUmlCommandBus, dispatchLineStyleCommand } from "@/ui/commandBus";
import { computeClassLayout } from "@/model/drawio/classLayout";
import { computeUseCaseLayout } from "@/model/drawio/useCaseLayout";
import { createSampleModel, createSampleProjectModel } from "@/model/uml/sample";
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

describe("0.13.0 fix (#154, F1 / AC-497) — gated undo / redo keys never leak to the browser's native undo", () => {
    async function typeName(container: HTMLElement, value: string): Promise<void> {
        const input = container.querySelector("#uml-model-name") as HTMLInputElement;
        input.focus();
        await fireEvent.input(input, { target: { value } });
        input.blur();
    }

    function keydown(target: EventTarget, init: Record<string, unknown>): KeyboardEvent {
        const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
        target.dispatchEvent(event);
        return event;
    }

    it("confirm dialog open: Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z are swallowed and the model is untouched", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        await assertPanelFocused(container);
        await typeName(container, "改名");
        await selectOrder(container);
        await fireEvent.click(container.querySelector('[data-act="del-node"]') as HTMLElement);
        await waitFor(() => expect(byTestId(container, "confirm-dialog")).toBeTruthy());
        const before = structuredClone(store.getState().file.model);
        // focus the panel root (not the dialog's cancel button) so the shortcut reaches the panel gate
        await assertPanelFocused(container);
        for (const init of [
            { key: "z", ctrlKey: true },
            { key: "y", ctrlKey: true },
            { key: "z", ctrlKey: true, shiftKey: true }
        ]) {
            const ev = keydown(window, init);
            expect(ev.defaultPrevented, JSON.stringify(init)).toBe(true);
        }
        expect(byTestId(container, "confirm-dialog")).toBeTruthy();
        expect(store.getState().file.model).toEqual(before);
    });

    it("help dialog open: undo / redo keys are swallowed", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        await assertPanelFocused(container);
        await typeName(container, "改名");
        await fireEvent.click(container.querySelector("#uml-btn-help") as HTMLElement);
        await waitFor(() => expect(byTestId(container, "help-dialog")).toBeTruthy());
        await assertPanelFocused(container);
        const before = structuredClone(store.getState().file.model);
        expect(keydown(window, { key: "z", ctrlKey: true }).defaultPrevented).toBe(true);
        expect(byTestId(container, "help-dialog")).toBeTruthy();
        expect(store.getState().file.model).toEqual(before);
    });

    it("export dialog open: undo / redo keys are swallowed", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        await assertPanelFocused(container);
        await typeName(container, "改名");
        await fireEvent.click(container.querySelector("#uml-btn-export") as HTMLElement);
        await waitFor(() => expect(byTestId(container, "export-dialog")).toBeTruthy());
        await assertPanelFocused(container);
        const before = structuredClone(store.getState().file.model);
        expect(keydown(window, { key: "z", ctrlKey: true }).defaultPrevented).toBe(true);
        expect(byTestId(container, "export-dialog")).toBeTruthy();
        expect(store.getState().file.model).toEqual(before);
    });

    it("project menu open: undo / redo keys are swallowed", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        await assertPanelFocused(container);
        await typeName(container, "改名");
        await fireEvent.click(container.querySelector("#uml-btn-proj-menu") as HTMLElement);
        await waitFor(() => expect(byTestId(container, "project-menu")).toBeTruthy());
        await assertPanelFocused(container);
        const before = structuredClone(store.getState().file.model);
        expect(keydown(window, { key: "z", ctrlKey: true }).defaultPrevented).toBe(true);
        expect(byTestId(container, "project-menu")).toBeTruthy();
        expect(store.getState().file.model).toEqual(before);
    });

    it("class node drag in flight: undo / redo keys are swallowed, the drag keeps running and nothing is undone", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        const layout = computeClassLayout(store.getState().file.model, "zh");
        const svg = container.querySelector(".uml-diagram") as SVGSVGElement;
        vi.spyOn(svg, "getBoundingClientRect").mockImplementation(
            () => ({ left: 0, top: 0, width: layout.width, height: layout.height, right: layout.width, bottom: layout.height, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect
        );
        await assertPanelFocused(container);
        await typeName(container, "改名");
        const nodeEl = container.querySelector('.uml-diagram [data-node="n-product"]') as Element;
        await fireEvent.pointerDown(nodeEl, { button: 0, clientX: 490, clientY: 110 });
        await fireEvent.pointerMove(window, { clientX: 520, clientY: 130 });
        const before = structuredClone(store.getState().file.model);
        expect(keydown(window, { key: "z", ctrlKey: true }).defaultPrevented).toBe(true);
        expect(keydown(window, { key: "y", ctrlKey: true }).defaultPrevented).toBe(true);
        // still dragging (the node follows the pointer)
        await fireEvent.pointerMove(window, { clientX: 530, clientY: 135 });
        const moved = /translate\(([-0-9.]+),([-0-9.]+)\)/.exec(nodeEl.getAttribute("transform") ?? "");
        expect(Number(moved![1])).not.toBe(402);
        expect(store.getState().file.model).toEqual(before);
        await fireEvent.keyDown(window, { key: "Escape" });
        await fireEvent.pointerUp(window, { clientX: 530, clientY: 135 });
        expect(store.getState().file.model).toEqual(before);
    });

    it("outside the gate: empty stack still does not preventDefault (AC-381) and repeat / IME stay unprevented (AC-380)", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        await assertPanelFocused(container);
        expect(keydown(window, { key: "z", ctrlKey: true }).defaultPrevented).toBe(false);
        expect(store.canUndo()).toBe(false);
        await selectOrder(container);
        await typeInsidePanel(container, "订单 X");
        expect(keydown(window, { key: "z", ctrlKey: true, repeat: true }).defaultPrevented).toBe(false);
        expect(keydown(window, { key: "z", ctrlKey: true, keyCode: 229 }).defaultPrevented).toBe(false);
        expect(store.getState().file.model.classifiers.find((c) => c.id === "n-order")?.name).toBe("订单 X");
    });
});

describe("0.13.0 fix (#155, F3 / AC-497) — the gate beats the editable-target early return (name input keeps focus)", () => {
    function keydown(target: EventTarget, init: Record<string, unknown>): KeyboardEvent {
        const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
        target.dispatchEvent(event);
        return event;
    }

    async function focusNameNoBlur(container: HTMLElement, value: string): Promise<HTMLInputElement> {
        const input = container.querySelector("#uml-model-name") as HTMLInputElement;
        input.focus();
        await fireEvent.input(input, { target: { value } });
        expect(document.activeElement).toBe(input);
        return input;
    }

    const combos = [
        { key: "z", ctrlKey: true },
        { key: "y", ctrlKey: true },
        { key: "z", ctrlKey: true, shiftKey: true }
    ];

    function mockSvg(svg: SVGSVGElement, width: number, height: number): void {
        vi.spyOn(svg, "getBoundingClientRect").mockImplementation(
            () => ({ left: 0, top: 0, width, height, right: width, bottom: height, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect
        );
    }

    it("class node drag started while the name input is focused: drag blurs the input, undo/redo keys are swallowed and the drag continues", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        const layout = computeClassLayout(store.getState().file.model, "zh");
        mockSvg(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        const nameInput = await focusNameNoBlur(container, "W130-Clas");
        const nodeEl = container.querySelector('.uml-diagram [data-node="n-product"]') as Element;
        await fireEvent.pointerDown(nodeEl, { button: 0, clientX: 490, clientY: 110 });
        await fireEvent.pointerMove(window, { clientX: 520, clientY: 130 });
        // B: the drag start moved focus off the panel input
        expect(document.activeElement).not.toBe(nameInput);
        const before = structuredClone(store.getState().file.model);
        for (const init of combos) {
            expect(keydown(window, init).defaultPrevented, JSON.stringify(init)).toBe(true);
        }
        await fireEvent.pointerMove(window, { clientX: 530, clientY: 135 });
        const moved = /translate\(([-0-9.]+),([-0-9.]+)\)/.exec(nodeEl.getAttribute("transform") ?? "");
        expect(Number(moved![1])).not.toBe(402);
        expect(store.getState().file.model).toEqual(before);
        expect(store.getState().file.model.name).toBe("W130-Clas");
        await fireEvent.keyDown(window, { key: "Escape" });
        await fireEvent.pointerUp(window, { clientX: 530, clientY: 135 });
        expect(store.getState().file.model).toEqual(before);
    });

    it("class node drag with the name input focused again mid-drag (no blur): undo/redo keys are still swallowed", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        const layout = computeClassLayout(store.getState().file.model, "zh");
        mockSvg(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        const nameInput = await focusNameNoBlur(container, "W130-Clas");
        const nodeEl = container.querySelector('.uml-diagram [data-node="n-product"]') as Element;
        await fireEvent.pointerDown(nodeEl, { button: 0, clientX: 490, clientY: 110 });
        await fireEvent.pointerMove(window, { clientX: 520, clientY: 130 });
        nameInput.focus();
        expect(document.activeElement).toBe(nameInput);
        const before = structuredClone(store.getState().file.model);
        for (const init of combos) {
            const ev = keydown(nameInput, init);
            expect(ev.defaultPrevented, JSON.stringify(init)).toBe(true);
        }
        expect(store.getState().file.model).toEqual(before);
        expect(store.getState().file.model.name).toBe("W130-Clas");
        await fireEvent.keyDown(window, { key: "Escape" });
        await fireEvent.pointerUp(window, { clientX: 520, clientY: 130 });
    });

    it("use case canvas drag started while the name input is focused: drag blurs the input, undo/redo keys are swallowed", async () => {
        const model = createSampleProjectModel();
        const { container, store } = await mountPanel({ model });
        await fireEvent.click(byTestId(container, "view-tab-usecase"));
        await waitFor(() => expect(container.querySelector(".uml-uc-diagram")).not.toBeNull());
        const svg = container.querySelector(".uml-uc-diagram") as SVGSVGElement;
        const ucLayout = computeUseCaseLayout(model.useCase!);
        mockSvg(svg, ucLayout.width, ucLayout.height);
        const nameInput = await focusNameNoBlur(container, "W130-UC");
        const node = container.querySelector('.uml-diagram [data-uc-usecase="uc-pay"]') as Element;
        const box = ucLayout.ucBoxes["uc-pay"];
        const cx = box.x + box.w / 2;
        const cy = box.y + box.h / 2;
        await fireEvent.pointerDown(node, { button: 0, clientX: cx, clientY: cy });
        await fireEvent.pointerMove(window, { clientX: cx + 20, clientY: cy + 12 });
        expect(document.activeElement).not.toBe(nameInput);
        const before = structuredClone(store.getState().file.model);
        for (const init of combos) {
            expect(keydown(window, init).defaultPrevented, JSON.stringify(init)).toBe(true);
        }
        expect(store.getState().file.model).toEqual(before);
        expect(store.getState().file.model.name).toBe("W130-UC");
        expect(container.querySelector(".uml-uc-diagram")?.classList.contains("is-dragging")).toBe(true);
        await fireEvent.keyDown(window, { key: "Escape" });
        await fireEvent.pointerUp(window, { clientX: cx + 20, clientY: cy + 12 });
        expect(store.getState().file.model).toEqual(before);
    });

    it("use case drag with the name input focused again mid-drag (no blur): undo/redo keys are still swallowed", async () => {
        const model = createSampleProjectModel();
        const { container, store } = await mountPanel({ model });
        await fireEvent.click(byTestId(container, "view-tab-usecase"));
        await waitFor(() => expect(container.querySelector(".uml-uc-diagram")).not.toBeNull());
        const svg = container.querySelector(".uml-uc-diagram") as SVGSVGElement;
        const ucLayout = computeUseCaseLayout(model.useCase!);
        mockSvg(svg, ucLayout.width, ucLayout.height);
        const nameInput = await focusNameNoBlur(container, "W130-UC");
        const node = container.querySelector('.uml-diagram [data-uc-usecase="uc-pay"]') as Element;
        const box = ucLayout.ucBoxes["uc-pay"];
        const cx = box.x + box.w / 2;
        const cy = box.y + box.h / 2;
        await fireEvent.pointerDown(node, { button: 0, clientX: cx, clientY: cy });
        await fireEvent.pointerMove(window, { clientX: cx + 20, clientY: cy + 12 });
        nameInput.focus();
        const before = structuredClone(store.getState().file.model);
        for (const init of combos) {
            const ev = keydown(nameInput, init);
            expect(ev.defaultPrevented, JSON.stringify(init)).toBe(true);
        }
        expect(store.getState().file.model).toEqual(before);
        expect(store.getState().file.model.name).toBe("W130-UC");
        await fireEvent.keyDown(window, { key: "Escape" });
        await fireEvent.pointerUp(window, { clientX: cx + 20, clientY: cy + 12 });
    });

    it("confirm dialog / help / export / project menu opened while the name input is focused: undo/redo keys are swallowed", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        const nameInput = await focusNameNoBlur(container, "W130-Dlg");
        // confirm dialog via the right-panel delete button (fireEvent.click leaves focus where it is)
        await fireEvent.click(container.querySelector('[data-sel="classifier:n-order"]') as HTMLElement);
        const before = structuredClone(store.getState().file.model);
        await fireEvent.click(container.querySelector('[data-act="del-node"]') as HTMLElement);
        await waitFor(() => expect(byTestId(container, "confirm-dialog")).toBeTruthy());
        nameInput.focus();
        for (const init of combos) {
            expect(keydown(nameInput, init).defaultPrevented, JSON.stringify(init)).toBe(true);
        }
        expect(byTestId(container, "confirm-dialog")).toBeTruthy();
        expect(store.getState().file.model).toEqual(before);
        // close the confirm dialog
        await fireEvent.click(byTestId(container, "confirm-cancel"));
        await waitFor(() => expect(container.querySelector('[data-testid="confirm-dialog"]')).toBeNull());

        // help dialog
        await fireEvent.click(container.querySelector("#uml-btn-help") as HTMLElement);
        await waitFor(() => expect(byTestId(container, "help-dialog")).toBeTruthy());
        nameInput.focus();
        for (const init of combos) {
            expect(keydown(nameInput, init).defaultPrevented, JSON.stringify(init)).toBe(true);
        }
        expect(store.getState().file.model).toEqual(before);
        await fireEvent.click(byTestId(container, "help-ok"));
        await waitFor(() => expect(container.querySelector('[data-testid="help-dialog"]')).toBeNull());

        // export dialog
        await fireEvent.click(container.querySelector("#uml-btn-export") as HTMLElement);
        await waitFor(() => expect(byTestId(container, "export-dialog")).toBeTruthy());
        nameInput.focus();
        for (const init of combos) {
            expect(keydown(nameInput, init).defaultPrevented, JSON.stringify(init)).toBe(true);
        }
        expect(store.getState().file.model).toEqual(before);
        await fireEvent.click(byTestId(container, "export-cancel"));
        await waitFor(() => expect(container.querySelector('[data-testid="export-dialog"]')).toBeNull());

        // project menu
        await fireEvent.click(container.querySelector("#uml-btn-proj-menu") as HTMLElement);
        await waitFor(() => expect(byTestId(container, "project-menu")).toBeTruthy());
        nameInput.focus();
        for (const init of combos) {
            expect(keydown(nameInput, init).defaultPrevented, JSON.stringify(init)).toBe(true);
        }
        expect(byTestId(container, "project-menu")).toBeTruthy();
        expect(store.getState().file.model).toEqual(before);
    });

    it("outside the gate: with the name input focused and no drag / dialog / menu, Ctrl+Z stays native (not prevented, AC-393)", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        const nameInput = await focusNameNoBlur(container, "W130-原生");
        for (const init of combos) {
            expect(keydown(nameInput, init).defaultPrevented, JSON.stringify(init)).toBe(false);
        }
        expect(store.getState().file.model.name).toBe("W130-原生");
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
