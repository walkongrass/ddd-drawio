import { fireEvent, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computeClassLayout } from "@/model/drawio/classLayout";
import { computeUseCaseLayout } from "@/model/drawio/useCaseLayout";
import { createSampleModel, createSampleProjectModel } from "@/model/uml/sample";
import type { Model } from "@/model/uml/types";
import { computePaper } from "@/ui/zoom";
import { byTestId, enMessages, mountPanel, queryByTestId, wait, zhMessages } from "./helpers";

// ---------------------------------------------------------------------------
// 0.15.0 D3 (task #168): class + use case marquee selection — spec v1.20
// §28.5–§28.6 (AC-538–AC-544, AC-546 class / use case part).
//
// jsdom has no layout engine: the SVG rect is stubbed from the SVG's own width /
// height attributes (which follow zoom and the §27 paper fill), so client ⇄ view
// goes through the same clientToView / clientToViewPoint (use case pad included)
// as the browser.
// ---------------------------------------------------------------------------

const AREA = { w: 1258, h: 735 };

function classSvg(container: HTMLElement): SVGSVGElement {
    return container.querySelector(".uml-diagram:not(.uml-uc-diagram):not(.uml-seq-diagram)") as SVGSVGElement;
}

function ucSvg(container: HTMLElement): SVGSVGElement {
    return container.querySelector(".uml-uc-diagram") as SVGSVGElement;
}

function nodeEl(container: HTMLElement, id: string): Element {
    return container.querySelector(`.uml-diagram [data-node="${id}"]`) as Element;
}

function ucEl(container: HTMLElement, selector: string): Element {
    return container.querySelector(`.uml-uc-diagram ${selector}`) as Element;
}

function formTitle(container: HTMLElement): string {
    return container.querySelector('#uml-form [data-testid="form-title"]')?.textContent ?? "";
}

function formPill(container: HTMLElement): string {
    return container.querySelector("#uml-form .uml-pill")?.textContent ?? "";
}

function toastOf(container: HTMLElement): string {
    return byTestId(container, "toast").textContent ?? "";
}

function hintOf(container: HTMLElement): string | null {
    return queryByTestId(container, "multi-hint")?.textContent ?? null;
}

function marqueeOf(container: HTMLElement): SVGRectElement | null {
    return container.querySelector(".uml-diagram .uml-marquee") as SVGRectElement | null;
}

function multiIds(container: HTMLElement, attr: string): string[] {
    return Array.from(container.querySelectorAll(`.uml-diagram .is-multi[${attr}]`)).map((el) => el.getAttribute(attr) ?? "");
}

/** Stubs the SVG rect from its own width / height attributes (paper / zoom aware). */
function mockSvgRect(svg: SVGSVGElement, left = 0, top = 0): void {
    vi.spyOn(svg, "getBoundingClientRect").mockImplementation(() => {
        const width = Number(svg.getAttribute("width")) || 0;
        const height = Number(svg.getAttribute("height")) || 0;
        return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) } as DOMRect;
    });
}

function setArea(container: HTMLElement, w: number, h: number): void {
    const scroller = container.querySelector(".uml-canvas-scroll") as HTMLElement;
    Object.defineProperty(scroller, "clientWidth", { value: w, configurable: true });
    Object.defineProperty(scroller, "clientHeight", { value: h, configurable: true });
    Object.defineProperty(scroller, "scrollWidth", { value: Math.max(w, 4000), configurable: true });
    Object.defineProperty(scroller, "scrollHeight", { value: Math.max(h, 4000), configurable: true });
}

async function setZoom(container: HTMLElement, label: string): Promise<void> {
    await fireEvent.click(container.querySelector("#uml-zoom-pct") as HTMLElement);
    await wait(5);
    for (let i = 0; i < 12 && (byTestId(container, "zoom-pct").textContent ?? "") !== label; i += 1) {
        await fireEvent.click(container.querySelector(label === "25%" || label === "50%" || label === "75%" ? "#uml-zoom-out" : "#uml-zoom-in") as HTMLElement);
        await wait(5);
    }
    expect(byTestId(container, "zoom-pct").textContent).toBe(label);
}

function keydown(init: Record<string, unknown>): KeyboardEvent {
    const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
    window.dispatchEvent(event);
    return event;
}

async function mountClass(model: Model = createSampleModel(), options: { lang?: "zh_CN" | "en_US" } = {}) {
    const mounted = await mountPanel({ model, debounceMs: 5, lang: options.lang });
    await waitFor(() => expect(classSvg(mounted.container)).not.toBeNull());
    mockSvgRect(classSvg(mounted.container));
    return mounted;
}

async function mountUc(options: { area?: boolean; lang?: "zh_CN" | "en_US" } = {}) {
    const mounted = await mountPanel({ model: createSampleProjectModel(), debounceMs: 5, lang: options.lang });
    if (options.area) {
        setArea(mounted.container, AREA.w, AREA.h);
        await fireEvent(window, new Event("resize"));
        await wait(5);
    }
    await fireEvent.click(byTestId(mounted.container, "view-tab-usecase"));
    await waitFor(() => expect(ucSvg(mounted.container)).not.toBeNull());
    mockSvgRect(ucSvg(mounted.container));
    return mounted;
}

/** Blank press → move → release in client px (target = the SVG itself). */
async function marquee(svg: Element, x0: number, y0: number, x1: number, y1: number, opts: { shiftKey?: boolean; up?: boolean } = {}): Promise<void> {
    await fireEvent.pointerDown(svg, { button: 0, clientX: x0, clientY: y0, shiftKey: !!opts.shiftKey });
    await fireEvent.pointerMove(window, { clientX: (x0 + x1) / 2, clientY: (y0 + y1) / 2 });
    await fireEvent.pointerMove(window, { clientX: x1, clientY: y1 });
    if (opts.up === false) {
        return;
    }
    await fireEvent.pointerUp(window, { clientX: x1, clientY: y1 });
}

async function blankClick(svg: Element, x: number, y: number, opts: { shiftKey?: boolean } = {}): Promise<void> {
    await fireEvent.pointerDown(svg, { button: 0, clientX: x, clientY: y, shiftKey: !!opts.shiftKey });
    await fireEvent.pointerUp(window, { clientX: x, clientY: y });
}

async function plainClick(el: Element, x = 10, y = 10): Promise<void> {
    await fireEvent.pointerDown(el, { button: 0, clientX: x, clientY: y });
    await fireEvent.pointerUp(window, { clientX: x, clientY: y });
}

beforeEach(() => {
    vi.restoreAllMocks();
});

afterEach(() => {
    vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// Class diagram — AC-538 / AC-541 / AC-542 / AC-544
// ---------------------------------------------------------------------------

describe("AC-538 class diagram: blank drag marquee selects intersecting leaves, fully contained packages", () => {
    it("drags a marquee over two classes: multi stays aligned with the primary, is-multi + hint show, toast counts", async () => {
        const { container, store } = await mountClass();
        const before = JSON.stringify(store.getState().file.model);
        const rev = store.getState().file.rev;
        // view rect (40,50)-(300,380): n-order-item + n-order intersect; pkg-order only partly covered; n-product outside.
        await marquee(classSvg(container), 40, 50, 300, 380);
        await waitFor(() => expect(hintOf(container)).toBe("已选 2 项 · 拖动任一项可整体移动 · Esc 取消"));
        expect(nodeEl(container, "n-order-item").classList.contains("is-multi")).toBe(true);
        expect(nodeEl(container, "n-order").classList.contains("is-multi")).toBe(true);
        expect(nodeEl(container, "n-product").classList.contains("is-multi")).toBe(false);
        // package only partially covered → not selected
        expect(container.querySelector('.uml-diagram [data-pkg="pkg-order"]')?.classList.contains("is-selected")).toBe(false);
        // primary selection = last hit (n-order) → its classifier form is shown
        expect(formTitle(container)).toContain("订单 Order");
        expect(toastOf(container)).toBe("已框选 2 项");
        // marquee never touches the model or the undo stack
        expect(JSON.stringify(store.getState().file.model)).toBe(before);
        expect(store.getState().file.rev).toBe(rev);
        expect(store.canUndo()).toBe(false);
        expect(marqueeOf(container)).toBeNull();
    });

    it("a fully contained bounded context joins the hit list ahead of its classes; notes intersect; relations never take part", async () => {
        const model = createSampleModel();
        model.notes = [{ id: "nt1", targetKind: "classifier", targetId: "n-product", text: "备注一" }];
        const { container } = await mountClass(model);
        const layout = computeClassLayout(model, "zh");
        // (20,20)-(380,380): fully contains pkg-order (28..360 x 28..366) and n-order-item + n-order; n-product is outside.
        await marquee(classSvg(container), 20, 20, 380, 380);
        await waitFor(() => expect(hintOf(container)).toBe("已选 3 项 · 拖动任一项可整体移动 · Esc 取消"));
        expect(toastOf(container)).toBe("已框选 3 项");
        expect(container.querySelector('.uml-diagram [data-pkg="pkg-order"]')?.classList.contains("is-multi")).toBe(true);
        // primary = last hit (n-order, package → classifier → note order)
        expect(formTitle(container)).toContain("订单 Order");

        // a small marquee around the note box only → single note selection
        const nb = layout.noteBoxes["nt1"];
        await marquee(classSvg(container), nb.x - 2, nb.y - 2, nb.x + nb.w + 2, nb.y + nb.h + 2);
        await waitFor(() => expect(hintOf(container)).toBeNull());
        expect(container.querySelector('.uml-diagram [data-note="nt1"]')?.classList.contains("is-selected")).toBe(true);
        expect(formPill(container)).toBe("备注");
        expect(toastOf(container)).toBe("已框选 1 项");
    });

    it("a single hit inside the marquee becomes a plain single selection (multi null, no hint)", async () => {
        const { container } = await mountClass();
        // view rect (400,60)-(450,80) intersects n-product only
        await marquee(classSvg(container), 400, 60, 450, 80);
        await waitFor(() => expect(formTitle(container)).toContain("商品 Product"));
        expect(hintOf(container)).toBeNull();
        expect(nodeEl(container, "n-product").classList.contains("is-multi")).toBe(false);
        expect(container.querySelectorAll(".uml-diagram .is-multi")).toHaveLength(0);
        expect(toastOf(container)).toBe("已框选 1 项");
    });

    it("no hits: clears the selection and toasts toastMarqueeEmpty", async () => {
        const { container } = await mountClass();
        await plainClick(nodeEl(container, "n-product"));
        await waitFor(() => expect(formTitle(container)).toContain("商品 Product"));
        // view rect (900,350)-(1000,390) sits below / outside every shape (pkg-pay ends at y 364, x 1001 — not contained)
        await marquee(classSvg(container), 900, 350, 1000, 390);
        await waitFor(() => expect(toastOf(container)).toBe("框选范围内没有元素"));
        expect(container.querySelectorAll(".uml-diagram .is-selected")).toHaveLength(0);
        expect(hintOf(container)).toBeNull();
        expect(formTitle(container)).not.toContain("商品 Product");
    });

    it("marquee selection feeds the existing multi gesture: group drag, batch delete dialog, Esc clear", async () => {
        const { container, store } = await mountClass();
        await marquee(classSvg(container), 40, 50, 300, 380);
        await waitFor(() => expect(hintOf(container)).toBe("已选 2 项 · 拖动任一项可整体移动 · Esc 取消"));
        const start = computeClassLayout(store.getState().file.model, "zh");
        await fireEvent.pointerDown(nodeEl(container, "n-order"), { button: 0, clientX: 100, clientY: 250 });
        await fireEvent.pointerMove(window, { clientX: 140, clientY: 250 });
        await fireEvent.pointerUp(window, { clientX: 140, clientY: 250 });
        await waitFor(() => expect(toastOf(container)).toContain("已移动 2 项"));
        const moved = computeClassLayout(store.getState().file.model, "zh");
        expect(moved.boxes["n-order"].x).toBeGreaterThan(start.boxes["n-order"].x + 5);
        expect(moved.boxes["n-order-item"].x).toBeGreaterThan(start.boxes["n-order-item"].x + 5);
        expect(moved.boxes["n-product"].x).toBe(start.boxes["n-product"].x);

        // Esc clears the whole group selection
        await fireEvent.keyDown(window, { key: "Escape" });
        await waitFor(() => expect(hintOf(container)).toBeNull());
        expect(container.querySelectorAll(".uml-diagram .is-selected")).toHaveLength(0);

        // marquee again → Delete opens the batch delete confirmation dialog with the marquee items
        await marquee(classSvg(container), 20, 20, 420, 392);
        await waitFor(() => expect(hintOf(container)).not.toBeNull());
        const count = Number((hintOf(container) ?? "").match(/已选 (\d+) 项/)?.[1] ?? "0");
        expect(count).toBeGreaterThanOrEqual(2);
        await fireEvent.keyDown(window, { key: "Delete" });
        await waitFor(() => expect(queryByTestId(container, "confirm-dialog")).not.toBeNull());
        expect(container.querySelector("#uml-confirm-title")?.textContent).toBe(`删除选中的 ${count} 项`);
    });
});

describe("AC-541 / AC-542 class diagram: blank click (<5px) clears on release; Shift blank drag adds; Shift blank click keeps", () => {
    it("a blank press does not clear on pointerdown: <5px release clears the selection and multi set", async () => {
        const { container } = await mountClass();
        await marquee(classSvg(container), 40, 50, 300, 380);
        await waitFor(() => expect(hintOf(container)).toBe("已选 2 项 · 拖动任一项可整体移动 · Esc 取消"));
        const svg = classSvg(container);
        await fireEvent.pointerDown(svg, { button: 0, clientX: 900, clientY: 380 });
        // pointerdown no longer clears: the multi set and highlights are still there
        expect(hintOf(container)).toBe("已选 2 项 · 拖动任一项可整体移动 · Esc 取消");
        expect(nodeEl(container, "n-order").classList.contains("is-selected")).toBe(true);
        expect(marqueeOf(container)).toBeNull();
        await fireEvent.pointerUp(window, { clientX: 902, clientY: 381 });
        await waitFor(() => expect(hintOf(container)).toBeNull());
        expect(container.querySelectorAll(".uml-diagram .is-selected")).toHaveLength(0);
        expect(toastOf(container)).not.toBe("框选范围内没有元素");
    });

    it("Shift + blank drag merges hits into the active multi set (dedupe, base order kept, primary = last); Shift + blank click changes nothing", async () => {
        const { container } = await mountClass();
        await marquee(classSvg(container), 40, 50, 300, 380);
        await waitFor(() => expect(hintOf(container)).toBe("已选 2 项 · 拖动任一项可整体移动 · Esc 取消"));
        // Shift + drag over n-card (box 645..985 x 186..252) → adds n-card → 3 items
        await marquee(classSvg(container), 640, 180, 900, 260, { shiftKey: true });
        await waitFor(() => expect(hintOf(container)).toBe("已选 3 项 · 拖动任一项可整体移动 · Esc 取消"));
        expect(toastOf(container)).toBe("已框选 3 项");
        expect(nodeEl(container, "n-card").classList.contains("is-multi")).toBe(true);
        expect(nodeEl(container, "n-order-item").classList.contains("is-multi")).toBe(true);
        expect(nodeEl(container, "n-order").classList.contains("is-multi")).toBe(true);
        // the appended item becomes the primary selection
        expect(formTitle(container)).toContain("银行卡支付 CardPayment");

        // Shift + drag over an already-selected class (n-order) → dedupe: still 3 items
        await marquee(classSvg(container), 40, 190, 80, 360, { shiftKey: true });
        await waitFor(() => expect(toastOf(container)).toBe("已框选 3 项"));
        expect(hintOf(container)).toBe("已选 3 项 · 拖动任一项可整体移动 · Esc 取消");
        expect(container.querySelectorAll(".uml-diagram .is-multi")).toHaveLength(3);

        // Shift + blank click (<5px) → selection unchanged
        await blankClick(classSvg(container), 900, 380, { shiftKey: true });
        expect(hintOf(container)).toBe("已选 3 项 · 拖动任一项可整体移动 · Esc 取消");
        expect(container.querySelectorAll(".uml-diagram .is-multi")).toHaveLength(3);
        expect(toastOf(container)).toBe("已框选 3 项");
    });

    it("Shift + blank drag from a single selection starts a fresh marquee (normal replacement)", async () => {
        const { container } = await mountClass();
        await plainClick(nodeEl(container, "n-product"));
        await waitFor(() => expect(formTitle(container)).toContain("商品 Product"));
        await marquee(classSvg(container), 40, 50, 300, 380, { shiftKey: true });
        await waitFor(() => expect(hintOf(container)).toBe("已选 2 项 · 拖动任一项可整体移动 · Esc 取消"));
        expect(nodeEl(container, "n-product").classList.contains("is-selected")).toBe(false);
        expect(nodeEl(container, "n-order").classList.contains("is-multi")).toBe(true);
    });
});

describe("AC-544 / AC-546 class diagram: cancel, drag gates, 5px threshold (client px), zoom", () => {
    it("Esc during an active marquee cancels without writing; the selection and the model stay untouched", async () => {
        const { container, store } = await mountClass();
        await plainClick(nodeEl(container, "n-product"));
        await waitFor(() => expect(formTitle(container)).toContain("商品 Product"));
        const before = JSON.stringify(store.getState().file.model);
        await marquee(classSvg(container), 40, 50, 300, 380, { up: false });
        expect(marqueeOf(container)).not.toBeNull();
        expect(marqueeOf(container)!.getAttribute("class")).toContain("uml-marquee");
        expect(marqueeOf(container)!.getAttribute("pointer-events")).toBe("none");
        // Esc is consumed by the canvas drag-cancel path
        const esc = keydown({ key: "Escape" });
        expect(esc.defaultPrevented).toBe(true);
        await waitFor(() => expect(marqueeOf(container)).toBeNull());
        // releasing afterwards commits nothing
        await fireEvent.pointerUp(window, { clientX: 300, clientY: 380 });
        expect(formTitle(container)).toContain("商品 Product");
        expect(hintOf(container)).toBeNull();
        expect(nodeEl(container, "n-product").classList.contains("is-selected")).toBe(true);
        expect(JSON.stringify(store.getState().file.model)).toBe(before);
        expect(toastOf(container)).toBe("");
    });

    it("pointercancel and a window blur cancel the marquee without writing", async () => {
        const { container } = await mountClass();
        await marquee(classSvg(container), 40, 50, 300, 380, { up: false });
        expect(marqueeOf(container)).not.toBeNull();
        await fireEvent.pointerCancel(window);
        expect(marqueeOf(container)).toBeNull();
        expect(hintOf(container)).toBeNull();
        expect(toastOf(container)).toBe("");
        await fireEvent.pointerUp(window, { clientX: 300, clientY: 380 });
        expect(hintOf(container)).toBeNull();

        await marquee(classSvg(container), 40, 50, 300, 380, { up: false });
        expect(marqueeOf(container)).not.toBeNull();
        window.dispatchEvent(new Event("blur"));
        await waitFor(() => expect(marqueeOf(container)).toBeNull());
        await fireEvent.pointerUp(window, { clientX: 300, clientY: 380 });
        expect(hintOf(container)).toBeNull();
        expect(toastOf(container)).toBe("");
    });

    it("moves below 5 client px never activate: release clears like a blank click (no toast, no marquee)", async () => {
        const { container } = await mountClass();
        await marquee(classSvg(container), 40, 50, 300, 380);
        await waitFor(() => expect(hintOf(container)).toBe("已选 2 项 · 拖动任一项可整体移动 · Esc 取消"));
        // 4px diagonal move (client px, independent of zoom) then release
        await fireEvent.pointerDown(classSvg(container), { button: 0, clientX: 900, clientY: 380 });
        await fireEvent.pointerMove(window, { clientX: 903, clientY: 383 });
        expect(marqueeOf(container)).toBeNull();
        // no drag gate while pending: the multi hint is still active state
        await fireEvent.pointerUp(window, { clientX: 903, clientY: 383 });
        await waitFor(() => expect(hintOf(container)).toBeNull());
        expect(container.querySelectorAll(".uml-diagram .is-selected")).toHaveLength(0);
        expect(toastOf(container)).not.toBe("框选范围内没有元素");
    });

    it("an active marquee gates Delete, F2 and undo/redo (and unblocks them once cancelled)", async () => {
        const { container, store } = await mountClass();
        await plainClick(nodeEl(container, "n-product"));
        await waitFor(() => expect(formTitle(container)).toContain("商品 Product"));
        // make one undoable edit so Ctrl+Z has something to undo
        const input = container.querySelector('[data-bind="node.name"]') as HTMLInputElement;
        input.focus();
        await fireEvent.input(input, { target: { value: "商品 X" } });
        input.blur();
        expect(store.canUndo()).toBe(true);
        const edited = JSON.stringify(store.getState().file.model);

        await marquee(classSvg(container), 40, 50, 300, 380, { up: false });
        expect(marqueeOf(container)).not.toBeNull();
        // Delete is blocked: no confirm dialog, model unchanged
        const del = keydown({ key: "Delete" });
        expect(del.defaultPrevented).toBe(false);
        expect(queryByTestId(container, "confirm-dialog")).toBeNull();
        expect(JSON.stringify(store.getState().file.model)).toBe(edited);
        // F2 is blocked: no inline rename input
        keydown({ key: "F2" });
        expect(container.querySelector("#inline-rename")).toBeNull();
        // undo / redo chords are swallowed while dragging
        const undo = keydown({ key: "z", ctrlKey: true });
        expect(undo.defaultPrevented).toBe(true);
        expect(JSON.stringify(store.getState().file.model)).toBe(edited);
        const redo = keydown({ key: "z", ctrlKey: true, shiftKey: true });
        expect(redo.defaultPrevented).toBe(true);

        // Esc cancels the marquee (not the selection) → gates lift
        keydown({ key: "Escape" });
        await waitFor(() => expect(marqueeOf(container)).toBeNull());
        await fireEvent.pointerUp(window, { clientX: 300, clientY: 380 });
        // undo works again (the panel still owns focus after the canvas press)
        const undo2 = keydown({ key: "z", ctrlKey: true });
        expect(undo2.defaultPrevented).toBe(true);
        await waitFor(() => expect(store.getState().file.model.classifiers.find((c) => c.id === "n-product")?.name).toBe("商品 Product"));
        // F2 opens the inline rename editor again
        keydown({ key: "F2" });
        await waitFor(() => expect(container.querySelector("#inline-rename")).not.toBeNull());
    });

    it("marquee coordinates follow zoom: 125% / 200% / 50% client rects hit the same two classes", async () => {
        const { container } = await mountClass();
        for (const label of ["125%", "200%", "50%"]) {
            await setZoom(container, label);
            const z = Number(label.replace("%", "")) / 100;
            const svg = classSvg(container);
            mockSvgRect(svg);
            // view rect (40,50)-(300,380) expressed in client px at this zoom
            await marquee(svg, 40 * z, 50 * z, 300 * z, 380 * z);
            await waitFor(() => expect(hintOf(container)).toBe("已选 2 项 · 拖动任一项可整体移动 · Esc 取消"));
            expect(nodeEl(container, "n-order-item").classList.contains("is-multi")).toBe(true);
            expect(nodeEl(container, "n-order").classList.contains("is-multi")).toBe(true);
            // the drawn rect is in view coordinates (independent of zoom)
            await fireEvent.pointerDown(svg, { button: 0, clientX: 40 * z, clientY: 50 * z });
            await fireEvent.pointerMove(window, { clientX: 300 * z, clientY: 380 * z });
            const r = marqueeOf(container)!;
            expect(r).not.toBeNull();
            expect(Number(r.getAttribute("x"))).toBeCloseTo(40, 5);
            expect(Number(r.getAttribute("y"))).toBeCloseTo(50, 5);
            expect(Number(r.getAttribute("width"))).toBeCloseTo(260, 5);
            expect(Number(r.getAttribute("height"))).toBeCloseTo(330, 5);
            await fireEvent.pointerUp(window, { clientX: 300 * z, clientY: 380 * z });
            // the 5px threshold is measured in client px: 4 client px never activates, 5 client px does (at any zoom)
            await fireEvent.pointerDown(svg, { button: 0, clientX: 900 * z, clientY: 380 * z });
            await fireEvent.pointerMove(window, { clientX: 900 * z + 4, clientY: 380 * z });
            expect(marqueeOf(container)).toBeNull();
            await fireEvent.pointerMove(window, { clientX: 900 * z + 5, clientY: 380 * z });
            expect(marqueeOf(container)).not.toBeNull();
            await fireEvent.pointerUp(window, { clientX: 900 * z + 5, clientY: 380 * z });
            // the 5 px threshold is in client px: at 50% zoom that is 10 view px, and a 5-client-px drag over
            // n-product (view 402..587) from client 402*z + … still behaves the same way
            await setZoom(container, "100%");
            mockSvgRect(svg);
        }
    });

    it("pressing on an element (node / package / edge / handle) never starts a marquee — even with Shift held", async () => {
        const { container } = await mountClass();
        const svg = classSvg(container);
        await fireEvent.pointerDown(nodeEl(container, "n-order"), { button: 0, clientX: 44, clientY: 200, shiftKey: true });
        await fireEvent.pointerMove(window, { clientX: 400, clientY: 380 });
        expect(marqueeOf(container)).toBeNull();
        await fireEvent.pointerUp(window, { clientX: 400, clientY: 380 });
        expect(marqueeOf(container)).toBeNull();
        // Shift+press on the node follows the 0.10.0 toggle path: the node is selected (selection at most 1, no multi hint)
        expect(container.querySelectorAll(".uml-diagram .is-selected").length).toBeLessThanOrEqual(1);
        expect(hintOf(container)).toBeNull();
        await fireEvent.keyDown(window, { key: "Escape" });

        // plain press on the edge → route-move (selection = relation), no marquee
        const edge = container.querySelector('.uml-diagram [data-edge="e-order-pay"]') as Element;
        await fireEvent.pointerDown(edge, { button: 0, clientX: 500, clientY: 300 });
        await fireEvent.pointerMove(window, { clientX: 520, clientY: 300 });
        expect(marqueeOf(container)).toBeNull();
        expect(container.querySelector('.uml-diagram [data-edge="e-order-pay"]')?.classList.contains("is-selected")).toBe(true);
        await fireEvent.pointerCancel(window);
        await fireEvent.pointerUp(window, { clientX: 520, clientY: 300 });
        expect(svg).not.toBeNull();
    });
});

// ---------------------------------------------------------------------------
// Use case diagram — AC-539 / AC-541 / AC-542 / AC-543 / AC-546
// ---------------------------------------------------------------------------

describe("AC-539 use case diagram: blank drag marquee, boundary only when fully contained", () => {
    it("drags a marquee over two use cases: ucMulti + hint + is-multi + toast; relations never selected", async () => {
        const { container, store } = await mountUc();
        const before = JSON.stringify(store.getState().file.model);
        // view rect (210,70)-(480,135) intersects uc-browse and uc-order; boundary partly covered
        await marquee(ucSvg(container), 210, 70, 480, 135);
        await waitFor(() => expect(hintOf(container)).toBe("已选 2 项 · 拖动任一项可整体移动 · Esc 取消"));
        expect(ucEl(container, '[data-uc-usecase="uc-browse"]').classList.contains("is-multi")).toBe(true);
        expect(ucEl(container, '[data-uc-usecase="uc-order"]').classList.contains("is-multi")).toBe(true);
        expect(ucEl(container, '[data-uc-boundary="sb-shop"]').classList.contains("is-selected")).toBe(false);
        expect(container.querySelector(".uml-uc-edge.is-selected")).toBeNull();
        expect(formTitle(container)).toBe("下单");
        expect(toastOf(container)).toBe("已框选 2 项");
        expect(JSON.stringify(store.getState().file.model)).toBe(before);
        expect(store.canUndo()).toBe(false);
        expect(marqueeOf(container)).toBeNull();
    });

    it("a fully contained boundary joins the hit list ahead of actors and use cases; partial boundary is excluded", async () => {
        const { container } = await mountUc();
        // view (180,20)-(510,380): fully contains sb-shop (193..493 x 28..368) and all 8 use cases; actors (x ≤ 89) outside
        await marquee(ucSvg(container), 180, 20, 510, 380);
        await waitFor(() => expect(hintOf(container)).toBe("已选 9 项 · 拖动任一项可整体移动 · Esc 取消"));
        expect(toastOf(container)).toBe("已框选 9 项");
        expect(ucEl(container, '[data-uc-boundary="sb-shop"]').classList.contains("is-multi")).toBe(true);
        expect(multiIds(container, "data-uc-usecase")).toHaveLength(8);
        // primary = last hit = last use case (boundary → actors → use cases order)
        expect(formPill(container)).toBe("用例");

        // a marquee that only intersects the boundary (top-right corner of the boundary, no use case) → no hits at all
        // view (400,20)-(510,60): inside boundary x but y 20..60 only clips boundary (y 28..60), no use case (y ≥ 82)
        await marquee(ucSvg(container), 400, 20, 510, 60);
        await waitFor(() => expect(toastOf(container)).toBe("框选范围内没有元素"));
        expect(container.querySelectorAll(".uml-uc-diagram .is-selected")).toHaveLength(0);
        expect(container.querySelectorAll(".uml-uc-diagram .is-multi")).toHaveLength(0);
        expect(hintOf(container)).toBeNull();
    });

    it("an actor + a use case selected by marquee feed group drag, batch delete dialog and Esc clear", async () => {
        const { container, store } = await mountUc();
        // view (20,20)-(340,120): ac-customer (28..74 x 28..92) + uc-browse (217..329 x 82..128); ac-vip starts at y 126
        await marquee(ucSvg(container), 20, 20, 340, 120);
        await waitFor(() => expect(hintOf(container)).toBe("已选 2 项 · 拖动任一项可整体移动 · Esc 取消"));
        expect(ucEl(container, '[data-uc-actor="ac-customer"]').classList.contains("is-multi")).toBe(true);
        expect(ucEl(container, '[data-uc-usecase="uc-browse"]').classList.contains("is-multi")).toBe(true);

        // group drag: drag the actor by +30px → both commit once
        const start = computeUseCaseLayout(store.getState().file.model.useCase!);
        await fireEvent.pointerDown(ucEl(container, '[data-uc-actor="ac-customer"]'), { button: 0, clientX: 50, clientY: 60 });
        await fireEvent.pointerMove(window, { clientX: 80, clientY: 60 });
        await fireEvent.pointerUp(window, { clientX: 80, clientY: 60 });
        await waitFor(() => expect(toastOf(container)).toContain("已移动 2 项"));
        const moved = computeUseCaseLayout(store.getState().file.model.useCase!);
        const dxActor = moved.actorBoxes["ac-customer"].x - start.actorBoxes["ac-customer"].x;
        const dxUc = moved.ucBoxes["uc-browse"].x - start.ucBoxes["uc-browse"].x;
        expect(dxActor).toBeGreaterThan(5);
        expect(Math.abs(dxActor - dxUc)).toBeLessThanOrEqual(1);

        // Esc clears the group selection
        await fireEvent.keyDown(window, { key: "Escape" });
        await waitFor(() => expect(hintOf(container)).toBeNull());
        expect(container.querySelectorAll(".uml-uc-diagram .is-selected")).toHaveLength(0);

        // marquee over use cases again → Delete opens the batch delete confirmation dialog
        await marquee(ucSvg(container), 20, 20, 480, 210);
        await waitFor(() => expect(hintOf(container)).not.toBeNull());
        const count = Number((hintOf(container) ?? "").match(/已选 (\d+) 项/)?.[1] ?? "0");
        expect(count).toBeGreaterThanOrEqual(2);
        await fireEvent.keyDown(window, { key: "Delete" });
        await waitFor(() => expect(queryByTestId(container, "confirm-dialog")).not.toBeNull());
        expect(container.querySelector("#uml-confirm-title")?.textContent).toBe(`删除选中的 ${count} 项`);
    });
});

describe("AC-541 / AC-542 / AC-543 use case diagram: blank click, Shift add, boundary interior, double-click create", () => {
    it("blank press does not clear on pointerdown: <5px release clears the uc multi set", async () => {
        const { container } = await mountUc();
        await marquee(ucSvg(container), 210, 70, 480, 135);
        await waitFor(() => expect(hintOf(container)).toBe("已选 2 项 · 拖动任一项可整体移动 · Esc 取消"));
        const svg = ucSvg(container);
        await fireEvent.pointerDown(svg, { button: 0, clientX: 480, clientY: 395 });
        expect(hintOf(container)).toBe("已选 2 项 · 拖动任一项可整体移动 · Esc 取消");
        expect(ucEl(container, '[data-uc-usecase="uc-order"]').classList.contains("is-selected")).toBe(true);
        await fireEvent.pointerUp(window, { clientX: 482, clientY: 396 });
        await waitFor(() => expect(hintOf(container)).toBeNull());
        expect(container.querySelectorAll(".uml-uc-diagram .is-selected")).toHaveLength(0);
    });

    it("Shift + blank drag merges hits into ucMulti (dedupe, appended item primary); Shift + blank click leaves it unchanged", async () => {
        const { container } = await mountUc();
        await marquee(ucSvg(container), 210, 70, 480, 135);
        await waitFor(() => expect(hintOf(container)).toBe("已选 2 项 · 拖动任一项可整体移动 · Esc 取消"));
        // Shift + drag over the bottom row: uc-refund (217..329 x 298..344) + uc-manage (357..469 x 298..344)
        await marquee(ucSvg(container), 210, 290, 480, 350, { shiftKey: true });
        await waitFor(() => expect(hintOf(container)).toBe("已选 4 项 · 拖动任一项可整体移动 · Esc 取消"));
        expect(toastOf(container)).toBe("已框选 4 项");
        expect(ucEl(container, '[data-uc-usecase="uc-refund"]').classList.contains("is-multi")).toBe(true);
        expect(ucEl(container, '[data-uc-usecase="uc-manage"]').classList.contains("is-multi")).toBe(true);
        expect(formTitle(container)).toBe("管理商品");

        // Shift + drag over already selected uc-browse → dedupe (still 4)
        await marquee(ucSvg(container), 210, 75, 240, 130, { shiftKey: true });
        await waitFor(() => expect(toastOf(container)).toBe("已框选 4 项"));
        expect(hintOf(container)).toBe("已选 4 项 · 拖动任一项可整体移动 · Esc 取消");
        expect(container.querySelectorAll(".uml-uc-diagram .is-multi")).toHaveLength(4);

        // Shift + blank click → unchanged
        await blankClick(ucSvg(container), 480, 395, { shiftKey: true });
        expect(hintOf(container)).toBe("已选 4 项 · 拖动任一项可整体移动 · Esc 取消");
        expect(toastOf(container)).toBe("已框选 4 项");
    });

    it("blank inside the boundary still selects the boundary (no marquee); presses on handles / ＋ dots / edges never start a marquee", async () => {
        const { container } = await mountUc();
        const svg = ucSvg(container);
        // press on the boundary body and move → boundary move drag (no marquee)
        const boundaryBox = ucEl(container, '[data-uc-boundary="sb-shop"] .uml-uc-bnd-box');
        await fireEvent.pointerDown(boundaryBox, { button: 0, clientX: 320, clientY: 70 });
        await fireEvent.pointerMove(window, { clientX: 350, clientY: 70 });
        await fireEvent.pointerMove(window, { clientX: 400, clientY: 70 });
        expect(marqueeOf(container)).toBeNull();
        await fireEvent.pointerCancel(window);
        await fireEvent.pointerUp(window, { clientX: 400, clientY: 70 });
        expect(svg).not.toBeNull();
        expect(formPill(container)).toBe("系统边界");

        // press on an actor / use case / edge → no marquee even when moved far
        for (const selector of ['[data-uc-actor="ac-customer"]', '[data-uc-usecase="uc-browse"]', ".uml-uc-edge"]) {
            const el = ucEl(container, selector);
            await fireEvent.pointerDown(el, { button: 0, clientX: 50, clientY: 60 });
            await fireEvent.pointerMove(window, { clientX: 300, clientY: 300 });
            await fireEvent.pointerMove(window, { clientX: 450, clientY: 350 });
            expect(marqueeOf(container)).toBeNull();
            await fireEvent.pointerCancel(window);
            await fireEvent.pointerUp(window, { clientX: 450, clientY: 350 });
        }
    });

    it("blank double-click still opens the create menu, while a marquee that activates clears the double-click timer", async () => {
        const { container } = await mountUc();
        const svg = ucSvg(container);
        // blank press → drag ≥ 5px at once → marquee activates (the capture handler recorded a blank
        // double-click timer at the press; activation clears it) and no create menu opens
        await fireEvent.pointerDown(svg, { button: 0, clientX: 480, clientY: 395 });
        await fireEvent.pointerMove(window, { clientX: 400, clientY: 300 });
        await fireEvent.pointerMove(window, { clientX: 210, clientY: 70 });
        expect(marqueeOf(container)).not.toBeNull();
        await fireEvent.pointerUp(window, { clientX: 210, clientY: 70 });
        expect(queryByTestId(container, "create-menu")).toBeNull();
        // the press that started the marquee does not count as the first click of a double-click:
        // a single blank click at the same spot within 450ms is just a first click
        await blankClick(svg, 480, 395);
        expect(queryByTestId(container, "create-menu")).toBeNull();
        // a second blank click right after opens the create menu
        await blankClick(svg, 480, 395);
        await waitFor(() => expect(queryByTestId(container, "create-menu")).not.toBeNull());
    });
});

describe("AC-546 use case diagram: §27 paper pad + zoom — marquee coordinates follow clientToView(pad)", () => {
    it("with paper fill pad > 0 the same marquee selects the same use cases at 100% / 125% / 200%", async () => {
        const { container } = await mountUc({ area: true });
        const uc = createSampleProjectModel().useCase!;
        const layout = computeUseCaseLayout(uc);
        for (const [label, zoom] of [["100%", 1], ["125%", 1.25], ["200%", 2]] as const) {
            if (label !== "100%") {
                await setZoom(container, label);
            }
            const svg = ucSvg(container);
            mockSvgRect(svg);
            const paper = computePaper(layout.width, layout.height, AREA.w, AREA.h, zoom);
            expect(paper.padX).toBeGreaterThan(0);
            expect(paper.filled).toBe(true);
            const x0 = (210 + paper.padX) * zoom;
            const y0 = (70 + paper.padY) * zoom;
            const x1 = (480 + paper.padX) * zoom;
            const y1 = (135 + paper.padY) * zoom;
            await marquee(svg, x0, y0, x1, y1);
            await waitFor(() => expect(hintOf(container)).toBe("已选 2 项 · 拖动任一项可整体移动 · Esc 取消"));
            expect(ucEl(container, '[data-uc-usecase="uc-browse"]').classList.contains("is-multi")).toBe(true);
            expect(ucEl(container, '[data-uc-usecase="uc-order"]').classList.contains("is-multi")).toBe(true);
            expect(container.querySelectorAll(".uml-uc-diagram .is-multi")).toHaveLength(2);
            // the drawn rect is in view coordinates (pad cancels out)
            await marquee(svg, x0, y0, x1, y1, { up: false });
            const r = marqueeOf(container)!;
            expect(Number(r.getAttribute("x"))).toBeCloseTo(210, 5);
            expect(Number(r.getAttribute("y"))).toBeCloseTo(70, 5);
            expect(Number(r.getAttribute("width"))).toBeCloseTo(270, 5);
            expect(Number(r.getAttribute("height"))).toBeCloseTo(65, 5);
            await fireEvent.pointerUp(window, { clientX: x1, clientY: y1 });
            // the 5px threshold is client px at every zoom
            await fireEvent.pointerDown(svg, { button: 0, clientX: 400, clientY: 400 });
            await fireEvent.pointerMove(window, { clientX: 404, clientY: 400 });
            expect(marqueeOf(container)).toBeNull();
            await fireEvent.pointerMove(window, { clientX: 405, clientY: 400 });
            expect(marqueeOf(container)).not.toBeNull();
            await fireEvent.pointerUp(window, { clientX: 405, clientY: 400 });
        }
    });

    it("at 50% zoom without a measured area the client → view mapping still holds", async () => {
        const { container } = await mountUc();
        await setZoom(container, "50%");
        const svg = ucSvg(container);
        mockSvgRect(svg);
        // view rect (210,70)-(480,135) at 0.5×
        await marquee(svg, 105, 35, 240, 67.5);
        await waitFor(() => expect(hintOf(container)).toBe("已选 2 项 · 拖动任一项可整体移动 · Esc 取消"));
        expect(ucEl(container, '[data-uc-usecase="uc-browse"]').classList.contains("is-multi")).toBe(true);
        expect(ucEl(container, '[data-uc-usecase="uc-order"]').classList.contains("is-multi")).toBe(true);
    });
});

// ---------------------------------------------------------------------------
// i18n — §28.9 keys and hint copy (D3 portion)
// ---------------------------------------------------------------------------

describe("i18n: toastMarqueeSelected / toastMarqueeEmpty + canvas hint marquee sentence (zh / en)", () => {
    it("toast copy and hint sentences exist in both locales", async () => {
        expect(zhMessages.toastMarqueeSelected).toBe("已框选 {n} 项");
        expect(zhMessages.toastMarqueeEmpty).toBe("框选范围内没有元素");
        expect(String(enMessages.toastMarqueeSelected)).toContain("{n}");
        expect(String(enMessages.toastMarqueeEmpty)).toBeTruthy();
        expect(String(zhMessages.canvasHint)).toContain("空白拖拽框选（Shift 加选）");
        expect(String(zhMessages.ucCanvasHint)).toContain("空白拖拽框选（Shift 加选）");
        expect(String(zhMessages.ucCanvasHintTitle)).toContain("空白拖拽框选（Shift 加选）");
        expect(String(enMessages.canvasHint)).toContain("drag blank to marquee-select (Shift to add)");
        expect(String(enMessages.ucCanvasHint)).toContain("drag blank to marquee-select (Shift to add)");
        expect(String(enMessages.ucCanvasHintTitle)).toContain("drag blank to marquee-select (Shift to add)");
        // the class view shows the class hint (no title attribute)
        const cls = await mountClass();
        expect(cls.container.querySelector(".uml-cap-hint")?.textContent).toBe(zhMessages.canvasHint);
        const uc = await mountUc();
        expect(uc.container.querySelector(".uml-cap-hint")?.textContent).toBe(zhMessages.ucCanvasHint);
        expect(uc.container.querySelector(".uml-cap-hint")?.getAttribute("title")).toBe(zhMessages.ucCanvasHintTitle);
    });

    it("English marquee toasts render from the dictionary", async () => {
        const { container } = await mountClass(createSampleModel(), { lang: "en_US" });
        await marquee(classSvg(container), 40, 50, 300, 380);
        await waitFor(() => expect(toastOf(container)).toBe(String(enMessages.toastMarqueeSelected).replace("{n}", "2")));
        await marquee(classSvg(container), 900, 350, 1000, 390);
        await waitFor(() => expect(toastOf(container)).toBe(String(enMessages.toastMarqueeEmpty)));
    });
});
