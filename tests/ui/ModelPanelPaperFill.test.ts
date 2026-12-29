import { readFileSync } from "node:fs";
import { fireEvent, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computeSequenceLayout } from "@/model/drawio/sequenceLayout";
import { computeUseCaseLayout } from "@/model/drawio/useCaseLayout";
import { createFullSampleModel, createSequenceSample } from "@/model/uml/sample";
import type { Model } from "@/model/uml/types";
import { computePaper } from "@/ui/zoom";
import { byTestId, mountPanel, queryByTestId, wait } from "./helpers";

// ---------------------------------------------------------------------------
// 0.14.0 D2 (task #160): paper fill UI wiring — spec v1.19 §27 (AC-505–521).
//
// jsdom has no layout engine: `scrollEl.clientWidth/Height` default to 0 → area 0 →
// computePaper returns the bare layout, so every existing assertion is unchanged.
// These tests stub the scroller's client size and dispatch `window resize` (the
// window-resize fallback wired in ModelPanel) to drive the area measurement.
// ---------------------------------------------------------------------------

const UC_W = 521;
const UC_H = 414;
const SEQ_W = 646;
const SEQ_H = 436;
const AREA = { w: 1258, h: 735 };

function fullModel(): Model {
    return createFullSampleModel();
}

function scrollerOf(container: HTMLElement): HTMLElement {
    return container.querySelector(".uml-canvas-scroll") as HTMLElement;
}

function ucSvgOf(container: HTMLElement): SVGSVGElement {
    return container.querySelector(".uml-uc-diagram") as SVGSVGElement;
}

function seqSvgOf(container: HTMLElement): SVGSVGElement {
    return container.querySelector(".uml-seq-diagram") as SVGSVGElement;
}

function clsSvgOf(container: HTMLElement): SVGSVGElement {
    return container.querySelector(".uml-diagram:not(.uml-uc-diagram):not(.uml-seq-diagram)") as SVGSVGElement;
}

function setArea(container: HTMLElement, w: number, h: number): void {
    const scroller = scrollerOf(container);
    Object.defineProperty(scroller, "clientWidth", { value: w, configurable: true });
    Object.defineProperty(scroller, "clientHeight", { value: h, configurable: true });
    // jsdom clamps scrollLeft/scrollTop to scrollWidth − clientWidth; give it room so the zoom-anchor
    // compensation written by applyZoom() is observable.
    Object.defineProperty(scroller, "scrollWidth", { value: Math.max(w, 4000), configurable: true });
    Object.defineProperty(scroller, "scrollHeight", { value: Math.max(h, 4000), configurable: true });
}

async function resizeArea(container: HTMLElement, w: number, h: number): Promise<void> {
    setArea(container, w, h);
    await fireEvent(window, new Event("resize"));
    await wait(5);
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

async function mountUc(area: { w: number; h: number } | null = AREA) {
    const mounted = await mountPanel({ model: fullModel(), debounceMs: 5 });
    if (area) {
        setArea(mounted.container, area.w, area.h);
        await fireEvent(window, new Event("resize"));
    }
    await fireEvent.click(byTestId(mounted.container, "view-tab-usecase"));
    await waitFor(() => expect(ucSvgOf(mounted.container)).not.toBeNull());
    return mounted;
}

async function mountSeq(area: { w: number; h: number } | null = AREA) {
    const mounted = await mountPanel({ model: fullModel(), debounceMs: 5 });
    if (area) {
        setArea(mounted.container, area.w, area.h);
        await fireEvent(window, new Event("resize"));
    }
    await fireEvent.click(byTestId(mounted.container, "view-tab-sequence"));
    await waitFor(() => expect(seqSvgOf(mounted.container)).not.toBeNull());
    return mounted;
}

/** Stubs the SVG client rect: paper rect at (left, top) with the SVG's own width/height attributes. */
function mockSvgRect(svg: SVGSVGElement, left = 0, top = 0): void {
    vi.spyOn(svg, "getBoundingClientRect").mockImplementation(() => {
        const width = Number(svg.getAttribute("width")) || 0;
        const height = Number(svg.getAttribute("height")) || 0;
        return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) } as DOMRect;
    });
}

function expectPaper(svg: SVGSVGElement, layoutW: number, layoutH: number, areaW: number, areaH: number, zoom: number): void {
    const p = computePaper(layoutW, layoutH, areaW, areaH, zoom);
    expect(svg.getAttribute("width")).toBe(String(p.screenW));
    expect(svg.getAttribute("height")).toBe(String(p.screenH));
    expect(svg.style.width).toBe(`${p.screenW}px`);
    expect(svg.style.height).toBe(`${p.screenH}px`);
    expect(svg.getAttribute("viewBox")).toBe(`${-p.padX} ${-p.padY} ${p.viewW} ${p.viewH}`);
}

let clock = 1000;
const originalElementFromPoint = document.elementFromPoint;

beforeEach(() => {
    clock = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    const doc = document as Document & { elementFromPoint?: (x: number, y: number) => Element | null };
    if (typeof doc.elementFromPoint !== "function") {
        Object.defineProperty(doc, "elementFromPoint", { value: () => null, configurable: true, writable: true });
    }
    doc.elementFromPoint = () => null;
});

afterEach(() => {
    vi.restoreAllMocks();
    document.elementFromPoint = originalElementFromPoint;
});

async function dblPress(target: Element, clientX: number, clientY: number, gap = 120): Promise<void> {
    clock += 10000;
    await fireEvent.pointerDown(target, { button: 0, clientX, clientY });
    await fireEvent.pointerUp(window, { clientX, clientY });
    clock += gap;
    await fireEvent.pointerDown(target, { button: 0, clientX, clientY });
    await fireEvent.pointerUp(window, { clientX, clientY });
    clock += 10000;
}

function toastOf(container: HTMLElement): string {
    return byTestId(container, "toast").textContent ?? "";
}

describe("AC-505 / AC-506 / AC-507 — paper fills the canvas area", () => {
    it("use case: is-paper-fill, SVG = area, centered viewBox; class diagram stays untouched (AC-508)", async () => {
        const mounted = await mountPanel({ model: fullModel(), debounceMs: 5 });
        const scroller = scrollerOf(mounted.container);
        setArea(mounted.container, AREA.w, AREA.h);
        await fireEvent(window, new Event("resize"));
        await wait(5);
        // class diagram: no is-paper-fill, content-sized SVG, viewBox = layout (no pad)
        expect(scroller.classList.contains("is-paper-fill")).toBe(false);
        const cls = clsSvgOf(mounted.container);
        expect(cls.getAttribute("viewBox")).toBe(`0 0 ${cls.getAttribute("width")} ${cls.getAttribute("height")}`);
        expect(Number(cls.getAttribute("width"))).not.toBe(AREA.w);

        await fireEvent.click(byTestId(mounted.container, "view-tab-usecase"));
        await waitFor(() => expect(ucSvgOf(mounted.container)).not.toBeNull());
        const svg = ucSvgOf(mounted.container);
        expect(scroller.classList.contains("is-paper-fill")).toBe(true);
        expectPaper(svg, UC_W, UC_H, AREA.w, AREA.h, 1);
        const p = computePaper(UC_W, UC_H, AREA.w, AREA.h, 1);
        expect(p.padX).toBeGreaterThan(0);
        expect(p.padY).toBeGreaterThan(0);
        // centered: paper view = layout + 2·pad
        const vb = (svg.getAttribute("viewBox") ?? "").split(" ").map(Number);
        expect(vb[0]).toBeCloseTo(-p.padX, 10);
        expect(vb[1]).toBeCloseTo(-p.padY, 10);
        expect(vb[2]).toBeCloseTo(UC_W + 2 * p.padX, 10);
        expect(vb[3]).toBeCloseTo(UC_H + 2 * p.padY, 10);

        // switching back to the class view removes is-paper-fill
        await fireEvent.click(byTestId(mounted.container, "view-tab-class"));
        await waitFor(() => expect(clsSvgOf(mounted.container)).not.toBeNull());
        expect(scroller.classList.contains("is-paper-fill")).toBe(false);
    });

    it("sequence: is-paper-fill, SVG = area, centered viewBox; paper == content at pad 0 equals 0.13.0 (AC-506 / AC-507)", async () => {
        const { container } = await mountSeq(AREA);
        const svg = seqSvgOf(container);
        expect(scrollerOf(container).classList.contains("is-paper-fill")).toBe(true);
        expectPaper(svg, SEQ_W, SEQ_H, AREA.w, AREA.h, 1);

        // Paper == content: area equals the layout at 100% → pad 0 → legacy viewBox / size.
        await resizeArea(container, SEQ_W, SEQ_H);
        const svg2 = seqSvgOf(container);
        expect(svg2.getAttribute("viewBox")).toBe(`0 0 ${SEQ_W} ${SEQ_H}`);
        expect(svg2.getAttribute("width")).toBe(String(SEQ_W));
        expect(svg2.getAttribute("height")).toBe(String(SEQ_H));
    });

    it("unmeasured area (jsdom default clientWidth 0) keeps the 0.13.0 content-sized SVG (AC-520)", async () => {
        const { container } = await mountUc(null);
        const svg = ucSvgOf(container);
        expect(svg.getAttribute("viewBox")).toBe(`0 0 ${UC_W} ${UC_H}`);
        expect(svg.getAttribute("width")).toBe(String(UC_W));
        expect(svg.getAttribute("height")).toBe(String(UC_H));
        // is-paper-fill is a view-state class driven by the diagram kind, independent of the area.
        expect(scrollerOf(container).classList.contains("is-paper-fill")).toBe(true);
    });
});

describe("AC-509 — empty diagrams keep the empty-state card (no paper, no is-paper-fill)", () => {
    it("empty use case / sequence → empty-state card and no is-paper-fill; content appears → fills measured area", async () => {
        const model: Model = {
            name: "空",
            packages: [],
            classifiers: [],
            relations: [],
            useCase: { actors: [], boundaries: [], useCases: [], relations: [] },
            sequence: [{ id: "sd-empty", name: "空图", participants: [], messages: [], notes: [] }]
        };
        const { container } = await mountPanel({ model, debounceMs: 5 });
        setArea(container, AREA.w, AREA.h);
        await fireEvent(window, new Event("resize"));
        await wait(5);

        await fireEvent.click(byTestId(container, "view-tab-usecase"));
        await waitFor(() => expect(byTestId(container, "uc-empty-state")).not.toBeNull());
        expect(scrollerOf(container).classList.contains("is-paper-fill")).toBe(false);
        expect(ucSvgOf(container)).toBeNull();

        await fireEvent.click(byTestId(container, "view-tab-sequence"));
        await waitFor(() => expect(byTestId(container, "seq-empty-state")).not.toBeNull());
        expect(scrollerOf(container).classList.contains("is-paper-fill")).toBe(false);
        expect(seqSvgOf(container)).toBeNull();

        await fireEvent.click(byTestId(container, "view-tab-usecase"));
        await waitFor(() => expect(byTestId(container, "uc-empty-add")).not.toBeNull());
        await fireEvent.click(byTestId(container, "uc-empty-add"));
        await waitFor(() => expect(ucSvgOf(container)).not.toBeNull());
        expect(scrollerOf(container).classList.contains("is-paper-fill")).toBe(true);
        const svg = ucSvgOf(container);
        // measured area is still 1258×735 → paper fills it
        expect(svg.getAttribute("width")).toBe("1258");
        expect(svg.getAttribute("height")).toBe("735");
        expect(Number((svg.getAttribute("viewBox") ?? "").split(" ")[2])).toBeCloseTo(1258, 6);
    });
});

describe("AC-510 / AC-511 / AC-514 — zoom ladder, fit, overflow", () => {
    it("use case at 25% / 100% / 125% / 200% / 400%: paper = max(round(layout×zoom), floor(area)) with centered pad", async () => {
        const { container } = await mountUc(AREA);
        for (const [z, label] of [
            [0.25, "25%"],
            [1, "100%"],
            [1.25, "125%"],
            [2, "200%"],
            [4, "400%"]
        ] as const) {
            await setZoom(container, label);
            expectPaper(ucSvgOf(container), UC_W, UC_H, AREA.w, AREA.h, z);
        }
        // 25%: paper view = 4 × area; content centered
        await setZoom(container, "25%");
        const p25 = computePaper(UC_W, UC_H, AREA.w, AREA.h, 0.25);
        expect(p25.viewW).toBeCloseTo(4 * AREA.w, 10);
        // 400%: paper = 4 × content on both axes, pad 0
        await setZoom(container, "400%");
        const svg400 = ucSvgOf(container);
        expect(svg400.getAttribute("width")).toBe(String(UC_W * 4));
        expect(svg400.getAttribute("height")).toBe(String(UC_H * 4));
        expect(svg400.getAttribute("viewBox")).toBe(`0 0 ${UC_W} ${UC_H}`);
    });

    it("sequence at 125% / 200% / 400%: fills the area while it fits, grows to the content once it overflows", async () => {
        const { container } = await mountSeq(AREA);
        await setZoom(container, "125%");
        expectPaper(seqSvgOf(container), SEQ_W, SEQ_H, AREA.w, AREA.h, 1.25);
        // 125%: 646×1.25=808 < 1258 and 436×1.25=545 < 735 → still paper = area
        expect(seqSvgOf(container).getAttribute("width")).toBe("1258");
        await setZoom(container, "200%");
        // 200%: 1292 > 1258 and 872 > 735 → paper = content × 2
        expect(seqSvgOf(container).getAttribute("width")).toBe(String(SEQ_W * 2));
        expect(seqSvgOf(container).getAttribute("height")).toBe(String(SEQ_H * 2));
        expect(seqSvgOf(container).getAttribute("viewBox")).toBe(`0 0 ${SEQ_W} ${SEQ_H}`);
    });

    it("single-axis overflow keeps the other axis filled (AC-514)", async () => {
        const { container } = await mountUc(AREA);
        await setZoom(container, "200%");
        // 521×2=1042 < 1258 (width fills the area) while 414×2=828 > 735 (height = content)
        const p = computePaper(UC_W, UC_H, AREA.w, AREA.h, 2);
        expect(p.screenW).toBe(1258);
        expect(p.screenH).toBe(828);
        expect(p.padX).toBeGreaterThan(0);
        expect(p.padY).toBe(0);
        expectPaper(ucSvgOf(container), UC_W, UC_H, AREA.w, AREA.h, 2);
    });

    it("zoomFit keeps the 0.13.0 formula on the layout dimensions; the paper still fills the area after fit (AC-511)", async () => {
        const { container } = await mountUc(AREA);
        await fireEvent.click(container.querySelector("#uml-zoom-fit") as HTMLElement);
        await waitFor(() => expect(toastOf(container)).toBe("已适应窗口：100%"));
        expect(byTestId(container, "zoom-pct").textContent).toBe("100%");
        expectPaper(ucSvgOf(container), UC_W, UC_H, AREA.w, AREA.h, 1);
        expect(scrollerOf(container).scrollLeft).toBe(0);
        expect(scrollerOf(container).scrollTop).toBe(0);

        // small area → fit shrinks (floor 1%): 300×300 → (272/521, 272/414) → 52%
        await resizeArea(container, 300, 300);
        await fireEvent.click(container.querySelector("#uml-zoom-fit") as HTMLElement);
        await waitFor(() => expect(byTestId(container, "zoom-pct").textContent).toBe("52%"));
        expectPaper(ucSvgOf(container), UC_W, UC_H, 300, 300, 0.52);
    });
});

describe("AC-512 / AC-513 — canvas fullscreen, pane toggles, window resize, view switch", () => {
    it("canvas fullscreen enter / exit and pane hide change the area → paper follows the re-measure", async () => {
        const { container } = await mountUc(AREA);
        await fireEvent.click(byTestId(container, "btn-canvas-fs"));
        expect(container.querySelector(".uml-model-panel")?.classList.contains("uml-canvas-fs")).toBe(true);
        await resizeArea(container, 1836, 837);
        expectPaper(ucSvgOf(container), UC_W, UC_H, 1836, 837, 1);
        expect(ucSvgOf(container).getAttribute("width")).toBe("1836");
        expect(ucSvgOf(container).getAttribute("height")).toBe("837");

        await fireEvent.click(byTestId(container, "btn-canvas-fs"));
        await resizeArea(container, AREA.w, AREA.h);
        expectPaper(ucSvgOf(container), UC_W, UC_H, AREA.w, AREA.h, 1);

        await fireEvent.click(byTestId(container, "btn-pane-right"));
        await resizeArea(container, 1558, 735);
        expectPaper(ucSvgOf(container), UC_W, UC_H, 1558, 735, 1);
        expect(ucSvgOf(container).getAttribute("width")).toBe("1558");
    });

    it("window resize re-measures both diagrams (jsdom fallback when ResizeObserver does not call back)", async () => {
        const { container } = await mountSeq(AREA);
        expect(seqSvgOf(container).getAttribute("width")).toBe("1258");
        await resizeArea(container, 900, 600);
        expectPaper(seqSvgOf(container), SEQ_W, SEQ_H, 900, 600, 1);
    });

    it("switching views uses the measured area immediately (paper of the newly shown canvas fills it)", async () => {
        const { container } = await mountUc(AREA);
        expect(ucSvgOf(container).getAttribute("width")).toBe("1258");
        await fireEvent.click(byTestId(container, "view-tab-sequence"));
        await waitFor(() => expect(seqSvgOf(container)).not.toBeNull());
        expect(byTestId(container, "zoom-pct").textContent).toBe("100%");
        expectPaper(seqSvgOf(container), SEQ_W, SEQ_H, AREA.w, AREA.h, 1);
        expect(scrollerOf(container).classList.contains("is-paper-fill")).toBe(true);
    });

    it("content growth re-centers / grows the paper without a scrollbar loop: two waits give the same geometry (AC-514 / AC-521)", async () => {
        const { container, store } = await mountUc(AREA);
        const svg = ucSvgOf(container);
        const before = svg.getAttribute("width");
        // add a few use cases → layout grows, but still fits inside 1258×735 → paper stays = area
        for (let i = 0; i < 3; i += 1) {
            await fireEvent.click(byTestId(container, "add-usecase"));
            await wait(5);
        }
        const w1 = ucSvgOf(container).getAttribute("width");
        await wait(30);
        const w2 = ucSvgOf(container).getAttribute("width");
        expect(w1).toBe(before);
        expect(w2).toBe(w1);
        expect(store.getState().file.model.useCase!.useCases.length).toBe(11);
    });
});

describe("AC-516 — pointer mapping under the centered paper", () => {
    it("use case: hover ＋ handle at its paper position reveals it; blank double-click maps through the pad", async () => {
        const { container, store } = await mountUc(AREA);
        const svg = ucSvgOf(container);
        mockSvgRect(svg, 0, 0);
        const p = computePaper(UC_W, UC_H, AREA.w, AREA.h, 1);
        const layout = computeUseCaseLayout(createFullSampleModel().useCase!);
        const box = layout.actorBoxes["ac-vip"];
        await fireEvent.pointerMove(document, { clientX: box.x + box.w + p.padX, clientY: box.y + 21 + p.padY });
        await waitFor(() => expect(container.querySelector('[data-uc-lnk-hit="actor:ac-vip"]')?.classList.contains("lnk-visible")).toBe(true), { timeout: 2000 });

        // blank double-click at paper point (1000, 600) → world = (1000 − padX, 600 − padY) = (639.5, 439.5) — inside the
        // paper but outside the content (layout 521×414); create a use case → centered on that world point, clamped ≥ 0.
        const clientX = 1000;
        const clientY = 600;
        await dblPress(svg, clientX, clientY);
        await waitFor(() => expect(queryByTestId(container, "create-menu")).not.toBeNull());
        await fireEvent.click(byTestId(container, "create-menu").querySelector('[data-create="usecase"]') as HTMLElement);
        await waitFor(() => expect(store.getState().file.model.useCase!.useCases).toHaveLength(9));
        const created = store.getState().file.model.useCase!.useCases[8];
        expect(created.boundaryId).toBeNull();
        const ov = store.getState().file.model.useCase!.layout?.useCases?.[created.id];
        expect(ov).toBeTruthy();
        // world = (639.5, 439.5); box 112×46 → spot = round(world − size/2) = (584, 417) (avoidance may push it, so compare loosely)
        expect(Math.abs(ov!.x - (clientX - p.padX - 56))).toBeLessThanOrEqual(20);
        expect(Math.abs(ov!.y - (clientY - p.padY - 23))).toBeLessThanOrEqual(20);
    });

    it("sequence: dragging from a lifeline maps through the pad (draft lands at the drop index / target participant)", async () => {
        const { container, store } = await mountSeq(AREA);
        const svg = seqSvgOf(container);
        mockSvgRect(svg, 0, 0);
        const p = computePaper(SEQ_W, SEQ_H, AREA.w, AREA.h, 1);
        const d = createSequenceSample()[0];
        const model = store.getState().file.model;
        const layout = computeSequenceLayout(d, model);
        // screen point of a lifeline at world x + pad, and a target lifeline at a y below sm-2 (row 136) → insert index 2
        const from = { x: layout.lifelineX[0] + p.padX, y: layout.headerBottom + 40 + p.padY };
        const to = { x: layout.lifelineX[3] + p.padX, y: layout.rowY.get("sm-2")! + 8 + p.padY };
        const hit = container.querySelector('[data-seq-lifeline-hit="sp-customer"]') as Element;
        await fireEvent.pointerDown(hit, { button: 0, clientX: from.x, clientY: from.y });
        await fireEvent.pointerMove(window, { clientX: from.x + 6, clientY: from.y + 2 });
        await fireEvent.pointerMove(window, { clientX: to.x, clientY: to.y });
        await wait(5);
        expect(queryByTestId(container, "seq-link-ghost")).not.toBeNull();
        await fireEvent.pointerUp(window, { clientX: to.x, clientY: to.y });
        await wait(5);
        const editor = byTestId(container, "seq-draft-editor");
        expect(editor).not.toBeNull();
        const input = byTestId(container, "seq-draft-input") as HTMLInputElement;
        // target participant = layout.lifelineX[3] = sp-pay → placeholder mentions 支付网关
        expect(input.placeholder).toBe("顾客 → 支付网关：消息文字，回车提交");
        await fireEvent.input(input, { target: { value: "padded()" } });
        await fireEvent.keyDown(input, { key: "Enter" });
        await waitFor(() => expect(store.getState().file.model.sequence![0].messages).toHaveLength(8));
        const msgs = store.getState().file.model.sequence![0].messages;
        // drop y = 136 + 8 = 144 → first message with rowY > 144 is sm-3 (180) → index 2
        expect(msgs[2]).toMatchObject({ kind: "sync", fromId: "sp-customer", toId: "sp-pay", label: "padded()" });
    });

    it("use case: drag a use case by a client delta at the centered paper commits world delta ÷ zoom (not affected by pad)", async () => {
        const { container, store } = await mountUc(AREA);
        const svg = ucSvgOf(container);
        mockSvgRect(svg, 0, 0);
        const p = computePaper(UC_W, UC_H, AREA.w, AREA.h, 1);
        const layout = computeUseCaseLayout(store.getState().file.model.useCase!);
        // ac-admin sits at the bottom-left (28, 322) — moving +60,+40 lands in free space (no avoidance push).
        const box = layout.actorBoxes["ac-admin"];
        const from = { x: box.x + box.w / 2 + p.padX, y: box.y + box.h / 2 + p.padY };
        const node = container.querySelector('[data-uc-actor="ac-admin"]') as Element;
        clock += 10000;
        await fireEvent.pointerDown(node, { button: 0, clientX: from.x, clientY: from.y });
        await fireEvent.pointerMove(window, { clientX: from.x + 30, clientY: from.y + 20 });
        await fireEvent.pointerMove(window, { clientX: from.x + 60, clientY: from.y + 40 });
        await fireEvent.pointerUp(window, { clientX: from.x + 60, clientY: from.y + 40 });
        const ov = store.getState().file.model.useCase!.layout?.actors?.["ac-admin"];
        expect(ov).toBeTruthy();
        // moved world (+60, +40) from its start spot → (88, 362); pad must not leak into the delta.
        expect(ov!.x).toBe(box.x + 60);
        expect(ov!.y).toBe(box.y + 40);
        await waitFor(() => expect(toastOf(container)).not.toBe(""));
    });

    it("use case: inline rename overlay sits at the element's screen box ((world + pad) × zoom)", async () => {
        const { container } = await mountUc(AREA);
        const svg = ucSvgOf(container);
        mockSvgRect(svg, 0, 0);
        const p = computePaper(UC_W, UC_H, AREA.w, AREA.h, 1);
        const layout = computeUseCaseLayout(createFullSampleModel().useCase!);
        const box = layout.actorBoxes["ac-vip"];
        const nameHit = container.querySelector('[data-uc-name-hit="actor:ac-vip"]') as Element;
        const wx = box.x + box.w / 2;
        const wy = box.y + box.h - 13;
        await dblPress(nameHit, wx + p.padX, wy + p.padY);
        await waitFor(() => expect(container.querySelector("#uc-inline-rename")).not.toBeNull());
        const wrap = container.querySelector("#uc-inline-rename-wrap") as HTMLElement;
        const left = Number.parseFloat(wrap.style.left);
        const top = Number.parseFloat(wrap.style.top);
        // actor overlay: box.x + w/2 − max(w,140)/2 = 58.5 − 70 = −11.5 → left = −11.5 + padX; top = (box.y + box.h − 23) + padY
        expect(left).toBeCloseTo(box.x + box.w / 2 - 70 + p.padX, 1);
        expect(top).toBeCloseTo(box.y + box.h - 23 + p.padY, 1);
    });

    it("paper centered + Ctrl+wheel: the anchor formula stays relative to the paper rect (applyZoom untouched, AC-516 ⑥ / AC-520)", async () => {
        const { container } = await mountUc(AREA);
        const svg = ucSvgOf(container);
        // applyZoom keeps using the paper's screen rect: before = (anchor − rect)/zoom, after = (anchor − rectAfter)/target.
        // On an axis where the paper fills the area (pad > 0) there is no scrollbar, so the written scroll offset is
        // clamped to 0 and the content re-centers exactly like 0.13.0 (centered stage). On an axis that overflows the
        // paper = content → pad 0 → the formula is the legacy one. Here jsdom never clamps scroll offsets, so the raw
        // scroll compensation written by applyZoom is observable: (before − cur) × target.
        mockSvgRect(svg, 0, 0);
        const scroller = scrollerOf(container);
        const anchor = { x: 700, y: 400 };
        const before = (anchor.x - 0) / 1;
        const beforeY = (anchor.y - 0) / 1;
        const ev = new WheelEvent("wheel", { deltaY: -100, ctrlKey: true, cancelable: true, bubbles: true, clientX: anchor.x, clientY: anchor.y });
        scroller.dispatchEvent(ev);
        await waitFor(() => expect(byTestId(container, "zoom-pct").textContent).toBe("110%"));
        await wait(10);
        expect(ev.defaultPrevented).toBe(true);
        expect(scroller.scrollLeft).toBeCloseTo((before - before / 1.1) * 1.1, 0);
        expect(scroller.scrollTop).toBeCloseTo((beforeY - beforeY / 1.1) * 1.1, 0);
        // paper is re-centered at the new zoom (SVG paper = area → viewBox = "−padX −padY area/zoom")
        const z = 1.1;
        const vb = (ucSvgOf(container).getAttribute("viewBox") ?? "").split(" ").map(Number);
        expect(vb[2]).toBeCloseTo(AREA.w / z, 6);
        expect(vb[0]).toBeCloseTo(-(AREA.w / z - UC_W) / 2, 6);
        expect(vb[1]).toBeCloseTo(-(AREA.h / z - UC_H) / 2, 6);
        // world (0,0) sits at padX × z inside the paper → at 100% and 110% the centered offset matches 0.13.0's centered stage
        expect((-vb[0] * z)).toBeCloseTo((AREA.w - UC_W * z) / 2, 6);
    });
});

describe("AC-518 — view-only: caption, export and model bytes unchanged with a measured paper", () => {
    it("caption keeps layout dimensions; model.json unchanged; export page size still the layout size", async () => {
        const { container, store, plugin } = await mountUc(AREA);
        expect(store.getState().file.model.useCase!.actors).toHaveLength(4);
        expect(byTestId(container, "canvas-caption").textContent).toContain(`${UC_W}×${UC_H}`);
        const before = JSON.stringify(store.getState().file.model);
        const savesBefore = plugin.saveCalls;
        expect(JSON.parse(before)).not.toHaveProperty("paper");
        expect(before).not.toContain("padX");
        // zoom change with a measured paper stays view-only
        await setZoom(container, "125%");
        expect(byTestId(container, "zoom-pct").textContent).toBe("125%");
        expect(JSON.stringify(store.getState().file.model)).toBe(before);
        expect(plugin.saveCalls).toBe(savesBefore);
    });

    it("export dialog page size stays the layout size (paper is never part of the export)", async () => {
        const { container } = await mountUc(AREA);
        await fireEvent.click(container.querySelector("#uml-btn-export") as HTMLElement);
        await waitFor(() => expect(queryByTestId(container, "export-dialog")).not.toBeNull());
        expect(byTestId(container, "export-page-size").textContent).toContain(`${UC_W} × ${UC_H}`);
        expect(byTestId(container, "export-page-size").textContent).not.toContain("1258");
        await fireEvent.keyDown(window, { key: "Escape" });
    });
});

describe("§27.4 CSS + AC-515 temporary preview layout", () => {
    const scss = readFileSync("src/index.scss", "utf8");

    function braceBlock(text: string, fromIndex: number): string {
        const start = text.indexOf("{", fromIndex);
        expect(start).toBeGreaterThanOrEqual(0);
        let depth = 0;
        for (let i = start; i < text.length; i += 1) {
            if (text[i] === "{") {
                depth += 1;
            } else if (text[i] === "}") {
                depth -= 1;
                if (depth === 0) {
                    return text.slice(fromIndex, i + 1);
                }
            }
        }
        throw new Error("unbalanced braces");
    }

    it("SCSS: is-paper-fill removes the 14px scroll padding and the diagram corner radius (white background stays)", () => {
        const padIdx = scss.indexOf(".uml-canvas-scroll.is-paper-fill {");
        expect(padIdx).toBeGreaterThanOrEqual(0);
        const padBlock = braceBlock(scss, padIdx);
        expect(padBlock).toMatch(/padding:\s*0;/);
        const radIdx = scss.indexOf(".uml-canvas-scroll.is-paper-fill .uml-diagram {");
        expect(radIdx).toBeGreaterThanOrEqual(0);
        const radBlock = braceBlock(scss, radIdx);
        expect(radBlock).toMatch(/border-radius:\s*0;/);
        // the white paper background on both canvas types is untouched
        const ucIdx = scss.indexOf(".uml-uc-diagram {");
        expect(braceBlock(scss, ucIdx)).toMatch(/background:\s*#ffffff/);
        const seqIdx = scss.indexOf(".uml-seq-diagram {");
        expect(braceBlock(scss, seqIdx)).toMatch(/background:\s*#ffffff/);
    });

    it("sequence drag preview (draft row inserted): the paper is computed from the preview layout (shownLayout), then returns to the base paper on cancel (AC-515)", async () => {
        const { container, store } = await mountSeq(AREA);
        const svg = seqSvgOf(container);
        mockSvgRect(svg, 0, 0);
        const p = computePaper(SEQ_W, SEQ_H, AREA.w, AREA.h, 1);
        const model = store.getState().file.model;
        const layout = computeSequenceLayout(createSequenceSample()[0], model);
        // At 100% both layouts fit the area, so the paper stays = area; make it observable by using zoom 200%:
        // base 646×2=1292 (overflows 1258), preview adds one row (+44) → 690×2=1380 → paper grows.
        await setZoom(container, "200%");
        const baseW = seqSvgOf(container).getAttribute("width");
        expect(baseW).toBe(String(SEQ_W * 2));
        mockSvgRect(seqSvgOf(container), 0, 0);
        const hit = container.querySelector('[data-seq-lifeline-hit="sp-customer"]') as Element;
        const from = { x: layout.lifelineX[0] + p.padX * 2, y: layout.headerBottom + 40 };
        await fireEvent.pointerDown(hit, { button: 0, clientX: from.x, clientY: from.y });
        await fireEvent.pointerMove(window, { clientX: from.x + 6, clientY: from.y + 2 });
        await fireEvent.pointerMove(window, { clientX: from.x + 120, clientY: from.y + 8 });
        await wait(5);
        const previewLayout = computeSequenceLayout({ ...createSequenceSample()[0], messages: [...createSequenceSample()[0].messages, { id: "__seq-draft__", kind: "sync", fromId: "sp-customer", toId: "sp-order", label: "……" }] }, model);
        expect(previewLayout.height).toBeGreaterThan(SEQ_H);
        expect(seqSvgOf(container).getAttribute("height")).toBe(String(Math.max(Math.round(previewLayout.height * 2), AREA.h)));
        // cancel → back to the base paper
        await fireEvent.keyDown(window, { key: "Escape" });
        await fireEvent.pointerUp(window, { clientX: from.x + 120, clientY: from.y + 8 });
        await wait(5);
        expect(seqSvgOf(container).getAttribute("width")).toBe(String(SEQ_W * 2));
        expect(seqSvgOf(container).getAttribute("height")).toBe(String(SEQ_H * 2));
    });
});
