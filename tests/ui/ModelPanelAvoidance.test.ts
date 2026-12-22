import { fireEvent, waitFor } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { layoutConflicts } from "@/model/drawio/avoidance";
import { computeClassLayout } from "@/model/drawio/classLayout";
import { createSampleModel } from "@/model/uml/sample";
import type { Model } from "@/model/uml/types";
import { byTestId, mountPanel, queryByTestId, wait } from "./helpers";

const NOW = "2026-12-16T08:30:00.000Z";

afterEach(() => {
    vi.restoreAllMocks();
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

function nodeEl(container: HTMLElement, id: string): Element {
    const el = container.querySelector(`.uml-diagram [data-node="${id}"]`);
    if (!el) {
        throw new Error(`node ${id} not found`);
    }
    return el;
}

function nodePos(container: HTMLElement, id: string): { x: number; y: number } {
    const m = /translate\(([-0-9.]+),([-0-9.]+)\)/.exec(nodeEl(container, id).getAttribute("transform") ?? "");
    if (!m) {
        throw new Error(`no transform for ${id}`);
    }
    return { x: Number(m[1]), y: Number(m[2]) };
}

function nodeNums(container: HTMLElement, id: string): { x: number; y: number; w: number; h: number } {
    const rect = nodeEl(container, id).querySelector(".uml-nd-box");
    if (!rect) {
        throw new Error(`no box for ${id}`);
    }
    return { ...nodePos(container, id), w: Number(rect.getAttribute("width")), h: Number(rect.getAttribute("height")) };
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

function nodeHandle(container: HTMLElement, dir: string): Element {
    const el = container.querySelector(`[data-node-handle="${dir}"]`);
    if (!el) {
        throw new Error(`node handle ${dir} not found`);
    }
    return el;
}

function pkgHandle(container: HTMLElement, dir: string): Element {
    const el = container.querySelector(`[data-pkg-handle="${dir}"]`);
    if (!el) {
        throw new Error(`package handle ${dir} not found`);
    }
    return el;
}

async function selectClassifier(container: HTMLElement, id: string): Promise<void> {
    await fireEvent.click(container.querySelector(`[data-sel="classifier:${id}"]`) as HTMLElement);
}

async function selectPackage(container: HTMLElement, pid: string): Promise<void> {
    await fireEvent.click(container.querySelector(`[data-sel="package:${pid}"]`) as HTMLElement);
}

/** Drags the 订单行 OrderItem node from its centre onto the 订单 Order node's centre (same gesture as Demo V2). */
async function dragOrderItemOntoOrder(container: HTMLElement): Promise<void> {
    const from = { x: 120, y: 113 }; // centre of (44,62,152,102)
    const to = { x: 194, y: 272 }; // centre of (44,194,300,156) → drop box world (118,221) = rel (90,193)
    await fireEvent.pointerDown(nodeEl(container, "n-order-item"), { button: 0, clientX: from.x, clientY: from.y });
    await fireEvent.pointerMove(window, { clientX: to.x, clientY: to.y });
    await fireEvent.pointerUp(window, { clientX: to.x, clientY: to.y });
}

describe("overlap avoidance on drag / resize commits (v1.8 §17.4 #1–4, §17.5, §17.6, §17.10, AC-175–179, 190–192)", () => {
    it("node drag onto another node: the dragged node yields to {90,201}, overrides are written in ONE store update (rev +1) and the toast gets the suffix", async () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store, plugin } = await mountPanel({ model, debounceMs: 5 });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        const revBefore = store.getState().file.rev;
        const updateSpy = vi.spyOn(store, "update");

        await fireEvent.pointerDown(nodeEl(container, "n-order-item"), { button: 0, clientX: 120, clientY: 113 });
        await fireEvent.pointerMove(window, { clientX: 194, clientY: 272 });
        // Dragging still follows 1:1 (no live reflow): the node sits at the drop point (118, 221) while dragging.
        expect(nodePos(container, "n-order-item")).toEqual({ x: 118, y: 221 });
        expect(nodePos(container, "n-order")).toEqual({ x: 44, y: 194 });
        await fireEvent.pointerUp(window, { clientX: 194, clientY: 272 });

        const state = store.getState().file.model;
        expect(state.layout).toEqual({ classifiers: { "n-order-item": { x: 90, y: 201 } } });
        expect(layoutConflicts(state)).toEqual([]);
        // The whole commit (drop membership + active override + yielded overrides) is ONE store update.
        expect(updateSpy).toHaveBeenCalledTimes(1);
        expect(byTestId(container, "toast").textContent).toBe(
            "已移动「订单行 OrderItem」（位置已保存、导出同步；「重置布局」可恢复自动布局；已自动避让重叠：「订单行 OrderItem」 移到最近空位）"
        );
        // Selection stays on the dragged node; the rendered boxes reflect the avoided position.
        expect(byTestId(container, "form-title").textContent).toBe("订单行 OrderItem");
        expect(nodePos(container, "n-order-item")).toEqual({ x: 118, y: 229 });
        expect(nodePos(container, "n-order")).toEqual({ x: 44, y: 62 });
        expect((container.querySelector("#uml-reset-layout") as HTMLButtonElement).disabled).toBe(false);
        await waitFor(() => {
            const saved = plugin.files["projects/prj-legacy.json"] as { rev: number; model: Model };
            expect(saved.rev).toBe(revBefore + 1);
            expect(saved.model.layout).toEqual({ classifiers: { "n-order-item": { x: 90, y: 201 } } });
        });
    });

    it("en locale: the avoidance suffix uses the English template and curly-quoted names", async () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model, lang: "en_US" });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);

        await dragOrderItemOntoOrder(container);
        expect(store.getState().file.model.layout).toEqual({ classifiers: { "n-order-item": { x: 90, y: 201 } } });
        expect(byTestId(container, "toast").textContent).toBe(
            "Moved “订单行 OrderItem” (position saved and exported; “Reset layout” restores the auto layout; auto-avoided overlap: “订单行 OrderItem” moved to the nearest free spot)"
        );
    });

    it("bounded context drag onto another package: the whole dragged bounded context yields above the pinned 支付 to (629,-132) with its subtree and the toast gets the suffix", async () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store, plugin } = await mountPanel({ model, debounceMs: 5 });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        const revBefore = store.getState().file.rev;
        const updateSpy = vi.spyOn(store, "update");

        // pkg-product starts at (386,28); drag delta (243, 0) → drop at (629, 28), on top of the pinned
        // 支付 package at (629, 28) → v1.11 §2.5: 订单 / 支付 stay pinned, 商品 yields whole to the
        // nearest free spot above 支付: (629, -132) in world coords (normalization shift y = 160).
        const frame = container.querySelector('.uml-pkg-frame[data-pkg="pkg-product"]') as Element;
        await fireEvent.pointerDown(frame, { button: 0, clientX: 100, clientY: 100 });
        await fireEvent.pointerMove(window, { clientX: 343, clientY: 100 });
        expect(pkgNums(container, "pkg-product")).toEqual({ x: 629, y: 28, w: 217, h: 152 });
        await fireEvent.pointerUp(window, { clientX: 343, clientY: 100 });

        const state = store.getState().file.model;
        expect(state.layout).toEqual({
            packages: {
                "pkg-order": { x: 28, y: 28 },
                "pkg-pay": { x: 629, y: 28 },
                "pkg-product": { x: 629, y: -132 }
            }
        });
        expect(layoutConflicts(state)).toEqual([]);
        expect(updateSpy).toHaveBeenCalledTimes(1);
        await waitFor(() => expect((plugin.files["projects/prj-legacy.json"] as { rev: number }).rev).toBe(revBefore + 1));
        expect(byTestId(container, "toast").textContent).toBe(
            "已移动「商品」限界上下文（位置已保存、导出同步；「重置布局」可恢复自动布局；已自动避让重叠：「商品」限界上下文 移到最近空位）"
        );
        // The package moved as a whole: its child keeps the in-package offset (16, 34); the pinned
        // 支付 keeps its world position (page y = 28 + shift 160 = 188).
        const after = computeClassLayout(state, "zh");
        expect(after.shift).toEqual({ x: 0, y: 160 });
        expect(after.pkgBoxes["pkg-product"]).toMatchObject({ x: 629, y: 28, w: 217, h: 152 });
        expect(after.boxes["n-product"]).toMatchObject({ x: 629 + 16, y: 28 + 34, w: 185, h: 102 });
        expect(after.pkgBoxes["pkg-pay"]).toMatchObject({ x: 629, y: 188, w: 372, h: 336 });
        expect(nodePos(container, "n-product")).toEqual({ x: 645, y: 62 });
    });

    it("a conflict-free drag adds no suffix and writes only the active override", async () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store, plugin } = await mountPanel({ model, debounceMs: 5 });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        const revBefore = store.getState().file.rev;
        const updateSpy = vi.spyOn(store, "update");

        // Move 支付宝支付 (last auto node in 支付, rel y 254) down by 30 → rel (16, 284): no conflicts.
        await fireEvent.pointerDown(nodeEl(container, "n-alipay"), { button: 0, clientX: 815, clientY: 315 });
        await fireEvent.pointerMove(window, { clientX: 815, clientY: 345 });
        await fireEvent.pointerUp(window, { clientX: 815, clientY: 345 });

        const state = store.getState().file.model;
        expect(state.layout).toEqual({ classifiers: { "n-alipay": { x: 16, y: 284 } } });
        expect(updateSpy).toHaveBeenCalledTimes(1);
        await waitFor(() => expect((plugin.files["projects/prj-legacy.json"] as { rev: number }).rev).toBe(revBefore + 1));
        expect(byTestId(container, "toast").textContent).toBe("已移动「支付宝支付 AlipayPayment」（位置已保存、导出同步；「重置布局」可恢复自动布局）");
        expect(byTestId(container, "toast").textContent).not.toContain("已自动避让");
        expect(layoutConflicts(state)).toEqual([]);
    });

    it("node resize (push): active keeps 152×222, the pressed auto sibling 订单 is pinned and yields to {176,162} in the same store update", async () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store, plugin } = await mountPanel({ model, debounceMs: 5 });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        const revBefore = store.getState().file.rev;
        const updateSpy = vi.spyOn(store, "update");
        await selectClassifier(container, "n-order-item");

        // s handle at box bottom-centre (44+76, 62+102) = (120, 164); drag +120 → 152 × 222.
        await fireEvent.pointerDown(nodeHandle(container, "s"), { button: 0, clientX: 120, clientY: 164 });
        await fireEvent.pointerMove(window, { clientX: 120, clientY: 284 });
        expect(nodeNums(container, "n-order-item")).toEqual({ x: 44, y: 62, w: 152, h: 222 });
        expect(nodePos(container, "n-order")).toEqual({ x: 44, y: 62 });
        await fireEvent.pointerUp(window, { clientX: 120, clientY: 284 });

        const state = store.getState().file.model;
        expect(state.layout).toEqual({
            classifiers: {
                "n-order-item": { x: 16, y: 34, w: 152, h: 222 },
                "n-order": { x: 176, y: 162 }
            }
        });
        expect(layoutConflicts(state)).toEqual([]);
        // Both the active override and the yielded override went out in ONE store update.
        expect(updateSpy).toHaveBeenCalledTimes(1);
        await waitFor(() => {
            const saved = plugin.files["projects/prj-legacy.json"] as { rev: number; model: Model };
            expect(saved.rev).toBe(revBefore + 1);
            expect(saved.model.layout).toEqual({
                classifiers: {
                    "n-order-item": { x: 16, y: 34, w: 152, h: 222 },
                    "n-order": { x: 176, y: 162 }
                }
            });
        });
        expect(byTestId(container, "toast").textContent).toBe(
            "已调整「订单行 OrderItem」大小（152 × 222，导出同步；「重置布局」可恢复；已自动避让重叠：「订单 Order」 移到最近空位）"
        );
        expect(nodeNums(container, "n-order-item")).toEqual({ x: 44, y: 62, w: 152, h: 222 });
        expect(nodeNums(container, "n-order")).toEqual({ x: 204, y: 190, w: 300, h: 156 });
        expect(byTestId(container, "form-title").textContent).toBe("订单行 OrderItem");
    });

    it("bounded context resize (push): 商品 keeps 257×182, pinned 支付 yields to (653,28); the toast gets the suffix and rev is +1", async () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store, plugin } = await mountPanel({ model, debounceMs: 5 });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        const revBefore = store.getState().file.rev;
        const updateSpy = vi.spyOn(store, "update");
        await selectPackage(container, "pkg-product");

        // se handle at (386+217, 28+152) = (603, 180); drag +40, +30 → 257 × 182.
        await fireEvent.pointerDown(pkgHandle(container, "se"), { button: 0, clientX: 603, clientY: 180 });
        await fireEvent.pointerMove(window, { clientX: 643, clientY: 210 });
        await fireEvent.pointerUp(window, { clientX: 643, clientY: 210 });

        const state = store.getState().file.model;
        // v1.11 §2.5 (#102): 订单 (28,28) and 支付 (629,28) are pinned at their drag-start spots; the
        // resized 商品 (386..643) presses the pinned 支付 → push mode yields 支付 whole to (653, 28).
        expect(state.layout).toEqual({
            packages: {
                "pkg-order": { x: 28, y: 28 },
                "pkg-pay": { x: 653, y: 28 },
                "pkg-product": { x: 386, y: 28, w: 257, h: 182 }
            },
            // 0.11.0 §24.3 (AC-397): the inner member n-product is pinned at its drag-start spot.
            classifiers: { "n-product": { x: 16, y: 34 } }
        });
        expect(layoutConflicts(state)).toEqual([]);
        expect(updateSpy).toHaveBeenCalledTimes(1);
        await waitFor(() => expect((plugin.files["projects/prj-legacy.json"] as { rev: number }).rev).toBe(revBefore + 1));
        expect(byTestId(container, "toast").textContent).toBe(
            "已调整「商品」限界上下文大小（257 × 182，导出同步；已自动避让重叠：「支付」限界上下文 移到最近空位）"
        );
        expect(pkgNums(container, "pkg-product")).toEqual({ x: 386, y: 28, w: 257, h: 182 });
        expect(pkgNums(container, "pkg-pay")).toEqual({ x: 653, y: 28, w: 372, h: 336 });
        expect(container.querySelector(".uml-pkg-frame.is-selected")?.getAttribute("data-pkg")).toBe("pkg-product");
    });

    it("column-tail resize into free space: no avoidance, the original toast stays byte-identical and only the active override is stored", async () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store, plugin } = await mountPanel({ model, debounceMs: 5 });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        const revBefore = store.getState().file.rev;
        const updateSpy = vi.spyOn(store, "update");
        await selectClassifier(container, "n-alipay");

        // se handle at (645+340, 282+66) = (985, 348); drag +40, +20 → 380 × 86 at rel (16, 254).
        await fireEvent.pointerDown(nodeHandle(container, "se"), { button: 0, clientX: 985, clientY: 348 });
        await fireEvent.pointerMove(window, { clientX: 1025, clientY: 368 });
        await fireEvent.pointerUp(window, { clientX: 1025, clientY: 368 });

        const state = store.getState().file.model;
        expect(state.layout).toEqual({ classifiers: { "n-alipay": { x: 16, y: 254, w: 380, h: 86 } } });
        expect(layoutConflicts(state)).toEqual([]);
        expect(updateSpy).toHaveBeenCalledTimes(1);
        await waitFor(() => expect((plugin.files["projects/prj-legacy.json"] as { rev: number }).rev).toBe(revBefore + 1));
        expect(byTestId(container, "toast").textContent).toBe("已调整「支付宝支付 AlipayPayment」大小（380 × 86，导出同步；「重置布局」可恢复）");
        expect(byTestId(container, "toast").textContent).not.toContain("已自动避让");
    });

    it("scroll compensation uses the AVOIDED position: a node pushed further left (world x −137) shifts the page by 165 and compensates scroll × zoom", async () => {
        // p is an empty package; n-free starts in the unassigned auto column. After the drop, n-free becomes
        // a manual root node → p reflows to (28, 28) → the dropped world x −105 overlaps p → n-free yields
        // left to x = −137 (ring 4) before the shift is computed for scroll compensation.
        const model: Model = {
            name: "越界避让",
            packages: [{ id: "p", parentId: null, name: "限界上下文" }],
            classifiers: [{ id: "n-free", kind: "class", packageId: null, name: "自由类", abstract: false, attributes: [], methods: [] }],
            relations: []
        };
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width * 1.5, layout.height * 1.5);
        await fireEvent.click(container.querySelector("#uml-zoom-in") as HTMLElement);
        await fireEvent.click(container.querySelector("#uml-zoom-in") as HTMLElement);
        expect(byTestId(container, "zoom-pct").textContent).toBe("150%");

        const scroller = container.querySelector(".uml-canvas-scroll") as HTMLElement;
        scroller.scrollLeft = 100;
        const src = { x: 100, y: 40 };
        const dst = { x: -100, y: 40 }; // view delta −200 / 1.5 = −133.33 → world x 28 − 133.33 = −105
        await fireEvent.pointerDown(nodeEl(container, "n-free"), { button: 0, clientX: src.x, clientY: src.y });
        await fireEvent.pointerMove(window, { clientX: dst.x, clientY: dst.y });
        expect(nodePos(container, "n-free")).toEqual({ x: -105, y: 28 });
        scroller.scrollLeft = 0; // simulate the browser snapping an overflowing scroller
        await fireEvent.pointerUp(window, { clientX: dst.x, clientY: dst.y });

        const state = store.getState().file.model;
        expect(state.layout).toEqual({ classifiers: { "n-free": { x: -137, y: 28 } } });
        expect(layoutConflicts(state)).toEqual([]);
        expect(byTestId(container, "toast").textContent).toBe(
            "已移动「自由类」（位置已保存、导出同步；「重置布局」可恢复自动布局；已自动避让重叠：「自由类」 移到最近空位）"
        );
        const after = computeClassLayout(state, "zh");
        expect(after.shift).toEqual({ x: 165, y: 0 });
        expect(after.boxes["n-free"]).toMatchObject({ x: 28, y: 28 });
        expect(nodePos(container, "n-free")).toEqual({ x: 28, y: 28 });
        // Compensation uses the captured scroll offset (100) and the AVOIDED shift: 100 + 165 × 1.5 = 347.5.
        await waitFor(() => expect(scroller.scrollLeft).toBe(347.5));
    });

    it("works in canvas fullscreen (§12): the same drag yields and the toast is shown", async () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        await fireEvent.click(byTestId(container, "btn-canvas-fs"));
        expect(container.querySelector(".uml-model-panel")?.classList.contains("uml-canvas-fs")).toBe(true);

        await dragOrderItemOntoOrder(container);
        const state = store.getState().file.model;
        expect(state.layout).toEqual({ classifiers: { "n-order-item": { x: 90, y: 201 } } });
        expect(layoutConflicts(state)).toEqual([]);
        expect(byTestId(container, "toast").textContent).toBe(
            "已移动「订单行 OrderItem」（位置已保存、导出同步；「重置布局」可恢复自动布局；已自动避让重叠：「订单行 OrderItem」 移到最近空位）"
        );
    });

    it("dragging a note over a class never triggers avoidance (notes do not participate, AC-186)", async () => {
        const model = createSampleModel();
        model.notes = [{ id: "nt-1", text: "备注", targetKind: "classifier", targetId: "n-order" }];
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        const noteBox = layout.noteBoxes["nt-1"];
        expect(noteBox).toBeDefined();
        const rectEl = container.querySelector('.uml-diagram .uml-note[data-note="nt-1"] rect.uml-note-box') as Element;

        // Drag the note onto the centre of the 订单 class box (destination overlaps the class).
        const order = layout.boxes["n-order"];
        const dx = Math.round(order.x + order.w / 2 - (noteBox.x + noteBox.w / 2));
        const dy = Math.round(order.y + order.h / 2 - (noteBox.y + noteBox.h / 2));
        await fireEvent.pointerDown(rectEl, { button: 0, clientX: 100, clientY: 100 });
        await fireEvent.pointerMove(window, { clientX: 100 + dx, clientY: 100 + dy });
        await fireEvent.pointerUp(window, { clientX: 100 + dx, clientY: 100 + dy });

        const state = store.getState().file.model;
        expect(state.layout?.notes?.["nt-1"]).toEqual({ x: Math.round(noteBox.x + dx - layout.shift.x), y: Math.round(noteBox.y + dy - layout.shift.y) });
        expect(state.layout?.classifiers).toBeUndefined();
        expect(state.layout?.packages).toBeUndefined();
        // No avoidance suffix: the note simply stays at the drop point.
        expect(byTestId(container, "toast").textContent).toBe("已移动备注标签（位置已保存、导出同步；「重置布局」可恢复）");
        expect(byTestId(container, "toast").textContent).not.toContain("已自动避让");
    });

    it("reset layout clears avoidance-written overrides back to a conflict-free automatic layout (AC-190)", async () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        await dragOrderItemOntoOrder(container);
        expect(store.getState().file.model.layout).toEqual({ classifiers: { "n-order-item": { x: 90, y: 201 } } });

        const resetBtn = container.querySelector("#uml-reset-layout") as HTMLButtonElement;
        expect(resetBtn.disabled).toBe(false);
        await fireEvent.click(resetBtn);
        await fireEvent.click(byTestId(container, "confirm-ok"));
        const state = store.getState().file.model;
        expect(state.layout).toBeUndefined();
        expect(layoutConflicts(state)).toEqual([]);
        expect(byTestId(container, "toast").textContent).toBe("已重置为自动布局");
        expect(nodePos(container, "n-order-item")).toEqual({ x: 44, y: 62 });
    });

    it("cancelling a push resize with Escape or pointercancel writes nothing (no active or yielded overrides)", async () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        await selectClassifier(container, "n-order-item");
        const before = JSON.stringify(store.getState().file.model);

        await fireEvent.pointerDown(nodeHandle(container, "s"), { button: 0, clientX: 120, clientY: 164 });
        await fireEvent.pointerMove(window, { clientX: 120, clientY: 284 });
        expect(nodeNums(container, "n-order-item")).toEqual({ x: 44, y: 62, w: 152, h: 222 });
        await fireEvent.keyDown(window, { key: "Escape" });
        await fireEvent.pointerUp(window, { clientX: 120, clientY: 284 });
        expect(JSON.stringify(store.getState().file.model)).toBe(before);
        expect(queryByTestId(container, "toast")?.textContent ?? "").toBe("");

        await fireEvent.pointerDown(nodeHandle(container, "s"), { button: 0, clientX: 120, clientY: 164 });
        await fireEvent.pointerMove(window, { clientX: 120, clientY: 284 });
        await fireEvent.pointerCancel(window);
        await fireEvent.pointerUp(window, { clientX: 120, clientY: 284 });
        expect(JSON.stringify(store.getState().file.model)).toBe(before);
        await wait(10);
    });
});
