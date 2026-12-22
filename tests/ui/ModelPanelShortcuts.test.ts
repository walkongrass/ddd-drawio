import { fireEvent, waitFor } from "@testing-library/svelte";
import { flushSync } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computeClassLayout } from "@/model/drawio/classLayout";
import { createSampleModel } from "@/model/uml/sample";
import type { Model, Note } from "@/model/uml/types";
import { byTestId, mountPanel, queryByTestId } from "./helpers";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** Sample model + notes on a classifier / package / relation + one note with a manual layout override. */
function notesModel(): Model {
    const model = createSampleModel();
    const notes: Note[] = [
        { id: "nt-cls", text: "类备注", targetKind: "classifier", targetId: "n-order" },
        { id: "nt-pkg", text: "限界上下文备注", targetKind: "package", targetId: "pkg-product" },
        { id: "nt-rel", text: "关系备注", targetKind: "relation", targetId: "e-card-channel" },
        { id: "nt-manual", text: "手动备注", targetKind: "classifier", targetId: "n-product" }
    ];
    model.notes = notes;
    model.layout = { notes: { "nt-manual": { x: 60, y: 410 } } };
    return model;
}

/** Sample model + a manual route on e-order-pay + a note attached to that relation (and its manual note position). */
function routeModel(): Model {
    const model = createSampleModel();
    model.notes = [{ id: "nt-rel", text: "关系备注", targetKind: "relation", targetId: "e-order-pay" }];
    model.layout = {
        relations: { "e-order-pay": [{ x: 520, y: 140 }, { x: 560, y: 220 }] },
        notes: { "nt-rel": { x: 40, y: 40 } }
    };
    return model;
}

/** Sample model + a legal manual package position (v0.5.0: 0 conflicts). */
function manualSample(): Model {
    const model = createSampleModel();
    model.layout = { packages: { "pkg-order": { x: 900, y: 420 } } };
    return model;
}

// ---------------------------------------------------------------------------
// Keyboard / DOM helpers
// ---------------------------------------------------------------------------

interface KeyInit extends KeyboardEventInit {
    keyCode?: number;
}

/**
 * Dispatches a cancelable, bubbling keydown and returns the event (so `defaultPrevented` can be
 * checked). Svelte updates / effects of the previous event are flushed first, and the DOM update
 * caused by this keydown is flushed before returning (the panel updates its state synchronously).
 */
function keydown(target: EventTarget, key: string, init: KeyInit = {}): KeyboardEvent {
    flushSync();
    const { keyCode, ...rest } = init;
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...rest });
    if (keyCode !== undefined && event.keyCode !== keyCode) {
        Object.defineProperty(event, "keyCode", { value: keyCode });
    }
    if (rest.repeat !== undefined && event.repeat !== rest.repeat) {
        Object.defineProperty(event, "repeat", { value: rest.repeat });
    }
    if (rest.isComposing !== undefined && event.isComposing !== rest.isComposing) {
        Object.defineProperty(event, "isComposing", { value: rest.isComposing });
    }
    target.dispatchEvent(event);
    flushSync();
    return event;
}

function confirmDialog(container: HTMLElement): HTMLElement | null {
    return queryByTestId(container, "confirm-dialog");
}

function confirmTitle(container: HTMLElement): string {
    return (container.querySelector("#uml-confirm-title")?.textContent ?? "").trim();
}

function confirmLines(container: HTMLElement): string[] {
    return Array.from(container.querySelectorAll('[data-testid="confirm-line"]')).map((el) => el.textContent ?? "");
}

function confirmOkText(container: HTMLElement): string {
    return (container.querySelector('[data-testid="confirm-ok"]')?.textContent ?? "").trim();
}

function toastText(container: HTMLElement): string {
    return byTestId(container, "toast").textContent ?? "";
}

function modelOf(store: { getState(): { file: { model: Model } } }): Model {
    return store.getState().file.model;
}

async function selectTree(container: HTMLElement, key: string): Promise<void> {
    const row = container.querySelector(`[data-sel="${key}"]`);
    expect(row, `tree row ${key}`).not.toBeNull();
    await fireEvent.click(row as HTMLElement);
}

async function selectRelation(container: HTMLElement, relationId: string): Promise<void> {
    const edge = container.querySelector(`.uml-diagram [data-edge="${relationId}"]`);
    expect(edge, `edge ${relationId}`).not.toBeNull();
    await fireEvent.pointerDown(edge as Element, { button: 0 });
    // Release without moving: selects the relation and ends any drag candidate (a relation with a
    // manual route treats pointerdown as a route-drag start → canvasDragging would stay true).
    await fireEvent.pointerUp(window, { button: 0 });
    flushSync();
}

function noteBoxEl(container: HTMLElement, id: string): Element {
    const el = container.querySelector(`.uml-diagram .uml-note[data-note="${id}"] rect.uml-note-box`);
    if (!el) {
        throw new Error(`note box ${id} not found`);
    }
    return el;
}

function mockSvgRect(svg: SVGSVGElement, width: number, height: number): void {
    vi.spyOn(svg, "getBoundingClientRect").mockImplementation(
        () =>
            ({
                left: 0,
                top: 0,
                width,
                height,
                right: width,
                bottom: height,
                x: 0,
                y: 0,
                toJSON: () => ({})
            }) as DOMRect
    );
}

let clock = 1000;

beforeEach(() => {
    clock = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    const doc = document as Document & { elementFromPoint?: (x: number, y: number) => Element | null };
    if (typeof doc.elementFromPoint !== "function") {
        Object.defineProperty(doc, "elementFromPoint", { value: () => null, configurable: true, writable: true });
    }
});

afterEach(() => {
    vi.restoreAllMocks();
    document.querySelectorAll("[data-test-synthetic]").forEach((el) => el.remove());
});

async function press(target: Element, clientX = 0, clientY = 0): Promise<void> {
    await fireEvent.pointerDown(target, { button: 0, clientX, clientY });
    await fireEvent.pointerUp(window, { clientX, clientY });
}

async function dblClick(target: Element, clientX = 0, clientY = 0): Promise<void> {
    clock += 10000;
    await press(target, clientX, clientY);
    clock += 120;
    await press(target, clientX, clientY);
    clock += 10000;
}

// ===========================================================================
// §15.1–15.2 键位、修饰键、repeat、IME、焦点与拦截 (AC-157, AC-162)
// ===========================================================================

describe("keyboard delete — key / predicate guards (§15.1–15.2, AC-157, AC-162)", () => {
    it("no selection: Delete and Backspace do nothing and are not prevented", async () => {
        const model = createSampleModel();
        const { container, store } = await mountPanel({ model });
        const before = JSON.stringify(modelOf(store));

        const evDelete = keydown(window, "Delete");
        expect(evDelete.defaultPrevented).toBe(false);
        expect(confirmDialog(container)).toBeNull();
        const evBackspace = keydown(window, "Backspace");
        expect(evBackspace.defaultPrevented).toBe(false);
        expect(confirmDialog(container)).toBeNull();
        expect(toastText(container)).toBe("");
        expect(container.querySelector(".uml-diagram [data-node]")).not.toBeNull();
        expect(JSON.stringify(modelOf(store))).toBe(before);
    });

    it("modifier combinations never trigger and are never prevented (Shift / Ctrl / ⌘ / Alt)", async () => {
        const sample = createSampleModel();
        const { container, store } = await mountPanel({ model: sample });
        await selectTree(container, "classifier:n-order");
        const before = JSON.stringify(modelOf(store));

        const combos: KeyInit[] = [
            { shiftKey: true },
            { ctrlKey: true },
            { metaKey: true },
            { altKey: true },
            { ctrlKey: true, shiftKey: true },
            { metaKey: true, shiftKey: true },
            { altKey: true, shiftKey: true }
        ];
        for (const key of ["Delete", "Backspace"]) {
            for (const combo of combos) {
                const ev = keydown(window, key, combo);
                expect(ev.defaultPrevented, `${key} ${JSON.stringify(combo)}`).toBe(false);
                expect(confirmDialog(container), `${key} ${JSON.stringify(combo)}`).toBeNull();
            }
        }
        expect(JSON.stringify(modelOf(store))).toBe(before);
        expect(byTestId(container, "form-title").textContent).toBe("订单 Order");
        // Without modifiers the very same selection deletes through the confirm dialog.
        const ev = keydown(window, "Delete");
        expect(ev.defaultPrevented).toBe(true);
        expect(confirmDialog(container)).not.toBeNull();
    });

    it("key repeat and IME composition are ignored (no delete, no preventDefault)", async () => {
        const sample = createSampleModel();
        const { container, store } = await mountPanel({ model: sample });
        await selectTree(container, "classifier:n-order");
        const before = JSON.stringify(modelOf(store));

        for (const [key, init] of [
            ["Delete", { repeat: true }],
            ["Backspace", { repeat: true }],
            ["Delete", { isComposing: true }],
            ["Backspace", { isComposing: true }],
            ["Delete", { keyCode: 229 }],
            ["Backspace", { keyCode: 229 }]
        ] as Array<[string, KeyInit]>) {
            const ev = keydown(window, key, init);
            expect(ev.defaultPrevented, `${key} ${JSON.stringify(init)}`).toBe(false);
            expect(confirmDialog(container), `${key} ${JSON.stringify(init)}`).toBeNull();
        }
        expect(JSON.stringify(modelOf(store))).toBe(before);
        // A normal press afterwards still opens the dialog.
        expect(keydown(window, "Delete").defaultPrevented).toBe(true);
        expect(confirmDialog(container)).not.toBeNull();
    });

    it("focus in input controls: both event.target and document.activeElement are checked (INPUT / TEXTAREA / SELECT / contentEditable)", async () => {
        const sample = createSampleModel();
        const { container, store } = await mountPanel({ model: sample });
        await selectTree(container, "classifier:n-order");
        const before = JSON.stringify(modelOf(store));

        // (a) Focused top-bar INPUT (project name): the key edits text, never deletes.
        const topInput = container.querySelector("#uml-model-name") as HTMLInputElement;
        topInput.focus();
        expect(document.activeElement).toBe(topInput);
        let ev = keydown(topInput, "Backspace");
        expect(ev.defaultPrevented).toBe(false);
        expect(confirmDialog(container)).toBeNull();
        ev = keydown(window, "Delete"); // activeElement = INPUT, target = window → blocked by the activeElement check.
        expect(ev.defaultPrevented).toBe(false);
        expect(confirmDialog(container)).toBeNull();

        // (b) Focused right-panel classifier name INPUT.
        const nameInput = container.querySelector('input[data-bind="node.name"]') as HTMLInputElement;
        nameInput.focus();
        ev = keydown(window, "Delete");
        expect(ev.defaultPrevented).toBe(false);
        expect(confirmDialog(container)).toBeNull();

        // (c) event.target is an INPUT while activeElement is not: blocked by the target check.
        nameInput.blur();
        ev = keydown(nameInput, "Delete");
        expect(ev.defaultPrevented).toBe(false);
        expect(confirmDialog(container)).toBeNull();

        // (d) Focused SELECT (package dropdown).
        const pkgSelect = container.querySelector('select[data-bind-change="node.packageId"]') as HTMLSelectElement;
        pkgSelect.focus();
        expect(document.activeElement).toBe(pkgSelect);
        ev = keydown(window, "Delete");
        expect(ev.defaultPrevented).toBe(false);
        expect(confirmDialog(container)).toBeNull();
        pkgSelect.blur();

        // (e) Multiplicity combobox input (relation form): the open list keeps focus in the input.
        await selectRelation(container, "e-order-pay");
        expect(byTestId(container, "form-title").textContent).toContain("支付渠道 PaymentChannel");
        const combo = container.querySelector("#uml-mult-from") as HTMLInputElement;
        await fireEvent.click(combo);
        combo.focus();
        expect(combo.getAttribute("aria-expanded")).toBe("true");
        ev = keydown(combo, "Delete");
        expect(ev.defaultPrevented).toBe(false);
        expect(confirmDialog(container)).toBeNull();
        expect(modelOf(store).relations.find((r) => r.id === "e-order-pay")).toBeDefined();

        // (f) Synthetic TEXTAREA and contentEditable host (appended to the document body).
        const textarea = document.createElement("textarea");
        textarea.setAttribute("data-test-synthetic", "textarea");
        document.body.appendChild(textarea);
        textarea.focus();
        expect(document.activeElement).toBe(textarea);
        ev = keydown(textarea, "Delete");
        expect(ev.defaultPrevented).toBe(false);
        expect(confirmDialog(container)).toBeNull();

        const editable = document.createElement("div");
        editable.setAttribute("data-test-synthetic", "editable");
        editable.setAttribute("contenteditable", "true");
        editable.tabIndex = 0;
        document.body.appendChild(editable);
        editable.focus();
        ev = keydown(editable, "Backspace");
        expect(ev.defaultPrevented).toBe(false);
        expect(confirmDialog(container)).toBeNull();
        ev = keydown(window, "Delete"); // activeElement = contentEditable host (or body if jsdom refuses focus)
        expect(ev.defaultPrevented).toBe(false);
        expect(confirmDialog(container)).toBeNull();
        editable.blur();
        ev = keydown(editable, "Delete"); // target is inside a contenteditable host, not focused
        expect(ev.defaultPrevented).toBe(false);
        expect(confirmDialog(container)).toBeNull();
        textarea.remove();
        editable.remove();

        expect(JSON.stringify(modelOf(store))).toBe(before);
    });

    it("inline editors (rename / member / note) own the keyboard: Delete / Backspace never delete the edited object", async () => {
        // Inline rename
        {
            const { container, store } = await mountPanel({ model: createSampleModel() });
            await dblClick(container.querySelector('[data-name-hit="node:n-product"]') as Element, 10, 10);
            await waitFor(() => expect(container.querySelector("#inline-rename")).not.toBeNull());
            const input = container.querySelector("#inline-rename") as HTMLInputElement;
            const ev1 = keydown(input, "Backspace");
            const ev2 = keydown(input, "Delete");
            expect(ev1.defaultPrevented).toBe(false);
            expect(ev2.defaultPrevented).toBe(false);
            expect(container.querySelector("#inline-rename")).not.toBeNull();
            expect(confirmDialog(container)).toBeNull();
            expect(modelOf(store).classifiers).toHaveLength(6);
            await fireEvent.keyDown(input, { key: "Escape" });
            expect(container.querySelector("#inline-rename")).toBeNull();
        }
        // Inline member row
        {
            const { container, store } = await mountPanel({ model: createSampleModel() });
            await dblClick(container.querySelector('[data-member-hit="node:n-product|attributes"]') as Element, 10, 10);
            await waitFor(() => expect(container.querySelector("#inline-member")).not.toBeNull());
            const input = container.querySelector("#inline-member") as HTMLInputElement;
            expect(keydown(input, "Delete").defaultPrevented).toBe(false);
            expect(keydown(input, "Backspace").defaultPrevented).toBe(false);
            expect(container.querySelector("#inline-member")).not.toBeNull();
            expect(confirmDialog(container)).toBeNull();
            expect(modelOf(store).classifiers).toHaveLength(6);
            await fireEvent.keyDown(input, { key: "Escape" });
            expect(container.querySelector("#inline-member")).toBeNull();
        }
        // Inline note edit
        {
            const { container, store } = await mountPanel({ model: notesModel() });
            await dblClick(noteBoxEl(container, "nt-cls"), 10, 10);
            await waitFor(() => expect(container.querySelector("#inline-note")).not.toBeNull());
            const input = container.querySelector("#inline-note") as HTMLInputElement;
            expect(keydown(input, "Delete").defaultPrevented).toBe(false);
            expect(keydown(input, "Backspace").defaultPrevented).toBe(false);
            expect(container.querySelector("#inline-note")).not.toBeNull();
            expect(confirmDialog(container)).toBeNull();
            expect((modelOf(store).notes ?? []).some((n) => n.id === "nt-cls")).toBe(true);
            await fireEvent.keyDown(input, { key: "Escape" });
            expect(container.querySelector("#inline-note")).toBeNull();
        }
    });

    it("open dialogs (export / help) block Delete; export / help stay open and the model is untouched", async () => {
        const sample = createSampleModel();
        const { container, store } = await mountPanel({ model: sample });
        await selectTree(container, "classifier:n-order");
        const before = JSON.stringify(modelOf(store));

        // Export dialog
        await fireEvent.click(container.querySelector("#uml-btn-export") as HTMLElement);
        await waitFor(() => expect(queryByTestId(container, "export-dialog")).not.toBeNull());
        const evExport = keydown(window, "Delete");
        expect(evExport.defaultPrevented).toBe(false);
        expect(confirmDialog(container)).toBeNull();
        expect(queryByTestId(container, "export-dialog")).not.toBeNull();
        expect(JSON.stringify(modelOf(store))).toBe(before);
        await fireEvent.click(byTestId(container, "export-close"));

        // Help dialog
        await fireEvent.click(container.querySelector("#uml-btn-help") as HTMLElement);
        await waitFor(() => expect(queryByTestId(container, "help-dialog")).not.toBeNull());
        const evHelp = keydown(window, "Backspace");
        expect(evHelp.defaultPrevented).toBe(false);
        expect(confirmDialog(container)).toBeNull();
        expect(queryByTestId(container, "help-dialog")).not.toBeNull();
        expect(JSON.stringify(modelOf(store))).toBe(before);
        await fireEvent.click(byTestId(container, "help-ok"));
        await waitFor(() => expect(queryByTestId(container, "help-dialog")).toBeNull());
    });

    it("open menus (project menu / create menu) block Delete", async () => {
        const sample = createSampleModel();
        const layout = computeClassLayout(sample, "zh");
        const { container, store } = await mountPanel({ model: sample });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        await selectTree(container, "classifier:n-order");
        const before = JSON.stringify(modelOf(store));

        // Project menu
        await fireEvent.click(container.querySelector("#uml-btn-proj-menu") as HTMLElement);
        await waitFor(() => expect(queryByTestId(container, "project-menu")).not.toBeNull());
        const evMenu = keydown(window, "Delete");
        expect(evMenu.defaultPrevented).toBe(false);
        expect(confirmDialog(container)).toBeNull();
        expect(queryByTestId(container, "project-menu")).not.toBeNull();
        expect(JSON.stringify(modelOf(store))).toBe(before);
        await fireEvent.click(container.querySelector("#uml-btn-proj-menu") as HTMLElement);
        await waitFor(() => expect(queryByTestId(container, "project-menu")).toBeNull());

        // Create menu: double-clicking blank canvas clears the selection and opens the menu; re-select a
        // node from the tree while the menu is open (a plain click — the menu closes on mousedown
        // outside, not on click) so the Delete guard under test is the create-menu guard itself.
        const svg = container.querySelector(".uml-diagram") as Element;
        await dblClick(svg, 500, 250);
        await waitFor(() => expect(queryByTestId(container, "create-menu")).not.toBeNull());
        await fireEvent.click(container.querySelector('[data-sel="classifier:n-order"]') as HTMLElement);
        flushSync();
        expect(queryByTestId(container, "create-menu")).not.toBeNull();
        expect(byTestId(container, "form-title").textContent).toBe("订单 Order");
        const evCreate = keydown(window, "Backspace");
        expect(evCreate.defaultPrevented).toBe(false);
        expect(confirmDialog(container)).toBeNull();
        expect(queryByTestId(container, "create-menu")).not.toBeNull();
        expect(JSON.stringify(modelOf(store))).toBe(before);
        await fireEvent.keyDown(window, { key: "Escape" });
        await waitFor(() => expect(queryByTestId(container, "create-menu")).toBeNull());
    });

    it("dragging a node blocks Delete; once the drag is cancelled Delete works again", async () => {
        const sample = createSampleModel();
        const layout = computeClassLayout(sample, "zh");
        const { container, store } = await mountPanel({ model: sample });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        const before = JSON.stringify(modelOf(store));
        const nodeEl = container.querySelector('.uml-diagram [data-node="n-product"]') as Element;

        // Select n-product first so the only reason Delete could be ignored below is the active drag.
        await selectTree(container, "classifier:n-product");
        expect(byTestId(container, "form-title").textContent).toBe("商品 Product");

        await fireEvent.pointerDown(nodeEl, { button: 0, clientX: 490, clientY: 110 });
        await fireEvent.pointerMove(window, { clientX: 520, clientY: 130 });
        flushSync();
        // The node follows the pointer → the drag is active (canvasDragging = true) on the selected node.
        const moved = /translate\(([-0-9.]+),([-0-9.]+)\)/.exec(nodeEl.getAttribute("transform") ?? "");
        expect(moved).not.toBeNull();
        expect(Number(moved![1])).not.toBe(402);
        expect(byTestId(container, "form-title").textContent).toBe("商品 Product");

        const ev = keydown(window, "Delete");
        expect(ev.defaultPrevented).toBe(false);
        expect(confirmDialog(container)).toBeNull();
        expect(JSON.stringify(modelOf(store))).toBe(before);

        // Cancel the drag (Escape) → nothing was committed and the selection is kept.
        await fireEvent.keyDown(window, { key: "Escape" });
        await fireEvent.pointerUp(window, { clientX: 520, clientY: 130 });
        flushSync();
        expect(JSON.stringify(modelOf(store))).toBe(before);
        expect(byTestId(container, "form-title").textContent).toBe("商品 Product");

        // After the drag ends the selection deletes normally.
        expect(keydown(window, "Delete").defaultPrevented).toBe(true);
        const dialog = confirmDialog(container);
        expect(dialog).not.toBeNull();
        expect(confirmTitle(container)).toBe("删除类");
    });

    it("a stale selection (selected object no longer in the model) is ignored", async () => {
        const sample = createSampleModel();
        const { container, store } = await mountPanel({ model: sample });
        await selectTree(container, "classifier:n-product");
        expect(byTestId(container, "form-title").textContent).toBe("商品 Product");
        // Remove the selected classifier behind the panel's back → the selection id no longer resolves.
        store.update((m) => {
            m.classifiers = m.classifiers.filter((c) => c.id !== "n-product");
            m.relations = m.relations.filter((r) => r.fromId !== "n-product" && r.toId !== "n-product");
        });
        const before = JSON.stringify(modelOf(store));
        const ev = keydown(window, "Delete");
        expect(ev.defaultPrevented).toBe(false);
        expect(confirmDialog(container)).toBeNull();
        expect(JSON.stringify(modelOf(store))).toBe(before);
        expect(keydown(window, "Backspace").defaultPrevented).toBe(false);
    });
});

// ===========================================================================
// §15.3 五类对象 × Delete / Backspace (AC-158–AC-161)
// ===========================================================================

describe("keyboard delete — five object kinds via the right-panel delete path (§15.3, AC-158–AC-161)", () => {
    it("class (Delete): confirm「删除类」with cascade counts; cancel keeps everything; confirm deletes + toast「已删除类」", async () => {
        const { container, store } = await mountPanel({ model: notesModel() });
        await selectTree(container, "classifier:n-order");
        expect(byTestId(container, "form-title").textContent).toBe("订单 Order");
        const before = JSON.stringify(modelOf(store));

        // Cancel keeps model, selection and shows no toast.
        const ev = keydown(window, "Delete");
        expect(ev.defaultPrevented).toBe(true);
        expect(confirmDialog(container)).not.toBeNull();
        expect(confirmTitle(container)).toBe("删除类");
        expect(confirmLines(container)).toEqual([
            "删除类「订单 Order」？",
            "与它相连的 2 条关系将一并删除。",
            "1 条备注将一并删除。"
        ]);
        expect(confirmOkText(container)).toBe("删除");
        await fireEvent.click(byTestId(container, "confirm-cancel"));
        expect(confirmDialog(container)).toBeNull();
        expect(JSON.stringify(modelOf(store))).toBe(before);
        expect(byTestId(container, "form-title").textContent).toBe("订单 Order");
        expect(toastText(container)).toBe("");

        // Confirm: node + connected relations + notes on them + node override removed; selection cleared.
        keydown(window, "Delete");
        expect(confirmDialog(container)).not.toBeNull();
        await fireEvent.click(byTestId(container, "confirm-ok"));
        const state = modelOf(store);
        expect(state.classifiers.map((c) => c.id)).toEqual(["n-order-item", "n-product", "n-channel", "n-card", "n-alipay"]);
        expect(state.relations.map((r) => r.id)).toEqual(["e-item-product", "e-card-channel", "e-alipay-channel"]);
        expect((state.notes ?? []).map((n) => n.id)).toEqual(["nt-pkg", "nt-rel", "nt-manual"]);
        // Other notes' manual layout override is untouched; deletion never triggers avoidance.
        expect(state.layout).toEqual({ notes: { "nt-manual": { x: 60, y: 410 } } });
        expect(confirmDialog(container)).toBeNull();
        expect(queryByTestId(container, "form-title")).toBeNull();
        expect(queryByTestId(container, "model-name-error")).not.toBeNull();
        expect(container.querySelector('[data-sel="classifier:n-order"]')).toBeNull();
        expect(container.querySelector('.uml-diagram [data-node="n-order"]')).toBeNull();
        expect(toastText(container)).toBe("已删除类");
        await waitFor(() => expect(container.querySelector('[data-sel="classifier:n-order"]')).toBeNull());
    });

    it("interface (Backspace): confirm「删除接口」+ relations cascade + toast「已删除接口」", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        await selectTree(container, "classifier:n-channel");
        expect(byTestId(container, "form-title").textContent).toBe("支付渠道 PaymentChannel");

        const ev = keydown(window, "Backspace");
        expect(ev.defaultPrevented).toBe(true);
        expect(confirmTitle(container)).toBe("删除接口");
        expect(confirmLines(container)).toEqual([
            "删除接口「支付渠道 PaymentChannel」？",
            "与它相连的 3 条关系将一并删除。"
        ]);
        expect(confirmOkText(container)).toBe("删除");
        await fireEvent.click(byTestId(container, "confirm-ok"));

        const state = modelOf(store);
        expect(state.classifiers.find((c) => c.id === "n-channel")).toBeUndefined();
        expect(state.relations.map((r) => r.id)).toEqual(["e-order-items", "e-item-product"]);
        expect(confirmDialog(container)).toBeNull();
        expect(queryByTestId(container, "form-title")).toBeNull();
        expect(container.querySelector('[data-sel="classifier:n-channel"]')).toBeNull();
        expect(toastText(container)).toBe("已删除接口");
    });

    it("bounded context (Delete / Backspace): confirm「删除限界上下文」with descendant counts + toast「已删除限界上下文」", async () => {
        // Delete on pkg-pay
        {
            const { container, store } = await mountPanel({ model: createSampleModel() });
            await selectTree(container, "package:pkg-pay");
            expect(byTestId(container, "form-title").textContent).toBe("支付");
            const ev = keydown(window, "Delete");
            expect(ev.defaultPrevented).toBe(true);
            expect(confirmTitle(container)).toBe("删除限界上下文");
            expect(confirmLines(container)).toEqual(["删除限界上下文「支付」？", "其下 0 个子限界上下文、2 个类、1 个接口、3 条关系将一并删除。"]);
            expect(confirmOkText(container)).toBe("删除");
            await fireEvent.click(byTestId(container, "confirm-cancel"));
            expect(modelOf(store).packages).toHaveLength(3);
            expect(byTestId(container, "form-title").textContent).toBe("支付");

            keydown(window, "Delete");
            await fireEvent.click(byTestId(container, "confirm-ok"));
            const state = modelOf(store);
            expect(state.packages.map((p) => p.id)).toEqual(["pkg-order", "pkg-product"]);
            expect(state.classifiers).toHaveLength(3);
            expect(state.relations.map((r) => r.id)).toEqual(["e-order-items", "e-item-product"]);
            expect(confirmDialog(container)).toBeNull();
            expect(queryByTestId(container, "model-name-error")).not.toBeNull();
            expect(toastText(container)).toBe("已删除限界上下文");
        }
        // Backspace on pkg-order
        {
            const { container, store } = await mountPanel({ model: createSampleModel() });
            await selectTree(container, "package:pkg-order");
            const ev = keydown(window, "Backspace");
            expect(ev.defaultPrevented).toBe(true);
            expect(confirmTitle(container)).toBe("删除限界上下文");
            expect(confirmLines(container)).toEqual(["删除限界上下文「订单」？", "其下 0 个子限界上下文、2 个类、0 个接口、3 条关系将一并删除。"]);
            await fireEvent.click(byTestId(container, "confirm-ok"));
            const state = modelOf(store);
            expect(state.packages.map((p) => p.id)).toEqual(["pkg-product", "pkg-pay"]);
            expect(state.classifiers.map((c) => c.id)).toEqual(["n-product", "n-channel", "n-card", "n-alipay"]);
            expect(state.relations.map((r) => r.id)).toEqual(["e-card-channel", "e-alipay-channel"]);
            expect(toastText(container)).toBe("已删除限界上下文");
        }
    });

    it("relation (Delete / Backspace): confirm「删除关系」+ manual route + note cascade + toast「已删除关系」", async () => {
        // Delete on a relation carrying a manual route + a note (and a note position override).
        {
            const { container, store } = await mountPanel({ model: routeModel() });
            await selectRelation(container, "e-order-pay");
            expect(modelOf(store).layout).toEqual({
                relations: { "e-order-pay": [{ x: 520, y: 140 }, { x: 560, y: 220 }] },
                notes: { "nt-rel": { x: 40, y: 40 } }
            });
            const ev = keydown(window, "Delete");
            expect(ev.defaultPrevented).toBe(true);
            expect(confirmTitle(container)).toBe("删除关系");
            expect(confirmLines(container)).toEqual([
                "删除这条「依赖」关系（订单 Order → 支付渠道 PaymentChannel）？",
                "1 条备注将一并删除。"
            ]);
            expect(confirmOkText(container)).toBe("删除");
            await fireEvent.click(byTestId(container, "confirm-ok"));
            const state = modelOf(store);
            expect(state.relations.map((r) => r.id)).not.toContain("e-order-pay");
            expect(state.notes ?? []).toEqual([]);
            // Manual route + the removed note's position override are cleaned → no layout remains.
            expect(state.layout).toBeUndefined();
            expect(confirmDialog(container)).toBeNull();
            expect(queryByTestId(container, "form-title")).toBeNull();
            expect(toastText(container)).toBe("已删除关系");
        }
        // Backspace on e-order-items (no notes).
        {
            const { container, store } = await mountPanel({ model: createSampleModel() });
            await selectRelation(container, "e-order-items");
            const ev = keydown(window, "Backspace");
            expect(ev.defaultPrevented).toBe(true);
            expect(confirmTitle(container)).toBe("删除关系");
            expect(confirmLines(container)).toEqual(["删除这条「组合」关系（订单 Order → 订单行 OrderItem）？"]);
            await fireEvent.click(byTestId(container, "confirm-ok"));
            expect(modelOf(store).relations.map((r) => r.id)).not.toContain("e-order-items");
            expect(queryByTestId(container, "form-title")).toBeNull();
            expect(toastText(container)).toBe("已删除关系");
        }
    });

    it("note (Delete / Backspace): no confirm dialog — deletes immediately, clears layout.notes, selection returns to the target", async () => {
        // Delete a note selected from the target's note list (has layout.notes override).
        {
            const { container, store } = await mountPanel({ model: notesModel() });
            await selectTree(container, "classifier:n-product");
            await fireEvent.click(container.querySelector('[data-note-row="nt-manual"] [data-act="note-row-open"]') as HTMLElement);
            await waitFor(() => expect(byTestId(container, "form-title").textContent).toBe("备注"));

            const ev = keydown(window, "Delete");
            expect(ev.defaultPrevented).toBe(true);
            expect(confirmDialog(container)).toBeNull();
            const state = modelOf(store);
            expect((state.notes ?? []).some((n) => n.id === "nt-manual")).toBe(false);
            // The removed note's manual position override is cleared → layout disappears entirely.
            expect(state.layout).toBeUndefined();
            expect("layout" in state).toBe(false);
            // Selection returns to the target classifier (form + tree highlight).
            expect(byTestId(container, "form-title").textContent).toBe("商品 Product");
            expect(container.querySelector('[data-sel="classifier:n-product"]')?.getAttribute("aria-selected")).toBe("true");
            expect(container.querySelector('.uml-diagram [data-note="nt-manual"]')).toBeNull();
            expect(toastText(container)).toBe("已删除备注");
        }
        // Backspace on a note selected by clicking its canvas label.
        {
            const { container, store } = await mountPanel({ model: notesModel() });
            await fireEvent.pointerDown(noteBoxEl(container, "nt-cls"), { button: 0, clientX: 100, clientY: 100 });
            await fireEvent.pointerUp(window, { clientX: 100, clientY: 100 });
            await waitFor(() => expect(byTestId(container, "form-title").textContent).toBe("备注"));
            expect(container.querySelector('.uml-diagram .uml-note[data-note="nt-cls"]')?.classList.contains("is-selected")).toBe(true);

            const ev = keydown(window, "Backspace");
            expect(ev.defaultPrevented).toBe(true);
            expect(confirmDialog(container)).toBeNull();
            const state = modelOf(store);
            expect((state.notes ?? []).some((n) => n.id === "nt-cls")).toBe(false);
            // The remaining notes and their overrides are untouched.
            expect((state.notes ?? []).map((n) => n.id)).toEqual(["nt-pkg", "nt-rel", "nt-manual"]);
            expect(state.layout).toEqual({ notes: { "nt-manual": { x: 60, y: 410 } } });
            expect(byTestId(container, "form-title").textContent).toBe("订单 Order");
            expect(container.querySelector('[data-sel="classifier:n-order"]')?.getAttribute("aria-selected")).toBe("true");
            expect(toastText(container)).toBe("已删除备注");
        }
    });
    it("Delete and Backspace are equivalent for every object kind (class / interface / bounded context / relation / note)", async () => {
        interface Kind {
            name: string;
            model: () => Model;
            select: (container: HTMLElement) => Promise<void>;
            note: boolean;
        }
        const kinds: Kind[] = [
            { name: "class", model: createSampleModel, select: (c) => selectTree(c, "classifier:n-order"), note: false },
            { name: "interface", model: createSampleModel, select: (c) => selectTree(c, "classifier:n-channel"), note: false },
            { name: "package", model: createSampleModel, select: (c) => selectTree(c, "package:pkg-order"), note: false },
            { name: "relation", model: createSampleModel, select: (c) => selectRelation(c, "e-order-pay"), note: false },
            {
                name: "note",
                model: notesModel,
                select: async (c) => {
                    await selectTree(c, "classifier:n-product");
                    await fireEvent.click(c.querySelector('[data-note-row="nt-manual"] [data-act="note-row-open"]') as HTMLElement);
                    await waitFor(() => expect(byTestId(c, "form-title").textContent).toBe("备注"));
                },
                note: true
            }
        ];
        for (const kind of kinds) {
            for (const key of ["Delete", "Backspace"]) {
                const { container, store } = await mountPanel({ model: kind.model() });
                await kind.select(container);
                const before = JSON.stringify(modelOf(store));
                const ev = keydown(window, key);
                const label = `${kind.name} × ${key}`;
                expect(ev.defaultPrevented, label).toBe(true);
                if (kind.note) {
                    // Notes delete immediately without a confirmation dialog and return to the target.
                    expect(confirmDialog(container), label).toBeNull();
                    expect(toastText(container), label).toBe("已删除备注");
                    expect(JSON.stringify(modelOf(store)), label).not.toBe(before);
                    expect(byTestId(container, "form-title").textContent, label).toBe("商品 Product");
                } else {
                    // Confirmation dialog opens; cancelling leaves the model untouched.
                    expect(confirmDialog(container), label).not.toBeNull();
                    await fireEvent.click(byTestId(container, "confirm-cancel"));
                    expect(confirmDialog(container), label).toBeNull();
                    expect(JSON.stringify(modelOf(store)), label).toBe(before);
                }
            }
        }
    });
});

// ===========================================================================
// §15.4–15.5 确认框行为 / 全屏 / 优先级 / 不触发避让 / 等价性 / 英文 / a11y (AC-163–164)
// ===========================================================================

describe("keyboard delete — dialogs, scenarios, priority & a11y (§15.4–15.5, AC-163–164)", () => {
    it("confirm dialog: Delete while it is open neither stacks nor deletes; cancel / Esc / mask click keep state", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        await selectTree(container, "classifier:n-order");
        const before = JSON.stringify(modelOf(store));

        // Open, then press Delete / Backspace again while the confirm is open: ignored (not prevented, no stacking).
        expect(keydown(window, "Delete").defaultPrevented).toBe(true);
        expect(confirmDialog(container)).not.toBeNull();
        const evAgain = keydown(window, "Delete");
        expect(evAgain.defaultPrevented).toBe(false);
        expect(container.querySelectorAll('[data-testid="confirm-dialog"]')).toHaveLength(1);
        const evAgainBs = keydown(window, "Backspace");
        expect(evAgainBs.defaultPrevented).toBe(false);
        expect(container.querySelectorAll('[data-testid="confirm-dialog"]')).toHaveLength(1);
        expect(JSON.stringify(modelOf(store))).toBe(before);

        // Cancel.
        await fireEvent.click(byTestId(container, "confirm-cancel"));
        expect(confirmDialog(container)).toBeNull();
        expect(JSON.stringify(modelOf(store))).toBe(before);
        expect(byTestId(container, "form-title").textContent).toBe("订单 Order");
        expect(toastText(container)).toBe("");

        // Esc closes the confirm (existing Escape chain) and keeps the selection.
        expect(keydown(window, "Backspace").defaultPrevented).toBe(true);
        expect(confirmDialog(container)).not.toBeNull();
        await fireEvent.keyDown(window, { key: "Escape" });
        expect(confirmDialog(container)).toBeNull();
        expect(JSON.stringify(modelOf(store))).toBe(before);
        expect(byTestId(container, "form-title").textContent).toBe("订单 Order");

        // Clicking the mask cancels as well.
        keydown(window, "Delete");
        expect(confirmDialog(container)).not.toBeNull();
        await fireEvent.click(byTestId(container, "uml-overlay"));
        expect(confirmDialog(container)).toBeNull();
        expect(JSON.stringify(modelOf(store))).toBe(before);
        expect(byTestId(container, "form-title").textContent).toBe("订单 Order");

        // Finally confirm: the dialog works and deletes exactly once.
        keydown(window, "Delete");
        await fireEvent.click(byTestId(container, "confirm-ok"));
        expect(modelOf(store).classifiers.some((c) => c.id === "n-order")).toBe(false);
        expect(toastText(container)).toBe("已删除类");
    });

    it("canvas fullscreen: Delete deletes the selected class with its confirm dialog, and Backspace deletes a note back to its target", async () => {
        // Class in fullscreen
        {
            const { container, store } = await mountPanel({ model: notesModel() });
            await fireEvent.click(byTestId(container, "btn-canvas-fs"));
            const panel = container.querySelector(".uml-model-panel") as HTMLElement;
            expect(panel.classList.contains("uml-canvas-fs")).toBe(true);
            await selectTree(container, "classifier:n-order");
            const ev = keydown(window, "Delete");
            expect(ev.defaultPrevented).toBe(true);
            expect(confirmDialog(container)).not.toBeNull();
            expect(confirmTitle(container)).toBe("删除类");
            await fireEvent.click(byTestId(container, "confirm-ok"));
            expect(modelOf(store).classifiers.some((c) => c.id === "n-order")).toBe(false);
            expect(toastText(container)).toBe("已删除类");
            // Canvas fullscreen stays on (deleting does not change view state).
            expect(panel.classList.contains("uml-canvas-fs")).toBe(true);
        }
        // Note in fullscreen: selected via its canvas label, deleted with Backspace → selection back to target.
        {
            const { container, store } = await mountPanel({ model: notesModel() });
            await fireEvent.click(byTestId(container, "btn-canvas-fs"));
            const panel = container.querySelector(".uml-model-panel") as HTMLElement;
            expect(panel.classList.contains("uml-canvas-fs")).toBe(true);
            await fireEvent.pointerDown(noteBoxEl(container, "nt-cls"), { button: 0, clientX: 100, clientY: 100 });
            await fireEvent.pointerUp(window, { clientX: 100, clientY: 100 });
            await waitFor(() => expect(byTestId(container, "form-title").textContent).toBe("备注"));
            const ev = keydown(window, "Backspace");
            expect(ev.defaultPrevented).toBe(true);
            expect(confirmDialog(container)).toBeNull();
            expect((modelOf(store).notes ?? []).some((n) => n.id === "nt-cls")).toBe(false);
            expect(byTestId(container, "form-title").textContent).toBe("订单 Order");
            expect(toastText(container)).toBe("已删除备注");
            expect(panel.classList.contains("uml-canvas-fs")).toBe(true);
        }
    });

    it("priority chain: F2 / Ctrl+zoom / Alt+Shift+F / Esc keep working, and Delete is still handled afterwards", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        await selectTree(container, "classifier:n-order");

        // F2 → inline rename (Esc closes).
        await fireEvent.keyDown(window, { key: "F2" });
        await waitFor(() => expect(container.querySelector("#inline-rename")).not.toBeNull());
        await fireEvent.keyDown(container.querySelector("#inline-rename") as Element, { key: "Escape" });
        expect(container.querySelector("#inline-rename")).toBeNull();

        // Ctrl + = / Ctrl + 0 zoom shortcuts.
        await fireEvent.keyDown(window, { key: "=", ctrlKey: true });
        expect(byTestId(container, "zoom-pct").textContent).toBe("125%");
        await fireEvent.keyDown(window, { key: "0", ctrlKey: true });
        expect(byTestId(container, "zoom-pct").textContent).toBe("100%");

        // Alt+Shift+F toggles canvas fullscreen; selection is kept.
        await fireEvent.keyDown(window, { key: "F", altKey: true, shiftKey: true });
        const panel = container.querySelector(".uml-model-panel") as HTMLElement;
        expect(panel.classList.contains("uml-canvas-fs")).toBe(true);
        await fireEvent.keyDown(window, { key: "F", altKey: true, shiftKey: true });
        expect(panel.classList.contains("uml-canvas-fs")).toBe(false);

        // Delete still opens the confirm dialog for the retained selection; Esc closes it.
        expect(keydown(window, "Delete").defaultPrevented).toBe(true);
        expect(confirmTitle(container)).toBe("删除类");
        await fireEvent.keyDown(window, { key: "Escape" });
        expect(confirmDialog(container)).toBeNull();
        expect(byTestId(container, "form-title").textContent).toBe("订单 Order");
        expect(modelOf(store).classifiers).toHaveLength(6);
    });

    it("delete only releases space: no avoidance pass runs and other manual overrides stay untouched", async () => {
        // Deleting a plain classifier leaves the legal manual package override exactly as it was.
        {
            const { container, store } = await mountPanel({ model: manualSample() });
            await selectTree(container, "classifier:n-product");
            keydown(window, "Delete");
            await fireEvent.click(byTestId(container, "confirm-ok"));
            const state = modelOf(store);
            expect(state.classifiers.some((c) => c.id === "n-product")).toBe(false);
            expect(state.layout).toEqual({ packages: { "pkg-order": { x: 900, y: 420 } } });
            expect(toastText(container)).toBe("已删除类");
            expect(toastText(container)).not.toContain("已自动避让");
        }
        // Deleting the manually positioned package clears its own override and never moves anything else.
        {
            const { container, store } = await mountPanel({ model: manualSample() });
            await selectTree(container, "package:pkg-order");
            keydown(window, "Backspace");
            await fireEvent.click(byTestId(container, "confirm-ok"));
            const state = modelOf(store);
            expect(state.packages.some((p) => p.id === "pkg-order")).toBe(false);
            expect(state.layout).toBeUndefined();
            expect(toastText(container)).toBe("已删除限界上下文");
            expect(toastText(container)).not.toContain("已自动避让");
        }
    });

    it("keyboard and the right-panel delete buttons produce identical dialog copy, resulting model and toast", async () => {
        async function compare(
            makeModel: () => Model,
            select: (container: HTMLElement) => Promise<void>,
            buttonAct: string
        ): Promise<{ lines: string[]; title: string; ok: string; dialog: boolean }> {
            const a = await mountPanel({ model: makeModel() });
            await select(a.container);
            const hasButton = a.container.querySelector(`[data-act="${buttonAct}"]`) !== null;
            if (hasButton) {
                await fireEvent.click(a.container.querySelector(`[data-act="${buttonAct}"]`) as HTMLElement);
            }
            const dialog = confirmDialog(a.container) !== null;
            const title = dialog ? confirmTitle(a.container) : "";
            const lines = dialog ? confirmLines(a.container) : [];
            const ok = dialog ? confirmOkText(a.container) : "";
            if (dialog) {
                await fireEvent.click(byTestId(a.container, "confirm-ok"));
            }

            const b = await mountPanel({ model: makeModel() });
            await select(b.container);
            keydown(window, "Delete");
            const dialogB = confirmDialog(b.container) !== null;
            expect(dialogB).toBe(dialog);
            if (dialogB) {
                expect(confirmTitle(b.container)).toBe(title);
                expect(confirmLines(b.container)).toEqual(lines);
                expect(confirmOkText(b.container)).toBe(ok);
                await fireEvent.click(byTestId(b.container, "confirm-ok"));
            }
            expect(JSON.stringify(modelOf(b.store))).toBe(JSON.stringify(modelOf(a.store)));
            expect(toastText(b.container)).toBe(toastText(a.container));
            expect(toastText(b.container)).not.toBe("");
            return { lines, title, ok, dialog };
        }

        // Class + interface share the same del-node button.
        const cls = await compare(notesModel, (c) => selectTree(c, "classifier:n-order"), "del-node");
        expect(cls.dialog).toBe(true);
        expect(cls.title).toBe("删除类");
        const iface = await compare(createSampleModel, (c) => selectTree(c, "classifier:n-channel"), "del-node");
        expect(iface.title).toBe("删除接口");
        // Package
        const pkg = await compare(createSampleModel, (c) => selectTree(c, "package:pkg-pay"), "del-pkg");
        expect(pkg.dialog).toBe(true);
        expect(pkg.title).toBe("删除限界上下文");
        expect(pkg.lines).toEqual(["删除限界上下文「支付」？", "其下 0 个子限界上下文、2 个类、1 个接口、3 条关系将一并删除。"]);
        // Relation
        const rel = await compare(routeModel, (c) => selectRelation(c, "e-order-pay"), "del-edge");
        expect(rel.dialog).toBe(true);
        expect(rel.title).toBe("删除关系");
        // Note: both paths delete without a confirm dialog.
        const note = await compare(
            notesModel,
            async (c) => {
                await selectTree(c, "classifier:n-product");
                await fireEvent.click(c.querySelector('[data-note-row="nt-manual"] [data-act="note-row-open"]') as HTMLElement);
                await waitFor(() => expect(byTestId(c, "form-title").textContent).toBe("备注"));
            },
            "del-note"
        );
        expect(note.dialog).toBe(false);
    });

    it("English locale: Delete uses the English confirm copy and toast", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel(), lang: "en_US" });
        await selectTree(container, "classifier:n-channel");
        const ev = keydown(window, "Backspace");
        expect(ev.defaultPrevented).toBe(true);
        expect(confirmTitle(container)).toBe("Delete interface");
        expect(confirmLines(container)).toEqual([
            "Delete Interface “支付渠道 PaymentChannel”?",
            "3 connected relations will be deleted as well."
        ]);
        expect(confirmOkText(container)).toBe("Delete");
        await fireEvent.click(byTestId(container, "confirm-ok"));
        expect(modelOf(store).classifiers.some((c) => c.id === "n-channel")).toBe(false);
        expect(toastText(container)).toBe("Interface deleted");
    });

    it("a11y & copy: aria-keyshortcuts=Delete on the four right-panel delete buttons; canvasHint mentions Delete / Backspace (zh + en)", async () => {
        const { container } = await mountPanel({ model: notesModel() });
        await selectTree(container, "classifier:n-product");
        expect(container.querySelector('[data-act="del-node"]')?.getAttribute("aria-keyshortcuts")).toBe("Delete");
        await selectTree(container, "classifier:n-channel");
        expect(container.querySelector('[data-act="del-node"]')?.getAttribute("aria-keyshortcuts")).toBe("Delete");
        await selectTree(container, "package:pkg-order");
        expect(container.querySelector('[data-act="del-pkg"]')?.getAttribute("aria-keyshortcuts")).toBe("Delete");
        await selectRelation(container, "e-order-pay");
        expect(container.querySelector('[data-act="del-edge"]')?.getAttribute("aria-keyshortcuts")).toBe("Delete");
        await selectTree(container, "classifier:n-product");
        await fireEvent.click(container.querySelector('[data-note-row="nt-manual"] [data-act="note-row-open"]') as HTMLElement);
        await waitFor(() => expect(byTestId(container, "form-title").textContent).toBe("备注"));
        expect(container.querySelector('[data-act="del-note"]')?.getAttribute("aria-keyshortcuts")).toBe("Delete");
        expect(container.querySelector(".uml-cap-hint")?.textContent).toContain("选中后 Delete / Backspace 删除");

        const en = await mountPanel({ model: createSampleModel(), lang: "en_US" });
        expect(en.container.querySelector(".uml-cap-hint")?.textContent).toContain("Delete / Backspace to delete the selected item");
    });
});
