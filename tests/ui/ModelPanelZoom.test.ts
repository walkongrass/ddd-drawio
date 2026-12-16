import { readFileSync } from "node:fs";
import { fireEvent, waitFor } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { computeClassLayout } from "@/model/drawio/classLayout";
import { createSampleModel } from "@/model/uml/sample";
import { byTestId, mountPanel, queryByTestId, wait } from "./helpers";

const GOLDEN_ZH = readFileSync("tests/golden/sample-zh.drawio", "utf8");

function pctOf(container: HTMLElement): string {
    return byTestId(container, "zoom-pct").textContent ?? "";
}

function svgOf(container: HTMLElement): SVGSVGElement {
    return container.querySelector(".uml-diagram") as SVGSVGElement;
}

async function clickId(container: HTMLElement, id: string): Promise<void> {
    await fireEvent.click(container.querySelector(`#${id}`) as HTMLElement);
}

function mockSvgRect(svg: SVGSVGElement, left = 100, top = 50): void {
    vi.spyOn(svg, "getBoundingClientRect").mockImplementation(() => {
        const width = Number(svg.getAttribute("width")) || 0;
        const height = Number(svg.getAttribute("height")) || 0;
        return {
            left,
            top,
            width,
            height,
            right: left + width,
            bottom: top + height,
            x: left,
            y: top,
            toJSON: () => ({})
        } as DOMRect;
    });
}

afterEach(() => {
    vi.restoreAllMocks();
    delete (window.navigator as unknown as { clipboard?: unknown }).clipboard;
});

describe("canvas zoom toolbar (AC-39, AC-41)", () => {
    it("defaults to 100% and steps through the preset ladder with explicit SVG pixel sizes", async () => {
        const layout = computeClassLayout(createSampleModel(), "zh");
        const { container } = await mountPanel({ model: createSampleModel() });
        expect(pctOf(container)).toBe("100%");
        const svg = svgOf(container);
        expect(svg.getAttribute("width")).toBe(String(layout.width));
        expect(svg.getAttribute("height")).toBe(String(layout.height));
        expect(svg.getAttribute("viewBox")).toBe(`0 0 ${layout.width} ${layout.height}`);
        const pctBtn = byTestId(container, "zoom-pct");
        expect(pctBtn.getAttribute("aria-label")).toBe("当前缩放 100%，点击恢复 100%");
        expect(pctBtn.getAttribute("title")).toBe("点击恢复 100%（Ctrl/⌘ + 0）");
        expect(container.querySelector("#uml-zoom-out")?.getAttribute("aria-label")).toBe("缩小");
        expect(container.querySelector("#uml-zoom-in")?.getAttribute("aria-label")).toBe("放大");
        expect(container.querySelector("#uml-zoom-fit")?.textContent).toBe("适应窗口");
        expect(container.querySelector("#uml-reset-layout")?.textContent).toBe("重置布局");

        await clickId(container, "uml-zoom-in");
        expect(pctOf(container)).toBe("125%");
        expect(svg.getAttribute("width")).toBe(String(Math.round(layout.width * 1.25)));
        expect(svg.getAttribute("height")).toBe(String(Math.round(layout.height * 1.25)));
        expect(svg.style.width).toBe(`${Math.round(layout.width * 1.25)}px`);
        expect(svg.style.height).toBe(`${Math.round(layout.height * 1.25)}px`);
        expect(byTestId(container, "zoom-pct").getAttribute("aria-label")).toBe("当前缩放 125%，点击恢复 100%");

        await clickId(container, "uml-zoom-in");
        expect(pctOf(container)).toBe("150%");
        await clickId(container, "uml-zoom-out");
        expect(pctOf(container)).toBe("125%");
        await clickId(container, "uml-zoom-out");
        expect(pctOf(container)).toBe("100%");

        // Clicking the percentage text resets to 100%.
        await clickId(container, "uml-zoom-in");
        await clickId(container, "uml-zoom-in");
        expect(pctOf(container)).toBe("150%");
        await clickId(container, "uml-zoom-pct");
        expect(pctOf(container)).toBe("100%");
        expect(svg.getAttribute("width")).toBe(String(layout.width));
    });

    it("clamps at 25% and 400% and disables the step buttons at the limits", async () => {
        const { container } = await mountPanel({ model: createSampleModel() });
        const zoomIn = () => container.querySelector("#uml-zoom-in") as HTMLButtonElement;
        const zoomOut = () => container.querySelector("#uml-zoom-out") as HTMLButtonElement;
        expect(zoomOut().disabled).toBe(false);
        for (let i = 0; i < 3; i += 1) {
            await fireEvent.click(zoomOut());
        }
        expect(pctOf(container)).toBe("25%");
        expect(zoomOut().disabled).toBe(true);
        await fireEvent.click(zoomOut());
        expect(pctOf(container)).toBe("25%");
        for (const expected of ["50%", "75%", "100%", "125%", "150%", "200%", "300%", "400%"]) {
            await fireEvent.click(zoomIn());
            expect(pctOf(container)).toBe(expected);
        }
        expect(zoomIn().disabled).toBe(true);
        await fireEvent.click(zoomIn());
        expect(pctOf(container)).toBe("400%");
    });

    it("disables every zoom control on an empty model", async () => {
        const { container } = await mountPanel();
        expect(pctOf(container)).toBe("100%");
        for (const id of ["uml-zoom-out", "uml-zoom-in", "uml-zoom-pct", "uml-zoom-fit", "uml-reset-layout"]) {
            expect((container.querySelector(`#${id}`) as HTMLButtonElement).disabled).toBe(true);
        }
    });

    it("supports Ctrl/⌘ + = / - / 0 shortcuts and ignores them while a dialog is open (AC-40)", async () => {
        const { container } = await mountPanel({ model: createSampleModel() });
        await fireEvent.keyDown(window, { key: "=", ctrlKey: true });
        expect(pctOf(container)).toBe("125%");
        await fireEvent.keyDown(window, { key: "+", metaKey: true });
        expect(pctOf(container)).toBe("150%");
        await fireEvent.keyDown(window, { key: "-", ctrlKey: true });
        expect(pctOf(container)).toBe("125%");
        await fireEvent.keyDown(window, { key: "0", ctrlKey: true });
        expect(pctOf(container)).toBe("100%");
        // Without the modifier nothing happens.
        await fireEvent.keyDown(window, { key: "=" });
        expect(pctOf(container)).toBe("100%");

        // Help dialog open → shortcuts ignored.
        await fireEvent.click(container.querySelector("#uml-btn-help") as HTMLElement);
        await fireEvent.keyDown(window, { key: "=", ctrlKey: true });
        expect(pctOf(container)).toBe("100%");
        await fireEvent.keyDown(window, { key: "Escape" });
        expect(queryByTestId(container, "help-dialog")).toBeNull();

        // Export dialog open → shortcuts ignored.
        await fireEvent.click(container.querySelector("#uml-btn-export") as HTMLElement);
        await fireEvent.keyDown(window, { key: "=", ctrlKey: true });
        expect(pctOf(container)).toBe("100%");
        await fireEvent.keyDown(window, { key: "Escape" });
        expect(queryByTestId(container, "export-dialog")).toBeNull();

        // Works again once dialogs are closed.
        await fireEvent.keyDown(window, { key: "=", ctrlKey: true });
        expect(pctOf(container)).toBe("125%");
    });

    it("zooms 1.1× per Ctrl/⌘ wheel notch (5% rounding) and keeps the cursor anchor", async () => {
        const { container } = await mountPanel({ model: createSampleModel() });
        const scroller = container.querySelector(".uml-canvas-scroll") as HTMLElement;
        const svg = svgOf(container);
        mockSvgRect(svg, 100, 50);

        const ev = new WheelEvent("wheel", { deltaY: -100, ctrlKey: true, cancelable: true, bubbles: true, clientX: 250, clientY: 200 });
        scroller.dispatchEvent(ev);
        await wait(10);
        expect(ev.defaultPrevented).toBe(true);
        expect(pctOf(container)).toBe("110%");
        // before = ((250-100)/1, (200-50)/1) = (150,150); after = (150/1.1, 150/1.1);
        // scroll delta = (150 - 136.36) * 1.1 = 15px on both axes.
        expect(scroller.scrollLeft).toBeCloseTo(15, 0);
        expect(scroller.scrollTop).toBeCloseTo(15, 0);

        // A plain wheel scroll is left alone.
        const plain = new WheelEvent("wheel", { deltaY: -100, cancelable: true, bubbles: true, clientX: 250, clientY: 200 });
        scroller.dispatchEvent(plain);
        await wait(10);
        expect(plain.defaultPrevented).toBe(false);
        expect(pctOf(container)).toBe("110%");

        // After the throttle window, zooming out one notch returns to 100%.
        await wait(60);
        const ev2 = new WheelEvent("wheel", { deltaY: 100, ctrlKey: true, cancelable: true, bubbles: true, clientX: 250, clientY: 200 });
        scroller.dispatchEvent(ev2);
        await wait(10);
        expect(ev2.defaultPrevented).toBe(true);
        expect(pctOf(container)).toBe("100%");
    });

    it("fits to window: shrink only, floor to 1%, toast, and reset scrolling (AC-40)", async () => {
        const { container } = await mountPanel({ model: createSampleModel() });
        const scroller = container.querySelector(".uml-canvas-scroll") as HTMLElement;
        Object.defineProperty(scroller, "clientWidth", { value: 800, configurable: true });
        Object.defineProperty(scroller, "clientHeight", { value: 600, configurable: true });
        scroller.scrollLeft = 120;
        scroller.scrollTop = 80;
        await clickId(container, "uml-zoom-fit");
        await waitFor(() => expect(byTestId(container, "toast").textContent).toBe("已适应窗口：75%"));
        expect(pctOf(container)).toBe("75%");
        expect(svgOf(container).getAttribute("width")).toBe(String(Math.round(1029 * 0.75)));
        expect(scroller.scrollLeft).toBe(0);
        expect(scroller.scrollTop).toBe(0);

        // Floor to 1%: (1000 - 28) / 1029 = 94.46% → 94%.
        Object.defineProperty(scroller, "clientWidth", { value: 1000, configurable: true });
        await clickId(container, "uml-zoom-pct");
        await clickId(container, "uml-zoom-fit");
        await waitFor(() => expect(byTestId(container, "toast").textContent).toBe("已适应窗口：94%"));
        expect(pctOf(container)).toBe("94%");

        // Never enlarges beyond 100%.
        Object.defineProperty(scroller, "clientWidth", { value: 2000, configurable: true });
        Object.defineProperty(scroller, "clientHeight", { value: 2000, configurable: true });
        await clickId(container, "uml-zoom-pct");
        await clickId(container, "uml-zoom-fit");
        await waitFor(() => expect(byTestId(container, "toast").textContent).toBe("已适应窗口：100%"));
        expect(pctOf(container)).toBe("100%");
    });

    it("is view-only: no model/store/save changes and export bytes stay identical at 150% (AC-41)", async () => {
        const writeText = vi.fn(async (_text: string) => undefined);
        Object.defineProperty(window.navigator, "clipboard", { value: { writeText }, configurable: true });
        const { container, store, plugin } = await mountPanel({ model: createSampleModel() });
        const savesBefore = plugin.saveCalls;
        const fileBefore = JSON.stringify(store.getState().file);
        await clickId(container, "uml-zoom-in");
        await clickId(container, "uml-zoom-in");
        expect(pctOf(container)).toBe("150%");
        expect(JSON.stringify(store.getState().file)).toBe(fileBefore);
        expect(fileBefore).not.toContain("zoom");
        expect(plugin.saveCalls).toBe(savesBefore);

        await fireEvent.click(container.querySelector("#uml-btn-export") as HTMLElement);
        expect(byTestId(container, "export-page-size").textContent).toBe("1029 × 394");
        await fireEvent.click(byTestId(container, "export-copy"));
        await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
        expect(writeText.mock.calls[0][0]).toBe(GOLDEN_ZH);
    });

    it("divides pointer coordinates by zoom for preview interactions (AC-41)", async () => {
        const { container } = await mountPanel({ model: createSampleModel() });
        const svg = svgOf(container);
        mockSvgRect(svg, 100, 50);
        if (typeof document.elementFromPoint !== "function") {
            Object.defineProperty(document, "elementFromPoint", { value: () => null, configurable: true, writable: true });
        }
        const source = container.querySelector('.uml-diagram [data-node="n-card"] .uml-lnk-dot') as Element;

        // 150%
        await clickId(container, "uml-zoom-in");
        await clickId(container, "uml-zoom-in");
        expect(pctOf(container)).toBe("150%");
        await fireEvent.pointerDown(source, { button: 0, clientX: 100, clientY: 50 });
        await fireEvent.pointerMove(window, { clientX: 250, clientY: 200 });
        const ghost = queryByTestId(container, "link-ghost");
        expect(ghost).not.toBeNull();
        let line = ghost!.querySelector("line") as SVGLineElement;
        // (250-100)/1.5 = 100, (200-50)/1.5 = 100
        expect(line.getAttribute("x2")).toBe("100");
        expect(line.getAttribute("y2")).toBe("100");
        await fireEvent.pointerUp(window, { clientX: 250, clientY: 200 });

        // 50%
        await clickId(container, "uml-zoom-pct");
        await clickId(container, "uml-zoom-out");
        await clickId(container, "uml-zoom-out");
        expect(pctOf(container)).toBe("50%");
        await fireEvent.pointerDown(source, { button: 0, clientX: 100, clientY: 50 });
        await fireEvent.pointerMove(window, { clientX: 200, clientY: 150 });
        const ghost50 = queryByTestId(container, "link-ghost");
        expect(ghost50).not.toBeNull();
        line = ghost50!.querySelector("line") as SVGLineElement;
        // (200-100)/0.5 = 200, (150-50)/0.5 = 200
        expect(line.getAttribute("x2")).toBe("200");
        expect(line.getAttribute("y2")).toBe("200");
        await fireEvent.pointerUp(window, { clientX: 200, clientY: 150 });
    });
});
