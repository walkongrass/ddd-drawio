import { readFileSync } from "node:fs";
import { fireEvent, waitFor } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSampleModel } from "@/model/uml/sample";
import { mountPanel, queryByTestId } from "./helpers";

function nodeEl(container: HTMLElement, id: string): Element {
    const el = container.querySelector(`.uml-diagram [data-node="${id}"]`);
    if (!el) {
        throw new Error(`node ${id} not found`);
    }
    return el;
}

function dotEl(container: HTMLElement, id: string): Element {
    const el = container.querySelector(`.uml-diagram [data-node="${id}"] .uml-lnk-dot`);
    if (!el) {
        throw new Error(`link handle for ${id} not found`);
    }
    return el;
}

function linkSources(container: HTMLElement): string[] {
    return Array.from(container.querySelectorAll(".uml-diagram .uml-node.lnk-source")).map((el) => el.getAttribute("data-node") ?? "");
}

function setElementFromPoint(target: Element | null): void {
    const doc = document as Document & { elementFromPoint?: (x: number, y: number) => Element | null };
    if (typeof doc.elementFromPoint !== "function") {
        Object.defineProperty(document, "elementFromPoint", { value: vi.fn(() => target), configurable: true, writable: true });
    }
    (doc.elementFromPoint as unknown as ReturnType<typeof vi.fn>).mockReturnValue(target);
}

afterEach(() => {
    vi.restoreAllMocks();
});

describe("＋ link handle auto-hide CSS (v0.2.0 §10.3 / AC-61, AC-62)", () => {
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

    it("hides the handle by default without intercepting clicks", () => {
        const idx = scss.indexOf(".uml-diagram .uml-node .uml-lnk-dot {");
        expect(idx).toBeGreaterThanOrEqual(0);
        const block = braceBlock(scss, idx);
        expect(block).toMatch(/opacity:\s*0;/);
        expect(block).toMatch(/pointer-events:\s*none;/);
        expect(block).not.toMatch(/opacity:\s*0\.62/);
    });

    it("shows only the hovered node's handle on hover devices", () => {
        const idx = scss.indexOf("@media (hover: hover) {");
        expect(idx).toBeGreaterThanOrEqual(0);
        const block = braceBlock(scss, idx);
        expect(block).toContain(".uml-diagram .uml-node:hover .uml-lnk-dot");
        expect(block).toMatch(/opacity:\s*1;/);
        expect(block).toMatch(/pointer-events:\s*all;/);
        // Hover rule alone never targets :hover — only the hovered node's own handle.
        expect(block).not.toContain(".is-selected");
    });

    it("keeps the handle visible while drag-linking (.lnk-source)", () => {
        const idx = scss.indexOf(".uml-diagram .uml-node.lnk-source .uml-lnk-dot {");
        expect(idx).toBeGreaterThanOrEqual(0);
        const block = braceBlock(scss, idx);
        expect(block).toMatch(/opacity:\s*1;/);
        expect(block).toMatch(/pointer-events:\s*all;/);
    });

    it("shows the selected node's handle on no-hover devices only (inside @media (hover: none))", () => {
        const idx = scss.indexOf("@media (hover: none) {");
        expect(idx).toBeGreaterThanOrEqual(0);
        const block = braceBlock(scss, idx);
        expect(block).toContain(".uml-diagram .uml-node.is-selected .uml-lnk-dot");
        expect(block).toMatch(/opacity:\s*1;/);
        expect(block).toMatch(/pointer-events:\s*all;/);
        // The old always-on desktop rule "hover OR selected" is gone: .is-selected appears once, in the media block.
        expect(scss.split(".uml-node.is-selected .uml-lnk-dot").length - 1).toBe(1);
    });

    it("keeps the F2 position: handle on the right edge at the title-band center line", async () => {
        const { container } = await mountPanel({ model: createSampleModel() });
        expect(nodeEl(container, "n-product").querySelector(".uml-lnk-dot")?.getAttribute("transform")).toBe("translate(185,15)");
        expect(nodeEl(container, "n-channel").querySelector(".uml-lnk-dot")?.getAttribute("transform")).toBe("translate(340,22)");
    });
});

describe("drag-linking .lnk-source lifecycle (AC-61, AC-62)", () => {
    it("marks only the source node while a link drag is active, then clears it on release and still creates an ASSOCIATION", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        const source = dotEl(container, "n-card");
        const target = nodeEl(container, "n-order");
        setElementFromPoint(target);
        expect(linkSources(container)).toEqual([]);

        await fireEvent.pointerDown(source, { button: 0, clientX: 100, clientY: 100 });
        // Below the 5px threshold the drag is not active yet → no .lnk-source marker.
        await fireEvent.pointerMove(window, { clientX: 102, clientY: 102 });
        expect(queryByTestId(container, "link-ghost")).toBeNull();
        expect(linkSources(container)).toEqual([]);

        await fireEvent.pointerMove(window, { clientX: 140, clientY: 120 });
        expect(queryByTestId(container, "link-ghost")).not.toBeNull();
        expect(linkSources(container)).toEqual(["n-card"]);

        await fireEvent.pointerUp(window, { clientX: 140, clientY: 120 });
        expect(queryByTestId(container, "link-ghost")).toBeNull();
        expect(linkSources(container)).toEqual([]);
        const created = store.getState().file.model.relations.find((r) => r.fromId === "n-card" && r.toId === "n-order");
        expect(created).toMatchObject({ kind: "ASSOCIATION" });
    });

    it("clears .lnk-source and the ghost on Escape, pointercancel and a zoom interruption", async () => {
        const model = createSampleModel();
        const { container, store } = await mountPanel({ model });
        const source = dotEl(container, "n-card");
        setElementFromPoint(nodeEl(container, "n-order"));

        // Escape cancels.
        await fireEvent.pointerDown(source, { button: 0, clientX: 100, clientY: 100 });
        await fireEvent.pointerMove(window, { clientX: 140, clientY: 120 });
        expect(linkSources(container)).toEqual(["n-card"]);
        expect(queryByTestId(container, "link-ghost")).not.toBeNull();
        await fireEvent.keyDown(window, { key: "Escape" });
        expect(linkSources(container)).toEqual([]);
        expect(queryByTestId(container, "link-ghost")).toBeNull();
        await fireEvent.pointerUp(window, { clientX: 140, clientY: 120 });
        expect(store.getState().file.model.relations).toHaveLength(5);

        // pointercancel cancels.
        await fireEvent.pointerDown(source, { button: 0, clientX: 100, clientY: 100 });
        await fireEvent.pointerMove(window, { clientX: 140, clientY: 120 });
        expect(linkSources(container)).toEqual(["n-card"]);
        await fireEvent.pointerCancel(window);
        expect(linkSources(container)).toEqual([]);
        expect(queryByTestId(container, "link-ghost")).toBeNull();
        expect(store.getState().file.model.relations).toHaveLength(5);

        // Zoom change interrupts an in-flight drag (Demo v7 applyZoom): marker + ghost cleared, nothing created.
        await fireEvent.pointerDown(source, { button: 0, clientX: 100, clientY: 100 });
        await fireEvent.pointerMove(window, { clientX: 140, clientY: 120 });
        expect(linkSources(container)).toEqual(["n-card"]);
        expect(queryByTestId(container, "link-ghost")).not.toBeNull();
        await fireEvent.click(container.querySelector("#uml-zoom-in") as HTMLElement);
        await waitFor(() => expect(container.querySelector(".uml-node.lnk-source")).toBeNull());
        expect(queryByTestId(container, "link-ghost")).toBeNull();
        expect(byTestIdZoom(container)).toBe("125%");
        await fireEvent.pointerUp(window, { clientX: 140, clientY: 120 });
        expect(store.getState().file.model.relations).toHaveLength(5);
        expect(linkSources(container)).toEqual([]);
    });

    it("starting a drag from the source handle shows only that node's marker, and a click on the hidden-handle area never links", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        // Pressing the node body (not the ＋ handle) never starts a link drag.
        await fireEvent.pointerDown(nodeEl(container, "n-card").querySelector(".uml-nd-box") as Element, { button: 0, clientX: 700, clientY: 210 });
        await fireEvent.pointerMove(window, { clientX: 740, clientY: 230 });
        expect(queryByTestId(container, "link-ghost")).toBeNull();
        expect(linkSources(container)).toEqual([]);
        await fireEvent.pointerCancel(window);
        expect(store.getState().file.model.relations).toHaveLength(5);

        // Dragging from the n-order handle marks n-order only.
        const source = dotEl(container, "n-order");
        setElementFromPoint(null);
        await fireEvent.pointerDown(source, { button: 0, clientX: 100, clientY: 100 });
        await fireEvent.pointerMove(window, { clientX: 140, clientY: 120 });
        expect(linkSources(container)).toEqual(["n-order"]);
        await fireEvent.pointerUp(window, { clientX: 140, clientY: 120 });
        expect(linkSources(container)).toEqual([]);
        expect(store.getState().file.model.relations).toHaveLength(5);
    });
});

function byTestIdZoom(container: HTMLElement): string {
    return (container.querySelector('[data-testid="zoom-pct"]')?.textContent ?? "").trim();
}
