import { fireEvent, waitFor } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSampleModel } from "@/model/uml/sample";
import { byTestId, mountPanel, queryByTestId } from "./helpers";

const sample = createSampleModel;

function nodeEl(container: HTMLElement, id: string): Element {
    const el = container.querySelector(`.uml-diagram [data-node="${id}"]`);
    if (!el) {
        throw new Error(`node ${id} not found`);
    }
    return el;
}

/** The always-visible right-edge ＋ handle: dragging from it links (node bodies move packages). */
function dotEl(container: HTMLElement, id: string): Element {
    const el = container.querySelector(`.uml-diagram [data-node="${id}"] .uml-lnk-dot`);
    if (!el) {
        throw new Error(`link handle for ${id} not found`);
    }
    return el;
}

let elementFromPointSpy: ReturnType<typeof vi.spyOn> | null = null;

function mockElementFromPoint(target: Element | null): void {
    const doc = document as Document & { elementFromPoint?: (x: number, y: number) => Element | null };
    if (elementFromPointSpy) {
        elementFromPointSpy.mockRestore();
    }
    if (typeof doc.elementFromPoint === "function" && vi.isMockFunction(doc.elementFromPoint)) {
        (doc.elementFromPoint as unknown as ReturnType<typeof vi.fn>).mockReturnValue(target);
        return;
    }
    elementFromPointSpy = vi.spyOn(doc, "elementFromPoint" as never);
    // jsdom has no elementFromPoint; define it when missing.
    if (typeof doc.elementFromPoint !== "function") {
        Object.defineProperty(doc, "elementFromPoint", { value: vi.fn(() => target), configurable: true, writable: true });
        return;
    }
    (doc.elementFromPoint as unknown as ReturnType<typeof vi.fn>).mockReturnValue(target);
}

function setElementFromPoint(target: Element | null): void {
    const doc = document as Document & { elementFromPoint?: (x: number, y: number) => Element | null };
    if (typeof doc.elementFromPoint !== "function") {
        Object.defineProperty(doc, "elementFromPoint", { value: vi.fn(() => target), configurable: true, writable: true });
    }
    (doc.elementFromPoint as unknown as ReturnType<typeof vi.fn>).mockReturnValue(target);
}

afterEach(() => {
    vi.restoreAllMocks();
});

describe("preview drag linking (AC-10)", () => {
    it("drags from one node to another: ghost line, valid highlight, then creates an ASSOCIATION", async () => {
        const { container, store } = await mountPanel({ model: sample() });
        const source = dotEl(container, "n-card");
        const target = nodeEl(container, "n-order");
        setElementFromPoint(target);
        await fireEvent.pointerDown(source, { button: 0, clientX: 100, clientY: 100 });
        // Below the 5px threshold: no ghost yet.
        await fireEvent.pointerMove(window, { clientX: 102, clientY: 102 });
        expect(queryByTestId(container, "link-ghost")).toBeNull();
        // Move beyond threshold onto the target.
        await fireEvent.pointerMove(window, { clientX: 140, clientY: 120 });
        expect(queryByTestId(container, "link-ghost")).not.toBeNull();
        expect(target.classList.contains("lnk-ok")).toBe(true);
        expect(target.classList.contains("lnk-bad")).toBe(false);
        await fireEvent.pointerUp(window, { clientX: 140, clientY: 120 });

        expect(queryByTestId(container, "link-ghost")).toBeNull();
        expect(target.classList.contains("lnk-ok")).toBe(false);
        const created = store.getState().file.model.relations.find((r) => r.fromId === "n-card" && r.toId === "n-order");
        expect(created).toMatchObject({ kind: "ASSOCIATION", label: "", fromMultiplicity: "", toMultiplicity: "" });
        expect(store.getState().file.model.relations).toHaveLength(6);
        expect(byTestId(container, "toast").textContent).toBe("已建立关联：银行卡支付 CardPayment — 订单 Order（可在右栏改类型 / 标签 / 多重度）");
        // The new relation is selected and the relation form is shown.
        expect(byTestId(container, "form-title").textContent).toBe("银行卡支付 CardPayment ── 订单 Order");
        expect(container.querySelector(`[data-edge="${created!.id}"]`)?.classList.contains("is-selected")).toBe(true);
    });

    it("highlights a duplicate target red, refuses to create, and explains why", async () => {
        const { container, store } = await mountPanel({ model: sample() });
        const source = dotEl(container, "n-order");
        const target = nodeEl(container, "n-order-item");
        setElementFromPoint(target);
        // First drag creates ASSOCIATION order → order-item (sample only has COMPOSITION on this pair).
        await fireEvent.pointerDown(source, { button: 0, clientX: 10, clientY: 10 });
        await fireEvent.pointerMove(window, { clientX: 40, clientY: 40 });
        await fireEvent.pointerUp(window, { clientX: 40, clientY: 40 });
        expect(store.getState().file.model.relations).toHaveLength(6);

        // Second drag of the same pair is a duplicate.
        await fireEvent.pointerDown(source, { button: 0, clientX: 10, clientY: 10 });
        await fireEvent.pointerMove(window, { clientX: 40, clientY: 40 });
        expect(target.classList.contains("lnk-bad")).toBe(true);
        expect(target.classList.contains("lnk-ok")).toBe(false);
        await fireEvent.pointerUp(window, { clientX: 40, clientY: 40 });
        expect(store.getState().file.model.relations).toHaveLength(6);
        expect(byTestId(container, "toast").textContent).toBe("无法建立关联：已存在相同的「关联」关系（订单 Order → 订单行 OrderItem）");
        expect(target.classList.contains("lnk-bad")).toBe(false);
    });

    it("dropping on blank space shows the hint toast and creates nothing", async () => {
        const { container, store } = await mountPanel({ model: sample() });
        setElementFromPoint(null);
        await fireEvent.pointerDown(dotEl(container, "n-card"), { button: 0, clientX: 10, clientY: 10 });
        await fireEvent.pointerMove(window, { clientX: 60, clientY: 60 });
        expect(queryByTestId(container, "link-ghost")).not.toBeNull();
        await fireEvent.pointerUp(window, { clientX: 60, clientY: 60 });
        expect(store.getState().file.model.relations).toHaveLength(5);
        expect(byTestId(container, "toast").textContent).toBe("拖到另一个类/接口上松开即可建立关联");
    });

    it("hovering or dropping on the source itself highlights it red and does nothing else", async () => {
        const { container, store } = await mountPanel({ model: sample() });
        const sourceNode = nodeEl(container, "n-card");
        const sourceHandle = dotEl(container, "n-card");
        setElementFromPoint(sourceNode);
        await fireEvent.pointerDown(sourceHandle, { button: 0, clientX: 10, clientY: 10 });
        await fireEvent.pointerMove(window, { clientX: 60, clientY: 60 });
        expect(sourceNode.classList.contains("lnk-bad")).toBe(true);
        await fireEvent.pointerUp(window, { clientX: 60, clientY: 60 });
        expect(store.getState().file.model.relations).toHaveLength(5);
        expect(byTestId(container, "toast").textContent).toBe("");
        // No selection change either.
        expect(queryByTestId(container, "model-name-error")).not.toBeNull();
    });

    it("treats a press without movement as a click: selects node, edge, bounded context and blank", async () => {
        const { container } = await mountPanel({ model: sample() });
        const source = nodeEl(container, "n-product");
        await fireEvent.pointerDown(source, { button: 0, clientX: 10, clientY: 10 });
        await fireEvent.pointerUp(window, { clientX: 12, clientY: 11 });
        expect(byTestId(container, "form-title").textContent).toBe("商品 Product");
        expect(source.classList.contains("is-selected")).toBe(true);

        const edge = container.querySelector('.uml-diagram [data-edge="e-order-pay"]') as Element;
        await fireEvent.pointerDown(edge, { button: 0 });
        expect(container.querySelector(".uml-fkind")?.textContent).toContain("依赖");

        const pkg = container.querySelector('.uml-diagram [data-pkg="pkg-product"]') as Element;
        await fireEvent.pointerDown(pkg, { button: 0 });
        expect(byTestId(container, "form-title").textContent).toBe("商品");

        const svg = container.querySelector(".uml-diagram") as Element;
        // 0.15.0 §28.6 (AC-541): a blank press no longer clears on pointerdown — release (< 5px) clears.
        await fireEvent.pointerDown(svg, { button: 0 });
        await fireEvent.pointerUp(window, { button: 0 });
        expect(queryByTestId(container, "model-name-error")).not.toBeNull();
    });

    it("does not start a drag while a dialog is open", async () => {
        const { container } = await mountPanel({ model: sample() });
        await fireEvent.click(container.querySelector("#uml-btn-help") as HTMLElement);
        expect(queryByTestId(container, "help-dialog")).not.toBeNull();
        const source = dotEl(container, "n-card");
        setElementFromPoint(nodeEl(container, "n-order"));
        await fireEvent.pointerDown(source, { button: 0, clientX: 10, clientY: 10 });
        await fireEvent.pointerMove(window, { clientX: 80, clientY: 80 });
        expect(queryByTestId(container, "link-ghost")).toBeNull();
        await fireEvent.pointerUp(window, { clientX: 80, clientY: 80 });
        // Escape closes the help dialog.
        await fireEvent.keyDown(window, { key: "Escape" });
        await waitFor(() => expect(queryByTestId(container, "help-dialog")).toBeNull());
    });

    it("closes the confirm dialog with Escape without deleting", async () => {
        const { container, store } = await mountPanel({ model: sample() });
        await fireEvent.click(container.querySelector('[data-sel="classifier:n-product"]') as HTMLElement);
        await fireEvent.click(container.querySelector('[data-act="del-node"]') as HTMLElement);
        expect(queryByTestId(container, "confirm-dialog")).not.toBeNull();
        await fireEvent.keyDown(window, { key: "Escape" });
        expect(queryByTestId(container, "confirm-dialog")).toBeNull();
        expect(store.getState().file.model.classifiers).toHaveLength(6);
    });
});
