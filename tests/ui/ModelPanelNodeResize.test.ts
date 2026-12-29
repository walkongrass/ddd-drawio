import { fireEvent } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildClassDiagramXml } from "@/model/drawio/classDiagram";
import { computeClassLayout } from "@/model/drawio/classLayout";
import { validateClassXml } from "@/model/drawio/classValidateXml";
import { createSampleModel } from "@/model/uml/sample";
import type { Model } from "@/model/uml/types";
import { nestedModel } from "../model/drawio/umlFixtures";
import { byTestId, mountPanel, queryByTestId } from "./helpers";

const NOW = "2026-12-16T08:30:00.000Z";

function mockSvgRect(svg: SVGSVGElement, layoutWidth: number, layoutHeight: number): void {
    vi.spyOn(svg, "getBoundingClientRect").mockImplementation(
        () =>
            ({
                left: 0,
                top: 0,
                width: layoutWidth,
                height: layoutHeight,
                right: layoutWidth,
                bottom: layoutHeight,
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

function nodeNums(container: HTMLElement, id: string): { x: number; y: number; w: number; h: number } {
    const el = nodeEl(container, id);
    const m = /translate\(([-0-9.]+),([-0-9.]+)\)/.exec(el.getAttribute("transform") ?? "");
    const rect = el.querySelector(".uml-nd-box");
    if (!m || !rect) {
        throw new Error(`no geometry for ${id}`);
    }
    return { x: Number(m[1]), y: Number(m[2]), w: Number(rect.getAttribute("width")), h: Number(rect.getAttribute("height")) };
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

function handle(container: HTMLElement, dir: string): Element {
    const el = container.querySelector(`[data-node-handle="${dir}"]`);
    if (!el) {
        throw new Error(`node handle ${dir} not found`);
    }
    return el;
}

async function selectClassifier(container: HTMLElement, id: string): Promise<void> {
    await fireEvent.click(container.querySelector(`[data-sel="classifier:${id}"]`) as HTMLElement);
}

function validatedXml(store: { getState: () => { file: { model: Model } } }): string {
    const xml = buildClassDiagramXml(store.getState().file.model, { lang: "zh", modified: NOW }).xml;
    expect(validateClassXml(xml)).toEqual([]);
    return xml;
}

/** Root package p with one member-less class a (natural 152×58), manual position (60, 50) inside the package. */
function spacedModel(): Model {
    const model: Model = {
        name: "spaced",
        packages: [{ id: "p", parentId: null, name: "限界上下文" }],
        classifiers: [{ id: "a", kind: "class", packageId: "p", name: "A", abstract: false, attributes: [], methods: [] }],
        relations: []
    };
    model.layout = { classifiers: { a: { x: 60, y: 50 } } };
    return model;
}

afterEach(() => {
    vi.restoreAllMocks();
});

describe("class / interface resize handles (v0.2.0 §10.10 / AC-92, AC-96)", () => {
    it("shows 8 handles for a selected class only, none when unselected; selecting a bounded context shows only bounded context handles", async () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        const { container } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);

        expect(container.querySelectorAll("[data-node-handle]")).toHaveLength(0);
        expect(container.querySelectorAll("[data-pkg-handle]")).toHaveLength(0);

        await selectClassifier(container, "n-product");
        const handles = Array.from(container.querySelectorAll("[data-node-handle]"));
        expect(handles.map((el) => el.getAttribute("data-node-handle"))).toEqual(["nw", "n", "ne", "e", "se", "s", "sw", "w"]);
        const cursors = Object.fromEntries(handles.map((el) => [el.getAttribute("data-node-handle"), (el as SVGElement).style.cursor]));
        expect(cursors).toEqual({
            nw: "nwse-resize",
            n: "ns-resize",
            ne: "nesw-resize",
            e: "ew-resize",
            se: "nwse-resize",
            s: "ns-resize",
            sw: "nesw-resize",
            w: "ew-resize"
        });
        // Same style / size as package handles: 8px dot, 20px hit area at 100%.
        expect(Number(handles[4].querySelector('[data-role="handle-dot"]')?.getAttribute("width"))).toBe(8);
        expect(Number(handles[4].querySelector('[data-role="handle-hit"]')?.getAttribute("width"))).toBe(20);
        // Handle centers sit on the node box corners / edge midpoints (n-product box: 402,62 185×102).
        const centers = Object.fromEntries(
            handles.map((el) => {
                const dot = el.querySelector('[data-role="handle-dot"]') as Element;
                const size = Number(dot.getAttribute("width"));
                return [el.getAttribute("data-node-handle"), { x: Number(dot.getAttribute("x")) + size / 2, y: Number(dot.getAttribute("y")) + size / 2 }];
            })
        );
        expect(centers.nw).toEqual({ x: 402, y: 62 });
        expect(centers.e).toEqual({ x: 587, y: 113 });
        expect(centers.se).toEqual({ x: 587, y: 164 });
        expect(container.querySelectorAll("[data-pkg-handle]")).toHaveLength(0);

        // Selecting a package shows only the package's 8 handles.
        await fireEvent.click(container.querySelector('[data-sel="package:pkg-product"]') as HTMLElement);
        expect(container.querySelectorAll("[data-node-handle]")).toHaveLength(0);
        expect(container.querySelectorAll("[data-pkg-handle]")).toHaveLength(8);

        // Screen-constant size at 50% zoom: 8 / 0.5 = 16 view units; hit 20 / 0.5 = 40 clamped to 30.
        await selectClassifier(container, "n-product");
        await fireEvent.click(container.querySelector("#uml-zoom-out") as HTMLElement);
        await fireEvent.click(container.querySelector("#uml-zoom-out") as HTMLElement);
        expect(byTestId(container, "zoom-pct").textContent).toBe("50%");
        expect(Number(handle(container, "se").querySelector('[data-role="handle-dot"]')?.getAttribute("width"))).toBe(16);
        expect(Number(handle(container, "se").querySelector('[data-role="handle-hit"]')?.getAttribute("width"))).toBe(30);
    });

    it("moves the ＋ link handle to the right edge title-band center line (class header 30, interface header 44)", async () => {
        const { container } = await mountPanel({ model: createSampleModel() });
        // n-product: class box 185 wide, header 30 → right edge at title-band center y = 15.
        expect(nodeEl(container, "n-product").querySelector(".uml-lnk-dot")?.getAttribute("transform")).toBe("translate(185,15)");
        // n-channel: interface box 340 wide, header 44 → y = 22.
        expect(nodeEl(container, "n-channel").querySelector(".uml-lnk-dot")?.getAttribute("transform")).toBe("translate(340,22)");
        // Selected class: the e handle sits at the right-edge midpoint (y = 62 + 51 = 113), clear of the ＋ handle at y = 77.
        await selectClassifier(container, "n-product");
        const eDot = handle(container, "e").querySelector('[data-role="handle-dot"]') as Element;
        const eSize = Number(eDot.getAttribute("width"));
        expect(Number(eDot.getAttribute("y")) + eSize / 2).toBe(62 + 102 / 2);
    });
});

describe("class / interface resize drag (AC-92 – AC-97)", () => {
    it("se resize of an auto-layout node freezes its position, expands the parent bounded context live, commits {x,y,w,h} and exports", async () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        await selectClassifier(container, "n-product");
        const scroller = container.querySelector(".uml-canvas-scroll") as HTMLElement;

        // n-product: auto-layout node in pkg-product at relative (16, 34), natural 185 × 102.
        const se = handle(container, "se");
        await fireEvent.pointerDown(se, { button: 0, clientX: 587, clientY: 164 });
        await fireEvent.pointerMove(window, { clientX: 627, clientY: 204 }); // dx = dy = 40
        expect(nodeNums(container, "n-product")).toEqual({ x: 402, y: 62, w: 225, h: 142 });
        // pkg-product expands to 16 + 225 + 16 × 34 + 142 + 16 = 257 × 192; pkg-pay reflows after it.
        expect(pkgNums(container, "pkg-product")).toEqual({ x: 386, y: 28, w: 257, h: 192 });
        expect(pkgNums(container, "pkg-pay").x).toBe(669);
        expect(scroller.classList.contains("is-pkg-drag")).toBe(true);

        await fireEvent.pointerUp(window, { clientX: 627, clientY: 204 });
        const state = store.getState().file.model;
        expect(state.layout).toEqual({ classifiers: { "n-product": { x: 16, y: 34, w: 225, h: 142 } } });
        expect(byTestId(container, "toast").textContent).toBe("已调整「商品 Product」大小（225 × 142，导出同步；「重置布局」可恢复）");
        expect((container.querySelector("#uml-reset-layout") as HTMLButtonElement).disabled).toBe(false);
        expect(scroller.classList.contains("is-pkg-drag")).toBe(false);

        // Committed layout matches the preview: node, expanded package and shifted sibling.
        const after = computeClassLayout(state, "zh");
        expect(after.boxes["n-product"]).toEqual({ x: 402, y: 62, w: 225, h: 142 });
        expect(after.pkgNatural["pkg-product"]).toEqual({ w: 257, h: 192 });
        expect(after.pkgBoxes["pkg-pay"].x).toBe(669);
        expect(nodeNums(container, "n-product")).toEqual({ x: 402, y: 62, w: 225, h: 142 });

        const xml = validatedXml(store);
        expect(xml).toContain('<mxGeometry x="16" y="34" width="225" height="142" as="geometry" />');
        // Member rows of the resized class follow the effective width.
        expect(xml).toMatch(/<mxCell id="node-n-product-div"[^>]*parent="node-n-product">\s*<mxGeometry x="0" y="[0-9.]+" width="225" height="1.1" as="geometry" \/>/);
    });

    it("never shrinks below the natural content size; w / n handles move the origin and keep the opposite edge", async () => {
        // se dragged far up-left: stops at the natural 152 × 58.
        const m1 = spacedModel();
        const l1 = computeClassLayout(m1, "zh");
        expect(l1.boxes.a).toEqual({ x: 88, y: 78, w: 152, h: 58 });
        const p1 = await mountPanel({ model: m1 });
        mockSvgRect(p1.container.querySelector(".uml-diagram") as SVGSVGElement, l1.width, l1.height);
        await selectClassifier(p1.container, "a");
        await fireEvent.pointerDown(handle(p1.container, "se"), { button: 0, clientX: 240, clientY: 136 });
        await fireEvent.pointerMove(window, { clientX: -260, clientY: -364 }); // dx = dy = -500
        expect(nodeNums(p1.container, "a")).toEqual({ x: 88, y: 78, w: 152, h: 58 });
        await fireEvent.pointerUp(window, { clientX: -260, clientY: -364 });
        expect(p1.store.getState().file.model.layout).toEqual({ classifiers: { a: { x: 60, y: 50, w: 152, h: 58 } } });
        expect(byTestId(p1.container, "toast").textContent).toBe("已调整「A」大小（152 × 58，导出同步；「重置布局」可恢复）");
        validatedXml(p1.store);

        // w handle dragged left by 30: x 60 → 30, right edge stays at 60 + 152 = 212 → w = 182.
        const m2 = spacedModel();
        const p2 = await mountPanel({ model: m2 });
        mockSvgRect(p2.container.querySelector(".uml-diagram") as SVGSVGElement, l1.width, l1.height);
        await selectClassifier(p2.container, "a");
        await fireEvent.pointerDown(handle(p2.container, "w"), { button: 0, clientX: 88, clientY: 107 });
        await fireEvent.pointerMove(window, { clientX: 58, clientY: 107 });
        expect(nodeNums(p2.container, "a")).toEqual({ x: 58, y: 78, w: 182, h: 58 });
        await fireEvent.pointerUp(window, { clientX: 58, clientY: 107 });
        expect(p2.store.getState().file.model.layout).toEqual({ classifiers: { a: { x: 30, y: 50, w: 182, h: 58 } } });
        expect(byTestId(p2.container, "toast").textContent).toBe("已调整「A」大小（182 × 58，导出同步；「重置布局」可恢复）");

        // w handle dragged far right: clamps at the package inner padding x = 16, right edge fixed → stays natural.
        const m3 = spacedModel();
        const p3 = await mountPanel({ model: m3 });
        mockSvgRect(p3.container.querySelector(".uml-diagram") as SVGSVGElement, l1.width, l1.height);
        await selectClassifier(p3.container, "a");
        await fireEvent.pointerDown(handle(p3.container, "w"), { button: 0, clientX: 88, clientY: 107 });
        await fireEvent.pointerMove(window, { clientX: 1088, clientY: 107 });
        expect(nodeNums(p3.container, "a")).toEqual({ x: 88, y: 78, w: 152, h: 58 });
        await fireEvent.pointerUp(window, { clientX: 1088, clientY: 107 });
        expect(p3.store.getState().file.model.layout).toEqual({ classifiers: { a: { x: 60, y: 50, w: 152, h: 58 } } });

        // n handle dragged up by 10 (stopping above the package top padding 34): y 50 → 40, bottom edge
        // stays at 50 + 58 = 108 → h = 68.
        const m4 = spacedModel();
        const p4 = await mountPanel({ model: m4 });
        mockSvgRect(p4.container.querySelector(".uml-diagram") as SVGSVGElement, l1.width, l1.height);
        await selectClassifier(p4.container, "a");
        await fireEvent.pointerDown(handle(p4.container, "n"), { button: 0, clientX: 164, clientY: 78 });
        await fireEvent.pointerMove(window, { clientX: 164, clientY: 68 });
        expect(nodeNums(p4.container, "a")).toEqual({ x: 88, y: 68, w: 152, h: 68 });
        await fireEvent.pointerUp(window, { clientX: 164, clientY: 68 });
        expect(p4.store.getState().file.model.layout).toEqual({ classifiers: { a: { x: 60, y: 40, w: 152, h: 68 } } });

        // n handle dragged far down: clamps at the package top padding y = 34, bottom edge fixed → stays natural.
        const m5 = spacedModel();
        const p5 = await mountPanel({ model: m5 });
        mockSvgRect(p5.container.querySelector(".uml-diagram") as SVGSVGElement, l1.width, l1.height);
        await selectClassifier(p5.container, "a");
        await fireEvent.pointerDown(handle(p5.container, "n"), { button: 0, clientX: 164, clientY: 78 });
        await fireEvent.pointerMove(window, { clientX: 164, clientY: 478 });
        expect(nodeNums(p5.container, "a")).toEqual({ x: 88, y: 78, w: 152, h: 58 });
        await fireEvent.pointerUp(window, { clientX: 164, clientY: 478 });
        expect(p5.store.getState().file.model.layout).toEqual({ classifiers: { a: { x: 60, y: 50, w: 152, h: 58 } } });
    });

    it("nested package: growing a node right / down expands the parent and ancestors live; left / top clamp at 16 / 34 (AC-94)", async () => {
        // v1.8 §17.6 (0.5.0): growing the first node 订单 Order pushes its auto sibling 订单行 to the
        // nearest free spot; resize the column-tail node 订单行 instead so the growth lands conflict-free.
        const model = nestedModel();
        const base = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, base.width, base.height);
        await selectClassifier(container, "n-order-item");
        expect(base.boxes["n-order-item"]).toEqual({ x: 325, y: 262, w: 152, h: 80 });

        const expectedModel: Model = { ...model, layout: { classifiers: { "n-order-item": { x: 16, y: 166, w: 272, h: 110 } } } };
        const expected = computeClassLayout(expectedModel, "zh");
        expect(expected.pkgBoxes["p-aggregate"].w).toBeGreaterThan(base.pkgBoxes["p-aggregate"].w);
        expect(expected.pkgBoxes["p-order"].w).toBeGreaterThan(base.pkgBoxes["p-order"].w);
        expect(expected.pkgBoxes["p-platform"].w).toBeGreaterThan(base.pkgBoxes["p-platform"].w);

        await fireEvent.pointerDown(handle(container, "se"), { button: 0, clientX: 477, clientY: 342 });
        await fireEvent.pointerMove(window, { clientX: 597, clientY: 372 }); // dx = +120, dy = +30 → 272 × 110
        expect(nodeNums(container, "n-order-item")).toEqual({
            x: expected.boxes["n-order-item"].x,
            y: expected.boxes["n-order-item"].y,
            w: 272,
            h: 110
        });
        expect(pkgNums(container, "p-aggregate")).toEqual({
            x: expected.pkgBoxes["p-aggregate"].x,
            y: expected.pkgBoxes["p-aggregate"].y,
            w: expected.pkgBoxes["p-aggregate"].w,
            h: expected.pkgBoxes["p-aggregate"].h
        });
        expect(pkgNums(container, "p-order")).toEqual({
            x: expected.pkgBoxes["p-order"].x,
            y: expected.pkgBoxes["p-order"].y,
            w: expected.pkgBoxes["p-order"].w,
            h: expected.pkgBoxes["p-order"].h
        });
        expect(pkgNums(container, "p-platform")).toEqual({
            x: expected.pkgBoxes["p-platform"].x,
            y: expected.pkgBoxes["p-platform"].y,
            w: expected.pkgBoxes["p-platform"].w,
            h: expected.pkgBoxes["p-platform"].h
        });

        await fireEvent.pointerUp(window, { clientX: 597, clientY: 372 });
        expect(store.getState().file.model.layout).toEqual({ classifiers: { "n-order-item": { x: 16, y: 166, w: 272, h: 110 } } });
        expect(byTestId(container, "toast").textContent).toBe("已调整「订单行 OrderItem」大小（272 × 110，导出同步；「重置布局」可恢复）");
        validatedXml(store);

        // Fresh mount: w / n handles cannot cross the package inner padding (16 / 34); right / bottom stay fixed → natural size.
        const { container: c2 } = await mountPanel({ model: nestedModel() });
        mockSvgRect(c2.querySelector(".uml-diagram") as SVGSVGElement, base.width, base.height);
        await selectClassifier(c2, "n-order");
        await fireEvent.pointerDown(handle(c2, "w"), { button: 0, clientX: 325, clientY: 181 });
        await fireEvent.pointerMove(window, { clientX: 225, clientY: 181 });
        expect(nodeNums(c2, "n-order")).toEqual({ x: 325, y: 130, w: 236, h: 102 });
        await fireEvent.pointerCancel(window);
        await fireEvent.pointerDown(handle(c2, "n"), { button: 0, clientX: 443, clientY: 130 });
        await fireEvent.pointerMove(window, { clientX: 443, clientY: 30 });
        expect(nodeNums(c2, "n-order")).toEqual({ x: 325, y: 130, w: 236, h: 102 });
        await fireEvent.pointerCancel(window);
        expect(queryByTestId(c2, "node-chip")).toBeNull();
    });

    it("cancels with Escape or pointercancel: restores the original size and writes no override", async () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        await selectClassifier(container, "n-product");
        const before = JSON.stringify(store.getState().file.model);

        await fireEvent.pointerDown(handle(container, "se"), { button: 0, clientX: 587, clientY: 164 });
        await fireEvent.pointerMove(window, { clientX: 627, clientY: 204 });
        expect(nodeNums(container, "n-product")).toEqual({ x: 402, y: 62, w: 225, h: 142 });
        expect(container.querySelector(".uml-canvas-scroll")?.classList.contains("is-pkg-drag")).toBe(true);
        await fireEvent.keyDown(window, { key: "Escape" });
        expect(nodeNums(container, "n-product")).toEqual({ x: 402, y: 62, w: 185, h: 102 });
        expect(container.querySelector(".uml-canvas-scroll")?.classList.contains("is-pkg-drag")).toBe(false);
        await fireEvent.pointerUp(window, { clientX: 627, clientY: 204 });
        expect(JSON.stringify(store.getState().file.model)).toBe(before);

        await fireEvent.pointerDown(handle(container, "se"), { button: 0, clientX: 587, clientY: 164 });
        await fireEvent.pointerMove(window, { clientX: 627, clientY: 204 });
        expect(nodeNums(container, "n-product")).toEqual({ x: 402, y: 62, w: 225, h: 142 });
        await fireEvent.pointerCancel(window);
        expect(nodeNums(container, "n-product")).toEqual({ x: 402, y: 62, w: 185, h: 102 });
        await fireEvent.pointerUp(window, { clientX: 627, clientY: 204 });
        expect(JSON.stringify(store.getState().file.model)).toBe(before);
    });

    it("moving a resized node keeps w / h (same bounded context and into another bounded context), only x / y change (AC-95 保留规则)", async () => {
        // Same package: n-product manually sized 225 × 142 at relative (16, 34) inside pkg-product.
        const resized = createSampleModel();
        resized.layout = { classifiers: { "n-product": { x: 16, y: 34, w: 225, h: 142 } } };
        const layout = computeClassLayout(resized, "zh");
        expect(layout.boxes["n-product"]).toEqual({ x: 402, y: 62, w: 225, h: 142 });

        const a = await mountPanel({ model: resized });
        mockSvgRect(a.container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        await fireEvent.pointerDown(nodeEl(a.container, "n-product"), { button: 0, clientX: 450, clientY: 100 });
        await fireEvent.pointerMove(window, { clientX: 470, clientY: 100 }); // delta +20 → relative x 36
        // During the drag the transient override carries position only; the committed w / h are kept.
        expect(nodeNums(a.container, "n-product")).toEqual({ x: 422, y: 62, w: 225, h: 142 });
        expect(queryByTestId(a.container, "node-chip")?.getAttribute("data-kind")).toBe("inside");
        await fireEvent.pointerUp(window, { clientX: 470, clientY: 100 });
        expect(a.store.getState().file.model.layout).toEqual({ classifiers: { "n-product": { x: 36, y: 34, w: 225, h: 142 } } });
        expect(byTestId(a.container, "toast").textContent).toBe("已移动「商品 Product」（位置已保存、导出同步；「重置布局」可恢复自动布局）");
        const after = computeClassLayout(a.store.getState().file.model, "zh");
        expect(after.boxes["n-product"]).toEqual({ x: 422, y: 62, w: 225, h: 142 });
        expect(after.pkgNatural["pkg-product"]).toEqual({ w: 277, h: 192 });
        expect(validatedXml(a.store)).toContain('<mxGeometry x="36" y="34" width="225" height="142" as="geometry" />');

        // Into another package (v1.8 §17.5, 0.5.0): grab near the box's top-left corner and drop into
        // the free strip below 支付's auto nodes (n-alipay ends at rel y = 320 → 328 keeps an 8px gap);
        // the old rel (83, 34) landing overlapped n-channel and would be pushed away by avoidance.
        // pkg-pay starts at x = 669 after the widened pkg-product; top-left rel = (685 − 669, 356 − 28) = (16, 328).
        const b = await mountPanel({ model: structuredClone(resized) });
        mockSvgRect(b.container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        await fireEvent.pointerDown(nodeEl(b.container, "n-product"), { button: 0, clientX: 403, clientY: 63 });
        await fireEvent.pointerMove(window, { clientX: 686, clientY: 357 });
        expect(queryByTestId(b.container, "node-chip")?.getAttribute("data-kind")).toBe("in");
        expect(nodeNums(b.container, "n-product")).toEqual({ x: 685, y: 356, w: 225, h: 142 });
        await fireEvent.pointerUp(window, { clientX: 686, clientY: 357 });
        const state = b.store.getState().file.model;
        expect(state.classifiers.find((c) => c.id === "n-product")!.packageId).toBe("pkg-pay");
        expect(state.layout).toEqual({ classifiers: { "n-product": { x: 16, y: 328, w: 225, h: 142 } } });
        expect(byTestId(b.container, "toast").textContent).toBe("已将「商品 Product」移入「支付」限界上下文（停在落点，位置已保存）");
        // pkg-product is now empty (172 wide), pkg-pay shifts to x = 584 and grows 16px taller than the
        // dropped node's bottom; the node sits at 584 + 16 = 600.
        const afterB = computeClassLayout(state, "zh");
        expect(afterB.pkgBoxes["pkg-pay"].x).toBe(584);
        expect(afterB.boxes["n-product"]).toEqual({ x: 600, y: 356, w: 225, h: 142 });
    });

    it("root-level node: se grows the box, w handle may cross the left margin (normalized shift); exports are valid", async () => {
        const model: Model = {
            name: "root-resize",
            packages: [],
            classifiers: [{ id: "a", kind: "class", packageId: null, name: "A", abstract: false, attributes: [], methods: [] }],
            relations: []
        };
        model.layout = { classifiers: { a: { x: 28, y: 28 } } };
        const layout = computeClassLayout(model, "zh");
        expect(layout.boxes.a).toEqual({ x: 28, y: 28, w: 152, h: 58 });
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        await selectClassifier(container, "a");

        await fireEvent.pointerDown(handle(container, "se"), { button: 0, clientX: 180, clientY: 86 });
        await fireEvent.pointerMove(window, { clientX: 220, clientY: 116 }); // dx = 40, dy = 30
        expect(nodeNums(container, "a")).toEqual({ x: 28, y: 28, w: 192, h: 88 });
        await fireEvent.pointerUp(window, { clientX: 220, clientY: 116 });
        expect(store.getState().file.model.layout).toEqual({ classifiers: { a: { x: 28, y: 28, w: 192, h: 88 } } });
        expect(byTestId(container, "toast").textContent).toBe("已调整「A」大小（192 × 88，导出同步；「重置布局」可恢复）");
        const xml = validatedXml(store);
        expect(xml).toContain('<mxGeometry x="28" y="28" width="192" height="88" as="geometry" />');

        // w handle dragged left by 30: world x = −2, right edge stays at 28 + 152 = 180 → w = 182;
        // normalization shifts the diagram right by 30 on release (committed box sits at page x = 28).
        const { container: c2, store: s2 } = await mountPanel({ model: { name: "root-resize", packages: [], classifiers: [{ id: "a", kind: "class", packageId: null, name: "A", abstract: false, attributes: [], methods: [] }], relations: [], layout: { classifiers: { a: { x: 28, y: 28 } } } } });
        mockSvgRect(c2.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        await selectClassifier(c2, "a");
        await fireEvent.pointerDown(handle(c2, "w"), { button: 0, clientX: 28, clientY: 57 });
        await fireEvent.pointerMove(window, { clientX: -2, clientY: 57 });
        expect(nodeNums(c2, "a")).toEqual({ x: 28, y: 28, w: 182, h: 58 });
        await fireEvent.pointerUp(window, { clientX: -2, clientY: 57 });
        expect(s2.getState().file.model.layout).toEqual({ classifiers: { a: { x: -2, y: 28, w: 182, h: 58 } } });
        const after = computeClassLayout(s2.getState().file.model, "zh");
        expect(after.shift).toEqual({ x: 30, y: 0 });
        expect(after.boxes.a).toEqual({ x: 28, y: 28, w: 182, h: 58 });
        validatedXml(s2);
    });
});

describe("reset layout and copy (AC-95, AC-97)", () => {
    it("reset layout clears a classifier size override and restores the natural box; confirm copy mentions class sizes", async () => {
        const model = createSampleModel();
        model.layout = { classifiers: { "n-product": { x: 16, y: 34, w: 225, h: 142 } } };
        const { container, store } = await mountPanel({ model });
        expect(nodeNums(container, "n-product")).toEqual({ x: 402, y: 62, w: 225, h: 142 });
        const resetBtn = container.querySelector("#uml-reset-layout") as HTMLButtonElement;
        expect(resetBtn.disabled).toBe(false);
        expect(resetBtn.title).toBe("重置布局：清除手动调整的限界上下文位置 / 大小与类 / 接口位置 / 大小，恢复自动布局");

        await fireEvent.click(resetBtn);
        expect(container.querySelector('[data-testid="confirm-line"]')?.textContent).toBe(
            "将清除所有手动调整的限界上下文位置 / 大小与类 / 接口位置 / 大小，恢复自动布局。备注的手动位置一并清除。关系连线的手动走线一并清除。连线样式一并恢复自动。类、接口、关系与文字内容不受影响。确定重置？"
        );
        await fireEvent.click(byTestId(container, "confirm-ok"));
        expect(store.getState().file.model.layout).toBeUndefined();
        expect(nodeNums(container, "n-product")).toEqual({ x: 402, y: 62, w: 185, h: 102 });
        expect(pkgNums(container, "pkg-product")).toEqual({ x: 386, y: 28, w: 217, h: 152 });
        expect(pkgNums(container, "pkg-pay").x).toBe(629);
        expect(byTestId(container, "toast").textContent).toBe("已重置为自动布局");
    });

    it("canvas hint and help dialog document class / interface resize, automatic bounded context growth and the ＋ handle move (zh)", async () => {
        const { container } = await mountPanel({ model: createSampleModel() });
        expect(container.querySelector(".uml-cap-hint")?.textContent).toBe(
            "拖节点自由移动（落上下文内归入该限界上下文）· 拖 ＋ 把手连线 · 拖上下文框移动 · 选中限界上下文 / 类 / 接口拖手柄改大小 · 双击空白新建类 / 接口 / 限界上下文 · 双击连线切换类型 · 双击类 / 接口名称或上下文标签改名（选中后 F2）· 双击属性 / 方法分区加一行 · 选中后 Delete / Backspace 删除 · ◧ 左栏 / ◨ 右栏 隐藏侧栏 · Shift+点击多选 · 拖动任一选中项整体移动 · Delete 批量删除 · ＋ 拖到空白处松手快速新建类 / 接口 · Ctrl+Z 撤销 · Ctrl+Shift+Z 重做 · 空白拖拽框选（Shift 加选）"
        );
        await fireEvent.click(container.querySelector("#uml-btn-help") as HTMLElement);
        const help = byTestId(container, "help-dialog");
        const text = help.textContent ?? "";
        expect(text).toContain("v15 / v16 改需口径");
        expect(text).toContain("选中类 / 接口后拖 8 个手柄改大小");
        expect(text).toContain("≥ 自然尺寸");
        expect(text).toContain("layout.classifiers[id].w/h");
        expect(text).toContain("外层限界上下文");
        expect(text).toContain("右缘标题带中线");
        expect(text).toContain("父限界上下文右 / 下边界按「内容 + 16」实时扩充");
        expect(text).toContain("按拖动起点快照判定");
    });

    it("renders the English resize copy (hint, help, reset confirm)", async () => {
        const model = createSampleModel();
        model.layout = { classifiers: { "n-product": { x: 16, y: 34, w: 225, h: 142 } } };
        const { container } = await mountPanel({ model, lang: "en_US" });
        expect(container.querySelector(".uml-cap-hint")?.textContent).toBe(
            "Drag a node to move it freely (drop inside a bounded context to assign it) · drag the ＋ handle to link · drag a bounded context frame to move it · select a bounded context / class / interface and drag its handles to resize · double-click blank to create a class / interface / bounded context · double-click a relation to switch its type · double-click a class / interface name or bounded context tab to rename (F2 when selected) · double-click an attribute / method section to add a row · Delete / Backspace to delete the selected item · ◧ Left / ◨ Right to hide a pane · Shift+click to multi-select · drag any selected item to move them together · Delete to batch-delete selected items · drag ＋ to blank space to quickly create a class / interface · Ctrl+Z to undo · Ctrl+Shift+Z to redo · drag blank to marquee-select (Shift to add)"
        );
        const resetBtn = container.querySelector("#uml-reset-layout") as HTMLButtonElement;
        expect(resetBtn.title).toBe("Reset layout: clear manual bounded context positions / sizes and class / interface positions / sizes and restore the auto layout");
        await fireEvent.click(resetBtn);
        expect(container.querySelector('[data-testid="confirm-line"]')?.textContent).toBe(
            "All manually adjusted bounded context positions / sizes and class / interface positions / sizes will be cleared and the automatic layout restored. Manual note positions will also be cleared. Manual relation routes will also be cleared. Line styles are also reset to automatic. Classes, interfaces, relations and text are not affected. Reset?"
        );
        await fireEvent.click(byTestId(container, "confirm-cancel"));
        await fireEvent.click(container.querySelector("#uml-btn-help") as HTMLElement);
        const text = byTestId(container, "help-dialog").textContent ?? "";
        expect(text).toContain("v15 / v16 change notes");
        expect(text).toContain("select a class / interface and drag its 8 handles to resize");
        expect(text).toContain("layout.classifiers[id].w/h");
        expect(text).toContain("title-band center line");
        expect(text).toContain("Automatic bounded context boundary growth");
    });
});
