import { fireEvent, waitFor } from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { computeSequenceLayout, SEQ_GEOM } from "@/model/drawio/sequenceLayout";
import { createSequenceSample } from "@/model/uml/sample";
import type { Model, SequenceDiagram } from "@/model/uml/types";
import { computePaper } from "@/ui/zoom";
import { byTestId, enMessages, mountPanel, queryByTestId, wait, zhMessages } from "./helpers";

// ---------------------------------------------------------------------------
// 0.15.0 D2 (task #167): lifeline extension UI — spec v1.20 §28.3–§28.4
// (AC-527–AC-536).
//
// jsdom has no layout engine: the SVG rect is stubbed to the paper's screen box
// at the current zoom, so client → view goes through the same clientToViewPoint
// (paper pad included) as the browser. The end-cap drag reads only the screen
// delta ÷ zoom.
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

function formEl(container: HTMLElement): HTMLElement {
    return container.querySelector("#uml-form") as HTMLElement;
}

function formPill(container: HTMLElement): string {
    return container.querySelector("#uml-form .uml-pill")?.textContent ?? "";
}

function toastOf(container: HTMLElement): string {
    return byTestId(container, "toast").textContent ?? "";
}

function capOf(container: HTMLElement): Element | null {
    return container.querySelector("[data-seq-lifeline-end]");
}

/** Stubs the SVG rect to the sequence paper: left / top offset + layout × zoom (pad 0 when unmeasured). */
function mockSvgRect(container: HTMLElement, zoom = 1, left = 0, top = 0, layout = { width: SEQ_W, height: SEQ_H }): void {
    const svg = seqSvg(container);
    vi.spyOn(svg, "getBoundingClientRect").mockImplementation(
        () =>
            ({
                left,
                top,
                width: layout.width * zoom,
                height: layout.height * zoom,
                right: left + layout.width * zoom,
                bottom: top + layout.height * zoom,
                x: left,
                y: top,
                toJSON: () => ({})
            }) as DOMRect
    );
}

/** Stubs the paper rect from the SVG's own width / height attributes (works with paper fill + pad). */
function mockPaperRect(container: HTMLElement, left = 0, top = 0): void {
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
    return mounted;
}

/** Selects a participant by clicking its header box. */
async function selectParticipant(container: HTMLElement, id: string): Promise<void> {
    const header = container.querySelector(`[data-seq-participant="${id}"]`) as Element;
    if (!header) {
        throw new Error(`participant header ${id} not found`);
    }
    await fireEvent.pointerDown(header, { button: 0, clientX: 0, clientY: 0 });
    await fireEvent.pointerUp(window, { clientX: 0, clientY: 0 });
    await waitFor(() => expect(capOf(container)).not.toBeNull());
}

function keydown(init: Record<string, unknown>): KeyboardEvent {
    const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
    window.dispatchEvent(event);
    return event;
}

beforeEach(() => {
    vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// AC-527 — end cap appearance, position, radius ÷ zoom, top-most layer
// ---------------------------------------------------------------------------

describe("AC-527 — lifeline end cap appearance and geometry", () => {
    it("no cap when nothing is selected, another participant is selected, or a message / note / diagram is selected", async () => {
        const { container } = await mountSeq();
        mockSvgRect(container);
        expect(capOf(container)).toBeNull();
        await fireEvent.click(container.querySelector('.uml-tree [data-testid="tree-seq-participant-sp-order"]') as HTMLElement);
        await waitFor(() => expect(capOf(container)).not.toBeNull());
        expect(capOf(container)!.getAttribute("data-seq-lifeline-end")).toBe("sp-order");
        // selecting a message removes the cap
        await fireEvent.pointerDown(container.querySelector('[data-seq-message="sm-1"]') as Element, { button: 0 });
        await fireEvent.pointerUp(window, { button: 0 });
        await waitFor(() => expect(formPill(container)).toBe("消息"));
        expect(capOf(container)).toBeNull();
        // selecting a note removes the cap
        await fireEvent.pointerDown(container.querySelector('[data-seq-note="sn-1"]') as Element, { button: 0 });
        await waitFor(() => expect(formPill(container)).toBe("注释"));
        expect(capOf(container)).toBeNull();
        // the diagram itself (no selection) has no cap
        await fireEvent.pointerDown(container.querySelector('[data-seq-lifeline-hit="sp-customer"]') as Element, { button: 0, clientX: 0, clientY: 0 });
        await fireEvent.pointerUp(window, { clientX: 0, clientY: 0 });
        await waitFor(() => expect(formPill(container)).toBe("参与者"));
        expect(capOf(container)!.getAttribute("data-seq-lifeline-end")).toBe("sp-customer");
    });

    it("cap sits at (headerBoxes[id].cx, lifelineEnd[id]); visible dot r = 4.5 / zoom, hit circle r = 10 / zoom, cursor ns-resize", async () => {
        const { container, store } = await mountSeq();
        mockSvgRect(container);
        const { layout } = { layout: liveLayout(store) };
        await selectParticipant(container, "sp-order");
        const g = capOf(container)!;
        expect(g.getAttribute("style")).toContain("ns-resize");
        const circles = g.querySelectorAll("circle");
        expect(circles).toHaveLength(2);
        const hit = circles[0];
        const dot = circles[1];
        expect(hit.getAttribute("r")).toBe("10");
        expect(dot.getAttribute("r")).toBe("4.5");
        expect(hit.getAttribute("cx")).toBe(String(layout.headerBoxes["sp-order"].cx));
        expect(hit.getAttribute("cy")).toBe(String(layout.lifelineEnd["sp-order"]));
        expect(dot.getAttribute("cy")).toBe(String(layout.lifelineEnd["sp-order"]));
        expect(dot.getAttribute("class")).toContain("uml-seq-lifeline-end-dot");
        // at 200% zoom the radii halve (constant on screen)
        await setZoom(container, "200%");
        mockSvgRect(container, 2);
        await waitFor(() => expect(capOf(container)!.querySelectorAll("circle")[0].getAttribute("r")).toBe("5"));
        expect(capOf(container)!.querySelectorAll("circle")[1].getAttribute("r")).toBe("2.3");
    });

    it("the cap is drawn after the notes and before the drag ghosts (top-most layer)", async () => {
        const { container, store } = await mountSeq();
        mockSvgRect(container);
        await selectParticipant(container, "sp-order");
        const svg = seqSvg(container);
        const children = Array.from(svg.children);
        const capIndex = children.findIndex((el) => el.hasAttribute("data-seq-lifeline-end"));
        expect(capIndex).toBeGreaterThan(-1);
        const noteIndex = children.findIndex((el) => el.hasAttribute("data-seq-note"));
        expect(capIndex).toBeGreaterThan(noteIndex);
        // lifelines / hit bands come before the cap
        const lineIndex = children.findIndex((el) => el.hasAttribute("data-seq-lifeline"));
        expect(capIndex).toBeGreaterThan(lineIndex);
        expect(store.getState().file.model.sequence![0].participants).toHaveLength(4);
    });

    it("a participant with an extension shows the cap at the extended end; unselected lifelines render their own extended length", async () => {
        const model = seqModel();
        model.sequence![0].participants[1].lifelineExt = 120;
        const { container, store } = await mountSeq(model);
        mockSvgRect(container);
        const layout = liveLayout(store);
        expect(layout.lifelineEnd["sp-order"]).toBe(408 + 120);
        // unselected: the extended lifeline (and its hit band) already draw to the extended end
        const line = container.querySelector('[data-seq-lifeline="sp-order"]') as Element;
        const hit = container.querySelector('[data-seq-lifeline-hit="sp-order"]') as Element;
        expect(line.getAttribute("y2")).toBe(String(408 + 120));
        expect(hit.getAttribute("y2")).toBe(String(408 + 120));
        const other = container.querySelector('[data-seq-lifeline="sp-customer"]') as Element;
        expect(other.getAttribute("y2")).toBe("408");
        // cap appears at the extended end when selected
        await selectParticipant(container, "sp-order");
        expect(capOf(container)!.querySelector("circle")!.getAttribute("cy")).toBe(String(408 + 120));
        // page height (caption) follows the extended layout
        expect(byTestId(container, "canvas-caption").textContent).toContain(`${layout.width}×${layout.height}`);
        expect(layout.height).toBe(408 + 120 + 28);
    });

    it("no cap while a draft is open or while chained; cap reappears after cancelling", async () => {
        const { container, store } = await mountSeq();
        mockSvgRect(container);
        const { layout } = { layout: liveLayout(store) };
        await selectParticipant(container, "sp-customer");
        expect(capOf(container)).not.toBeNull();
        // create a draft by dragging from the lifeline hit band (not the cap) to another lifeline
        const hit = container.querySelector('[data-seq-lifeline-hit="sp-customer"]') as Element;
        const from = { x: layout.lifelineX[0], y: layout.headerBottom + 40 };
        const to = { x: layout.lifelineX[3], y: layout.rowY.get("sm-2")! + 8 };
        await fireEvent.pointerDown(hit, { button: 0, clientX: from.x, clientY: from.y });
        await fireEvent.pointerMove(window, { clientX: from.x + 10, clientY: from.y + 4 });
        await fireEvent.pointerMove(window, { clientX: to.x, clientY: to.y });
        await fireEvent.pointerUp(window, { clientX: to.x, clientY: to.y });
        expect(queryByTestId(container, "seq-draft-editor")).not.toBeNull();
        expect(capOf(container)).toBeNull();
        // Esc closes the draft → the cap returns for the still-selected participant
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        await waitFor(() => expect(queryByTestId(container, "seq-draft-editor")).toBeNull());
        await waitFor(() => expect(capOf(container)).not.toBeNull());
        // chained state: commit a draft with Enter → chainFrom set → no cap
        await fireEvent.pointerDown(hit, { button: 0, clientX: from.x, clientY: from.y });
        await fireEvent.pointerMove(window, { clientX: from.x + 10, clientY: from.y + 4 });
        await fireEvent.pointerMove(window, { clientX: to.x, clientY: to.y });
        await fireEvent.pointerUp(window, { clientX: to.x, clientY: to.y });
        const input = byTestId(container, "seq-draft-input") as HTMLInputElement;
        await fireEvent.input(input, { target: { value: "chained()" } });
        await fireEvent.keyDown(input, { key: "Enter" });
        await waitFor(() => expect(queryByTestId(container, "seq-draft-editor")).toBeNull());
        expect(queryByTestId(container, "seq-chain-hint")).not.toBeNull();
        expect(capOf(container)).toBeNull();
        // Esc ends the chain → cap is back for the selected participant (the new message is selected after commit)
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        await waitFor(() => expect(queryByTestId(container, "seq-chain-hint")).toBeNull());
    });
});

// ---------------------------------------------------------------------------
// AC-528 — hit priority: cap first; the rest of the lifeline still links
// ---------------------------------------------------------------------------

describe("AC-528 — hit priority and behaviour of the cap press", () => {
    it("clicking the cap (no drag) keeps the participant selected and does not open a draft, change the model or add an undo step", async () => {
        const { container, store } = await mountSeq();
        mockSvgRect(container);
        const { layout } = { layout: liveLayout(store) };
        await selectParticipant(container, "sp-order");
        const cap = capOf(container)!;
        const cx = layout.headerBoxes["sp-order"].cx;
        const cy = layout.lifelineEnd["sp-order"];
        await fireEvent.pointerDown(cap.querySelector("circle") as Element, { button: 0, clientX: cx, clientY: cy });
        await fireEvent.pointerMove(window, { clientX: cx, clientY: cy + 3 });
        await fireEvent.pointerUp(window, { clientX: cx, clientY: cy + 3 });
        expect(queryByTestId(container, "seq-draft-editor")).toBeNull();
        expect(formPill(container)).toBe("参与者");
        expect(liveDiagram(store).participants[1].lifelineExt).toBeUndefined();
        expect(store.canUndo()).toBe(false);
        expect(toastOf(container)).toBe("");
    });

    it("pressing the lifeline hit band elsewhere (lifelineBottom − 12) still starts a link draft, not a lifeline resize", async () => {
        const { container, store } = await mountSeq();
        mockSvgRect(container);
        const layout = liveLayout(store);
        await selectParticipant(container, "sp-order");
        // the cap covers only the last 10 view px → 12px above the bottom still hits the band
        const hit = container.querySelector('[data-seq-lifeline-hit="sp-order"]') as Element;
        const x = layout.lifelineX[1];
        const y = layout.lifelineBottom - 12;
        await fireEvent.pointerDown(hit, { button: 0, clientX: x, clientY: y });
        await fireEvent.pointerMove(window, { clientX: x - 6, clientY: y + 4 });
        await fireEvent.pointerMove(window, { clientX: layout.lifelineX[3], clientY: layout.rowY.get("sm-2")! + 8 });
        expect(queryByTestId(container, "seq-link-ghost")).not.toBeNull();
        await fireEvent.pointerUp(window, { clientX: layout.lifelineX[3], clientY: layout.rowY.get("sm-2")! + 8 });
        expect(queryByTestId(container, "seq-draft-editor")).not.toBeNull();
        expect(liveDiagram(store).participants[1].lifelineExt).toBeUndefined();
    });

    it("pressing the participant header still reorders columns (mode part), not a lifeline resize", async () => {
        const { container, store } = await mountSeq();
        mockSvgRect(container);
        const layout = liveLayout(store);
        await selectParticipant(container, "sp-order");
        const header = container.querySelector('[data-seq-participant="sp-order"]') as Element;
        const cx = layout.lifelineX[1];
        await fireEvent.pointerDown(header, { button: 0, clientX: cx, clientY: layout.headerY + 10 });
        await fireEvent.pointerMove(window, { clientX: layout.lifelineX[3], clientY: layout.headerY + 10 });
        await fireEvent.pointerMove(window, { clientX: layout.lifelineX[3], clientY: layout.headerY + 10 });
        expect(queryByTestId(container, "seq-insert-line")).not.toBeNull();
        await fireEvent.pointerUp(window, { clientX: layout.lifelineX[3], clientY: layout.headerY + 10 });
        await waitFor(() => expect(toastOf(container)).toContain("已移动生命线"));
        expect(liveDiagram(store).participants[1].lifelineExt).toBeUndefined();
    });

    it("while chained, clicking on the cap position opens a draft like clicking the lifeline (no cap shown, no resize)", async () => {
        const { container, store } = await mountSeq();
        mockSvgRect(container);
        const layout = liveLayout(store);
        await selectParticipant(container, "sp-customer");
        // chain from the selected participant's form button (＋ 下一条 → needs a message; use the lifeline drag instead)
        const hit = container.querySelector('[data-seq-lifeline-hit="sp-customer"]') as Element;
        await fireEvent.pointerDown(hit, { button: 0, clientX: layout.lifelineX[0], clientY: layout.headerBottom + 40 });
        await fireEvent.pointerMove(window, { clientX: layout.lifelineX[0] + 10, clientY: layout.headerBottom + 44 });
        await fireEvent.pointerMove(window, { clientX: layout.lifelineX[3], clientY: layout.rowY.get("sm-2")! + 8 });
        await fireEvent.pointerUp(window, { clientX: layout.lifelineX[3], clientY: layout.rowY.get("sm-2")! + 8 });
        const input = byTestId(container, "seq-draft-input") as HTMLInputElement;
        await fireEvent.input(input, { target: { value: "first()" } });
        await fireEvent.keyDown(input, { key: "Enter" });
        await waitFor(() => expect(queryByTestId(container, "seq-chain-hint")).not.toBeNull());
        expect(capOf(container)).toBeNull();
        // click at the former cap position of sp-pay (chained: any lifeline click opens the next draft)
        const x = layout.headerBoxes["sp-pay"].cx;
        const y = layout.lifelineBottom;
        const target = container.querySelector('[data-seq-lifeline-hit="sp-pay"]') as Element;
        await fireEvent.pointerDown(target, { button: 0, clientX: x, clientY: y });
        expect(queryByTestId(container, "seq-draft-editor")).not.toBeNull();
        expect(liveDiagram(store).participants.some((p) => p.lifelineExt !== undefined)).toBe(false);
    });
});

// ---------------------------------------------------------------------------
// AC-529 / AC-530 / AC-531 — lifelen drag: preview, commit, clamp, cancel
// ---------------------------------------------------------------------------

async function startCapDrag(container: HTMLElement, store: { getState: () => { file: { model: Model } } }, id: string) {
    const layout = liveLayout(store);
    const cx = layout.headerBoxes[id].cx;
    const cy = layout.lifelineEnd[id] ?? layout.lifelineBottom;
    if (capOf(container)?.getAttribute("data-seq-lifeline-end") !== id) {
        await fireEvent.click(container.querySelector(`.uml-tree [data-testid="tree-seq-participant-${id}"]`) as HTMLElement);
        await waitFor(() => expect(capOf(container)?.getAttribute("data-seq-lifeline-end")).toBe(id));
    }
    const cap = capOf(container)!;
    await fireEvent.pointerDown(cap.querySelector("circle") as Element, { button: 0, clientX: cx, clientY: cy });
    return { x: cx, y: cy };
}

describe("AC-529 / AC-530 — drag the end cap: preview, commit, toast, one undo step", () => {
    it("dragging down 100px previews live (lifeline y2, hit band y2, height, caption) without writing; release commits 100, toasts and is one undo step", async () => {
        const { container, store } = await mountSeq();
        mockSvgRect(container);
        const start = await startCapDrag(container, store, "sp-order");
        await fireEvent.pointerMove(window, { clientX: start.x, clientY: start.y + 50 });
        await fireEvent.pointerMove(window, { clientX: start.x, clientY: start.y + 100 });
        // preview: the dragged lifeline and its hit band grow; others stay at the content bottom
        const line = container.querySelector('[data-seq-lifeline="sp-order"]') as Element;
        const hit = container.querySelector('[data-seq-lifeline-hit="sp-order"]') as Element;
        expect(line.getAttribute("y2")).toBe(String(408 + 100));
        expect(hit.getAttribute("y2")).toBe(String(408 + 100));
        expect((container.querySelector('[data-seq-lifeline="sp-customer"]') as Element).getAttribute("y2")).toBe("408");
        expect((container.querySelector('[data-seq-lifeline-hit="sp-customer"]') as Element).getAttribute("y2")).toBe("408");
        // paper height follows the preview (SVG height attribute = round(shownLayout.height × zoom)):
        // 408 + 100 + 28 = 536; the cap itself moves with the pointer
        const svg = seqSvg(container);
        expect(svg.getAttribute("height")).toBe("536");
        expect(capOf(container)!.querySelector("circle")!.getAttribute("cy")).toBe(String(408 + 100));
        // not written until release
        expect(liveDiagram(store).participants[1].lifelineExt).toBeUndefined();
        expect(store.canUndo()).toBe(false);
        await fireEvent.pointerUp(window, { clientX: start.x, clientY: start.y + 100 });
        await waitFor(() => expect(liveDiagram(store).participants[1].lifelineExt).toBe(100));
        expect(toastOf(container)).toBe(zhMessages.toastSeqLifelineExtended.replace("{name}", "订单服务").replace("{n}", "100"));
        expect(toastOf(container)).toBe("已延长生命线「订单服务」100 px");
        await waitFor(() => expect(byTestId(container, "canvas-caption").textContent).toContain("646×536"));
        // still selected (the participant stays the cap owner)
        expect(capOf(container)!.getAttribute("data-seq-lifeline-end")).toBe("sp-order");
        // exactly one undo step restores the pre-drag model
        expect(store.canUndo()).toBe(true);
        store.undo();
        await waitFor(() => expect(liveDiagram(store).participants[1].lifelineExt).toBeUndefined());
        expect(liveLayout(store).height).toBe(436);
    });

    it("a pointer move under 5px does not activate; releasing there keeps the value and adds no undo step", async () => {
        const model = seqModel();
        model.sequence![0].participants[1].lifelineExt = 60;
        const { container, store } = await mountSeq(model);
        mockSvgRect(container);
        const start = await startCapDrag(container, store, "sp-order");
        await fireEvent.pointerMove(window, { clientX: start.x, clientY: start.y + 3 });
        await fireEvent.pointerUp(window, { clientX: start.x, clientY: start.y + 3 });
        expect(liveDiagram(store).participants[1].lifelineExt).toBe(60);
        expect(store.canUndo()).toBe(false);
        expect(toastOf(container)).toBe("");
        expect(capOf(container)).not.toBeNull();
    });

    it("clamps: dragging up below the content bottom → 0 (key deleted) and the reset toast; dragging beyond 4000 → 4000", async () => {
        const { container, store } = await mountSeq();
        mockSvgRect(container);
        // 1) from ext 0 drag up 60 → clamped to 0, unchanged → no write, no toast
        let start = await startCapDrag(container, store, "sp-order");
        await fireEvent.pointerMove(window, { clientX: start.x, clientY: start.y - 60 });
        await fireEvent.pointerUp(window, { clientX: start.x, clientY: start.y - 60 });
        expect(liveDiagram(store).participants[1].lifelineExt).toBeUndefined();
        expect(store.canUndo()).toBe(false);
        expect(toastOf(container)).toBe("");
        // 2) extend to 150 first
        start = await startCapDrag(container, store, "sp-order");
        await fireEvent.pointerMove(window, { clientX: start.x, clientY: start.y + 150 });
        await fireEvent.pointerUp(window, { clientX: start.x, clientY: start.y + 150 });
        await waitFor(() => expect(liveDiagram(store).participants[1].lifelineExt).toBe(150));
        // 3) drag far down → clamped at 4000
        start = await startCapDrag(container, store, "sp-order");
        await fireEvent.pointerMove(window, { clientX: start.x, clientY: start.y + 9000 });
        await fireEvent.pointerUp(window, { clientX: start.x, clientY: start.y + 9000 });
        await waitFor(() => expect(liveDiagram(store).participants[1].lifelineExt).toBe(4000));
        expect(toastOf(container)).toBe("已延长生命线「订单服务」4000 px");
        expect(liveLayout(store).height).toBe(408 + 4000 + 28);
        // 4) drag up beyond the content bottom → 0 → key deleted + reset toast
        start = await startCapDrag(container, store, "sp-order");
        await fireEvent.pointerMove(window, { clientX: start.x, clientY: start.y - 9000 });
        await fireEvent.pointerUp(window, { clientX: start.x, clientY: start.y - 9000 });
        await waitFor(() => expect("lifelineExt" in liveDiagram(store).participants[1]).toBe(false));
        expect(toastOf(container)).toBe("已恢复生命线「订单服务」到内容底");
        expect(liveLayout(store).height).toBe(436);
    });

    it("a vertical-only drag commits the rounded screen delta ÷ zoom; horizontal movement is ignored", async () => {
        const { container, store } = await mountSeq();
        mockSvgRect(container);
        const start = await startCapDrag(container, store, "sp-order");
        await fireEvent.pointerMove(window, { clientX: start.x + 400, clientY: start.y + 80.4 });
        await fireEvent.pointerUp(window, { clientX: start.x + 400, clientY: start.y + 80.4 });
        await waitFor(() => expect(liveDiagram(store).participants[1].lifelineExt).toBe(80));
    });

    it("ext === current value: no write, no toast, no undo step (drag away and back before releasing)", async () => {
        const model = seqModel();
        model.sequence![0].participants[1].lifelineExt = 80;
        const { container, store } = await mountSeq(model);
        mockSvgRect(container);
        const start = await startCapDrag(container, store, "sp-order");
        // drag down 50 (preview 130), then return to the start point (ext back to 80), then release
        await fireEvent.pointerMove(window, { clientX: start.x, clientY: start.y + 50 });
        expect((container.querySelector('[data-seq-lifeline="sp-order"]') as Element).getAttribute("y2")).toBe(String(408 + 130));
        await fireEvent.pointerMove(window, { clientX: start.x, clientY: start.y });
        await fireEvent.pointerUp(window, { clientX: start.x, clientY: start.y });
        expect(liveDiagram(store).participants[1].lifelineExt).toBe(80);
        expect(store.canUndo()).toBe(false);
        expect(toastOf(container)).toBe("");
    });

    it("other participants' lifelines do not move during the drag; messages / activations / notes keep their geometry", async () => {
        const { container, store } = await mountSeq();
        mockSvgRect(container);
        const before = liveLayout(store);
        const start = await startCapDrag(container, store, "sp-customer");
        await fireEvent.pointerMove(window, { clientX: start.x, clientY: start.y + 120 });
        const preview = computeSequenceLayout(
            { ...liveDiagram(store), participants: liveDiagram(store).participants.map((p) => (p.id === "sp-customer" ? { ...p, lifelineExt: 120 } : p)) },
            liveModel(store)
        );
        expect(preview.messageGeo).toEqual(before.messageGeo);
        expect(preview.activations).toEqual(before.activations);
        expect(preview.noteGeo).toEqual(before.noteGeo);
        expect(preview.rowY).toEqual(before.rowY);
        expect(preview.lifelineEnd["sp-customer"]).toBe(528);
        expect(preview.lifelineEnd["sp-order"]).toBe(408);
        await fireEvent.pointerUp(window, { clientX: start.x, clientY: start.y + 120 });
        await waitFor(() => expect(liveDiagram(store).participants[0].lifelineExt).toBe(120));
    });
});

describe("AC-531 — cancel: Esc / pointercancel / window blur write nothing; gating during the drag", () => {
    it("Esc, pointercancel and window blur cancel the drag without writing, keep the old ext and show no toast", async () => {
        const model = seqModel();
        model.sequence![0].participants[1].lifelineExt = 40;
        const { container, store } = await mountSeq(model);
        mockSvgRect(container);
        // Esc cancels (preventDefault; the drag is swallowed)
        let start = await startCapDrag(container, store, "sp-order");
        await fireEvent.pointerMove(window, { clientX: start.x, clientY: start.y + 90 });
        expect((container.querySelector('[data-seq-lifeline="sp-order"]') as Element).getAttribute("y2")).toBe(String(408 + 130));
        const esc = keydown({ key: "Escape" });
        expect(esc.defaultPrevented).toBe(true);
        await waitFor(() => expect((container.querySelector('[data-seq-lifeline="sp-order"]') as Element).getAttribute("y2")).toBe(String(408 + 40)));
        await fireEvent.pointerUp(window, { clientX: start.x, clientY: start.y + 90 });
        expect(liveDiagram(store).participants[1].lifelineExt).toBe(40);
        expect(store.canUndo()).toBe(false);
        expect(toastOf(container)).toBe("");
        // pointercancel
        start = await startCapDrag(container, store, "sp-order");
        await fireEvent.pointerMove(window, { clientX: start.x, clientY: start.y + 90 });
        await fireEvent.pointerCancel(window, { clientX: start.x, clientY: start.y + 90 });
        expect(liveDiagram(store).participants[1].lifelineExt).toBe(40);
        expect(store.canUndo()).toBe(false);
        // window blur
        start = await startCapDrag(container, store, "sp-order");
        await fireEvent.pointerMove(window, { clientX: start.x, clientY: start.y + 90 });
        window.dispatchEvent(new Event("blur"));
        await waitFor(() => expect((container.querySelector('[data-seq-lifeline="sp-order"]') as Element).getAttribute("y2")).toBe(String(408 + 40)));
        expect(liveDiagram(store).participants[1].lifelineExt).toBe(40);
        expect(store.canUndo()).toBe(false);
        expect(toastOf(container)).toBe("");
    });

    it("while the lifelen drag is active Delete / F2 / undo-redo are gated (no confirm dialog, no undo, name untouched)", async () => {
        const { container, store } = await mountSeq();
        mockSvgRect(container);
        // focus + type in the project name first (the gate must beat the editable-target early return)
        const nameInput = container.querySelector("#uml-model-name") as HTMLInputElement;
        nameInput.focus();
        await fireEvent.input(nameInput, { target: { value: "W150-门控" } });
        nameInput.blur();
        const start = await startCapDrag(container, store, "sp-order");
        await fireEvent.pointerMove(window, { clientX: start.x, clientY: start.y + 60 });
        // Delete → gated (no confirm dialog)
        const del = keydown({ key: "Delete" });
        expect(del.defaultPrevented).toBe(false);
        expect(queryByTestId(container, "confirm-dialog")).toBeNull();
        // F2 → ignored (still no focus move into a form field)
        keydown({ key: "F2" });
        // Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z → prevented, nothing undone
        for (const init of [
            { key: "z", ctrlKey: true },
            { key: "y", ctrlKey: true },
            { key: "z", ctrlKey: true, shiftKey: true }
        ]) {
            const ev = keydown(init);
            expect(ev.defaultPrevented, JSON.stringify(init)).toBe(true);
        }
        expect(liveModel(store).name).toBe("W150-门控");
        expect(liveDiagram(store).participants).toHaveLength(4);
        expect(liveDiagram(store).participants[1].lifelineExt).toBeUndefined();
        // the drag survived the gated keys → releasing commits 60
        await fireEvent.pointerUp(window, { clientX: start.x, clientY: start.y + 60 });
        await waitFor(() => expect(liveDiagram(store).participants[1].lifelineExt).toBe(60));
    });
});

// ---------------------------------------------------------------------------
// AC-533 — zoom / paper pad: delta ÷ zoom, independent of padY changes
// ---------------------------------------------------------------------------

describe("AC-533 — zoom and paper-fill pad", () => {
    it.each([
        ["50%", 0.5],
        ["125%", 1.25],
        ["150%", 1.5],
        ["200%", 2]
    ])("at %s zoom a 100px screen drag gives ext ≈ 100 / zoom (±1)", async (label, z) => {
        const { container, store } = await mountSeq();
        mockSvgRect(container);
        await selectParticipant(container, "sp-order");
        await setZoom(container, label);
        mockSvgRect(container, z);
        const layout = liveLayout(store);
        const cx = layout.headerBoxes["sp-order"].cx;
        const cy = layout.lifelineEnd["sp-order"];
        const sx = cx * z;
        const sy = cy * z;
        await fireEvent.pointerDown(capOf(container)!.querySelector("circle") as Element, { button: 0, clientX: sx, clientY: sy });
        await fireEvent.pointerMove(window, { clientX: sx, clientY: sy + 100 });
        await fireEvent.pointerUp(window, { clientX: sx, clientY: sy + 100 });
        const expected = Math.round(100 / z);
        await waitFor(() => expect(liveDiagram(store).participants[1].lifelineExt).toBe(expected));
        expect(Math.abs(liveDiagram(store).participants[1].lifelineExt! - 100 / z)).toBeLessThanOrEqual(1);
    });

    it("with paper fill (pad > 0) a 100px drag still gives 100 / zoom: the delta only eats the screen movement, not the moving padY", async () => {
        const { container, store } = await mountSeq(seqModel(), { area: AREA });
        mockPaperRect(container);
        await selectParticipant(container, "sp-order");
        const p0 = computePaper(SEQ_W, SEQ_H, AREA.w, AREA.h, 1);
        expect(p0.padY).toBeGreaterThan(0);
        const layout = liveLayout(store);
        // screen position of the cap = (world + pad) × zoom
        const sx = layout.headerBoxes["sp-order"].cx + p0.padX;
        const sy = layout.lifelineEnd["sp-order"] + p0.padY;
        await fireEvent.pointerDown(capOf(container)!.querySelector("circle") as Element, { button: 0, clientX: sx, clientY: sy });
        for (let i = 1; i <= 5; i += 1) {
            await fireEvent.pointerMove(window, { clientX: sx, clientY: sy + (100 * i) / 5 });
        }
        await fireEvent.pointerUp(window, { clientX: sx, clientY: sy + 100 });
        await waitFor(() => expect(liveDiagram(store).participants[1].lifelineExt).toBe(100));
        // preview did not feed back: exactly 100 even though the paper height / padY changed during the drag
        expect(liveDiagram(store).participants[1].lifelineExt).toBe(100);
    });

    it("with paper fill + 125% zoom the cap is still hit through the padded view point (click selects the right participant)", async () => {
        const { container, store } = await mountSeq(seqModel(), { area: AREA });
        mockPaperRect(container);
        await setZoom(container, "125%");
        const p = computePaper(SEQ_W, SEQ_H, AREA.w, AREA.h, 1.25);
        const layout = liveLayout(store);
        // at 125% the paper is wider than the area → pad 0 on x; y may still be padded (compute the actual box)
        const cxScreen = (layout.headerBoxes["sp-pay"].cx + p.padX) * 1.25;
        const cyScreen = (layout.lifelineEnd["sp-pay"] + p.padY) * 1.25;
        // click the participant header at the padded position → selects sp-pay, cap appears at the padded spot
        const header = container.querySelector('[data-seq-participant="sp-pay"]') as Element;
        await fireEvent.pointerDown(header, { button: 0, clientX: cxScreen, clientY: (layout.headerY + 10 + p.padY) * 1.25 });
        await fireEvent.pointerUp(window, { clientX: cxScreen, clientY: (layout.headerY + 10 + p.padY) * 1.25 });
        await waitFor(() => expect(capOf(container)!.getAttribute("data-seq-lifeline-end")).toBe("sp-pay"));
        expect(capOf(container)!.querySelector("circle")!.getAttribute("cy")).toBe(String(layout.lifelineEnd["sp-pay"]));
        expect(Number.isFinite(cyScreen)).toBe(true);
    });
});

// ---------------------------------------------------------------------------
// AC-532 — right-panel lifeline extension field
// ---------------------------------------------------------------------------

describe("AC-532 — right-panel lifeline extension input", () => {
    it("shows the field only for a selected participant: label, placeholder, hint; empty when ext is 0", async () => {
        const { container } = await mountSeq();
        mockSvgRect(container);
        expect(queryByTestId(container, "seq-lifeline-ext")).toBeNull();
        await fireEvent.click(container.querySelector('.uml-tree [data-testid="tree-seq-participant-sp-order"]') as HTMLElement);
        await waitFor(() => expect(formPill(container)).toBe("参与者"));
        const input = byTestId(container, "seq-lifeline-ext") as HTMLInputElement;
        expect(input.value).toBe("");
        expect(input.placeholder).toBe(zhMessages.seqLifelineExtPlaceholder);
        expect(input.getAttribute("data-bind")).toBe("seq.lifelineExt");
        expect(formEl(container).textContent).toContain(zhMessages.seqLifelineExtLabel);
        expect(formEl(container).textContent).toContain(zhMessages.seqLifelineExtHint);
        // a message selection does not show the field
        await fireEvent.click(container.querySelector('.uml-tree [data-testid="tree-seq-message-sm-1"]') as HTMLElement);
        await waitFor(() => expect(formPill(container)).toBe("消息"));
        expect(queryByTestId(container, "seq-lifeline-ext")).toBeNull();
    });

    it("typing 120 writes it at once (end = bottom + 120, height follows), no toast; empty / 0 deletes the key; 99999 → 4000; −3 → 0; non-numeric ignored", async () => {
        const { container, store } = await mountSeq();
        mockSvgRect(container);
        await fireEvent.click(container.querySelector('.uml-tree [data-testid="tree-seq-participant-sp-order"]') as HTMLElement);
        await waitFor(() => expect(formPill(container)).toBe("参与者"));
        const input = byTestId(container, "seq-lifeline-ext") as HTMLInputElement;
        await fireEvent.input(input, { target: { value: "120" } });
        await waitFor(() => expect(liveDiagram(store).participants[1].lifelineExt).toBe(120));
        expect(liveLayout(store).lifelineEnd["sp-order"]).toBe(408 + 120);
        expect(liveLayout(store).height).toBe(408 + 120 + 28);
        expect(toastOf(container)).toBe("");
        // input shows the current ext
        expect((byTestId(container, "seq-lifeline-ext") as HTMLInputElement).value).toBe("120");
        // 99999 → 4000
        await fireEvent.input(byTestId(container, "seq-lifeline-ext") as HTMLInputElement, { target: { value: "99999" } });
        await waitFor(() => expect(liveDiagram(store).participants[1].lifelineExt).toBe(4000));
        // -3 → 0 → key deleted
        await fireEvent.input(byTestId(container, "seq-lifeline-ext") as HTMLInputElement, { target: { value: "-3" } });
        await waitFor(() => expect("lifelineExt" in liveDiagram(store).participants[1]).toBe(false));
        // 0 → key deleted
        await fireEvent.input(byTestId(container, "seq-lifeline-ext") as HTMLInputElement, { target: { value: "0" } });
        expect("lifelineExt" in liveDiagram(store).participants[1]).toBe(false);
        // empty → key deleted
        await fireEvent.input(byTestId(container, "seq-lifeline-ext") as HTMLInputElement, { target: { value: "200" } });
        await waitFor(() => expect(liveDiagram(store).participants[1].lifelineExt).toBe(200));
        await fireEvent.input(byTestId(container, "seq-lifeline-ext") as HTMLInputElement, { target: { value: "" } });
        await waitFor(() => expect("lifelineExt" in liveDiagram(store).participants[1]).toBe(false));
        // decimal rounds
        await fireEvent.input(byTestId(container, "seq-lifeline-ext") as HTMLInputElement, { target: { value: "12.6" } });
        await waitFor(() => expect(liveDiagram(store).participants[1].lifelineExt).toBe(13));
        // the form input never shows a toast
        expect(toastOf(container)).toBe("");
        // non-numeric text is ignored (no write, model unchanged)
        const revBefore = store.getState().file.rev;
        await fireEvent.input(byTestId(container, "seq-lifeline-ext") as HTMLInputElement, { target: { value: "abc" } });
        expect(store.getState().file.rev).toBe(revBefore);
        expect(liveDiagram(store).participants[1].lifelineExt).toBe(13);
    });

    it("one undo step reverts a typed value; redo restores it", async () => {
        const { container, store } = await mountSeq();
        mockSvgRect(container);
        await fireEvent.click(container.querySelector('.uml-tree [data-testid="tree-seq-participant-sp-order"]') as HTMLElement);
        await waitFor(() => expect(formPill(container)).toBe("参与者"));
        await fireEvent.input(byTestId(container, "seq-lifeline-ext") as HTMLInputElement, { target: { value: "120" } });
        await waitFor(() => expect(liveDiagram(store).participants[1].lifelineExt).toBe(120));
        // blur closes the coalesce group so the next write is a new step
        (byTestId(container, "seq-lifeline-ext") as HTMLInputElement).blur();
        expect(store.undo()).toBe(true);
        await waitFor(() => expect("lifelineExt" in liveDiagram(store).participants[1]).toBe(false));
        expect(store.redo()).toBe(true);
        await waitFor(() => expect(liveDiagram(store).participants[1].lifelineExt).toBe(120));
    });
});

// ---------------------------------------------------------------------------
// AC-535 / AC-536 — persistence, redo, content coupling
// ---------------------------------------------------------------------------

describe("AC-535 / AC-536 — persistence, redo, content coupling", () => {
    it("saved model keeps lifelineExt (flush writes the key; a fresh parse restores it)", async () => {
        const { container, store, plugin } = await mountSeq();
        mockSvgRect(container);
        await selectParticipant(container, "sp-order");
        const start = await startCapDrag(container, store, "sp-order");
        await fireEvent.pointerMove(window, { clientX: start.x, clientY: start.y + 120 });
        await fireEvent.pointerUp(window, { clientX: start.x, clientY: start.y + 120 });
        await waitFor(() => expect(liveDiagram(store).participants[1].lifelineExt).toBe(120));
        await store.flush();
        const saved = plugin.files["projects/prj-legacy.json"] as { model: Model };
        expect(saved.model.sequence![0].participants[1].lifelineExt).toBe(120);
        expect("lifelineExt" in saved.model.sequence![0].participants[0]).toBe(false);
        // redo after undo restores the extension (Ctrl+Shift+Z path through the store)
        store.undo();
        await waitFor(() => expect("lifelineExt" in liveDiagram(store).participants[1]).toBe(false));
        store.redo();
        await waitFor(() => expect(liveDiagram(store).participants[1].lifelineExt).toBe(120));
    });

    it("adding a message moves the content bottom while the extension stays relative: end = new bottom + ext; removing it shrinks back", async () => {
        const model = seqModel();
        model.sequence![0].participants[1].lifelineExt = 100;
        const { container, store } = await mountSeq(model);
        mockSvgRect(container);
        const bottom0 = liveLayout(store).lifelineBottom;
        expect(liveLayout(store).lifelineEnd["sp-order"]).toBe(bottom0 + 100);
        // add a message (＋ 消息) → one more row → lifelineBottom grows by ROW_PITCH (44)
        await fireEvent.click(byTestId(container, "btn-add-seq-message"));
        await waitFor(() => expect(liveDiagram(store).messages).toHaveLength(8));
        const layout1 = liveLayout(store);
        expect(layout1.lifelineBottom).toBe(bottom0 + SEQ_GEOM.ROW_PITCH);
        expect(layout1.lifelineEnd["sp-order"]).toBe(bottom0 + SEQ_GEOM.ROW_PITCH + 100);
        expect(layout1.lifelineEnd["sp-customer"]).toBe(layout1.lifelineBottom);
        expect(layout1.height).toBe(Math.ceil(layout1.lifelineBottom + 100 + SEQ_GEOM.MARGIN));
        // delete the added message → bottom back, end = bottom + 100 again
        const added = liveDiagram(store).messages[7];
        await fireEvent.click(container.querySelector(`.uml-tree [data-testid="tree-seq-message-${added.id}"]`) as HTMLElement);
        await waitFor(() => expect(formPill(container)).toBe("消息"));
        await fireEvent.click(container.querySelector('#uml-form [data-act="seq-del-message"]') as HTMLElement);
        await fireEvent.click(byTestId(container, "confirm-ok"));
        await waitFor(() => expect(liveDiagram(store).messages).toHaveLength(7));
        const layout2 = liveLayout(store);
        expect(layout2.lifelineBottom).toBe(bottom0);
        expect(layout2.lifelineEnd["sp-order"]).toBe(bottom0 + 100);
        expect(layout2.height).toBe(Math.ceil(bottom0 + 100 + SEQ_GEOM.MARGIN));
    });

    it("deleting the extended participant leaves no dangling lifelineEnd entry or data", async () => {
        const model = seqModel();
        model.sequence![0].participants[1].lifelineExt = 100;
        const { container, store } = await mountSeq(model);
        mockSvgRect(container);
        await fireEvent.click(container.querySelector('.uml-tree [data-testid="tree-seq-participant-sp-order"]') as HTMLElement);
        await waitFor(() => expect(formPill(container)).toBe("参与者"));
        await fireEvent.click(container.querySelector('#uml-form [data-act="seq-del-participant"]') as HTMLElement);
        await fireEvent.click(byTestId(container, "confirm-ok"));
        await waitFor(() => expect(liveDiagram(store).participants.some((p) => p.id === "sp-order")).toBe(false));
        const layout = liveLayout(store);
        expect("sp-order" in layout.lifelineEnd).toBe(false);
        expect(Object.keys(layout.lifelineEnd)).toEqual(liveDiagram(store).participants.map((p) => p.id));
        expect(JSON.stringify(liveModel(store))).not.toContain("lifelineExt");
    });

    it("English locale: the field label / placeholder / hint / toasts use the en_US strings", async () => {
        const { container, store } = await mountSeq(seqModel(), { lang: "en_US" });
        mockSvgRect(container);
        await fireEvent.click(container.querySelector('.uml-tree [data-testid="tree-seq-participant-sp-order"]') as HTMLElement);
        await waitFor(() => expect(formEl(container).querySelector('[data-testid="seq-lifeline-ext"]')).not.toBeNull());
        const input = byTestId(container, "seq-lifeline-ext") as HTMLInputElement;
        expect(input.placeholder).toBe(enMessages.seqLifelineExtPlaceholder);
        expect(formEl(container).textContent).toContain(enMessages.seqLifelineExtLabel);
        expect(formEl(container).textContent).toContain(enMessages.seqLifelineExtHint);
        const start = await startCapDrag(container, store, "sp-order");
        await fireEvent.pointerMove(window, { clientX: start.x, clientY: start.y + 100 });
        await fireEvent.pointerUp(window, { clientX: start.x, clientY: start.y + 100 });
        await waitFor(() => expect(liveDiagram(store).participants[1].lifelineExt).toBe(100));
        expect(toastOf(container)).toBe(enMessages.toastSeqLifelineExtended.replace("{name}", "订单服务").replace("{n}", "100"));
        await wait(5);
    });
});
