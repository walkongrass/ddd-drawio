import { fireEvent } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { computeClassLayout } from "@/model/drawio/classLayout";
import { createSampleModel } from "@/model/uml/sample";
import type { Model } from "@/model/uml/types";
import { nestedModel } from "../model/drawio/umlFixtures";
import { byTestId, mountPanel, queryByTestId } from "./helpers";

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

function ghostOutline(container: HTMLElement): Element | null {
    return queryByTestId(container, "node-ghost")?.querySelector('[data-role="ghost-outline"]') ?? null;
}

afterEach(() => {
    vi.restoreAllMocks();
});

describe("node body drag: move a class/interface into or out of packages (AC-47)", () => {
    it("drags a node body into another package, landing on a class box inside it (geometric innermost-package hit)", async () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        const svg = container.querySelector(".uml-diagram") as SVGSVGElement;
        mockSvgRect(svg, layout.width, layout.height);

        const srcBox = layout.boxes["n-product"];
        const src = center(srcBox);
        // n-channel lives inside pkg-pay: landing on that class box still hits the package.
        const dst = center(layout.boxes["n-channel"]);
        const payBox = layout.pkgBoxes["pkg-pay"];
        expect(dst.x).toBeGreaterThan(payBox.x);
        expect(dst.x).toBeLessThan(payBox.x + payBox.w);

        const node = nodeEl(container, "n-product");
        await fireEvent.pointerDown(node, { button: 0, clientX: src.x, clientY: src.y });
        await fireEvent.pointerMove(window, { clientX: dst.x, clientY: dst.y });

        const ghost = queryByTestId(container, "node-ghost");
        expect(ghost).not.toBeNull();
        expect(ghost!.getAttribute("data-kind")).toBe("in");
        expect(ghost!.textContent).toContain("移入「支付」包");
        const outline = ghostOutline(container)!;
        expect(outline.getAttribute("x")).toBe(String(Math.round(srcBox.x + (dst.x - src.x))));
        expect(outline.getAttribute("y")).toBe(String(Math.round(srcBox.y + (dst.y - src.y))));
        expect(outline.getAttribute("width")).toBe(String(srcBox.w));
        expect(outline.getAttribute("height")).toBe(String(srcBox.h));
        expect(outline.getAttribute("stroke")).toBe("#2563eb");
        expect(outline.getAttribute("stroke-dasharray")).toBeTruthy();
        expect(queryByTestId(container, "link-ghost")).toBeNull();

        const payFrame = container.querySelector('.uml-diagram .uml-pkg-frame[data-pkg="pkg-pay"]') as Element;
        const prodFrame = container.querySelector('.uml-diagram .uml-pkg-frame[data-pkg="pkg-product"]') as Element;
        expect(payFrame.classList.contains("drop-ok")).toBe(true);
        expect(prodFrame.classList.contains("drop-ok")).toBe(false);

        await fireEvent.pointerUp(window, { clientX: dst.x, clientY: dst.y });
        expect(queryByTestId(container, "node-ghost")).toBeNull();
        expect(payFrame.classList.contains("drop-ok")).toBe(false);
        const moved = store.getState().file.model.classifiers.find((c) => c.id === "n-product")!;
        expect(moved.packageId).toBe("pkg-pay");
        expect(byTestId(container, "toast").textContent).toBe("已将「商品 Product」移入「支付」包");
        expect(byTestId(container, "form-title").textContent).toBe("商品 Product");
        expect((container.querySelector('select[data-bind-change="node.packageId"]') as HTMLSelectElement).value).toBe("pkg-pay");
        // Layout follows: the node now lays out inside the 支付 package frame.
        const after = computeClassLayout(store.getState().file.model, "zh");
        const nb = after.boxes["n-product"];
        const pay = after.pkgBoxes["pkg-pay"];
        expect(nb.x).toBeGreaterThanOrEqual(pay.x);
        expect(nb.x + nb.w).toBeLessThanOrEqual(pay.x + pay.w);
        expect(nb.y).toBeGreaterThanOrEqual(pay.y);
        expect(nb.y + nb.h).toBeLessThanOrEqual(pay.y + pay.h);
    });

    it("drops a node onto blank space outside every package: moves it out to the unassigned area", async () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);

        const srcBox = layout.boxes["n-order"];
        const src = center(srcBox);
        const dst = { x: 10, y: layout.height - 5 };
        // Confirm the drop point is outside all package frames.
        for (const box of Object.values(layout.pkgBoxes)) {
            expect(dst.x >= box.x && dst.x <= box.x + box.w && dst.y >= box.y && dst.y <= box.y + box.h).toBe(false);
        }

        const node = nodeEl(container, "n-order");
        await fireEvent.pointerDown(node, { button: 0, clientX: src.x, clientY: src.y });
        await fireEvent.pointerMove(window, { clientX: dst.x, clientY: dst.y });
        const ghost = queryByTestId(container, "node-ghost")!;
        expect(ghost.getAttribute("data-kind")).toBe("out");
        expect(ghost.textContent).toContain("移到包外（未分包）");
        expect(container.querySelectorAll(".uml-diagram .uml-pkg-frame.drop-ok")).toHaveLength(0);
        expect(ghostOutline(container)!.getAttribute("x")).toBe(String(Math.max(0, Math.round(srcBox.x + (dst.x - src.x)))));

        await fireEvent.pointerUp(window, { clientX: dst.x, clientY: dst.y });
        expect(queryByTestId(container, "node-ghost")).toBeNull();
        expect(store.getState().file.model.classifiers.find((c) => c.id === "n-order")!.packageId).toBeNull();
        expect(byTestId(container, "toast").textContent).toBe("已将「订单 Order」移到包外（未分包）");
        expect(byTestId(container, "form-title").textContent).toBe("订单 Order");
        // Layout follows: n-order now sits outside the 订单 package frame.
        const after = computeClassLayout(store.getState().file.model, "zh");
        const nb = after.boxes["n-order"];
        const pkg = after.pkgBoxes["pkg-order"];
        const inside = nb.x >= pkg.x && nb.x + nb.w <= pkg.x + pkg.w && nb.y >= pkg.y && nb.y + nb.h <= pkg.y + pkg.h;
        expect(inside).toBe(false);
    });

    it("dropping on the node's current package is a no-op with a 'stay' chip and toast", async () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        const before = JSON.stringify(store.getState().file.model);

        const src = center(layout.boxes["n-order"]);
        const pkg = layout.pkgBoxes["pkg-order"];
        const dst = { x: pkg.x + 24, y: pkg.y + pkg.h - 16 };
        const node = nodeEl(container, "n-order");
        await fireEvent.pointerDown(node, { button: 0, clientX: src.x, clientY: src.y });
        await fireEvent.pointerMove(window, { clientX: dst.x, clientY: dst.y });
        const ghost = queryByTestId(container, "node-ghost")!;
        expect(ghost.getAttribute("data-kind")).toBe("same");
        expect(ghost.textContent).toContain("留在「订单」包（无变化）");
        expect(container.querySelector('.uml-pkg-frame[data-pkg="pkg-order"]')!.classList.contains("drop-ok")).toBe(false);

        await fireEvent.pointerUp(window, { clientX: dst.x, clientY: dst.y });
        expect(queryByTestId(container, "node-ghost")).toBeNull();
        expect(JSON.stringify(store.getState().file.model)).toBe(before);
        expect(byTestId(container, "toast").textContent).toBe("未改变：「订单 Order」仍在「订单」包");
        expect(byTestId(container, "form-title").textContent).toBe("订单 Order");
    });

    it("keeps an unassigned node outside (stay toast) and moves it into a package when dropped on one", async () => {
        const model: Model = {
            name: "未分包",
            packages: [{ id: "p1", parentId: null, name: "包" }],
            classifiers: [{ id: "n-free", kind: "class", packageId: null, name: "自由类", abstract: false, attributes: [], methods: [] }],
            relations: []
        };
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        const src = center(layout.boxes["n-free"]);
        const outside = { x: 5, y: layout.height - 5 };
        const pkg = layout.pkgBoxes["p1"];
        const insidePkg = { x: pkg.x + pkg.w / 2, y: pkg.y + pkg.h / 2 };

        // Drag over blank outside → "stay outside" chip, no change, stay toast.
        await fireEvent.pointerDown(nodeEl(container, "n-free"), { button: 0, clientX: src.x, clientY: src.y });
        await fireEvent.pointerMove(window, { clientX: outside.x, clientY: outside.y });
        const ghost = queryByTestId(container, "node-ghost")!;
        expect(ghost.getAttribute("data-kind")).toBe("same");
        expect(ghost.textContent).toContain("留在包外（无变化）");
        await fireEvent.pointerUp(window, { clientX: outside.x, clientY: outside.y });
        expect(byTestId(container, "toast").textContent).toBe("未改变：仍在包外（未分包）");
        expect(store.getState().file.model.classifiers[0].packageId).toBeNull();

        // Drag into the package → moves in.
        await fireEvent.pointerDown(nodeEl(container, "n-free"), { button: 0, clientX: src.x, clientY: src.y });
        await fireEvent.pointerMove(window, { clientX: insidePkg.x, clientY: insidePkg.y });
        const ghost2 = queryByTestId(container, "node-ghost")!;
        expect(ghost2.getAttribute("data-kind")).toBe("in");
        expect(ghost2.textContent).toContain("移入「包」包");
        expect(container.querySelector('.uml-pkg-frame[data-pkg="p1"]')!.classList.contains("drop-ok")).toBe(true);
        await fireEvent.pointerUp(window, { clientX: insidePkg.x, clientY: insidePkg.y });
        expect(store.getState().file.model.classifiers[0].packageId).toBe("p1");
        expect(byTestId(container, "toast").textContent).toBe("已将「自由类」移入「包」包");
    });

    it("hits the innermost package when nested packages both contain the drop point", async () => {
        const model = nestedModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);

        const src = center(layout.boxes["n-entity"]);
        // n-order sits in 聚合 (p-aggregate), itself nested in 订单域 › 平台.
        const dst = center(layout.boxes["n-order"]);
        await fireEvent.pointerDown(nodeEl(container, "n-entity"), { button: 0, clientX: src.x, clientY: src.y });
        await fireEvent.pointerMove(window, { clientX: dst.x, clientY: dst.y });
        const ghost = queryByTestId(container, "node-ghost")!;
        expect(ghost.textContent).toContain("移入「聚合」包");
        expect(container.querySelector('.uml-pkg-frame[data-pkg="p-aggregate"]')!.classList.contains("drop-ok")).toBe(true);
        expect(container.querySelector('.uml-pkg-frame[data-pkg="p-order"]')!.classList.contains("drop-ok")).toBe(false);
        expect(container.querySelector('.uml-pkg-frame[data-pkg="p-platform"]')!.classList.contains("drop-ok")).toBe(false);
        await fireEvent.pointerUp(window, { clientX: dst.x, clientY: dst.y });
        expect(store.getState().file.model.classifiers.find((c) => c.id === "n-entity")!.packageId).toBe("p-aggregate");
        expect(byTestId(container, "toast").textContent).toBe("已将「抽象实体 Entity」移入「聚合」包");
    });

    it("cancels with Escape or pointercancel: clears the ghost/highlight and never changes the model", async () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        const before = JSON.stringify(store.getState().file.model);
        const src = center(layout.boxes["n-order"]);
        const pay = layout.pkgBoxes["pkg-pay"];
        const dst = { x: pay.x + 40, y: pay.y + pay.h - 20 };
        const payFrame = container.querySelector('.uml-pkg-frame[data-pkg="pkg-pay"]') as Element;

        await fireEvent.pointerDown(nodeEl(container, "n-order"), { button: 0, clientX: src.x, clientY: src.y });
        await fireEvent.pointerMove(window, { clientX: dst.x, clientY: dst.y });
        expect(queryByTestId(container, "node-ghost")).not.toBeNull();
        expect(payFrame.classList.contains("drop-ok")).toBe(true);

        await fireEvent.keyDown(window, { key: "Escape" });
        expect(queryByTestId(container, "node-ghost")).toBeNull();
        expect(payFrame.classList.contains("drop-ok")).toBe(false);
        await fireEvent.pointerUp(window, { clientX: dst.x, clientY: dst.y });
        expect(JSON.stringify(store.getState().file.model)).toBe(before);
        expect(store.getState().file.model.classifiers.find((c) => c.id === "n-order")!.packageId).toBe("pkg-order");

        // pointercancel behaves the same way.
        await fireEvent.pointerDown(nodeEl(container, "n-order"), { button: 0, clientX: src.x, clientY: src.y });
        await fireEvent.pointerMove(window, { clientX: dst.x, clientY: dst.y });
        expect(queryByTestId(container, "node-ghost")).not.toBeNull();
        await fireEvent.pointerCancel(window);
        expect(queryByTestId(container, "node-ghost")).toBeNull();
        expect(payFrame.classList.contains("drop-ok")).toBe(false);
        await fireEvent.pointerUp(window, { clientX: dst.x, clientY: dst.y });
        expect(JSON.stringify(store.getState().file.model)).toBe(before);
    });

    it("divides the drag delta and hit point by zoom (50%)", async () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, Math.round(layout.width * 0.5), Math.round(layout.height * 0.5));
        await fireEvent.click(container.querySelector("#uml-zoom-out") as HTMLElement);
        await fireEvent.click(container.querySelector("#uml-zoom-out") as HTMLElement);
        expect(byTestId(container, "zoom-pct").textContent).toBe("50%");

        const zoom = 0.5;
        const srcBox = layout.boxes["n-order"];
        const srcView = center(srcBox);
        const dstView = center(layout.boxes["n-product"]); // inside pkg-product
        const srcScreen = { x: srcView.x * zoom, y: srcView.y * zoom };
        const dstScreen = { x: dstView.x * zoom, y: dstView.y * zoom };

        await fireEvent.pointerDown(nodeEl(container, "n-order"), { button: 0, clientX: srcScreen.x, clientY: srcScreen.y });
        await fireEvent.pointerMove(window, { clientX: dstScreen.x, clientY: dstScreen.y });
        const ghost = queryByTestId(container, "node-ghost")!;
        expect(ghost.textContent).toContain("移入「商品」包");
        // Outline delta = screen delta / zoom.
        const outline = ghostOutline(container)!;
        expect(outline.getAttribute("x")).toBe(String(Math.round(srcBox.x + (dstScreen.x - srcScreen.x) / zoom)));
        expect(outline.getAttribute("y")).toBe(String(Math.round(srcBox.y + (dstScreen.y - srcScreen.y) / zoom)));
        expect(container.querySelector('.uml-pkg-frame[data-pkg="pkg-product"]')!.classList.contains("drop-ok")).toBe(true);

        await fireEvent.pointerUp(window, { clientX: dstScreen.x, clientY: dstScreen.y });
        expect(store.getState().file.model.classifiers.find((c) => c.id === "n-order")!.packageId).toBe("pkg-product");
        expect(byTestId(container, "toast").textContent).toBe("已将「订单 Order」移入「商品」包");
    });
});
