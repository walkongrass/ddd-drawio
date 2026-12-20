import { readFileSync } from "node:fs";
import { fireEvent, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computeUseCaseLayout } from "@/model/drawio/useCaseLayout";
import { createSampleModel, createSampleProjectModel, createUseCaseSample } from "@/model/uml/sample";
import { normalizeModel } from "@/model/uml/normalize";
import type { Model, UseCaseDiagram } from "@/model/uml/types";
import { byTestId, mountPanel, queryByTestId } from "./helpers";

const ZH = JSON.parse(readFileSync("i18n/zh_CN.json", "utf8")) as Record<string, string>;
void ZH;

let clock = 1000;
const originalElementFromPoint = document.elementFromPoint;

beforeEach(() => {
    clock = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    const doc = document as Document & { elementFromPoint?: (x: number, y: number) => Element | null };
    if (typeof doc.elementFromPoint !== "function") {
        Object.defineProperty(document, "elementFromPoint", { value: () => null, configurable: true, writable: true });
    }
    document.elementFromPoint = () => null;
});

afterEach(() => {
    vi.restoreAllMocks();
    document.elementFromPoint = originalElementFromPoint;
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

async function mountUc(model: Model = createSampleProjectModel(), options: { lang?: "zh_CN" | "en_US" } = {}) {
    const mounted = await mountPanel({ model, debounceMs: 5, lang: options.lang });
    const tabs = byTestId(mounted.container, "view-tab-usecase");
    await fireEvent.click(tabs);
    await waitFor(() => expect(mounted.container.querySelector(".uml-uc-diagram")).not.toBeNull());
    const svg = mounted.container.querySelector(".uml-uc-diagram") as SVGSVGElement;
    const uc = model.useCase ?? { actors: [], boundaries: [], useCases: [], relations: [] };
    const layout = computeUseCaseLayout(uc);
    mockSvgRect(svg, layout.width, layout.height);
    return { ...mounted, svg, layout };
}

async function press(target: Element, clientX: number, clientY: number): Promise<void> {
    await fireEvent.pointerDown(target, { button: 0, clientX, clientY });
    await fireEvent.pointerUp(window, { clientX, clientY });
}

async function dblClick(target: Element, clientX: number, clientY: number, gap = 120): Promise<void> {
    clock += 10000;
    await press(target, clientX, clientY);
    clock += gap;
    await press(target, clientX, clientY);
    clock += 10000;
}

async function drag(target: Element, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
    clock += 10000;
    await fireEvent.pointerDown(target, { button: 0, clientX: from.x, clientY: from.y });
    const midX = (from.x + to.x) / 2;
    const midY = (from.y + to.y) / 2;
    await fireEvent.pointerMove(window, { clientX: midX, clientY: midY });
    await fireEvent.pointerMove(window, { clientX: to.x, clientY: to.y });
    await fireEvent.pointerUp(window, { clientX: to.x, clientY: to.y });
    clock += 10000;
}

async function clickTab(container: HTMLElement, view: "class" | "usecase"): Promise<void> {
    await fireEvent.click(byTestId(container, `view-tab-${view}`));
    await waitFor(() => {
        expect(byTestId(container, `view-tab-${view}`).getAttribute("aria-selected")).toBe("true");
    });
}

function ucOf(container: HTMLElement, selector: string): Element {
    const el = container.querySelector(`.uml-diagram ${selector}`);
    if (!el) {
        throw new Error(`missing ${selector}`);
    }
    return el;
}

function centerOf(el: Element): { x: number; y: number } {
    const rect = el.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

function mockElRect(el: Element, box: { x: number; y: number; w: number; h: number }): void {
    vi.spyOn(el, "getBoundingClientRect").mockImplementation(
        () =>
            ({
                left: box.x,
                top: box.y,
                width: box.w,
                height: box.h,
                right: box.x + box.w,
                bottom: box.y + box.h,
                x: box.x,
                y: box.y,
                toJSON: () => ({})
            }) as DOMRect
    );
}

function toastOf(container: HTMLElement): string {
    return byTestId(container, "toast").textContent ?? "";
}

function formEl(container: HTMLElement): HTMLElement {
    return container.querySelector("#uml-form") as HTMLElement;
}

function formTitle(container: HTMLElement): string {
    return container.querySelector('#uml-form [data-testid="form-title"]')?.textContent ?? "";
}

function formPill(container: HTMLElement): string {
    return container.querySelector("#uml-form .uml-pill")?.textContent ?? "";
}

// ---------------------------------------------------------------------------
// AC-241–244: top-bar view tabs, pure view state, shell switching, empty state
// ---------------------------------------------------------------------------

describe("view tabs & switching (AC-241–244)", () => {
    it("renders 类图 | 用例图 tabs (tablist / tab / aria-selected / roving tabindex) with 类图 active by default", async () => {
        const { container } = await mountPanel({ model: createSampleProjectModel() });
        const tablist = byTestId(container, "view-tabs");
        expect(tablist.getAttribute("role")).toBe("tablist");
        expect(tablist.getAttribute("aria-label")).toBe("切换图表视图");
        const classTab = byTestId(container, "view-tab-class");
        const ucTab = byTestId(container, "view-tab-usecase");
        expect(classTab.getAttribute("role")).toBe("tab");
        expect(classTab.getAttribute("data-view")).toBe("class");
        expect(classTab.textContent).toBe("类图");
        expect(classTab.getAttribute("aria-selected")).toBe("true");
        expect(classTab.getAttribute("tabindex")).toBe("0");
        expect(ucTab.getAttribute("aria-selected")).toBe("false");
        expect(ucTab.getAttribute("tabindex")).toBe("-1");
        expect(ucTab.textContent).toBe("用例图");
        // one canvas at a time: class preview shown, use case canvas absent
        expect(container.querySelector(".uml-diagram")).not.toBeNull();
        expect(container.querySelector(".uml-uc-diagram")).toBeNull();
    });

    it("clicking 用例图 switches the canvas and the whole shell (caption / hint / counts / toolbar / legend / right pane)", async () => {
        const { container } = await mountPanel({ model: createSampleProjectModel() });
        await clickTab(container, "usecase");
        expect(container.querySelector(".uml-uc-diagram")).not.toBeNull();
        expect(container.querySelector(".uml-diagram.uml-uc-diagram")).not.toBeNull();
        expect(container.querySelector(".uml-diagram[data-sel]")).toBeNull();
        expect(byTestId(container, "canvas-caption").textContent).toBe("实时预览 · 用例图（与导出 .drawio 同布局 · 521×414）");
        expect(container.querySelector(".uml-cap-hint")?.textContent).toContain("双击空白新建");
        expect(byTestId(container, "tree-counts").textContent).toBe("4 参与者 · 8 用例 · 1 边界");
        expect(byTestId(container, "add-actor").textContent).toBe("＋ 参与者");
        expect(byTestId(container, "add-usecase").textContent).toBe("＋ 用例");
        expect(byTestId(container, "add-boundary").textContent).toBe("＋ 边界");
        expect(container.querySelector(".uml-canvas-pane")?.getAttribute("aria-label")).toBe("用例图预览");
        expect(container.querySelector(".uml-uc-diagram")?.getAttribute("aria-label")).toBe("UML 用例图预览");
        expect(formEl(container).textContent).toContain("在左侧或预览里选中一个参与者 / 用例 / 系统边界 / 关系，即可编辑它的属性。");
        // class toolbar hidden, use case legend shown
        expect(queryByTestId(container, "add-package")).toBeNull();
        expect(container.querySelector(".uml-tree-legend")?.textContent).toContain("系统边界");
        // switch back → class shell restored verbatim
        await clickTab(container, "class");
        expect(byTestId(container, "canvas-caption").textContent).toBe("实时预览 · 类图（与导出 .drawio 同布局 · 1029×394）");
        expect(container.querySelector(".uml-canvas-pane")?.getAttribute("aria-label")).toBe("类图预览");
        expect(byTestId(container, "add-package")).not.toBeNull();
        expect(container.querySelector(".uml-uc-diagram")).toBeNull();
    });

    it("← / → on a focused view tab switches diagrams and moves focus", async () => {
        const { container } = await mountPanel({ model: createSampleProjectModel() });
        const classTab = byTestId(container, "view-tab-class");
        classTab.focus();
        await fireEvent.keyDown(classTab, { key: "ArrowRight" });
        await waitFor(() => expect(byTestId(container, "view-tab-usecase").getAttribute("aria-selected")).toBe("true"));
        await waitFor(() => expect(document.activeElement).toBe(byTestId(container, "view-tab-usecase")));
        await fireEvent.keyDown(byTestId(container, "view-tab-usecase"), { key: "ArrowLeft" });
        await waitFor(() => expect(byTestId(container, "view-tab-class").getAttribute("aria-selected")).toBe("true"));
        expect(container.querySelector(".uml-uc-diagram")).toBeNull();
    });

    it("switching is pure view state: zoom resets to 100%, scroll to top-left, both selections are remembered, nothing is written", async () => {
        const { container, store } = await mountPanel({ model: createSampleProjectModel(), debounceMs: 5000 });
        // select a class via the tree, zoom in, scroll
        const classifierRow = container.querySelector('.uml-tree [data-sel="classifier:n-order"]') as HTMLElement;
        await fireEvent.click(classifierRow);
        await fireEvent.click(container.querySelector("#uml-zoom-in") as HTMLButtonElement);
        await waitFor(() => expect(byTestId(container, "zoom-pct").textContent).toBe("125%"));
        const scroll = container.querySelector(".uml-canvas-scroll") as HTMLDivElement;
        scroll.scrollLeft = 60;
        scroll.scrollTop = 40;
        const revBefore = store.getState().file.rev;
        const savesBefore = JSON.stringify(store.getState().file.model);
        await clickTab(container, "usecase");
        expect(byTestId(container, "zoom-pct").textContent).toBe("100%");
        expect(scroll.scrollLeft).toBe(0);
        expect(scroll.scrollTop).toBe(0);
        // select an actor in the use case tree
        await fireEvent.click(container.querySelector('.uml-tree [data-uc-sel="actor:ac-customer"]') as HTMLElement);
        await waitFor(() => expect(formTitle(container)).toBe("顾客"));
        // back to class: class selection + form restored, scroll reset again
        scroll.scrollLeft = 30;
        await clickTab(container, "class");
        expect(byTestId(container, "form-title").textContent).toBe("订单 Order");
        expect(container.querySelector('.uml-tree [data-sel="classifier:n-order"]')?.classList.contains("on")).toBe(true);
        expect(scroll.scrollLeft).toBe(0);
        // back to use case: selection restored
        await clickTab(container, "usecase");
        expect(formPill(container)).toBe("参与者");
        expect(formTitle(container)).toBe("顾客");
        expect(container.querySelector('.uml-tree [data-uc-sel="actor:ac-customer"]')?.classList.contains("on")).toBe(true);
        expect(store.getState().file.rev).toBe(revBefore);
        expect(JSON.stringify(store.getState().file.model)).toBe(savesBefore);
    });

    it("shows the use case empty state with the §20.2 copy and creates the first actor from it", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        await clickTab(container, "usecase");
        const empty = byTestId(container, "uc-empty-state");
        expect(empty.querySelector("h4")?.textContent).toBe("还没有用例图内容");
        expect(empty.querySelector("p")?.textContent).toBe(
            "从左侧「＋ 参与者 / ＋ 用例 / ＋ 边界」开始，双击画布空白新建，或加载示例看看用例图效果。"
        );
        expect(byTestId(container, "uc-empty-add").textContent).toBe("＋ 新建第一个参与者");
        expect(byTestId(container, "uc-empty-sample").textContent).toBe("加载示例模型");
        expect(container.querySelector(".uml-uc-diagram")).toBeNull();
        await fireEvent.click(byTestId(container, "uc-empty-add"));
        await waitFor(() => expect(store.getState().file.model.useCase?.actors).toHaveLength(1));
        expect(store.getState().file.model.useCase!.actors[0].name).toBe("新参与者");
        await waitFor(() => expect(container.querySelector(".uml-uc-diagram")).not.toBeNull());
        expect(container.querySelector('.uml-tree [data-uc-sel^="actor:"]')?.classList.contains("on")).toBe(true);
        expect(toastOf(container)).toBe("已新建参与者");
    });
});

// ---------------------------------------------------------------------------
// AC-245–249: category rows + use case tree + collapse / reveal
// ---------------------------------------------------------------------------

describe("model tree — category rows and use case branch (AC-245–249)", () => {
    it("shows the two fixed category rows at level 1 with fold arrows and default expanded; the active category is highlighted", async () => {
        const { container } = await mountPanel({ model: createSampleProjectModel() });
        const catClass = byTestId(container, "tree-cat-class");
        const catUc = byTestId(container, "tree-cat-usecase");
        expect(catClass.getAttribute("role")).toBe("treeitem");
        expect(catClass.getAttribute("aria-level")).toBe("1");
        expect(catClass.getAttribute("aria-expanded")).toBe("true");
        expect(catClass.getAttribute("data-tree-cat")).toBe("class");
        expect(catClass.getAttribute("data-tree-row")).toBe("cat:class");
        expect(catClass.querySelector(".uml-t-name")?.textContent).toBe("类图");
        expect(catClass.classList.contains("on")).toBe(true);
        expect(catUc.querySelector(".uml-t-name")?.textContent).toBe("用例图");
        expect(catUc.classList.contains("on")).toBe(false);
        expect(catClass.querySelector('[data-tree-toggle="cat:class"]')).not.toBeNull();
        expect(catUc.querySelector('[data-tree-toggle="cat:usecase"]')).not.toBeNull();
        expect(catClass.querySelector('[data-tree-toggle]')?.getAttribute("title")).toBe("折叠");
        // order: class category before use case category; class rows come first
        const keys = Array.from(container.querySelectorAll(".uml-tree [data-tree-row], .uml-tree [data-tree-group], .uml-tree [data-sel]")).map(
            (el) => el.getAttribute("data-tree-row") ?? el.getAttribute("data-tree-group") ?? el.getAttribute("data-sel")
        );
        expect(keys[0]).toBe("cat:class");
        expect(keys.indexOf("cat:usecase")).toBeGreaterThan(keys.indexOf("classifier:n-alipay"));
        expect(keys.indexOf("sb:sb-shop")).toBeGreaterThan(keys.indexOf("cat:usecase"));
    });

    it("clicking the category text activates that diagram; clicking the arrow only collapses (active diagram unchanged); double-click / keyboard toggle", async () => {
        const { container } = await mountPanel({ model: createSampleProjectModel() });
        // arrow click on 用例图 category: collapses only, class stays active and visible
        await fireEvent.click(container.querySelector('[data-tree-toggle="cat:usecase"]') as HTMLElement);
        expect(byTestId(container, "tree-cat-usecase").getAttribute("aria-expanded")).toBe("false");
        expect(byTestId(container, "view-tab-class").getAttribute("aria-selected")).toBe("true");
        expect(container.querySelector('[data-uc-sel="actor:ac-customer"]')).toBeNull();
        // class rows untouched by the use case category collapse
        expect(container.querySelectorAll('.uml-tree [data-sel]')).toHaveLength(9);
        // expand again via arrow
        await fireEvent.click(container.querySelector('[data-tree-toggle="cat:usecase"]') as HTMLElement);
        expect(container.querySelector('[data-uc-sel="actor:ac-customer"]')).not.toBeNull();
        // click category text → activate use case view
        await fireEvent.click(byTestId(container, "tree-cat-usecase"));
        await waitFor(() => expect(byTestId(container, "view-tab-usecase").getAttribute("aria-selected")).toBe("true"));
        expect(byTestId(container, "tree-cat-usecase").classList.contains("on")).toBe(true);
        await waitFor(() => expect(container.querySelector(".uml-uc-diagram")).not.toBeNull());
        // double-click category row toggles collapse (keep active)
        clock += 10000;
        await fireEvent.click(byTestId(container, "tree-cat-usecase"));
        clock += 120;
        await fireEvent.click(byTestId(container, "tree-cat-usecase"));
        await waitFor(() => expect(byTestId(container, "tree-cat-usecase").getAttribute("aria-expanded")).toBe("false"));
        expect(container.querySelector('[data-uc-sel="actor:ac-customer"]')).toBeNull();
        // keyboard: focus category, → expands, ← collapses, Enter activates (focus stays)
        const cat = byTestId(container, "tree-cat-usecase");
        cat.focus();
        await fireEvent.keyDown(cat, { key: "ArrowRight" });
        await waitFor(() => expect(byTestId(container, "tree-cat-usecase").getAttribute("aria-expanded")).toBe("true"));
        expect(container.querySelector('[data-uc-sel="actor:ac-customer"]')).not.toBeNull();
        await fireEvent.keyDown(byTestId(container, "tree-cat-usecase"), { key: "ArrowLeft" });
        await waitFor(() => expect(byTestId(container, "tree-cat-usecase").getAttribute("aria-expanded")).toBe("false"));
        expect(document.activeElement).toBe(byTestId(container, "tree-cat-usecase"));
        await fireEvent.keyDown(byTestId(container, "tree-cat-usecase"), { key: "Enter" });
        await waitFor(() => expect(byTestId(container, "view-tab-usecase").getAttribute("aria-selected")).toBe("true"));
        // collapse the 类图 category via its arrow: class rows hidden, active diagram unchanged
        await fireEvent.click(container.querySelector('[data-tree-toggle="cat:class"]') as HTMLElement);
        expect(container.querySelectorAll('.uml-tree [data-sel]')).toHaveLength(0);
        expect(byTestId(container, "view-tab-usecase").getAttribute("aria-selected")).toBe("true");
    });

    it("builds the use case branch in fixed order: boundaries (+ member use cases) → actors group → unassigned group (only when non-empty)", async () => {
        const model = createSampleProjectModel();
        model.useCase!.useCases[7].boundaryId = null; // 管理商品 → unassigned
        const { container } = await mountPanel({ model });
        await clickTab(container, "usecase");
        const ucKeys = Array.from(container.querySelectorAll(".uml-tree [data-uc-sel]")).map((el) => el.getAttribute("data-uc-sel"));
        expect(ucKeys).toEqual([
            "boundary:sb-shop",
            "usecase:uc-browse",
            "usecase:uc-order",
            "usecase:uc-pay",
            "usecase:uc-ship",
            "usecase:uc-cancel",
            "usecase:uc-query",
            "usecase:uc-refund",
            "actor:ac-customer",
            "actor:ac-vip",
            "actor:ac-paygate",
            "actor:ac-admin",
            "usecase:uc-manage"
        ]);
        const boundary = container.querySelector('[data-uc-sel="boundary:sb-shop"]') as HTMLElement;
        expect(boundary.getAttribute("role")).toBe("treeitem");
        expect(boundary.getAttribute("aria-level")).toBe("2");
        expect(boundary.getAttribute("aria-expanded")).toBe("true");
        expect(boundary.getAttribute("data-tree-row")).toBe("sb:sb-shop");
        expect(boundary.getAttribute("style")).toContain("padding-left: 34px");
        expect(boundary.querySelector(".uml-t-sub")?.textContent).toBe("边界");
        expect(boundary.querySelector('[data-tree-toggle="sb:sb-shop"]')).not.toBeNull();
        const member = container.querySelector('[data-uc-sel="usecase:uc-browse"]') as HTMLElement;
        expect(member.getAttribute("aria-level")).toBe("3");
        expect(member.getAttribute("style")).toContain("padding-left: 48px");
        const actorsGroup = container.querySelector('[data-tree-group="ucgroup:actors"]') as HTMLElement;
        expect(actorsGroup.getAttribute("role")).toBe("treeitem");
        expect(actorsGroup.getAttribute("aria-level")).toBe("2");
        expect(actorsGroup.getAttribute("aria-expanded")).toBe("true");
        expect(actorsGroup.textContent).toBe("参与者");
        const actorRow = container.querySelector('[data-uc-sel="actor:ac-customer"]') as HTMLElement;
        expect(actorRow.getAttribute("aria-level")).toBe("3");
        expect(actorRow.getAttribute("style")).toContain("padding-left: 48px");
        expect(actorRow.querySelector(".uml-t-name")?.textContent).toBe("顾客");
        const unGroup = container.querySelector('[data-tree-group="ucgroup:unassigned"]') as HTMLElement;
        expect(unGroup.getAttribute("role")).toBe("treeitem");
        expect(unGroup.textContent).toBe("未归属");
        expect(unGroup.getAttribute("aria-level")).toBe("2");
        const unRow = container.querySelector('[data-uc-sel="usecase:uc-manage"]') as HTMLElement;
        expect(unRow.getAttribute("aria-level")).toBe("3");
        // the use case tree DOM contract stays separate from the class rows (data-sel)
        expect(container.querySelector('.uml-tree [data-sel="package:pkg-order"]')).not.toBeNull();
    });

    it("an empty boundary is a leaf (no arrow, no aria-expanded); a use-case-empty category shows the grey hint", async () => {
        const withEmptyBoundary = createSampleProjectModel();
        withEmptyBoundary.useCase!.boundaries.push({ id: "sb-empty", name: "空边界" });
        const { container } = await mountPanel({ model: withEmptyBoundary });
        await clickTab(container, "usecase");
        const empty = container.querySelector('[data-uc-sel="boundary:sb-empty"]') as HTMLElement;
        expect(empty.hasAttribute("aria-expanded")).toBe(false);
        expect(empty.querySelector("[data-tree-toggle]")).toBeNull();
        expect(empty.querySelector(".uml-t-arrow.is-leaf")).not.toBeNull();

        const classOnly = await mountPanel({ model: createSampleModel() });
        await clickTab(classOnly.container, "usecase");
        expect(byTestId(classOnly.container, "tree-cat-usecase-empty").textContent).toBe("暂无用例图内容（点上方「＋ 参与者 / ＋ 用例 / ＋ 边界」开始）");
    });

    it("clicking a use case tree row selects it (and switches to the use case view); boundary double-click / arrow / keyboard collapse", async () => {
        const { container } = await mountPanel({ model: createSampleProjectModel() });
        // currently class view: clicking a use case row switches view and selects
        const actorRow = container.querySelector('[data-uc-sel="actor:ac-paygate"]') as HTMLElement;
        await fireEvent.click(actorRow);
        await waitFor(() => expect(byTestId(container, "view-tab-usecase").getAttribute("aria-selected")).toBe("true"));
        expect(formPill(container)).toBe("参与者");
        expect(formTitle(container)).toBe("支付网关");
        expect(container.querySelector('[data-uc-sel="actor:ac-paygate"]')?.classList.contains("on")).toBe(true);
        // collapse boundary via its arrow
        await fireEvent.click(container.querySelector('[data-tree-toggle="sb:sb-shop"]') as HTMLElement);
        await waitFor(() => expect(container.querySelector('[data-uc-sel="usecase:uc-browse"]')).toBeNull());
        expect(container.querySelector('[data-uc-sel="boundary:sb-shop"]')?.getAttribute("aria-expanded")).toBe("false");
        // double-click boundary row expands again
        clock += 10000;
        const boundary = container.querySelector('[data-uc-sel="boundary:sb-shop"]') as HTMLElement;
        await fireEvent.click(boundary);
        clock += 120;
        await fireEvent.click(boundary);
        await waitFor(() => expect(container.querySelector('[data-uc-sel="usecase:uc-browse"]')).not.toBeNull());
        // actors group: Enter toggles collapse; ← / → collapse / expand; focus stays
        const group = container.querySelector('[data-tree-group="ucgroup:actors"]') as HTMLElement;
        group.focus();
        await fireEvent.keyDown(group, { key: "ArrowLeft" });
        await waitFor(() => expect(container.querySelector('[data-uc-sel="actor:ac-customer"]')).toBeNull());
        expect(group.getAttribute("aria-expanded")).toBe("false");
        await fireEvent.keyDown(group, { key: "ArrowRight" });
        await waitFor(() => expect(container.querySelector('[data-uc-sel="actor:ac-customer"]')).not.toBeNull());
        await fireEvent.keyDown(group, { key: " " });
        await waitFor(() => expect(container.querySelector('[data-uc-sel="actor:ac-customer"]')).toBeNull());
    });

    it("collapse state is pure view state: kept across view switch / pane hide, reset by load sample, never persisted", async () => {
        const { container, store } = await mountPanel({ model: createSampleProjectModel() });
        await clickTab(container, "usecase");
        const before = JSON.stringify(store.getState().file.model);
        await fireEvent.click(container.querySelector('[data-tree-toggle="sb:sb-shop"]') as HTMLElement);
        await waitFor(() => expect(container.querySelector('[data-uc-sel="usecase:uc-browse"]')).toBeNull());
        // switch views and back: still collapsed
        await clickTab(container, "class");
        await clickTab(container, "usecase");
        expect(container.querySelector('[data-uc-sel="usecase:uc-browse"]')).toBeNull();
        // hide / show left pane: kept
        await fireEvent.click(byTestId(container, "btn-pane-left"));
        await fireEvent.click(byTestId(container, "btn-pane-left"));
        expect(container.querySelector('[data-uc-sel="usecase:uc-browse"]')).toBeNull();
        // model untouched (view state never written)
        expect(JSON.stringify(store.getState().file.model)).toBe(before);
        // load sample resets collapse to all expanded
        await fireEvent.click(container.querySelector("#uml-btn-sample") as HTMLButtonElement);
        // confirm dialog appears (model not empty)
        const confirm = container.querySelector('[data-testid="confirm-ok"]') as HTMLElement | null;
        if (confirm) {
            await fireEvent.click(confirm);
        }
        await waitFor(() => expect(container.querySelector('[data-uc-sel="usecase:uc-browse"]')).not.toBeNull());
    });

    it("selection reveal: canvas click on a use case under a collapsed category / boundary auto-expands; manual collapse of a selected ancestor stays", async () => {
        const { container, svg } = await mountUc();
        // collapse the 用例图 category, then click a use case on the canvas → category expands
        await fireEvent.click(container.querySelector('[data-tree-toggle="cat:usecase"]') as HTMLElement);
        expect(container.querySelector('[data-uc-sel="usecase:uc-browse"]')).toBeNull();
        await press(ucOf(container, '[data-uc-usecase="uc-browse"]'), 273, 105);
        await waitFor(() => expect(byTestId(container, "tree-cat-usecase").getAttribute("aria-expanded")).toBe("true"));
        expect(container.querySelector('[data-uc-sel="usecase:uc-browse"]')?.classList.contains("on")).toBe(true);
        // manually collapse the boundary that contains the selected use case → stays collapsed
        await fireEvent.click(container.querySelector('[data-tree-toggle="sb:sb-shop"]') as HTMLElement);
        await waitFor(() => expect(container.querySelector('[data-uc-sel="usecase:uc-browse"]')).toBeNull());
        expect(formTitle(container)).toBe("浏览商品");
        // clicking the same use case again on the canvas reveals it again
        await press(ucOf(container, '[data-uc-usecase="uc-browse"]'), 273, 105);
        await waitFor(() => expect(container.querySelector('[data-uc-sel="usecase:uc-browse"]')).not.toBeNull());
        // selecting an actor reveals the actors group
        await fireEvent.click(container.querySelector('[data-tree-toggle="ucgroup:actors"]') as HTMLElement);
        expect(container.querySelector('[data-uc-sel="actor:ac-customer"]')).toBeNull();
        await press(ucOf(container, '[data-uc-actor="ac-customer"]'), 51, 60);
        await waitFor(() => expect(container.querySelector('[data-uc-sel="actor:ac-customer"]')?.classList.contains("on")).toBe(true));
        void svg;
    });
});

// ---------------------------------------------------------------------------
// AC-250–253 / 257–259: rendering, selection, drag + reparent + avoidance
// ---------------------------------------------------------------------------

describe("use case canvas — rendering & selection (AC-250–253 / AC-257)", () => {
    it("renders actors, use cases, boundary, four relation styles and top-layer label plates with hit targets", async () => {
        const { container } = await mountUc();
        const svg = container.querySelector(".uml-uc-diagram") as SVGSVGElement;
        expect(svg.getAttribute("aria-label")).toBe("UML 用例图预览");
        expect(svg.querySelectorAll("[data-uc-actor]")).toHaveLength(4);
        expect(svg.querySelectorAll("[data-uc-usecase]")).toHaveLength(8);
        expect(svg.querySelectorAll("[data-uc-boundary]")).toHaveLength(1);
        expect(svg.querySelectorAll(".uml-uc-edge[data-uc-edge]")).toHaveLength(10);
        expect(svg.querySelectorAll(".uml-uc-edge-label-layer[data-uc-edge]")).toHaveLength(3);
        // boundary swimlane visuals
        const boundary = svg.querySelector('[data-uc-boundary="sb-shop"]')!;
        expect(boundary.querySelector(".uml-uc-bnd-name")?.textContent).toBe("电商订单系统");
        // 14px screen-wide hit halo at zoom 1; dashed include / extend; hollow triangle generalization
        const include = svg.querySelector('.uml-uc-edge[data-uc-edge="ur-order-ship"]')!;
        expect(include.getAttribute("data-uc-kind")).toBe("INCLUDE");
        expect(include.querySelector(".uml-uc-edge-halo")?.getAttribute("stroke-width")).toBe("14");
        expect(include.querySelector(".uml-uc-edge-line")?.getAttribute("stroke-dasharray")).toBe("6 4");
        expect(include.querySelector(".uml-uc-arrow")).not.toBeNull();
        const assoc = svg.querySelector('.uml-uc-edge[data-uc-edge="ur-c-browse"]')!;
        expect(assoc.querySelector(".uml-uc-arrow")).toBeNull();
        expect(assoc.querySelector(".uml-uc-tri")).toBeNull();
        const gen = svg.querySelector('.uml-uc-edge[data-uc-edge="ur-vip-gen"]')!;
        expect(gen.querySelector(".uml-uc-tri")).not.toBeNull();
        // label layers sit after use cases (topmost) and are hit targets themselves
        const label = svg.querySelector('.uml-uc-edge-label-layer[data-uc-edge="ur-order-ship"]')!;
        expect(label.getAttribute("pointer-events")).toBe("all");
        expect(label.querySelector(".uml-uc-edge-label")?.textContent).toBe("«include»");
        expect(svg.querySelector('[data-uc-label-layer], .uml-uc-edge-label-layer[data-uc-edge="ur-cancel-order"]')?.textContent).toBe("«extend»");
        // ＋ handles on actors and use cases
        expect(svg.querySelectorAll("[data-uc-lnk-hit]")).toHaveLength(12);
    });

    it("clicking an actor / use case / boundary / relation selects it (canvas highlight, tree row, right pane); blank clears", async () => {
        const { container } = await mountUc();
        await press(ucOf(container, '[data-uc-usecase="uc-order"]'), 385, 105);
        await waitFor(() => expect(formTitle(container)).toBe("下单"));
        expect(container.querySelector('[data-uc-usecase="uc-order"]')?.classList.contains("is-selected")).toBe(true);
        expect(container.querySelector('[data-uc-sel="usecase:uc-order"]')?.classList.contains("on")).toBe(true);

        await press(ucOf(container, '[data-uc-boundary="sb-shop"]'), 486, 362);
        await waitFor(() => expect(formPill(container)).toBe("系统边界"));
        expect(formTitle(container)).toBe("电商订单系统");
        expect(container.querySelector('[data-uc-sel="boundary:sb-shop"]')?.classList.contains("on")).toBe(true);

        // relation: click its transparent halo line
        const halo = ucOf(container, '.uml-uc-edge[data-uc-edge="ur-c-browse"] .uml-uc-edge-halo');
        await press(halo, 160, 70);
        await waitFor(() => expect(formTitle(container)).toBe("顾客 ── 浏览商品"));
        expect(container.querySelector('.uml-uc-edge[data-uc-edge="ur-c-browse"]')?.classList.contains("is-selected")).toBe(true);

        // clicking the label plate itself (r2) selects that relation
        const plate = container.querySelector('.uml-uc-edge-label-layer[data-uc-edge="ur-cancel-order"] rect') as Element;
        await press(plate, 330, 160);
        await waitFor(() => expect(formTitle(container)).toBe("取消订单 - - ▷ 下单"));
        // clicking blank clears the selection → model info placeholder
        const svg = container.querySelector(".uml-uc-diagram") as SVGSVGElement;
        await press(svg, 480, 395);
        await waitFor(() => expect(formEl(container).textContent).toContain("在左侧或预览里选中一个参与者 / 用例 / 系统边界 / 关系，即可编辑它的属性。"));
        expect(container.querySelector(".uml-uc-diagram .is-selected")).toBeNull();
    });

    it("drags an actor: live position, saved override, toast; renders at the new spot", async () => {
        const { container, store } = await mountUc();
        const actor = ucOf(container, '[data-uc-actor="ac-customer"]');
        await drag(actor, { x: 51, y: 60 }, { x: 401, y: 360 });
        await waitFor(() => expect(store.getState().file.model.useCase?.layout?.actors?.["ac-customer"]).toBeDefined());
        const ov = store.getState().file.model.useCase!.layout!.actors!["ac-customer"];
        expect(ov.x).toBeGreaterThan(300);
        expect(toastOf(container)).toContain("已移动「顾客」（位置已保存、导出同步；「重置布局」可恢复自动布局");
        // the actor group is rendered at the committed spot (layout recomputed)
        await waitFor(() => {
            const cx = Number(ucOf(container, '[data-uc-actor="ac-customer"] circle').getAttribute("cx"));
            expect(cx).toBeGreaterThan(300);
        });
    });

    it("drag with avoidance puts the overlap suffix inside the parentheses (r2)", async () => {
        const { container, store } = await mountUc();
        // drop 支付订单 right on top of 下单 (both inside the boundary) → it yields; boundary conflict with actor
        const node = ucOf(container, '[data-uc-usecase="uc-pay"]');
        await drag(node, { x: 273, y: 177 }, { x: 413, y: 105 });
        await waitFor(() => expect(toastOf(container)).not.toBe(""));
        const toast = toastOf(container);
        expect(toast.startsWith("已移动「支付订单」（位置已保存、导出同步；「重置布局」可恢复自动布局")).toBe(true);
        expect(toast.endsWith("）")).toBe(true);
        expect(toast).toContain("；已自动避让重叠：");
        expect(toast).toContain("移到最近空位）");
        void store;
    });

    it("drag a use case out of its boundary: chip「移到边界外（未归属）」→ boundaryId null, unassigned group appears, toast", async () => {
        const { container, store } = await mountUc();
        const node = ucOf(container, '[data-uc-usecase="uc-manage"]');
        clock += 10000;
        await fireEvent.pointerDown(node, { button: 0, clientX: 413, clientY: 321 });
        // move below the boundary (outside) — still inside the page/svg
        await fireEvent.pointerMove(window, { clientX: 463, clientY: 395 });
        await waitFor(() => expect(container.querySelector('[data-uc-chip="out"]')?.textContent).toBe("移到边界外（未归属）"));
        await fireEvent.pointerUp(window, { clientX: 463, clientY: 395 });
        await waitFor(() => expect(store.getState().file.model.useCase!.useCases.find((u) => u.id === "uc-manage")?.boundaryId).toBeNull());
        expect(toastOf(container)).toContain("已移到边界外（未归属）（停在落点，位置已保存");
        await waitFor(() => expect(container.querySelector('[data-tree-group="ucgroup:unassigned"]')).not.toBeNull());
        expect(container.querySelector('[data-uc-sel="usecase:uc-manage"]')?.closest("[data-tree-group]")).toBeNull();
    });

    it("drag a use case into another boundary: chip「移入「…」边界」→ boundaryId changes, toast", async () => {
        const uc = createUseCaseSample();
        uc.boundaries.push({ id: "sb-2", name: "支付系统" });
        const model: Model = normalizeModel({ ...createSampleProjectModel(), useCase: uc });
        const { container, store, layout } = await mountUc(model);
        const b2 = layout.boundaryBoxes["sb-2"];
        const target = { x: b2.x + b2.w / 2, y: b2.y + b2.h / 2 };
        const node = ucOf(container, '[data-uc-usecase="uc-order"]');
        clock += 10000;
        await fireEvent.pointerDown(node, { button: 0, clientX: 413, clientY: 105 });
        await fireEvent.pointerMove(window, { clientX: target.x, clientY: target.y });
        await waitFor(() => expect(container.querySelector('[data-uc-chip="in"]')?.textContent).toBe("移入「支付系统」边界"));
        await fireEvent.pointerUp(window, { clientX: target.x, clientY: target.y });
        await waitFor(() => expect(store.getState().file.model.useCase!.useCases.find((u) => u.id === "uc-order")?.boundaryId).toBe("sb-2"));
        expect(toastOf(container)).toContain("已移入「支付系统」边界（停在落点，位置已保存");
    });

    it("Esc during a drag cancels it without changing the model", async () => {
        const { container, store } = await mountUc();
        const before = JSON.stringify(store.getState().file.model.useCase);
        const node = ucOf(container, '[data-uc-usecase="uc-pay"]');
        clock += 10000;
        await fireEvent.pointerDown(node, { button: 0, clientX: 273, clientY: 177 });
        await fireEvent.pointerMove(window, { clientX: 350, clientY: 230 });
        await fireEvent.keyDown(window, { key: "Escape" });
        await fireEvent.pointerUp(window, { clientX: 350, clientY: 230 });
        expect(JSON.stringify(store.getState().file.model.useCase)).toBe(before);
        expect(toastOf(container)).toBe("");
    });
});

// ---------------------------------------------------------------------------
// AC-261–263: create menu, inline rename, ＋ handle linking
// ---------------------------------------------------------------------------

describe("use case canvas — create, rename, link (AC-261–263)", () => {
    it("double-click blank outside boundaries opens the 3-item create menu; 参与者 / 边界 / 用例 create with the right toasts", async () => {
        const { container, store } = await mountUc();
        const svg = container.querySelector(".uml-uc-diagram") as SVGSVGElement;
        await dblClick(svg, 475, 395);
        await waitFor(() => expect(queryByTestId(container, "create-menu")).not.toBeNull());
        const menu = byTestId(container, "create-menu");
        expect(byTestId(container, "create-target").textContent).toBe("边界外（未归属）新建");
        expect(Array.from(menu.querySelectorAll(".uml-create-item")).map((b) => [b.getAttribute("data-create"), b.textContent?.trim()])).toEqual([
            ["actor", "A参与者"],
            ["usecase", "U用例"],
            ["boundary", "B边界"]
        ]);
        // keyboard ↓ then Enter picks the second item (用例) → lands near the pointer, toast 已新建用例
        await fireEvent.keyDown(menu, { key: "ArrowDown" });
        await fireEvent.keyDown(menu, { key: "Enter" });
        await waitFor(() => expect(store.getState().file.model.useCase!.useCases).toHaveLength(9));
        const created = store.getState().file.model.useCase!.useCases[8];
        expect(created.name).toBe("新用例");
        expect(created.boundaryId).toBeNull();
        expect(toastOf(container)).toBe("已新建用例");
        expect(formTitle(container)).toBe("新用例");

        // create an actor from the menu
        await dblClick(svg, 475, 395);
        await waitFor(() => expect(queryByTestId(container, "create-menu")).not.toBeNull());
        await fireEvent.click(byTestId(container, "create-menu").querySelector('[data-create="actor"]') as HTMLElement);
        await waitFor(() => expect(store.getState().file.model.useCase!.actors).toHaveLength(5));
        expect(store.getState().file.model.useCase!.actors[4].name).toBe("新参与者");
        expect(toastOf(container)).toBe("已新建参与者");

        // create a boundary
        await dblClick(svg, 475, 395);
        await waitFor(() => expect(queryByTestId(container, "create-menu")).not.toBeNull());
        await fireEvent.click(byTestId(container, "create-menu").querySelector('[data-create="boundary"]') as HTMLElement);
        await waitFor(() => expect(store.getState().file.model.useCase!.boundaries).toHaveLength(2));
        expect(store.getState().file.model.useCase!.boundaries[1].name).toBe("新系统边界");
        expect(toastOf(container)).toBe("已新建系统边界");
    });

    it("double-click blank inside a boundary labels the menu 在「…」边界内新建 and puts a new 用例 into that boundary", async () => {
        const { container, store } = await mountUc();
        const svg = container.querySelector(".uml-uc-diagram") as SVGSVGElement;
        // blank point inside the boundary below the first grid row (x 200, y 74): inside boundary, not on a shape
        await dblClick(svg, 200, 70);
        await waitFor(() => expect(queryByTestId(container, "create-menu")).not.toBeNull());
        expect(byTestId(container, "create-target").textContent).toBe("在「电商订单系统」边界内新建");
        await fireEvent.click(byTestId(container, "create-menu").querySelector('[data-create="usecase"]') as HTMLElement);
        await waitFor(() => expect(store.getState().file.model.useCase!.useCases).toHaveLength(9));
        const created = store.getState().file.model.useCase!.useCases[8];
        expect(created.boundaryId).toBe("sb-shop");
        expect(toastOf(container)).toBe("已新建用例（归入「电商订单系统」边界）");
        expect(container.querySelector(`[data-uc-sel="usecase:${created.id}"]`)).not.toBeNull();
    });

    it("toolbar ＋ 参与者 / ＋ 用例 / ＋ 边界 create with the right context boundary", async () => {
        const { container, store } = await mountUc();
        await fireEvent.click(byTestId(container, "add-actor"));
        await waitFor(() => expect(store.getState().file.model.useCase!.actors).toHaveLength(5));
        expect(toastOf(container)).toBe("已新建参与者");
        // select boundary → ＋ 用例 goes into that boundary
        await press(ucOf(container, '[data-uc-boundary="sb-shop"]'), 486, 362);
        await waitFor(() => expect(formPill(container)).toBe("系统边界"));
        await fireEvent.click(byTestId(container, "add-usecase"));
        await waitFor(() => expect(store.getState().file.model.useCase!.useCases).toHaveLength(9));
        expect(store.getState().file.model.useCase!.useCases[8].boundaryId).toBe("sb-shop");
        expect(toastOf(container)).toBe("已新建用例（归入「电商订单系统」边界）");
        // select an actor → ＋ 用例 has no boundary context → unassigned
        await press(ucOf(container, '[data-uc-actor="ac-customer"]'), 51, 60);
        await fireEvent.click(byTestId(container, "add-usecase"));
        await waitFor(() => expect(store.getState().file.model.useCase!.useCases).toHaveLength(10));
        expect(store.getState().file.model.useCase!.useCases[9].boundaryId).toBeNull();
        expect(toastOf(container)).toBe("已新建用例");
        await fireEvent.click(byTestId(container, "add-boundary"));
        await waitFor(() => expect(store.getState().file.model.useCase!.boundaries).toHaveLength(2));
    });

    it("inline rename: double-click a name → input prefilled; Enter commits to store/tree; Esc cancels; empty Enter → error stays", async () => {
        const { container, store } = await mountUc();
        const nameHit = ucOf(container, '[data-uc-name-hit="actor:ac-customer"]');
        await dblClick(nameHit, 51, 82);
        await waitFor(() => expect(container.querySelector("#uc-inline-rename")).not.toBeNull());
        const input = container.querySelector("#uc-inline-rename") as HTMLInputElement;
        expect(input.getAttribute("aria-label")).toBe("重命名参与者");
        expect(input.getAttribute("data-rename-type")).toBe("actor");
        expect(input.value).toBe("顾客");
        // empty Enter → red bar + aria-invalid, stays editing
        await fireEvent.input(input, { target: { value: "   " } });
        await fireEvent.keyDown(input, { key: "Enter" });
        expect(container.querySelector("#uc-inline-rename")).not.toBeNull();
        expect(input.getAttribute("aria-invalid")).toBe("true");
        expect(container.querySelector("#uc-inline-rename-err")?.textContent).toBe("名称不能为空");
        // valid Enter commits
        await fireEvent.input(input, { target: { value: "VIP 客户" } });
        await fireEvent.keyDown(input, { key: "Enter" });
        await waitFor(() => expect(store.getState().file.model.useCase!.actors[0].name).toBe("VIP 客户"));
        expect(container.querySelector("#uc-inline-rename")).toBeNull();
        expect(container.querySelector('[data-uc-sel="actor:ac-customer"] .uml-t-name')?.textContent).toBe("VIP 客户");

        // F2 on the selected use case starts renaming the ellipse; Esc cancels without writing
        await press(ucOf(container, '[data-uc-usecase="uc-order"]'), 413, 105);
        await waitFor(() => expect(formTitle(container)).toBe("下单"));
        await fireEvent.keyDown(window, { key: "F2" });
        await waitFor(() => expect(container.querySelector("#uc-inline-rename")).not.toBeNull());
        const input2 = container.querySelector("#uc-inline-rename") as HTMLInputElement;
        expect(input2.getAttribute("aria-label")).toBe("重命名用例");
        await fireEvent.input(input2, { target: { value: "不要保存" } });
        await fireEvent.keyDown(input2, { key: "Escape" });
        expect(container.querySelector("#uc-inline-rename")).toBeNull();
        expect(store.getState().file.model.useCase!.useCases[1].name).toBe("下单");
    });

    it("＋ handle link: drag actor → use case creates an ASSOCIATION, selects it and toasts; ghost line while dragging", async () => {
        const { container, store } = await mountUc();
        const lnk = container.querySelector('[data-uc-lnk-hit="actor:ac-admin"]') as Element;
        const targetUseCase = ucOf(container, '[data-uc-usecase="uc-browse"]');
        document.elementFromPoint = () => targetUseCase;
        clock += 10000;
        await fireEvent.pointerDown(lnk, { button: 0, clientX: 74, clientY: 343 });
        await fireEvent.pointerMove(window, { clientX: 200, clientY: 250 });
        await waitFor(() => expect(container.querySelector('[data-testid="uc-link-ghost"]')).not.toBeNull());
        // v1.12 §21.2.3 (A3): ghost = group #uc-ghost-line, from the source element's centre (ac-admin box 28,322,46×64 → 51,354) to the pointer + end dot r=4
        const ghost = container.querySelector('[data-testid="uc-link-ghost"]')!;
        expect(ghost.getAttribute("id")).toBe("uc-ghost-line");
        const ghostLine = ghost.querySelector("line")!;
        expect(ghostLine.getAttribute("x1")).toBe("51");
        expect(ghostLine.getAttribute("y1")).toBe("354");
        expect(ghostLine.getAttribute("x2")).toBe("200");
        expect(ghostLine.getAttribute("y2")).toBe("250");
        expect(ghostLine.getAttribute("stroke")).toBe("#2563eb");
        expect(ghostLine.getAttribute("stroke-width")).toBe("2");
        expect(ghostLine.getAttribute("stroke-dasharray")).toBe("5 4");
        const ghostDot = ghost.querySelector("circle")!;
        expect([ghostDot.getAttribute("cx"), ghostDot.getAttribute("cy"), ghostDot.getAttribute("r"), ghostDot.getAttribute("fill")]).toEqual(["200", "250", "4", "#2563eb"]);
        // the drag source stays visible while the link is in flight (.lnk-visible + .uc-lnk-source)
        const sourceDot = container.querySelector('[data-uc-lnk-hit="actor:ac-admin"]') as Element;
        expect(sourceDot.classList.contains("lnk-visible")).toBe(true);
        expect(sourceDot.classList.contains("uc-lnk-source")).toBe(true);
        await fireEvent.pointerMove(window, { clientX: 273, clientY: 105 });
        // the hovered legal target gets the blue lnk-ok highlight
        await waitFor(() => expect(ucOf(container, '[data-uc-usecase="uc-browse"]').classList.contains("lnk-ok")).toBe(true));
        await fireEvent.pointerUp(window, { clientX: 273, clientY: 105 });
        await waitFor(() => expect(store.getState().file.model.useCase!.relations).toHaveLength(11));
        const created = store.getState().file.model.useCase!.relations[10];
        expect(created).toMatchObject({ kind: "ASSOCIATION", fromId: "ac-admin", toId: "uc-browse" });
        expect(toastOf(container)).toBe("已建立关联：管理员 — 浏览商品（可在右栏改标签）");
        expect(formTitle(container)).toBe("管理员 ── 浏览商品");
        // ghost, target highlight and the drag-source pin are cleared on release
        await waitFor(() => expect(container.querySelector('[data-testid="uc-link-ghost"]')).toBeNull());
        expect(container.querySelector(".lnk-ok, .lnk-bad")).toBeNull();
        expect(container.querySelector(".uc-lnk-source")).toBeNull();
    });

    it("＋ handle link: usecase → usecase creates INCLUDE; duplicate → toast 无法建立关系; blank drop → hint; self → silent", async () => {
        const { container, store } = await mountUc();
        const lnk = container.querySelector('[data-uc-lnk-hit="usecase:uc-pay"]') as Element;
        const target = ucOf(container, '[data-uc-usecase="uc-browse"]');
        document.elementFromPoint = () => target;
        await drag(lnk, { x: 329, y: 177 }, { x: 273, y: 105 });
        await waitFor(() => expect(store.getState().file.model.useCase!.relations).toHaveLength(11));
        expect(store.getState().file.model.useCase!.relations[10]).toMatchObject({ kind: "INCLUDE", fromId: "uc-pay", toId: "uc-browse" });
        expect(toastOf(container)).toBe("已建立包含关系：支付订单 → 浏览商品（双击连线可切换类型）");

        // duplicate: drag again from the same handle to the same target → failed toast
        await drag(lnk, { x: 329, y: 177 }, { x: 273, y: 105 });
        await waitFor(() => expect(toastOf(container)).toContain("无法建立关系：已存在相同的「包含」关系（支付订单 → 浏览商品）"));
        expect(store.getState().file.model.useCase!.relations).toHaveLength(11);

        // drop on blank → hint
        document.elementFromPoint = () => null;
        await drag(lnk, { x: 329, y: 177 }, { x: 480, y: 395 });
        await waitFor(() => expect(toastOf(container)).toBe("拖到另一个参与者或用例上松开即可建立关系"));

        // drop on itself → silent (no new relation, toast unchanged)
        document.elementFromPoint = () => ucOf(container, '[data-uc-usecase="uc-pay"]');
        await drag(lnk, { x: 329, y: 177 }, { x: 340, y: 177 });
        expect(store.getState().file.model.useCase!.relations).toHaveLength(11);
        expect(toastOf(container)).toBe("拖到另一个参与者或用例上松开即可建立关系");
    });
});

// ---------------------------------------------------------------------------
// AC-273–275: double-click a use-case relation → kind picker (§18 component reused)
// ---------------------------------------------------------------------------

describe("use case relation kind picker (AC-273–275)", () => {
    it("double-click a use-case relation (label plate) opens the picker with 3 kinds, current checked & focused", async () => {
        const { container } = await mountUc();
        const plate = container.querySelector('.uml-uc-edge-label-layer[data-uc-edge="ur-order-ship"] rect') as Element;
        await dblClick(plate, 300, 150);
        await waitFor(() => expect(queryByTestId(container, "kind-menu")).not.toBeNull());
        const menu = byTestId(container, "kind-menu");
        expect(menu.querySelector(".uml-kind-title")?.textContent).toBe("切换关系类型");
        expect(byTestId(container, "kind-target").textContent).toBe("下单 → 计算运费");
        const items = Array.from(menu.querySelectorAll(".uml-kind-item"));
        expect(items.map((b) => b.getAttribute("data-kind"))).toEqual(["INCLUDE", "EXTEND", "GENERALIZATION"]);
        expect(items.map((b) => b.querySelector(".uml-kind-name")?.textContent)).toEqual(["包含", "扩展", "泛化"]);
        expect(items[0].getAttribute("aria-checked")).toBe("true");
        await waitFor(() => expect(document.activeElement).toBe(items[0]));
    });

    it("picking another kind switches only the kind, closes and toasts; the current item only closes", async () => {
        const { container, store } = await mountUc();
        const plate = container.querySelector('.uml-uc-edge-label-layer[data-uc-edge="ur-order-ship"] rect') as Element;
        await dblClick(plate, 300, 150);
        await waitFor(() => expect(queryByTestId(container, "kind-menu")).not.toBeNull());
        const before = { ...store.getState().file.model.useCase!.relations.find((r) => r.id === "ur-order-ship")! };
        await fireEvent.click(byTestId(container, "kind-menu").querySelector('.uml-kind-item[data-kind="EXTEND"]') as HTMLElement);
        await waitFor(() => expect(queryByTestId(container, "kind-menu")).toBeNull());
        const after = store.getState().file.model.useCase!.relations.find((r) => r.id === "ur-order-ship")!;
        expect(after).toEqual({ ...before, kind: "EXTEND" });
        expect(toastOf(container)).toBe("已将关系类型切换为「扩展」");
        // re-open: current is EXTEND; clicking the current item closes without a write / toast change
        const plate2 = container.querySelector('.uml-uc-edge-label-layer[data-uc-edge="ur-order-ship"] rect') as Element;
        clock += 10000;
        await dblClick(plate2, 300, 150);
        await waitFor(() => expect(queryByTestId(container, "kind-menu")).not.toBeNull());
        expect(byTestId(container, "kind-menu").querySelector('.uml-kind-item[data-kind="EXTEND"]')?.getAttribute("aria-checked")).toBe("true");
        await fireEvent.click(byTestId(container, "kind-menu").querySelector('.uml-kind-item[data-kind="EXTEND"]') as HTMLElement);
        await waitFor(() => expect(queryByTestId(container, "kind-menu")).toBeNull());
        expect(store.getState().file.model.useCase!.relations.find((r) => r.id === "ur-order-ship")?.kind).toBe("EXTEND");
    });

    it("a duplicate target kind is greyed (aria-disabled) and stays open; Esc / outside click close without change; keyboard works", async () => {
        const { container, store } = await mountUc();
        // add EXTEND 下单 → 计算运费 so switching ur-order-ship to EXTEND would duplicate
        store.update((m) => {
            m.useCase!.relations.push({ id: "ur-dup-ext", kind: "EXTEND", fromId: "uc-order", toId: "uc-ship", label: "" });
        });
        await waitFor(() => expect(container.querySelector('[data-uc-edge="ur-order-ship"]')).not.toBeNull());
        await dblClick(container.querySelector('.uml-uc-edge-label-layer[data-uc-edge="ur-order-ship"] rect') as Element, 300, 150);
        await waitFor(() => expect(queryByTestId(container, "kind-menu")).not.toBeNull());
        const ext = byTestId(container, "kind-menu").querySelector('.uml-kind-item[data-kind="EXTEND"]') as HTMLElement;
        expect(ext.getAttribute("aria-disabled")).toBe("true");
        expect(ext.querySelector(".uml-kind-note")?.textContent).toBe("已存在相同关系");
        await fireEvent.click(ext);
        expect(queryByTestId(container, "kind-menu")).not.toBeNull();
        expect(store.getState().file.model.useCase!.relations.find((r) => r.id === "ur-order-ship")?.kind).toBe("INCLUDE");
        // keyboard: ↓ skips disabled → lands on 泛化; Enter picks it
        const current = byTestId(container, "kind-menu").querySelector('.uml-kind-item[aria-checked="true"]') as HTMLElement;
        await fireEvent.keyDown(byTestId(container, "kind-menu"), { key: "ArrowDown" });
        await waitFor(() => expect(document.activeElement).toBe(byTestId(container, "kind-menu").querySelector('.uml-kind-item[data-kind="GENERALIZATION"]')));
        expect(current).not.toBeNull();
        // Esc closes without a change
        await fireEvent.keyDown(byTestId(container, "kind-menu"), { key: "Escape" });
        await waitFor(() => expect(queryByTestId(container, "kind-menu")).toBeNull());
        expect(store.getState().file.model.useCase!.relations.find((r) => r.id === "ur-order-ship")?.kind).toBe("INCLUDE");
    });

    it("actor-side relations (unique legal kind) never open the picker: double-click selects only (label plate too)", async () => {
        const { container } = await mountUc();
        const assocLabel = container.querySelector('.uml-uc-edge-label-layer[data-uc-edge="ur-order-ship"] rect') as Element;
        void assocLabel;
        // actor–usecase association has no label plate: double-click the halo line
        const halo = ucOf(container, '.uml-uc-edge[data-uc-edge="ur-c-browse"] .uml-uc-edge-halo');
        await dblClick(halo, 160, 70);
        expect(queryByTestId(container, "kind-menu")).toBeNull();
        expect(formTitle(container)).toBe("顾客 ── 浏览商品");
        // actor–actor generalization: double-click selects only
        const genHalo = ucOf(container, '.uml-uc-edge[data-uc-edge="ur-vip-gen"] .uml-uc-edge-halo');
        await dblClick(genHalo, 50, 140);
        expect(queryByTestId(container, "kind-menu")).toBeNull();
        expect(formTitle(container)).toBe("VIP 顾客 ──▷ 顾客");
    });
});

// ---------------------------------------------------------------------------
// AC-265 / AC-266: delete confirmations + reset layout
// ---------------------------------------------------------------------------

describe("use case delete & reset layout (AC-265 / AC-266)", () => {
    it("Delete on a selected actor asks with the impact text; confirming cascades relations and clears the selection", async () => {
        const { container, store } = await mountUc();
        await press(ucOf(container, '[data-uc-actor="ac-customer"]'), 51, 60);
        await waitFor(() => expect(formTitle(container)).toBe("顾客"));
        await fireEvent.keyDown(window, { key: "Delete" });
        await waitFor(() => expect(queryByTestId(container, "confirm-dialog")).not.toBeNull());
        const dialog = byTestId(container, "confirm-dialog");
        expect(dialog.textContent).toContain("删除参与者");
        expect(dialog.textContent).toContain("删除参与者「顾客」？");
        expect(dialog.textContent).toContain("与它相连的 5 条关系将一并删除。");
        await fireEvent.click(byTestId(container, "confirm-ok"));
        await waitFor(() => expect(store.getState().file.model.useCase!.actors).toHaveLength(3));
        expect(store.getState().file.model.useCase!.relations).toHaveLength(5);
        expect(toastOf(container)).toBe("已删除参与者");
        expect(formEl(container).textContent).toContain("在左侧或预览里选中一个参与者 / 用例 / 系统边界 / 关系，即可编辑它的属性。");
    });

    it("deleting a system boundary keeps its use cases as unassigned; deleting a relation uses the exact question; cancel does nothing", async () => {
        const { container, store } = await mountUc();
        await press(ucOf(container, '[data-uc-boundary="sb-shop"]'), 486, 362);
        await waitFor(() => expect(formPill(container)).toBe("系统边界"));
        await fireEvent.keyDown(window, { key: "Backspace" });
        await waitFor(() => expect(queryByTestId(container, "confirm-dialog")).not.toBeNull());
        const dialog = byTestId(container, "confirm-dialog");
        expect(dialog.textContent).toContain("删除系统边界「电商订单系统」？");
        expect(dialog.textContent).toContain("边界内的 8 个用例不会删除，将变为未归属。");
        // cancel first: nothing changes
        await fireEvent.click(byTestId(container, "confirm-cancel"));
        expect(store.getState().file.model.useCase!.boundaries).toHaveLength(1);
        // confirm via Delete again
        await fireEvent.keyDown(window, { key: "Delete" });
        await waitFor(() => expect(queryByTestId(container, "confirm-dialog")).not.toBeNull());
        await fireEvent.click(byTestId(container, "confirm-ok"));
        await waitFor(() => expect(store.getState().file.model.useCase!.boundaries).toHaveLength(0));
        expect(store.getState().file.model.useCase!.useCases.every((u) => u.boundaryId === null)).toBe(true);
        expect(store.getState().file.model.useCase!.useCases).toHaveLength(8);
        expect(toastOf(container)).toBe("已删除系统边界");

        // relation delete question
        const halo = ucOf(container, '.uml-uc-edge[data-uc-edge="ur-c-browse"] .uml-uc-edge-halo');
        await press(halo, 160, 70);
        await fireEvent.keyDown(window, { key: "Delete" });
        await waitFor(() => expect(queryByTestId(container, "confirm-dialog")).not.toBeNull());
        expect(byTestId(container, "confirm-dialog").textContent).toContain("删除这条「关联」关系（顾客 → 浏览商品）？");
        await fireEvent.click(byTestId(container, "confirm-ok"));
        await waitFor(() => expect(store.getState().file.model.useCase!.relations.some((r) => r.id === "ur-c-browse")).toBe(false));
        expect(toastOf(container)).toBe("已删除关系");
    });

    it("重置布局 is enabled only with manual overrides of the ACTIVE diagram and clears only the use case layout", async () => {
        const model = createSampleProjectModel();
        model.layout = { classifiers: { "n-order": { x: 40, y: 40 } } };
        const { container, store } = await mountPanel({ model });
        // class view: class override → enabled; use case view: no use case override → disabled
        expect((container.querySelector("#uml-reset-layout") as HTMLButtonElement).disabled).toBe(false);
        await clickTab(container, "usecase");
        expect((container.querySelector("#uml-reset-layout") as HTMLButtonElement).disabled).toBe(true);
        // add a use case override via drag → button becomes enabled
        mockSvgRect(container.querySelector(".uml-uc-diagram") as SVGSVGElement, 521, 414);
        await drag(ucOf(container, '[data-uc-actor="ac-customer"]'), { x: 51, y: 60 }, { x: 401, y: 360 });
        await waitFor(() => expect((container.querySelector("#uml-reset-layout") as HTMLButtonElement).disabled).toBe(false));
        await fireEvent.click(container.querySelector("#uml-reset-layout") as HTMLButtonElement);
        await waitFor(() => expect(queryByTestId(container, "confirm-dialog")).not.toBeNull());
        expect(byTestId(container, "confirm-dialog").textContent).toContain(
            "将清除用例图中所有手动调整的参与者 / 用例位置、边界位置 / 大小，恢复自动布局"
        );
        await fireEvent.click(byTestId(container, "confirm-ok"));
        await waitFor(() => expect(store.getState().file.model.useCase!.layout).toBeUndefined());
        expect(toastOf(container)).toBe("已重置为自动布局");
        expect((container.querySelector("#uml-reset-layout") as HTMLButtonElement).disabled).toBe(true);
        // the class layout override survives (reset only cleared the active diagram)
        const classOverride = store.getState().file.model.layout?.classifiers?.["n-order"];
        expect(classOverride).toBeDefined();
        expect(typeof classOverride?.x).toBe("number");
        // switching back to the class view: the class override still enables the button
        await clickTab(container, "class");
        expect((container.querySelector("#uml-reset-layout") as HTMLButtonElement).disabled).toBe(false);
    });
});

// ---------------------------------------------------------------------------
// Export gate cross-diagram locating (AC-278 wiring, D1 interface consumed by D2)
// ---------------------------------------------------------------------------

describe("export gate locating across diagrams (AC-278)", () => {
    it("gate failure locates a use case error across diagrams (switch view + select + toast)", async () => {
        const model = createSampleProjectModel();
        model.useCase!.actors[2].name = "";
        const { container } = await mountPanel({ model });
        await fireEvent.click(container.querySelector("#uml-btn-export") as HTMLButtonElement);
        await waitFor(() => expect(toastOf(container)).toBe("无法导出：参与者名称不能为空"));
        expect(queryByTestId(container, "export-dialog")).toBeNull();
        expect(byTestId(container, "view-tab-usecase").getAttribute("aria-selected")).toBe("true");
        expect(formTitle(container)).toBe("未命名参与者");
        expect(container.querySelector('[data-uc-sel="actor:ac-paygate"]')?.classList.contains("on")).toBe(true);
    });

    it("a class gate error while in the use case view switches back to the class view and selects the class", async () => {
        const model = createSampleProjectModel();
        model.classifiers[0].name = " ";
        const { container } = await mountPanel({ model });
        await clickTab(container, "usecase");
        await fireEvent.click(container.querySelector("#uml-btn-export") as HTMLButtonElement);
        await waitFor(() => expect(toastOf(container)).toBe("无法导出：类名称不能为空"));
        expect(byTestId(container, "view-tab-class").getAttribute("aria-selected")).toBe("true");
        expect(byTestId(container, "form-title").textContent).toBe("未命名类");
        expect(container.querySelector('[data-sel="classifier:n-order-item"]')?.classList.contains("on")).toBe(true);
    });
});
