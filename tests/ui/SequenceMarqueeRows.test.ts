import { fireEvent, waitFor } from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { computeSequenceLayout, SEQ_GEOM } from "@/model/drawio/sequenceLayout";
import { createFullSampleModel, createSampleModel, createSampleProjectModel, createSequenceSample } from "@/model/uml/sample";
import type { Model, SequenceDiagram } from "@/model/uml/types";
import { computePaper } from "@/ui/zoom";
import { byTestId, enMessages, mountPanel, queryByTestId, wait, zhMessages } from "./helpers";

// ---------------------------------------------------------------------------
// 0.15.0 D4 (task #169): sequence diagram marquee selection (spec v1.20 §28.5–§28.6,
// AC-540–AC-546) + message row selection / drag feedback (spec v1.21 §28.13,
// AC-550–AC-562).
//
// jsdom has no layout engine: the SVG rect is stubbed from the SVG's own width /
// height attributes (which follow zoom and the §27 paper fill), so client ⇄ view
// goes through the same clientToViewPoint (sequence pad included) as the browser.
// The sample layout (createSequenceSample) is:
//   width 646, height 436, lifelineX [88, 259, 410, 558], headerY 28..64,
//   rowY sm-1 92 · sm-2 136 · sm-3 180 · sm-4 238 · sm-5 282 · sm-6 326 · sm-7 384,
//   sn-1 at (410,194,126,28), sn-2 at (259,340,172,28).
// ---------------------------------------------------------------------------

const SEQ_W = 646;
const SEQ_H = 436;
const AREA = { w: 1258, h: 735 };

function seqModel(): Model {
    return { name: "时序图", packages: [], classifiers: [], relations: [], sequence: createSequenceSample() };
}

function seqSvg(container: HTMLElement): SVGSVGElement {
    const svg = container.querySelector(".uml-seq-diagram") as SVGSVGElement | null;
    if (!svg) {
        throw new Error("sequence svg not mounted");
    }
    return svg;
}

function liveModel(store: { getState: () => { file: { model: Model } } }): Model {
    return store.getState().file.model;
}

function liveDiagram(store: { getState: () => { file: { model: Model } } }): SequenceDiagram {
    return liveModel(store).sequence![0];
}

function liveLayout(store: { getState: () => { file: { model: Model } } }) {
    const model = liveModel(store);
    return computeSequenceLayout(model.sequence![0], model);
}

function formPill(container: HTMLElement): string {
    return container.querySelector("#uml-form .uml-pill")?.textContent ?? "";
}

function formTitle(container: HTMLElement): string {
    return container.querySelector('#uml-form [data-testid="form-title"]')?.textContent ?? "";
}

function toastOf(container: HTMLElement): string {
    return byTestId(container, "toast").textContent ?? "";
}

function hintOf(container: HTMLElement): string | null {
    return queryByTestId(container, "multi-hint")?.textContent ?? null;
}

function marqueeOf(container: HTMLElement): SVGRectElement | null {
    return container.querySelector(".uml-seq-diagram .uml-marquee") as SVGRectElement | null;
}

function rowHlOf(container: HTMLElement): Element | null {
    return container.querySelector(".uml-seq-diagram .seq-row-hl");
}

function insertRowOf(container: HTMLElement): Element | null {
    return queryByTestId(container, "seq-insert-row");
}

function insertLineOf(container: HTMLElement): Element | null {
    return queryByTestId(container, "seq-insert-line");
}

/** Stubs the SVG rect from its own width / height attributes (paper / zoom aware). */
function mockSvgRect(container: HTMLElement, left = 0, top = 0): void {
    const svg = seqSvg(container);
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

async function mountSeq(model: Model = seqModel(), options: { lang?: "zh_CN" | "en_US"; area?: { w: number; h: number } | null } = {}) {
    const mounted = await mountPanel({ model, debounceMs: 5, lang: options.lang });
    if (options.area) {
        setArea(mounted.container, options.area.w, options.area.h);
        await fireEvent(window, new Event("resize"));
        await wait(5);
    }
    await fireEvent.click(byTestId(mounted.container, "view-tab-sequence"));
    await waitFor(() => expect(byTestId(mounted.container, "view-tab-sequence").getAttribute("aria-selected")).toBe("true"));
    await waitFor(() => expect(seqSvg(mounted.container)).not.toBeNull());
    mockSvgRect(mounted.container);
    return mounted;
}

/** Blank press → move → release in client px (target = the SVG itself). */
async function marquee(container: HTMLElement, x0: number, y0: number, x1: number, y1: number, opts: { shiftKey?: boolean; up?: boolean } = {}): Promise<void> {
    const svg = seqSvg(container);
    await fireEvent.pointerDown(svg, { button: 0, clientX: x0, clientY: y0, shiftKey: !!opts.shiftKey });
    await fireEvent.pointerMove(window, { clientX: (x0 + x1) / 2, clientY: (y0 + y1) / 2 });
    await fireEvent.pointerMove(window, { clientX: x1, clientY: y1 });
    if (opts.up === false) {
        return;
    }
    await fireEvent.pointerUp(window, { clientX: x1, clientY: y1 });
}

async function blankClick(container: HTMLElement, x: number, y: number, opts: { shiftKey?: boolean } = {}): Promise<void> {
    const svg = seqSvg(container);
    await fireEvent.pointerDown(svg, { button: 0, clientX: x, clientY: y, shiftKey: !!opts.shiftKey });
    await fireEvent.pointerUp(window, { clientX: x, clientY: y });
}

async function plainClick(el: Element, x = 10, y = 10): Promise<void> {
    await fireEvent.pointerDown(el, { button: 0, clientX: x, clientY: y });
    await fireEvent.pointerUp(window, { clientX: x, clientY: y });
}

function keydown(init: Record<string, unknown>): KeyboardEvent {
    const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
    window.dispatchEvent(event);
    return event;
}

/** A spot in the empty padding of the paper (outside all lifelines / messages / notes). */
const BLANK = { x: 30, y: 400 };

beforeEach(() => {
    vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// AC-540 / AC-541 / AC-544 — sequence marquee: select, multi hint, toast, Delete gate, Esc
// ---------------------------------------------------------------------------

describe("AC-540 sequence marquee: blank drag selects participants / messages / notes", () => {
    it("drags a marquee over two header boxes: multi written (last = primary), is-multi + multi-hint (sequence copy) + toast", async () => {
        const { container, store } = await mountSeq();
        const before = JSON.stringify(store.getState().file.model);
        // view rect (20,20)-(330,70): crosses sp-customer (28..148) and sp-order (199..319) headers; sp-stock (350..470) stays out
        await marquee(container, 20, 20, 330, 70);
        await waitFor(() => expect(hintOf(container)).toBe("已选 2 项（框选）· Esc 取消"));
        expect(hintOf(container)).toBe(zhMessages.multiSelectedHintSeq.replace("{n}", "2"));
        // both headers highlighted
        for (const id of ["sp-customer", "sp-order"]) {
            expect(container.querySelector(`.uml-seq-diagram [data-seq-participant="${id}"]`)?.classList.contains("is-multi")).toBe(true);
        }
        expect(container.querySelector('.uml-seq-diagram [data-seq-participant="sp-stock"]')?.classList.contains("is-multi")).toBe(false);
        // primary selection = last hit (header order) → participant form for 订单服务
        expect(formPill(container)).toBe("参与者");
        expect(formTitle(container)).toBe("订单服务");
        expect(toastOf(container)).toBe("已框选 2 项");
        // a multi selection shows no end cap (not a plain single participant selection)
        expect(container.querySelector("[data-seq-lifeline-end]")).toBeNull();
        // the model / undo stack are never touched
        expect(JSON.stringify(store.getState().file.model)).toBe(before);
        expect(store.canUndo()).toBe(false);
        expect(marqueeOf(container)).toBeNull();
    });

    it("drags a marquee over two message rows: messages become multi members; the class / use case hint copy does not leak", async () => {
        const { container } = await mountSeq();
        // view rect (80,70)-(310,150): sm-1 (88..254 @92) + sm-2 (264..405 @136, left part) + their label plates
        await marquee(container, 80, 70, 310, 150);
        await waitFor(() => expect(hintOf(container)).not.toBeNull());
        expect(hintOf(container)).toBe("已选 2 项（框选）· Esc 取消");
        expect(container.querySelector('.uml-seq-diagram [data-seq-message="sm-1"]')?.classList.contains("is-multi")).toBe(true);
        expect(container.querySelector('.uml-seq-diagram [data-seq-message="sm-2"]')?.classList.contains("is-multi")).toBe(true);
        expect(container.querySelector('.uml-seq-diagram [data-seq-label="sm-1"]')?.classList.contains("is-multi")).toBe(true);
        expect(toastOf(container)).toBe("已框选 2 项");
        // no row band while a multi selection is active; no single-selected message
        expect(rowHlOf(container)).toBeNull();
        expect(container.querySelectorAll(".uml-seq-diagram .seq-row-hl")).toHaveLength(0);
        // sm-2 messages are sequential hits; the primary is the LAST message hit (sm-2? or whichever) — form shows 消息
        expect(formPill(container)).toBe("消息");
    });

    it("marquee over participant + message + note: order is participants → messages → notes; last = primary", async () => {
        const { container } = await mountSeq();
        // full-cover rect (20,20)-(600,420) covers everything → 4 participants, 7 messages, 2 notes = 13
        await marquee(container, 20, 20, 600, 420);
        await waitFor(() => expect(hintOf(container)).toBe(zhMessages.multiSelectedHintSeq.replace("{n}", "13")));
        expect(toastOf(container)).toBe("已框选 13 项");
        expect(container.querySelectorAll(".uml-seq-diagram .is-multi").length).toBeGreaterThanOrEqual(13);
        // primary = last in the order participants → messages → notes = the last note (sn-2)
        expect(formPill(container)).toBe("注释");
    });

    it("a single hit becomes a plain single selection (no multi hint); no hits clears and toasts toastMarqueeEmpty", async () => {
        const { container } = await mountSeq();
        // rect (140,360)-(220,392) crosses sm-7 only (line y 384 x 88..264, label 146..206)
        await marquee(container, 140, 360, 220, 392);
        await waitFor(() => expect(toastOf(container)).toBe("已框选 1 项"));
        expect(hintOf(container)).toBeNull();
        expect(container.querySelectorAll(".uml-seq-diagram .is-multi")).toHaveLength(0);
        expect(formPill(container)).toBe("消息");
        // no hits: empty area right of everything / below the last message
        await marquee(container, 600, 380, 640, 430);
        await waitFor(() => expect(toastOf(container)).toBe("框选范围内没有元素"));
        expect(hintOf(container)).toBeNull();
        expect(formPill(container)).toBe("时序图");
        expect(formTitle(container)).toBe("下单流程");
    });

    it("Delete removes nothing while a sequence multi (≥ 2, primary included) is active; F2 is ignored; Esc clears both multi and selection", async () => {
        const { container, store } = await mountSeq();
        await marquee(container, 20, 20, 330, 70);
        await waitFor(() => expect(hintOf(container)).toBe("已选 2 项（框选）· Esc 取消"));
        const rev = store.getState().file.rev;
        const del = keydown({ key: "Delete" });
        expect(del.defaultPrevented).toBe(true);
        expect(queryByTestId(container, "confirm-dialog")).toBeNull();
        expect(store.getState().file.rev).toBe(rev);
        expect(liveDiagram(store).participants).toHaveLength(4);
        // F2 is ignored (the participant name input is not focused)
        keydown({ key: "F2" });
        await wait(20);
        expect(document.activeElement?.getAttribute("data-bind")).not.toBe("seq.participantName");
        // the multi survives the gated keys
        expect(hintOf(container)).toBe("已选 2 项（框选）· Esc 取消");
        // Esc clears the whole multi selection
        await fireEvent.keyDown(window, { key: "Escape" });
        await waitFor(() => expect(hintOf(container)).toBeNull());
        expect(container.querySelectorAll(".uml-seq-diagram .is-multi")).toHaveLength(0);
        expect(formPill(container)).toBe("时序图");
        expect(marqueeOf(container)).toBeNull();
    });

    it("plain-clicking a message / participant collapses the multi and selects just that one (no group drag on sequence)", async () => {
        const { container } = await mountSeq();
        await marquee(container, 20, 20, 330, 70);
        await waitFor(() => expect(hintOf(container)).toBe("已选 2 项（框选）· Esc 取消"));
        await plainClick(container.querySelector('[data-seq-message="sm-2"]') as Element, 300, 136);
        await waitFor(() => expect(hintOf(container)).toBeNull());
        expect(formPill(container)).toBe("消息");
        expect(container.querySelectorAll(".uml-seq-diagram .is-multi")).toHaveLength(0);
        expect(rowHlOf(container)?.getAttribute("data-seq-row-hl")).toBe("sm-2");
    });
});

describe("AC-541 / AC-542 / AC-544 sequence: blank click clears on release; Shift adds; cancel; drag gates", () => {
    it("a blank press does not clear on pointerdown: a <5px release clears selection + multi set", async () => {
        const { container } = await mountSeq();
        await marquee(container, 20, 20, 330, 70);
        await waitFor(() => expect(hintOf(container)).toBe("已选 2 项（框选）· Esc 取消"));
        const svg = seqSvg(container);
        await fireEvent.pointerDown(svg, { button: 0, clientX: BLANK.x, clientY: BLANK.y });
        // pointerdown no longer clears
        expect(hintOf(container)).toBe("已选 2 项（框选）· Esc 取消");
        expect(marqueeOf(container)).toBeNull();
        await fireEvent.pointerUp(window, { clientX: BLANK.x + 2, clientY: BLANK.y + 1 });
        await waitFor(() => expect(hintOf(container)).toBeNull());
        expect(container.querySelectorAll(".uml-seq-diagram .is-multi")).toHaveLength(0);
        expect(formPill(container)).toBe("时序图");
        expect(toastOf(container)).not.toBe("框选范围内没有元素");
    });

    it("Shift + blank drag merges hits into the active multi (dedupe, base order kept, primary = last appended); Shift + blank click changes nothing", async () => {
        const { container } = await mountSeq();
        await marquee(container, 20, 20, 330, 70);
        await waitFor(() => expect(hintOf(container)).toBe("已选 2 项（框选）· Esc 取消"));
        // Shift + drag over the sp-pay header (498..618, 28..64) adds it → 3
        await marquee(container, 490, 20, 625, 70, { shiftKey: true });
        await waitFor(() => expect(hintOf(container)).toBe("已选 3 项（框选）· Esc 取消"));
        expect(toastOf(container)).toBe("已框选 3 项");
        expect(container.querySelector('.uml-seq-diagram [data-seq-participant="sp-pay"]')?.classList.contains("is-multi")).toBe(true);
        expect(container.querySelector('.uml-seq-diagram [data-seq-participant="sp-customer"]')?.classList.contains("is-multi")).toBe(true);
        // the appended item becomes the primary selection
        expect(formTitle(container)).toBe("支付网关");
        // Shift + drag over already-selected headers → dedupe: still 3
        await marquee(container, 20, 20, 330, 70, { shiftKey: true });
        await waitFor(() => expect(toastOf(container)).toBe("已框选 3 项"));
        expect(hintOf(container)).toBe("已选 3 项（框选）· Esc 取消");
        expect(container.querySelectorAll(".uml-seq-diagram .is-multi")).toHaveLength(3);
        // Shift + blank click (<5px) → unchanged
        await blankClick(container, BLANK.x, BLANK.y, { shiftKey: true });
        expect(hintOf(container)).toBe("已选 3 项（框选）· Esc 取消");
        expect(container.querySelectorAll(".uml-seq-diagram .is-multi")).toHaveLength(3);
    });

    it("Shift + blank drag from a single selection starts a fresh marquee (normal replacement)", async () => {
        const { container } = await mountSeq();
        await plainClick(container.querySelector('[data-seq-note="sn-2"]') as Element, 300, 350);
        await waitFor(() => expect(formPill(container)).toBe("注释"));
        await marquee(container, 20, 20, 330, 70, { shiftKey: true });
        await waitFor(() => expect(hintOf(container)).toBe("已选 2 项（框选）· Esc 取消"));
        expect(container.querySelector('.uml-seq-diagram [data-seq-note="sn-2"]')?.classList.contains("is-selected")).toBe(false);
        expect(container.querySelector('.uml-seq-diagram [data-seq-participant="sp-customer"]')?.classList.contains("is-multi")).toBe(true);
    });

    it("Esc during an active marquee cancels without writing; pointercancel and window blur cancel the same way", async () => {
        const { container, store } = await mountSeq();
        const before = JSON.stringify(store.getState().file.model);
        await plainClick(container.querySelector('[data-seq-note="sn-2"]') as Element, 300, 350);
        await waitFor(() => expect(formPill(container)).toBe("注释"));
        await marquee(container, 20, 20, 330, 70, { up: false });
        expect(marqueeOf(container)).not.toBeNull();
        expect(marqueeOf(container)!.getAttribute("pointer-events")).toBe("none");
        // Esc is consumed by the canvas drag-cancel path
        const esc = keydown({ key: "Escape" });
        expect(esc.defaultPrevented).toBe(true);
        await waitFor(() => expect(marqueeOf(container)).toBeNull());
        await fireEvent.pointerUp(window, { clientX: 330, clientY: 70 });
        expect(formPill(container)).toBe("注释");
        expect(hintOf(container)).toBeNull();
        expect(JSON.stringify(store.getState().file.model)).toBe(before);
        expect(toastOf(container)).toBe("");
        // pointercancel
        await marquee(container, 20, 20, 330, 70, { up: false });
        expect(marqueeOf(container)).not.toBeNull();
        await fireEvent.pointerCancel(window);
        expect(marqueeOf(container)).toBeNull();
        await fireEvent.pointerUp(window, { clientX: 330, clientY: 70 });
        expect(hintOf(container)).toBeNull();
        // window blur
        await marquee(container, 20, 20, 330, 70, { up: false });
        expect(marqueeOf(container)).not.toBeNull();
        window.dispatchEvent(new Event("blur"));
        await waitFor(() => expect(marqueeOf(container)).toBeNull());
        await fireEvent.pointerUp(window, { clientX: 330, clientY: 70 });
        expect(hintOf(container)).toBeNull();
        expect(toastOf(container)).toBe("");
    });

    it("moves below 5 client px never activate; release clears like a blank click (no toast, no marquee)", async () => {
        const { container } = await mountSeq();
        await marquee(container, 20, 20, 330, 70);
        await waitFor(() => expect(hintOf(container)).toBe("已选 2 项（框选）· Esc 取消"));
        const svg = seqSvg(container);
        await fireEvent.pointerDown(svg, { button: 0, clientX: BLANK.x, clientY: BLANK.y });
        await fireEvent.pointerMove(window, { clientX: BLANK.x + 3, clientY: BLANK.y + 3 });
        expect(marqueeOf(container)).toBeNull();
        await fireEvent.pointerUp(window, { clientX: BLANK.x + 3, clientY: BLANK.y + 3 });
        await waitFor(() => expect(hintOf(container)).toBeNull());
        expect(container.querySelectorAll(".uml-seq-diagram .is-multi")).toHaveLength(0);
        expect(toastOf(container)).not.toBe("框选范围内没有元素");
    });

    it("an active marquee gates Delete, F2 and undo/redo (and lifts once cancelled)", async () => {
        const { container, store } = await mountSeq();
        await plainClick(container.querySelector('[data-seq-note="sn-2"]') as Element, 300, 350);
        await waitFor(() => expect(formPill(container)).toBe("注释"));
        // make one undoable edit so Ctrl+Z has something to undo
        const input = container.querySelector('#uml-form [data-bind="seq.noteText"]') as HTMLTextAreaElement;
        input.focus();
        await fireEvent.input(input, { target: { value: "改过的注释" } });
        input.blur();
        expect(store.canUndo()).toBe(true);
        const edited = JSON.stringify(store.getState().file.model);

        await marquee(container, 20, 20, 330, 70, { up: false });
        expect(marqueeOf(container)).not.toBeNull();
        const del = keydown({ key: "Delete" });
        expect(del.defaultPrevented).toBe(false);
        expect(queryByTestId(container, "confirm-dialog")).toBeNull();
        expect(JSON.stringify(store.getState().file.model)).toBe(edited);
        keydown({ key: "F2" });
        expect(document.activeElement?.getAttribute("data-bind")).not.toBe("seq.participantName");
        const undo = keydown({ key: "z", ctrlKey: true });
        expect(undo.defaultPrevented).toBe(true);
        expect(JSON.stringify(store.getState().file.model)).toBe(edited);
        const redo = keydown({ key: "z", ctrlKey: true, shiftKey: true });
        expect(redo.defaultPrevented).toBe(true);

        // Esc cancels the marquee → gates lift
        keydown({ key: "Escape" });
        await waitFor(() => expect(marqueeOf(container)).toBeNull());
        await fireEvent.pointerUp(window, { clientX: 330, clientY: 70 });
        const undo2 = keydown({ key: "z", ctrlKey: true });
        expect(undo2.defaultPrevented).toBe(true);
        await waitFor(() => expect(liveDiagram(store).notes?.find((n) => n.id === "sn-2")?.text).toBe("下单成功后异步发布领域事件"));
    });

    it("presses on elements (header / message hit band / label / note / lifeline band / end cap) never start a marquee", async () => {
        const { container } = await mountSeq();
        const svg = seqSvg(container);
        const targets = [
            '[data-seq-participant="sp-order"]',
            '[data-seq-message="sm-2"] .uml-seq-msg-hit',
            '[data-seq-label="sm-4"]',
            '[data-seq-note="sn-1"]',
            '[data-seq-lifeline-hit="sp-stock"]'
        ];
        for (const selector of targets) {
            const el = container.querySelector(selector) as Element;
            expect(el, selector).not.toBeNull();
            await fireEvent.pointerDown(el, { button: 0, clientX: 300, clientY: 300 });
            await fireEvent.pointerMove(window, { clientX: 400, clientY: 380 });
            expect(marqueeOf(container), selector).toBeNull();
            await fireEvent.pointerCancel(window);
            await fireEvent.pointerUp(window, { clientX: 400, clientY: 380 });
        }
        expect(svg).not.toBeNull();
        // a selected participant's end cap press is still the cap, not a marquee
        await plainClick(container.querySelector('[data-seq-participant="sp-order"]') as Element, 259, 46);
        await waitFor(() => expect(container.querySelector("[data-seq-lifeline-end]")).not.toBeNull());
        const cap = container.querySelector("[data-seq-lifeline-end] circle") as Element;
        await fireEvent.pointerDown(cap, { button: 0, clientX: 259, clientY: 408 });
        await fireEvent.pointerMove(window, { clientX: 400, clientY: 380 });
        expect(marqueeOf(container)).toBeNull();
        await fireEvent.pointerCancel(window);
        await fireEvent.pointerUp(window, { clientX: 400, clientY: 380 });
    });

    it("a blank press on the wrap padding (outside the paper) also goes pending: <5px release clears, drag ≥ 5px marquees inside the SVG rect", async () => {
        const { container } = await mountSeq();
        await marquee(container, 20, 20, 330, 70);
        await waitFor(() => expect(hintOf(container)).toBe("已选 2 项（框选）· Esc 取消"));
        const wrap = container.querySelector(".uml-seq-wrap") as HTMLElement;
        // a <5px press / release on the wrap clears the multi selection
        await fireEvent.pointerDown(wrap, { button: 0, clientX: 700, clientY: 460 });
        expect(hintOf(container)).toBe("已选 2 项（框选）· Esc 取消");
        await fireEvent.pointerUp(window, { clientX: 701, clientY: 460 });
        await waitFor(() => expect(hintOf(container)).toBeNull());
        // a drag from the wrap ≥ 5px activates the marquee (the rect starts outside the SVG and is clipped visually)
        await fireEvent.pointerDown(wrap, { button: 0, clientX: 10, clientY: 10 });
        await fireEvent.pointerMove(window, { clientX: 40, clientY: 60 });
        expect(marqueeOf(container)).not.toBeNull();
        await fireEvent.pointerUp(window, { clientX: 40, clientY: 60 });
        expect(marqueeOf(container)).toBeNull();
    });

    it("draft open: blank press only blurs the editor (no marquee); chained mode: blank press ends the chain (no marquee)", async () => {
        const { container } = await mountSeq();
        const layout = liveLayout({ getState: () => ({ file: { model: seqModel() } }) });
        // open a draft by dragging from a lifeline hit band to another lifeline
        const hit = container.querySelector('[data-seq-lifeline-hit="sp-customer"]') as Element;
        const from = { x: layout.lifelineX[0], y: layout.headerBottom + 40 };
        const to = { x: layout.lifelineX[3], y: layout.rowY.get("sm-2")! + 8 };
        await fireEvent.pointerDown(hit, { button: 0, clientX: from.x, clientY: from.y });
        await fireEvent.pointerMove(window, { clientX: from.x + 10, clientY: from.y + 4 });
        await fireEvent.pointerMove(window, { clientX: to.x, clientY: to.y });
        await fireEvent.pointerUp(window, { clientX: to.x, clientY: to.y });
        expect(queryByTestId(container, "seq-draft-editor")).not.toBeNull();
        // blank press + drag while the draft is open → no marquee
        await fireEvent.pointerDown(seqSvg(container), { button: 0, clientX: BLANK.x, clientY: BLANK.y });
        await fireEvent.pointerMove(window, { clientX: 300, clientY: 300 });
        expect(marqueeOf(container)).toBeNull();
        await fireEvent.pointerUp(window, { clientX: 300, clientY: 300 });
        await wait(140);
        await waitFor(() => expect(queryByTestId(container, "seq-draft-editor")).toBeNull());
        expect(hintOf(container)).toBeNull();

        // chained mode: commit a draft with Enter → chainFrom set → blank press ends the chain (no marquee)
        await fireEvent.pointerDown(hit, { button: 0, clientX: from.x, clientY: from.y });
        await fireEvent.pointerMove(window, { clientX: from.x + 10, clientY: from.y + 4 });
        await fireEvent.pointerMove(window, { clientX: to.x, clientY: to.y });
        await fireEvent.pointerUp(window, { clientX: to.x, clientY: to.y });
        const input = byTestId(container, "seq-draft-input") as HTMLInputElement;
        await fireEvent.input(input, { target: { value: "chained()" } });
        await fireEvent.keyDown(input, { key: "Enter" });
        await waitFor(() => expect(queryByTestId(container, "seq-chain-hint")).not.toBeNull());
        await fireEvent.pointerDown(seqSvg(container), { button: 0, clientX: BLANK.x, clientY: BLANK.y });
        await fireEvent.pointerMove(window, { clientX: 300, clientY: 300 });
        expect(marqueeOf(container)).toBeNull();
        await fireEvent.pointerUp(window, { clientX: 300, clientY: 300 });
        await waitFor(() => expect(queryByTestId(container, "seq-chain-hint")).toBeNull());
        expect(hintOf(container)).toBeNull();
        expect(marqueeOf(container)).toBeNull();
    });
});

describe("AC-545 / AC-546 sequence: view switch clears multi; undo snapshot; zoom + paper pad", () => {
    it("switching the view / diagram / loading the sample clears the sequence multi set and selection", async () => {
        const { container, store } = await mountSeq();
        await marquee(container, 20, 20, 330, 70);
        await waitFor(() => expect(hintOf(container)).toBe("已选 2 项（框选）· Esc 取消"));
        // switch to class view then back: multi cleared, selection kept (pure view state)
        await fireEvent.click(byTestId(container, "view-tab-class"));
        await waitFor(() => expect(byTestId(container, "view-tab-class").getAttribute("aria-selected")).toBe("true"));
        await fireEvent.click(byTestId(container, "view-tab-sequence"));
        await waitFor(() => expect(seqSvg(container)).not.toBeNull());
        expect(hintOf(container)).toBeNull();
        expect(container.querySelectorAll(".uml-seq-diagram .is-multi")).toHaveLength(0);
        // marquee again, then a tree click on a sequence row → selection changes, multi dropped
        mockSvgRect(container);
        await marquee(container, 20, 20, 330, 70);
        await waitFor(() => expect(hintOf(container)).toBe("已选 2 项（框选）· Esc 取消"));
        await fireEvent.click(container.querySelector('.uml-tree [data-testid="tree-seq-note-sn-2"]') as HTMLElement);
        await waitFor(() => expect(hintOf(container)).toBeNull());
        expect(container.querySelectorAll(".uml-seq-diagram .is-multi")).toHaveLength(0);
        void store;
    });

    it("switching the active sequence diagram clears the multi set (seqMultiSelection is never carried over)", async () => {
        const model = seqModel();
        model.sequence!.push({ id: "sd-2", name: "退款流程", participants: [{ id: "sp-r", name: "退款" }], messages: [] });
        const { container } = await mountSeq(model);
        await marquee(container, 20, 20, 330, 70);
        await waitFor(() => expect(hintOf(container)).toBe("已选 2 项（框选）· Esc 取消"));
        // the right panel's diagram switcher is only shown when the diagram form is selected; select it via the tree
        await fireEvent.click(byTestId(container, "tree-sd-sd-2"));
        await waitFor(() => expect(formTitle(container)).toBe("退款流程"));
        expect(hintOf(container)).toBeNull();
        expect(container.querySelectorAll(".uml-seq-diagram .is-multi")).toHaveLength(0);
        // back to the first diagram: the multi does not come back
        await fireEvent.click(byTestId(container, "tree-sd-sd-order"));
        await waitFor(() => expect(formTitle(container)).toBe("下单流程"));
        expect(hintOf(container)).toBeNull();
    });

    it("undo / redo view snapshot carries seqMultiSelection (an edit while multi is active restores the multi on undo)", async () => {
        const { container, store } = await mountSeq();
        await marquee(container, 20, 20, 330, 70);
        await waitFor(() => expect(hintOf(container)).toBe("已选 2 项（框选）· Esc 取消"));
        // a model edit made while the multi is active (project name — the multi stays since seqSelection does not change)
        const nameInput = container.querySelector("#uml-model-name") as HTMLInputElement;
        nameInput.focus();
        await fireEvent.input(nameInput, { target: { value: "快照测试" } });
        nameInput.blur();
        expect(liveModel(store).name).toBe("快照测试");
        expect(hintOf(container)).toBe("已选 2 项（框选）· Esc 取消");
        // undo the name edit: the view snapshot restores the multi as it was before the edit
        const undo = keydown({ key: "z", ctrlKey: true });
        expect(undo.defaultPrevented).toBe(true);
        await waitFor(() => expect(liveModel(store).name).toBe("时序图"));
        expect(hintOf(container)).toBe("已选 2 项（框选）· Esc 取消");
        expect(container.querySelectorAll(".uml-seq-diagram .is-multi")).toHaveLength(2);
        // redo restores the edit and the post-edit view (multi still active)
        const redo = keydown({ key: "z", ctrlKey: true, shiftKey: true });
        expect(redo.defaultPrevented).toBe(true);
        await waitFor(() => expect(liveModel(store).name).toBe("快照测试"));
        expect(hintOf(container)).toBe("已选 2 项（框选）· Esc 取消");
    });

    it("the marquee never changes the model or the undo stack depth", async () => {
        const { container, store } = await mountSeq();
        const modelBefore = JSON.stringify(store.getState().file.model);
        // one real edit so the stack has depth 1
        const nameInput = container.querySelector("#uml-model-name") as HTMLInputElement;
        nameInput.focus();
        await fireEvent.input(nameInput, { target: { value: "改名" } });
        nameInput.blur();
        const depthBefore = store.getState().file.rev;
        await marquee(container, 20, 20, 330, 70);
        await waitFor(() => expect(hintOf(container)).not.toBeNull());
        expect(store.getState().file.rev).toBe(depthBefore);
        expect(liveModel(store).name).toBe("改名");
        expect(JSON.stringify(store.getState().file.model)).not.toBe(modelBefore);
        // a single undo reverts the name edit, not anything marquee-related
        expect(store.undo()).toBe(true);
        await waitFor(() => expect(liveModel(store).name).toBe("时序图"));
        expect(store.canUndo()).toBe(false);
    });

    it("marquee coordinates follow zoom: 125% / 200% / 50% client rects hit the same headers; the rect is in view coords", async () => {
        const { container } = await mountSeq();
        for (const label of ["125%", "200%", "50%"]) {
            await setZoom(container, label);
            const z = Number(label.replace("%", "")) / 100;
            mockSvgRect(container);
            // view rect (20,20)-(330,70) expressed in client px at this zoom
            await marquee(container, 20 * z, 20 * z, 330 * z, 70 * z);
            await waitFor(() => expect(hintOf(container)).toBe("已选 2 项（框选）· Esc 取消"));
            expect(container.querySelector('.uml-seq-diagram [data-seq-participant="sp-customer"]')?.classList.contains("is-multi")).toBe(true);
            expect(container.querySelector('.uml-seq-diagram [data-seq-participant="sp-order"]')?.classList.contains("is-multi")).toBe(true);
            // the drawn rect is in view coordinates (independent of zoom)
            await fireEvent.pointerDown(seqSvg(container), { button: 0, clientX: 20 * z, clientY: 20 * z });
            await fireEvent.pointerMove(window, { clientX: 330 * z, clientY: 70 * z });
            const r = marqueeOf(container)!;
            expect(r).not.toBeNull();
            expect(Number(r.getAttribute("x"))).toBeCloseTo(20, 5);
            expect(Number(r.getAttribute("y"))).toBeCloseTo(20, 5);
            expect(Number(r.getAttribute("width"))).toBeCloseTo(310, 5);
            expect(Number(r.getAttribute("height"))).toBeCloseTo(50, 5);
            await fireEvent.pointerUp(window, { clientX: 330 * z, clientY: 70 * z });
            // the 5px threshold is measured in client px: 4 never activates, 5 does
            await fireEvent.pointerDown(seqSvg(container), { button: 0, clientX: BLANK.x * z, clientY: BLANK.y * z });
            await fireEvent.pointerMove(window, { clientX: BLANK.x * z + 4, clientY: BLANK.y * z });
            expect(marqueeOf(container)).toBeNull();
            await fireEvent.pointerMove(window, { clientX: BLANK.x * z + 5, clientY: BLANK.y * z });
            expect(marqueeOf(container)).not.toBeNull();
            await fireEvent.pointerUp(window, { clientX: BLANK.x * z + 5, clientY: BLANK.y * z });
            await setZoom(container, "100%");
            mockSvgRect(container);
        }
    });

    it("with paper fill (pad > 0) the same marquee selects the same headers at 100% / 125% / 150%", async () => {
        const { container } = await mountSeq(seqModel(), { area: AREA });
        for (const [label, z] of [["100%", 1], ["125%", 1.25], ["150%", 1.5]] as const) {
            if (label !== "100%") {
                await setZoom(container, label);
            }
            mockSvgRect(container);
            const paper = computePaper(SEQ_W, SEQ_H, AREA.w, AREA.h, z);
            expect(paper.padX).toBeGreaterThan(0);
            expect(paper.padY).toBeGreaterThan(0);
            const x0 = (20 + paper.padX) * z;
            const y0 = (20 + paper.padY) * z;
            const x1 = (330 + paper.padX) * z;
            const y1 = (70 + paper.padY) * z;
            await marquee(container, x0, y0, x1, y1);
            await waitFor(() => expect(hintOf(container)).toBe("已选 2 项（框选）· Esc 取消"));
            expect(container.querySelector('.uml-seq-diagram [data-seq-participant="sp-customer"]')?.classList.contains("is-multi")).toBe(true);
            expect(container.querySelector('.uml-seq-diagram [data-seq-participant="sp-order"]')?.classList.contains("is-multi")).toBe(true);
            // the drawn rect is in view coords (pad cancels out)
            await marquee(container, x0, y0, x1, y1, { up: false });
            const r = marqueeOf(container)!;
            expect(Number(r.getAttribute("x"))).toBeCloseTo(20, 5);
            expect(Number(r.getAttribute("y"))).toBeCloseTo(20, 5);
            expect(Number(r.getAttribute("width"))).toBeCloseTo(310, 5);
            expect(Number(r.getAttribute("height"))).toBeCloseTo(50, 5);
            await fireEvent.pointerUp(window, { clientX: x1, clientY: y1 });
        }
    });
});

// ---------------------------------------------------------------------------
// AC-550–AC-562 — message hit priority, row band, drag feedback, undo snapshot
// ---------------------------------------------------------------------------

describe("AC-550 / AC-551 / AC-552 — message hit priority", () => {
    it("pressing the message hit band or label plate selects the message and starts mode msg (no link / part)", async () => {
        const { container, store } = await mountSeq();
        const layout = liveLayout(store);
        for (const selector of ['[data-seq-message="sm-2"] .uml-seq-msg-hit', '[data-seq-label="sm-2"]']) {
            const el = container.querySelector(selector) as Element;
            expect(el, selector).not.toBeNull();
            await fireEvent.pointerDown(el, { button: 0, clientX: 300, clientY: layout.rowY.get("sm-2")! });
            await fireEvent.pointerUp(window, { clientX: 300, clientY: layout.rowY.get("sm-2")! });
            expect(formPill(container), selector).toBe("消息");
            expect((container.querySelector('#uml-form [data-bind="seq.label"]') as HTMLInputElement).value).toBe("reserve(items)");
            expect(rowHlOf(container)?.getAttribute("data-seq-row-hl")).toBe("sm-2");
            expect(queryByTestId(container, "seq-draft-editor")).toBeNull();
        }
        // the message stays selected for every kind (sync / async / reply / self-call)
        for (const id of ["sm-1", "sm-3", "sm-4", "sm-5", "sm-6", "sm-7"]) {
            const el = container.querySelector(`[data-seq-message="${id}"] .uml-seq-msg-hit`) as Element;
            expect(el, id).not.toBeNull();
            await fireEvent.pointerDown(el, { button: 0, clientX: 300, clientY: layout.rowY.get(id)! });
            await fireEvent.pointerUp(window, { clientX: 300, clientY: layout.rowY.get(id)! });
            expect(formPill(container), id).toBe("消息");
        }
    });

    it("a press on a message end close to a lifeline still selects the message (message wins over the 12px lifeline band / header)", async () => {
        const { container, store } = await mountSeq();
        const layout = liveLayout(store);
        // sm-2 starts at x 264 = sp-order lifeline 259 + 5 (inside the 12px band) and ends at 405 near sp-stock 410
        const hit = container.querySelector('[data-seq-message="sm-2"] .uml-seq-msg-hit') as Element;
        await fireEvent.pointerDown(hit, { button: 0, clientX: 264, clientY: layout.rowY.get("sm-2")! });
        await fireEvent.pointerUp(window, { clientX: 264, clientY: layout.rowY.get("sm-2")! });
        expect(formPill(container)).toBe("消息");
        expect((container.querySelector('#uml-form [data-bind="seq.label"]') as HTMLInputElement).value).toBe("reserve(items)");
        expect(queryByTestId(container, "seq-draft-editor")).toBeNull();
    });

    it("the lifeline middle (not on any message geometry) still starts a link draft; the header still reorders columns", async () => {
        const { container, store } = await mountSeq();
        const layout = liveLayout(store);
        // lifeline bottom − 12 is below the last message → link drag
        const hit = container.querySelector('[data-seq-lifeline-hit="sp-order"]') as Element;
        const x = layout.lifelineX[1];
        const y = layout.lifelineBottom - 12;
        await fireEvent.pointerDown(hit, { button: 0, clientX: x, clientY: y });
        await fireEvent.pointerMove(window, { clientX: x - 6, clientY: y + 4 });
        await fireEvent.pointerMove(window, { clientX: layout.lifelineX[3], clientY: layout.rowY.get("sm-2")! + 8 });
        expect(queryByTestId(container, "seq-link-ghost")).not.toBeNull();
        await fireEvent.pointerUp(window, { clientX: layout.lifelineX[3], clientY: layout.rowY.get("sm-2")! + 8 });
        expect(queryByTestId(container, "seq-draft-editor")).not.toBeNull();
        keydown({ key: "Escape" });
        await waitFor(() => expect(queryByTestId(container, "seq-draft-editor")).toBeNull());
        // header press + drag reorders columns (mode part)
        const header = container.querySelector('[data-seq-participant="sp-stock"]') as Element;
        const cx = layout.lifelineX[2];
        const hy = layout.headerY + 10;
        await fireEvent.pointerDown(header, { button: 0, clientX: cx, clientY: hy });
        await fireEvent.pointerMove(window, { clientX: cx - 10, clientY: hy });
        await fireEvent.pointerMove(window, { clientX: layout.lifelineX[0] - 10, clientY: hy });
        expect(queryByTestId(container, "seq-insert-line")).not.toBeNull();
        await fireEvent.pointerUp(window, { clientX: layout.lifelineX[0] - 10, clientY: hy });
        await waitFor(() => expect(toastOf(container)).toContain("已移动生命线"));
    });

    it("the end cap of a selected participant stays first; activation bars (pointer-events none) never take hits", async () => {
        const { container, store } = await mountSeq();
        const layout = liveLayout(store);
        await plainClick(container.querySelector('[data-seq-participant="sp-order"]') as Element, 259, 46);
        await waitFor(() => expect(container.querySelector("[data-seq-lifeline-end]")).not.toBeNull());
        const cap = container.querySelector("[data-seq-lifeline-end] circle") as Element;
        const cx = layout.headerBoxes["sp-order"].cx;
        const cy = layout.lifelineEnd["sp-order"];
        await fireEvent.pointerDown(cap, { button: 0, clientX: cx, clientY: cy });
        await fireEvent.pointerMove(window, { clientX: cx, clientY: cy + 60 });
        await fireEvent.pointerUp(window, { clientX: cx, clientY: cy + 60 });
        await waitFor(() => expect(liveDiagram(store).participants[1].lifelineExt).toBe(60));
        // activation bars have pointer-events none
        const act = container.querySelector(".uml-seq-activation") as Element | null;
        if (act) {
            expect(act.getAttribute("pointer-events")).toBe("none");
        }
    });
});

describe("AC-553 / AC-554 — selected message row band", () => {
    it("selecting a message draws seq-row-hl (x 0, y rowY − 14, content width, 28 high, rx 4, α 0.08, pointer-events none) under the messages", async () => {
        const { container, store } = await mountSeq();
        const layout = liveLayout(store);
        await plainClick(container.querySelector('[data-seq-message="sm-2"]') as Element, 300, layout.rowY.get("sm-2")!);
        await waitFor(() => expect(rowHlOf(container)).not.toBeNull());
        const hl = rowHlOf(container)!;
        expect(hl.getAttribute("class")).toContain("seq-row-hl");
        expect(hl.getAttribute("data-seq-row-hl")).toBe("sm-2");
        expect(hl.getAttribute("x")).toBe("0");
        expect(Number(hl.getAttribute("y"))).toBe(layout.rowY.get("sm-2")! - 14);
        expect(Number(hl.getAttribute("width"))).toBe(layout.width);
        expect(hl.getAttribute("height")).toBe("28");
        expect(hl.getAttribute("rx")).toBe("4");
        expect(hl.getAttribute("fill")).toBe("#2563eb");
        expect(hl.getAttribute("fill-opacity")).toBe("0.08");
        expect(hl.getAttribute("pointer-events")).toBe("none");
        // drawn under the message layer (after the lifelines / activations, before the message groups)
        const svg = seqSvg(container);
        const children = Array.from(svg.children);
        const hlIndex = children.indexOf(hl);
        const msgIndex = children.findIndex((el) => el.getAttribute("data-seq-message") === "sm-2");
        const actIndex = children.findIndex((el) => el.getAttribute("data-seq-activation") !== null);
        const lifeIndex = children.findIndex((el) => el.getAttribute("data-seq-lifeline") !== null);
        expect(hlIndex).toBeGreaterThan(lifeIndex);
        expect(hlIndex).toBeGreaterThan(actIndex);
        expect(hlIndex).toBeLessThan(msgIndex);
    });

    it("the row band disappears on blank click / participant / note / Esc / multi selection; stays aligned under zoom", async () => {
        const { container, store } = await mountSeq();
        const layout = liveLayout(store);
        await plainClick(container.querySelector('[data-seq-message="sm-2"]') as Element, 300, layout.rowY.get("sm-2")!);
        await waitFor(() => expect(rowHlOf(container)).not.toBeNull());
        // another object → no band
        await plainClick(container.querySelector('[data-seq-participant="sp-order"]') as Element, 259, 46);
        await waitFor(() => expect(formPill(container)).toBe("参与者"));
        expect(rowHlOf(container)).toBeNull();
        // note
        await plainClick(container.querySelector('[data-seq-note="sn-1"]') as Element, 450, 200);
        await waitFor(() => expect(formPill(container)).toBe("注释"));
        expect(rowHlOf(container)).toBeNull();
        // message again → band; blank click (<5px release) clears it
        await plainClick(container.querySelector('[data-seq-message="sm-2"]') as Element, 300, layout.rowY.get("sm-2")!);
        await waitFor(() => expect(rowHlOf(container)).not.toBeNull());
        await blankClick(container, BLANK.x, BLANK.y);
        await waitFor(() => expect(rowHlOf(container)).toBeNull());
        // message again → band; Esc clears it
        await plainClick(container.querySelector('[data-seq-message="sm-2"]') as Element, 300, layout.rowY.get("sm-2")!);
        await waitFor(() => expect(rowHlOf(container)).not.toBeNull());
        await fireEvent.keyDown(window, { key: "Escape" });
        await waitFor(() => expect(rowHlOf(container)).toBeNull());
        // message again → band; a marquee multi selection removes it
        await plainClick(container.querySelector('[data-seq-message="sm-2"]') as Element, 300, layout.rowY.get("sm-2")!);
        await waitFor(() => expect(rowHlOf(container)).not.toBeNull());
        await marquee(container, 20, 20, 330, 70);
        await waitFor(() => expect(hintOf(container)).not.toBeNull());
        expect(rowHlOf(container)).toBeNull();
        // message again → band is drawn in view coordinates, so 125% zoom keeps the same view attributes
        await setZoom(container, "125%");
        mockSvgRect(container);
        await plainClick(container.querySelector('[data-seq-message="sm-2"]') as Element, 300, layout.rowY.get("sm-2")!);
        await waitFor(() => expect(rowHlOf(container)).not.toBeNull());
        expect(Number(rowHlOf(container)!.getAttribute("y"))).toBe(layout.rowY.get("sm-2")! - 14);
        expect(Number(rowHlOf(container)!.getAttribute("width"))).toBe(layout.width);
    });
});

describe("AC-555 / AC-556 — dragging a message: preview, target row band, bold insertion line, dots, commit", () => {
    it("dragging a message line reorders rows with an insert row + 3px round dashed line + two dots; hovering back hides the row band", async () => {
        const { container, store } = await mountSeq();
        const layout = liveLayout(store);
        const y0 = layout.rowY.get("sm-2")!;
        const yDrop = layout.rowY.get("sm-4")! + 6;
        const target = container.querySelector('[data-seq-message="sm-2"]') as Element;
        await fireEvent.pointerDown(target, { button: 0, clientX: 300, clientY: y0 });
        await fireEvent.pointerMove(window, { clientX: 300, clientY: y0 + 8 });
        // selected row band is suppressed while dragging; the insert row + line + dots show instead
        await fireEvent.pointerMove(window, { clientX: 300, clientY: yDrop });
        expect(rowHlOf(container)).toBeNull();
        const row = insertRowOf(container);
        expect(row).not.toBeNull();
        const line = insertLineOf(container);
        expect(line).not.toBeNull();
        expect(line!.getAttribute("stroke-width")).toBe("3");
        expect(line!.getAttribute("stroke-dasharray")).toBe("6 3");
        expect(line!.getAttribute("stroke-linecap")).toBe("round");
        expect(line!.getAttribute("pointer-events")).toBe("none");
        // the target row = the dragged message row in the preview layout (it sits between sm-3 and sm-4 now)
        const preview = computeSequenceLayout(
            { ...liveDiagram(store), messages: ["sm-1", "sm-3", "sm-4", "sm-2", "sm-5", "sm-6", "sm-7"].map((id) => liveDiagram(store).messages.find((m) => m.id === id)!) },
            liveModel(store)
        );
        expect(Number(row!.getAttribute("y"))).toBe(preview.rowY.get("sm-2")! - 14);
        expect(Number(row!.getAttribute("width"))).toBe(layout.width);
        expect(row!.getAttribute("height")).toBe("28");
        expect(row!.getAttribute("fill-opacity")).toBe("0.08");
        expect(Number(line!.getAttribute("y1"))).toBe(preview.rowY.get("sm-2")! - 14);
        // two end dots r 4 at x 4 and width − 4
        const dots = Array.from(container.querySelectorAll('[data-testid="seq-insert-line"] ~ circle, .uml-seq-ghost circle'));
        expect(dots).toHaveLength(2);
        expect(dots[0].getAttribute("r")).toBe("4");
        expect(dots[0].getAttribute("cx")).toBe("4");
        expect(dots[1].getAttribute("cx")).toBe(String(layout.width - 4));
        // release commits: one step, toast
        await fireEvent.pointerUp(window, { clientX: 300, clientY: yDrop });
        const ids = liveDiagram(store).messages.map((m) => m.id);
        expect(ids).toEqual(["sm-1", "sm-3", "sm-4", "sm-2", "sm-5", "sm-6", "sm-7"]);
        expect(toastOf(container)).toBe("已移动消息「reserve(items)」");
        expect(queryByTestId(container, "seq-insert-row")).toBeNull();
        expect(queryByTestId(container, "seq-insert-line")).toBeNull();
        // the moved message is still selected → its row band follows the new row
        expect(rowHlOf(container)?.getAttribute("data-seq-row-hl")).toBe("sm-2");
        expect(Number(rowHlOf(container)!.getAttribute("y"))).toBe(liveLayout(store).rowY.get("sm-2")! - 14);
        // exactly one undo step restores the original order
        expect(store.undo()).toBe(true);
        expect(liveDiagram(store).messages.map((m) => m.id)).toEqual(["sm-1", "sm-2", "sm-3", "sm-4", "sm-5", "sm-6", "sm-7"]);
    });

    it("releasing back on the original row writes nothing and shows no toast; Esc / pointercancel / blur cancel without writing", async () => {
        const { container, store } = await mountSeq();
        const layout = liveLayout(store);
        const y0 = layout.rowY.get("sm-2")!;
        const target = container.querySelector('[data-seq-message="sm-2"]') as Element;
        // drag away then back to the original spot
        await fireEvent.pointerDown(target, { button: 0, clientX: 300, clientY: y0 });
        await fireEvent.pointerMove(window, { clientX: 300, clientY: y0 + 8 });
        await fireEvent.pointerMove(window, { clientX: 300, clientY: layout.rowY.get("sm-4")! + 6 });
        await fireEvent.pointerMove(window, { clientX: 300, clientY: y0 });
        await fireEvent.pointerUp(window, { clientX: 300, clientY: y0 });
        expect(store.canUndo()).toBe(false);
        expect(toastOf(container)).toBe("");
        expect(liveDiagram(store).messages.map((m) => m.id)).toEqual(["sm-1", "sm-2", "sm-3", "sm-4", "sm-5", "sm-6", "sm-7"]);
        // Esc
        await fireEvent.pointerDown(target, { button: 0, clientX: 300, clientY: y0 });
        await fireEvent.pointerMove(window, { clientX: 300, clientY: y0 + 8 });
        await fireEvent.pointerMove(window, { clientX: 300, clientY: layout.rowY.get("sm-4")! + 6 });
        expect(insertRowOf(container)).not.toBeNull();
        keydown({ key: "Escape" });
        await waitFor(() => expect(insertLineOf(container)).toBeNull());
        await fireEvent.pointerUp(window, { clientX: 300, clientY: layout.rowY.get("sm-4")! + 6 });
        expect(store.canUndo()).toBe(false);
        expect(toastOf(container)).toBe("");
        // pointercancel
        await fireEvent.pointerDown(target, { button: 0, clientX: 300, clientY: y0 });
        await fireEvent.pointerMove(window, { clientX: 300, clientY: y0 + 8 });
        await fireEvent.pointerMove(window, { clientX: 300, clientY: layout.rowY.get("sm-4")! + 6 });
        await fireEvent.pointerCancel(window);
        expect(insertLineOf(container)).toBeNull();
        expect(liveDiagram(store).messages.map((m) => m.id)).toEqual(["sm-1", "sm-2", "sm-3", "sm-4", "sm-5", "sm-6", "sm-7"]);
        // window blur
        await fireEvent.pointerDown(target, { button: 0, clientX: 300, clientY: y0 });
        await fireEvent.pointerMove(window, { clientX: 300, clientY: y0 + 8 });
        await fireEvent.pointerMove(window, { clientX: 300, clientY: layout.rowY.get("sm-4")! + 6 });
        window.dispatchEvent(new Event("blur"));
        await waitFor(() => expect(insertLineOf(container)).toBeNull());
        await fireEvent.pointerUp(window, { clientX: 300, clientY: layout.rowY.get("sm-4")! + 6 });
        expect(store.canUndo()).toBe(false);
        expect(toastOf(container)).toBe("");
    });

    it("AC-559: with a marquee multi (≥ 2) active, dragging one of its messages still moves only that message; clicking a message collapses the multi", async () => {
        const { container, store } = await mountSeq();
        const layout = liveLayout(store);
        await marquee(container, 80, 70, 310, 150);
        await waitFor(() => expect(hintOf(container)).not.toBeNull());
        expect(hintOf(container)).toBe("已选 2 项（框选）· Esc 取消");
        const target = container.querySelector('[data-seq-message="sm-2"]') as Element;
        const y0 = layout.rowY.get("sm-2")!;
        const yDrop = layout.rowY.get("sm-5")! + 6;
        await fireEvent.pointerDown(target, { button: 0, clientX: 300, clientY: y0 });
        // the plain press collapses the multi and selects the single message
        await waitFor(() => expect(hintOf(container)).toBeNull());
        await fireEvent.pointerMove(window, { clientX: 300, clientY: y0 + 8 });
        await fireEvent.pointerMove(window, { clientX: 300, clientY: yDrop });
        await fireEvent.pointerUp(window, { clientX: 300, clientY: yDrop });
        const ids = liveDiagram(store).messages.map((m) => m.id);
        expect(ids.indexOf("sm-2")).toBeGreaterThan(ids.indexOf("sm-5"));
        // only sm-2 moved; all other messages keep their relative order
        expect(ids.filter((id) => id !== "sm-2")).toEqual(["sm-1", "sm-3", "sm-4", "sm-5", "sm-6", "sm-7"]);
        expect(toastOf(container)).toBe("已移动消息「reserve(items)」");
    });

    it("AC-560: undo / redo restore the message order, the selection and the row band (view snapshot)", async () => {
        const { container, store } = await mountSeq();
        const layout = liveLayout(store);
        const target = container.querySelector('[data-seq-message="sm-2"]') as Element;
        const y0 = layout.rowY.get("sm-2")!;
        const yDrop = layout.rowY.get("sm-4")! + 6;
        await fireEvent.pointerDown(target, { button: 0, clientX: 300, clientY: y0 });
        await fireEvent.pointerMove(window, { clientX: 300, clientY: y0 + 8 });
        await fireEvent.pointerMove(window, { clientX: 300, clientY: yDrop });
        await fireEvent.pointerUp(window, { clientX: 300, clientY: yDrop });
        expect(liveDiagram(store).messages.map((m) => m.id)).toEqual(["sm-1", "sm-3", "sm-4", "sm-2", "sm-5", "sm-6", "sm-7"]);
        expect(rowHlOf(container)?.getAttribute("data-seq-row-hl")).toBe("sm-2");
        // Ctrl+Z → the original order and the pre-drag selection (sm-2 with its row band at the old row)
        const undo = keydown({ key: "z", ctrlKey: true });
        expect(undo.defaultPrevented).toBe(true);
        await waitFor(() => expect(liveDiagram(store).messages.map((m) => m.id)).toEqual(["sm-1", "sm-2", "sm-3", "sm-4", "sm-5", "sm-6", "sm-7"]));
        await waitFor(() => expect(rowHlOf(container)?.getAttribute("data-seq-row-hl")).toBe("sm-2"));
        expect(Number(rowHlOf(container)!.getAttribute("y"))).toBe(layout.rowY.get("sm-2")! - 14);
        // Ctrl+Shift+Z → the new order and its row band
        const redo = keydown({ key: "z", ctrlKey: true, shiftKey: true });
        expect(redo.defaultPrevented).toBe(true);
        await waitFor(() => expect(liveDiagram(store).messages.map((m) => m.id)).toEqual(["sm-1", "sm-3", "sm-4", "sm-2", "sm-5", "sm-6", "sm-7"]));
        await waitFor(() => expect(Number(rowHlOf(container)!.getAttribute("y"))).toBe(liveLayout(store).rowY.get("sm-2")! - 14));
    });
});

// ---------------------------------------------------------------------------
// i18n — §28.9 / AC-558 copy and the sequence hint sentences
// ---------------------------------------------------------------------------

describe("i18n: multiSelectedHintSeq + sequence hints + help v0.13.0 wording (zh / en)", () => {
    it("toast copy and hint sentences exist in both locales; the sequence view uses its own hint", async () => {
        expect(zhMessages.multiSelectedHintSeq).toBe("已选 {n} 项（框选）· Esc 取消");
        expect(String(enMessages.multiSelectedHintSeq)).toContain("{n}");
        expect(String(zhMessages.seqCanvasHint)).toContain("点消息线 / 标签板选中后可上下拖 → 换行（拖动中显示插入线）");
        expect(String(zhMessages.seqCanvasHint)).toContain("空白拖拽框选（Shift 加选）");
        expect(String(zhMessages.seqCanvasHintTitle)).toContain("点消息线（12px 命中带）/ 标签板选中 → 上下拖换行（拖动中目标行高亮 + 加粗插入线）");
        expect(String(enMessages.seqCanvasHint)).toContain("click a message line / label plate to select it, then drag up or down");
        expect(String(enMessages.seqCanvasHint)).toContain("drag blank to marquee-select (Shift to add)");
        expect(String(enMessages.seqCanvasHintTitle)).toContain("click a message line (12px hit band) / label plate to select it");
        expect(String(zhMessages.helpV13S_4)).toContain("点消息线选中后可上下拖换行");
        expect(String(enMessages.helpV13S_4)).toContain("click a message line to select it, then drag it up or down to reorder rows");
        // help copy cleanup (§28.9)
        expect(String(zhMessages.helpV10_1)).toContain("用例图：参与者、用例、系统边界");
        expect(String(enMessages.helpV10_1)).toContain("use case diagram: actor, use case, system boundary");
        expect(String(zhMessages.helpV12S_6)).not.toContain("Shift 多选");
        expect(String(enMessages.helpV12S_6)).not.toContain("Shift multi-select");
        // the sequence view renders the new hint / title verbatim
        const seq = await mountSeq();
        expect(seq.container.querySelector(".uml-cap-hint")?.textContent).toBe(zhMessages.seqCanvasHint);
        expect(seq.container.querySelector(".uml-cap-hint")?.getAttribute("title")).toBe(zhMessages.seqCanvasHintTitle);
    });

    it("English: multi hint and marquee toasts render from the dictionary", async () => {
        const { container } = await mountSeq(seqModel(), { lang: "en_US" });
        await marquee(container, 20, 20, 330, 70);
        await waitFor(() => expect(hintOf(container)).toBe(String(enMessages.multiSelectedHintSeq).replace("{n}", "2")));
        expect(toastOf(container)).toBe(String(enMessages.toastMarqueeSelected).replace("{n}", "2"));
        await marquee(container, 600, 380, 640, 430);
        await waitFor(() => expect(toastOf(container)).toBe(String(enMessages.toastMarqueeEmpty)));
        // the class / use case views keep the old multi hint copy (not the sequence one)
        const cls = await mountPanel({ model: createSampleModel(), debounceMs: 5 });
        await waitFor(() => expect(cls.container.querySelector(".uml-diagram:not(.uml-uc-diagram):not(.uml-seq-diagram)")).not.toBeNull());
        const svg = cls.container.querySelector(".uml-diagram:not(.uml-uc-diagram):not(.uml-seq-diagram)") as SVGSVGElement;
        vi.spyOn(svg, "getBoundingClientRect").mockImplementation(() => ({ left: 0, top: 0, width: 1200, height: 900, right: 1200, bottom: 900, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect);
        await fireEvent.pointerDown(svg, { button: 0, clientX: 40, clientY: 50 });
        await fireEvent.pointerMove(window, { clientX: 200, clientY: 250 });
        await fireEvent.pointerMove(window, { clientX: 300, clientY: 380 });
        await fireEvent.pointerUp(window, { clientX: 300, clientY: 380 });
        await waitFor(() => expect(hintOf(cls.container)).not.toBeNull());
        expect(hintOf(cls.container)).toContain("拖动任一项可整体移动");
        expect(hintOf(cls.container)).not.toContain("框选）");
    });
});
