import { readFileSync } from "node:fs";
import { fireEvent, waitFor } from "@testing-library/svelte";
import { flushSync } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { layoutConflicts } from "@/model/drawio/avoidance";
import { computeClassLayout } from "@/model/drawio/classLayout";
import { createSampleModel } from "@/model/uml/sample";
import type { Model } from "@/model/uml/types";
import { byTestId, enMessages, fakePlugin, mountPanel, queryByTestId, wait, zhMessages } from "./helpers";

// ---------------------------------------------------------------------------
// v1.8 §16 (0.5.0 F5): non-fullscreen left / right pane hide — AC-165–AC-172
// plus the two cross-cutting checks deferred from F2 / F4 (AC-191, AC-163).
// ---------------------------------------------------------------------------

type Side = "left" | "right";

const HIDDEN_CLASS: Record<Side, string> = { left: "uml-tree-hidden", right: "uml-form-hidden" };
const SHOW_TEXT: Record<Side, string> = { left: "◧ 显示左栏", right: "◨ 显示右栏" };
const BASE_TEXT: Record<Side, string> = { left: "◧ 左栏", right: "◨ 右栏" };
const SHOW_TITLE: Record<Side, string> = { left: "显示左栏（模型结构）", right: "显示右栏（属性表单）" };
const HIDE_TITLE: Record<Side, string> = { left: "隐藏左栏（模型结构）", right: "隐藏右栏（属性表单）" };
const HIDDEN_TOAST: Record<Side, string> = { left: "已隐藏左栏（模型结构）", right: "已隐藏右栏（属性表单）" };
const SHOWN_TOAST: Record<Side, string> = { left: "已显示左栏（模型结构）", right: "已显示右栏（属性表单）" };

function sample(): Model {
    return createSampleModel();
}

/** Sample model + one note on the 订单 class (canvas note selection for the Delete cross-test). */
function notesModel(): Model {
    const model = createSampleModel();
    model.notes = [{ id: "nt-cls", text: "类备注", targetKind: "classifier", targetId: "n-order" }];
    return model;
}

// ---------------------------------------------------------------------------
// DOM helpers
// ---------------------------------------------------------------------------

function panelOf(container: HTMLElement): HTMLElement {
    const panel = container.querySelector(".uml-model-panel");
    if (!panel) {
        throw new Error("panel not found");
    }
    return panel as HTMLElement;
}

function paneBtn(container: HTMLElement, side: Side): HTMLButtonElement {
    return byTestId(container, `btn-pane-${side}`) as HTMLButtonElement;
}

function toastText(container: HTMLElement): string {
    return (byTestId(container, "toast").textContent ?? "").trim();
}

function isHidden(container: HTMLElement, side: Side): boolean {
    return panelOf(container).classList.contains(HIDDEN_CLASS[side]);
}

function isFs(container: HTMLElement): boolean {
    return panelOf(container).classList.contains("uml-canvas-fs");
}

async function clickPane(container: HTMLElement, side: Side): Promise<void> {
    await fireEvent.click(paneBtn(container, side));
    flushSync();
}

async function enterFs(container: HTMLElement): Promise<void> {
    await fireEvent.click(byTestId(container, "btn-canvas-fs"));
    await waitFor(() => expect(isFs(container)).toBe(true));
}

async function exitFs(container: HTMLElement): Promise<void> {
    await fireEvent.click(byTestId(container, "btn-canvas-fs"));
    await waitFor(() => expect(isFs(container)).toBe(false));
}

async function altShiftF(): Promise<void> {
    await fireEvent.keyDown(window, { key: "F", code: "KeyF", altKey: true, shiftKey: true });
}

async function expectBothShown(container: HTMLElement): Promise<void> {
    for (const side of ["left", "right"] as const) {
        expect(isHidden(container, side), `${side} hidden class`).toBe(false);
        expect(paneBtn(container, side).textContent?.trim(), `${side} label`).toBe(BASE_TEXT[side]);
        expect(paneBtn(container, side).getAttribute("aria-pressed"), `${side} aria-pressed`).toBe("true");
        expect(paneBtn(container, side).classList.contains("is-on"), `${side} is-on`).toBe(false);
    }
}

async function selectTree(container: HTMLElement, key: string): Promise<void> {
    const row = container.querySelector(`[data-sel="${key}"]`);
    expect(row, `tree row ${key}`).not.toBeNull();
    await fireEvent.click(row as HTMLElement);
    flushSync();
}

/** Pointer press + release on a canvas node (selects it through the same path a user takes). */
async function selectOnCanvas(container: HTMLElement, nodeId: string): Promise<void> {
    const box = container.querySelector(`.uml-diagram [data-node="${nodeId}"] .uml-nd-box`);
    expect(box, `canvas node ${nodeId}`).not.toBeNull();
    await fireEvent.pointerDown(box as Element, { button: 0, clientX: 200, clientY: 200 });
    await fireEvent.pointerUp(window, { clientX: 200, clientY: 200 });
    flushSync();
}

function keydown(target: EventTarget, key: string): KeyboardEvent {
    flushSync();
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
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

function nodeEl(container: HTMLElement, id: string): Element {
    const el = container.querySelector(`.uml-diagram [data-node="${id}"]`);
    if (!el) {
        throw new Error(`node ${id} not found`);
    }
    return el;
}

function nodeHandle(container: HTMLElement, dir: string): Element {
    const el = container.querySelector(`[data-node-handle="${dir}"]`);
    if (!el) {
        throw new Error(`node handle ${dir} not found`);
    }
    return el;
}

/** Workspace fixture copied from the canvas-fullscreen reset test: two projects 甲 / 乙. */
function seedProjects(): Record<string, unknown> {
    const modelFile = (name: string) => {
        const model = createSampleModel();
        model.name = name;
        return { schemaVersion: 4, rev: 1, updatedAt: "2026-12-16T08:00:00.000Z", model };
    };
    return {
        "index.json": {
            schemaVersion: 4,
            rev: 1,
            activeProjectId: "prj-a",
            projects: [
                { id: "prj-a", name: "甲", createdAt: "2026-12-16T08:00:00.000Z" },
                { id: "prj-b", name: "乙", createdAt: "2026-12-16T08:00:00.000Z" }
            ]
        },
        "projects/prj-a.json": modelFile("甲"),
        "projects/prj-b.json": modelFile("乙")
    };
}

function rowAct(container: HTMLElement, name: string, act: "pick" | "rename" | "dup" | "del"): HTMLButtonElement {
    const rows = Array.from(container.querySelectorAll('[data-testid="project-row"]')) as HTMLElement[];
    const row = rows.find((candidate) => (candidate.querySelector(".uml-proj-row-name")?.textContent ?? "").trim() === name);
    if (!row) {
        throw new Error(`project row not found: ${name}`);
    }
    return row.querySelector(`[data-proj-act="${act}"]`) as HTMLButtonElement;
}

async function openProjMenu(container: HTMLElement): Promise<void> {
    await fireEvent.click(container.querySelector("#uml-btn-proj-menu") as HTMLElement);
    await waitFor(() => expect(queryByTestId(container, "project-menu")).not.toBeNull());
}

let clock = 1000;

beforeEach(() => {
    clock = 1000;
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

// ===========================================================================
// §16.1 入口与形态 (AC-165)
// ===========================================================================

describe("pane toggle buttons — entry & shape (§16.1, AC-165)", () => {
    it("exposes two native toggle buttons in the canvas toolbar: reset layout → ◧ 左栏 → ◨ 右栏 → ⤢ 全屏, with initial text, aria and live targets", async () => {
        const { container } = await mountPanel({ model: sample() });
        const toolbar = container.querySelector('.uml-zoom-tools[role="toolbar"]');
        expect(toolbar).not.toBeNull();
        expect(toolbar?.getAttribute("aria-label")).toBe("画布缩放、布局、侧栏与全屏");

        const left = paneBtn(container, "left");
        const right = paneBtn(container, "right");
        expect(left.id).toBe("btn-pane-left");
        expect(left.getAttribute("data-testid")).toBe("btn-pane-left");
        expect(right.id).toBe("btn-pane-right");
        expect(right.getAttribute("data-testid")).toBe("btn-pane-right");

        // Native buttons, always enabled.
        for (const [btn, side] of [[left, "left"], [right, "right"]] as const) {
            expect(btn.tagName, `${side} tag`).toBe("BUTTON");
            expect(btn.getAttribute("type"), `${side} type`).toBe("button");
            expect(btn.disabled, `${side} disabled`).toBe(false);
            expect(toolbar?.contains(btn), `${side} in toolbar`).toBe(true);
        }

        // Initial (both shown) labels, pressed state, titles and highlight.
        expect(left.textContent?.trim()).toBe("◧ 左栏");
        expect(right.textContent?.trim()).toBe("◨ 右栏");
        expect(left.getAttribute("aria-pressed")).toBe("true");
        expect(right.getAttribute("aria-pressed")).toBe("true");
        expect(left.getAttribute("aria-label")).toBe("隐藏左栏（模型结构）");
        expect(left.getAttribute("title")).toBe("隐藏左栏（模型结构）");
        expect(right.getAttribute("aria-label")).toBe("隐藏右栏（属性表单）");
        expect(right.getAttribute("title")).toBe("隐藏右栏（属性表单）");
        expect(left.classList.contains("is-on")).toBe(false);
        expect(right.classList.contains("is-on")).toBe(false);

        // aria-controls points at the real pane <aside> elements.
        expect(left.getAttribute("aria-controls")).toBe("uml-tree-pane");
        expect(right.getAttribute("aria-controls")).toBe("uml-form");
        const treePane = container.querySelector("#uml-tree-pane");
        const formPane = container.querySelector("#uml-form");
        expect(treePane?.tagName).toBe("ASIDE");
        expect(treePane?.classList.contains("uml-tree-pane")).toBe(true);
        expect(treePane?.querySelector('[role="tree"]')).not.toBeNull();
        expect(formPane?.tagName).toBe("ASIDE");
        expect(formPane?.classList.contains("uml-form-pane")).toBe(true);
        expect(container.querySelectorAll("#uml-tree-pane").length).toBe(1);
        expect(container.querySelectorAll("#uml-form").length).toBe(1);
        // Both panes start inside the workspace, visible (no hidden class on the root).
        expect(container.querySelector("#uml-workspace")?.contains(treePane as Node)).toBe(true);
        expect(container.querySelector("#uml-workspace")?.contains(formPane as Node)).toBe(true);
        expect(isHidden(container, "left")).toBe(false);
        expect(isHidden(container, "right")).toBe(false);

        // Toolbar order: 重置布局 → ◧ 左栏 → ◨ 右栏 → ⤢ 全屏.
        const children = Array.from(toolbar?.children ?? []);
        const indexOf = (el: Element | null): number => (el ? children.indexOf(el) : -1);
        const resetIdx = indexOf(container.querySelector("#uml-reset-layout"));
        const leftIdx = indexOf(left);
        const rightIdx = indexOf(right);
        const fsIdx = indexOf(byTestId(container, "btn-canvas-fs"));
        expect(resetIdx).toBeGreaterThanOrEqual(0);
        expect(leftIdx).toBe(resetIdx + 1);
        expect(rightIdx).toBe(leftIdx + 1);
        expect(fsIdx).toBeGreaterThan(rightIdx);
    });

    it("hiding a pane flips its button text, aria-pressed, aria-label / title and the highlight class on the same DOM node", async () => {
        const { container } = await mountPanel({ model: sample() });
        const left = paneBtn(container, "left");
        const right = paneBtn(container, "right");

        await clickPane(container, "left");
        expect(paneBtn(container, "left")).toBe(left);
        expect(left.textContent?.trim()).toBe("◧ 显示左栏");
        expect(left.getAttribute("aria-pressed")).toBe("false");
        expect(left.getAttribute("aria-label")).toBe("显示左栏（模型结构）");
        expect(left.getAttribute("title")).toBe("显示左栏（模型结构）");
        expect(left.classList.contains("is-on")).toBe(true);
        // The other toggle is untouched.
        expect(right.textContent?.trim()).toBe("◨ 右栏");
        expect(right.getAttribute("aria-pressed")).toBe("true");
        expect(right.classList.contains("is-on")).toBe(false);

        await clickPane(container, "left");
        expect(paneBtn(container, "left")).toBe(left);
        expect(left.textContent?.trim()).toBe("◧ 左栏");
        expect(left.getAttribute("aria-pressed")).toBe("true");
        expect(left.getAttribute("aria-label")).toBe("隐藏左栏（模型结构）");
        expect(left.getAttribute("title")).toBe("隐藏左栏（模型结构）");
        expect(left.classList.contains("is-on")).toBe(false);

        await clickPane(container, "right");
        expect(right.textContent?.trim()).toBe("◨ 显示右栏");
        expect(right.getAttribute("aria-pressed")).toBe("false");
        expect(right.getAttribute("aria-label")).toBe("显示右栏（属性表单）");
        expect(right.getAttribute("title")).toBe("显示右栏（属性表单）");
        expect(right.classList.contains("is-on")).toBe(true);

        await clickPane(container, "right");
        expect(right.textContent?.trim()).toBe("◨ 右栏");
        expect(right.getAttribute("aria-pressed")).toBe("true");
        expect(right.getAttribute("aria-label")).toBe("隐藏右栏（属性表单）");
        expect(right.getAttribute("title")).toBe("隐藏右栏（属性表单）");
        expect(right.classList.contains("is-on")).toBe(false);
    });
});

// ===========================================================================
// §16.2 行为：显示 / 隐藏效果 (AC-166)
// ===========================================================================

describe("hide / show behavior (§16.2, AC-166)", () => {
    it("hiding the left pane sets uml-tree-hidden and toasts; restoring flips it back, leaving right pane / top bar / toolbar intact", async () => {
        const { container } = await mountPanel({ model: sample() });
        const toast = byTestId(container, "toast");
        expect(toast.getAttribute("role")).toBe("status");

        await clickPane(container, "left");
        expect(isHidden(container, "left")).toBe(true);
        expect(isHidden(container, "right")).toBe(false);
        // Panes, top bar, toolbar and canvas all stay in the DOM (CSS hides the tree pane).
        expect(container.querySelector("#uml-tree-pane")).not.toBeNull();
        expect(container.querySelector("#uml-form")).not.toBeNull();
        expect(container.querySelector(".uml-topbar")).not.toBeNull();
        expect(container.querySelector('.uml-zoom-tools[role="toolbar"]')).not.toBeNull();
        expect(container.querySelector(".uml-diagram")).not.toBeNull();
        expect(paneBtn(container, "left").textContent?.trim()).toBe("◧ 显示左栏");
        expect(paneBtn(container, "left").getAttribute("aria-pressed")).toBe("false");
        expect(paneBtn(container, "right").textContent?.trim()).toBe("◨ 右栏");
        expect(toastText(container)).toBe("已隐藏左栏（模型结构）");

        await clickPane(container, "left");
        expect(isHidden(container, "left")).toBe(false);
        expect(container.querySelector("#uml-tree-pane")).not.toBeNull();
        expect(paneBtn(container, "left").textContent?.trim()).toBe("◧ 左栏");
        expect(paneBtn(container, "left").getAttribute("aria-pressed")).toBe("true");
        expect(toastText(container)).toBe("已显示左栏（模型结构）");
    });

    it("hiding the right pane is symmetric: uml-form-hidden + hide / show toasts, left pane untouched", async () => {
        const { container } = await mountPanel({ model: sample() });

        await clickPane(container, "right");
        expect(isHidden(container, "right")).toBe(true);
        expect(isHidden(container, "left")).toBe(false);
        expect(container.querySelector("#uml-form")).not.toBeNull();
        expect(container.querySelector("#uml-tree-pane")).not.toBeNull();
        expect(container.querySelector(".uml-topbar")).not.toBeNull();
        expect(container.querySelector('.uml-zoom-tools[role="toolbar"]')).not.toBeNull();
        expect(paneBtn(container, "right").textContent?.trim()).toBe("◨ 显示右栏");
        expect(paneBtn(container, "right").getAttribute("aria-pressed")).toBe("false");
        expect(paneBtn(container, "left").textContent?.trim()).toBe("◧ 左栏");
        expect(toastText(container)).toBe("已隐藏右栏（属性表单）");

        await clickPane(container, "right");
        expect(isHidden(container, "right")).toBe(false);
        expect(paneBtn(container, "right").textContent?.trim()).toBe("◨ 右栏");
        expect(paneBtn(container, "right").getAttribute("aria-pressed")).toBe("true");
        expect(toastText(container)).toBe("已显示右栏（属性表单）");
    });

    it("toggling never closes an open confirm / export / help dialog", async () => {
        const { container } = await mountPanel({ model: sample() });

        // Help dialog stays open across a left hide and a right hide.
        await fireEvent.click(container.querySelector("#uml-btn-help") as HTMLElement);
        expect(queryByTestId(container, "help-dialog")).not.toBeNull();
        await clickPane(container, "left");
        expect(queryByTestId(container, "help-dialog")).not.toBeNull();
        expect(isHidden(container, "left")).toBe(true);
        await clickPane(container, "right");
        expect(queryByTestId(container, "help-dialog")).not.toBeNull();
        expect(isHidden(container, "right")).toBe(true);
        await fireEvent.click(byTestId(container, "help-ok"));
        expect(queryByTestId(container, "help-dialog")).toBeNull();

        // Confirm dialog stays open across both toggles.
        await fireEvent.click(container.querySelector("#uml-btn-sample") as HTMLElement);
        expect(confirmDialog(container)).not.toBeNull();
        const titleBefore = confirmTitle(container);
        await clickPane(container, "left");
        expect(confirmDialog(container)).not.toBeNull();
        expect(confirmTitle(container)).toBe(titleBefore);
        expect(isHidden(container, "left")).toBe(false);
        await clickPane(container, "left");
        expect(confirmDialog(container)).not.toBeNull();
        expect(isHidden(container, "left")).toBe(true);
        await fireEvent.click(byTestId(container, "confirm-cancel"));
        expect(confirmDialog(container)).toBeNull();

        // Export dialog stays open across a right toggle.
        await fireEvent.click(container.querySelector("#uml-btn-export") as HTMLElement);
        await waitFor(() => expect(queryByTestId(container, "export-dialog")).not.toBeNull());
        await clickPane(container, "right");
        expect(queryByTestId(container, "export-dialog")).not.toBeNull();
        expect(isHidden(container, "right")).toBe(false);
        await fireEvent.click(byTestId(container, "export-cancel"));
        expect(queryByTestId(container, "export-dialog")).toBeNull();
    });

    it("clicking a pane toggle closes an open create / project menu through the existing outside-click rule, while the toggle itself only hides / shows the pane", async () => {
        // Create menu (double-click blank canvas).
        {
            const model = sample();
            const layout = computeClassLayout(model, "zh");
            const { container } = await mountPanel({ model });
            const svg = container.querySelector(".uml-diagram") as SVGSVGElement;
            mockSvgRect(svg, layout.width, layout.height);
            vi.spyOn(performance, "now").mockImplementation(() => clock);
            clock += 10000;
            await fireEvent.pointerDown(svg, { button: 0, clientX: 500, clientY: 250 });
            await fireEvent.pointerUp(window, { clientX: 500, clientY: 250 });
            clock += 120;
            await fireEvent.pointerDown(svg, { button: 0, clientX: 500, clientY: 250 });
            await fireEvent.pointerUp(window, { clientX: 500, clientY: 250 });
            clock += 10000;
            await waitFor(() => expect(queryByTestId(container, "create-menu")).not.toBeNull());

            const left = paneBtn(container, "left");
            // A real click starts with mousedown → the document-level handler closes the create menu.
            await fireEvent.mouseDown(left);
            await fireEvent.click(left);
            await waitFor(() => expect(queryByTestId(container, "create-menu")).toBeNull());
            expect(isHidden(container, "left")).toBe(true);
            expect(toastText(container)).toBe("已隐藏左栏（模型结构）");
        }
        // Project menu.
        {
            const { container } = await mountPanel({ model: sample() });
            await openProjMenu(container);
            const right = paneBtn(container, "right");
            await fireEvent.mouseDown(right);
            await fireEvent.click(right);
            await waitFor(() => expect(queryByTestId(container, "project-menu")).toBeNull());
            expect(isHidden(container, "right")).toBe(true);
            expect(toastText(container)).toBe("已隐藏右栏（属性表单）");
        }
    });
});

// ===========================================================================
// §16.2 保持项与隐藏期间 DOM 同步 (AC-167)
// ===========================================================================

describe("kept state & hidden-pane DOM sync (§16.2, AC-167)", () => {
    it("hiding and showing keeps zoom, selection and the model; the canvas scroll offsets are written back and again on the next frame", async () => {
        const model = sample();
        const layout = computeClassLayout(model, "zh");
        const { container, store, plugin } = await mountPanel({ model });
        await selectTree(container, "classifier:n-order");
        expect(byTestId(container, "form-title").textContent).toBe("订单 Order");
        await fireEvent.click(container.querySelector("#uml-zoom-in") as HTMLElement);
        await waitFor(() => expect(byTestId(container, "zoom-pct").textContent).toBe("125%"));
        expect(container.querySelector(".uml-diagram")?.getAttribute("width")).toBe(String(Math.round(layout.width * 1.25)));
        const scroller = container.querySelector(".uml-canvas-scroll") as HTMLElement;
        scroller.scrollLeft = 120;
        scroller.scrollTop = 80;
        const revBefore = store.getState().file.rev;
        const savesBefore = plugin.saveCalls;
        const modelBefore = JSON.stringify(store.getState().file.model);

        // Capture the next-frame write-back (rAF) so it can be flushed by the test.
        const rafCallbacks: FrameRequestCallback[] = [];
        vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
            rafCallbacks.push(cb);
            return rafCallbacks.length;
        });
        vi.stubGlobal("cancelAnimationFrame", () => {});

        await clickPane(container, "left");
        // Zoom, canvas size and selection are unchanged.
        expect(byTestId(container, "zoom-pct").textContent).toBe("125%");
        expect(container.querySelector(".uml-diagram")?.getAttribute("width")).toBe(String(Math.round(layout.width * 1.25)));
        expect(byTestId(container, "form-title").textContent).toBe("订单 Order");
        expect(container.querySelector('[data-sel="classifier:n-order"]')?.getAttribute("aria-selected")).toBe("true");
        expect(container.querySelector('.uml-diagram [data-node="n-order"]')?.classList.contains("is-selected")).toBe(true);
        // Immediate scroll write-back + a second write on the next animation frame.
        expect(scroller.scrollLeft).toBe(120);
        expect(scroller.scrollTop).toBe(80);
        await waitFor(() => expect(rafCallbacks.length).toBeGreaterThan(0));
        scroller.scrollLeft = 0; // simulate the browser snapping the scroller after the layout change
        scroller.scrollTop = 0;
        for (const cb of rafCallbacks.splice(0)) {
            cb(16);
        }
        expect(scroller.scrollLeft).toBe(120);
        expect(scroller.scrollTop).toBe(80);

        // Same on the right pane, hide and show.
        await clickPane(container, "right");
        expect(byTestId(container, "zoom-pct").textContent).toBe("125%");
        expect(scroller.scrollLeft).toBe(120);
        expect(scroller.scrollTop).toBe(80);
        await waitFor(() => expect(rafCallbacks.length).toBeGreaterThan(0));
        scroller.scrollLeft = 0;
        scroller.scrollTop = 0;
        for (const cb of rafCallbacks.splice(0)) {
            cb(16);
        }
        expect(scroller.scrollLeft).toBe(120);
        expect(scroller.scrollTop).toBe(80);

        await clickPane(container, "right");
        await clickPane(container, "left");
        expect(byTestId(container, "zoom-pct").textContent).toBe("125%");
        expect(byTestId(container, "form-title").textContent).toBe("订单 Order");
        expect(container.querySelector('.uml-diagram [data-node="n-order"]')?.classList.contains("is-selected")).toBe(true);

        // Pure view state: the model and the save pipeline are untouched.
        expect(store.getState().file.rev).toBe(revBefore);
        expect(plugin.saveCalls).toBe(savesBefore);
        expect(JSON.stringify(store.getState().file.model)).toBe(modelBefore);
    });

    it("while the right pane is hidden, canvas selection still updates the hidden form DOM and restoring shows the latest selection", async () => {
        const { container } = await mountPanel({ model: sample() });
        await selectTree(container, "classifier:n-order");
        expect(byTestId(container, "form-title").textContent).toBe("订单 Order");
        await fireEvent.click(container.querySelector("#uml-zoom-in") as HTMLElement);
        await waitFor(() => expect(byTestId(container, "zoom-pct").textContent).toBe("125%"));

        await clickPane(container, "right");
        expect(isHidden(container, "right")).toBe(true);
        const form = container.querySelector("#uml-form") as HTMLElement;
        expect(form).not.toBeNull();
        expect(form.querySelector('[data-testid="form-title"]')?.textContent).toBe("订单 Order");

        // Select another node on the canvas while the right pane is hidden.
        await selectOnCanvas(container, "n-product");
        expect(container.querySelector('.uml-diagram [data-node="n-product"]')?.classList.contains("is-selected")).toBe(true);
        expect(container.querySelector('.uml-diagram [data-node="n-order"]')?.classList.contains("is-selected")).toBe(false);
        // The hidden form DOM has already switched to the new selection; the tree follows too.
        expect(byTestId(container, "form-title").textContent).toBe("商品 Product");
        expect(form.querySelector('[data-testid="form-title"]')?.textContent).toBe("商品 Product");
        expect(container.querySelector('[data-sel="classifier:n-product"]')?.getAttribute("aria-selected")).toBe("true");
        expect(container.querySelector('[data-sel="classifier:n-order"]')?.getAttribute("aria-selected")).toBe("false");

        // Restoring shows the latest selection and keeps the zoom.
        await clickPane(container, "right");
        expect(isHidden(container, "right")).toBe(false);
        expect(toastText(container)).toBe("已显示右栏（属性表单）");
        expect(byTestId(container, "form-title").textContent).toBe("商品 Product");
        expect(byTestId(container, "zoom-pct").textContent).toBe("125%");
    });

    it("while the left tree is hidden, selection and model changes keep updating its DOM", async () => {
        const { container, store } = await mountPanel({ model: sample() });
        await clickPane(container, "left");
        expect(isHidden(container, "left")).toBe(true);
        const tree = container.querySelector("#uml-tree-pane") as HTMLElement;
        expect(tree).not.toBeNull();

        // Canvas selection keeps the hidden tree's selected row in sync.
        await selectOnCanvas(container, "n-order");
        expect(tree.querySelector('[data-sel="classifier:n-order"]')?.getAttribute("aria-selected")).toBe("true");
        await selectOnCanvas(container, "n-card");
        expect(tree.querySelector('[data-sel="classifier:n-card"]')?.getAttribute("aria-selected")).toBe("true");
        expect(tree.querySelector('[data-sel="classifier:n-order"]')?.getAttribute("aria-selected")).toBe("false");

        // A model change (new top-level package) appears in the hidden tree DOM as well.
        expect(tree.querySelectorAll('[data-sel^="package:"]').length).toBe(3);
        await fireEvent.click(byTestId(container, "add-package"));
        flushSync();
        expect(store.getState().file.model.packages.length).toBe(4);
        expect(tree.querySelectorAll('[data-sel^="package:"]').length).toBe(4);
        expect(tree.querySelector(".uml-t-row.on")?.getAttribute("data-sel") ?? "").toMatch(/^package:/);
        // Still hidden until the toggle is pressed again.
        expect(isHidden(container, "left")).toBe(true);
        await clickPane(container, "left");
        expect(isHidden(container, "left")).toBe(false);
        expect(tree.querySelectorAll('[data-sel^="package:"]').length).toBe(4);
    });

    it("export stays untouched: the export dialog shows the same file name and page size before and after both panes are hidden", async () => {
        const { container, store, plugin } = await mountPanel({ model: sample() });
        const revBefore = store.getState().file.rev;
        const savesBefore = plugin.saveCalls;
        const modelBefore = JSON.stringify(store.getState().file.model);

        const readSummary = () => ({
            name: (byTestId(container, "export-file-name").textContent ?? "").trim(),
            size: (byTestId(container, "export-page-size").textContent ?? "").trim()
        });
        await fireEvent.click(container.querySelector("#uml-btn-export") as HTMLElement);
        const before = readSummary();
        expect(before).toEqual({ name: "电商订单系统.drawio", size: "1029 × 394" });
        await fireEvent.click(byTestId(container, "export-cancel"));

        await clickPane(container, "left");
        await clickPane(container, "right");
        expect(isHidden(container, "left")).toBe(true);
        expect(isHidden(container, "right")).toBe(true);

        await fireEvent.click(container.querySelector("#uml-btn-export") as HTMLElement);
        expect(readSummary()).toEqual(before);
        await fireEvent.click(byTestId(container, "export-cancel"));

        expect(store.getState().file.rev).toBe(revBefore);
        expect(plugin.saveCalls).toBe(savesBefore);
        expect(JSON.stringify(store.getState().file.model)).toBe(modelBefore);
    });
});

// ===========================================================================
// §16.3 状态与持久化 (AC-168)
// ===========================================================================

describe("pure view state & reset (§16.3, AC-168)", () => {
    it("pane state is never persisted: no model write, no storage write, and a fresh panel mount shows both panes again", async () => {
        localStorage.clear();
        const model = sample();
        const plugin = fakePlugin();
        const first = await mountPanel({ model, plugin, debounceMs: 5 });
        const modelBefore = JSON.stringify(first.store.getState().file.model);
        const filesBefore = JSON.stringify(plugin.files);
        const savesBefore = plugin.saveCalls;
        const storageBefore = localStorage.length;
        expect(filesBefore).not.toContain("uml-tree-hidden");
        expect(filesBefore).not.toContain("btn-pane");

        await clickPane(first.container, "left");
        await clickPane(first.container, "right");
        expect(isHidden(first.container, "left")).toBe(true);
        expect(isHidden(first.container, "right")).toBe(true);
        await clickPane(first.container, "left");
        expect(isHidden(first.container, "left")).toBe(false);
        expect(isHidden(first.container, "right")).toBe(true);

        expect(JSON.stringify(first.store.getState().file.model)).toBe(modelBefore);
        expect(JSON.stringify(plugin.files)).toBe(filesBefore);
        expect(plugin.saveCalls).toBe(savesBefore);
        expect(localStorage.length).toBe(storageBefore);
        await wait(20);
        expect(plugin.saveCalls).toBe(savesBefore);

        // Refresh / re-open the panel on the same workspace: both panes are shown again.
        first.unmount();
        const second = await mountPanel({ plugin });
        await expectBothShown(second.container);
        expect(second.container.querySelectorAll("#uml-tree-pane").length).toBe(1);
        expect(second.container.querySelectorAll("#uml-form").length).toBe(1);
    });

    it("switching, creating, copying and deleting a project resets both panes to shown", async () => {
        const plugin = fakePlugin(seedProjects());
        const { container } = await mountPanel({ plugin });
        expect(isHidden(container, "left")).toBe(false);
        expect(isHidden(container, "right")).toBe(false);

        // Switch
        await clickPane(container, "left");
        await clickPane(container, "right");
        expect(isHidden(container, "left")).toBe(true);
        expect(isHidden(container, "right")).toBe(true);
        await openProjMenu(container);
        await fireEvent.click(rowAct(container, "乙", "pick"));
        await waitFor(() => expect(toastText(container)).toBe("已切换到工程「乙」"));
        await expectBothShown(container);

        // Create
        await clickPane(container, "left");
        await clickPane(container, "right");
        await openProjMenu(container);
        await fireEvent.click(byTestId(container, "project-new"));
        await waitFor(() => expect(toastText(container)).toBe("已新建工程「未命名工程」"));
        await expectBothShown(container);

        // Copy
        await clickPane(container, "left");
        await clickPane(container, "right");
        await openProjMenu(container);
        await fireEvent.click(rowAct(container, "乙", "dup"));
        await waitFor(() => expect(toastText(container)).toBe("已复制为工程「乙 副本」"));
        await expectBothShown(container);

        // Delete (confirm dialog → the active project is deleted and its neighbour opens)
        await clickPane(container, "left");
        await clickPane(container, "right");
        await openProjMenu(container);
        await fireEvent.click(rowAct(container, "乙 副本", "del"));
        await fireEvent.click(byTestId(container, "confirm-ok"));
        await waitFor(() => expect(toastText(container)).toBe("已删除工程「乙 副本」"));
        await expectBothShown(container);
    });
});

// ===========================================================================
// §16.4 与画布全屏的关系 (AC-169)
// ===========================================================================

describe("canvas fullscreen stacking (§16.4, AC-169)", () => {
    it("fullscreen leaves the pane state untouched and hiding is restored on exit; the two toggles stay in the DOM (CSS hides them in fullscreen)", async () => {
        const { container } = await mountPanel({ model: sample() });
        await clickPane(container, "left");
        expect(isHidden(container, "left")).toBe(true);
        expect(toastText(container)).toBe("已隐藏左栏（模型结构）");

        await enterFs(container);
        expect(isFs(container)).toBe(true);
        // Fullscreen does not change the pane state.
        expect(isHidden(container, "left")).toBe(true);
        expect(isHidden(container, "right")).toBe(false);
        const left = paneBtn(container, "left");
        const right = paneBtn(container, "right");
        expect(left.textContent?.trim()).toBe("◧ 显示左栏");
        expect(left.getAttribute("aria-pressed")).toBe("false");
        expect(left.classList.contains("is-on")).toBe(true);
        expect(right.textContent?.trim()).toBe("◨ 右栏");
        expect(right.getAttribute("aria-pressed")).toBe("true");
        expect(toastText(container)).toBe("已进入画布全屏（Esc 或「退出全屏」退出）");

        // Exit fullscreen: the pre-fullscreen pane state comes back (left still hidden, button still highlighted).
        await exitFs(container);
        expect(isHidden(container, "left")).toBe(true);
        expect(isHidden(container, "right")).toBe(false);
        expect(paneBtn(container, "left")).toBe(left);
        expect(left.textContent?.trim()).toBe("◧ 显示左栏");
        expect(left.getAttribute("aria-pressed")).toBe("false");
        expect(left.classList.contains("is-on")).toBe(true);
        expect(right.textContent?.trim()).toBe("◨ 右栏");
        expect(right.getAttribute("aria-pressed")).toBe("true");
        expect(toastText(container)).toBe("已退出画布全屏");

        // The same button restores the pane.
        await clickPane(container, "left");
        expect(isHidden(container, "left")).toBe(false);
        expect(left.textContent?.trim()).toBe("◧ 左栏");
        expect(left.getAttribute("aria-pressed")).toBe("true");
        expect(toastText(container)).toBe("已显示左栏（模型结构）");
    });

    it("both panes visible: entering and exiting fullscreen keeps both visible", async () => {
        const { container } = await mountPanel({ model: sample() });
        await enterFs(container);
        expect(isHidden(container, "left")).toBe(false);
        expect(isHidden(container, "right")).toBe(false);
        await exitFs(container);
        await expectBothShown(container);
        expect(toastText(container)).toBe("已退出画布全屏");
    });

    it("fullscreen and pane hiding stack independently (both hidden / right hidden; Alt+Shift+F and Esc paths)", async () => {
        const { container } = await mountPanel({ model: sample() });
        await clickPane(container, "left");
        await clickPane(container, "right");
        expect(isHidden(container, "left")).toBe(true);
        expect(isHidden(container, "right")).toBe(true);

        // Enter fullscreen via the toolbar button, exit via Esc.
        await enterFs(container);
        expect(isFs(container)).toBe(true);
        expect(isHidden(container, "left")).toBe(true);
        expect(isHidden(container, "right")).toBe(true);
        expect(paneBtn(container, "left").textContent?.trim()).toBe("◧ 显示左栏");
        expect(paneBtn(container, "right").textContent?.trim()).toBe("◨ 显示右栏");
        await fireEvent.keyDown(window, { key: "Escape" });
        await waitFor(() => expect(isFs(container)).toBe(false));
        expect(isHidden(container, "left")).toBe(true);
        expect(isHidden(container, "right")).toBe(true);

        // Restore only the left pane — the right pane stays hidden.
        await clickPane(container, "left");
        expect(isHidden(container, "left")).toBe(false);
        expect(isHidden(container, "right")).toBe(true);
        expect(toastText(container)).toBe("已显示左栏（模型结构）");

        // Alt+Shift+F in and out: the right pane stays hidden.
        await altShiftF();
        await waitFor(() => expect(isFs(container)).toBe(true));
        expect(isHidden(container, "left")).toBe(false);
        expect(isHidden(container, "right")).toBe(true);
        await altShiftF();
        await waitFor(() => expect(isFs(container)).toBe(false));
        expect(isHidden(container, "left")).toBe(false);
        expect(isHidden(container, "right")).toBe(true);
        expect(paneBtn(container, "right").textContent?.trim()).toBe("◨ 显示右栏");
        expect(paneBtn(container, "right").getAttribute("aria-pressed")).toBe("false");
    });
});

// ===========================================================================
// §16.2 独立与叠加组合 (AC-170)
// ===========================================================================

describe("independent combinations (§16.2, AC-170)", () => {
    it("left and right toggle independently: only-right → both → only-left → neither; restoring one leaves the other hidden", async () => {
        const { container } = await mountPanel({ model: sample() });

        // Only the right pane hidden.
        await clickPane(container, "right");
        expect(isHidden(container, "left")).toBe(false);
        expect(isHidden(container, "right")).toBe(true);
        expect(toastText(container)).toBe("已隐藏右栏（属性表单）");

        // Both hidden (non-fullscreen): workspace, top bar and toolbar stay; both panes stay in the DOM.
        await clickPane(container, "left");
        expect(isHidden(container, "left")).toBe(true);
        expect(isHidden(container, "right")).toBe(true);
        expect(container.querySelector(".uml-topbar")).not.toBeNull();
        expect(container.querySelector('.uml-zoom-tools[role="toolbar"]')).not.toBeNull();
        expect(container.querySelector("#uml-workspace")).not.toBeNull();
        expect(container.querySelector("#uml-tree-pane")).not.toBeNull();
        expect(container.querySelector("#uml-form")).not.toBeNull();
        expect(container.querySelector(".uml-diagram")).not.toBeNull();
        expect(paneBtn(container, "left").textContent?.trim()).toBe("◧ 显示左栏");
        expect(paneBtn(container, "right").textContent?.trim()).toBe("◨ 显示右栏");
        expect(toastText(container)).toBe("已隐藏左栏（模型结构）");

        // Restore only the right pane — the left pane stays hidden.
        await clickPane(container, "right");
        expect(isHidden(container, "left")).toBe(true);
        expect(isHidden(container, "right")).toBe(false);
        expect(paneBtn(container, "right").textContent?.trim()).toBe("◨ 右栏");
        expect(paneBtn(container, "right").getAttribute("aria-pressed")).toBe("true");
        expect(paneBtn(container, "left").textContent?.trim()).toBe("◧ 显示左栏");
        expect(paneBtn(container, "left").getAttribute("aria-pressed")).toBe("false");
        expect(paneBtn(container, "left").classList.contains("is-on")).toBe(true);
        expect(toastText(container)).toBe("已显示右栏（属性表单）");

        // Restore the left pane too → neither hidden.
        await clickPane(container, "left");
        await expectBothShown(container);
        expect(toastText(container)).toBe("已显示左栏（模型结构）");
    });
});

// ===========================================================================
// §16.5 窄屏 / 暗色 / 样式 (AC-171)
// ===========================================================================

describe("narrow 390 / dark / CSS (§16.5, AC-171)", () => {
    const scss = readFileSync("src/index.scss", "utf8");

    it("hidden panes are display:none, the toggles are hidden in fullscreen, and the highlighted state uses theme variables only", () => {
        // Hidden side panes: display:none on the pane classes owned by the panel root.
        expect(scss).toMatch(
            /\.uml-model-panel\.uml-tree-hidden\s+\.uml-tree-pane,\s*\.uml-model-panel\.uml-form-hidden\s+\.uml-form-pane\s*\{[^}]*display:\s*none/
        );
        // Fullscreen (§12) hides the two pane toggles via CSS (they stay in the DOM, state untouched).
        expect(scss).toMatch(/\.uml-model-panel\.uml-canvas-fs\s+\.uml-pane-btn\s*\{[^}]*display:\s*none/);

        // Hidden-state highlight: accent-soft background + accent-line border + accent text, no fixed light colours.
        const onRule = /\.uml-model-panel \.uml-pane-btn\.is-on\s*\{([^}]*)\}/.exec(scss);
        expect(onRule, "pane button highlight rule").not.toBeNull();
        const body = onRule?.[1] ?? "";
        expect(body).toMatch(/background:\s*var\(--uml-accent-soft\)/);
        expect(body).toMatch(/border-color:\s*var\(--uml-accent-line\)/);
        expect(body).toMatch(/color:\s*var\(--uml-accent\)/);
        expect(body).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
        expect(body).not.toMatch(/rgba?\(/);

        // The fullscreen highlight pattern still exists (same mode as the pane buttons).
        expect(scss).toMatch(/\.uml-model-panel \.uml-canvas-fs-btn\.is-on\s*\{[^}]*background:\s*var\(--uml-accent-soft\)/);
    });

    it("at ≤760px the toolbar wraps as a full row, left-aligned, and the pane toggle labels never shrink", () => {
        const mediaStart = scss.indexOf("@media (max-width: 760px)");
        expect(mediaStart).toBeGreaterThan(-1);
        const media760 = scss.slice(mediaStart);
        // The toolbar becomes a full-width, wrapping, left-aligned row.
        expect(media760).toMatch(/\.uml-zoom-tools\s*\{[^}]*flex:\s*1 1 100%/);
        expect(media760).toMatch(/\.uml-zoom-tools\s*\{[^}]*flex-wrap:\s*wrap/);
        expect(media760).toMatch(/\.uml-zoom-tools\s*\{[^}]*justify-content:\s*flex-start/);
        expect(media760).toMatch(/\.uml-zoom-tools\s*\{[^}]*min-width:\s*0/);
        // The two pane toggles keep their intrinsic width (label never shrinks into a bare icon).
        expect(media760).toMatch(/\.uml-zoom-tools\s+\.uml-pane-btn\s*\{[^}]*flex:\s*none/);
        // Button labels never wrap / clip onto two lines.
        expect(scss).toMatch(/\.uml-btn\s*\{[^}]*white-space:\s*nowrap/);
    });
});

// ===========================================================================
// §16.5 a11y / i18n / 英文 (AC-172)
// ===========================================================================

describe("a11y, i18n & English (§16.5, AC-172)", () => {
    it("native buttons: Enter / Space are not intercepted, activation toggles and focus stays on the button", async () => {
        const { container } = await mountPanel({ model: sample() });
        const left = paneBtn(container, "left");
        expect(left.tagName).toBe("BUTTON");
        expect(left.getAttribute("type")).toBe("button");
        left.focus();
        expect(document.activeElement).toBe(left);

        // Enter: a browser activates a native button on keydown → the panel's global keydown handler must
        // leave the event alone (jsdom does not synthesize the default click, so it is fired here).
        const enterDown = new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true });
        left.dispatchEvent(enterDown);
        flushSync();
        expect(enterDown.defaultPrevented).toBe(false);
        expect(toastText(container)).toBe("");
        await fireEvent.click(left);
        expect(isHidden(container, "left")).toBe(true);
        expect(paneBtn(container, "left")).toBe(left);
        expect(document.activeElement).toBe(left);

        // Space: activation happens on keyup; both events stay unprevented.
        const spaceDown = new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true, cancelable: true });
        left.dispatchEvent(spaceDown);
        flushSync();
        expect(spaceDown.defaultPrevented).toBe(false);
        const spaceUp = new KeyboardEvent("keyup", { key: " ", code: "Space", bubbles: true, cancelable: true });
        left.dispatchEvent(spaceUp);
        expect(spaceUp.defaultPrevented).toBe(false);
        await fireEvent.click(left);
        expect(isHidden(container, "left")).toBe(false);
        expect(paneBtn(container, "left")).toBe(left);
        expect(document.activeElement).toBe(left);

        // Right toggle: same button node keeps focus across the toggle.
        const right = paneBtn(container, "right");
        right.focus();
        const enterRight = new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true });
        right.dispatchEvent(enterRight);
        flushSync();
        expect(enterRight.defaultPrevented).toBe(false);
        await fireEvent.click(right);
        expect(isHidden(container, "right")).toBe(true);
        expect(paneBtn(container, "right")).toBe(right);
        expect(document.activeElement).toBe(right);
    });

    it("i18n: the 12 §16.5 keys exist with exact zh / en copy and the key sets stay aligned", () => {
        const expected: Record<string, [string, string]> = {
            paneLeft: ["◧ 左栏", "◧ Left"],
            paneRight: ["◨ 右栏", "◨ Right"],
            paneLeftShow: ["◧ 显示左栏", "◧ Show left"],
            paneRightShow: ["◨ 显示右栏", "◨ Show right"],
            paneLeftHideTitle: ["隐藏左栏（模型结构）", "Hide left pane (model tree)"],
            paneLeftShowTitle: ["显示左栏（模型结构）", "Show left pane (model tree)"],
            paneRightHideTitle: ["隐藏右栏（属性表单）", "Hide right pane (properties)"],
            paneRightShowTitle: ["显示右栏（属性表单）", "Show right pane (properties)"],
            toastPaneLeftHidden: ["已隐藏左栏（模型结构）", "Left pane hidden (model tree)"],
            toastPaneLeftShown: ["已显示左栏（模型结构）", "Left pane shown (model tree)"],
            toastPaneRightHidden: ["已隐藏右栏（属性表单）", "Right pane hidden (properties)"],
            toastPaneRightShown: ["已显示右栏（属性表单）", "Right pane shown (properties)"]
        };
        for (const [key, [zh, en]] of Object.entries(expected)) {
            expect(zhMessages[key], `zh ${key}`).toBe(zh);
            expect(enMessages[key], `en ${key}`).toBe(en);
        }
        expect(zhMessages.zoomToolbarAria).toBe("画布缩放、布局、侧栏与全屏");
        expect(enMessages.zoomToolbarAria).toBe("Canvas zoom, layout, panes and fullscreen");
        expect(Object.keys(zhMessages).sort()).toEqual(Object.keys(enMessages).sort());
    });

    it("English UI: labels, dynamic aria-label / title and toasts", async () => {
        const { container } = await mountPanel({ model: sample(), lang: "en_US" });
        expect(container.querySelector('.uml-zoom-tools[role="toolbar"]')?.getAttribute("aria-label")).toBe("Canvas zoom, layout, panes and fullscreen");
        const left = paneBtn(container, "left");
        const right = paneBtn(container, "right");
        expect(left.textContent?.trim()).toBe("◧ Left");
        expect(right.textContent?.trim()).toBe("◨ Right");
        expect(left.getAttribute("aria-label")).toBe("Hide left pane (model tree)");
        expect(left.getAttribute("title")).toBe("Hide left pane (model tree)");
        expect(right.getAttribute("aria-label")).toBe("Hide right pane (properties)");
        expect(right.getAttribute("title")).toBe("Hide right pane (properties)");

        await clickPane(container, "left");
        expect(left.textContent?.trim()).toBe("◧ Show left");
        expect(left.getAttribute("aria-label")).toBe("Show left pane (model tree)");
        expect(left.getAttribute("title")).toBe("Show left pane (model tree)");
        expect(left.getAttribute("aria-pressed")).toBe("false");
        expect(toastText(container)).toBe("Left pane hidden (model tree)");
        await clickPane(container, "left");
        expect(left.textContent?.trim()).toBe("◧ Left");
        expect(left.getAttribute("aria-label")).toBe("Hide left pane (model tree)");
        expect(left.getAttribute("aria-pressed")).toBe("true");
        expect(toastText(container)).toBe("Left pane shown (model tree)");

        await clickPane(container, "right");
        expect(right.textContent?.trim()).toBe("◨ Show right");
        expect(right.getAttribute("aria-label")).toBe("Show right pane (properties)");
        expect(right.getAttribute("title")).toBe("Show right pane (properties)");
        expect(right.getAttribute("aria-pressed")).toBe("false");
        expect(toastText(container)).toBe("Right pane hidden (properties)");
        await clickPane(container, "right");
        expect(right.textContent?.trim()).toBe("◨ Right");
        expect(right.getAttribute("aria-label")).toBe("Hide right pane (properties)");
        expect(right.getAttribute("aria-pressed")).toBe("true");
        expect(toastText(container)).toBe("Right pane shown (properties)");
    });
});

// ===========================================================================
// Cross-cutting: §17 avoidance + §15 keyboard delete under hidden panes (AC-191, AC-163)
// ===========================================================================

describe("cross-cutting with §17 avoidance and §15 keyboard delete (AC-191, AC-163)", () => {
    it("drag avoidance still applies while both panes are hidden and the avoidance toast is shown (AC-191)", async () => {
        const model = sample();
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        await clickPane(container, "left");
        await clickPane(container, "right");
        expect(isHidden(container, "left")).toBe(true);
        expect(isHidden(container, "right")).toBe(true);

        await fireEvent.pointerDown(nodeEl(container, "n-order-item"), { button: 0, clientX: 120, clientY: 113 });
        await fireEvent.pointerMove(window, { clientX: 194, clientY: 272 });
        await fireEvent.pointerUp(window, { clientX: 194, clientY: 272 });

        const state = store.getState().file.model;
        expect(state.layout).toEqual({ classifiers: { "n-order-item": { x: 90, y: 201 } } });
        expect(layoutConflicts(state)).toEqual([]);
        // The toast lives in the canvas pane — never inside a hidden side pane.
        const toast = byTestId(container, "toast");
        expect(container.querySelector("#uml-tree-pane")?.contains(toast)).toBe(false);
        expect(container.querySelector("#uml-form")?.contains(toast)).toBe(false);
        expect(toast.getAttribute("role")).toBe("status");
        expect(toastText(container)).toBe(
            "已移动「订单行 OrderItem」（位置已保存、导出同步；「重置布局」可恢复自动布局；已自动避让重叠：「订单行 OrderItem」 移到最近空位）"
        );
    });

    it("resize avoidance still applies while both panes are hidden and the avoidance toast is shown (AC-191)", async () => {
        const model = sample();
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        await clickPane(container, "left");
        await clickPane(container, "right");
        expect(isHidden(container, "left")).toBe(true);
        expect(isHidden(container, "right")).toBe(true);

        await selectOnCanvas(container, "n-order-item");
        // s handle at box bottom-centre (44+76, 62+102) = (120, 164); drag +120 → 152 × 222.
        await fireEvent.pointerDown(nodeHandle(container, "s"), { button: 0, clientX: 120, clientY: 164 });
        await fireEvent.pointerMove(window, { clientX: 120, clientY: 284 });
        await fireEvent.pointerUp(window, { clientX: 120, clientY: 284 });

        const state = store.getState().file.model;
        expect(state.layout).toEqual({
            classifiers: {
                "n-order-item": { x: 16, y: 34, w: 152, h: 222 },
                "n-order": { x: 176, y: 162 }
            }
        });
        expect(layoutConflicts(state)).toEqual([]);
        expect(toastText(container)).toBe(
            "已调整「订单行 OrderItem」大小（152 × 222，导出同步；「重置布局」可恢复；已自动避让重叠：「订单 Order」 移到最近空位）"
        );
        // The hidden right pane's form DOM still reflects the edited node.
        expect(byTestId(container, "form-title").textContent).toBe("订单行 OrderItem");
    });

    it("Delete opens the global confirm dialog while the right pane is hidden; Backspace confirms / cancels while both panes are hidden (AC-163)", async () => {
        // Right pane hidden: Delete on a canvas-selected class opens the confirmation dialog.
        {
            const { container, store } = await mountPanel({ model: sample() });
            await clickPane(container, "right");
            expect(isHidden(container, "right")).toBe(true);
            await selectOnCanvas(container, "n-product");
            expect(byTestId(container, "form-title").textContent).toBe("商品 Product");

            const ev = keydown(window, "Delete");
            expect(ev.defaultPrevented).toBe(true);
            const dialog = confirmDialog(container);
            expect(dialog).not.toBeNull();
            // The dialog is global (rendered outside the hidden pane), never hidden with it.
            expect(dialog?.closest("#uml-form")).toBeNull();
            expect(confirmTitle(container)).toBe("删除类");
            await fireEvent.click(byTestId(container, "confirm-ok"));
            expect(confirmDialog(container)).toBeNull();
            const state = store.getState().file.model;
            expect(state.classifiers.some((c) => c.id === "n-product")).toBe(false);
            expect(toastText(container)).toBe("已删除类");
            // Panes stay hidden after the delete.
            expect(isHidden(container, "right")).toBe(true);
        }
        // Both panes hidden: Backspace → confirm dialog; cancel keeps model + selection; confirm deletes.
        {
            const { container, store } = await mountPanel({ model: sample() });
            await clickPane(container, "left");
            await clickPane(container, "right");
            await selectOnCanvas(container, "n-order");
            const before = JSON.stringify(store.getState().file.model);

            let ev = keydown(window, "Backspace");
            expect(ev.defaultPrevented).toBe(true);
            expect(confirmDialog(container)).not.toBeNull();
            expect(confirmTitle(container)).toBe("删除类");
            await fireEvent.click(byTestId(container, "confirm-cancel"));
            expect(confirmDialog(container)).toBeNull();
            expect(JSON.stringify(store.getState().file.model)).toBe(before);
            // Cancelling keeps the selection (canvas highlight + hidden tree / form state).
            expect(container.querySelector('.uml-diagram [data-node="n-order"]')?.classList.contains("is-selected")).toBe(true);
            expect(container.querySelector('[data-sel="classifier:n-order"]')?.getAttribute("aria-selected")).toBe("true");
            expect(byTestId(container, "form-title").textContent).toBe("订单 Order");

            ev = keydown(window, "Backspace");
            expect(ev.defaultPrevented).toBe(true);
            await fireEvent.click(byTestId(container, "confirm-ok"));
            expect(confirmDialog(container)).toBeNull();
            const state = store.getState().file.model;
            expect(state.classifiers.some((c) => c.id === "n-order")).toBe(false);
            expect(container.querySelector('.uml-diagram [data-node="n-order"]')).toBeNull();
            expect(toastText(container)).toBe("已删除类");
            expect(isHidden(container, "left")).toBe(true);
            expect(isHidden(container, "right")).toBe(true);
        }
    });

    it("Delete on a note while both panes are hidden skips confirmation and returns selection to its target (AC-163)", async () => {
        const { container, store } = await mountPanel({ model: notesModel() });
        await clickPane(container, "left");
        await clickPane(container, "right");
        expect(isHidden(container, "left")).toBe(true);
        expect(isHidden(container, "right")).toBe(true);

        const noteBox = container.querySelector('.uml-diagram .uml-note[data-note="nt-cls"] rect.uml-note-box');
        expect(noteBox).not.toBeNull();
        await fireEvent.pointerDown(noteBox as Element, { button: 0, clientX: 100, clientY: 100 });
        await fireEvent.pointerUp(window, { clientX: 100, clientY: 100 });
        flushSync();
        expect(byTestId(container, "form-title").textContent).toBe("备注");

        const ev = keydown(window, "Delete");
        expect(ev.defaultPrevented).toBe(true);
        expect(confirmDialog(container)).toBeNull();
        const state = store.getState().file.model;
        expect((state.notes ?? []).map((n) => n.id)).toEqual([]);
        expect(container.querySelector('.uml-diagram .uml-note[data-note="nt-cls"]')).toBeNull();
        // Selection returns to the target class; the hidden panes' DOM follows.
        expect(byTestId(container, "form-title").textContent).toBe("订单 Order");
        expect(container.querySelector('[data-sel="classifier:n-order"]')?.getAttribute("aria-selected")).toBe("true");
        expect(toastText(container)).toBe("已删除备注");
    });
});
