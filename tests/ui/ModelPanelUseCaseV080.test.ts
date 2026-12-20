import { readFileSync } from "node:fs";
import { tick } from "svelte";
import { fireEvent, render, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computeUseCaseLayout, type UseCaseLayoutInfo } from "@/model/drawio/useCaseLayout";
import { useCaseLayoutConflicts } from "@/model/drawio/useCaseAvoidance";
import { createSampleProjectModel, createUseCaseSample } from "@/model/uml/sample";
import { createEmptyModel, type Model, type UseCaseDiagram } from "@/model/uml/types";
import UseCaseCanvas from "@/ui/UseCaseCanvas.svelte";
import { byTestId, mountPanel, useZh, wait } from "./helpers";

/** Shape of the `UcBoundaryCommit` payload emitted by UseCaseCanvas (exported type lives in the .svelte module). */
interface UcBoundaryCommit {
    kind: "move" | "resize";
    id: string;
    x: number;
    y: number;
    w?: number;
    h?: number;
    startLayout: UseCaseLayoutInfo;
}

// ---- v1.12 §21.2 / §21.3.2 / §21.3.4–§21.3.5 (0.8.0 D2): use case canvas ＋ handles, link drag
// highlights, drop-ok and boundary drag / 8-handle resize (live transient only; commits are D3) ----

let clock = 1000;
const originalElementFromPoint = document.elementFromPoint;

beforeEach(() => {
    clock = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    const doc = document as Document & { elementFromPoint?: (x: number, y: number) => Element | null };
    if (typeof doc.elementFromPoint !== "function") {
        Object.defineProperty(document, "elementFromPoint", { value: () => null, configurable: true, writable: true });
    }
    document.elementFromPoint = () => null;
});

afterEach(() => {
    vi.restoreAllMocks();
    document.elementFromPoint = originalElementFromPoint;
});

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

async function mountUc(model: Model = createSampleProjectModel()) {
    const mounted = await mountPanel({ model, debounceMs: 5 });
    const tabs = byTestId(mounted.container, "view-tab-usecase");
    await fireEvent.click(tabs);
    await waitFor(() => expect(mounted.container.querySelector(".uml-uc-diagram")).not.toBeNull());
    const svg = mounted.container.querySelector(".uml-uc-diagram") as SVGSVGElement;
    const uc = mounted.store.getState().file.model.useCase ?? { actors: [], boundaries: [], useCases: [], relations: [] };
    const layout = computeUseCaseLayout(uc);
    mockSvgRect(svg, layout.width, layout.height);
    return { ...mounted, svg, layout };
}

/** Settles pending Svelte updates after a real-time wait. */
async function after(ms: number): Promise<void> {
    await wait(ms);
    await tick();
}

/** Hover through the document-level pointermove listener (world point at zoom 1). */
async function hoverWorld(container: HTMLElement, wx: number, wy: number): Promise<void> {
    void container;
    await fireEvent.pointerMove(document, { clientX: wx, clientY: wy });
}

function visibleDots(container: HTMLElement): string[] {
    return Array.from(container.querySelectorAll(".uml-uc-diagram .uml-uc-lnk-dot.lnk-visible")).map((el) => el.getAttribute("data-uc-lnk-hit") ?? "");
}

function onHits(container: HTMLElement): string[] {
    return Array.from(container.querySelectorAll(".uml-uc-diagram .uml-uc-lnk-hit.is-on"))
        .map((el) => el.closest(".uml-uc-lnk-dot")?.getAttribute("data-uc-lnk-hit") ?? "")
        .filter(Boolean);
}

function dotEl(container: HTMLElement, key: string): Element {
    const el = container.querySelector(`.uml-uc-diagram [data-uc-lnk-hit="${key}"]`);
    if (!el) {
        throw new Error(`missing lnk dot ${key}`);
    }
    return el;
}

function bndRect(container: HTMLElement, id: string): { x: number; y: number; w: number; h: number } {
    const rect = container.querySelector(`.uml-uc-diagram [data-uc-boundary="${id}"] .uml-uc-bnd-box`)!;
    return {
        x: Number(rect.getAttribute("x")),
        y: Number(rect.getAttribute("y")),
        w: Number(rect.getAttribute("width")),
        h: Number(rect.getAttribute("height"))
    };
}

/** World top-left of a use case box, derived from the rendered ellipse centre (rx = w/2, ry = h/2). */
function ucBoxOf(container: HTMLElement, id: string): { x: number; y: number; w: number; h: number } {
    const el = container.querySelector(`.uml-uc-diagram [data-uc-usecase="${id}"] .uml-uc-usecase-shape`)!;
    const cx = Number(el.getAttribute("cx"));
    const cy = Number(el.getAttribute("cy"));
    const rx = Number(el.getAttribute("rx"));
    const ry = Number(el.getAttribute("ry"));
    return { x: cx - rx, y: cy - ry, w: rx * 2, h: ry * 2 };
}

async function press(target: Element, clientX: number, clientY: number): Promise<void> {
    await fireEvent.pointerDown(target, { button: 0, clientX, clientY });
    await fireEvent.pointerUp(window, { clientX, clientY });
}

function twoBoundaryModel(): Model {
    const model = createEmptyModel("双边界");
    model.useCase = {
        actors: [],
        boundaries: [
            { id: "b1", name: "边界一" },
            { id: "b2", name: "边界二" }
        ],
        useCases: [
            { id: "u1", name: "甲", boundaryId: "b1" },
            { id: "u2", name: "乙", boundaryId: "b2" }
        ],
        relations: []
    };
    return model;
}

/** Manual boundary 420×420 at (420,60) (natural 376×430) + a manual member uc-manage at (660,420). */
function overridesModel(): Model {
    const uc = createUseCaseSample();
    uc.layout = {
        boundaries: { "sb-shop": { x: 420, y: 60, w: 420, h: 480 } },
        useCases: { "uc-manage": { x: 660, y: 420 } }
    };
    const model = createEmptyModel("手动边界");
    model.useCase = uc;
    return model;
}

// ---------------------------------------------------------------------------
// A1 ＋ handle visibility (AC-287)
// ---------------------------------------------------------------------------

describe("A1 use case ＋ handle hover visibility (v1.12 §21.2.1, AC-287)", () => {
    it("renders 12 hidden handles by default; hovering an element box for 90ms shows only that element's handle (visible + hit on)", async () => {
        const { container } = await mountUc();
        expect(container.querySelectorAll(".uml-uc-lnk-dot")).toHaveLength(12);
        expect(visibleDots(container)).toEqual([]);
        expect(onHits(container)).toEqual([]);
        // hover ac-vip actor box (28,126,61×64) centre (58.5,158)
        await hoverWorld(container, 60, 158);
        await after(45);
        expect(visibleDots(container)).toEqual([]);
        await after(85);
        expect(visibleDots(container)).toEqual(["actor:ac-vip"]);
        expect(onHits(container)).toEqual(["actor:ac-vip"]);
    });

    it("a fast pass (< 90ms) does not flash a handle; the ＋ hit circle alone counts; moving A → B hides A at once and shows B after the intent delay", async () => {
        const { container } = await mountUc();
        // fast pass over use case uc-browse (box 217,82,112×46 → centre 273,105)
        await hoverWorld(container, 273, 105);
        await after(30);
        await hoverWorld(container, 110, 395);
        await after(200);
        expect(visibleDots(container)).toEqual([]);

        // the hit circle region alone (10px right of ac-paygate's handle at 86,245 — outside its box)
        await hoverWorld(container, 96, 245);
        await after(120);
        expect(visibleDots(container)).toEqual(["actor:ac-paygate"]);
        expect(onHits(container)).toEqual(["actor:ac-paygate"]);

        // moving to another element (uc-browse): A hides at once, B follows after 90ms
        await hoverWorld(container, 273, 105);
        await after(20);
        expect(visibleDots(container)).toEqual([]);
        await after(110);
        expect(visibleDots(container)).toEqual(["usecase:uc-browse"]);
    });

    it("leaving keeps the handle for 400ms; returning within the grace restores it without a new delay; leaving for good hides it", async () => {
        const { container } = await mountUc();
        await hoverWorld(container, 60, 158);
        await after(130);
        expect(visibleDots(container)).toEqual(["actor:ac-vip"]);
        // leave → grace 400ms
        await hoverWorld(container, 110, 395);
        await after(250);
        expect(visibleDots(container)).toEqual(["actor:ac-vip"]);
        // return within the grace → stays visible
        await hoverWorld(container, 60, 158);
        await after(250);
        expect(visibleDots(container)).toEqual(["actor:ac-vip"]);
        // leave for good → hidden after the grace
        await hoverWorld(container, 110, 395);
        await after(470);
        expect(visibleDots(container)).toEqual([]);
        expect(onHits(container)).toEqual([]);
    });

    it("touch / no-hover fallback (A4): the selected element's dot carries .is-sel and the stylesheet reveals it only under @media (hover: none)", async () => {
        const { container } = await mountUc();
        const sel = () => Array.from(container.querySelectorAll(".uml-uc-lnk-dot.is-sel")).map((el) => el.getAttribute("data-uc-lnk-hit"));
        expect(sel()).toEqual([]);
        await press(container.querySelector('.uml-uc-diagram [data-uc-actor="ac-customer"]')!, 51, 60);
        await waitFor(() => expect(sel()).toEqual(["actor:ac-customer"]));
        // mouse selection alone never shows the handle (no .lnk-visible)
        expect(dotEl(container, "actor:ac-customer").classList.contains("lnk-visible")).toBe(false);
        await press(container.querySelector('.uml-uc-diagram [data-uc-usecase="uc-order"]')!, 413, 105);
        await waitFor(() => expect(sel()).toEqual(["usecase:uc-order"]));
        expect(visibleDots(container)).toEqual([]);
    });
});

describe("v1.12 CSS — use case ＋ handles / highlights / boundary handles", () => {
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

    it("hides the use case ＋ handle by default with a 120ms fade and closes the hit circle; .lnk-visible / .uc-lnk-source / touch .is-sel reveal it", () => {
        const dotIdx = scss.indexOf(".uml-uc-diagram .uml-uc-lnk-dot {");
        expect(dotIdx).toBeGreaterThanOrEqual(0);
        const dotBlock = braceBlock(scss, dotIdx);
        expect(dotBlock).toMatch(/opacity:\s*0;/);
        expect(dotBlock).toMatch(/pointer-events:\s*none;/);
        expect(dotBlock).toMatch(/transition:\s*opacity\s*0\.12s/);

        const hitIdx = scss.indexOf(".uml-uc-diagram .uml-uc-lnk-dot .uml-uc-lnk-hit {");
        expect(hitIdx).toBeGreaterThanOrEqual(0);
        expect(braceBlock(scss, hitIdx)).toMatch(/pointer-events:\s*none;/);

        const visIdx = scss.indexOf(".uml-uc-diagram .uml-uc-lnk-dot.lnk-visible,");
        expect(visIdx).toBeGreaterThanOrEqual(0);
        const visBlock = braceBlock(scss, visIdx);
        expect(visBlock).toContain(".uml-uc-diagram .uml-uc-lnk-dot.uc-lnk-source");
        expect(visBlock).toMatch(/opacity:\s*1;/);

        const onIdx = scss.indexOf(".uml-uc-diagram .uml-uc-lnk-dot.lnk-visible .uml-uc-lnk-hit.is-on {");
        expect(onIdx).toBeGreaterThanOrEqual(0);
        expect(braceBlock(scss, onIdx)).toMatch(/pointer-events:\s*all;/);

        expect(scss).toMatch(/@media\s*\(hover:\s*none\)\s*\{[^@]*\.uml-uc-diagram \.uml-uc-lnk-dot\.is-sel\s*\{[^}]*opacity:\s*1/);
        expect(scss).toMatch(/@media\s*\(hover:\s*none\)\s*\{[^@]*\.uml-uc-diagram \.uml-uc-lnk-dot\.is-sel \.uml-uc-lnk-hit\s*\{[^}]*pointer-events:\s*all/);
        expect(scss).not.toContain(".uml-uc-lnk-dot:hover");
    });

    it("styles link-target highlights (lnk-ok / lnk-bad), the target boundary drop-ok and boundary handle dots", () => {
        const ok = scss.indexOf(".uml-uc-diagram .uml-uc-actor.lnk-ok,");
        expect(ok).toBeGreaterThanOrEqual(0);
        const okBlock = braceBlock(scss, ok);
        expect(okBlock).toContain(".uml-uc-diagram .uml-uc-usecase.lnk-ok");
        expect(okBlock).toMatch(/drop-shadow\(0 0 4px rgba\(37,\s*99,\s*235,\s*0\.95\)\)/);
        const bad = scss.indexOf(".uml-uc-diagram .uml-uc-actor.lnk-bad,");
        expect(bad).toBeGreaterThanOrEqual(0);
        expect(braceBlock(scss, bad)).toMatch(/drop-shadow\(0 0 4px rgba\(220,\s*38,\s*38,\s*0\.9\)\)/);

        const drop = scss.indexOf(".uml-uc-diagram .uml-uc-boundary.drop-ok .uml-uc-bnd-box {");
        expect(drop).toBeGreaterThanOrEqual(0);
        const dropBlock = braceBlock(scss, drop);
        expect(dropBlock).toMatch(/stroke:\s*#2563eb;/);
        expect(dropBlock).toMatch(/stroke-width:\s*2\.4;/);
        expect(dropBlock).toMatch(/stroke-dasharray:\s*6 4;/);
        expect(dropBlock).toMatch(/rgba\(37,\s*99,\s*235,\s*0\.09\)/);

        const dot = scss.indexOf(".uml-uc-diagram .uml-uc-bnd-handle-dot {");
        expect(dot).toBeGreaterThanOrEqual(0);
        expect(braceBlock(scss, dot)).toMatch(/pointer-events:\s*none;/);
    });
});

// ---------------------------------------------------------------------------
// A2 size & position (AC-288)
// ---------------------------------------------------------------------------

describe("A2 use case ＋ handle size & position (v1.12 §21.2.2, AC-288)", () => {
    function radii(container: HTMLElement, key: string): { vis: number; hit: number; cx: number; cy: number } {
        const dot = dotEl(container, key);
        const circles = dot.querySelectorAll("circle");
        const vis = circles[0];
        const hit = circles[circles.length - 1];
        return {
            vis: Number(vis.getAttribute("r")),
            hit: Number(hit.getAttribute("r")),
            cx: Number(hit.getAttribute("cx")),
            cy: Number(hit.getAttribute("cy"))
        };
    }

    it("visible radius 8.5px / hit radius 12px, screen-constant at 100% / 75% / 200% zoom; positions stay at the right-edge midpoint", async () => {
        const { container } = await mountUc();
        const actor = radii(container, "actor:ac-customer");
        expect(actor.vis).toBe(8.5);
        expect(actor.hit).toBe(12);
        // actor handle: right edge (28+46=74), icon mid-line (28+21=49)
        expect([actor.cx, actor.cy]).toEqual([74, 49]);
        const usecase = radii(container, "usecase:uc-browse");
        expect(usecase.vis).toBe(8.5);
        expect(usecase.hit).toBe(12);
        // use case handle: ellipse right edge (217+112=329), vertical midpoint (82+23=105)
        expect([usecase.cx, usecase.cy]).toEqual([329, 105]);
        expect(dotEl(container, "usecase:uc-browse").querySelector(".uml-uc-lnk-hit")?.classList.contains("is-on")).toBe(false);

        const zoomed = async (clicks: "out" | "in", expectedPct: string, z: number) => {
            await fireEvent.click(container.querySelector(clicks === "out" ? "#uml-zoom-out" : "#uml-zoom-in") as HTMLElement);
            await waitFor(() => expect(byTestId(container, "zoom-pct").textContent).toBe(expectedPct));
            const r = radii(container, "usecase:uc-browse");
            expect(Math.abs(r.vis * z - 8.5)).toBeLessThanOrEqual(0.15);
            expect(Math.abs(r.hit * z - 12)).toBeLessThanOrEqual(0.05);
        };
        await zoomed("out", "75%", 0.75);
        await zoomed("in", "100%", 1);
        await zoomed("in", "125%", 1.25);
        await zoomed("in", "150%", 1.5);
        await zoomed("in", "200%", 2);
    });
});

// ---------------------------------------------------------------------------
// A3 link drag: ghost from element centre + dot, lnk-ok / lnk-bad (AC-289–291)
// ---------------------------------------------------------------------------

describe("A3 use case link drag — ghost line, target highlights (v1.12 §21.2.3, AC-289–291)", () => {
    it("ghost runs from the source element centre to the pointer with an end dot; illegal (duplicate / self) target → lnk-bad + red ghost; leaving clears the highlight", async () => {
        const { container, store } = await mountUc();
        const lnk = dotEl(container, "usecase:uc-order");
        const shipEl = container.querySelector('.uml-uc-diagram [data-uc-usecase="uc-ship"]') as Element;
        const orderEl = container.querySelector('.uml-uc-diagram [data-uc-usecase="uc-order"]') as Element;
        let eip: Element | null = null;
        document.elementFromPoint = () => eip;
        clock += 10000;
        await fireEvent.pointerDown(lnk, { button: 0, clientX: 469, clientY: 105 });
        await fireEvent.pointerMove(window, { clientX: 480, clientY: 150 });
        await waitFor(() => expect(container.querySelector('[data-testid="uc-link-ghost"]')).not.toBeNull());
        const ghost = () => container.querySelector('[data-testid="uc-link-ghost"]') as Element;
        const gline = () => ghost().querySelector("line")!;
        const gdot = () => ghost().querySelector("circle")!;
        // uc-order box 357,82,112×46 → centre (413,105); pointer (480,150)
        expect([gline().getAttribute("x1"), gline().getAttribute("y1"), gline().getAttribute("x2"), gline().getAttribute("y2")]).toEqual(["413", "105", "480", "150"]);
        expect(gline().getAttribute("stroke")).toBe("#2563eb");
        expect(gline().getAttribute("stroke-width")).toBe("2");
        expect(gline().getAttribute("stroke-dasharray")).toBe("5 4");
        expect([gdot().getAttribute("cx"), gdot().getAttribute("cy"), gdot().getAttribute("r"), gdot().getAttribute("fill")]).toEqual(["480", "150", "4", "#2563eb"]);
        // source stays visible (.uc-lnk-source)
        expect(dotEl(container, "usecase:uc-order").classList.contains("uc-lnk-source")).toBe(true);

        // duplicate INCLUDE (uc-order → uc-ship already exists): red ghost + lnk-bad on the target
        eip = shipEl;
        await fireEvent.pointerMove(window, { clientX: 413, clientY: 177 });
        await waitFor(() => expect(shipEl.classList.contains("lnk-bad")).toBe(true));
        expect(shipEl.classList.contains("lnk-ok")).toBe(false);
        expect(gline().getAttribute("stroke")).toBe("#dc2626");
        expect(gdot().getAttribute("fill")).toBe("#dc2626");

        // self target: red highlight on the source itself, previous target cleared
        eip = orderEl;
        await fireEvent.pointerMove(window, { clientX: 430, clientY: 112 });
        await waitFor(() => expect(orderEl.classList.contains("lnk-bad")).toBe(true));
        expect(shipEl.classList.contains("lnk-bad")).toBe(false);
        expect(orderEl.classList.contains("lnk-ok")).toBe(false);

        // leave all targets: highlight cleared, ghost back to the main colour
        eip = null;
        await fireEvent.pointerMove(window, { clientX: 500, clientY: 300 });
        await waitFor(() => expect(container.querySelector(".uml-uc-diagram .lnk-ok, .uml-uc-diagram .lnk-bad")).toBeNull());
        expect(gline().getAttribute("stroke")).toBe("#2563eb");

        // drop on blank: hint toast, nothing created, ghost / highlight / pin cleared
        await fireEvent.pointerUp(window, { clientX: 500, clientY: 300 });
        await waitFor(() => expect(byTestId(container, "toast").textContent).toBe("拖到另一个参与者或用例上松开即可建立关系"));
        expect(store.getState().file.model.useCase!.relations).toHaveLength(10);
        expect(container.querySelector('[data-testid="uc-link-ghost"]')).toBeNull();
        expect(container.querySelector(".uml-uc-diagram .lnk-ok, .uml-uc-diagram .lnk-bad")).toBeNull();
        expect(container.querySelector(".uml-uc-diagram .uc-lnk-source")).toBeNull();
    });

    it("legal target → lnk-ok (blue), release creates the relation; invalid release → failed toast and no residual highlight; Esc cancels and clears everything", async () => {
        const { container, store } = await mountUc();
        const orderEl = container.querySelector('.uml-uc-diagram [data-uc-usecase="uc-order"]') as Element;
        let eip: Element | null = orderEl;
        document.elementFromPoint = () => eip;

        // duplicate target: uc-order → uc-ship already exists (ur-order-ship INCLUDE) → lnk-bad, failed toast on release, no residual highlight
        eip = shipElOf(container);
        clock += 10000;
        await fireEvent.pointerDown(dotEl(container, "usecase:uc-order"), { button: 0, clientX: 469, clientY: 105 });
        await fireEvent.pointerMove(window, { clientX: 413, clientY: 177 });
        await waitFor(() => expect(shipElOf(container).classList.contains("lnk-bad")).toBe(true));
        await fireEvent.pointerUp(window, { clientX: 413, clientY: 177 });
        await waitFor(() => expect(byTestId(container, "toast").textContent).toContain("无法建立关系"));
        expect(store.getState().file.model.useCase!.relations).toHaveLength(10);
        expect(container.querySelector(".uml-uc-diagram .lnk-ok, .uml-uc-diagram .lnk-bad")).toBeNull();
        expect(container.querySelector('[data-testid="uc-link-ghost"]')).toBeNull();

        // legal target uc-order → lnk-ok → released → INCLUDE created (uc-pay → uc-order)
        eip = orderEl;
        clock += 10000;
        await fireEvent.pointerDown(dotEl(container, "usecase:uc-pay"), { button: 0, clientX: 329, clientY: 177 });
        await fireEvent.pointerMove(window, { clientX: 413, clientY: 105 });
        await waitFor(() => expect(orderEl.classList.contains("lnk-ok")).toBe(true));
        expect(orderEl.classList.contains("lnk-bad")).toBe(false);
        await fireEvent.pointerUp(window, { clientX: 413, clientY: 105 });
        await waitFor(() => expect(store.getState().file.model.useCase!.relations).toHaveLength(11));
        expect(store.getState().file.model.useCase!.relations[10]).toMatchObject({ kind: "INCLUDE", fromId: "uc-pay", toId: "uc-order" });
        expect(container.querySelector(".uml-uc-diagram .lnk-ok, .uml-uc-diagram .lnk-bad")).toBeNull();

        // Esc cancels an in-flight link drag: ghost, highlight and pin cleared, nothing created
        const queryEl2 = container.querySelector('.uml-uc-diagram [data-uc-usecase="uc-query"]') as Element;
        eip = queryEl2;
        clock += 10000;
        await fireEvent.pointerDown(dotEl(container, "usecase:uc-pay"), { button: 0, clientX: 329, clientY: 177 });
        await fireEvent.pointerMove(window, { clientX: 413, clientY: 249 });
        await waitFor(() => expect(queryEl2.classList.contains("lnk-ok")).toBe(true));
        await fireEvent.keyDown(window, { key: "Escape" });
        await waitFor(() => expect(container.querySelector('[data-testid="uc-link-ghost"]')).toBeNull());
        expect(container.querySelector(".uml-uc-diagram .lnk-ok, .uml-uc-diagram .lnk-bad")).toBeNull();
        expect(container.querySelector(".uml-uc-diagram .uc-lnk-source")).toBeNull();
        expect(store.getState().file.model.useCase!.relations).toHaveLength(11);
    });
});

function shipElOf(container: HTMLElement): Element {
    return container.querySelector('.uml-uc-diagram [data-uc-usecase="uc-ship"]') as Element;
}

// ---------------------------------------------------------------------------
// B2 target boundary highlight while dragging a use case (AC-295)
// ---------------------------------------------------------------------------

describe("B2 target boundary highlight drop-ok (v1.12 §21.3.2, AC-295)", () => {
    it("highlights the boundary under the pointer when it differs from the start boundary; original / outside / release clear it", async () => {
        const { container } = await mountUc(twoBoundaryModel());
        const b1 = () => container.querySelector('.uml-uc-diagram [data-uc-boundary="b1"]') as Element;
        const b2 = () => container.querySelector('.uml-uc-diagram [data-uc-boundary="b2"]') as Element;
        const u1 = container.querySelector('.uml-uc-diagram [data-uc-usecase="u1"]') as Element;
        // b1 auto box (28,28,220×124) with member u1 at (52,82,112×46); b2 auto box (292,28,220×124) with u2 at (316,82)
        expect(bndRect(container, "b1")).toEqual({ x: 28, y: 28, w: 220, h: 124 });
        expect(bndRect(container, "b2")).toEqual({ x: 292, y: 28, w: 220, h: 124 });

        clock += 10000;
        await fireEvent.pointerDown(u1, { button: 0, clientX: 108, clientY: 105 });
        // still over the start boundary (move by +20,+10 → pointer inside frozen b1) → no highlight
        await fireEvent.pointerMove(window, { clientX: 128, clientY: 115 });
        expect(b1().classList.contains("drop-ok")).toBe(false);
        expect(b2().classList.contains("drop-ok")).toBe(false);
        // move the pointer into b2 (frozen box 292..512 × 28..152) → b2 drop-ok, b1 not
        await fireEvent.pointerMove(window, { clientX: 400, clientY: 100 });
        await waitFor(() => expect(b2().classList.contains("drop-ok")).toBe(true));
        expect(b1().classList.contains("drop-ok")).toBe(false);
        // back to b1 → highlight cleared
        await fireEvent.pointerMove(window, { clientX: 120, clientY: 100 });
        await waitFor(() => expect(b2().classList.contains("drop-ok")).toBe(false));
        expect(b1().classList.contains("drop-ok")).toBe(false);
        // to b2 again, then release there → re-parented and the highlight is gone
        await fireEvent.pointerMove(window, { clientX: 400, clientY: 100 });
        await waitFor(() => expect(b2().classList.contains("drop-ok")).toBe(true));
        await fireEvent.pointerUp(window, { clientX: 400, clientY: 100 });
        await waitFor(() => expect(container.querySelector(".uml-uc-diagram .drop-ok")).toBeNull());
    });
});

// ---------------------------------------------------------------------------
// B4-A boundary drag & 8-handle resize (canvas live preview only — AC-297–300)
// ---------------------------------------------------------------------------

describe("B4-A boundary drag — live preview, frozen others, Esc / cancel / zoom restore (v1.12 §21.3.4, AC-297–299)", () => {
    it("dragging the boundary title band moves the boundary and its members live without writing the store; other shapes stay put", async () => {
        const { container, store } = await mountUc();
        const before = structuredClone(store.getState().file.model);
        const b = container.querySelector('.uml-uc-diagram [data-uc-boundary="sb-shop"]') as Element;
        const customerRect = () => container.querySelector('.uml-uc-diagram [data-uc-actor="ac-customer"] .uml-uc-actor-bg')!;
        const customerBefore = [customerRect().getAttribute("x"), customerRect().getAttribute("y")];
        expect(bndRect(container, "sb-shop")).toEqual({ x: 193, y: 28, w: 300, h: 340 });

        clock += 10000;
        await fireEvent.pointerDown(b, { button: 0, clientX: 300, clientY: 42 });
        await waitFor(() => expect(container.querySelector('[data-uc-bnd-handles="sb-shop"]')).not.toBeNull());
        expect(container.querySelectorAll('[data-uc-bnd-handle^="sb-shop|"]')).toHaveLength(8);
        // sub-threshold move (3px < 5px) does not move anything
        await fireEvent.pointerMove(window, { clientX: 303, clientY: 45 });
        expect(bndRect(container, "sb-shop")).toEqual({ x: 193, y: 28, w: 300, h: 340 });
        // +30,+20: boundary follows 1:1; auto members follow the origin; other shapes stay
        await fireEvent.pointerMove(window, { clientX: 330, clientY: 62 });
        await waitFor(() => expect(bndRect(container, "sb-shop")).toEqual({ x: 223, y: 48, w: 300, h: 340 }));
        expect(ucBoxOf(container, "uc-browse")).toEqual({ x: 247, y: 102, w: 112, h: 46 });
        expect(ucBoxOf(container, "uc-manage")).toEqual({ x: 387, y: 318, w: 112, h: 46 });
        expect([customerRect().getAttribute("x"), customerRect().getAttribute("y")]).toEqual(customerBefore);
        expect(store.getState().file.model).toEqual(before);
        expect(container.querySelector(".uml-uc-diagram")?.classList.contains("is-dragging")).toBe(true);

        // Esc cancels: preview restored, nothing written
        await fireEvent.keyDown(window, { key: "Escape" });
        await waitFor(() => expect(bndRect(container, "sb-shop")).toEqual({ x: 193, y: 28, w: 300, h: 340 }));
        expect(ucBoxOf(container, "uc-browse")).toEqual({ x: 217, y: 82, w: 112, h: 46 });
        expect(container.querySelector(".uml-uc-diagram")?.classList.contains("is-dragging")).toBe(false);
        expect(store.getState().file.model).toEqual(before);
    });

    it("pointercancel and zoom change restore the preview without writing the store; a plain release commits the boundary (D3)", async () => {
        const { container, store } = await mountUc();
        const before = structuredClone(store.getState().file.model);
        const b = () => container.querySelector('.uml-uc-diagram [data-uc-boundary="sb-shop"]') as Element;
        const dragBy = async (dx: number, dy: number) => {
            clock += 10000;
            await fireEvent.pointerDown(b(), { button: 0, clientX: 300, clientY: 42 });
            await fireEvent.pointerMove(window, { clientX: 300 + dx, clientY: 42 + dy });
            await waitFor(() => expect(bndRect(container, "sb-shop")).toEqual({ x: 193 + dx, y: 28 + dy, w: 300, h: 340 }));
        };
        // pointercancel
        await dragBy(25, 15);
        await fireEvent.pointerCancel(window);
        await waitFor(() => expect(bndRect(container, "sb-shop")).toEqual({ x: 193, y: 28, w: 300, h: 340 }));
        expect(store.getState().file.model).toEqual(before);
        // zoom change interrupts the drag
        await dragBy(25, 15);
        await fireEvent.click(container.querySelector("#uml-zoom-out") as HTMLElement);
        await waitFor(() => expect(bndRect(container, "sb-shop")).toEqual({ x: 193, y: 28, w: 300, h: 340 }));
        expect(container.querySelector(".uml-uc-diagram")?.classList.contains("is-dragging")).toBe(false);
        expect(store.getState().file.model).toEqual(before);
        await fireEvent.click(container.querySelector("#uml-zoom-in") as HTMLElement);
        await waitFor(() => expect(byTestId(container, "zoom-pct").textContent).toBe("100%"));
        // plain release: D3 wires the commit layer → the boundary override is written and the boundary stays at the drop spot
        await dragBy(25, 15);
        await fireEvent.pointerUp(window, { clientX: 325, clientY: 57 });
        await waitFor(() => expect(bndRect(container, "sb-shop")).toEqual({ x: 218, y: 43, w: 300, h: 340 }));
        const after = store.getState().file.model.useCase!;
        expect(after.layout?.boundaries?.["sb-shop"]).toEqual({ x: 218, y: 43 });
        expect(after.layout?.actors?.["ac-customer"]).toEqual({ x: 28, y: 28 });
        expect(useCaseLayoutConflicts(after)).toEqual([]);
        expect(byTestId(container, "toast").textContent).toBe("已移动「电商订单系统」边界（位置已保存、导出同步；「重置布局」可恢复自动布局）");
    });

    it("manual member overrides follow a dragged boundary live by the same delta; auto members follow the origin", async () => {
        const { container, store } = await mountUc(overridesModel());
        const before = structuredClone(store.getState().file.model);
        expect(bndRect(container, "sb-shop")).toEqual({ x: 420, y: 60, w: 420, h: 480 });
        expect(ucBoxOf(container, "uc-manage")).toEqual({ x: 660, y: 420, w: 112, h: 46 });
        expect(ucBoxOf(container, "uc-browse")).toEqual({ x: 444, y: 114, w: 112, h: 46 });
        const b = container.querySelector('.uml-uc-diagram [data-uc-boundary="sb-shop"]') as Element;
        clock += 10000;
        await fireEvent.pointerDown(b, { button: 0, clientX: 450, clientY: 75 });
        await fireEvent.pointerMove(window, { clientX: 480, clientY: 95 }); // +30, +20
        await waitFor(() => expect(bndRect(container, "sb-shop")).toEqual({ x: 450, y: 80, w: 420, h: 480 }));
        expect(ucBoxOf(container, "uc-browse")).toEqual({ x: 474, y: 134, w: 112, h: 46 });
        expect(ucBoxOf(container, "uc-manage")).toEqual({ x: 690, y: 440, w: 112, h: 46 });
        expect(store.getState().file.model).toEqual(before);
        // D3 commit: on release the boundary and its manual member stay at the moved position; the
        // boundary override and the translated manual member are saved together.
        await fireEvent.pointerUp(window, { clientX: 480, clientY: 95 });
        await waitFor(() => expect(bndRect(container, "sb-shop")).toEqual({ x: 450, y: 80, w: 420, h: 480 }));
        expect(ucBoxOf(container, "uc-manage")).toEqual({ x: 690, y: 440, w: 112, h: 46 });
        expect(ucBoxOf(container, "uc-browse")).toEqual({ x: 474, y: 134, w: 112, h: 46 });
        const after = store.getState().file.model.useCase!;
        expect(after.layout?.boundaries?.["sb-shop"]).toEqual({ x: 450, y: 80, w: 420, h: 480 });
        expect(after.layout?.useCases?.["uc-manage"]).toEqual({ x: 690, y: 440 });
        expect(after.layout?.actors?.["ac-customer"]).toEqual({ x: 28, y: 28 });
        expect(useCaseLayoutConflicts(after)).toEqual([]);
    });
});

describe("B4-A boundary resize — 8 handles, directions, natural-size lower bound, 4000 cap (v1.12 §21.3.5, AC-300)", () => {
    async function selectBoundary(container: HTMLElement): Promise<void> {
        await press(container.querySelector('.uml-uc-diagram [data-uc-boundary="sb-shop"]')!, 450, 75);
        await waitFor(() => expect(container.querySelector('[data-uc-bnd-handles="sb-shop"]')).not.toBeNull());
    }

    async function resizeBy(container: HTMLElement, dir: string, from: { x: number; y: number }, dx: number, dy: number): Promise<void> {
        clock += 10000;
        const handle = container.querySelector(`[data-uc-bnd-handle="sb-shop|${dir}"]`) as Element;
        await fireEvent.pointerDown(handle, { button: 0, clientX: from.x, clientY: from.y });
        await fireEvent.pointerMove(window, { clientX: from.x + dx, clientY: from.y + dy });
    }

    it("shows 8 direction handles only for the selected boundary, under the ＋ layer (＋ hit has priority); handle dots are screen-constant ~8px", async () => {
        const { container } = await mountUc(overridesModel());
        expect(container.querySelector('[data-uc-bnd-handles="sb-shop"]')).toBeNull();
        await selectBoundary(container);
        const dirs = Array.from(container.querySelectorAll('[data-uc-bnd-handle^="sb-shop|"]')).map((el) => el.getAttribute("data-uc-bnd-handle")?.split("|")[1]);
        expect(dirs.sort()).toEqual(["e", "n", "ne", "nw", "s", "se", "sw", "w"]);
        // visible dot 8px at 100% zoom; hit area 20px
        const handle = container.querySelector('[data-uc-bnd-handle="sb-shop|e"]')!;
        const dot = handle.querySelector(".uml-uc-bnd-handle-dot")!;
        expect(Number(dot.getAttribute("width"))).toBe(8);
        expect(Number(handle.querySelector("rect")!.getAttribute("width"))).toBe(20);
        // the ＋ layer sits after the handles layer in DOM order → its hit circles win
        const handlesLayer = container.querySelector('[data-uc-bnd-handles="sb-shop"]')!;
        const lnkLayer = container.querySelector(".uml-uc-diagram .uml-uc-lnk-layer")!;
        expect(handlesLayer.compareDocumentPosition(lnkLayer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        // zoom 75%: dot stays screen-constant ~8px
        await fireEvent.click(container.querySelector("#uml-zoom-out") as HTMLElement);
        await waitFor(() => expect(byTestId(container, "zoom-pct").textContent).toBe("75%"));
        const dot75 = container.querySelector('[data-uc-bnd-handle="sb-shop|e"] .uml-uc-bnd-handle-dot')!;
        expect(Math.abs(Number(dot75.getAttribute("width")) * 0.75 - 8)).toBeLessThanOrEqual(0.5);
    });

    it("e / s / se change only the size (origin and members stay); lower bound = natural size (title-aware for empty boundaries); Esc restores the preview without writing the store", async () => {
        const { container, store } = await mountUc(overridesModel());
        const before = structuredClone(store.getState().file.model);
        await selectBoundary(container);
        // e handle: sub-threshold (2px < 3px) does nothing; +50 → w 420 → 470, origin (420,60) and members unchanged
        clock += 10000;
        await fireEvent.pointerDown(container.querySelector('[data-uc-bnd-handle="sb-shop|e"]') as Element, { button: 0, clientX: 840, clientY: 300 });
        await fireEvent.pointerMove(window, { clientX: 842, clientY: 300 });
        expect(bndRect(container, "sb-shop")).toEqual({ x: 420, y: 60, w: 420, h: 480 });
        await fireEvent.pointerMove(window, { clientX: 890, clientY: 300 });
        await waitFor(() => expect(bndRect(container, "sb-shop")).toEqual({ x: 420, y: 60, w: 470, h: 480 }));
        expect(ucBoxOf(container, "uc-browse")).toEqual({ x: 444, y: 114, w: 112, h: 46 });
        expect(ucBoxOf(container, "uc-manage")).toEqual({ x: 660, y: 420, w: 112, h: 46 });
        expect(store.getState().file.model).toEqual(before);
        // e −600 → shrinking stops at the natural width 376 (origin 420 stays); Esc cancels without a commit
        await fireEvent.pointerMove(window, { clientX: 840 - 600, clientY: 300 });
        await waitFor(() => expect(bndRect(container, "sb-shop")).toEqual({ x: 420, y: 60, w: 376, h: 480 }));
        await fireEvent.keyDown(window, { key: "Escape" });
        await waitFor(() => expect(bndRect(container, "sb-shop")).toEqual({ x: 420, y: 60, w: 420, h: 480 }));
        expect(store.getState().file.model).toEqual(before);

        // s +40 → h 480 → 520, members unchanged; s −600 → stops at the natural height 430; Esc cancels
        await resizeBy(container, "s", { x: 630, y: 540 }, 0, 40);
        await waitFor(() => expect(bndRect(container, "sb-shop")).toEqual({ x: 420, y: 60, w: 420, h: 520 }));
        expect(ucBoxOf(container, "uc-manage")).toEqual({ x: 660, y: 420, w: 112, h: 46 });
        await fireEvent.pointerMove(window, { clientX: 630, clientY: 540 - 600 });
        await waitFor(() => expect(bndRect(container, "sb-shop")).toEqual({ x: 420, y: 60, w: 420, h: 430 }));
        await fireEvent.keyDown(window, { key: "Escape" });
        await waitFor(() => expect(bndRect(container, "sb-shop")).toEqual({ x: 420, y: 60, w: 420, h: 480 }));
        expect(store.getState().file.model).toEqual(before);

        // se (+30,+20) → 450×500, origin unchanged; Esc cancels (the commit on release is asserted in the D3 commit tests)
        await resizeBy(container, "se", { x: 840, y: 540 }, 30, 20);
        await waitFor(() => expect(bndRect(container, "sb-shop")).toEqual({ x: 420, y: 60, w: 450, h: 500 }));
        expect(ucBoxOf(container, "uc-browse")).toEqual({ x: 444, y: 114, w: 112, h: 46 });
        await fireEvent.keyDown(window, { key: "Escape" });
        await waitFor(() => expect(bndRect(container, "sb-shop")).toEqual({ x: 420, y: 60, w: 420, h: 480 }));
        expect(store.getState().file.model).toEqual(before);
    });

    it("w / n / corner handles move the origin: auto members follow the origin, manual members move by the same delta; 4000 cap; Esc restores", async () => {
        const { container, store } = await mountUc(overridesModel());
        const before = structuredClone(store.getState().file.model);
        await selectBoundary(container);
        // w −40 → origin x 380, w 460; auto members −40, manual member −40
        await resizeBy(container, "w", { x: 420, y: 300 }, -40, 0);
        await waitFor(() => expect(bndRect(container, "sb-shop")).toEqual({ x: 380, y: 60, w: 460, h: 480 }));
        expect(ucBoxOf(container, "uc-browse")).toEqual({ x: 404, y: 114, w: 112, h: 46 });
        expect(ucBoxOf(container, "uc-manage")).toEqual({ x: 620, y: 420, w: 112, h: 46 });
        expect(store.getState().file.model).toEqual(before);
        // w +600 → origin moves right, width stops at the natural width 376 (right edge 840 stays): x 464, w 376
        await fireEvent.pointerMove(window, { clientX: 420 + 600, clientY: 300 });
        await waitFor(() => expect(bndRect(container, "sb-shop")).toEqual({ x: 464, y: 60, w: 376, h: 480 }));
        // Esc cancels and restores everything byte-for-byte (store untouched)
        await fireEvent.keyDown(window, { key: "Escape" });
        await waitFor(() => expect(bndRect(container, "sb-shop")).toEqual({ x: 420, y: 60, w: 420, h: 480 }));
        expect(ucBoxOf(container, "uc-manage")).toEqual({ x: 660, y: 420, w: 112, h: 46 });
        expect(store.getState().file.model).toEqual(before);

        // n −30 → y 30, h 510; auto members −30, manual member −30
        await resizeBy(container, "n", { x: 630, y: 60 }, 0, -30);
        await waitFor(() => expect(bndRect(container, "sb-shop")).toEqual({ x: 420, y: 30, w: 420, h: 510 }));
        expect(ucBoxOf(container, "uc-browse")).toEqual({ x: 444, y: 84, w: 112, h: 46 });
        expect(ucBoxOf(container, "uc-manage")).toEqual({ x: 660, y: 390, w: 112, h: 46 });
        // n +600 → bottom edge 540 stays, height stops at the natural height 430: y 110, h 430
        await fireEvent.pointerMove(window, { clientX: 630, clientY: 60 + 600 });
        await waitFor(() => expect(bndRect(container, "sb-shop")).toEqual({ x: 420, y: 110, w: 420, h: 430 }));
        await fireEvent.pointerCancel(window);
        await waitFor(() => expect(bndRect(container, "sb-shop")).toEqual({ x: 420, y: 60, w: 420, h: 480 }));

        // upper bound 4000: e +5000 → w 4000
        await resizeBy(container, "e", { x: 840, y: 300 }, 5000, 0);
        await waitFor(() => expect(bndRect(container, "sb-shop")).toEqual({ x: 420, y: 60, w: 4000, h: 480 }));
        await fireEvent.pointerCancel(window);
        await waitFor(() => expect(bndRect(container, "sb-shop")).toEqual({ x: 420, y: 60, w: 420, h: 480 }));

        // nw (−20,−10) → x 400, y 50, w 440, h 490; members shift (−20,−10); Esc cancels without a commit
        await resizeBy(container, "nw", { x: 420, y: 60 }, -20, -10);
        await waitFor(() => expect(bndRect(container, "sb-shop")).toEqual({ x: 400, y: 50, w: 440, h: 490 }));
        expect(ucBoxOf(container, "uc-browse")).toEqual({ x: 424, y: 104, w: 112, h: 46 });
        expect(ucBoxOf(container, "uc-manage")).toEqual({ x: 640, y: 410, w: 112, h: 46 });
        await fireEvent.keyDown(window, { key: "Escape" });
        await waitFor(() => expect(bndRect(container, "sb-shop")).toEqual({ x: 420, y: 60, w: 420, h: 480 }));
        expect(store.getState().file.model).toEqual(before);
    });
});

// ---------------------------------------------------------------------------
// D2 → D3 contract: the canvas emits the boundary commit payload (startLayout snapshot,
// preserved size on move, new size on resize, nothing on sub-threshold / cancel)
// ---------------------------------------------------------------------------

describe("boundary commit contract emitted by the canvas (D2 → D3)", () => {
    async function mountCanvas(uc: UseCaseDiagram, selection: { type: "boundary"; id: string } | null = null) {
        useZh();
        const onBoundaryCommit = vi.fn<(commit: UcBoundaryCommit) => void>();
        const rendered = render(UseCaseCanvas, {
            props: {
                useCase: uc,
                selection,
                zoom: 1,
                interactive: true,
                onSelect: vi.fn(),
                onMoveCommit: vi.fn(),
                onLinkCreated: vi.fn(),
                onOpenCreateMenu: vi.fn(),
                onOpenKindPicker: vi.fn(),
                onToast: vi.fn(),
                onRenameCommit: vi.fn(),
                onBoundaryCommit
            }
        });
        await tick();
        return { ...rendered, onBoundaryCommit };
    }

    it("move: emits { kind: 'move', x, y, preserved w/h, startLayout } on release; nothing for a sub-threshold press", async () => {
        const uc = createUseCaseSample();
        uc.layout = { boundaries: { "sb-shop": { x: 420, y: 60, w: 420, h: 480 } } };
        const { container, onBoundaryCommit } = await mountCanvas(uc);
        const b = () => container.querySelector(".uml-uc-boundary") as Element;
        // small press (2px) → selection only, no commit
        clock += 10000;
        await fireEvent.pointerDown(b(), { button: 0, clientX: 450, clientY: 75 });
        await fireEvent.pointerMove(window, { clientX: 452, clientY: 77 });
        await fireEvent.pointerUp(window, { clientX: 452, clientY: 77 });
        expect(onBoundaryCommit).not.toHaveBeenCalled();

        clock += 10000;
        await fireEvent.pointerDown(b(), { button: 0, clientX: 450, clientY: 75 });
        await fireEvent.pointerMove(window, { clientX: 480, clientY: 95 });
        await waitFor(() => expect(container.querySelector(".uml-uc-diagram")?.classList.contains("is-dragging")).toBe(true));
        await fireEvent.pointerUp(window, { clientX: 480, clientY: 95 });
        expect(onBoundaryCommit).toHaveBeenCalledTimes(1);
        const commit = onBoundaryCommit.mock.calls[0][0];
        expect(commit).toMatchObject({ kind: "move", id: "sb-shop", x: 450, y: 80, w: 420, h: 480 });
        expect(commit.startLayout.boundaryBoxes["sb-shop"]).toEqual({ x: 420, y: 60, w: 420, h: 480 });
        expect(commit.startLayout.shift).toEqual({ x: 0, y: 0 });
    });

    it("move of an automatic boundary: emits the drop origin only (no w/h) with the drag-start layout snapshot", async () => {
        const uc = createUseCaseSample();
        const { container, onBoundaryCommit } = await mountCanvas(uc);
        clock += 10000;
        await fireEvent.pointerDown(container.querySelector(".uml-uc-boundary") as Element, { button: 0, clientX: 300, clientY: 42 });
        await fireEvent.pointerMove(window, { clientX: 330, clientY: 62 });
        await fireEvent.pointerUp(window, { clientX: 330, clientY: 62 });
        expect(onBoundaryCommit).toHaveBeenCalledTimes(1);
        const commit = onBoundaryCommit.mock.calls[0][0];
        expect(commit).toMatchObject({ kind: "move", id: "sb-shop", x: 223, y: 48 });
        expect("w" in commit).toBe(false);
        expect("h" in commit).toBe(false);
        expect(commit.startLayout.boundaryBoxes["sb-shop"]).toEqual({ x: 193, y: 28, w: 300, h: 340 });
    });

    it("resize: emits the new { x, y, w, h } and the drag-start layout; cancel / pointercancel emit nothing", async () => {
        const uc = createUseCaseSample();
        uc.layout = { boundaries: { "sb-shop": { x: 420, y: 60, w: 420, h: 480 } }, useCases: { "uc-manage": { x: 660, y: 420 } } };
        const { container, onBoundaryCommit } = await mountCanvas(uc, { type: "boundary", id: "sb-shop" });
        const handle = (dir: string) => container.querySelector(`[data-uc-bnd-handle="sb-shop|${dir}"]`) as Element;
        clock += 10000;
        await fireEvent.pointerDown(handle("e"), { button: 0, clientX: 840, clientY: 300 });
        await fireEvent.pointerMove(window, { clientX: 890, clientY: 300 });
        await fireEvent.pointerUp(window, { clientX: 890, clientY: 300 });
        expect(onBoundaryCommit).toHaveBeenCalledTimes(1);
        const commit = onBoundaryCommit.mock.calls[0][0];
        expect(commit).toMatchObject({ kind: "resize", id: "sb-shop", x: 420, y: 60, w: 470, h: 480 });
        expect(commit.startLayout.boundaryBoxes["sb-shop"]).toEqual({ x: 420, y: 60, w: 420, h: 480 });

        // w handle: origin moves with the new size
        clock += 10000;
        await fireEvent.pointerDown(handle("w"), { button: 0, clientX: 420, clientY: 300 });
        await fireEvent.pointerMove(window, { clientX: 380, clientY: 300 });
        await fireEvent.pointerUp(window, { clientX: 380, clientY: 300 });
        expect(onBoundaryCommit).toHaveBeenCalledTimes(2);
        expect(onBoundaryCommit.mock.calls[1][0]).toMatchObject({ kind: "resize", id: "sb-shop", x: 380, y: 60, w: 460, h: 480 });

        // sub-threshold resize (2px) and pointercancel emit nothing
        clock += 10000;
        await fireEvent.pointerDown(handle("e"), { button: 0, clientX: 840, clientY: 300 });
        await fireEvent.pointerMove(window, { clientX: 842, clientY: 300 });
        await fireEvent.pointerUp(window, { clientX: 842, clientY: 300 });
        clock += 10000;
        await fireEvent.pointerDown(handle("e"), { button: 0, clientX: 840, clientY: 300 });
        await fireEvent.pointerMove(window, { clientX: 900, clientY: 300 });
        await fireEvent.pointerCancel(window);
        expect(onBoundaryCommit).toHaveBeenCalledTimes(2);
    });
});
