import { readFileSync } from "node:fs";
import { tick } from "svelte";
import { fireEvent, waitFor } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { computeClassLayout } from "@/model/drawio/classLayout";
import { addNote } from "@/model/uml/operations";
import { createSampleModel } from "@/model/uml/sample";
import { byTestId, mountPanel, queryByTestId, wait } from "./helpers";

// ---- v1.6 §13 (0.4.0 F2): ＋ handle hover grace + hit enhancement — AC-132–AC-141 ----

interface RectCtl {
    left: number;
    top: number;
    width: number;
    height: number;
}

function mockSvgRect(svg: SVGSVGElement): RectCtl {
    const ctl: RectCtl = { left: 0, top: 0, width: Number(svg.getAttribute("width")) || 0, height: Number(svg.getAttribute("height")) || 0 };
    vi.spyOn(svg, "getBoundingClientRect").mockImplementation(
        () =>
            ({
                left: ctl.left,
                top: ctl.top,
                width: ctl.width,
                height: ctl.height,
                right: ctl.left + ctl.width,
                bottom: ctl.top + ctl.height,
                x: ctl.left,
                y: ctl.top,
                toJSON: () => ({})
            }) as DOMRect
    );
    return ctl;
}

interface Geom {
    box: { x: number; y: number; w: number; h: number };
    headerH: number;
    /** Sample layout (page coordinates): ＋ centre = right edge at the title-band centre line. */
    cx: number;
    cy: number;
}

let geomCache: Map<string, Geom> | null = null;

function geom(id: string): Geom {
    if (!geomCache) {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        geomCache = new Map();
        for (const classifier of model.classifiers) {
            const box = layout.boxes[classifier.id];
            const metrics = layout.metrics[classifier.id];
            if (box && metrics) {
                geomCache.set(classifier.id, { box, headerH: metrics.headerH, cx: box.x + box.w, cy: box.y + metrics.headerH / 2 });
            }
        }
    }
    const g = geomCache.get(id);
    if (!g) {
        throw new Error(`no geometry for ${id}`);
    }
    return g;
}

function nodeEl(container: HTMLElement, id: string): Element {
    const el = container.querySelector(`.uml-diagram [data-node="${id}"]`);
    if (!el) {
        throw new Error(`node ${id} not found`);
    }
    return el;
}

function dotEl(container: HTMLElement, id: string): Element {
    const el = nodeEl(container, id).querySelector(".uml-lnk-dot");
    if (!el) {
        throw new Error(`link handle for ${id} not found`);
    }
    return el;
}

function hitEl(container: HTMLElement, id: string): Element {
    const el = container.querySelector(`.uml-diagram [data-lnk-hit="${id}"]`);
    if (!el) {
        throw new Error(`hit circle for ${id} not found`);
    }
    return el;
}

function visibleIds(container: HTMLElement): string[] {
    return Array.from(container.querySelectorAll(".uml-diagram .uml-node.lnk-visible")).map((el) => el.getAttribute("data-node") ?? "");
}

function onHits(container: HTMLElement): string[] {
    return Array.from(container.querySelectorAll(".uml-diagram .uml-lnk-hit.is-on")).map((el) => el.getAttribute("data-lnk-hit") ?? "");
}

function linkSources(container: HTMLElement): string[] {
    return Array.from(container.querySelectorAll(".uml-diagram .uml-node.lnk-source")).map((el) => el.getAttribute("data-node") ?? "");
}

/** Settles pending Svelte updates after a real-time wait. */
async function after(ms: number): Promise<void> {
    await wait(ms);
    await tick();
}

function pctZoom(container: HTMLElement): number {
    return parseInt(byTestId(container, "zoom-pct").textContent ?? "100", 10) / 100;
}

/** Page-coordinate point → client point under the mocked SVG rect (left/top 0). */
function toClient(ctl: RectCtl, container: HTMLElement, wx: number, wy: number): { clientX: number; clientY: number } {
    const z = pctZoom(container);
    return { clientX: ctl.left + wx * z, clientY: ctl.top + wy * z };
}

async function hoverWorld(ctl: RectCtl, container: HTMLElement, wx: number, wy: number): Promise<void> {
    await fireEvent.pointerMove(document, toClient(ctl, container, wx, wy));
}

async function hoverNode(ctl: RectCtl, container: HTMLElement, id: string): Promise<void> {
    const g = geom(id);
    await hoverWorld(ctl, container, g.box.x + g.box.w / 2, g.box.y + g.box.h / 2);
}

/** A page point outside every node box and every ＋ hit circle (inside the package frame only). */
async function moveToBlank(ctl: RectCtl, container: HTMLElement): Promise<void> {
    await hoverWorld(ctl, container, 380, 300);
}

async function setup() {
    const model = createSampleModel();
    const mounted = await mountPanel({ model });
    const svg = mounted.container.querySelector(".uml-diagram") as SVGSVGElement;
    const ctl = mockSvgRect(svg);
    return { ...mounted, svg, ctl };
}

let eipInstalled = false;

function setElementFromPoint(target: Element | null): void {
    Object.defineProperty(document, "elementFromPoint", { value: vi.fn(() => target), configurable: true, writable: true });
    eipInstalled = true;
}

async function pointerMoveTouch(clientX: number, clientY: number): Promise<void> {
    const ev = new MouseEvent("pointermove", { bubbles: true, clientX, clientY });
    Object.defineProperty(ev, "pointerType", { value: "touch" });
    document.dispatchEvent(ev);
    await tick();
}

afterEach(() => {
    geomCache = null;
    if (eipInstalled) {
        delete (document as unknown as { elementFromPoint?: unknown }).elementFromPoint;
        eipInstalled = false;
    }
    vi.restoreAllMocks();
});

describe("＋ link handle CSS (v1.6 §13 / AC-132, AC-136, AC-137, AC-139)", () => {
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

    it("hides the handle and closes every hit circle by default without intercepting clicks", () => {
        const dotIdx = scss.indexOf(".uml-diagram .uml-node .uml-lnk-dot {");
        expect(dotIdx).toBeGreaterThanOrEqual(0);
        const dotBlock = braceBlock(scss, dotIdx);
        expect(dotBlock).toMatch(/opacity:\s*0;/);
        expect(dotBlock).toMatch(/pointer-events:\s*none;/);
        expect(dotBlock).toMatch(/transition:\s*opacity\s*0\.12s/);
        expect(dotBlock).not.toMatch(/opacity:\s*0\.62/);

        const hitIdx = scss.indexOf(".uml-diagram .uml-lnk-hit {");
        expect(hitIdx).toBeGreaterThanOrEqual(0);
        const hitBlock = braceBlock(scss, hitIdx);
        expect(hitBlock).toMatch(/pointer-events:\s*none;/);
    });

    it("drives visibility through JS state classes — no CSS :hover rule remains (AC-133)", () => {
        expect(scss).not.toContain(".uml-node:hover .uml-lnk-dot");
        expect(scss).not.toMatch(/@media\s*\(hover:\s*hover\)\s*\{[^}]*lnk-dot/);
        const idx = scss.indexOf(".uml-diagram .uml-node.lnk-visible .uml-lnk-dot");
        expect(idx).toBeGreaterThanOrEqual(0);
        const block = braceBlock(scss, idx);
        expect(block).toContain(".uml-diagram .uml-node.lnk-source .uml-lnk-dot");
        expect(block).toMatch(/opacity:\s*1;/);
        expect(block).toMatch(/pointer-events:\s*all;/);
    });

    it("enables a hit circle only while its handle is shown (.is-on) or on no-hover devices for the selected node (.is-sel) (AC-137, AC-139)", () => {
        const onIdx = scss.indexOf(".uml-diagram .uml-lnk-hit.is-on {");
        expect(onIdx).toBeGreaterThanOrEqual(0);
        const onBlock = braceBlock(scss, onIdx);
        expect(onBlock).toMatch(/pointer-events:\s*all;/);
        expect(onBlock).toMatch(/cursor:\s*crosshair;/);

        const mediaIdx = scss.indexOf("@media (hover: none) {");
        expect(mediaIdx).toBeGreaterThanOrEqual(0);
        const mediaBlock = braceBlock(scss, mediaIdx);
        expect(mediaBlock).toContain(".uml-diagram .uml-node.is-selected .uml-lnk-dot");
        expect(mediaBlock).toMatch(/opacity:\s*1;/);
        expect(mediaBlock).toMatch(/pointer-events:\s*all;/);
        // The old always-on desktop rule "hover OR selected" is gone: .is-selected appears once, in the media block.
        expect(scss.split(".uml-node.is-selected .uml-lnk-dot").length - 1).toBe(1);
        // The no-hover highlight for the selected node's hit circle lives in its own media block.
        expect(scss).toMatch(/@media\s*\(hover:\s*none\)\s*\{\s*\.uml-diagram\s+\.uml-lnk-hit\.is-sel\s*\{[^}]*pointer-events:\s*all/);
    });

    it("keeps the F2 position: right edge at the title-band center line, 100% geometry identical", async () => {
        const { container } = await mountPanel({ model: createSampleModel() });
        const product = dotEl(container, "n-product");
        expect(product.getAttribute("transform")).toBe("translate(185,15)");
        expect(dotEl(container, "n-channel").getAttribute("transform")).toBe("translate(340,22)");
        // 100%: VIS_R 8.5, cross 3.8, stroke 1.6 / 1.7 — unchanged from 0.2.0.
        expect(product.querySelector("circle")?.getAttribute("r")).toBe("8.5");
        expect(product.querySelector("circle")?.getAttribute("stroke-width")).toBe("1.6");
        expect(product.querySelector("path")?.getAttribute("d")).toBe("M-3.8 0H3.8M0 -3.8V3.8");
        expect(product.querySelector("path")?.getAttribute("stroke-width")).toBe("1.7");
        // Hit circle: centre on the right edge at the title-band centre line, radius 12 (24px diameter).
        const hit = hitEl(container, "n-product");
        expect([hit.getAttribute("cx"), hit.getAttribute("cy"), hit.getAttribute("r")]).toEqual(["587", "77", "12"]);
    });
});

describe("hover-intent and delayed hide (AC-133, AC-134)", () => {
    it("waits ~90ms before showing only the hovered node's handle (hover-intent, AC-133)", async () => {
        const { container, ctl } = await setup();
        await hoverNode(ctl, container, "n-order");
        // Immediately after the pointer arrives nothing is shown yet (hover-intent still counting).
        expect(visibleIds(container)).toEqual([]);
        expect(onHits(container)).toEqual([]);
        await after(120);
        expect(visibleIds(container)).toEqual(["n-order"]);
        expect(onHits(container)).toEqual(["n-order"]);
        expect(linkSources(container)).toEqual([]);
    });

    it("never flashes on a quick pass; moving A → B hides A at once and shows B after ~90ms (AC-133)", async () => {
        const { container, ctl } = await setup();
        // Quick pass: in and out before the 90ms intent elapses.
        await hoverNode(ctl, container, "n-order");
        await hoverNode(ctl, container, "n-product");
        expect(visibleIds(container)).toEqual([]);
        await moveToBlank(ctl, container);
        await after(130);
        expect(visibleIds(container)).toEqual([]);

        // A → B.
        await hoverNode(ctl, container, "n-order");
        await after(120);
        expect(visibleIds(container)).toEqual(["n-order"]);
        await hoverNode(ctl, container, "n-product");
        expect(visibleIds(container)).toEqual([]);
        expect(onHits(container)).toEqual([]);
        await after(120);
        expect(visibleIds(container)).toEqual(["n-product"]);
        expect(onHits(container)).toEqual(["n-product"]);
    });

    it("keeps the handle visible for 400ms after leaving and cancels the hide on a grace-period return (AC-134)", async () => {
        const { container, ctl } = await setup();
        await hoverNode(ctl, container, "n-order");
        await after(120);
        expect(visibleIds(container)).toEqual(["n-order"]);

        await moveToBlank(ctl, container);
        await after(170);
        expect(visibleIds(container)).toEqual(["n-order"]); // 170ms: still in the grace period
        await after(110);
        expect(visibleIds(container)).toEqual(["n-order"]); // ~280ms: still shown
        await after(170);
        expect(visibleIds(container)).toEqual([]); // ~450ms: grace expired → class removed (CSS fades over 120ms)
        expect(onHits(container)).toEqual([]);

        // Grace-period recovery: returning to the node keeps the handle without a flash or a re-timed show.
        await hoverNode(ctl, container, "n-order");
        await after(120);
        expect(visibleIds(container)).toEqual(["n-order"]);
        await moveToBlank(ctl, container);
        await after(200);
        expect(visibleIds(container)).toEqual(["n-order"]); // still in grace
        await hoverNode(ctl, container, "n-order"); // back within 400ms → hide cancelled, stays visible
        await after(260);
        expect(visibleIds(container)).toEqual(["n-order"]); // would have hidden by now without the cancel
        await moveToBlank(ctl, container);
        await after(170);
        expect(visibleIds(container)).toEqual(["n-order"]);
        await after(280);
        expect(visibleIds(container)).toEqual([]);
    });

    it("treats pointerleave, window blur and a canvas scroll away from the node as leaving (AC-134)", async () => {
        const { container, ctl } = await setup();
        // pointerleave on the documentElement
        await hoverNode(ctl, container, "n-order");
        await after(120);
        expect(visibleIds(container)).toEqual(["n-order"]);
        await fireEvent.pointerLeave(document.documentElement);
        await after(170);
        expect(visibleIds(container)).toEqual(["n-order"]);
        await after(300);
        expect(visibleIds(container)).toEqual([]);

        // window blur
        await hoverNode(ctl, container, "n-order");
        await after(120);
        expect(visibleIds(container)).toEqual(["n-order"]);
        window.dispatchEvent(new Event("blur"));
        await tick();
        await after(170);
        expect(visibleIds(container)).toEqual(["n-order"]);
        await after(300);
        expect(visibleIds(container)).toEqual([]);

        // scrolling the diagram under a stationary pointer so it no longer sits on the node
        await hoverNode(ctl, container, "n-order");
        await after(120);
        expect(visibleIds(container)).toEqual(["n-order"]);
        ctl.top -= 600;
        await fireEvent.scroll(container.querySelector(".uml-canvas-scroll") as HTMLElement);
        await tick();
        await after(170);
        expect(visibleIds(container)).toEqual(["n-order"]);
        await after(300);
        expect(visibleIds(container)).toEqual([]);
    });
});

describe("judgement set = node box ∪ ＋ hit circle r 12 (AC-135)", () => {
    it("shows at 11px outside the box, hides at 16px after the grace, and stays visible along the inside → handle path", async () => {
        const { container, ctl } = await setup();
        const g = geom("n-order-item"); // box (44,62) 152×102; ＋ centre (196,77); clear space to the right
        // 16px right of the ＋ centre (outside the 12px circle) → never shows.
        await hoverWorld(ctl, container, g.cx + 16, g.cy);
        await after(120);
        expect(visibleIds(container)).toEqual([]);
        // 11px right of the ＋ centre (outside the box, inside the circle) → shows.
        await hoverWorld(ctl, container, g.cx + 11, g.cy);
        await after(120);
        expect(visibleIds(container)).toEqual(["n-order-item"]);
        // Stepping out to 16px starts the 400ms grace: still shown at ~170ms, hidden by ~460ms.
        await hoverWorld(ctl, container, g.cx + 16, g.cy);
        await after(170);
        expect(visibleIds(container)).toEqual(["n-order-item"]);
        await after(310);
        expect(visibleIds(container)).toEqual([]);

        // From inside the box, moving across the right edge onto the handle never drops the handle.
        await hoverNode(ctl, container, "n-order-item");
        await after(120);
        expect(visibleIds(container)).toEqual(["n-order-item"]);
        for (const dx of [-20, -4, 2, 6, 11]) {
            await hoverWorld(ctl, container, g.cx + dx, g.cy);
            expect(visibleIds(container)).toEqual(["n-order-item"]);
            expect(onHits(container)).toEqual(["n-order-item"]);
        }
        await after(150); // no hide timer was ever started along the path
        expect(visibleIds(container)).toEqual(["n-order-item"]);
    });

    it("note labels and the dashed-note hit area win over the node underneath (备注优先, AC-135)", async () => {
        const { container, ctl } = await setup();
        const noteLabel = document.createElement("div");
        noteLabel.setAttribute("data-note", "nt-1");
        setElementFromPoint(noteLabel);
        await hoverNode(ctl, container, "n-order");
        await after(130);
        expect(visibleIds(container)).toEqual([]);
        expect(onHits(container)).toEqual([]);

        const noteLink = document.createElement("div");
        noteLink.setAttribute("data-note-link", "nt-1");
        setElementFromPoint(noteLink);
        await hoverNode(ctl, container, "n-order");
        await after(130);
        expect(visibleIds(container)).toEqual([]);

        // Without a note under the pointer the same hover shows the handle again.
        setElementFromPoint(null);
        await hoverNode(ctl, container, "n-order");
        await after(120);
        expect(visibleIds(container)).toEqual(["n-order"]);
    });
});

describe("selected-state priority and layer order (AC-137)", () => {
    it("orders SVG layers: bounded contexts → edges → nodes → bounded context handles → node handles → ＋ hit layer → notes", async () => {
        const model = createSampleModel();
        addNote(model, "classifier", "n-order", "备注一");
        const { container } = await mountPanel({ model });
        const svg = container.querySelector(".uml-diagram") as SVGSVGElement;
        const idx = (selector: string): number => Array.from(svg.children).findIndex((el) => el.matches(selector));

        // Package selected: package handles below the ＋ hit layer.
        await fireEvent.click(container.querySelector('[data-sel="package:pkg-order"]') as HTMLElement);
        expect(idx("[data-pkg-handles]")).toBeGreaterThanOrEqual(0);
        expect(idx(".uml-lnk-hit-layer")).toBeGreaterThan(idx("[data-pkg-handles]"));

        // Classifier selected: 8 resize handles below the ＋ hit layer; notes stay topmost.
        await fireEvent.click(container.querySelector('[data-sel="classifier:n-order-item"]') as HTMLElement);
        const iNode = idx('.uml-node[data-node="n-order-item"]');
        const iNodeHandles = idx("[data-node-handles]");
        const iHitLayer = idx(".uml-lnk-hit-layer");
        const noteIndexes = Array.from(svg.children)
            .map((el, index) => (el.matches("[data-note], [data-note-link]") ? index : -1))
            .filter((index) => index >= 0);
        expect(noteIndexes.length).toBeGreaterThan(0);
        expect(idx(".uml-pkg-frame")).toBeGreaterThanOrEqual(0);
        expect(idx("[data-edge]")).toBeGreaterThanOrEqual(0);
        expect(iNode).toBeGreaterThan(idx("[data-edge]"));
        expect(iNodeHandles).toBeGreaterThan(iNode);
        expect(iHitLayer).toBeGreaterThan(iNodeHandles);
        expect(Math.min(...noteIndexes)).toBeGreaterThan(iHitLayer);
    });

    it("in the 12px hot circle the ＋ wins over the ne resize handle; the non-overlapping se handle still resizes (AC-137)", async () => {
        const model = createSampleModel();
        const { container, store } = await mountPanel({ model });
        const svg = container.querySelector(".uml-diagram") as SVGSVGElement;
        const ctl = mockSvgRect(svg);
        const g = geom("n-order-item");

        await fireEvent.click(container.querySelector('[data-sel="classifier:n-order-item"]') as HTMLElement);
        expect(container.querySelector('[data-node-handles="n-order-item"]')).not.toBeNull();
        await hoverNode(ctl, container, "n-order-item");
        await after(120);
        expect(visibleIds(container)).toEqual(["n-order-item"]);
        expect(hitEl(container, "n-order-item").classList.contains("is-on")).toBe(true);

        // Overlap geometry: the ne handle hit rect covers the point 11.3px above the ＋ centre.
        const neRect = container.querySelector('[data-node-handles="n-order-item"] [data-node-handle="ne"] [data-role="handle-hit"]') as Element;
        const rx = Number(neRect.getAttribute("x"));
        const ry = Number(neRect.getAttribute("y"));
        const rw = Number(neRect.getAttribute("width"));
        const rh = Number(neRect.getAttribute("height"));
        const px = g.cx;
        const py = g.cy - 11.3;
        expect(px).toBeGreaterThanOrEqual(rx);
        expect(px).toBeLessThanOrEqual(rx + rw);
        expect(py).toBeGreaterThanOrEqual(ry);
        expect(py).toBeLessThanOrEqual(ry + rh);
        expect(Math.hypot(px - g.cx, py - g.cy)).toBeLessThan(12);

        // Pressing there hits the topmost ＋ hit circle → link drag (ghost + .lnk-source), never a resize.
        setElementFromPoint(null);
        const hit = hitEl(container, "n-order-item");
        await fireEvent.pointerDown(hit, { button: 0, clientX: px, clientY: py });
        await fireEvent.pointerMove(window, { clientX: px + 40, clientY: py });
        expect(queryByTestId(container, "link-ghost")).not.toBeNull();
        expect(linkSources(container)).toEqual(["n-order-item"]);
        expect(store.getState().file.model.layout?.classifiers).toBeUndefined();
        await fireEvent.keyDown(window, { key: "Escape" });
        expect(linkSources(container)).toEqual([]);
        expect(queryByTestId(container, "link-ghost")).toBeNull();
        expect(store.getState().file.model.layout?.classifiers).toBeUndefined();

        // The se handle lies outside the ＋ circle and still resizes the box (writes layout.classifiers w/h).
        const seRect = container.querySelector('[data-node-handles="n-order-item"] [data-node-handle="se"] [data-role="handle-hit"]') as Element;
        const sx = Number(seRect.getAttribute("x")) + Number(seRect.getAttribute("width")) / 2;
        const sy = Number(seRect.getAttribute("y")) + Number(seRect.getAttribute("height")) / 2;
        expect(Math.hypot(sx - g.cx, sy - g.cy)).toBeGreaterThan(12);
        await fireEvent.pointerDown(seRect, { button: 0, clientX: sx, clientY: sy });
        await fireEvent.pointerMove(window, { clientX: sx + 24, clientY: sy + 16 });
        await fireEvent.pointerUp(window, { clientX: sx + 24, clientY: sy + 16 });
        const override = store.getState().file.model.layout?.classifiers?.["n-order-item"];
        expect(override).toBeDefined();
        expect(override?.w).toBeGreaterThan(152);
        expect(override?.h).toBeGreaterThan(102);
    });
});

describe("screen-constant hit enhancement (AC-136)", () => {
    async function zoomed(clicks: number, pct: string) {
        const ctx = await setup();
        for (let i = 0; i < clicks; i += 1) {
            await fireEvent.click(ctx.container.querySelector("#uml-zoom-out") as HTMLElement);
        }
        await waitFor(() => expect(byTestId(ctx.container, "zoom-pct").textContent).toBe(pct));
        const z = parseInt(pct, 10) / 100;
        return { ...ctx, z };
    }

    async function assertScreenConstant(clicks: number, pct: string): Promise<void> {
        const { container, ctl, z } = await zoomed(clicks, pct);
        const g = geom("n-order-item");
        const dot = dotEl(container, "n-order-item");
        const circle = dot.querySelector("circle") as Element;
        const path = dot.querySelector("path") as Element;
        // Visible circle r 8.5px, stroke 1.6 / 1.7px and cross 3.8px — all screen px (÷ zoom in world units).
        expect(Number(circle.getAttribute("r")) * z).toBeCloseTo(8.5, 1);
        expect(Number(circle.getAttribute("stroke-width")) * z).toBeCloseTo(1.6, 1);
        expect(Number(path.getAttribute("stroke-width")) * z).toBeCloseTo(1.7, 1);
        const m = /^M(-?[\d.]+) 0H([\d.]+)M0 (-?[\d.]+)V([\d.]+)$/.exec(path.getAttribute("d") ?? "");
        expect(m).not.toBeNull();
        expect(Number(m?.[2]) * z).toBeCloseTo(3.8, 1);
        expect(Number(m?.[4]) * z).toBeCloseTo(3.8, 1);
        // Hit circle: 24px screen diameter (≥ 22px even after rounding).
        const hit = hitEl(container, "n-order-item");
        const diameter = Number(hit.getAttribute("r")) * 2 * z;
        expect(diameter).toBeGreaterThanOrEqual(22);
        expect(diameter).toBeLessThanOrEqual(24.5);

        // 11px screen right of the ＋ centre still shows and is hit-testable.
        await hoverWorld(ctl, container, g.cx + 11 / z, g.cy);
        await after(120);
        expect(visibleIds(container)).toEqual(["n-order-item"]);
        expect(onHits(container)).toEqual(["n-order-item"]);
        // 17px screen → outside → grace → hidden.
        await hoverWorld(ctl, container, g.cx + 17 / z, g.cy);
        await after(170);
        expect(visibleIds(container)).toEqual(["n-order-item"]);
        await after(310);
        expect(visibleIds(container)).toEqual([]);
    }

    it("keeps VIS_R 8.5px and HIT_R 12px screen-constant at 75% zoom", async () => {
        await assertScreenConstant(1, "75%");
    });

    it("keeps VIS_R 8.5px and HIT_R 12px screen-constant at 50% zoom", async () => {
        await assertScreenConstant(2, "50%");
    });
});

describe("hidden handles never intercept clicks (AC-132)", () => {
    it("pressing at a hidden ＋ position starts a node move and never creates a link", async () => {
        const { container, ctl, store } = await setup();
        const g = geom("n-order-item");
        const p = toClient(ctl, container, g.cx, g.cy);
        expect(visibleIds(container)).toEqual([]);
        expect(onHits(container)).toEqual([]);
        expect(hitEl(container, "n-order-item").classList.contains("is-on")).toBe(false);
        // In a real browser the disabled hit circle lets the press fall through to the node box beneath.
        const body = nodeEl(container, "n-order-item").querySelector(".uml-nd-box") as Element;
        await fireEvent.pointerDown(body, { button: 0, ...p });
        await fireEvent.pointerMove(window, { clientX: p.clientX + 40, clientY: p.clientY + 10 });
        expect(queryByTestId(container, "link-ghost")).toBeNull();
        expect(linkSources(container)).toEqual([]);
        // It is a node move: the box follows the pointer and the move chip is shown.
        expect(nodeEl(container, "n-order-item").getAttribute("transform")).not.toBe("translate(44,62)");
        expect(queryByTestId(container, "node-chip")).not.toBeNull();
        await fireEvent.pointerCancel(window);
        expect(nodeEl(container, "n-order-item").getAttribute("transform")).toBe("translate(44,62)");
        expect(store.getState().file.model.layout?.classifiers).toBeUndefined();
    });
});

describe("touch fallback (AC-139)", () => {
    it("marks only the selected node's hit circle (is-sel) and ignores touch pointer moves for hover-intent", async () => {
        const { container, ctl } = await setup();
        await fireEvent.click(container.querySelector('[data-sel="classifier:n-order-item"]') as HTMLElement);
        expect(hitEl(container, "n-order-item").classList.contains("is-sel")).toBe(true);
        expect(hitEl(container, "n-product").classList.contains("is-sel")).toBe(false);
        // Selection alone never adds .lnk-visible on mouse devices (the CSS fallback is @media (hover: none) only).
        expect(visibleIds(container)).toEqual([]);

        const g = geom("n-product");
        const p = toClient(ctl, container, g.box.x + g.box.w / 2, g.box.y + g.box.h / 2);
        await pointerMoveTouch(p.clientX, p.clientY);
        await after(130);
        expect(visibleIds(container)).toEqual([]);

        // A mouse pointer move still drives the JS hover state.
        await hoverNode(ctl, container, "n-product");
        await after(120);
        expect(visibleIds(container)).toEqual(["n-product"]);
        expect(onHits(container)).toEqual(["n-product"]);
    });
});

describe("drag-linking lifecycle (AC-61, AC-62, AC-138)", () => {
    it("marks only the source node while a link drag is active, clears on release and still creates an ASSOCIATION; after release the node under the pointer shows after ~90ms", async () => {
        const { container, ctl, store } = await setup();
        const g = geom("n-card");
        await hoverNode(ctl, container, "n-card");
        await after(120);
        const hit = hitEl(container, "n-card");
        const start = toClient(ctl, container, g.cx, g.cy);
        const target = nodeEl(container, "n-order");
        setElementFromPoint(target);
        expect(linkSources(container)).toEqual([]);

        await fireEvent.pointerDown(hit, { button: 0, ...start });
        // Below the 5px threshold the drag is not active yet → no .lnk-source marker; the source stays visible (pinned).
        await fireEvent.pointerMove(window, { clientX: start.clientX + 2, clientY: start.clientY + 2 });
        expect(queryByTestId(container, "link-ghost")).toBeNull();
        expect(linkSources(container)).toEqual([]);
        expect(visibleIds(container)).toEqual(["n-card"]);

        await fireEvent.pointerMove(window, { clientX: start.clientX + 40, clientY: start.clientY + 20 });
        expect(queryByTestId(container, "link-ghost")).not.toBeNull();
        expect(linkSources(container)).toEqual(["n-card"]);
        expect(visibleIds(container)).toEqual(["n-card"]);

        // Release over n-order's box centre → ASSOCIATION created, markers cleared.
        const t = geom("n-order");
        const end = toClient(ctl, container, t.box.x + t.box.w / 2, t.box.y + t.box.h / 2);
        await fireEvent.pointerMove(document, end);
        await fireEvent.pointerMove(window, end);
        await fireEvent.pointerUp(window, end);
        expect(queryByTestId(container, "link-ghost")).toBeNull();
        expect(linkSources(container)).toEqual([]);
        const created = store.getState().file.model.relations.find((r) => r.fromId === "n-card" && r.toId === "n-order");
        expect(created).toMatchObject({ kind: "ASSOCIATION" });
        // Re-evaluated at the release point: the source hides at once and n-order shows after the 90ms intent.
        expect(visibleIds(container)).not.toContain("n-card");
        await after(120);
        expect(visibleIds(container)).toEqual(["n-order"]);
    });

    it("clears .lnk-source and the ghost on Escape, pointercancel and a zoom interruption, then re-evaluates at the pointer (AC-138)", async () => {
        const { container, ctl, store } = await setup();
        const g = geom("n-card");

        // Escape — the pointer sits on blank canvas → grace 400ms → hidden.
        await hoverNode(ctl, container, "n-card");
        await after(120);
        const start = toClient(ctl, container, g.cx, g.cy);
        const blank = toClient(ctl, container, 380, 300);
        setElementFromPoint(nodeEl(container, "n-order"));
        await fireEvent.pointerDown(hitEl(container, "n-card"), { button: 0, ...start });
        await fireEvent.pointerMove(document, blank);
        await fireEvent.pointerMove(window, blank);
        expect(linkSources(container)).toEqual(["n-card"]);
        expect(queryByTestId(container, "link-ghost")).not.toBeNull();
        await fireEvent.keyDown(window, { key: "Escape" });
        expect(linkSources(container)).toEqual([]);
        expect(queryByTestId(container, "link-ghost")).toBeNull();
        await fireEvent.pointerUp(window, blank);
        expect(store.getState().file.model.relations).toHaveLength(5);
        await after(170);
        expect(visibleIds(container)).toEqual(["n-card"]); // still in the 400ms grace
        await after(300);
        expect(visibleIds(container)).toEqual([]);

        // pointercancel — the pointer is back on the source's own circle → stays visible.
        await hoverNode(ctl, container, "n-card");
        await after(120);
        expect(visibleIds(container)).toEqual(["n-card"]);
        await fireEvent.pointerDown(hitEl(container, "n-card"), { button: 0, ...start });
        await fireEvent.pointerMove(window, { clientX: start.clientX + 40, clientY: start.clientY + 20 });
        expect(linkSources(container)).toEqual(["n-card"]);
        await fireEvent.pointerCancel(window);
        expect(linkSources(container)).toEqual([]);
        expect(queryByTestId(container, "link-ghost")).toBeNull();
        expect(store.getState().file.model.relations).toHaveLength(5);
        await after(120);
        expect(visibleIds(container)).toEqual(["n-card"]);

        // Zoom interruption: the zoom change cancels the drag (marker + ghost cleared, nothing created).
        await fireEvent.pointerDown(hitEl(container, "n-card"), { button: 0, ...start });
        await fireEvent.pointerMove(window, { clientX: start.clientX + 40, clientY: start.clientY + 20 });
        expect(linkSources(container)).toEqual(["n-card"]);
        expect(queryByTestId(container, "link-ghost")).not.toBeNull();
        await fireEvent.click(container.querySelector("#uml-zoom-in") as HTMLElement);
        await waitFor(() => expect(container.querySelector(".uml-node.lnk-source")).toBeNull());
        expect(queryByTestId(container, "link-ghost")).toBeNull();
        expect(byTestId(container, "zoom-pct").textContent).toBe("125%");
        await fireEvent.pointerUp(window, { clientX: start.clientX + 40, clientY: start.clientY + 20 });
        expect(store.getState().file.model.relations).toHaveLength(5);
        expect(linkSources(container)).toEqual([]);
    });

    it("pressing the node body never starts a link drag; dragging from the visible handle marks only its node", async () => {
        const { container, ctl, store } = await setup();
        const g = geom("n-card");
        const body = nodeEl(container, "n-card").querySelector(".uml-nd-box") as Element;
        const c = toClient(ctl, container, g.box.x + g.box.w / 2, g.box.y + g.box.h / 2);
        await fireEvent.pointerDown(body, { button: 0, ...c });
        await fireEvent.pointerMove(window, { clientX: c.clientX + 40, clientY: c.clientY + 20 });
        expect(queryByTestId(container, "link-ghost")).toBeNull();
        expect(linkSources(container)).toEqual([]);
        await fireEvent.pointerCancel(window);
        expect(store.getState().file.model.relations).toHaveLength(5);

        // Dragging from the visible ＋ handle (hit circle) marks that node only.
        const og = geom("n-order-item");
        await hoverNode(ctl, container, "n-order-item");
        await after(120);
        const hit = hitEl(container, "n-order-item");
        const p = toClient(ctl, container, og.cx, og.cy);
        setElementFromPoint(null);
        await fireEvent.pointerDown(hit, { button: 0, ...p });
        await fireEvent.pointerMove(window, { clientX: p.clientX + 40, clientY: p.clientY + 20 });
        expect(linkSources(container)).toEqual(["n-order-item"]);
        await fireEvent.pointerUp(window, { clientX: p.clientX + 40, clientY: p.clientY + 20 });
        expect(linkSources(container)).toEqual([]);
        expect(store.getState().file.model.relations).toHaveLength(5);
    });

    it("still starts a link drag when the visible dot itself is the pointer target (fallback)", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        const source = dotEl(container, "n-card");
        const target = nodeEl(container, "n-order");
        setElementFromPoint(target);
        await fireEvent.pointerDown(source, { button: 0, clientX: 100, clientY: 100 });
        await fireEvent.pointerMove(window, { clientX: 140, clientY: 120 });
        expect(queryByTestId(container, "link-ghost")).not.toBeNull();
        expect(linkSources(container)).toEqual(["n-card"]);
        await fireEvent.pointerUp(window, { clientX: 140, clientY: 120 });
        expect(linkSources(container)).toEqual([]);
        const created = store.getState().file.model.relations.find((r) => r.fromId === "n-card" && r.toId === "n-order");
        expect(created).toMatchObject({ kind: "ASSOCIATION" });
    });
});
