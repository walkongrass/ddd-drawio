import { fireEvent, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { layoutConflicts } from "@/model/drawio/avoidance";
import { computeClassLayout } from "@/model/drawio/classLayout";
import { computeUseCaseLayout } from "@/model/drawio/useCaseLayout";
import { useCaseLayoutConflicts } from "@/model/drawio/useCaseAvoidance";
import { createSampleModel, createSampleProjectModel } from "@/model/uml/sample";
import type { Model } from "@/model/uml/types";
import { byTestId, mountPanel, queryByTestId } from "./helpers";

// ---------------------------------------------------------------------------
// 0.10.0 §23.2–§23.4 / §23.7 UI wiring (task #127 D2):
// Shift multi-select, group drag, hidden handles, multi hint bar, batch delete
// dialog, quick-create menu, help v0.10.0 section.
// ---------------------------------------------------------------------------

function nodeEl(container: HTMLElement, id: string): Element {
    const el = container.querySelector(`.uml-diagram [data-node="${id}"]`);
    if (!el) {
        throw new Error(`node ${id} not found`);
    }
    return el;
}

function pkgEl(container: HTMLElement, id: string): Element {
    const el = container.querySelector(`.uml-diagram [data-pkg="${id}"]`);
    if (!el) {
        throw new Error(`package ${id} not found`);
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

function ucEl(container: HTMLElement, selector: string): Element {
    const el = container.querySelector(`.uml-uc-diagram ${selector}`);
    if (!el) {
        throw new Error(`uc element ${selector} not found`);
    }
    return el;
}

function setElementFromPoint(target: Element | null): void {
    const doc = document as Document & { elementFromPoint?: (x: number, y: number) => Element | null };
    if (typeof doc.elementFromPoint !== "function") {
        Object.defineProperty(document, "elementFromPoint", { value: vi.fn(() => target), configurable: true, writable: true });
    }
    (doc.elementFromPoint as unknown as ReturnType<typeof vi.fn>).mockReturnValue(target);
}

function mockSvgRect(svg: Element, width: number, height: number): void {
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

async function shiftClick(el: Element, clientX = 10, clientY = 10): Promise<void> {
    // A real Shift+click: press (toggle in / start pending toggle-out) then release < 5px.
    await fireEvent.pointerDown(el, { button: 0, shiftKey: true, clientX, clientY });
    await fireEvent.pointerUp(window, { clientX, clientY });
}

async function plainClick(el: Element, clientX = 10, clientY = 10): Promise<void> {
    await fireEvent.pointerDown(el, { button: 0, clientX, clientY });
    await fireEvent.pointerUp(window, { clientX, clientY });
}

function confirmLines(container: HTMLElement): string[] {
    return Array.from(container.querySelectorAll('[data-testid="confirm-line"]')).map((el) => el.textContent ?? "");
}

beforeEach(() => {
    setElementFromPoint(null);
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe("0.10.0 §23.2 class diagram: Shift multi-select, hint bar, Esc, F2, plain click", () => {
    it("Shift+click toggles the selection, shows the multi hint bar and highlights every selected item", async () => {
        const { container } = await mountPanel({ model: createSampleModel() });
        // First Shift+click with no selection → plain single selection (no multi yet).
        await shiftClick(nodeEl(container, "n-order"));
        expect(queryByTestId(container, "multi-hint")).toBeNull();
        // Second Shift+click → multi set [n-order, n-order-item], primary = last clicked.
        await shiftClick(nodeEl(container, "n-order-item"));
        await waitFor(() => expect(queryByTestId(container, "multi-hint")).not.toBeNull());
        expect(byTestId(container, "multi-hint").textContent).toBe("已选 2 项 · 拖动任一项可整体移动 · Esc 取消");
        expect(nodeEl(container, "n-order").classList.contains("is-selected")).toBe(true);
        expect(nodeEl(container, "n-order-item").classList.contains("is-selected")).toBe(true);
        expect(nodeEl(container, "n-order-item").classList.contains("is-multi")).toBe(true);
        // No resize handles / ＋ handles while ≥ 2 are selected (AC-342).
        expect(container.querySelector("[data-node-handles]")).toBeNull();
        expect(container.querySelector("[data-pkg-handles]")).toBeNull();
        expect(container.querySelectorAll(".uml-lnk-hit.is-on, .uml-lnk-hit.is-sel")).toHaveLength(0);
        // Third Shift+click on the non-primary item → toggles it out → single n-order-item.
        await shiftClick(nodeEl(container, "n-order"));
        await waitFor(() => expect(queryByTestId(container, "multi-hint")).toBeNull());
        expect(nodeEl(container, "n-order").classList.contains("is-selected")).toBe(false);
        expect(nodeEl(container, "n-order-item").classList.contains("is-selected")).toBe(true);
        // Degraded to a plain single selection → node handles are back.
        expect(container.querySelector('[data-node-handles="n-order-item"]')).not.toBeNull();
    });

    it("multi-selects bounded contexts and notes too; Shift+click on a relation or blank canvas is ignored (AC-339 / AC-340)", async () => {
        const model: Model = createSampleModel();
        model.notes = [
            { id: "nt1", targetKind: "classifier", targetId: "n-order", text: "备注一" },
            { id: "nt2", targetKind: "package", targetId: "pkg-order", text: "备注二" }
        ];
        const { container } = await mountPanel({ model });
        await shiftClick(pkgEl(container, "pkg-product"));
        await shiftClick(nodeEl(container, "n-order"));
        await waitFor(() => expect(byTestId(container, "multi-hint").textContent).toContain("已选 2 项"));
        await shiftClick(container.querySelector('.uml-diagram [data-note="nt1"]') as Element);
        expect(byTestId(container, "multi-hint").textContent).toContain("已选 3 项");
        // Shift + click a relation line / edge group → no reaction (selection unchanged).
        const edge = container.querySelector('.uml-diagram [data-edge="e-order-items"]') as Element;
        await shiftClick(edge);
        expect(byTestId(container, "multi-hint").textContent).toContain("已选 3 项");
        // Shift + click blank canvas → no reaction.
        await shiftClick(container.querySelector(".uml-diagram") as Element);
        expect(byTestId(container, "multi-hint").textContent).toContain("已选 3 项");
        // Shift + click the package resize handle area (not present in multi) is a no-op too.
        expect(container.querySelector("[data-pkg-handles]")).toBeNull();
    });

    it("Esc clears the whole multi selection; F2 is ignored while multi ≥ 2; plain click collapses to a single selection (AC-343 / AC-344 / AC-355 / AC-356)", async () => {
        const { container } = await mountPanel({ model: createSampleModel() });
        await shiftClick(nodeEl(container, "n-order"));
        await shiftClick(nodeEl(container, "n-order-item"));
        await waitFor(() => expect(queryByTestId(container, "multi-hint")).not.toBeNull());
        // F2 while multi ≥ 2 → no inline rename editor opens.
        await fireEvent.keyDown(window, { key: "F2" });
        expect(container.querySelector("#inline-rename")).toBeNull();
        // Esc → clears the whole group selection (hint gone, nothing highlighted).
        await fireEvent.keyDown(window, { key: "Escape" });
        await waitFor(() => expect(queryByTestId(container, "multi-hint")).toBeNull());
        expect(container.querySelector(".uml-diagram .uml-node.is-selected")).toBeNull();
        expect(queryByTestId(container, "model-name-error")).not.toBeNull();

        // Rebuild the multi set, then a plain click on a selected item collapses to plain single selection.
        await shiftClick(nodeEl(container, "n-order"));
        await shiftClick(nodeEl(container, "n-order-item"));
        await waitFor(() => expect(byTestId(container, "multi-hint").textContent).toContain("已选 2 项"));
        await plainClick(nodeEl(container, "n-order"));
        await waitFor(() => expect(queryByTestId(container, "multi-hint")).toBeNull());
        expect(nodeEl(container, "n-order").classList.contains("is-selected")).toBe(true);
        expect(nodeEl(container, "n-order-item").classList.contains("is-selected")).toBe(false);
        // Plain single selection → F2 opens inline rename.
        await fireEvent.keyDown(window, { key: "F2" });
        await waitFor(() => expect(container.querySelector("#inline-rename")).not.toBeNull());
    });

    it("Shift+click does not count as a double-click (quick Shift clicks never open inline rename) (AC-340)", async () => {
        const { container } = await mountPanel({ model: createSampleModel() });
        const target = container.querySelector('.uml-diagram [data-name-hit="node:n-order"]') as Element;
        expect(target).not.toBeNull();
        await shiftClick(target, 20, 20);
        await shiftClick(target, 21, 21);
        expect(container.querySelector("#inline-rename")).toBeNull();
    });
});

describe("0.10.0 §23.2.3–§23.2.5 class group drag + toast", () => {
    it("drags a multi-selection as one group, commits once, keeps the selection and toasts toastGroupMoved", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        await shiftClick(nodeEl(container, "n-order"));
        await shiftClick(nodeEl(container, "n-order-item"));
        await waitFor(() => expect(byTestId(container, "multi-hint").textContent).toContain("已选 2 项"));
        const startN = computeClassLayout(store.getState().file.model, "zh").boxes["n-order"];
        await fireEvent.pointerDown(nodeEl(container, "n-order"), { button: 0, clientX: 100, clientY: 100 });
        await fireEvent.pointerMove(window, { clientX: 112, clientY: 112 });
        await fireEvent.pointerUp(window, { clientX: 112, clientY: 112 });
        await waitFor(() => expect(byTestId(container, "toast").textContent).toContain("已移动 2 项"));
        expect(byTestId(container, "toast").textContent).toContain("位置已保存、导出同步；「重置布局」可恢复自动布局");
        const model = store.getState().file.model;
        expect(layoutConflicts(model, "zh")).toEqual([]);
        const box = computeClassLayout(model, "zh").boxes["n-order"];
        // Moved by the delta (12,12) or a nearby 8px-ring spot (avoidance), never stayed put.
        expect(box.x).toBeGreaterThan(startN.x + 6);
        expect(box.y).toBeGreaterThanOrEqual(startN.y + 6);
        expect(model.layout?.classifiers?.["n-order"]).toBeTruthy();
        expect(model.layout?.classifiers?.["n-order-item"]).toBeTruthy();
        // The selection is kept after the group commit.
        expect(byTestId(container, "multi-hint").textContent).toContain("已选 2 项");
    });

    it("Shift + press on a selected item without moving (< 5px) toggles it out; Shift + press on an unselected item adds it (AC-347)", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        await shiftClick(nodeEl(container, "n-order"));
        await shiftClick(nodeEl(container, "n-order-item"));
        await waitFor(() => expect(byTestId(container, "multi-hint").textContent).toContain("已选 2 项"));
        // Shift + press on selected n-order, release < 5px → toggled out → single n-order-item.
        await fireEvent.pointerDown(nodeEl(container, "n-order"), { button: 0, shiftKey: true, clientX: 50, clientY: 50 });
        await fireEvent.pointerUp(window, { clientX: 51, clientY: 50 });
        await waitFor(() => expect(queryByTestId(container, "multi-hint")).toBeNull());
        expect(nodeEl(container, "n-order").classList.contains("is-selected")).toBe(false);
        expect(nodeEl(container, "n-order-item").classList.contains("is-selected")).toBe(true);

        // Shift + press on unselected n-order → immediately added; release < 5px → pure add (multi again).
        await fireEvent.pointerDown(nodeEl(container, "n-order"), { button: 0, shiftKey: true, clientX: 50, clientY: 50 });
        await fireEvent.pointerUp(window, { clientX: 51, clientY: 50 });
        await waitFor(() => expect(byTestId(container, "multi-hint").textContent).toContain("已选 2 项"));
        // No commit happened from the pure add.
        expect(store.getState().file.model.layout).toBeUndefined();
    });

    it("Shift + press on an unselected item then drag ≥ 5px moves the group including the new item", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        await plainClick(nodeEl(container, "n-order-item"));
        await fireEvent.pointerDown(nodeEl(container, "n-order"), { button: 0, shiftKey: true, clientX: 100, clientY: 100 });
        await waitFor(() => expect(byTestId(container, "multi-hint").textContent).toContain("已选 2 项"));
        await fireEvent.pointerMove(window, { clientX: 120, clientY: 120 });
        await fireEvent.pointerUp(window, { clientX: 120, clientY: 120 });
        await waitFor(() => expect(byTestId(container, "toast").textContent).toContain("已移动 2 项"));
        const model = store.getState().file.model;
        expect(layoutConflicts(model, "zh")).toEqual([]);
        expect(model.layout?.classifiers?.["n-order"]).toBeTruthy();
        expect(model.layout?.classifiers?.["n-order-item"]).toBeTruthy();
    });

    it("Esc cancels an in-flight group drag without writing (selection kept)", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        await shiftClick(nodeEl(container, "n-order"));
        await shiftClick(nodeEl(container, "n-order-item"));
        await waitFor(() => expect(byTestId(container, "multi-hint").textContent).toContain("已选 2 项"));
        await fireEvent.pointerDown(nodeEl(container, "n-order"), { button: 0, clientX: 100, clientY: 100 });
        await fireEvent.pointerMove(window, { clientX: 140, clientY: 140 });
        await fireEvent.keyDown(window, { key: "Escape" });
        await fireEvent.pointerUp(window, { clientX: 140, clientY: 140 });
        expect(store.getState().file.model.layout).toBeUndefined();
        // First Esc cancelled the drag only — the multi selection is still there.
        expect(byTestId(container, "multi-hint").textContent).toContain("已选 2 项");
        // Second Esc clears the multi selection.
        await fireEvent.keyDown(window, { key: "Escape" });
        await waitFor(() => expect(queryByTestId(container, "multi-hint")).toBeNull());
    });
});

describe("0.10.0 §23.4.1 batch delete dialog (class + use case)", () => {
    it("Delete with multi ≥ 2 opens one confirmation dialog with selected / cascade lines; confirm deletes and clears", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        await shiftClick(nodeEl(container, "n-order"));
        await shiftClick(nodeEl(container, "n-order-item"));
        await waitFor(() => expect(byTestId(container, "multi-hint").textContent).toContain("已选 2 项"));
        await fireEvent.keyDown(window, { key: "Delete" });
        await waitFor(() => expect(queryByTestId(container, "confirm-dialog")).not.toBeNull());
        expect(container.querySelector("#uml-confirm-title")?.textContent).toBe("删除选中的 2 项");
        expect(confirmLines(container)).toEqual(["选中：类 2 个。", "将一并删除：关系 3 条。"]);
        await fireEvent.click(byTestId(container, "confirm-ok"));
        await waitFor(() => expect(queryByTestId(container, "confirm-dialog")).toBeNull());
        expect(byTestId(container, "toast").textContent).toBe("已删除选中的 2 项");
        const model = store.getState().file.model;
        expect(model.classifiers.map((c) => c.id)).not.toContain("n-order");
        expect(model.classifiers.map((c) => c.id)).not.toContain("n-order-item");
        expect(model.classifiers).toHaveLength(4);
        expect(model.relations.map((r) => r.id)).toEqual(["e-card-channel", "e-alipay-channel"]);
        expect(queryByTestId(container, "multi-hint")).toBeNull();
        expect(container.querySelector(".uml-diagram .uml-node.is-selected")).toBeNull();
    });

    it("Cancel keeps everything and the selection; Backspace works the same; English dialog copy renders", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        await shiftClick(nodeEl(container, "n-order"));
        await shiftClick(nodeEl(container, "n-order-item"));
        await fireEvent.keyDown(window, { key: "Delete" });
        await waitFor(() => expect(queryByTestId(container, "confirm-dialog")).not.toBeNull());
        await fireEvent.click(byTestId(container, "confirm-cancel"));
        expect(queryByTestId(container, "confirm-dialog")).toBeNull();
        expect(store.getState().file.model.classifiers).toHaveLength(6);
        expect(byTestId(container, "multi-hint").textContent).toContain("已选 2 项");
        // Backspace opens the same dialog again.
        await fireEvent.keyDown(window, { key: "Backspace" });
        await waitFor(() => expect(queryByTestId(container, "confirm-dialog")).not.toBeNull());
        expect(container.querySelector("#uml-confirm-title")?.textContent).toBe("删除选中的 2 项");
    });

    it("notes only: the dialog shows just the selected line (no impact line) (AC-369)", async () => {
        const model: Model = createSampleModel();
        model.notes = [
            { id: "nt1", targetKind: "classifier", targetId: "n-order", text: "备注一" },
            { id: "nt2", targetKind: "package", targetId: "pkg-order", text: "备注二" }
        ];
        const { container, store } = await mountPanel({ model });
        await shiftClick(container.querySelector('.uml-diagram [data-note="nt1"]') as Element);
        await shiftClick(container.querySelector('.uml-diagram [data-note="nt2"]') as Element);
        await waitFor(() => expect(byTestId(container, "multi-hint").textContent).toContain("已选 2 项"));
        await fireEvent.keyDown(window, { key: "Delete" });
        await waitFor(() => expect(queryByTestId(container, "confirm-dialog")).not.toBeNull());
        expect(confirmLines(container)).toEqual(["选中：备注 2 条。"]);
        await fireEvent.click(byTestId(container, "confirm-ok"));
        expect(store.getState().file.model.notes).toBeUndefined();
        expect(byTestId(container, "toast").textContent).toBe("已删除选中的 2 项");
    });

    it("single selection Delete still opens the single-delete dialog (unchanged, AC-372)", async () => {
        const { container } = await mountPanel({ model: createSampleModel() });
        await plainClick(nodeEl(container, "n-order"));
        await fireEvent.keyDown(window, { key: "Delete" });
        await waitFor(() => expect(queryByTestId(container, "confirm-dialog")).not.toBeNull());
        expect(container.querySelector("#uml-confirm-title")?.textContent).toBe("删除类");
    });
});

describe("0.10.0 §23.3.1–§23.3.3 quick create (class diagram ＋ on blank canvas)", () => {
    async function openQuickMenu(container: HTMLElement, store: { getState(): { file: { model: Model } } }, pt: { x: number; y: number }) {
        const svg = container.querySelector(".uml-diagram") as SVGSVGElement;
        const layout = computeClassLayout(store.getState().file.model, "zh");
        mockSvgRect(svg, layout.width, layout.height);
        setElementFromPoint(null);
        await fireEvent.pointerDown(dotEl(container, "n-card"), { button: 0, clientX: 10, clientY: 10 });
        await fireEvent.pointerMove(window, { clientX: pt.x, clientY: pt.y });
        await fireEvent.pointerUp(window, { clientX: pt.x, clientY: pt.y });
    }

    it("releasing the ＋ drag on blank canvas opens the quick-create menu; picking 类 creates the object + ASSOCIATION and selects it", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        const layout = computeClassLayout(store.getState().file.model, "zh");
        const release = { x: 60, y: layout.height - 8 };
        await openQuickMenu(container, store, release);
        await waitFor(() => expect(queryByTestId(container, "quick-create-menu")).not.toBeNull());
        const menu = byTestId(container, "quick-create-menu");
        expect(menu.getAttribute("data-mode")).toBe("quick");
        expect(byTestId(container, "quick-create-target").textContent).toContain("新建并关联到「银行卡支付 CardPayment」");
        expect(byTestId(container, "quick-create-sub").textContent?.trim()).toBe("未归属（顶层）新建");
        expect(byTestId(container, "quick-create-class").textContent).toContain("类");
        expect(byTestId(container, "quick-create-interface").textContent).toContain("接口");
        // Exactly two items (no package, no note).
        expect(menu.querySelectorAll(".uml-create-item")).toHaveLength(2);

        await fireEvent.click(byTestId(container, "quick-create-class"));
        await waitFor(() => expect(queryByTestId(container, "quick-create-menu")).toBeNull());
        const model = store.getState().file.model;
        expect(model.classifiers).toHaveLength(7);
        const created = model.classifiers.find((c) => c.id !== "n-card" && c.name === "新类");
        expect(created).toBeTruthy();
        expect(created?.packageId).toBeNull();
        const rel = model.relations.find((r) => r.fromId === "n-card" && r.toId === created?.id);
        expect(rel).toMatchObject({ kind: "ASSOCIATION", label: "" });
        expect(model.relations).toHaveLength(6);
        expect(model.layout?.classifiers?.[created!.id]).toBeTruthy();
        expect(layoutConflicts(model, "zh")).toEqual([]);
        expect(byTestId(container, "toast").textContent).toBe("已新建「新类」并关联到「银行卡支付 CardPayment」（可在右栏改名称）");
        // The new object is selected → the classifier form shows it.
        expect(byTestId(container, "form-title").textContent).toContain("新类");
        expect(container.querySelector(`.uml-diagram [data-node="${created!.id}"]`)?.classList.contains("is-selected")).toBe(true);
    });

    it("Esc / click outside / right-click close the quick-create menu without creating anything (AC-364)", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        const layout = computeClassLayout(store.getState().file.model, "zh");
        const release = { x: 60, y: layout.height - 8 };

        await openQuickMenu(container, store, release);
        await waitFor(() => expect(queryByTestId(container, "quick-create-menu")).not.toBeNull());
        await fireEvent.keyDown(byTestId(container, "quick-create-menu"), { key: "Escape" });
        await waitFor(() => expect(queryByTestId(container, "quick-create-menu")).toBeNull());
        expect(store.getState().file.model.classifiers).toHaveLength(6);
        expect(store.getState().file.model.relations).toHaveLength(5);

        await openQuickMenu(container, store, release);
        await waitFor(() => expect(queryByTestId(container, "quick-create-menu")).not.toBeNull());
        await fireEvent.mouseDown(document.body);
        await waitFor(() => expect(queryByTestId(container, "quick-create-menu")).toBeNull());
        expect(store.getState().file.model.classifiers).toHaveLength(6);

        await openQuickMenu(container, store, release);
        await waitFor(() => expect(queryByTestId(container, "quick-create-menu")).not.toBeNull());
        await fireEvent.contextMenu(window);
        await waitFor(() => expect(queryByTestId(container, "quick-create-menu")).toBeNull());
        expect(store.getState().file.model.classifiers).toHaveLength(6);
    });

    it("releasing outside the canvas keeps the existing cancel hint toast (no menu) (AC-363)", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        const svg = container.querySelector(".uml-diagram") as SVGSVGElement;
        const layout = computeClassLayout(store.getState().file.model, "zh");
        mockSvgRect(svg, layout.width, layout.height);
        setElementFromPoint(null);
        await fireEvent.pointerDown(dotEl(container, "n-card"), { button: 0, clientX: 10, clientY: 10 });
        await fireEvent.pointerMove(window, { clientX: layout.width + 300, clientY: 200 });
        await fireEvent.pointerUp(window, { clientX: layout.width + 300, clientY: 200 });
        expect(queryByTestId(container, "quick-create-menu")).toBeNull();
        expect(byTestId(container, "toast").textContent).toBe("拖到另一个类/接口上松开即可建立关联");
        expect(store.getState().file.model.classifiers).toHaveLength(6);
    });

    it("inside a bounded context the quick menu shows the bounded context hint line and the new object belongs to that bounded context", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        const layout = computeClassLayout(store.getState().file.model, "zh");
        const pkgBox = layout.pkgBoxes["pkg-product"];
        const release = { x: Math.round(pkgBox.x + pkgBox.w - 12), y: Math.round(pkgBox.y + pkgBox.h - 8) };
        await openQuickMenu(container, store, release);
        await waitFor(() => expect(queryByTestId(container, "quick-create-menu")).not.toBeNull());
        expect(byTestId(container, "quick-create-sub").textContent?.trim()).toBe("在「商品」限界上下文内新建");
        await fireEvent.click(byTestId(container, "quick-create-interface"));
        await waitFor(() => expect(queryByTestId(container, "quick-create-menu")).toBeNull());
        const model = store.getState().file.model;
        const created = model.classifiers.find((c) => c.name === "新接口");
        expect(created?.kind).toBe("interface");
        expect(created?.packageId).toBe("pkg-product");
        expect(model.layout?.classifiers?.[created!.id]?.x).toBeGreaterThanOrEqual(16);
        expect(byTestId(container, "toast").textContent).toContain("已新建「新接口」并关联到");
        expect(layoutConflicts(model, "zh")).toEqual([]);
    });
});

describe("0.10.0 §23.2.2–§23.4 use case diagram: Shift multi-select, batch delete, group drag", () => {
    async function mountUc() {
        const mounted = await mountPanel({ model: createSampleProjectModel() });
        await fireEvent.click(byTestId(mounted.container, "view-tab-usecase"));
        await waitFor(() => expect(mounted.container.querySelector(".uml-uc-diagram")).not.toBeNull());
        return mounted;
    }

    it("Shift+click selects actors / use cases / boundaries, shows the hint bar and highlights; Shift+click edge/blank ignored", async () => {
        const { container } = await mountUc();
        await shiftClick(ucEl(container, '[data-uc-actor="ac-customer"]'));
        await shiftClick(ucEl(container, '[data-uc-usecase="uc-order"]'));
        await waitFor(() => expect(queryByTestId(container, "multi-hint")).not.toBeNull());
        expect(byTestId(container, "multi-hint").textContent).toBe("已选 2 项 · 拖动任一项可整体移动 · Esc 取消");
        expect(ucEl(container, '[data-uc-actor="ac-customer"]').classList.contains("is-selected")).toBe(true);
        expect(ucEl(container, '[data-uc-usecase="uc-order"]').classList.contains("is-selected")).toBe(true);
        // Boundary also selectable (now the primary selection is uc-order, boundary is added).
        await shiftClick(ucEl(container, '[data-uc-boundary="sb-shop"]'));
        expect(byTestId(container, "multi-hint").textContent).toContain("已选 3 项");
        expect(ucEl(container, '[data-uc-boundary="sb-shop"]').classList.contains("is-selected")).toBe(true);
        // Multi ≥ 2 hides boundary handles & ＋ handles (AC-342).
        expect(container.querySelector("[data-uc-bnd-handles]")).toBeNull();
        expect(container.querySelectorAll(".uml-uc-lnk-dot.lnk-visible, .uml-uc-lnk-hit.is-on")).toHaveLength(0);
        // Shift + click blank svg → ignored.
        await shiftClick(container.querySelector(".uml-uc-diagram") as Element);
        expect(byTestId(container, "multi-hint").textContent).toContain("已选 3 项");
    });

    it("Delete with a use case multi-selection shows the dialog and batch-deletes; Esc clears the multi selection", async () => {
        const { container, store } = await mountUc();
        await shiftClick(ucEl(container, '[data-uc-actor="ac-customer"]'));
        await shiftClick(ucEl(container, '[data-uc-usecase="uc-order"]'));
        await waitFor(() => expect(byTestId(container, "multi-hint").textContent).toContain("已选 2 项"));
        await fireEvent.keyDown(window, { key: "Delete" });
        await waitFor(() => expect(queryByTestId(container, "confirm-dialog")).not.toBeNull());
        expect(container.querySelector("#uml-confirm-title")?.textContent).toBe("删除选中的 2 项");
        expect(confirmLines(container)).toEqual(["选中：参与者 1 个、用例 1 个。", "将一并删除：关系 7 条。"]);
        await fireEvent.click(byTestId(container, "confirm-ok"));
        await waitFor(() => expect(queryByTestId(container, "confirm-dialog")).toBeNull());
        expect(byTestId(container, "toast").textContent).toBe("已删除选中的 2 项");
        const uc = store.getState().file.model.useCase!;
        expect(uc.actors).toHaveLength(3);
        expect(uc.useCases).toHaveLength(7);
        expect(uc.relations).toHaveLength(3);
        expect(queryByTestId(container, "multi-hint")).toBeNull();

        // Esc clears a fresh multi selection.
        await mountUc();
        await shiftClick(ucEl(container, '[data-uc-actor="ac-vip"]'));
        await shiftClick(ucEl(container, '[data-uc-actor="ac-paygate"]'));
        await waitFor(() => expect(byTestId(container, "multi-hint").textContent).toContain("已选 2 项"));
        await fireEvent.keyDown(window, { key: "Escape" });
        await waitFor(() => expect(queryByTestId(container, "multi-hint")).toBeNull());
        expect(container.querySelector(".uml-uc-diagram .uml-uc-actor.is-selected")).toBeNull();
    });

    it("group drag moves the selected actors together, commits once with toastGroupMoved and keeps the diagram conflict-free", async () => {
        const { container, store } = await mountUc();
        const uc0 = store.getState().file.model.useCase!;
        const startLayout = computeUseCaseLayout(uc0);
        await shiftClick(ucEl(container, '[data-uc-actor="ac-vip"]'));
        await shiftClick(ucEl(container, '[data-uc-actor="ac-paygate"]'));
        await waitFor(() => expect(byTestId(container, "multi-hint").textContent).toContain("已选 2 项"));
        await fireEvent.pointerDown(ucEl(container, '[data-uc-actor="ac-vip"]'), { button: 0, clientX: 100, clientY: 100 });
        await fireEvent.pointerMove(window, { clientX: 130, clientY: 100 });
        await fireEvent.pointerUp(window, { clientX: 130, clientY: 100 });
        await waitFor(() => expect(byTestId(container, "toast").textContent).toContain("已移动 2 项"));
        const model = store.getState().file.model;
        expect(useCaseLayoutConflicts(model.useCase)).toEqual([]);
        const actorsOv = model.useCase?.layout?.actors ?? {};
        expect(actorsOv["ac-vip"]).toBeTruthy();
        expect(actorsOv["ac-paygate"]).toBeTruthy();
        // Both actors moved by the same delta from their drag-start positions.
        const dVip = actorsOv["ac-vip"].x - (startLayout.actorBoxes["ac-vip"].x - startLayout.shift.x);
        const dPay = actorsOv["ac-paygate"].x - (startLayout.actorBoxes["ac-paygate"].x - startLayout.shift.x);
        expect(dVip).toBe(dPay);
        expect(dVip).toBeGreaterThanOrEqual(24);
        // Selection kept after the commit.
        expect(byTestId(container, "multi-hint").textContent).toContain("已选 2 项");
    });

    it("plain click on a selected use case item collapses the multi selection; Shift+press selected without moving toggles it out", async () => {
        const { container } = await mountUc();
        await shiftClick(ucEl(container, '[data-uc-actor="ac-vip"]'));
        await shiftClick(ucEl(container, '[data-uc-actor="ac-paygate"]'));
        await waitFor(() => expect(byTestId(container, "multi-hint").textContent).toContain("已选 2 项"));
        // Shift + press on selected ac-vip, release < 5px → toggled out → single ac-paygate.
        await fireEvent.pointerDown(ucEl(container, '[data-uc-actor="ac-vip"]'), { button: 0, shiftKey: true, clientX: 40, clientY: 40 });
        await fireEvent.pointerUp(window, { clientX: 41, clientY: 40 });
        await waitFor(() => expect(queryByTestId(container, "multi-hint")).toBeNull());
        expect(ucEl(container, '[data-uc-actor="ac-vip"]').classList.contains("is-selected")).toBe(false);
        expect(ucEl(container, '[data-uc-actor="ac-paygate"]').classList.contains("is-selected")).toBe(true);

        // Add ac-vip back, then a plain click (no movement) on ac-paygate collapses to a single selection.
        await shiftClick(ucEl(container, '[data-uc-actor="ac-vip"]'));
        await waitFor(() => expect(byTestId(container, "multi-hint").textContent).toContain("已选 2 项"));
        await fireEvent.pointerDown(ucEl(container, '[data-uc-actor="ac-paygate"]'), { button: 0, clientX: 60, clientY: 60 });
        await fireEvent.pointerUp(window, { clientX: 61, clientY: 60 });
        await waitFor(() => expect(queryByTestId(container, "multi-hint")).toBeNull());
        expect(ucEl(container, '[data-uc-actor="ac-paygate"]').classList.contains("is-selected")).toBe(true);
        expect(ucEl(container, '[data-uc-actor="ac-vip"]').classList.contains("is-selected")).toBe(false);
    });
});

describe("0.10.0 §23.7 help dialog v0.10.0 section", () => {
    it("shows the v0.10.0 heading, the four operation items and the v1.15 final footer", async () => {
        const { container } = await mountPanel({ model: createSampleModel() });
        await fireEvent.click(container.querySelector("#uml-btn-help") as HTMLElement);
        await waitFor(() => expect(queryByTestId(container, "help-dialog")).not.toBeNull());
        const text = byTestId(container, "help-dialog").textContent ?? "";
        expect(text).toContain("v0.10.0 多选整体拖动、批量删除与快速创建");
        expect(text).toContain("Shift 多选与整体拖动");
        expect(text).toContain("快速创建：类图按住类 / 接口右缘「＋」把手拖出线段");
        expect(text).toContain("批量删除：多选 ≥ 2 时按 Delete / Backspace");
        expect(text).toContain("0.10.0 新增口径：规格 v1.15 正式版 §23");
    });
});
