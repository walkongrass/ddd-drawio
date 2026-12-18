import { fireEvent, waitFor } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildClassDiagramXml } from "@/model/drawio/classDiagram";
import { computeClassLayout } from "@/model/drawio/classLayout";
import { validateClassXml } from "@/model/drawio/classValidateXml";
import { createSampleModel } from "@/model/uml/sample";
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

describe("package drag to move (AC-42, AC-49, AC-44)", () => {
    it("drags a root package frame: frozen frame keeps other roots fixed, release commits {x,y}, reflows and exports", async () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        expect(pkgNums(container, "pkg-product")).toEqual({ x: 386, y: 28, w: 217, h: 152 });
        expect(pkgNums(container, "pkg-pay").x).toBe(629);

        const frame = container.querySelector('.uml-pkg-frame[data-pkg="pkg-product"]') as Element;
        // v1.8 §17.5 (0.5.0): the old landing (416, 48) overlapped 支付 (auto roots reflow to 订单 28..360,
        // 支付 386..758 × 28..364) and would be pushed away by avoidance; land below them instead:
        // delta (30, 344) → (416, 372) keeps an exact 8px gap to 支付's bottom edge (364).
        await fireEvent.pointerDown(frame, { button: 0, clientX: 100, clientY: 100 });
        await fireEvent.pointerMove(window, { clientX: 130, clientY: 444 });

        // Frozen during the drag: the dragged package follows 1:1, other roots stay put, no normalization.
        expect(pkgNums(container, "pkg-product")).toEqual({ x: 416, y: 372, w: 217, h: 152 });
        expect(pkgNums(container, "pkg-order").x).toBe(28);
        expect(pkgNums(container, "pkg-pay").x).toBe(629);
        expect(container.querySelector(".uml-canvas-scroll")?.classList.contains("is-pkg-drag")).toBe(true);
        expect(byTestId(container, "form-title").textContent).toBe("商品");

        await fireEvent.pointerUp(window, { clientX: 130, clientY: 444 });
        expect(store.getState().file.model.layout).toEqual({ packages: { "pkg-product": { x: 416, y: 372 } } });
        expect(byTestId(container, "toast").textContent).toBe("已移动「商品」包（位置已保存、导出同步；「重置布局」可恢复自动布局）");
        expect((container.querySelector("#uml-reset-layout") as HTMLButtonElement).disabled).toBe(false);
        expect(container.querySelector(".uml-canvas-scroll")?.classList.contains("is-pkg-drag")).toBe(false);

        // After release the committed layout normalizes and reflows the remaining auto roots compactly.
        const after = computeClassLayout(store.getState().file.model, "zh");
        expect(after.pkgBoxes["pkg-product"]).toMatchObject({ x: 416, y: 372 });
        expect(after.pkgBoxes["pkg-order"].x).toBe(28);
        expect(after.pkgBoxes["pkg-pay"].x).toBe(386);
        expect(pkgNums(container, "pkg-product")).toEqual({ x: 416, y: 372, w: 217, h: 152 });
        expect(pkgNums(container, "pkg-pay").x).toBe(386);

        const xml = validatedXml(store);
        expect(xml).toContain('<mxGeometry x="416" y="372" width="217" height="152" as="geometry" />');
    });

    it("moving a root package past the left edge: frozen negative coords, then normalization shift + scroll compensation", async () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        const scroller = container.querySelector(".uml-canvas-scroll") as HTMLElement;
        scroller.scrollLeft = 100;

        // pkg-order starts at world (28, 28). v1.8 §17.5 (0.5.0): after commit the auto roots reflow to
        // x = 28..245 / 271.., so the old x = -172 landing overlapped 商品 and would be pushed away;
        // drag delta x = -344 → world x = -316 (right edge 16 → 12px gap to 商品 at 28).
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
        expect(store.getState().file.model.layout).toEqual({ packages: { "pkg-order": { x: -316, y: 28 } } });
        const after = computeClassLayout(store.getState().file.model, "zh");
        expect(after.shift).toEqual({ x: 344, y: 0 });
        expect(after.pkgBoxes["pkg-order"].x).toBe(28);
        // The remaining auto roots re-pack compactly from x = 28 in world coords, then shift by dx = 344.
        expect(after.pkgBoxes["pkg-product"].x).toBe(372);
        expect(after.pkgBoxes["pkg-pay"].x).toBe(615);
        expect(pkgNums(container, "pkg-order").x).toBe(28);
        expect(scroller.classList.contains("is-pkg-drag")).toBe(false);
        expect(stage.style.transform).toBe("");
        // Compensation uses the scroll offset captured before the drag (100), not the snapped 0.
        expect(scroller.scrollLeft).toBe(444);
        expect(byTestId(container, "toast").textContent).toBe("已移动「订单」包（位置已保存、导出同步；「重置布局」可恢复自动布局）");
        const xml = validatedXml(store);
        expect(xml).toContain('<mxGeometry x="28" y="28" width="332" height="338" as="geometry" />');
    });

    it("cancels a package move with Escape: pending geometry is discarded and nothing is committed", async () => {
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

    it("divides the package drag delta by zoom at 50%", async () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        await fireEvent.click(container.querySelector("#uml-zoom-out") as HTMLElement);
        await fireEvent.click(container.querySelector("#uml-zoom-out") as HTMLElement);
        expect(byTestId(container, "zoom-pct").textContent).toBe("50%");

        // Screen delta (15, 172) at 50% zoom = view delta (30, 344) → (416, 372), below the reflowed auto
        // roots (v1.8 §17.5: the old (416, 48) landing overlapped 支付).
        const frame = container.querySelector('.uml-pkg-frame[data-pkg="pkg-product"]') as Element;
        await fireEvent.pointerDown(frame, { button: 0, clientX: 200, clientY: 100 });
        await fireEvent.pointerMove(window, { clientX: 215, clientY: 272 });
        expect(pkgNums(container, "pkg-product")).toEqual({ x: 416, y: 372, w: 217, h: 152 });
        await fireEvent.pointerUp(window, { clientX: 215, clientY: 272 });
        expect(store.getState().file.model.layout).toEqual({ packages: { "pkg-product": { x: 416, y: 372 } } });
    });
});

describe("nested packages (AC-43)", () => {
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

    it("drags a nested package past the parent's right / bottom edge: the parent expands in real time (AC-73)", async () => {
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
        expect(store.getState().file.model.layout).toEqual({ packages: { child: { x: 516, y: 534 } } });
        expect(byTestId(container, "toast").textContent).toBe("已移动「子」包（位置已保存、导出同步；「重置布局」可恢复自动布局）");
        // Committed layout: the parent's natural size encloses the manual child (516 + 184 + 16 × 534 + 108 + 16).
        const after = computeClassLayout(store.getState().file.model, "zh");
        expect(after.pkgNatural["parent"]).toEqual({ w: 716, h: 658 });
        expect(after.pkgBoxes["parent"]).toMatchObject({ w: 716, h: 658 });
        validatedXml(store);
    });

    it("resizes a nested package right / down past the parent's old frame: parent expands, left / top stay clamped (AC-74)", async () => {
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
        // v1.8 §17.6 (0.5.0): once 子 is a manual package its auto sibling node p (inside 父) would sit
        // at (82, 34) on top of it → p is pinned as a manual node and pushed below 子 to (82, 234);
        // 父 grows to enclose both (width 16 + 284 + 16 = 316, height 234 + 58 + 16 = 308).
        expect(store.getState().file.model.layout).toEqual({
            packages: { child: { x: 16, y: 34, w: 284, h: 188 } },
            classifiers: { p: { x: 82, y: 234 } }
        });
        expect(byTestId(container, "toast").textContent).toBe(
            "已调整「子」包大小（284 × 188，导出同步；已自动避让重叠：「P」 移到最近空位）"
        );
        const after = computeClassLayout(store.getState().file.model, "zh");
        expect(after.pkgNatural["parent"]).toEqual({ w: 316, h: 308 });
        expect(after.boxes.p).toMatchObject({ x: after.pkgBoxes.parent.x + 82, y: after.pkgBoxes.parent.y + 234 });
        validatedXml(store);
    });

    it("nested package w handle stops at the parent's inner padding (16) and keeps the right edge", async () => {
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
        // v1.8 §17.6 (0.5.0): committing 子 as a manual package makes its auto sibling node p overlap it
        // (p would auto-place at (32, 34)) → p is pinned and pushed below 子 to (32, 154).
        expect(store.getState().file.model.layout).toEqual({
            packages: { child: { x: 16, y: 34, w: 184, h: 108 } },
            classifiers: { p: { x: 32, y: 154 } }
        });
        expect(byTestId(container, "toast").textContent).toBe(
            "已调整「子」包大小（184 × 108，导出同步；已自动避让重叠：「P」 移到最近空位）"
        );
        validatedXml(store);
    });
});

describe("package resize handles (AC-43, AC-49)", () => {
    it("shows 8 handles with matching cursors for the selected package only and resizes via se", async () => {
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
        // v1.8 §17.6 (0.5.0): resizing 商品 commits a manual override at its spot; the automatic root
        // 支付 reflows to (386, 28) underneath it → 支付 is pushed below 商品 (bottom 210 → y = 220).
        expect(store.getState().file.model.layout).toEqual({
            packages: { "pkg-product": { x: 386, y: 28, w: 257, h: 182 }, "pkg-pay": { x: 386, y: 220 } }
        });
        expect(byTestId(container, "toast").textContent).toBe(
            "已调整「商品」包大小（257 × 182，导出同步；已自动避让重叠：「支付」包 移到最近空位）"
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
        // v1.8 §17.6 (0.5.0): even a shrink-to-natural commit makes 商品 manual at (386, 28), so the
        // automatic root 支付 reflowing underneath is pushed below it (bottom 180 → y = 188).
        expect(store.getState().file.model.layout).toEqual({
            packages: { "pkg-product": { x: 386, y: 28, w: 217, h: 152 }, "pkg-pay": { x: 386, y: 188 } }
        });
        expect(byTestId(container, "toast").textContent).toBe(
            "已调整「商品」包大小（217 × 152，导出同步；已自动避让重叠：「支付」包 移到最近空位）"
        );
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
        // v1.8 §17.6 (0.5.0): the enlarged 商品 box (356..603 × 8..180) pushes the automatic roots:
        // 支付 yields below it to (386, 188) and 订单 yields left to (12, 28).
        expect(store.getState().file.model.layout).toEqual({
            packages: {
                "pkg-product": { x: 356, y: 8, w: 247, h: 172 },
                "pkg-pay": { x: 386, y: 188 },
                "pkg-order": { x: 12, y: 28 }
            }
        });
        expect(byTestId(container, "toast").textContent).toBe(
            "已调整「商品」包大小（247 × 172，导出同步；已自动避让重叠：「支付」包、「订单」包 移到最近空位）"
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
        // v1.8 §17.6 (0.5.0): the widened 商品 box (-34..603 × 28..180) pushes the automatic roots:
        // 订单 yields below to (28, 372), 支付 yields above to (28, -316).
        expect(store.getState().file.model.layout).toEqual({
            packages: {
                "pkg-product": { x: -34, y: 28, w: 637, h: 152 },
                "pkg-order": { x: 28, y: 372 },
                "pkg-pay": { x: 28, y: -316 }
            }
        });
        expect(byTestId(container, "toast").textContent).toBe(
            "已调整「商品」包大小（637 × 152，导出同步；已自动避让重叠：「订单」包、「支付」包 移到最近空位）"
        );
        const after = computeClassLayout(store.getState().file.model, "zh");
        expect(after.shift).toEqual({ x: 62, y: 344 });
        expect(after.pkgBoxes["pkg-product"].x).toBe(28);
        expect(after.pkgBoxes["pkg-product"].w).toBe(637);
        expect(pkgNums(container, "pkg-product")).toMatchObject({ x: 28, y: 372, w: 637, h: 152 });
        expect(scroller.scrollLeft).toBe(112);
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
            "将清除所有手动调整的包位置 / 大小与类 / 接口位置 / 大小，恢复自动布局。备注的手动位置一并清除。关系连线的手动走线一并清除。类、接口、关系与文字内容不受影响。确定重置？"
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
