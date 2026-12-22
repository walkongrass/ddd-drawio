import { fireEvent, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computeClassLayout } from "@/model/drawio/classLayout";
import { createSampleModel } from "@/model/uml/sample";
import type { Model } from "@/model/uml/types";
import { byTestId, mountPanel, queryByTestId } from "./helpers";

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

function pkgOnlyModel(): Model {
    return {
        name: "pkg-only",
        packages: [{ id: "p", parentId: null, name: "限界上下文" }],
        classifiers: [],
        relations: []
    };
}

/** Fake performance.now() clock: double-click detection compares two pointerdown timestamps. */
let clock = 1000;

beforeEach(() => {
    clock = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    const doc = document as Document & { elementFromPoint?: (x: number, y: number) => Element | null };
    if (typeof doc.elementFromPoint !== "function") {
        Object.defineProperty(document, "elementFromPoint", { value: () => null, configurable: true, writable: true });
    }
});

afterEach(() => {
    vi.restoreAllMocks();
});

async function press(target: Element, clientX: number, clientY: number): Promise<void> {
    await fireEvent.pointerDown(target, { button: 0, clientX, clientY });
    await fireEvent.pointerUp(window, { clientX, clientY });
}

interface DblOptions {
    /** Milliseconds between the two pointerdowns (default 120 < 450). */
    gap?: number;
    dx?: number;
    dy?: number;
}

async function dblClick(target: Element, clientX: number, clientY: number, options: DblOptions = {}): Promise<void> {
    clock += 10000;
    await press(target, clientX, clientY);
    clock += options.gap ?? 120;
    const x2 = clientX + (options.dx ?? 0);
    const y2 = clientY + (options.dy ?? 0);
    await press(target, x2, y2);
    clock += 10000;
}

function menuOf(container: HTMLElement): HTMLElement {
    return byTestId(container, "create-menu");
}

function menuItems(container: HTMLElement): HTMLButtonElement[] {
    return Array.from(menuOf(container).querySelectorAll<HTMLButtonElement>(".uml-create-item"));
}

async function openMenu(container: HTMLElement, target: Element, clientX: number, clientY: number, options: DblOptions = {}): Promise<HTMLElement> {
    await dblClick(target, clientX, clientY, options);
    await waitFor(() => expect(queryByTestId(container, "create-menu")).not.toBeNull());
    const menu = menuOf(container);
    await waitFor(() => expect(document.activeElement).toBe(menu.querySelector(".uml-create-item")));
    return menu;
}

function nodeEl(container: HTMLElement, id: string): Element {
    const el = container.querySelector(`.uml-diagram [data-node="${id}"]`);
    if (!el) {
        throw new Error(`node ${id} not found`);
    }
    return el;
}

function pkgEl(container: HTMLElement, pid: string): Element {
    const el = container.querySelector(`.uml-pkg-frame[data-pkg="${pid}"]`);
    if (!el) {
        throw new Error(`package ${pid} not found`);
    }
    return el;
}

function pkgNums(container: HTMLElement, pid: string): { x: number; y: number; w: number; h: number } {
    const el = container.querySelector(`.uml-pkg-frame[data-pkg="${pid}"] .uml-pkg-box`);
    if (!el) {
        throw new Error(`package ${pid} not found`);
    }
    return {
        x: Number(el.getAttribute("x")),
        y: Number(el.getAttribute("y")),
        w: Number(el.getAttribute("width")),
        h: Number(el.getAttribute("height"))
    };
}

describe("double-click on blank canvas → create menu (v0.2.0 §10.1 / AC-57, AC-58)", () => {
    it("opens near the pointer with the top-level title, role=menu, three items and the first item focused", async () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        const { container } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        const svg = container.querySelector(".uml-diagram") as Element;

        const menu = await openMenu(container, svg, 500, 250);
        expect(menu.getAttribute("role")).toBe("menu");
        expect(menu.getAttribute("aria-label")).toBe("新建元素");
        expect(byTestId(container, "create-target").textContent?.trim()).toBe("未归属（顶层）新建");
        const items = menuItems(container);
        // 0.9.0 §22.3.4 (B3): the class create menu gains a 4th item「＋ 添加备注」after a separator.
        expect(items.map((el) => el.getAttribute("data-create"))).toEqual(["class", "interface", "pkg", "note"]);
        expect(items.map((el) => el.getAttribute("role"))).toEqual(["menuitem", "menuitem", "menuitem", "menuitem"]);
        expect(items.slice(0, 3).map((el) => (el.textContent ?? "").replace(/^[CIP]/, "").trim())).toEqual(["类", "接口", "限界上下文"]);
        expect((items[3].textContent ?? "").replace(/^✎/, "").trim()).toBe("＋ 添加备注");
        expect(items[3].getAttribute("data-testid")).toBe("create-note-item");
        expect(items[3].previousElementSibling?.classList.contains("uml-create-sep")).toBe(true);
        expect(items[3].getAttribute("aria-disabled")).toBeNull();
        expect(document.activeElement).toBe(items[0]);
        // Fixed near the pointer (+2, +2), clamped to the viewport.
        expect(menu.style.left).toBe("502px");
        expect(menu.style.top).toBe("252px");
    });

    it("keyboard: ↑ ↓ cycle focus, Enter creates the focused kind; Escape closes without creating", async () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        const svg = container.querySelector(".uml-diagram") as Element;

        const menu = await openMenu(container, svg, 500, 250);
        const items = menuItems(container);
        await fireEvent.keyDown(items[0], { key: "ArrowDown" });
        expect(document.activeElement).toBe(items[1]);
        await fireEvent.keyDown(items[1], { key: "ArrowDown" });
        expect(document.activeElement).toBe(items[2]);
        // 0.9.0 B3/B2: the trailing「＋ 添加备注」item joins the ↑ ↓ cycle.
        await fireEvent.keyDown(items[2], { key: "ArrowDown" });
        expect(document.activeElement).toBe(items[3]);
        await fireEvent.keyDown(items[3], { key: "ArrowDown" });
        expect(document.activeElement).toBe(items[0]);
        await fireEvent.keyDown(items[0], { key: "ArrowUp" });
        expect(document.activeElement).toBe(items[3]);
        await fireEvent.keyDown(items[3], { key: "ArrowUp" });
        expect(document.activeElement).toBe(items[2]);

        // Focus is on 包 → Enter creates a top-level package at the deterministic spot near (500, 250).
        await fireEvent.keyDown(items[2], { key: "Enter" });
        await waitFor(() => expect(queryByTestId(container, "create-menu")).toBeNull());
        const state = store.getState().file.model;
        expect(state.packages).toHaveLength(4);
        const created = state.packages[3];
        expect(created).toMatchObject({ parentId: null, name: "新限界上下文" });
        expect(state.layout?.packages?.[created.id]).toEqual({ x: 414, y: 225 });
        expect(state.classifiers).toHaveLength(6);
        await waitFor(() => expect(pkgNums(container, created.id)).toEqual({ x: 414, y: 225, w: 172, h: 50 }));
        await waitFor(() => expect(document.activeElement).toBe(container.querySelector('[data-bind="pkg.name"]')));
        expect(byTestId(container, "form-title").textContent).toBe("新限界上下文");

        // Escape closes a fresh menu without touching the model.
        const menu2 = await openMenu(container, svg, 500, 250);
        void menu2;
        const before = JSON.stringify(store.getState().file.model);
        await fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
        await waitFor(() => expect(queryByTestId(container, "create-menu")).toBeNull());
        expect(JSON.stringify(store.getState().file.model)).toBe(before);
    });

    it("clicking an item creates it; clicking outside closes; keys inside the menu never reach global zoom shortcuts", async () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        const svg = container.querySelector(".uml-diagram") as Element;

        // Outside click closes.
        await openMenu(container, svg, 500, 250);
        await fireEvent.mouseDown(document.body);
        await waitFor(() => expect(queryByTestId(container, "create-menu")).toBeNull());
        expect(store.getState().file.model.classifiers).toHaveLength(6);

        // Clicking inside the menu (target label) keeps it open; Ctrl+= inside the menu does not zoom.
        await openMenu(container, svg, 500, 250);
        await fireEvent.mouseDown(byTestId(container, "create-target"));
        expect(queryByTestId(container, "create-menu")).not.toBeNull();
        await fireEvent.keyDown(document.activeElement as Element, { key: "=", ctrlKey: true });
        expect(byTestId(container, "zoom-pct").textContent).toBe("100%");
        expect(queryByTestId(container, "create-menu")).not.toBeNull();

        // Click 类 → creates a root-level class at round(P − size/2) = (424, 221).
        await fireEvent.click(menuItems(container)[0]);
        await waitFor(() => expect(queryByTestId(container, "create-menu")).toBeNull());
        const state = store.getState().file.model;
        expect(state.classifiers).toHaveLength(7);
        const created = state.classifiers[6];
        expect(created).toMatchObject({ kind: "class", name: "新类", packageId: null });
        expect(state.layout?.classifiers?.[created.id]).toEqual({ x: 424, y: 221 });
        await waitFor(() => expect(nodeEl(container, created.id).getAttribute("transform")).toBe("translate(424,221)"));
        expect(byTestId(container, "form-title").textContent).toBe("新类");
        await waitFor(() => expect(document.activeElement).toBe(container.querySelector('[data-bind="node.name"]')));
        const nameInput = document.activeElement as HTMLInputElement;
        expect(nameInput.selectionStart).toBe(0);
        expect(nameInput.selectionEnd).toBe(2);
    });

    it("empty project: double-click blank space outside the empty-state card opens the menu and creates the first class", async () => {
        const model: Model = { name: "", packages: [], classifiers: [], relations: [] };
        const { container, store } = await mountPanel({ model });
        const stage = container.querySelector(".uml-canvas-stage") as Element;
        const card = container.querySelector(".uml-empty-state") as Element;
        expect(card).not.toBeNull();

        // Double-clicking the empty-state card itself never opens the menu.
        await dblClick(card, 200, 200);
        expect(queryByTestId(container, "create-menu")).toBeNull();

        // Blank canvas (stage) at client (300, 200) → view point (286, 186).
        const menu = await openMenu(container, stage, 300, 200);
        expect(byTestId(container, "create-target").textContent?.trim()).toBe("未归属（顶层）新建");
        expect(menuItems(container)).toHaveLength(4);
        await fireEvent.click(menuItems(container)[0]);
        await waitFor(() => expect(queryByTestId(container, "create-menu")).toBeNull());
        const state = store.getState().file.model;
        expect(state.classifiers).toHaveLength(1);
        const created = state.classifiers[0];
        expect(created).toMatchObject({ kind: "class", name: "新类", packageId: null });
        // ideal spot = round(286 − 76), round(186 − 29) = (210, 157).
        expect(state.layout?.classifiers?.[created.id]).toEqual({ x: 210, y: 157 });
        await waitFor(() => expect(nodeEl(container, created.id).getAttribute("transform")).toBe("translate(210,157)"));
        expect(queryByTestId(container, "empty-state")).toBeNull();
        expect(byTestId(container, "form-title").textContent).toBe("新类");
        await waitFor(() => expect(document.activeElement).toBe(container.querySelector('[data-bind="node.name"]')));
    });
});

describe("placement from the create menu (AC-58, AC-59, AC-60)", () => {
    it("inside a package: class joins the innermost bounded context with a relative override at the clamped ideal spot; bounded context grows", async () => {
        const model = pkgOnlyModel();
        const layout = computeClassLayout(model, "zh");
        expect(layout.pkgBoxes.p).toMatchObject({ x: 28, y: 28, w: 172, h: 50 });
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        const pkgBox = pkgEl(container, "p").querySelector(".uml-pkg-box") as Element;

        // Double-click inside the package near its origin (60, 62) → clamped to padding (44, 62).
        const menu = await openMenu(container, pkgBox, 60, 62);
        expect(byTestId(container, "create-target").textContent?.trim()).toBe("在「限界上下文」限界上下文内新建");
        await fireEvent.click(menu.querySelector('[data-create="class"]') as Element);
        await waitFor(() => expect(queryByTestId(container, "create-menu")).toBeNull());

        const state = store.getState().file.model;
        expect(state.classifiers).toHaveLength(1);
        const created = state.classifiers[0];
        expect(created).toMatchObject({ kind: "class", name: "新类", packageId: "p" });
        expect(state.layout?.classifiers?.[created.id]).toEqual({ x: 16, y: 34 });
        await waitFor(() => expect(nodeEl(container, created.id).getAttribute("transform")).toBe("translate(44,62)"));
        const box = nodeEl(container, created.id).querySelector(".uml-nd-box") as Element;
        expect([box.getAttribute("width"), box.getAttribute("height")]).toEqual(["152", "58"]);
        // The package natural size expands to enclose the new manual node: 184 × 108.
        await waitFor(() => expect(pkgNums(container, "p")).toEqual({ x: 28, y: 28, w: 184, h: 108 }));
        expect(byTestId(container, "form-title").textContent).toBe("新类");
        await waitFor(() => expect(document.activeElement).toBe(container.querySelector('[data-bind="node.name"]')));
    });

    it("outside bounded contexts: interface and top-level bounded context get root-level world overrides", async () => {
        const model = pkgOnlyModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        const svg = container.querySelector(".uml-diagram") as Element;

        // Interface 152×72 at P (300, 200) → top-left (224, 164).
        await openMenu(container, svg, 300, 200);
        await fireEvent.click(menuItems(container)[1]);
        await waitFor(() => expect(store.getState().file.model.classifiers).toHaveLength(1));
        let state = store.getState().file.model;
        const iface = state.classifiers[0];
        expect(iface).toMatchObject({ kind: "interface", name: "新接口", packageId: null });
        expect(state.layout?.classifiers?.[iface.id]).toEqual({ x: 224, y: 164 });
        await waitFor(() => expect(nodeEl(container, iface.id).getAttribute("transform")).toBe("translate(224,164)"));
        expect(byTestId(container, "form-title").textContent).toBe("新接口");

        // Fresh panel: top-level package 172×50 at P (300, 150) → top-left (214, 125).
        const second = await mountPanel({ model: pkgOnlyModel() });
        mockSvgRect(second.container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        const svg2 = second.container.querySelector(".uml-diagram") as Element;
        await openMenu(second.container, svg2, 300, 150);
        expect(byTestId(second.container, "create-target").textContent?.trim()).toBe("未归属（顶层）新建");
        await fireEvent.click(menuItems(second.container)[2]);
        await waitFor(() => expect(second.store.getState().file.model.packages).toHaveLength(2));
        const state2 = second.store.getState().file.model;
        const pkg = state2.packages[1];
        expect(pkg).toMatchObject({ parentId: null, name: "新限界上下文" });
        expect(state2.layout?.packages?.[pkg.id]).toEqual({ x: 214, y: 125 });
        await waitFor(() => expect(pkgNums(second.container, pkg.id)).toEqual({ x: 214, y: 125, w: 172, h: 50 }));
        expect(byTestId(second.container, "form-title").textContent).toBe("新限界上下文");
        await waitFor(() => expect(document.activeElement).toBe(second.container.querySelector('[data-bind="pkg.name"]')));
    });

    it("choosing 限界上下文 inside a bounded context creates a nested nested context with a relative override", async () => {
        const model = pkgOnlyModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        const pkgBox = pkgEl(container, "p").querySelector(".uml-pkg-box") as Element;

        const menu = await openMenu(container, pkgBox, 60, 62);
        expect(byTestId(container, "create-target").textContent?.trim()).toBe("在「限界上下文」限界上下文内新建");
        await fireEvent.click(menu.querySelector('[data-create="pkg"]') as Element);
        await waitFor(() => expect(store.getState().file.model.packages).toHaveLength(2));
        const state = store.getState().file.model;
        const child = state.packages[1];
        expect(child).toMatchObject({ parentId: "p", name: "新限界上下文" });
        expect(state.layout?.packages?.[child.id]).toEqual({ x: 16, y: 34 });
        // Parent expands to enclose the nested package: 16 + 172 + 16 × 34 + 50 + 16 = 204 × 100.
        await waitFor(() => expect(pkgNums(container, child.id)).toEqual({ x: 44, y: 62, w: 172, h: 50 }));
        expect(pkgNums(container, "p")).toEqual({ x: 28, y: 28, w: 204, h: 100 });
        expect(byTestId(container, "form-title").textContent).toBe("新限界上下文");
        await waitFor(() => expect(document.activeElement).toBe(container.querySelector('[data-bind="pkg.name"]')));
    });

    it("consecutive creations at nearby blank points never overlap (gap ≥ 8px, each keeps its spot)", async () => {
        const model = pkgOnlyModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        const pkgBox = () => pkgEl(container, "p").querySelector(".uml-pkg-box") as Element;

        // 1st class at (60, 62) → relative (16, 34), absolute (44, 62).
        await openMenu(container, pkgBox(), 60, 62);
        await fireEvent.click(menuItems(container)[0]);
        await waitFor(() => expect(store.getState().file.model.classifiers).toHaveLength(1));

        // Package grew to 184 × 108 (28..212, 28..136); (170, 130) is blank below the new class.
        await waitFor(() => expect(pkgNums(container, "p")).toEqual({ x: 28, y: 28, w: 184, h: 108 }));
        const menu2 = await openMenu(container, pkgBox(), 170, 130);
        expect(byTestId(container, "create-target").textContent?.trim()).toBe("在「限界上下文」限界上下文内新建");
        await fireEvent.click(menu2.querySelector('[data-create="class"]') as Element);
        await waitFor(() => expect(store.getState().file.model.classifiers).toHaveLength(2));

        const state = store.getState().file.model;
        const [first, second] = state.classifiers;
        expect(state.layout?.classifiers?.[first.id]).toEqual({ x: 16, y: 34 });
        // Ring 9 (0, +9) from the clamped center → (44, 134) = relative (16, 106).
        expect(state.layout?.classifiers?.[second.id]).toEqual({ x: 16, y: 106 });
        const after = computeClassLayout(state, "zh");
        const a = after.boxes[first.id];
        const b = after.boxes[second.id];
        expect(a).toMatchObject({ x: 44, y: 62, w: 152, h: 58 });
        expect(b).toMatchObject({ x: 44, y: 134, w: 152, h: 58 });
        // Vertical gap 134 − 120 = 14 ≥ 8 (non-overlapping), package grew to 184 × 180.
        expect(b.y - (a.y + a.h)).toBeGreaterThanOrEqual(8);
        expect(pkgNums(container, "p")).toEqual({ x: 28, y: 28, w: 184, h: 180 });
        await waitFor(() => expect(nodeEl(container, second.id).getAttribute("transform")).toBe("translate(44,134)"));
    });

    it("at 50% zoom the double-click point is mapped through ÷ zoom", async () => {
        const model = pkgOnlyModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width * 0.5, layout.height * 0.5);
        await fireEvent.click(container.querySelector("#uml-zoom-out") as HTMLElement);
        await fireEvent.click(container.querySelector("#uml-zoom-out") as HTMLElement);
        expect(byTestId(container, "zoom-pct").textContent).toBe("50%");
        const svg = container.querySelector(".uml-diagram") as Element;

        // Client (30, 31) ÷ 0.5 = view (60, 62) → inside package p.
        const menu = await openMenu(container, svg, 30, 31);
        expect(byTestId(container, "create-target").textContent?.trim()).toBe("在「限界上下文」限界上下文内新建");
        await fireEvent.click(menu.querySelector('[data-create="class"]') as Element);
        await waitFor(() => expect(store.getState().file.model.classifiers).toHaveLength(1));
        const state = store.getState().file.model;
        expect(state.layout?.classifiers?.[state.classifiers[0].id]).toEqual({ x: 16, y: 34 });
    });

    it("English locale: menu labels, target titles and generated names follow the UI language", async () => {
        const model = pkgOnlyModel();
        const layout = computeClassLayout(model, "en");
        const { container, store } = await mountPanel({ model, lang: "en_US" });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        const svg = container.querySelector(".uml-diagram") as Element;

        // Inside package p: title + labels.
        const box = pkgEl(container, "p").querySelector(".uml-pkg-box") as Element;
        const menu = await openMenu(container, box, 60, 62);
        expect(menu.getAttribute("aria-label")).toBe("Create element");
        expect(byTestId(container, "create-target").textContent?.trim()).toBe("Create inside bounded context “限界上下文”");
        expect(menuItems(container).slice(0, 3).map((el) => (el.textContent ?? "").replace(/^[CIP]/, "").trim())).toEqual(["Class", "Interface", "Bounded Context"]);
        expect((menuItems(container)[3].textContent ?? "").replace(/^✎/, "").trim()).toBe("+ Add note");
        await fireEvent.click(menu.querySelector('[data-create="interface"]') as Element);
        await waitFor(() => expect(store.getState().file.model.classifiers).toHaveLength(1));
        const state = store.getState().file.model;
        expect(state.classifiers[0]).toMatchObject({ kind: "interface", name: "New interface", packageId: "p" });
        expect(byTestId(container, "form-title").textContent).toBe("New interface");

        // Top-level title after the package grew (point outside all packages).
        const layout2 = computeClassLayout(state, "en");
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout2.width, layout2.height);
        await openMenu(container, svg, 300, 200);
        expect(byTestId(container, "create-target").textContent?.trim()).toBe("Create unassigned (top level)");
    });
});

describe("double-click exclusions and thresholds (AC-57 implementation notes)", () => {
    it("never opens on existing nodes, relations, bounded context tab / text, bounded context handles or node handles", async () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        const before = JSON.stringify(store.getState().file.model);

        // Existing class frame.
        await dblClick(nodeEl(container, "n-product"), 450, 100);
        expect(queryByTestId(container, "create-menu")).toBeNull();
        // Existing interface frame.
        await dblClick(nodeEl(container, "n-channel"), 700, 100);
        expect(queryByTestId(container, "create-menu")).toBeNull();
        // Relation edge.
        const edge = container.querySelector('.uml-diagram [data-edge="e-order-pay"]') as Element;
        await dblClick(edge, 500, 200);
        expect(queryByTestId(container, "create-menu")).toBeNull();
        // Package tab path and its text (v16: rename zone — never the create menu).
        await dblClick(container.querySelector('.uml-pkg-frame[data-pkg="pkg-product"] .uml-pkg-tab') as Element, 420, 40);
        expect(queryByTestId(container, "create-menu")).toBeNull();
        const tabText = container.querySelector('.uml-pkg-frame[data-pkg="pkg-product"] .uml-pkg-tab-text') as Element | null;
        if (tabText) {
            await dblClick(tabText, 430, 41);
            expect(queryByTestId(container, "create-menu")).toBeNull();
        }

        // Package resize handles (selected package).
        await fireEvent.click(container.querySelector('[data-sel="package:pkg-product"]') as HTMLElement);
        const pkgHandle = container.querySelector('[data-pkg-handle="se"]') as Element;
        expect(pkgHandle).not.toBeNull();
        await dblClick(pkgHandle, 603, 180);
        expect(queryByTestId(container, "create-menu")).toBeNull();

        // Node resize handles (selected class).
        await fireEvent.click(container.querySelector('[data-sel="classifier:n-product"]') as HTMLElement);
        const nodeHandle = container.querySelector('[data-node-handle="se"]') as Element;
        expect(nodeHandle).not.toBeNull();
        await dblClick(nodeHandle, 587, 164);
        expect(queryByTestId(container, "create-menu")).toBeNull();

        expect(JSON.stringify(store.getState().file.model)).toBe(before);
    });

    it("requires both pointerdowns within 450ms and 6px; a dialog being open also suppresses the menu", async () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        const svg = container.querySelector(".uml-diagram") as Element;

        // Movement ≥ 6px between the two presses → no menu.
        await dblClick(svg, 500, 250, { dx: 8 });
        expect(queryByTestId(container, "create-menu")).toBeNull();
        await dblClick(svg, 500, 250, { dy: -7 });
        expect(queryByTestId(container, "create-menu")).toBeNull();
        // 5px displacement (diagonal 3,4 → 5) still counts as the same point.
        await openMenu(container, svg, 500, 250, { dx: 3, dy: 4 });
        await fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
        await waitFor(() => expect(queryByTestId(container, "create-menu")).toBeNull());

        // Gap ≥ 450ms between the two presses → no menu.
        await dblClick(svg, 500, 250, { gap: 450 });
        expect(queryByTestId(container, "create-menu")).toBeNull();
        // Gap just below 450ms → opens.
        await openMenu(container, svg, 500, 250, { gap: 449 });
        await fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
        await waitFor(() => expect(queryByTestId(container, "create-menu")).toBeNull());

        // While a dialog is open the canvas never opens the menu.
        await fireEvent.click(container.querySelector("#uml-btn-help") as HTMLElement);
        expect(queryByTestId(container, "help-dialog")).not.toBeNull();
        await dblClick(svg, 500, 250);
        expect(queryByTestId(container, "create-menu")).toBeNull();
        await fireEvent.keyDown(window, { key: "Escape" });
        await waitFor(() => expect(queryByTestId(container, "help-dialog")).toBeNull());
        expect(store.getState().file.model.classifiers).toHaveLength(6);
    });

    it("empty-state card double-clicks never open the menu; only blank canvas does", async () => {
        const model: Model = { name: "", packages: [], classifiers: [], relations: [] };
        const { container } = await mountPanel({ model });
        const card = container.querySelector(".uml-empty-state") as Element;
        await dblClick(card, 200, 200);
        expect(queryByTestId(container, "create-menu")).toBeNull();
        const btn = byTestId(container, "empty-add-class");
        await dblClick(btn, 200, 200);
        expect(queryByTestId(container, "create-menu")).toBeNull();
        // Blank stage area still works.
        await openMenu(container, container.querySelector(".uml-canvas-stage") as Element, 300, 200);
    });
});
