import { readFileSync } from "node:fs";
import { fireEvent, waitFor } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildClassDiagramXml } from "@/model/drawio/classDiagram";
import { computeClassLayout } from "@/model/drawio/classLayout";
import { validateClassXml } from "@/model/drawio/classValidateXml";
import { createSampleModel } from "@/model/uml/sample";
import type { Model } from "@/model/uml/types";
import type { SaveDeps } from "@/ui/saveFile";
import { nestedModel, nodeOverridesModel } from "../model/drawio/umlFixtures";
import { byTestId, mountPanel, queryByTestId, wait } from "./helpers";

const NOW = "2026-12-16T08:30:00.000Z";
const GOLDEN_NODE_OVERRIDES = readFileSync("tests/golden/node-overrides.drawio", "utf8");

function nodeEl(container: HTMLElement, id: string): Element {
    const el = container.querySelector(`.uml-diagram [data-node="${id}"]`);
    if (!el) {
        throw new Error(`node ${id} not found`);
    }
    return el;
}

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

function center(box: { x: number; y: number; w: number; h: number }): { x: number; y: number } {
    return { x: box.x + box.w / 2, y: box.y + box.h / 2 };
}

function nodePos(container: HTMLElement, id: string): { x: number; y: number } {
    const m = /translate\(([-0-9.]+),([-0-9.]+)\)/.exec(nodeEl(container, id).getAttribute("transform") ?? "");
    if (!m) {
        throw new Error(`no transform for ${id}`);
    }
    return { x: Number(m[1]), y: Number(m[2]) };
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

interface ChipInfo {
    kind: string | null;
    text: string;
    bg: string | null;
}

function chip(container: HTMLElement): ChipInfo | null {
    const el = queryByTestId(container, "node-chip");
    if (!el) {
        return null;
    }
    return {
        kind: el.getAttribute("data-kind"),
        text: (el.querySelector('[data-role="chip-text"]')?.textContent ?? "").trim(),
        bg: el.querySelector('[data-role="chip-bg"]')?.getAttribute("fill") ?? null
    };
}

function dropOk(container: HTMLElement): string[] {
    return Array.from(container.querySelectorAll(".uml-diagram .uml-pkg-frame.drop-ok")).map((el) => el.getAttribute("data-pkg") ?? "");
}



function freeClass(id = "n-free", name = "自由类"): Model["classifiers"][number] {
    return { id, kind: "class", packageId: null, name, abstract: false, attributes: [], methods: [] };
}

async function dragNode(
    container: HTMLElement,
    id: string,
    src: { x: number; y: number },
    dst: { x: number; y: number }
): Promise<void> {
    await fireEvent.pointerDown(nodeEl(container, id), { button: 0, clientX: src.x, clientY: src.y });
    await fireEvent.pointerMove(window, { clientX: dst.x, clientY: dst.y });
}

afterEach(() => {
    vi.restoreAllMocks();
});

describe("node body drag: free positioning + bounded context membership (v1.3 §2.9, AC-50/51/52)", () => {
    it("cross-package: the node itself follows the pointer 1:1, other elements stay frozen; release commits bounded contextId + relative override", async () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);

        const srcBox = layout.boxes["n-product"];
        const pay = layout.pkgBoxes["pkg-pay"];
        // v1.8 §17 (0.5.0): grab near the box's top-left corner and drop into the free strip just below
        // 支付's last auto node (n-alipay ends at rel y = 320 → 328 keeps an 8px gap); overlapping drops
        // are now pushed to the nearest free spot by avoidance.
        const src = { x: 403, y: 63 };
        const dst = { x: 646, y: 357 }; // inside pkg-pay (frozen frame 629..1001 × 28..364) → top-left rel (16, 328)
        const topLeft = { x: srcBox.x + (dst.x - src.x), y: srcBox.y + (dst.y - src.y) };
        const expectedRel = {
            x: Math.max(16, Math.round(topLeft.x - pay.x)),
            y: Math.max(34, Math.round(topLeft.y - pay.y))
        };
        expect(expectedRel).toEqual({ x: 16, y: 328 });

        await dragNode(container, "n-product", src, dst);

        // Dragged node itself moved 1:1 (live box, no dashed outline ghost).
        expect(nodePos(container, "n-product")).toEqual({ x: pay.x + expectedRel.x, y: pay.y + expectedRel.y });
        expect(queryByTestId(container, "node-ghost")).toBeNull();
        const c = chip(container)!;
        expect(c).toEqual({ kind: "in", text: "移入「支付」限界上下文", bg: "#2563eb" });
        expect(dropOk(container)).toEqual(["pkg-pay"]);
        expect(container.querySelector(".uml-canvas-scroll")?.classList.contains("is-pkg-drag")).toBe(true);
        // Frozen frame: other nodes / package frames / page are untouched during the drag.
        expect(nodePos(container, "n-order")).toEqual({ x: 44, y: 194 });
        expect(nodePos(container, "n-channel")).toEqual({ x: 645, y: 62 });
        expect(pkgNums(container, "pkg-product")).toEqual({ x: 386, y: 28, w: 217, h: 152 });
        // The target package's bottom edge expands live to enclose the dragged node (+16): 328 + 102 + 16.
        expect(pkgNums(container, "pkg-pay")).toEqual({ x: 629, y: 28, w: 372, h: 446 });
        expect((container.querySelector(".uml-diagram") as SVGSVGElement).getAttribute("width")).toBe("1029");
        expect((container.querySelector(".uml-diagram") as SVGSVGElement).getAttribute("height")).toBe("502");

        await fireEvent.pointerUp(window, { clientX: dst.x, clientY: dst.y });
        expect(queryByTestId(container, "node-chip")).toBeNull();
        expect(dropOk(container)).toEqual([]);
        expect(container.querySelector(".uml-canvas-scroll")?.classList.contains("is-pkg-drag")).toBe(false);

        const state = store.getState().file.model;
        expect(state.classifiers.find((c2) => c2.id === "n-product")!.packageId).toBe("pkg-pay");
        expect(state.layout).toEqual({ classifiers: { "n-product": expectedRel } });
        expect(byTestId(container, "toast").textContent).toBe("已将「商品 Product」移入「支付」限界上下文（停在落点，位置已保存）");
        expect(byTestId(container, "form-title").textContent).toBe("商品 Product");
        expect((container.querySelector('select[data-bind-change="node.packageId"]') as HTMLSelectElement).value).toBe("pkg-pay");
        expect((container.querySelector("#uml-reset-layout") as HTMLButtonElement).disabled).toBe(false);

        // After release the committed layout places the node at the same relative spot inside 支付包.
        const after = computeClassLayout(state, "zh");
        expect(after.boxes["n-product"].x - after.pkgBoxes["pkg-pay"].x).toBe(expectedRel.x);
        expect(after.boxes["n-product"].y - after.pkgBoxes["pkg-pay"].y).toBe(expectedRel.y);
        // Export keeps the package parent with relative geometry (valid, no out-of-page).
        const xml = buildClassDiagramXml(state, { lang: "zh", modified: NOW }).xml;
        expect(validateClassXml(xml)).toEqual([]);
        expect(xml).toMatch(new RegExp(`id="node-n-product"[^>]*parent="pkg-pkg-pay"`));
        expect(xml).toContain(`x="${expectedRel.x}" y="${expectedRel.y}" width="185" height="102"`);
    });

    it("same package: live 1:1 movement, chip '在「订单」上下文内移动', frame + siblings stay frozen; release saves the manual position", async () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store, plugin } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        const src = { x: 120, y: 220 };

        await fireEvent.pointerDown(nodeEl(container, "n-order"), { button: 0, clientX: src.x, clientY: src.y });
        await fireEvent.pointerMove(window, { clientX: src.x, clientY: src.y - 10 });
        // 1:1 follow (view delta = pointer delta at 100%).
        expect(nodePos(container, "n-order")).toEqual({ x: 44, y: 184 });
        // v1.8 §17 (0.5.0): stop 20px above the start — the landing spot keeps ≥ 8px to 订单行
        // (y 62..164); a −40 drop (y 154) would overlap it and be pushed away by avoidance.
        await fireEvent.pointerMove(window, { clientX: src.x, clientY: src.y - 20 });
        expect(nodePos(container, "n-order")).toEqual({ x: 44, y: 174 });

        const c = chip(container)!;
        expect(c).toEqual({ kind: "inside", text: "在「订单」上下文内移动", bg: "#2563eb" });
        expect(dropOk(container)).toEqual([]);
        // Frozen frame: the dragged node floats out of the auto flow only in the preview; the package
        // frame and the sibling node keep their drag-start boxes (no re-center / no compaction yet).
        expect(pkgNums(container, "pkg-order")).toEqual({ x: 28, y: 28, w: 332, h: 338 });
        expect(nodePos(container, "n-order-item")).toEqual({ x: 44, y: 62 });
        expect(nodePos(container, "n-product")).toEqual({ x: 402, y: 62 });

        await fireEvent.pointerUp(window, { clientX: src.x, clientY: src.y - 20 });
        const state = store.getState().file.model;
        expect(state.classifiers.find((c2) => c2.id === "n-order")!.packageId).toBe("pkg-order");
        expect(state.layout).toEqual({ classifiers: { "n-order": { x: 16, y: 146 } } });
        expect(byTestId(container, "toast").textContent).toBe("已移动「订单 Order」（位置已保存、导出同步；「重置布局」可恢复自动布局）");
        expect(byTestId(container, "form-title").textContent).toBe("订单 Order");
        expect((container.querySelector("#uml-reset-layout") as HTMLButtonElement).disabled).toBe(false);

        const after = computeClassLayout(state, "zh");
        expect(after.boxes["n-order"]).toMatchObject({ x: 44, y: 174 });
        expect(after.pkgNatural["pkg-order"]).toEqual({ w: 332, h: 318 });
        expect(validateClassXml(buildClassDiagramXml(state, { lang: "zh", modified: NOW }).xml)).toEqual([]);

        // Persisted to the store file and survives a fresh panel (reload). In the committed layout the
        // auto sibling re-centers inside the natural frame widened by the manual node (152 wide → x = 44 + 74).
        await waitFor(() => expect((plugin.files["projects/prj-legacy.json"] as { model: Model }).model.layout).toEqual({ classifiers: { "n-order": { x: 16, y: 146 } } }));
        const reloaded = await mountPanel({ model: store.getState().file.model });
        expect(nodePos(reloaded.container, "n-order")).toEqual({ x: 44, y: 174 });
        expect(nodePos(reloaded.container, "n-order-item")).toEqual({ x: 118, y: 62 });
    });

    it("drops on blank outside every package: stays at the drop point as an unassigned manual node (root-level override)", async () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);

        const srcBox = layout.boxes["n-order"];
        const src = { x: 120, y: 220 };
        const dst = { x: 500, y: 480 }; // outside every package frame of the sample layout
        for (const box of Object.values(layout.pkgBoxes)) {
            const inside = dst.x >= box.x && dst.x <= box.x + box.w && dst.y >= box.y && dst.y <= box.y + box.h;
            expect(inside).toBe(false);
        }
        const topLeft = { x: srcBox.x + (dst.x - src.x), y: srcBox.y + (dst.y - src.y) };

        await dragNode(container, "n-order", src, dst);
        // Node follows to the blank spot; page grows downward for the out-of-page node.
        expect(nodePos(container, "n-order")).toEqual(topLeft);
        expect(chip(container)).toEqual({ kind: "out", text: "移到未归属", bg: "#b45309" });
        expect(dropOk(container)).toEqual([]);
        expect((container.querySelector(".uml-diagram") as SVGSVGElement).getAttribute("height")).toBe("638");
        // Frozen frame: other packages stay put during the drag.
        expect(pkgNums(container, "pkg-order")).toEqual({ x: 28, y: 28, w: 332, h: 338 });
        expect(nodePos(container, "n-product")).toEqual({ x: 402, y: 62 });

        await fireEvent.pointerUp(window, { clientX: dst.x, clientY: dst.y });
        const state = store.getState().file.model;
        expect(state.classifiers.find((c2) => c2.id === "n-order")!.packageId).toBeNull();
        expect(state.layout).toEqual({ classifiers: { "n-order": { x: topLeft.x, y: topLeft.y } } });
        expect(byTestId(container, "toast").textContent).toBe("已将「订单 Order」移到未归属（停在落点，位置已保存）");
        expect((container.querySelector('select[data-bind-change="node.packageId"]') as HTMLSelectElement).value).toBe("");
        expect((container.querySelector("#uml-reset-layout") as HTMLButtonElement).disabled).toBe(false);

        // Committed layout: the node stays at the dropped world position; the other packages reflow.
        const after = computeClassLayout(state, "zh");
        expect(after.boxes["n-order"]).toMatchObject({ x: topLeft.x, y: topLeft.y });
        const xml = buildClassDiagramXml(state, { lang: "zh", modified: NOW }).xml;
        expect(validateClassXml(xml)).toEqual([]);
        expect(xml).toMatch(/id="node-n-order"[^>]*parent="1"/);
        expect(xml).toContain(`x="${topLeft.x}" y="${topLeft.y}" width="300" height="156"`);
    });

    it("unassigned node: dragging over blank shows the grey 'free' chip and saves a root-level position; dragging into a bounded context assigns it there", async () => {
        const base: Model = {
            name: "未归属",
            packages: [{ id: "p1", parentId: null, name: "限界上下文" }],
            classifiers: [freeClass()],
            relations: []
        };
        const layout = computeClassLayout(base, "zh");
        const { container, store } = await mountPanel({ model: base });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        expect(layout.boxes["n-free"]).toMatchObject({ x: 28, y: 28 });

        // 1) Drag over blank: free chip (grey), manual root position saved. v1.8 §17 (0.5.0): once n-free
        // becomes a manual root node the unassigned auto column disappears and p1 reflows to (28, 28) —
        // the landing spot must stay ≥ 8px below it: top-left (38, 88) (p1 spans 28..78, gap 10).
        await dragNode(container, "n-free", { x: 40, y: 40 }, { x: 50, y: 100 });
        expect(nodePos(container, "n-free")).toEqual({ x: 38, y: 88 });
        expect(chip(container)).toEqual({ kind: "free", text: "在限界上下文外自由移动（未归属）", bg: "#475569" });
        expect(dropOk(container)).toEqual([]);
        await fireEvent.pointerUp(window, { clientX: 50, clientY: 100 });
        let state = store.getState().file.model;
        expect(state.classifiers[0].packageId).toBeNull();
        expect(state.layout).toEqual({ classifiers: { "n-free": { x: 38, y: 88 } } });
        expect(byTestId(container, "toast").textContent).toBe("已移动「自由类」（位置已保存、导出同步；「重置布局」可恢复自动布局）");
        // Committed layout keeps the node at the dropped point.
        expect(computeClassLayout(state, "zh").boxes["n-free"]).toMatchObject({ x: 38, y: 88 });

        // 2) Fresh model: drag the unassigned node into the package → assigned + relative override.
        // v0.2.0 §10.6 / AC-71: the left / top padding (16 / 34) is kept; the drop point (82, 34) is not
        // clamped at the package's right / bottom edge — the package expands to enclose the node (+16).
        const { container: c2, store: s2 } = await mountPanel({ model: base });
        mockSvgRect(c2.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        await dragNode(c2, "n-free", { x: 40, y: 40 }, { x: 300, y: 55 });
        const pkg = layout.pkgBoxes["p1"];
        expect(chip(c2)).toEqual({ kind: "in", text: "移入「限界上下文」限界上下文", bg: "#2563eb" });
        expect(dropOk(c2)).toEqual(["p1"]);
        expect(nodePos(c2, "n-free")).toEqual({ x: pkg.x + 82, y: pkg.y + 34 });
        expect(pkgNums(c2, "p1")).toEqual({ x: pkg.x, y: pkg.y, w: 250, h: 108 });
        await fireEvent.pointerUp(window, { clientX: 300, clientY: 55 });
        state = s2.getState().file.model;
        expect(state.classifiers[0].packageId).toBe("p1");
        expect(state.layout).toEqual({ classifiers: { "n-free": { x: 82, y: 34 } } });
        expect(byTestId(c2, "toast").textContent).toBe("已将「自由类」移入「限界上下文」限界上下文（停在落点，位置已保存）");
        // The target package naturally grows to enclose the manual node: max(172, 82+152+16) × max(50, 34+58+16).
        const after = computeClassLayout(state, "zh");
        expect(after.pkgNatural["p1"]).toEqual({ w: 250, h: 108 });
        expect(after.pkgBoxes["p1"]).toMatchObject({ x: 28, y: 28, w: 250, h: 108 });
        expect(after.boxes["n-free"]).toMatchObject({ x: 28 + 82, y: 28 + 34 });
    });

    it("cancels with Escape or pointercancel: restores the node position and never changes the model", async () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        const before = JSON.stringify(store.getState().file.model);
        const src = { x: 120, y: 220 };
        const dst = { x: 120, y: 180 };

        await dragNode(container, "n-order", src, dst);
        expect(nodePos(container, "n-order")).toEqual({ x: 44, y: 154 });
        expect(chip(container)).not.toBeNull();
        expect(container.querySelector(".uml-canvas-scroll")?.classList.contains("is-pkg-drag")).toBe(true);

        await fireEvent.keyDown(window, { key: "Escape" });
        expect(nodePos(container, "n-order")).toEqual({ x: 44, y: 194 });
        expect(chip(container)).toBeNull();
        expect(container.querySelector(".uml-canvas-scroll")?.classList.contains("is-pkg-drag")).toBe(false);
        await fireEvent.pointerUp(window, { clientX: dst.x, clientY: dst.y });
        expect(JSON.stringify(store.getState().file.model)).toBe(before);
        expect(store.getState().file.model.layout).toBeUndefined();

        // pointercancel behaves the same way.
        await dragNode(container, "n-order", src, dst);
        expect(nodePos(container, "n-order")).toEqual({ x: 44, y: 154 });
        await fireEvent.pointerCancel(window);
        expect(nodePos(container, "n-order")).toEqual({ x: 44, y: 194 });
        expect(chip(container)).toBeNull();
        await fireEvent.pointerUp(window, { clientX: dst.x, clientY: dst.y });
        expect(JSON.stringify(store.getState().file.model)).toBe(before);
    });

    it("a press under 5px only selects the node (no drag, no override)", async () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);

        await fireEvent.pointerDown(nodeEl(container, "n-product"), { button: 0, clientX: 100, clientY: 100 });
        await fireEvent.pointerMove(window, { clientX: 102, clientY: 101 });
        expect(chip(container)).toBeNull();
        expect(nodePos(container, "n-product")).toEqual({ x: 402, y: 62 });
        await fireEvent.pointerUp(window, { clientX: 102, clientY: 101 });
        expect(byTestId(container, "form-title").textContent).toBe("商品 Product");
        expect(store.getState().file.model.layout).toBeUndefined();
    });

    it("divides the drag delta and hit point by zoom (50%) and clamps inside the target bounded context", async () => {
        // v1.8 §17 (0.5.0): a sample-model drop into 商品 / 支付 would overlap their auto nodes and be
        // pushed away by avoidance; use an empty package + unassigned node so the (16, 34) clamp lands
        // in a conflict-free spot (same layout as the old unassigned-node fixture: p1 at 206..378 × 28..78).
        const model: Model = {
            name: "缩放",
            packages: [{ id: "p1", parentId: null, name: "限界上下文" }],
            classifiers: [freeClass()],
            relations: []
        };
        const layout = computeClassLayout(model, "zh");
        expect(layout.boxes["n-free"]).toMatchObject({ x: 28, y: 28 });
        const pkg = layout.pkgBoxes["p1"];
        expect(pkg).toMatchObject({ x: 206, y: 28, w: 172, h: 50 });
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, Math.round(layout.width * 0.5), Math.round(layout.height * 0.5));
        await fireEvent.click(container.querySelector("#uml-zoom-out") as HTMLElement);
        await fireEvent.click(container.querySelector("#uml-zoom-out") as HTMLElement);
        expect(byTestId(container, "zoom-pct").textContent).toBe("50%");

        // Screen delta (95, 0) at 50% = view delta (190, 0); pointer point (120, 25) → view (240, 50) inside p1.
        // Top-left world = (28 + 190, 28) = (218, 28) → rel (12, 0) → clamped to the inner padding (16, 34).
        const srcScreen = { x: 25, y: 25 };
        const dstScreen = { x: 120, y: 25 };
        await dragNode(container, "n-free", srcScreen, dstScreen);
        expect(chip(container)).toEqual({ kind: "in", text: "移入「限界上下文」限界上下文", bg: "#2563eb" });
        expect(dropOk(container)).toEqual(["p1"]);
        expect(nodePos(container, "n-free")).toEqual({ x: pkg.x + 16, y: pkg.y + 34 });

        await fireEvent.pointerUp(window, { clientX: dstScreen.x, clientY: dstScreen.y });
        const state = store.getState().file.model;
        expect(state.classifiers.find((c) => c.id === "n-free")!.packageId).toBe("p1");
        expect(state.layout).toEqual({ classifiers: { "n-free": { x: 16, y: 34 } } });
        expect(byTestId(container, "toast").textContent).toBe("已将「自由类」移入「限界上下文」限界上下文（停在落点，位置已保存）");
    });

    it("hits the innermost bounded context when nested bounded contexts both contain the drop point", async () => {
        const model = nestedModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);

        const startBox = layout.boxes["n-entity"];
        const target = layout.boxes["n-order"];
        const agg = layout.pkgBoxes["p-aggregate"];
        const platform = layout.pkgBoxes["p-platform"];
        const orderDomain = layout.pkgBoxes["p-order"];
        const src = { x: 200, y: 200 };
        // Drop on the n-order box itself: it sits inside 聚合 nested in 订单域 › 平台 → innermost hit is 聚合.
        const dst = center(target);
        const topLeft = { x: startBox.x + (dst.x - src.x), y: startBox.y + (dst.y - src.y) };
        // v0.2.0 §10.6 / AC-71: left / top keep the inner padding; right / bottom are not clamped —
        // the target package (and each ancestor) expands so the node edge + 16 is enclosed.
        const expectedRel = { x: Math.max(16, Math.round(topLeft.x - agg.x)), y: Math.max(34, Math.round(topLeft.y - agg.y)) };
        expect(expectedRel).toEqual({ x: 295, y: 499 });

        await dragNode(container, "n-entity", src, dst);
        const c = chip(container)!;
        expect(c.text).toBe("移入「聚合」限界上下文");
        expect(c.kind).toBe("in");
        expect(dropOk(container)).toEqual(["p-aggregate"]);
        expect(nodePos(container, "n-entity")).toEqual({ x: agg.x + expectedRel.x, y: agg.y + expectedRel.y });
        // Full-scene frozen frame: non-dragged nodes keep their drag-start boxes; the target package
        // expands to round(relX) + w + 16 / round(relY) + h + 16 (476 × 581) and ancestors follow (+16).
        expect(pkgNums(container, "p-aggregate")).toEqual({ x: agg.x, y: agg.y, w: 476, h: 581 });
        expect(pkgNums(container, "p-order")).toEqual({ x: orderDomain.x, y: orderDomain.y, w: 508, h: 631 });
        expect(pkgNums(container, "p-platform")).toEqual({ x: platform.x, y: platform.y, w: 540, h: 681 });
        expect(nodePos(container, "n-order")).toEqual({ x: target.x, y: target.y });
        // The page footprint grows right / down with the expanded content (base 835 × 724 → 845 × 737).
        const svg = container.querySelector(".uml-diagram") as SVGSVGElement;
        expect(svg.getAttribute("width")).toBe("845");
        expect(svg.getAttribute("height")).toBe("737");

        await fireEvent.pointerUp(window, { clientX: dst.x, clientY: dst.y });
        const state = store.getState().file.model;
        expect(state.classifiers.find((x) => x.id === "n-entity")!.packageId).toBe("p-aggregate");
        expect(state.layout).toEqual({ classifiers: { "n-entity": expectedRel } });
        expect(byTestId(container, "toast").textContent).toBe("已将「抽象实体 Entity」移入「聚合」限界上下文（停在落点，位置已保存）");
        expect(validateClassXml(buildClassDiagramXml(state, { lang: "zh", modified: NOW }).xml)).toEqual([]);
    });
});

describe("node drag past the left edge + zoom + scroll compensation (AC-54, R4 regression)", () => {
    it("drags an unassigned node to negative world x at 150% with scrollLeft > 0: normalization shift compensates scroll × zoom", async () => {
        const model: Model = {
            name: "越界",
            packages: [{ id: "p", parentId: null, name: "限界上下文" }],
            classifiers: [freeClass()],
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
        // v1.8 §17 (0.5.0): screen delta −240 → view delta −160 → world x 28 − 160 = −132, which keeps an
        // exact 8px gap to p after the package reflows to x = 28 (the old −105 landing overlapped it).
        const dst = { x: -140, y: 40 };
        await dragNode(container, "n-free", src, dst);

        // While dragging the node follows into negative page coordinates (no Math.max(0, …) clamp) and can
        // leave the page; the frozen frame keeps the package and page minimum fixed.
        expect(nodePos(container, "n-free")).toEqual({ x: -132, y: 28 });
        expect(pkgNums(container, "p")).toEqual({ x: 206, y: 28, w: 172, h: 50 });
        expect(scroller.classList.contains("is-pkg-drag")).toBe(true);
        const stage = container.querySelector(".uml-canvas-stage") as HTMLElement;
        expect(stage.style.transform).toBe("translate(-100px)");
        // An overflow: visible scroller is no longer a scroll container → simulate the browser snapping scrollLeft to 0.
        scroller.scrollLeft = 0;

        await fireEvent.pointerUp(window, { clientX: dst.x, clientY: dst.y });
        const state = store.getState().file.model;
        expect(state.classifiers[0].packageId).toBeNull();
        expect(state.layout).toEqual({ classifiers: { "n-free": { x: -132, y: 28 } } });
        expect(byTestId(container, "toast").textContent).toBe("已移动「自由类」（位置已保存、导出同步；「重置布局」可恢复自动布局）");
        const after = computeClassLayout(state, "zh");
        expect(after.shift).toEqual({ x: 160, y: 0 });
        expect(after.boxes["n-free"]).toMatchObject({ x: 28, y: 28 });
        expect(nodePos(container, "n-free")).toEqual({ x: 28, y: 28 });
        expect(scroller.classList.contains("is-pkg-drag")).toBe(false);
        expect(stage.style.transform).toBe("");
        // Compensation uses the scroll offset captured before the drag (100), not the snapped 0: 100 + 160 × 1.5.
        await waitFor(() => expect(scroller.scrollLeft).toBe(340));
        const xml = buildClassDiagramXml(state, { lang: "zh", modified: NOW }).xml;
        expect(validateClassXml(xml)).toEqual([]);
        expect(xml).toMatch(/id="node-n-free"[^>]*parent="1"/);
        expect(xml).toContain('x="28" y="28" width="152" height="58"');
    });
});

describe("cleanup / reset / export with classifier overrides (AC-45, AC-55, AC-56)", () => {
    it("reset layout is enabled for a classifier-only override, shows the v1.3 confirm copy and clears bounded contexts + classifiers", async () => {
        const model = createSampleModel();
        // v0.5.0 §17.9: legal manual position (y 150 keeps a 14px gap to the auto sibling above) so
        // opening the project leaves the override untouched; earlier fixtures used y 126 (overlap).
        model.layout = { classifiers: { "n-order": { x: 16, y: 150 } } };
        const { container, store } = await mountPanel({ model });
        const resetBtn = container.querySelector("#uml-reset-layout") as HTMLButtonElement;
        expect(resetBtn.disabled).toBe(false);
        expect(resetBtn.title).toBe("重置布局：清除手动调整的限界上下文位置 / 大小与类 / 接口位置 / 大小，恢复自动布局");
        expect(nodePos(container, "n-order")).toEqual({ x: 44, y: 178 });

        await fireEvent.click(resetBtn);
        const dialog = byTestId(container, "confirm-dialog");
        expect(dialog.querySelector("#uml-confirm-title")?.textContent).toBe("重置布局");
        expect(dialog.querySelector('[data-testid="confirm-line"]')?.textContent).toBe(
            "将清除所有手动调整的限界上下文位置 / 大小与类 / 接口位置 / 大小，恢复自动布局。备注的手动位置一并清除。关系连线的手动走线一并清除。连线样式一并恢复自动。类、接口、关系与文字内容不受影响。确定重置？"
        );
        await fireEvent.click(byTestId(container, "confirm-cancel"));
        expect(store.getState().file.model.layout).toBeDefined();

        await fireEvent.click(resetBtn);
        await fireEvent.click(byTestId(container, "confirm-ok"));
        expect(store.getState().file.model.layout).toBeUndefined();
        expect("layout" in store.getState().file.model).toBe(false);
        expect(nodePos(container, "n-order")).toEqual({ x: 44, y: 194 });
        expect(byTestId(container, "toast").textContent).toBe("已重置为自动布局");
        await waitFor(() => expect((container.querySelector("#uml-reset-layout") as HTMLButtonElement).disabled).toBe(true));
    });

    it("changing the bounded context dropdown clears that node's manual position (back to the auto layout)", async () => {
        const model = createSampleModel();
        model.layout = { classifiers: { "n-product": { x: 40, y: 50 } } };
        const { container, store } = await mountPanel({ model });
        expect((container.querySelector("#uml-reset-layout") as HTMLButtonElement).disabled).toBe(false);
        await fireEvent.click(container.querySelector('[data-sel="classifier:n-product"]') as HTMLElement);
        const select = container.querySelector('select[data-bind-change="node.packageId"]') as HTMLSelectElement;
        await fireEvent.change(select, { target: { value: "pkg-pay" } });
        const state = store.getState().file.model;
        expect(state.classifiers.find((c) => c.id === "n-product")!.packageId).toBe("pkg-pay");
        expect(state.layout).toBeUndefined();
        expect("layout" in state).toBe(false);
        expect((container.querySelector("#uml-reset-layout") as HTMLButtonElement).disabled).toBe(true);
    });

    it("exports the seventh golden fixture byte-for-byte through the export dialog (relative + root geometry, page 930×964)", async () => {
        const records: { fileName: string; blob: Blob }[] = [];
        const saveDeps: SaveDeps = {
            isElectron: () => true,
            triggerDownload: (fileName, blob) => {
                records.push({ fileName, blob });
            }
        };
        const { container, store } = await mountPanel({ model: createSampleModel(), saveDeps, now: () => new Date(NOW) });
        // v1.8 §17.9: opening a project with overlapping overrides legalises it on load. This test
        // verifies the EXPORT layer stays byte-identical for the legacy overlapping fixture (AC-189:
        // 「含重叠 fixture 的导出输出不变（合法化只在打开 / 提交层）」) → swap the fixture in directly
        // through replaceModel (the sample / clear path, which does not legalise).
        store.replaceModel(nodeOverridesModel());
        await fireEvent.click(container.querySelector("#uml-btn-export") as HTMLElement);
        await waitFor(() => expect(byTestId(container, "export-page-size").textContent).toBe("930 × 964"));
        await fireEvent.click(byTestId(container, "export-confirm"));
        await waitFor(() => expect(records).toHaveLength(1));
        expect(records[0].fileName).toBe("电商订单系统.drawio");
        const blob = records[0].blob as Blob & { text?: () => Promise<string> };
        const xml = typeof blob.text === "function" ? await blob.text() : String((blob as unknown as { value?: string }).value);
        expect(xml).toBe(GOLDEN_NODE_OVERRIDES);
        await wait(10);
    });
});

describe("v6 copy: canvas hint, help dialog and English alignment (AC-48 v1.3)", () => {
    it("updates the canvas hint and adds the two 'v6 改需口径' help items", async () => {
        const { container } = await mountPanel({ model: createSampleModel() });
        expect(container.querySelector(".uml-cap-hint")?.textContent).toBe(
            "拖节点自由移动（落上下文内归入该限界上下文）· 拖 ＋ 把手连线 · 拖上下文框移动 · 选中限界上下文 / 类 / 接口拖手柄改大小 · 双击空白新建类 / 接口 / 限界上下文 · 双击连线切换类型 · 双击类 / 接口名称或上下文标签改名（选中后 F2）· 双击属性 / 方法分区加一行 · 选中后 Delete / Backspace 删除 · ◧ 左栏 / ◨ 右栏 隐藏侧栏 · Shift+点击多选 · 拖动任一选中项整体移动 · Delete 批量删除 · ＋ 拖到空白处松手快速新建类 / 接口 · Ctrl+Z 撤销 · Ctrl+Shift+Z 重做 · 空白拖拽框选（Shift 加选）"
        );
        await fireEvent.click(container.querySelector("#uml-btn-help") as HTMLElement);
        const help = byTestId(container, "help-dialog");
        const text = help.textContent ?? "";
        expect(text).toContain("v6 改需口径");
        expect(text).toContain("框本身实时跟随指针");
        expect(text).toContain("被拖节点稳稳停在落点");
        expect(text).toContain("自动布局行为，不是位置跳动");
        expect(text).toContain("限界上下文的自然尺寸包含上下文内手动节点");
        expect(text).not.toContain("除限界上下文的位置 / 大小外不做自由画布摆位");
    });

    it("renders the English v6 copy (hint, help, reset confirm)", async () => {
        const model = createSampleModel();
        model.layout = { classifiers: { "n-order": { x: 16, y: 126 } } };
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
        const help = byTestId(container, "help-dialog");
        expect(help.textContent).toContain("v6 change notes");
        expect(help.textContent).toContain("stays exactly where it was dropped");
        expect(help.textContent).toContain("automatic layout, not a position jump");
    });
});
