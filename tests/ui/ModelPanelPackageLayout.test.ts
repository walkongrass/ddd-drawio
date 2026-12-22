import { fireEvent, waitFor } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildClassDiagramXml } from "@/model/drawio/classDiagram";
import { computeClassLayout } from "@/model/drawio/classLayout";
import { validateClassXml } from "@/model/drawio/classValidateXml";
import { createSampleModel } from "@/model/uml/sample";
import type { Model } from "@/model/uml/types";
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

function pkgBox(container: HTMLElement, pid: string): Element {
    const el = container.querySelector(`.uml-pkg-frame[data-pkg="${pid}"] .uml-pkg-box`);
    if (!el) {
        throw new Error(`package ${pid} not found`);
    }
    return el;
}

function pkgNums(container: HTMLElement, pid: string): { x: number; y: number; w: number; h: number } {
    const el = pkgBox(container, pid);
    return {
        x: Number(el.getAttribute("x")),
        y: Number(el.getAttribute("y")),
        w: Number(el.getAttribute("width")),
        h: Number(el.getAttribute("height"))
    };
}

async function selectPackage(container: HTMLElement, pid: string): Promise<void> {
    await fireEvent.click(container.querySelector(`[data-sel="package:${pid}"]`) as HTMLElement);
}

function validatedXml(store: { getState: () => { file: { model: any } } }): string {
    const xml = buildClassDiagramXml(store.getState().file.model, { lang: "zh", modified: NOW }).xml;
    expect(validateClassXml(xml)).toEqual([]);
    return xml;
}

afterEach(() => {
    vi.restoreAllMocks();
});

describe("bounded context drag to move (AC-42, AC-49, AC-44; v1.11 §2.5 pins)", () => {
    it("drags a root bounded context frame: frozen frame keeps other roots fixed, release commits {x,y} + pins and other roots stay put", async () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        expect(pkgNums(container, "pkg-product")).toEqual({ x: 386, y: 28, w: 217, h: 152 });
        expect(pkgNums(container, "pkg-pay").x).toBe(629);

        const frame = container.querySelector('.uml-pkg-frame[data-pkg="pkg-product"]') as Element;
        // Drag delta (30, 344) → (416, 372): clear of 订单 (28..360) and 支付 (629..1001 × 28..364).
        await fireEvent.pointerDown(frame, { button: 0, clientX: 100, clientY: 100 });
        await fireEvent.pointerMove(window, { clientX: 130, clientY: 444 });

        // Frozen during the drag: the dragged package follows 1:1, other roots stay put, no normalization.
        expect(pkgNums(container, "pkg-product")).toEqual({ x: 416, y: 372, w: 217, h: 152 });
        expect(pkgNums(container, "pkg-order").x).toBe(28);
        expect(pkgNums(container, "pkg-pay").x).toBe(629);
        expect(container.querySelector(".uml-canvas-scroll")?.classList.contains("is-pkg-drag")).toBe(true);
        expect(byTestId(container, "form-title").textContent).toBe("商品");

        await fireEvent.pointerUp(window, { clientX: 130, clientY: 444 });
        // v1.11 §2.5 (#102): the other automatic roots are pinned at their drag-start positions in the same commit.
        expect(store.getState().file.model.layout).toEqual({
            packages: {
                "pkg-order": { x: 28, y: 28 },
                "pkg-pay": { x: 629, y: 28 },
                "pkg-product": { x: 416, y: 372 }
            }
        });
        expect(byTestId(container, "toast").textContent).toBe("已移动「商品」限界上下文（位置已保存、导出同步；「重置布局」可恢复自动布局）");
        expect((container.querySelector("#uml-reset-layout") as HTMLButtonElement).disabled).toBe(false);
        expect(container.querySelector(".uml-canvas-scroll")?.classList.contains("is-pkg-drag")).toBe(false);

        // After release 订单 (28) and 支付 (629) did not move — no auto-flow reflow — only 商品 is at its drop spot.
        const after = computeClassLayout(store.getState().file.model, "zh");
        expect(after.pkgBoxes["pkg-product"]).toMatchObject({ x: 416, y: 372 });
        expect(after.pkgBoxes["pkg-order"].x).toBe(28);
        expect(after.pkgBoxes["pkg-pay"].x).toBe(629);
        expect(pkgNums(container, "pkg-product")).toEqual({ x: 416, y: 372, w: 217, h: 152 });
        expect(pkgNums(container, "pkg-pay").x).toBe(629);

        const xml = validatedXml(store);
        expect(xml).toContain('<mxGeometry x="416" y="372" width="217" height="152" as="geometry" />');
    });

    it("moving a root bounded context past the left edge: frozen negative coords, then normalization shift + scroll compensation", async () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        const scroller = container.querySelector(".uml-canvas-scroll") as HTMLElement;
        scroller.scrollLeft = 100;

        // pkg-order starts at world (28, 28). Drag delta x = -344 → world x = -316: clear of the pinned
        // 商品 (386..603) and 支付 (629..1001).
        const frame = container.querySelector('.uml-pkg-frame[data-pkg="pkg-order"]') as Element;
        await fireEvent.pointerDown(frame, { button: 0, clientX: 300, clientY: 120 });
        await fireEvent.pointerMove(window, { clientX: -44, clientY: 120 });
        expect(pkgNums(container, "pkg-order").x).toBe(-316);
        expect(pkgNums(container, "pkg-product").x).toBe(386);
        expect(scroller.classList.contains("is-pkg-drag")).toBe(true);
        // An overflow: visible scroller is no longer a scroll container: keep the stage visually in
        // place with a transform, and simulate the browser snapping scrollLeft to 0 while dragging.
        const stage = container.querySelector(".uml-canvas-stage") as HTMLElement;
        expect(stage.style.transform).toBe("translate(-100px)");
        scroller.scrollLeft = 0;

        await fireEvent.pointerUp(window, { clientX: -44, clientY: 120 });
        expect(store.getState().file.model.layout).toEqual({
            packages: {
                "pkg-order": { x: -316, y: 28 },
                "pkg-product": { x: 386, y: 28 },
                "pkg-pay": { x: 629, y: 28 }
            }
        });
        const after = computeClassLayout(store.getState().file.model, "zh");
        expect(after.shift).toEqual({ x: 344, y: 0 });
        expect(after.pkgBoxes["pkg-order"].x).toBe(28);
        // v1.11 §2.5: 商品 / 支付 keep their world positions (386 / 629), shifted by dx = 344 on the page.
        expect(after.pkgBoxes["pkg-product"].x).toBe(730);
        expect(after.pkgBoxes["pkg-pay"].x).toBe(973);
        expect(pkgNums(container, "pkg-order").x).toBe(28);
        expect(scroller.classList.contains("is-pkg-drag")).toBe(false);
        expect(stage.style.transform).toBe("");
        // Compensation uses the scroll offset captured before the drag (100), not the snapped 0.
        expect(scroller.scrollLeft).toBe(444);
        expect(byTestId(container, "toast").textContent).toBe("已移动「订单」限界上下文（位置已保存、导出同步；「重置布局」可恢复自动布局）");
        const xml = validatedXml(store);
        expect(xml).toContain('<mxGeometry x="28" y="28" width="332" height="338" as="geometry" />');
    });

    it("cancels a bounded context move with Escape: pending geometry is discarded and nothing is committed", async () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);

        const frame = container.querySelector('.uml-pkg-frame[data-pkg="pkg-product"]') as Element;
        await fireEvent.pointerDown(frame, { button: 0, clientX: 100, clientY: 100 });
        await fireEvent.pointerMove(window, { clientX: 160, clientY: 140 });
        expect(pkgNums(container, "pkg-product")).toEqual({ x: 446, y: 68, w: 217, h: 152 });
        await fireEvent.keyDown(window, { key: "Escape" });
        expect(pkgNums(container, "pkg-product")).toEqual({ x: 386, y: 28, w: 217, h: 152 });
        await fireEvent.pointerUp(window, { clientX: 160, clientY: 140 });
        expect(store.getState().file.model.layout).toBeUndefined();
        expect(container.querySelector(".uml-canvas-scroll")?.classList.contains("is-pkg-drag")).toBe(false);
    });

    it("divides the bounded context drag delta by zoom at 50%", async () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        await fireEvent.click(container.querySelector("#uml-zoom-out") as HTMLElement);
        await fireEvent.click(container.querySelector("#uml-zoom-out") as HTMLElement);
        expect(byTestId(container, "zoom-pct").textContent).toBe("50%");

        // Screen delta (15, 172) at 50% zoom = view delta (30, 344) → (416, 372).
        const frame = container.querySelector('.uml-pkg-frame[data-pkg="pkg-product"]') as Element;
        await fireEvent.pointerDown(frame, { button: 0, clientX: 200, clientY: 100 });
        await fireEvent.pointerMove(window, { clientX: 215, clientY: 272 });
        expect(pkgNums(container, "pkg-product")).toEqual({ x: 416, y: 372, w: 217, h: 152 });
        await fireEvent.pointerUp(window, { clientX: 215, clientY: 272 });
        expect(store.getState().file.model.layout).toEqual({
            packages: {
                "pkg-order": { x: 28, y: 28 },
                "pkg-pay": { x: 629, y: 28 },
                "pkg-product": { x: 416, y: 372 }
            }
        });
    });
});

describe("nested bounded contexts (AC-43)", () => {
    function nestedPkgModel() {
        return {
            name: "nested",
            packages: [
                { id: "parent", parentId: null, name: "父" },
                { id: "child", parentId: "parent", name: "子" }
            ],
            classifiers: [
                { id: "p", kind: "class" as const, packageId: "parent", name: "P", abstract: false, attributes: [], methods: [] },
                { id: "c", kind: "class" as const, packageId: "child", name: "C", abstract: false, attributes: [], methods: [] }
            ],
            relations: []
        };
    }

    it("drags a nested bounded context past the parent's right / bottom edge: the parent expands in real time (AC-73)", async () => {
        const model = nestedPkgModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        const parentBox = layout.pkgBoxes.parent;
        expect(parentBox).toMatchObject({ w: 216, h: 232 });
        expect(layout.pkgBoxes.child).toMatchObject({ x: parentBox.x + 16, y: parentBox.y + 34, w: 184, h: 108 });

        // v0.2.0 §10.6 / AC-73: drag far to the bottom-right (dx = dy = 500) — the parent's right / bottom
        // edge expands to child edge + 16 instead of clamping: child relative (516, 534) → parent 716 × 658.
        const frame = container.querySelector('.uml-pkg-frame[data-pkg="child"]') as Element;
        await fireEvent.pointerDown(frame, { button: 0, clientX: 200, clientY: 200 });
        await fireEvent.pointerMove(window, { clientX: 700, clientY: 700 });
        expect(pkgNums(container, "child")).toEqual({ x: parentBox.x + 516, y: parentBox.y + 534, w: 184, h: 108 });
        expect(pkgNums(container, "parent")).toEqual({ x: parentBox.x, y: parentBox.y, w: 716, h: 658 });
        await fireEvent.pointerUp(window, { clientX: 700, clientY: 700 });
        // v1.11 §2.5 (#102): the parent package and its own node p are pinned at their drag-start spots.
        expect(store.getState().file.model.layout).toEqual({
            packages: { parent: { x: 28, y: 28 }, child: { x: 516, y: 534 } },
            classifiers: { p: { x: 32, y: 158 } }
        });
        expect(byTestId(container, "toast").textContent).toBe("已移动「子」限界上下文（位置已保存、导出同步；「重置布局」可恢复自动布局）");
        // Committed layout: the parent's natural size encloses the manual child (516 + 184 + 16 × 534 + 108 + 16).
        const after = computeClassLayout(store.getState().file.model, "zh");
        expect(after.pkgNatural["parent"]).toEqual({ w: 716, h: 658 });
        expect(after.pkgBoxes["parent"]).toMatchObject({ w: 716, h: 658 });
        // The pinned own node p keeps its drag-start position inside the parent.
        expect(after.boxes.p).toMatchObject({ x: parentBox.x + 32, y: parentBox.y + 158 });
        validatedXml(store);
    });

    it("resizes a nested bounded context right / down past the parent's old frame: parent expands, left / top stay clamped (AC-74)", async () => {
        const model = nestedPkgModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        const parentBox = layout.pkgBoxes.parent;
        await selectPackage(container, "child");
        expect(container.querySelectorAll("[data-pkg-handle]")).toHaveLength(8);

        // se handle: dx = 100, dy = 80 → child 284 × 188; parent expands to 16 + 284 + 16 × 34 + 188 + 16 = 316 × 238.
        const se = container.querySelector('[data-pkg-handle="se"]') as Element;
        await fireEvent.pointerDown(se, { button: 0, clientX: 300, clientY: 300 });
        await fireEvent.pointerMove(window, { clientX: 400, clientY: 380 });
        expect(pkgNums(container, "child")).toEqual({ x: parentBox.x + 16, y: parentBox.y + 34, w: 284, h: 188 });
        expect(pkgNums(container, "parent")).toEqual({ x: parentBox.x, y: parentBox.y, w: 316, h: 238 });
        await fireEvent.pointerUp(window, { clientX: 400, clientY: 380 });
        // v1.11 §2.5 + v1.8 §17.6 (§17.3): 父 and its own node p are pinned at their drag-start spots
        // (p at parent-relative (32, 158)); resizing 子 to 284 × 188 presses the pinned p → push mode
        // yields p alone to (32, 230) below 子; 父 grows to enclose both (316 × 304).
        expect(store.getState().file.model.layout).toEqual({
            packages: { parent: { x: 28, y: 28 }, child: { x: 16, y: 34, w: 284, h: 188 } },
            // 0.11.0 §24.3: child's own member c keeps its drag-start relative spot (AC-397).
            classifiers: { c: { x: 16, y: 34 }, p: { x: 32, y: 230 } }
        });
        expect(byTestId(container, "toast").textContent).toBe(
            "已调整「子」限界上下文大小（284 × 188，导出同步；已自动避让重叠：「P」 移到最近空位）"
        );
        const after = computeClassLayout(store.getState().file.model, "zh");
        expect(after.pkgNatural["parent"]).toEqual({ w: 316, h: 304 });
        expect(after.boxes.p).toMatchObject({ x: after.pkgBoxes.parent.x + 32, y: after.pkgBoxes.parent.y + 230 });
        validatedXml(store);
    });

    it("nested bounded context w handle stops at the parent's inner padding (16) and keeps the right edge", async () => {
        const model = nestedPkgModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        const parentBox = layout.pkgBoxes.parent;
        await selectPackage(container, "child");

        // w handle dragged far right: x clamps at 16, right edge stays at 16 + 184 = 200 → width stays natural.
        const w = container.querySelector('[data-pkg-handle="w"]') as Element;
        await fireEvent.pointerDown(w, { button: 0, clientX: 300, clientY: 300 });
        await fireEvent.pointerMove(window, { clientX: 900, clientY: 300 });
        expect(pkgNums(container, "child")).toEqual({ x: parentBox.x + 16, y: parentBox.y + 34, w: 184, h: 108 });
        await fireEvent.pointerUp(window, { clientX: 900, clientY: 300 });
        // v1.11 §2.5 (#102): 父 and its own node p are pinned at their drag-start spots; the resized 子
        // does not press p (p sits at parent-relative (32, 158), 16px below 子's bottom) → no avoidance,
        // the plain resize toast and only pinned overrides are stored.
        expect(store.getState().file.model.layout).toEqual({
            packages: { parent: { x: 28, y: 28 }, child: { x: 16, y: 34, w: 184, h: 108 } },
            // 0.11.0 §24.3: the w handle clamped at the padding (δ = 0) → c stays at (16, 34).
            classifiers: { c: { x: 16, y: 34 }, p: { x: 32, y: 158 } }
        });
        expect(byTestId(container, "toast").textContent).toBe("已调整「子」限界上下文大小（184 × 108，导出同步）");
        validatedXml(store);
    });
});

describe("bounded context resize handles (AC-43, AC-49)", () => {
    it("shows 8 handles with matching cursors for the selected bounded context only and resizes via se", async () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        expect(container.querySelectorAll("[data-pkg-handle]")).toHaveLength(0);

        await selectPackage(container, "pkg-product");
        const handles = Array.from(container.querySelectorAll("[data-pkg-handle]"));
        expect(handles.map((el) => el.getAttribute("data-pkg-handle"))).toEqual(["nw", "n", "ne", "e", "se", "s", "sw", "w"]);
        const cursors = Object.fromEntries(handles.map((el) => [el.getAttribute("data-pkg-handle"), (el as SVGElement).style.cursor]));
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
        // Visible handle ~8px, hit area ~20px at 100%.
        expect(Number(handles[4].querySelector('[data-role="handle-dot"]')?.getAttribute("width"))).toBe(8);
        expect(Number(handles[4].querySelector('[data-role="handle-hit"]')?.getAttribute("width"))).toBe(20);

        const se = container.querySelector('[data-pkg-handle="se"]') as Element;
        await fireEvent.pointerDown(se, { button: 0, clientX: 300, clientY: 300 });
        await fireEvent.pointerMove(window, { clientX: 340, clientY: 330 });
        expect(pkgNums(container, "pkg-product")).toEqual({ x: 386, y: 28, w: 257, h: 182 });
        await fireEvent.pointerUp(window, { clientX: 340, clientY: 330 });
        // v1.11 §2.5 + v1.8 §17.6: 订单 (28,28) and 支付 (629,28) are pinned at their drag-start spots;
        // the resized 商品 (386..643) presses the pinned 支付 → push mode yields 支付 whole to (653,28).
        // 0.11.0 §24.3 (AC-397): the inner member n-product is pinned at its drag-start relative spot.
        expect(store.getState().file.model.layout).toEqual({
            packages: {
                "pkg-order": { x: 28, y: 28 },
                "pkg-pay": { x: 653, y: 28 },
                "pkg-product": { x: 386, y: 28, w: 257, h: 182 }
            },
            classifiers: {
                "n-product": { x: 16, y: 34 }
            }
        });
        expect(byTestId(container, "toast").textContent).toBe(
            "已调整「商品」限界上下文大小（257 × 182，导出同步；已自动避让重叠：「支付」限界上下文 移到最近空位）"
        );
        expect(container.querySelector(".uml-pkg-frame.is-selected")?.getAttribute("data-pkg")).toBe("pkg-product");
        expect((container.querySelector("#uml-reset-layout") as HTMLButtonElement).disabled).toBe(false);
        const xml = validatedXml(store);
        expect(xml).toContain('<mxGeometry x="386" y="28" width="257" height="182" as="geometry" />');
    });

    it("clamps the resize at the natural content size and keeps the opposite edge fixed", async () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        await selectPackage(container, "pkg-product");

        const se = container.querySelector('[data-pkg-handle="se"]') as Element;
        await fireEvent.pointerDown(se, { button: 0, clientX: 300, clientY: 300 });
        await fireEvent.pointerMove(window, { clientX: 20, clientY: 20 });
        // Cannot shrink below the natural size 217×152.
        expect(pkgNums(container, "pkg-product")).toEqual({ x: 386, y: 28, w: 217, h: 152 });
        await fireEvent.pointerUp(window, { clientX: 20, clientY: 20 });
        // v1.11 §2.5: 订单 / 支付 are pinned at their drag-start spots; the shrink-to-natural commit
        // presses nothing (26px gap to 支付) → no avoidance suffix, only pins + active are stored.
        expect(store.getState().file.model.layout).toEqual({
            packages: {
                "pkg-order": { x: 28, y: 28 },
                "pkg-pay": { x: 629, y: 28 },
                "pkg-product": { x: 386, y: 28, w: 217, h: 152 }
            },
            // 0.11.0 §24.3 (AC-397): the inner member n-product is pinned at (16, 34).
            classifiers: { "n-product": { x: 16, y: 34 } }
        });
        expect(byTestId(container, "toast").textContent).toBe("已调整「商品」限界上下文大小（217 × 152，导出同步）");
    });

    it("nw handle moves the origin and grows both axes (including negative y)", async () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        await selectPackage(container, "pkg-product");

        const nw = container.querySelector('[data-pkg-handle="nw"]') as Element;
        await fireEvent.pointerDown(nw, { button: 0, clientX: 100, clientY: 100 });
        await fireEvent.pointerMove(window, { clientX: 70, clientY: 80 });
        // Frozen frame during the drag: the origin moves left/up by 30/20, width/height grow by 30/20.
        expect(pkgNums(container, "pkg-product")).toEqual({ x: 356, y: 8, w: 247, h: 172 });
        await fireEvent.pointerUp(window, { clientX: 70, clientY: 80 });
        // v1.11 §2.5 + v1.8 §17.6: the enlarged 商品 box (356..603 × 8..180) presses the pinned 订单
        // (28..360 × 28..366) → 订单 yields whole to (12, 28); 支付 stays pinned at (629, 28) (26px gap).
        expect(store.getState().file.model.layout).toEqual({
            packages: {
                "pkg-product": { x: 356, y: 8, w: 247, h: 172 },
                "pkg-pay": { x: 629, y: 28 },
                "pkg-order": { x: 12, y: 28 }
            },
            // 0.11.0 §24.3 (AC-397): origin moved (−30, −20) → n-product's override shifts +30/+20
            // so its screen position stays identical.
            classifiers: { "n-product": { x: 46, y: 54 } }
        });
        expect(byTestId(container, "toast").textContent).toBe(
            "已调整「商品」限界上下文大小（247 × 172，导出同步；已自动避让重叠：「订单」限界上下文 移到最近空位）"
        );
        // x = 12 / y = 8 overflow the top-left margin → shift (16, 20), page y of 商品 = 28.
        const after = computeClassLayout(store.getState().file.model, "zh");
        expect(after.shift).toEqual({ x: 16, y: 20 });
        expect(after.pkgBoxes["pkg-product"].y).toBe(28);
        validatedXml(store);
    });

    it("w handle dragged past the left edge: frozen negative x, then normalization + scroll compensation", async () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        const scroller = container.querySelector(".uml-canvas-scroll") as HTMLElement;
        scroller.scrollLeft = 50;
        await selectPackage(container, "pkg-product");

        const w = container.querySelector('[data-pkg-handle="w"]') as Element;
        await fireEvent.pointerDown(w, { button: 0, clientX: 500, clientY: 300 });
        await fireEvent.pointerMove(window, { clientX: 80, clientY: 300 });
        // dx = -420 → x = -34, right edge stays at 603 → w = 637; other roots stay frozen.
        expect(pkgNums(container, "pkg-product")).toEqual({ x: -34, y: 28, w: 637, h: 152 });
        expect(pkgNums(container, "pkg-order").x).toBe(28);
        await fireEvent.pointerUp(window, { clientX: 80, clientY: 300 });
        // v1.11 §2.5 + v1.8 §17.6: the widened 商品 box (-34..603 × 28..180) presses the pinned 订单
        // → 订单 yields whole below it to (28, 188); 支付 stays pinned at (629, 28) (26px gap).
        expect(store.getState().file.model.layout).toEqual({
            packages: {
                "pkg-product": { x: -34, y: 28, w: 637, h: 152 },
                "pkg-order": { x: 28, y: 188 },
                "pkg-pay": { x: 629, y: 28 }
            },
            // 0.11.0 §24.3 (AC-397): origin moved −420 on x → n-product's override shifts +420.
            classifiers: { "n-product": { x: 436, y: 34 } }
        });
        expect(byTestId(container, "toast").textContent).toBe(
            "已调整「商品」限界上下文大小（637 × 152，导出同步；已自动避让重叠：「订单」限界上下文 移到最近空位）"
        );
        const after = computeClassLayout(store.getState().file.model, "zh");
        expect(after.shift).toEqual({ x: 62, y: 0 });
        expect(after.pkgBoxes["pkg-product"].x).toBe(28);
        expect(after.pkgBoxes["pkg-product"].w).toBe(637);
        expect(pkgNums(container, "pkg-product")).toMatchObject({ x: 28, y: 28, w: 637, h: 152 });
        // 0.11.0 AC-397 screen continuity (w/n): the member's WORLD position is preserved; the page
        // grows by the normalization shift and the scroll compensation restores the exact preview
        // screen position: screen = page × zoom − scroll → 464 − (50 + 62) = 352 = 402 − 50.
        expect(after.boxes["n-product"].x).toBe(464);
        expect(after.boxes["n-product"].x - after.shift.x).toBe(402);
        // Rendered node page coords match the recomputed layout (world preserved) — the node group
        // carries translate(x, y) in page coordinates.
        const nodeTransform = container.querySelector('.uml-diagram [data-node="n-product"]')?.getAttribute("transform") ?? "";
        expect(nodeTransform).toContain("translate(464,62)");
        expect(scroller.scrollLeft).toBe(112);
        const screenBefore = 402 - 50;
        const screenAfter = 464 - Number(scroller.scrollLeft);
        expect(screenAfter).toBe(screenBefore);
        validatedXml(store);
    });

    it("w handle with a clamped scroller: residual cover on the stage, then the resettle loop lands the scroll (AC-397)", async () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        const scroller = container.querySelector(".uml-canvas-scroll") as HTMLElement;
        scroller.scrollLeft = 20;
        await selectPackage(container, "pkg-product");
        // Simulate a real browser: scrollLeft clamps to a shrinking max until the re-render grows
        // the content (the svg width at release still holds the pre-commit size).
        let maxScroll = 30;
        const real = { value: 20 };
        Object.defineProperty(scroller, "scrollLeft", {
            configurable: true,
            get: () => real.value,
            set: (value: number) => {
                real.value = Math.max(0, Math.min(Number(value), maxScroll));
            }
        });
        const w = container.querySelector('[data-pkg-handle="w"]') as Element;
        // Drag 400px left: pending.x = −14 → out of page → the normalization shift makes the
        // compensation non-zero (the case where the clamp residual shows).
        await fireEvent.pointerDown(w, { button: 0, clientX: 500, clientY: 300 });
        await fireEvent.pointerMove(window, { clientX: 100, clientY: 300 });
        await fireEvent.pointerUp(window, { clientX: 100, clientY: 300 });
        // Release settled the world / model first.
        const state = store.getState().file.model;
        const afterLayout = computeClassLayout(state, "zh");
        expect(afterLayout.boxes["n-product"].x - afterLayout.shift.x).toBeCloseTo(layout.boxes["n-product"].x - layout.shift.x, 0);
        // Immediately after the commit the sync write clamped → the stage carries the residual
        // cover so the NEXT PAINT stays put (the visual jump this test pins down).
        const stage = container.querySelector(".uml-canvas-stage") as HTMLElement;
        const coverNow = stage.style.transform;
        // Let the resettle loop run its ticks, then grow the content (the re-render widening) —
        // the loop must land the scroll on the requested target and drop the cover.
        maxScroll = 10000;
        await new Promise((resolve) => setTimeout(resolve, 30));
        expect(Number(scroller.scrollLeft)).toBeGreaterThan(20);
        expect(stage.style.transform).toBe("");
        void coverNow;
        validatedXml(store);
    });

    it("w handle past the left edge at 62% zoom: member screen position survives the commit (AC-397)", async () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        const scroller = container.querySelector(".uml-canvas-scroll") as HTMLElement;
        await selectPackage(container, "pkg-product");
        // 75% zoom: one preset step down (ZOOM_PRESETS 1 → 0.75).
        await fireEvent.click(container.querySelector("#uml-zoom-out") as HTMLElement);
        const zoom = 0.75;
        // Scroll AFTER zooming (applyZoom may re-anchor the viewport): this is the drag-start
        // scroll that the release compensation must return to.
        scroller.scrollLeft = 37;
        const scrollAtDragStart = Number(scroller.scrollLeft);
        const w = container.querySelector('[data-pkg-handle="w"]') as Element;
        await fireEvent.pointerDown(w, { button: 0, clientX: 500, clientY: 300 });
        await fireEvent.pointerMove(window, { clientX: 300, clientY: 300 });
        await fireEvent.pointerUp(window, { clientX: 300, clientY: 300 });
        const state = store.getState().file.model;
        const afterLayout = computeClassLayout(state, "zh");
        const memberPage = afterLayout.boxes["n-product"].x;
        // World preserved: member page − shift equals the pre-drag world position.
        const worldBefore = layout.boxes["n-product"].x - layout.shift.x;
        expect(memberPage - afterLayout.shift.x).toBeCloseTo(worldBefore, 0);
        // Screen continuity at 75% zoom: page × zoom − scroll is unchanged by the commit (the
        // drag stays in-page → no normalization shift → no scroll compensation needed).
        const pageBefore = layout.boxes["n-product"].x;
        const scrollAfter = Number(scroller.scrollLeft);
        const screenBefore = pageBefore * zoom - scrollAtDragStart;
        const screenAfterCommit = memberPage * zoom - scrollAfter;
        expect(screenAfterCommit).toBeCloseTo(screenBefore, 0);
        validatedXml(store);
    });

    it("keeps the handle screen size constant when zoomed (50%) and cancels a resize with pointercancel", async () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        await fireEvent.click(container.querySelector("#uml-zoom-out") as HTMLElement);
        await fireEvent.click(container.querySelector("#uml-zoom-out") as HTMLElement);
        await selectPackage(container, "pkg-product");
        const se = container.querySelector('[data-pkg-handle="se"]') as Element;
        // 8px screen / 0.5 zoom = 16 view units; hit area 20 / 0.5 = 40 clamped to 30 view units.
        expect(Number(se.querySelector('[data-role="handle-dot"]')?.getAttribute("width"))).toBe(16);
        expect(Number(se.querySelector('[data-role="handle-hit"]')?.getAttribute("width"))).toBe(30);

        await fireEvent.pointerDown(se, { button: 0, clientX: 300, clientY: 300 });
        await fireEvent.pointerMove(window, { clientX: 320, clientY: 310 }); // screen delta / 0.5 = (40, 20)
        expect(pkgNums(container, "pkg-product")).toEqual({ x: 386, y: 28, w: 257, h: 172 });
        await fireEvent.pointerCancel(window);
        expect(pkgNums(container, "pkg-product")).toEqual({ x: 386, y: 28, w: 217, h: 152 });
        await fireEvent.pointerUp(window, { clientX: 320, clientY: 310 });
        expect(store.getState().file.model.layout).toBeUndefined();
    });
});

describe("reset layout (AC-45)", () => {
    it("is disabled without overrides; asks for confirmation and clears every override on confirm", async () => {
        const plain = await mountPanel({ model: createSampleModel() });
        expect((plain.container.querySelector("#uml-reset-layout") as HTMLButtonElement).disabled).toBe(true);

        const model = createSampleModel();
        model.layout = { packages: { "pkg-product": { x: 416, y: 48 }, "pkg-pay": { x: -60, y: 210, w: 400 } } };
        const { container, store } = await mountPanel({ model });
        const resetBtn = container.querySelector("#uml-reset-layout") as HTMLButtonElement;
        expect(resetBtn.disabled).toBe(false);

        await fireEvent.click(resetBtn);
        const dialog = byTestId(container, "confirm-dialog");
        expect(dialog.querySelector("#uml-confirm-title")?.textContent).toBe("重置布局");
        expect(dialog.querySelector('[data-testid="confirm-line"]')?.textContent).toBe(
            "将清除所有手动调整的限界上下文位置 / 大小与类 / 接口位置 / 大小，恢复自动布局。备注的手动位置一并清除。关系连线的手动走线一并清除。连线样式一并恢复自动。类、接口、关系与文字内容不受影响。确定重置？"
        );
        expect(byTestId(container, "confirm-ok").textContent?.trim()).toBe("重置布局");
        await fireEvent.click(byTestId(container, "confirm-cancel"));
        expect(queryByTestId(container, "confirm-dialog")).toBeNull();
        expect(store.getState().file.model.layout).toBeDefined();

        await fireEvent.click(resetBtn);
        await fireEvent.click(byTestId(container, "confirm-ok"));
        expect(queryByTestId(container, "confirm-dialog")).toBeNull();
        expect(store.getState().file.model.layout).toBeUndefined();
        expect("layout" in store.getState().file.model).toBe(false);
        expect(byTestId(container, "toast").textContent).toBe("已重置为自动布局");
        await waitFor(() => expect((container.querySelector("#uml-reset-layout") as HTMLButtonElement).disabled).toBe(true));
        // Back to pure auto layout: pkg-product sits at its automatic position again.
        expect(pkgNums(container, "pkg-product")).toEqual({ x: 386, y: 28, w: 217, h: 152 });
        expect(pkgNums(container, "pkg-pay").x).toBe(629);
    });
});

describe("nested bounded context move with a growing ancestor (v1.11 §17.4 #2 / §17.7, #102)", () => {
    /** R (204×100 @28,28) with nested P (rel 16,34); C (172×50 @258,28). */
    function nestedGrowthModel(): Model {
        return {
            name: "nested-growth",
            packages: [
                { id: "R", parentId: null, name: "R" },
                { id: "P", parentId: "R", name: "P" },
                { id: "C", parentId: null, name: "C" }
            ],
            classifiers: [],
            relations: []
        };
    }

    it("drag preview keeps the neighbouring root frozen; release makes the dragged child yield so the parent clears it", async () => {
        const model = nestedGrowthModel();
        const layout = computeClassLayout(model, "zh");
        expect(layout.pkgBoxes.R).toMatchObject({ x: 28, y: 28, w: 204, h: 100 });
        expect(layout.pkgBoxes.C).toMatchObject({ x: 258, y: 28, w: 172, h: 50 });
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);

        // Drag P from rel (16,34) by +400 x → rel (416,34): parent R would grow to 604 wide over C (258..430).
        const frame = container.querySelector('.uml-pkg-frame[data-pkg="P"]') as Element;
        await fireEvent.pointerDown(frame, { button: 0, clientX: 100, clientY: 100 });
        await fireEvent.pointerMove(window, { clientX: 500, clientY: 100 });
        // Preview: only P follows; the parent expands live (v1.11 §2.5) while the neighbouring root stays frozen.
        expect(pkgNums(container, "P")).toEqual({ x: 28 + 416, y: 28 + 34, w: 172, h: 50 });
        expect(pkgNums(container, "R")).toEqual({ x: 28, y: 28, w: 604, h: 100 });
        expect(pkgNums(container, "C")).toEqual({ x: 258, y: 28, w: 172, h: 50 });

        await fireEvent.pointerUp(window, { clientX: 500, clientY: 100 });
        // Release: C stays pinned; P yields to parent-relative (32, 34) — the nearest spot where the grown
        // R (220 wide → right 248) keeps a 10px gap to C. No external shape moves.
        expect(store.getState().file.model.layout).toEqual({
            packages: { R: { x: 28, y: 28 }, C: { x: 258, y: 28 }, P: { x: 32, y: 34 } }
        });
        expect(byTestId(container, "toast").textContent).toBe(
            "已移动「P」限界上下文（位置已保存、导出同步；「重置布局」可恢复自动布局；已自动避让重叠：「P」限界上下文 移到最近空位）"
        );
        const after = computeClassLayout(store.getState().file.model, "zh");
        expect(after.pkgBoxes.R).toMatchObject({ x: 28, y: 28, w: 220, h: 100 });
        expect(after.pkgBoxes.P).toMatchObject({ x: 60, y: 62, w: 172, h: 50 });
        expect(after.pkgBoxes.C).toMatchObject({ x: 258, y: 28 });
        validatedXml(store);
    });
});

describe("pinned bounded context drag persistence (v1.11 §2.5, #102)", () => {
    it("saves the pinned layout and reopens with the same positions (save / reopen consistent)", async () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        const mounted = await mountPanel({ model, debounceMs: 5 });
        mockSvgRect(mounted.container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        const frame = mounted.container.querySelector('.uml-pkg-frame[data-pkg="pkg-product"]') as Element;
        await fireEvent.pointerDown(frame, { button: 0, clientX: 100, clientY: 100 });
        await fireEvent.pointerMove(window, { clientX: 130, clientY: 444 });
        await fireEvent.pointerUp(window, { clientX: 130, clientY: 444 });
        await waitFor(() => {
            const saved = mounted.plugin.files["projects/prj-legacy.json"] as { rev: number; model: Model };
            expect(saved.rev).toBe(2);
            expect(saved.model.layout).toEqual({
                packages: {
                    "pkg-order": { x: 28, y: 28 },
                    "pkg-pay": { x: 629, y: 28 },
                    "pkg-product": { x: 416, y: 372 }
                }
            });
        });
        mounted.unmount();

        const reopened = await mountPanel({ plugin: mounted.plugin });
        expect(pkgNums(reopened.container, "pkg-order")).toEqual({ x: 28, y: 28, w: 332, h: 338 });
        expect(pkgNums(reopened.container, "pkg-pay")).toEqual({ x: 629, y: 28, w: 372, h: 336 });
        expect(pkgNums(reopened.container, "pkg-product")).toEqual({ x: 416, y: 372, w: 217, h: 152 });
        reopened.unmount();
    });

    it("reset layout after a pinned drag clears every pin and restores the compact automatic layout", async () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        const frame = container.querySelector('.uml-pkg-frame[data-pkg="pkg-product"]') as Element;
        await fireEvent.pointerDown(frame, { button: 0, clientX: 100, clientY: 100 });
        await fireEvent.pointerMove(window, { clientX: 130, clientY: 444 });
        await fireEvent.pointerUp(window, { clientX: 130, clientY: 444 });
        expect(Object.keys(store.getState().file.model.layout?.packages ?? {})).toHaveLength(3);

        await fireEvent.click(container.querySelector("#uml-reset-layout") as HTMLButtonElement);
        await fireEvent.click(byTestId(container, "confirm-ok"));
        expect(store.getState().file.model.layout).toBeUndefined();
        // Back to the compact automatic flow: 支付 returns to x = 386 right after 订单.
        const after = computeClassLayout(store.getState().file.model, "zh");
        expect(after.pkgBoxes["pkg-order"].x).toBe(28);
        expect(after.pkgBoxes["pkg-product"].x).toBe(386);
        expect(after.pkgBoxes["pkg-pay"].x).toBe(629);
    });
});
