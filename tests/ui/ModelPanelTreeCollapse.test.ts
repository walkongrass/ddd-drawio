import { readFileSync } from "node:fs";
import { fireEvent, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computeClassLayout } from "@/model/drawio/classLayout";
import { createSampleModel } from "@/model/uml/sample";
import type { Classifier, ClassifierKind, Model, PackageNode } from "@/model/uml/types";
import { byTestId, enMessages, mountPanel, queryByTestId, useZh, wait, zhMessages } from "./helpers";

const scss = readFileSync("src/index.scss", "utf8");

const SAMPLE_ROWS = [
    "package:pkg-order",
    "classifier:n-order-item",
    "classifier:n-order",
    "package:pkg-product",
    "classifier:n-product",
    "package:pkg-pay",
    "classifier:n-channel",
    "classifier:n-card",
    "classifier:n-alipay"
];

let clock = 1000;
const originalInnerWidth = window.innerWidth;
const originalInnerHeight = window.innerHeight;

beforeEach(() => {
    clock = 1000;
    useZh();
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    const doc = document as Document & { elementFromPoint?: (x: number, y: number) => Element | null };
    if (typeof doc.elementFromPoint !== "function") {
        Object.defineProperty(document, "elementFromPoint", { value: () => null, configurable: true, writable: true });
    }
});

afterEach(() => {
    vi.restoreAllMocks();
    Object.defineProperty(window, "innerWidth", { value: originalInnerWidth, configurable: true, writable: true });
    Object.defineProperty(window, "innerHeight", { value: originalInnerHeight, configurable: true, writable: true });
});

// ---- fixtures / helpers --------------------------------------------------------------------

function cls(id: string, name: string, kind: ClassifierKind = "class", packageId: string | null = null): Classifier {
    return { id, kind, packageId, name, abstract: false, attributes: [], methods: [] };
}

function pkg(id: string, name: string, parentId: string | null = null): PackageNode {
    return { id, name, parentId };
}

function makeModel(packages: PackageNode[], classifiers: Classifier[]): Model {
    return { name: "树折叠测试", packages, classifiers, relations: [] };
}

/** p-one with c-one; two unassigned nodes (u-one class, u-two interface) → group row present. */
function groupModel(): Model {
    return makeModel(
        [pkg("p-one", "限界上下文一")],
        [cls("c-one", "上下文内类", "class", "p-one"), cls("u-one", "游离类一", "class", null), cls("u-two", "游离接口", "interface", null)]
    );
}

/** p-root → p-child → p-grand nested; plus a leaf package p-empty. n-root / n-child / n-grand under the chain. */
function nestedModel(): Model {
    return makeModel(
        [pkg("p-root", "根限界上下文"), pkg("p-child", "子限界上下文", "p-root"), pkg("p-grand", "孙限界上下文", "p-child"), pkg("p-empty", "空限界上下文")],
        [cls("n-root", "根类", "class", "p-root"), cls("n-child", "子类", "class", "p-child"), cls("n-grand", "孙类", "class", "p-grand")]
    );
}

/** p-one with a single child n-one. */
function singleChildModel(): Model {
    return makeModel([pkg("p-one", "单限界上下文")], [cls("n-one", "唯一类", "class", "p-one")]);
}

function mockSvgRect(svg: SVGSVGElement, width = 2000, height = 1600): void {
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

async function setup(model: Model, options: { lang?: "zh_CN" | "en_US" } = {}) {
    const mounted = await mountPanel({ model, debounceMs: 5, lang: options.lang });
    const svg = mounted.container.querySelector(".uml-diagram") as SVGSVGElement | null;
    if (svg) {
        mockSvgRect(svg);
    }
    return { ...mounted, svg };
}

function rowEl(container: HTMLElement, sel: string): HTMLElement {
    const el = container.querySelector(`.uml-tree [data-sel="${sel}"]`) as HTMLElement | null;
    if (!el) {
        throw new Error(`tree row ${sel} not found`);
    }
    return el;
}

function maybeRowEl(container: HTMLElement, sel: string): HTMLElement | null {
    return container.querySelector(`.uml-tree [data-sel="${sel}"]`) as HTMLElement | null;
}

function treeRowKeys(container: HTMLElement): string[] {
    return Array.from(container.querySelectorAll(".uml-tree [data-sel]")).map((el) => el.getAttribute("data-sel") ?? "");
}

function rowCount(container: HTMLElement): number {
    return container.querySelectorAll(".uml-tree [data-sel]").length;
}

function onRows(container: HTMLElement): string[] {
    return Array.from(container.querySelectorAll(".uml-tree .uml-t-row.on")).map((el) => el.getAttribute("data-sel") ?? "");
}

function arrowOf(container: HTMLElement, toggleKey: string): HTMLElement {
    const el = container.querySelector(`.uml-tree [data-tree-toggle="${toggleKey}"]`) as HTMLElement | null;
    if (!el) {
        throw new Error(`tree toggle ${toggleKey} not found`);
    }
    return el;
}

function maybeArrowOf(container: HTMLElement, toggleKey: string): HTMLElement | null {
    return container.querySelector(`.uml-tree [data-tree-toggle="${toggleKey}"]`) as HTMLElement | null;
}

function groupRow(container: HTMLElement): HTMLElement {
    const el = container.querySelector('.uml-tree [data-tree-group="__unassigned__"]') as HTMLElement | null;
    if (!el) {
        throw new Error("unassigned group row not found");
    }
    return el;
}

function treeEl(container: HTMLElement): HTMLElement {
    return container.querySelector(".uml-tree") as HTMLElement;
}

function countsText(container: HTMLElement): string {
    return (byTestId(container, "tree-counts").textContent ?? "").trim();
}

function canvasNode(container: HTMLElement, id: string): Element {
    const el = container.querySelector(`.uml-diagram [data-node="${id}"]`);
    if (!el) {
        throw new Error(`canvas node ${id} not found`);
    }
    return el;
}

async function clickTreeRow(container: HTMLElement, sel: string): Promise<void> {
    clock += 10000;
    await fireEvent.click(rowEl(container, sel));
}

async function dblClickTreeRow(container: HTMLElement, sel: string, gap = 120): Promise<void> {
    clock += 10000;
    await fireEvent.click(rowEl(container, sel));
    clock += gap;
    await fireEvent.click(rowEl(container, sel));
    clock += 10000;
}

async function clickTreeArrow(container: HTMLElement, toggleKey: string): Promise<void> {
    clock += 10000;
    await fireEvent.click(arrowOf(container, toggleKey));
}

async function press(target: Element, clientX = 0, clientY = 0): Promise<void> {
    await fireEvent.pointerDown(target, { button: 0, clientX, clientY });
    await fireEvent.pointerUp(window, { clientX, clientY });
}

async function dblClick(target: Element, clientX = 0, clientY = 0, gap = 120): Promise<void> {
    clock += 10000;
    await press(target, clientX, clientY);
    clock += gap;
    await press(target, clientX, clientY);
    clock += 10000;
}

async function clickCanvasNode(container: HTMLElement, id: string): Promise<void> {
    clock += 10000;
    await press(canvasNode(container, id), 400, 300);
}

function expanded(row: Element): string | null {
    return row.getAttribute("aria-expanded");
}

function modelJson(store: { getState(): { file: { model: Model } } }): string {
    return JSON.stringify(store.getState().file.model);
}

// ---- AC-218 (T1): initial all expanded & structure -----------------------------------------

describe("AC-218 initial state: all expanded, arrows / placeholders / aria / indent (T1)", () => {
    it("sample model shows 9 rows, collapsible bounded context rows with a 24×24 fold arrow and leaf rows with an equal placeholder", async () => {
        const { container } = await setup(createSampleModel());
        expect(treeRowKeys(container)).toEqual(SAMPLE_ROWS);
        expect(countsText(container)).toBe("3 限界上下文 · 5 类 · 1 接口");

        // Package rows under the 类图 category (v1.10 §20.3.2: level +1): aria-level=2, indent 20px.
        for (const [id, name] of [
            ["pkg-order", "订单"],
            ["pkg-product", "商品"],
            ["pkg-pay", "支付"]
        ] as const) {
            const row = rowEl(container, `package:${id}`);
            expect(row.tagName).toBe("BUTTON");
            expect(row.getAttribute("role")).toBe("treeitem");
            expect(row.getAttribute("tabindex")).toBe("0");
            expect(row.getAttribute("aria-level")).toBe("2");
            expect(row.getAttribute("aria-expanded")).toBe("true");
            expect(row.getAttribute("aria-selected")).toBe("false");
            expect(row.getAttribute("style")).toContain("padding-left: 20px");
            // The arrow is the first child (before the icon), a span (never a nested button), 24×24 via CSS.
            const arrow = arrowOf(container, `pkg:${id}`);
            expect(arrow.tagName).toBe("SPAN");
            expect(row.firstElementChild).toBe(arrow);
            expect(arrow.classList.contains("uml-t-arrow")).toBe(true);
            expect(arrow.classList.contains("is-collapsed")).toBe(false);
            expect(arrow.classList.contains("is-leaf")).toBe(false);
            expect(arrow.getAttribute("title")).toBe("折叠");
            expect(arrow.getAttribute("aria-label")).toBe(`折叠「${name}」限界上下文`);
            // Glyph comes from CSS pseudo-elements — never part of the row's text content.
            expect(arrow.textContent).toBe("");
            expect(row.textContent ?? "").not.toMatch(/[▾▸]/);
        }

        // Classifier rows: no arrow / no aria-expanded, equal 24px leaf placeholder, aria-level=3, indent 34px.
        for (const id of ["n-order-item", "n-order", "n-product", "n-channel", "n-card", "n-alipay"]) {
            const row = rowEl(container, `classifier:${id}`);
            expect(row.getAttribute("role")).toBe("treeitem");
            expect(row.getAttribute("tabindex")).toBe("0");
            expect(row.getAttribute("aria-level")).toBe("3");
            expect(row.hasAttribute("aria-expanded")).toBe(false);
            expect(row.getAttribute("style")).toContain("padding-left: 34px");
            const leaf = row.firstElementChild as HTMLElement;
            expect(leaf.classList.contains("uml-t-arrow")).toBe(true);
            expect(leaf.classList.contains("is-leaf")).toBe(true);
            expect(leaf.hasAttribute("data-tree-toggle")).toBe(false);
            expect(leaf.getAttribute("aria-hidden")).toBe("true");
        }
        // No collapsed arrows / records initially.
        expect(container.querySelectorAll(".uml-tree .uml-t-arrow.is-collapsed")).toHaveLength(0);
        expect(container.querySelectorAll(".uml-tree .uml-t-row[aria-expanded='false']")).toHaveLength(0);
        // Tree container keeps role=tree with its aria-label; each row still exposes data-sel and .uml-t-name.
        expect(treeEl(container).getAttribute("role")).toBe("tree");
        expect(rowEl(container, "package:pkg-product").querySelector(".uml-t-name")?.textContent).toBe("商品");
    });

    it("CSS: 24×24 arrow heat zone, pseudo-element glyphs ▾/▸, leaf placeholder not clickable, theme-variable colors", () => {
        const arrowBlock = /\.uml-t-arrow\s*\{[^}]*\}/.exec(scss)?.[0] ?? "";
        expect(arrowBlock).toContain("width: 24px");
        expect(arrowBlock).toContain("height: 24px");
        expect(arrowBlock).toContain("color: var(--uml-ink-3)");
        expect(scss).toMatch(/\.uml-t-arrow::before\s*\{[^}]*content:\s*"▾"/);
        expect(scss).toMatch(/\.uml-t-arrow\.is-collapsed::before\s*\{[^}]*content:\s*"▸"/);
        expect(scss).toMatch(/\.uml-t-arrow:hover\s*\{[^}]*color:\s*var\(--uml-ink\)/);
        expect(scss).toMatch(/\.uml-t-arrow\.is-leaf\s*\{[^}]*pointer-events:\s*none/);
        expect(scss).toMatch(/\.uml-t-arrow\.is-leaf::before\s*\{[^}]*content:\s*""/);
    });
});

// ---- AC-219 / AC-220 (T2 / T3): arrow collapse / expand ------------------------------------

describe("AC-219 / AC-220 clicking the arrow collapses and expands without touching selection (T2 / T3)", () => {
    it("clicking a bounded context arrow collapses it (even with a selected child): rows hidden, selection kept, tree has no highlighted row", async () => {
        const { container, store } = await setup(createSampleModel());
        await clickTreeRow(container, "classifier:n-order");
        expect(onRows(container)).toEqual(["classifier:n-order"]);
        expect(canvasNode(container, "n-order").classList.contains("is-selected")).toBe(true);
        expect(byTestId(container, "form-title").textContent).toBe("订单 Order");

        await clickTreeArrow(container, "pkg:pkg-order");
        await waitFor(() => expect(rowCount(container)).toBe(7));
        expect(treeRowKeys(container)).toEqual([
            "package:pkg-order",
            "package:pkg-product",
            "classifier:n-product",
            "package:pkg-pay",
            "classifier:n-channel",
            "classifier:n-card",
            "classifier:n-alipay"
        ]);
        const row = rowEl(container, "package:pkg-order");
        expect(row.getAttribute("aria-expanded")).toBe("false");
        const arrow = arrowOf(container, "pkg:pkg-order");
        expect(arrow.classList.contains("is-collapsed")).toBe(true);
        expect(arrow.getAttribute("title")).toBe("展开");
        expect(arrow.getAttribute("aria-label")).toBe("展开「订单」限界上下文");

        // Selection is unchanged: canvas + right panel still highlight the object; the tree shows no highlighted row.
        expect(onRows(container)).toEqual([]);
        expect(canvasNode(container, "n-order").classList.contains("is-selected")).toBe(true);
        expect(byTestId(container, "form-title").textContent).toBe("订单 Order");
        // Counts keep the full model totals.
        expect(countsText(container)).toBe("3 限界上下文 · 5 类 · 1 接口");
        // No model / save change.
        expect(modelJson(store)).toBe(JSON.stringify(createSampleModel()));
    });

    it("clicking the arrow again expands it and restores the selected row highlight (onCount=1)", async () => {
        const { container } = await setup(createSampleModel());
        await clickTreeRow(container, "classifier:n-order");
        await clickTreeArrow(container, "pkg:pkg-order");
        await waitFor(() => expect(rowCount(container)).toBe(7));

        await clickTreeArrow(container, "pkg:pkg-order");
        await waitFor(() => expect(rowCount(container)).toBe(9));
        expect(treeRowKeys(container)).toEqual(SAMPLE_ROWS);
        expect(expanded(rowEl(container, "package:pkg-order"))).toBe("true");
        const arrow = arrowOf(container, "pkg:pkg-order");
        expect(arrow.classList.contains("is-collapsed")).toBe(false);
        expect(arrow.getAttribute("title")).toBe("折叠");
        expect(onRows(container)).toEqual(["classifier:n-order"]);
        expect(rowEl(container, "classifier:n-order").getAttribute("aria-selected")).toBe("true");
        expect(container.querySelectorAll(".uml-tree .uml-t-arrow.is-collapsed")).toHaveLength(0);
    });
});

// ---- AC-221 (T4): nested sub-packages ------------------------------------------------------

describe("AC-221 nested nested contexts: parent hides the whole subtree; each bounded context keeps its own state (T4)", () => {
    it("levels / indent, whole-subtree hiding, preserved child collapse state", async () => {
        const { container } = await setup(nestedModel());
        expect(treeRowKeys(container)).toEqual([
            "package:p-root",
            "package:p-child",
            "package:p-grand",
            "classifier:n-grand",
            "classifier:n-child",
            "classifier:n-root",
            "package:p-empty"
        ]);
        // v1.10 §20.3.2 (level +1): root 2 @20px, depth1 3 @34px, depth2 4 @48px, depth3 5 @62px.
        expect(rowEl(container, "package:p-root").getAttribute("aria-level")).toBe("2");
        expect(rowEl(container, "package:p-root").getAttribute("style")).toContain("padding-left: 20px");
        expect(rowEl(container, "classifier:n-root").getAttribute("aria-level")).toBe("3");
        expect(rowEl(container, "classifier:n-root").getAttribute("style")).toContain("padding-left: 34px");
        expect(rowEl(container, "package:p-child").getAttribute("aria-level")).toBe("3");
        expect(rowEl(container, "package:p-child").getAttribute("style")).toContain("padding-left: 34px");
        expect(rowEl(container, "classifier:n-child").getAttribute("aria-level")).toBe("4");
        expect(rowEl(container, "classifier:n-child").getAttribute("style")).toContain("padding-left: 48px");
        expect(rowEl(container, "package:p-grand").getAttribute("aria-level")).toBe("4");
        expect(rowEl(container, "package:p-grand").getAttribute("style")).toContain("padding-left: 48px");
        expect(rowEl(container, "classifier:n-grand").getAttribute("aria-level")).toBe("5");
        expect(rowEl(container, "classifier:n-grand").getAttribute("style")).toContain("padding-left: 62px");
        // Leaf package: no arrow, no aria-expanded, placeholder.
        const emptyRow = rowEl(container, "package:p-empty");
        expect(emptyRow.hasAttribute("aria-expanded")).toBe(false);
        expect(maybeArrowOf(container, "pkg:p-empty")).toBeNull();
        expect((emptyRow.firstElementChild as HTMLElement).classList.contains("is-leaf")).toBe(true);

        // Collapsing the sub-package hides only its own children (n-child, p-grand, n-grand).
        await clickTreeArrow(container, "pkg:p-child");
        await waitFor(() => expect(rowCount(container)).toBe(4));
        expect(treeRowKeys(container)).toEqual(["package:p-root", "package:p-child", "classifier:n-root", "package:p-empty"]);
        expect(expanded(rowEl(container, "package:p-child"))).toBe("false");
        expect(maybeRowEl(container, "package:p-grand")).toBeNull(); // hidden with the collapsed subtree

        // Expand p-child again → all visible; then collapse p-grand only hides n-grand.
        await clickTreeArrow(container, "pkg:p-child");
        await waitFor(() => expect(rowCount(container)).toBe(7));
        await clickTreeArrow(container, "pkg:p-grand");
        await waitFor(() => expect(rowCount(container)).toBe(6));
        expect(treeRowKeys(container)).toEqual([
            "package:p-root",
            "package:p-child",
            "package:p-grand",
            "classifier:n-child",
            "classifier:n-root",
            "package:p-empty"
        ]);
        expect(expanded(rowEl(container, "package:p-grand"))).toBe("false");

        // Collapsing the parent hides the whole subtree (only p-root + p-empty remain visible).
        await clickTreeArrow(container, "pkg:p-root");
        await waitFor(() => expect(rowCount(container)).toBe(2));
        expect(treeRowKeys(container)).toEqual(["package:p-root", "package:p-empty"]);
        expect(expanded(rowEl(container, "package:p-root"))).toBe("false");

        // Re-expanding the parent: p-child is expanded again, p-grand keeps its own collapsed state (n-grand hidden).
        await clickTreeArrow(container, "pkg:p-root");
        await waitFor(() => expect(rowCount(container)).toBe(6));
        expect(treeRowKeys(container)).toEqual([
            "package:p-root",
            "package:p-child",
            "package:p-grand",
            "classifier:n-child",
            "classifier:n-root",
            "package:p-empty"
        ]);
        expect(expanded(rowEl(container, "package:p-child"))).toBe("true");
        expect(expanded(rowEl(container, "package:p-grand"))).toBe("false");
        expect(maybeRowEl(container, "classifier:n-grand")).toBeNull();

        // Expanding p-grand restores its child only.
        await clickTreeArrow(container, "pkg:p-grand");
        await waitFor(() => expect(rowCount(container)).toBe(7));
        expect(maybeRowEl(container, "classifier:n-grand")).not.toBeNull();
    });
});

// ---- AC-222 (T5): whole-row double-click ---------------------------------------------------

describe("AC-222 double-clicking a collapsible bounded context row toggles it; node rows / leaf bounded contexts only select (T5)", () => {
    it("double-click bounded context row collapses (and selects that bounded context, row highlighted); double-click again expands", async () => {
        const { container } = await setup(createSampleModel());
        await dblClickTreeRow(container, "package:pkg-order");
        await waitFor(() => expect(rowCount(container)).toBe(7));
        const row = rowEl(container, "package:pkg-order");
        expect(row.getAttribute("aria-expanded")).toBe("false");
        expect(onRows(container)).toEqual(["package:pkg-order"]);
        expect(row.getAttribute("aria-selected")).toBe("true");
        expect(byTestId(container, "form-title").textContent).toBe("订单");

        await dblClickTreeRow(container, "package:pkg-order");
        await waitFor(() => expect(rowCount(container)).toBe(9));
        expect(rowEl(container, "package:pkg-order").getAttribute("aria-expanded")).toBe("true");
        expect(onRows(container)).toEqual(["package:pkg-order"]);
    });

    it("two clicks ≥ 450ms apart are not a double-click: only select, no collapse", async () => {
        const { container } = await setup(createSampleModel());
        clock += 10000;
        await fireEvent.click(rowEl(container, "package:pkg-order"));
        clock += 500;
        await fireEvent.click(rowEl(container, "package:pkg-order"));
        expect(rowCount(container)).toBe(9);
        expect(expanded(rowEl(container, "package:pkg-order"))).toBe("true");
        expect(onRows(container)).toEqual(["package:pkg-order"]);
    });

    it("double-clicking a node row only selects it (no collapse action)", async () => {
        const { container } = await setup(createSampleModel());
        await dblClickTreeRow(container, "classifier:n-product");
        expect(rowCount(container)).toBe(9);
        expect(expanded(rowEl(container, "package:pkg-product"))).toBe("true");
        expect(onRows(container)).toEqual(["classifier:n-product"]);
        expect(treeRowKeys(container)).toEqual(SAMPLE_ROWS);
    });

    it("double-clicking a leaf bounded context row only selects it (no aria-expanded, no toggle, nothing hidden)", async () => {
        const { container } = await setup(nestedModel());
        await dblClickTreeRow(container, "package:p-empty");
        expect(rowCount(container)).toBe(7);
        expect(rowEl(container, "package:p-empty").hasAttribute("aria-expanded")).toBe(false);
        expect(onRows(container)).toEqual(["package:p-empty"]);
        expect(treeRowKeys(container)).toEqual([
            "package:p-root",
            "package:p-child",
            "package:p-grand",
            "classifier:n-grand",
            "classifier:n-child",
            "classifier:n-root",
            "package:p-empty"
        ]);
    });

    it("double-clicking the arrow itself has no extra action: each click toggles once (net back to expanded), no selection", async () => {
        const { container } = await setup(createSampleModel());
        clock += 10000;
        await fireEvent.click(arrowOf(container, "pkg:pkg-order"));
        await waitFor(() => expect(rowCount(container)).toBe(7));
        clock += 120;
        await fireEvent.click(arrowOf(container, "pkg:pkg-order"));
        await waitFor(() => expect(rowCount(container)).toBe(9));
        expect(expanded(rowEl(container, "package:pkg-order"))).toBe("true");
        expect(onRows(container)).toEqual([]);
        // Nothing was selected by the arrow clicks (model info form is shown).
        expect(queryByTestId(container, "form-title")).toBeNull();
        expect(container.querySelector('input[data-bind="model.name"]')).not.toBeNull();
    });
});

// ---- AC-223 (T6): 「未分包」group collapsible ----------------------------------------------

describe("AC-223 the 「未归属」group row is collapsible and its nodes indent one level (T6)", () => {
    it("group row attributes / text / arrow; unassigned nodes aria-level=2 + 20px; collapse hides them and keeps counts", async () => {
        const { container } = await setup(groupModel());
        expect(treeRowKeys(container)).toEqual(["package:p-one", "classifier:c-one", "classifier:u-one", "classifier:u-two"]);
        expect(countsText(container)).toBe("1 限界上下文 · 2 类 · 1 接口");

        const group = groupRow(container);
        expect(group.getAttribute("role")).toBe("treeitem");
        expect(group.getAttribute("tabindex")).toBe("0");
        expect(group.getAttribute("aria-level")).toBe("2");
        expect(group.getAttribute("aria-expanded")).toBe("true");
        expect(group.getAttribute("data-tree-group")).toBe("__unassigned__");
        expect(group.getAttribute("data-testid")).toBe("tree-section");
        expect(group.getAttribute("style")).toContain("padding-left: 20px");
        // Text stays strictly 「未分包」 (arrow glyph comes from CSS and adds no text).
        expect(group.textContent).toBe("未归属");
        expect(group.querySelector(".uml-t-section-text")?.textContent).toBe("未归属");
        const arrow = arrowOf(container, "group:__unassigned__");
        expect(arrow.getAttribute("title")).toBe("折叠");
        expect(arrow.getAttribute("aria-label")).toBe("折叠未归属分组");
        expect(arrow.parentElement).toBe(group);

        // v1.10 §20.3.2: unassigned nodes sit at level 3 (indent 34px), aligned with package children.
        for (const id of ["u-one", "u-two"]) {
            const row = rowEl(container, `classifier:${id}`);
            expect(row.getAttribute("aria-level")).toBe("3");
            expect(row.getAttribute("style")).toContain("padding-left: 34px");
        }

        await clickTreeArrow(container, "group:__unassigned__");
        await waitFor(() => expect(rowCount(container)).toBe(2));
        expect(treeRowKeys(container)).toEqual(["package:p-one", "classifier:c-one"]);
        expect(group.getAttribute("aria-expanded")).toBe("false");
        expect(arrow.classList.contains("is-collapsed")).toBe(true);
        expect(arrow.getAttribute("title")).toBe("展开");
        expect(arrow.getAttribute("aria-label")).toBe("展开未归属分组");
        // Counts keep the full model totals.
        expect(countsText(container)).toBe("1 限界上下文 · 2 类 · 1 接口");
        // The package subtree is unaffected.
        expect(expanded(rowEl(container, "package:p-one"))).toBe("true");

        await clickTreeArrow(container, "group:__unassigned__");
        await waitFor(() => expect(rowCount(container)).toBe(4));
        expect(group.getAttribute("aria-expanded")).toBe("true");
        expect(maybeRowEl(container, "classifier:u-one")).not.toBeNull();
    });
});

// ---- AC-223 / §19.3: group row double-click -------------------------------------------------

describe("「未归属」group row double-click toggles it; single clicks do nothing", () => {
    it("single clicks do not toggle; two clicks within 450ms collapse / expand", async () => {
        const { container } = await setup(groupModel());
        clock += 10000;
        await fireEvent.click(groupRow(container));
        expect(rowCount(container)).toBe(4);
        clock += 10000;
        await fireEvent.click(groupRow(container));
        expect(rowCount(container)).toBe(4);

        clock += 10000;
        await fireEvent.click(groupRow(container));
        clock += 120;
        await fireEvent.click(groupRow(container));
        await waitFor(() => expect(rowCount(container)).toBe(2));
        expect(groupRow(container).getAttribute("aria-expanded")).toBe("false");

        clock += 10000;
        await fireEvent.click(groupRow(container));
        clock += 120;
        await fireEvent.click(groupRow(container));
        await waitFor(() => expect(rowCount(container)).toBe(4));
        expect(groupRow(container).getAttribute("aria-expanded")).toBe("true");
        expect(onRows(container)).toEqual([]);
    });
});

// ---- AC-224 (T15b): group keyboard ---------------------------------------------------------

describe("AC-224 group row keyboard: ← collapses / → expands / Enter / Space toggles, focus stays (T15b)", () => {
    it("focus the group row and drive it with the keyboard", async () => {
        const { container } = await setup(groupModel());
        const group = groupRow(container);
        group.focus();
        expect(document.activeElement).toBe(group);

        await fireEvent.keyDown(group, { key: "ArrowLeft" });
        await waitFor(() => expect(rowCount(container)).toBe(2));
        expect(groupRow(container).getAttribute("aria-expanded")).toBe("false");
        expect(document.activeElement).toBe(groupRow(container));

        // Already collapsed + ArrowLeft → no action.
        await fireEvent.keyDown(groupRow(container), { key: "ArrowLeft" });
        expect(rowCount(container)).toBe(2);
        expect(groupRow(container).getAttribute("aria-expanded")).toBe("false");

        await fireEvent.keyDown(groupRow(container), { key: "ArrowRight" });
        await waitFor(() => expect(rowCount(container)).toBe(4));
        expect(groupRow(container).getAttribute("aria-expanded")).toBe("true");
        expect(document.activeElement).toBe(groupRow(container));

        // Enter toggles; a second Enter expands again; Space toggles too.
        await fireEvent.keyDown(groupRow(container), { key: "Enter" });
        await waitFor(() => expect(rowCount(container)).toBe(2));
        expect(document.activeElement).toBe(groupRow(container));
        await fireEvent.keyDown(groupRow(container), { key: "Enter" });
        await waitFor(() => expect(rowCount(container)).toBe(4));
        await fireEvent.keyDown(groupRow(container), { key: " " });
        await waitFor(() => expect(rowCount(container)).toBe(2));
        expect(groupRow(container).getAttribute("aria-expanded")).toBe("false");
        expect(document.activeElement).toBe(groupRow(container));
        // Group row is never selected.
        expect(onRows(container)).toEqual([]);
    });
});

// ---- AC-225 (T8): reveal · canvas click ----------------------------------------------------

describe("AC-225 selection reveal · canvas click on a node inside a collapsed bounded context (T8)", () => {
    it("collapsing 支付 hides 3 rows; clicking 支付渠道 on the canvas auto-expands 支付 and highlights the row", async () => {
        const { container } = await setup(createSampleModel());
        await clickTreeArrow(container, "pkg:pkg-pay");
        await waitFor(() => expect(rowCount(container)).toBe(6));
        expect(expanded(rowEl(container, "package:pkg-pay"))).toBe("false");

        await clickCanvasNode(container, "n-channel");
        await waitFor(() => expect(rowCount(container)).toBe(9));
        expect(expanded(rowEl(container, "package:pkg-pay"))).toBe("true");
        expect(arrowOf(container, "pkg:pkg-pay").classList.contains("is-collapsed")).toBe(false);
        expect(onRows(container)).toEqual(["classifier:n-channel"]);
        expect(rowEl(container, "classifier:n-channel").getAttribute("aria-selected")).toBe("true");
        expect(canvasNode(container, "n-channel").classList.contains("is-selected")).toBe(true);
        expect(byTestId(container, "form-title").textContent).toBe("支付渠道 PaymentChannel");
    });

    it("reveals nested ancestors too (nested fixture: click n-grand on canvas after collapsing p-root)", async () => {
        const { container } = await setup(nestedModel());
        await clickTreeArrow(container, "pkg:p-root");
        await waitFor(() => expect(rowCount(container)).toBe(2));
        await clickCanvasNode(container, "n-grand");
        await waitFor(() => expect(rowCount(container)).toBe(7));
        expect(expanded(rowEl(container, "package:p-root"))).toBe("true");
        expect(onRows(container)).toEqual(["classifier:n-grand"]);
    });
});

// ---- AC-226 (T9): reveal · tree toolbar + create into a collapsed package -----------------

describe("AC-226 selection reveal · tree toolbar ＋ 新建 into a collapsed bounded context (T9)", () => {
    it("collapsed bounded context stays collapsed while selected; ＋ 类 creates inside it, selects the new class and expands the bounded context", async () => {
        const { container, store } = await setup(createSampleModel());
        await clickTreeArrow(container, "pkg:pkg-order");
        await waitFor(() => expect(rowCount(container)).toBe(7));
        // Select the collapsed package row: it stays collapsed and highlighted.
        await clickTreeRow(container, "package:pkg-order");
        expect(rowCount(container)).toBe(7);
        expect(expanded(rowEl(container, "package:pkg-order"))).toBe("false");
        expect(onRows(container)).toEqual(["package:pkg-order"]);

        clock += 10000;
        await fireEvent.click(byTestId(container, "add-class"));
        await waitFor(() => expect(rowCount(container)).toBe(10));
        const state = store.getState().file.model;
        const created = state.classifiers.find((c) => c.name === "新类");
        expect(created).toBeDefined();
        expect(created?.packageId).toBe("pkg-order");
        expect(expanded(rowEl(container, "package:pkg-order"))).toBe("true");
        expect(onRows(container)).toHaveLength(1);
        expect(onRows(container)[0]).toBe(`classifier:${created!.id}`);
        expect(rowEl(container, `classifier:${created!.id}`).getAttribute("aria-selected")).toBe("true");
        expect(treeRowKeys(container)).toContain("classifier:n-order");
        expect(treeRowKeys(container)).toContain("classifier:n-order-item");
        expect(byTestId(container, "form-title").textContent).toBe("新类");

        // Same for ＋ 接口: collapse again, select the package, create an interface → expands & highlights it.
        await clickTreeArrow(container, "pkg:pkg-order");
        await waitFor(() => expect(rowCount(container)).toBe(7));
        await clickTreeRow(container, "package:pkg-order");
        expect(expanded(rowEl(container, "package:pkg-order"))).toBe("false");
        clock += 10000;
        await fireEvent.click(byTestId(container, "add-interface"));
        await waitFor(() => expect(rowCount(container)).toBe(11));
        const state2 = store.getState().file.model;
        const iface = state2.classifiers.find((c) => c.name === "新接口");
        expect(iface?.packageId).toBe("pkg-order");
        expect(expanded(rowEl(container, "package:pkg-order"))).toBe("true");
        expect(onRows(container)).toEqual([`classifier:${iface!.id}`]);

        // Right-panel 「＋ 子包」 inside the collapsed package: the new sub-package is selected → expands & highlights it.
        await clickTreeArrow(container, "pkg:pkg-order");
        await waitFor(() => expect(expanded(rowEl(container, "package:pkg-order"))).toBe("false"));
        await clickTreeRow(container, "package:pkg-order");
        expect(expanded(rowEl(container, "package:pkg-order"))).toBe("false");
        clock += 10000;
        await fireEvent.click(container.querySelector('[data-act="add-subpkg"]') as HTMLElement);
        await waitFor(() => expect(expanded(rowEl(container, "package:pkg-order"))).toBe("true"));
        const sub = store.getState().file.model.packages.find((p) => p.name === "新子限界上下文");
        expect(sub?.parentId).toBe("pkg-order");
        expect(onRows(container)).toEqual([`package:${sub!.id}`]);
        expect(rowEl(container, `package:${sub!.id}`).getAttribute("aria-level")).toBe("3");
    });

    it("collapsed bounded context's ancestors are expanded as well when creating inside a nested collapsed bounded context", async () => {
        const { container, store } = await setup(nestedModel());
        // Collapse p-root first, then p-child is hidden; expand p-root and collapse p-child, select p-child, add class.
        await clickTreeArrow(container, "pkg:p-child");
        await waitFor(() => expect(rowCount(container)).toBe(4));
        await clickTreeArrow(container, "pkg:p-root");
        await waitFor(() => expect(rowCount(container)).toBe(2));
        // Expand p-root → p-child still collapsed; select p-child (collapsed) → stays collapsed.
        await clickTreeArrow(container, "pkg:p-root");
        await waitFor(() => expect(expanded(rowEl(container, "package:p-child"))).toBe("false"));
        await clickTreeRow(container, "package:p-child");
        expect(expanded(rowEl(container, "package:p-child"))).toBe("false");
        clock += 10000;
        await fireEvent.click(byTestId(container, "add-class"));
        await waitFor(() => expect(onRows(container)).toHaveLength(1));
        const created = store.getState().file.model.classifiers.find((c) => c.name === "新类");
        expect(created?.packageId).toBe("p-child");
        expect(expanded(rowEl(container, "package:p-child"))).toBe("true");
        expect(rowEl(container, `classifier:${created!.id}`).getAttribute("aria-selected")).toBe("true");
    });
});

// ---- AC-227 (T10): reveal · canvas double-click create into a collapsed package ------------

describe("AC-227 selection reveal · canvas double-click create inside a collapsed bounded context (T10)", () => {
    it("double-clicking blank canvas inside the collapsed 商品 bounded context creates a class there, selects it and expands 商品", async () => {
        const { container, store, svg } = await setup(createSampleModel());
        await clickTreeArrow(container, "pkg:pkg-product");
        await waitFor(() => expect(rowCount(container)).toBe(8));
        expect(expanded(rowEl(container, "package:pkg-product"))).toBe("false");

        // Double-click blank canvas inside the 商品 package box.
        const layout = computeClassLayout(createSampleModel(), "zh");
        const box = layout.pkgBoxes["pkg-product"];
        expect(box).toBeDefined();
        await dblClick(svg as Element, box.x + box.w / 2, box.y + box.h / 2);
        await waitFor(() => expect(queryByTestId(container, "create-menu")).not.toBeNull());
        expect(byTestId(container, "create-target").textContent?.trim()).toBe("在「商品」限界上下文内新建");
        await fireEvent.click(container.querySelector('[data-create="class"]') as Element);
        await waitFor(() => expect(queryByTestId(container, "create-menu")).toBeNull());

        // New class belongs to pkg-product and is selected → the collapsed package auto-expands
        // (8 visible rows before + the reappearing n-product + the new class = 10).
        await waitFor(() => expect(rowCount(container)).toBe(10));
        const state = store.getState().file.model;
        const created = state.classifiers.find((c) => c.name === "新类");
        expect(created).toBeDefined();
        expect(created?.packageId).toBe("pkg-product");
        expect(expanded(rowEl(container, "package:pkg-product"))).toBe("true");
        expect(onRows(container)).toEqual([`classifier:${created!.id}`]);
        expect(byTestId(container, "form-title").textContent).toBe("新类");
    });
});

// ---- AC-228 (T11): reveal · right-panel ownership changes ----------------------------------

describe("AC-228 selection reveal · right-panel bounded context change moves a selected object into a collapsed bounded context / under a collapsed parent (T11)", () => {
    it("changing 所属限界上下文 of 商品 Product to the collapsed 支付 bounded context expands 支付 and highlights 商品", async () => {
        const { container, store } = await setup(createSampleModel());
        await clickTreeArrow(container, "pkg:pkg-pay");
        await waitFor(() => expect(rowCount(container)).toBe(6));
        // Select 商品 (visible, inside the expanded 商品 package).
        await clickTreeRow(container, "classifier:n-product");
        expect(onRows(container)).toEqual(["classifier:n-product"]);
        const pkgSelect = container.querySelector('select[data-bind-change="node.packageId"]') as HTMLSelectElement;
        await fireEvent.change(pkgSelect, { target: { value: "pkg-pay" } });
        await waitFor(() => expect(rowCount(container)).toBe(9));
        expect(store.getState().file.model.classifiers.find((c) => c.id === "n-product")?.packageId).toBe("pkg-pay");
        expect(expanded(rowEl(container, "package:pkg-pay"))).toBe("true");
        expect(onRows(container)).toEqual(["classifier:n-product"]);
        // Row now sits under pkg-pay (after pkg-pay's own children) and is highlighted.
        const keys = treeRowKeys(container);
        expect(keys.indexOf("classifier:n-product")).toBeGreaterThan(keys.indexOf("package:pkg-pay"));
        expect(byTestId(container, "form-title").textContent).toBe("商品 Product");
    });

    it("changing 上级限界上下文 of a selected bounded context into a collapsed bounded context expands the new parent chain and highlights the bounded context", async () => {
        const model = makeModel(
            [pkg("p-a", "甲限界上下文"), pkg("p-b", "乙限界上下文"), pkg("p-c", "丙限界上下文", "p-b")],
            [cls("n-c", "丙类", "class", "p-c")]
        );
        const { container, store } = await setup(model);
        expect(treeRowKeys(container)).toEqual(["package:p-a", "package:p-b", "package:p-c", "classifier:n-c"]);
        await clickTreeArrow(container, "pkg:p-b");
        await waitFor(() => expect(rowCount(container)).toBe(2));
        expect(treeRowKeys(container)).toEqual(["package:p-a", "package:p-b"]);
        // Select p-a (visible root package) and move it under the collapsed p-b via 上级包.
        await clickTreeRow(container, "package:p-a");
        expect(onRows(container)).toEqual(["package:p-a"]);
        const parentSelect = container.querySelector('select[data-bind-change="pkg.parentId"]') as HTMLSelectElement;
        await fireEvent.change(parentSelect, { target: { value: "p-b" } });
        await waitFor(() => expect(rowCount(container)).toBe(4));
        expect(store.getState().file.model.packages.find((p) => p.id === "p-a")?.parentId).toBe("p-b");
        expect(expanded(rowEl(container, "package:p-b"))).toBe("true");
        expect(onRows(container)).toEqual(["package:p-a"]);
        expect(rowEl(container, "package:p-a").getAttribute("aria-level")).toBe("3");
    });
});

// ---- AC-229 (T12): manual collapse stays; unrelated edits don't disturb --------------------

describe("AC-229 manual collapse of a bounded context containing the selection stays; unrelated edits don't re-expand; re-clicking the object reveals (T12)", () => {
    it("rename of the hidden selected node keeps the bounded context collapsed; clicking it on the canvas again reveals it", async () => {
        const { container, store } = await setup(createSampleModel());
        await clickTreeRow(container, "classifier:n-order");
        await clickTreeArrow(container, "pkg:pkg-order");
        await waitFor(() => expect(rowCount(container)).toBe(7));
        expect(onRows(container)).toEqual([]);
        expect(canvasNode(container, "n-order").classList.contains("is-selected")).toBe(true);
        expect(byTestId(container, "form-title").textContent).toBe("订单 Order");

        // Unrelated edit: rename the selected node via the right panel (ancestor chain unchanged).
        const nameInput = container.querySelector('input[data-bind="node.name"]') as HTMLInputElement;
        await fireEvent.input(nameInput, { target: { value: "订单单" } });
        expect(store.getState().file.model.classifiers.find((c) => c.id === "n-order")?.name).toBe("订单单");
        await wait(30);
        // Still collapsed; the hidden row is still not rendered; selection unchanged; canvas / form show the new name.
        expect(rowCount(container)).toBe(7);
        expect(expanded(rowEl(container, "package:pkg-order"))).toBe("false");
        expect(maybeRowEl(container, "classifier:n-order")).toBeNull();
        expect(onRows(container)).toEqual([]);
        expect(byTestId(container, "form-title").textContent).toBe("订单单");
        expect(canvasNode(container, "n-order").classList.contains("is-selected")).toBe(true);

        // Clicking the same object on the canvas again is a selection change → auto-expands and highlights it.
        await clickCanvasNode(container, "n-order");
        await waitFor(() => expect(rowCount(container)).toBe(9));
        expect(expanded(rowEl(container, "package:pkg-order"))).toBe("true");
        expect(onRows(container)).toEqual(["classifier:n-order"]);
        expect(rowEl(container, "classifier:n-order").querySelector(".uml-t-name")?.textContent).toBe("订单单");
    });

    it("renaming a collapsed bounded context row updates the row's name in place without expanding it", async () => {
        const { container } = await setup(createSampleModel());
        await clickTreeArrow(container, "pkg:pkg-order");
        await waitFor(() => expect(rowCount(container)).toBe(7));
        await clickTreeRow(container, "package:pkg-order");
        expect(expanded(rowEl(container, "package:pkg-order"))).toBe("false");
        const pkgInput = container.querySelector('input[data-bind="pkg.name"]') as HTMLInputElement;
        await fireEvent.input(pkgInput, { target: { value: "订单目录" } });
        expect(rowCount(container)).toBe(7);
        expect(expanded(rowEl(container, "package:pkg-order"))).toBe("false");
        expect(rowEl(container, "package:pkg-order").querySelector(".uml-t-name")?.textContent).toBe("订单目录");
        expect(arrowOf(container, "pkg:pkg-order").getAttribute("aria-label")).toBe("展开「订单目录」限界上下文");
        // Its selected row stays highlighted even while collapsed (the package row itself is the selection).
        expect(onRows(container)).toEqual(["package:pkg-order"]);
    });

    it("an unrelated edit to another object leaves the manual collapse alone; selecting a visible object elsewhere also keeps it", async () => {
        const { container } = await setup(createSampleModel());
        await clickTreeRow(container, "classifier:n-order");
        await clickTreeArrow(container, "pkg:pkg-order");
        await waitFor(() => expect(rowCount(container)).toBe(7));
        // Select a visible object in another package and rename it.
        await clickTreeRow(container, "classifier:n-product");
        expect(rowCount(container)).toBe(7); // pkg-order still collapsed (its ancestor chain is unrelated)
        expect(expanded(rowEl(container, "package:pkg-order"))).toBe("false");
        expect(onRows(container)).toEqual(["classifier:n-product"]);
        const nameInput = container.querySelector('input[data-bind="node.name"]') as HTMLInputElement;
        await fireEvent.input(nameInput, { target: { value: "商品 Item" } });
        expect(rowCount(container)).toBe(7);
        expect(expanded(rowEl(container, "package:pkg-order"))).toBe("false");
    });
});

// ---- AC-230 (T13, T18): not persisted; reset points ----------------------------------------

describe("AC-230 collapse state is pure view state: never persisted; reset points expand everything (T13 / T18)", () => {
    it("collapsing writes nothing: project JSON / model byte-identical, no save, no localStorage trace", async () => {
        const { container, store, plugin } = await setup(createSampleModel());
        const beforeModel = modelJson(store);
        const beforeProject = JSON.stringify(plugin.files["projects/prj-legacy.json"]);
        const savesBefore = plugin.saveCalls;
        const revBefore = store.getState().file.rev;

        await clickTreeArrow(container, "pkg:pkg-product");
        await waitFor(() => expect(rowCount(container)).toBe(8));
        await clickTreeArrow(container, "pkg:pkg-order");
        await waitFor(() => expect(rowCount(container)).toBe(6));
        await wait(40);

        expect(modelJson(store)).toBe(beforeModel);
        expect(JSON.stringify(plugin.files["projects/prj-legacy.json"])).toBe(beforeProject);
        expect(plugin.saveCalls).toBe(savesBefore);
        expect(store.getState().file.rev).toBe(revBefore);
        // No localStorage / persisted trace of collapsed / __unassigned__.
        for (let i = 0; i < window.localStorage.length; i += 1) {
            const key = window.localStorage.key(i) ?? "";
            const value = window.localStorage.getItem(key) ?? "";
            expect(key + value).not.toMatch(/collapsed|__unassigned__/);
        }
        expect(beforeProject).not.toMatch(/collapsed|__unassigned__/);
    });

    it("refresh / reopening the panel starts all expanded again (9 rows)", async () => {
        const first = await setup(createSampleModel());
        await clickTreeArrow(first.container, "pkg:pkg-product");
        await waitFor(() => expect(rowCount(first.container)).toBe(8));
        first.unmount();

        const second = await setup(createSampleModel());
        expect(treeRowKeys(second.container)).toEqual(SAMPLE_ROWS);
        expect(rowCount(second.container)).toBe(9);
        expect(second.container.querySelectorAll(".uml-t-arrow.is-collapsed")).toHaveLength(0);
    });

    it("new project → back to the original project: all expanded again; the new empty project has no arrows", async () => {
        const { container } = await setup(createSampleModel());
        await clickTreeArrow(container, "pkg:pkg-product");
        await waitFor(() => expect(rowCount(container)).toBe(8));

        await fireEvent.click(byTestId(container, "project-toggle"));
        await fireEvent.click(byTestId(container, "project-new"));
        await waitFor(() => expect(byTestId(container, "tree-counts").textContent).toBe("0 限界上下文 · 0 类 · 0 接口"));
        expect(queryByTestId(container, "tree-empty")).not.toBeNull();
        expect(container.querySelectorAll(".uml-tree [data-tree-toggle]")).toHaveLength(0);

        // Switch back to the original project (first row).
        await fireEvent.click(byTestId(container, "project-toggle"));
        const pick = container.querySelector('[data-testid="project-row"] [data-proj-act="pick"]') as HTMLElement;
        expect(pick).not.toBeNull();
        await fireEvent.click(pick);
        await waitFor(() => expect(rowCount(container)).toBe(9));
        expect(treeRowKeys(container)).toEqual(SAMPLE_ROWS);
        expect(container.querySelectorAll(".uml-tree .uml-t-arrow.is-collapsed")).toHaveLength(0);
    });

    it("copying a project and deleting the active project reset the collapse state too", async () => {
        const { container, store } = await setup(createSampleModel());
        await clickTreeArrow(container, "pkg:pkg-product");
        await waitFor(() => expect(rowCount(container)).toBe(8));

        // Copy the active project via the project switcher → the copy becomes active with all packages expanded.
        await fireEvent.click(byTestId(container, "project-toggle"));
        const dupBtn = container.querySelector('[data-testid="project-row"] [data-proj-act="dup"]') as HTMLElement;
        expect(dupBtn).not.toBeNull();
        await fireEvent.click(dupBtn);
        await waitFor(() => expect(store.getState().projects).toHaveLength(2));
        await waitFor(() => expect(rowCount(container)).toBe(9));
        expect(treeRowKeys(container)).toEqual(SAMPLE_ROWS);
        expect(container.querySelectorAll(".uml-tree .uml-t-arrow.is-collapsed")).toHaveLength(0);

        // Collapse again in the copy, then delete the active (copied) project → switches to the original, all expanded.
        await clickTreeArrow(container, "pkg:pkg-order");
        await waitFor(() => expect(rowCount(container)).toBe(7));
        await fireEvent.click(byTestId(container, "project-toggle"));
        const activeRow = container.querySelector('[data-testid="project-row"].is-active') as HTMLElement;
        expect(activeRow).not.toBeNull();
        await fireEvent.click(activeRow.querySelector('[data-proj-act="del"]') as HTMLElement);
        await waitFor(() => expect(queryByTestId(container, "confirm-dialog")).not.toBeNull());
        await fireEvent.click(byTestId(container, "confirm-ok"));
        await waitFor(() => expect(store.getState().projects).toHaveLength(1));
        await waitFor(() => expect(rowCount(container)).toBe(9));
        expect(treeRowKeys(container)).toEqual(SAMPLE_ROWS);
        expect(container.querySelectorAll(".uml-tree .uml-t-arrow.is-collapsed")).toHaveLength(0);
    });

    it("loading the sample and clearing the model reset to all expanded (T18)", async () => {
        const { container, store } = await setup(createSampleModel());
        await clickTreeArrow(container, "pkg:pkg-product");
        await waitFor(() => expect(rowCount(container)).toBe(8));

        // Top-bar 加载示例 → confirm dialog → doLoadSample resets the collapse state. 0.13.0 §26.2:
        // a non-empty project merges the sample (existing objects kept, new ones appended).
        await fireEvent.click(container.querySelector("#uml-btn-sample") as HTMLElement);
        await waitFor(() => expect(queryByTestId(container, "confirm-dialog")).not.toBeNull());
        await fireEvent.click(byTestId(container, "confirm-ok"));
        await waitFor(() => expect(rowCount(container)).toBe(18));
        expect(treeRowKeys(container).slice(0, 9)).toEqual(SAMPLE_ROWS);
        expect(container.querySelectorAll(".uml-tree .uml-t-arrow.is-collapsed")).toHaveLength(0);
        void store;

        // Collapse 支付 (3 children: n-channel, n-card, n-alipay) → 18 − 3 = 15 rows; then clear the
        // model via the right-panel 清空模型 → confirm → empty tree; reloading the sample afterwards
        // starts fully expanded (no residual collapsed record for the old package id).
        await clickTreeArrow(container, "pkg:pkg-pay");
        await waitFor(() => expect(rowCount(container)).toBe(15));
        await fireEvent.click(container.querySelector('[data-act="clear-model"]') as HTMLElement);
        await waitFor(() => expect(queryByTestId(container, "confirm-dialog")).not.toBeNull());
        await fireEvent.click(byTestId(container, "confirm-ok"));
        await waitFor(() => expect(queryByTestId(container, "empty-state")).not.toBeNull());
        expect(rowCount(container)).toBe(0);
        expect(container.querySelectorAll(".uml-tree [data-tree-toggle]")).toHaveLength(0);
        // Load the sample again from the right panel (empty model → no confirm needed).
        await fireEvent.click(container.querySelector('[data-act="sample"]') as HTMLElement);
        await waitFor(() => expect(rowCount(container)).toBe(9));
        expect(treeRowKeys(container)).toEqual(SAMPLE_ROWS);
        expect(container.querySelectorAll(".uml-t-arrow.is-collapsed")).toHaveLength(0);
    });
});

// ---- AC-231 (T14): hidden pane / fullscreen keep state ------------------------------------

describe("AC-231 hiding the left pane and entering / leaving canvas fullscreen keep the collapse state (T14)", () => {
    it("◧ 左栏 hide → show keeps 商品 collapsed; fullscreen enter → Esc keeps both collapsed bounded contexts", async () => {
        const { container } = await setup(createSampleModel());
        await clickTreeArrow(container, "pkg:pkg-product");
        await waitFor(() => expect(rowCount(container)).toBe(8));

        // Hide the left pane, then show it again.
        await fireEvent.click(byTestId(container, "btn-pane-left"));
        expect((container.querySelector(".uml-model-panel") as Element).classList.contains("uml-tree-hidden")).toBe(true);
        await fireEvent.click(byTestId(container, "btn-pane-left"));
        expect((container.querySelector(".uml-model-panel") as Element).classList.contains("uml-tree-hidden")).toBe(false);
        expect(rowCount(container)).toBe(8);
        expect(expanded(rowEl(container, "package:pkg-product"))).toBe("false");

        // Collapse 订单 as well → 6 rows; enter canvas fullscreen and exit with Esc.
        await clickTreeArrow(container, "pkg:pkg-order");
        await waitFor(() => expect(rowCount(container)).toBe(6));
        await fireEvent.click(byTestId(container, "btn-canvas-fs"));
        const panel = container.querySelector(".uml-model-panel") as HTMLElement;
        await waitFor(() => expect(panel.classList.contains("uml-canvas-fs")).toBe(true));
        // Toggling the right pane does not affect the tree state either.
        await fireEvent.click(byTestId(container, "btn-pane-right"));
        await fireEvent.click(byTestId(container, "btn-pane-right"));
        await fireEvent.keyDown(window, { key: "Escape" });
        await waitFor(() => expect(panel.classList.contains("uml-canvas-fs")).toBe(false));

        expect(rowCount(container)).toBe(6);
        expect(expanded(rowEl(container, "package:pkg-product"))).toBe("false");
        expect(expanded(rowEl(container, "package:pkg-order"))).toBe("false");
        expect(container.querySelectorAll(".uml-tree .uml-t-arrow.is-collapsed")).toHaveLength(2);
    });
});

// ---- AC-232 (T15): row keyboard ------------------------------------------------------------

describe("AC-232 row keyboard: ← collapses / → expands on collapsible rows, Enter selects nodes, Space selects bounded contexts (T15)", () => {
    it("bounded context row keyboard: collapse, no-op repeats, expand, focus stays", async () => {
        const { container } = await setup(createSampleModel());
        const row = rowEl(container, "package:pkg-order");
        row.focus();
        expect(document.activeElement).toBe(row);

        await fireEvent.keyDown(row, { key: "ArrowLeft" });
        await waitFor(() => expect(rowCount(container)).toBe(7));
        expect(expanded(rowEl(container, "package:pkg-order"))).toBe("false");
        expect(document.activeElement).toBe(rowEl(container, "package:pkg-order"));

        await fireEvent.keyDown(rowEl(container, "package:pkg-order"), { key: "ArrowLeft" });
        expect(rowCount(container)).toBe(7);
        expect(expanded(rowEl(container, "package:pkg-order"))).toBe("false");

        await fireEvent.keyDown(rowEl(container, "package:pkg-order"), { key: "ArrowRight" });
        await waitFor(() => expect(rowCount(container)).toBe(9));
        expect(expanded(rowEl(container, "package:pkg-order"))).toBe("true");
        expect(document.activeElement).toBe(rowEl(container, "package:pkg-order"));

        await fireEvent.keyDown(rowEl(container, "package:pkg-order"), { key: "ArrowRight" });
        expect(rowCount(container)).toBe(9);
        expect(document.activeElement).toBe(rowEl(container, "package:pkg-order"));
    });

    it("Enter on a node row selects it; Space on a bounded context row selects it without collapsing; focus stays", async () => {
        const { container } = await setup(createSampleModel());
        const nodeRow = rowEl(container, "classifier:n-product");
        nodeRow.focus();
        await fireEvent.keyDown(nodeRow, { key: "Enter" });
        expect(onRows(container)).toEqual(["classifier:n-product"]);
        expect(canvasNode(container, "n-product").classList.contains("is-selected")).toBe(true);
        expect(byTestId(container, "form-title").textContent).toBe("商品 Product");
        expect(document.activeElement).toBe(nodeRow);

        const pkgRow = rowEl(container, "package:pkg-order");
        pkgRow.focus();
        await fireEvent.keyDown(pkgRow, { key: " " });
        expect(onRows(container)).toEqual(["package:pkg-order"]);
        expect(rowCount(container)).toBe(9);
        expect(expanded(rowEl(container, "package:pkg-order"))).toBe("true");
        expect(document.activeElement).toBe(pkgRow);
        expect(byTestId(container, "form-title").textContent).toBe("订单");
    });

    it("leaf bounded context rows and classifier rows: no aria-expanded, arrow keys do nothing", async () => {
        const { container } = await setup(nestedModel());
        const empty = rowEl(container, "package:p-empty");
        empty.focus();
        await fireEvent.keyDown(empty, { key: "ArrowLeft" });
        await fireEvent.keyDown(empty, { key: "ArrowRight" });
        expect(rowCount(container)).toBe(7);
        expect(empty.hasAttribute("aria-expanded")).toBe(false);

        const node = rowEl(container, "classifier:n-root");
        node.focus();
        await fireEvent.keyDown(node, { key: "ArrowLeft" });
        await fireEvent.keyDown(node, { key: "ArrowRight" });
        expect(rowCount(container)).toBe(7);
        expect(expanded(rowEl(container, "package:p-root"))).toBe("true");
    });
});

// ---- AC-233 (T16): deleting the only child turns the package back into a leaf -------------

describe("AC-233 deleting a collapsed bounded context's only child: row becomes a leaf (no arrow / aria-expanded); creating inside expands it (T16)", () => {
    it("delete its only child while collapsed → leaf placeholder; then ＋ 类 creates inside and auto-expands", async () => {
        const { container, store } = await setup(singleChildModel());
        expect(treeRowKeys(container)).toEqual(["package:p-one", "classifier:n-one"]);
        expect(maybeArrowOf(container, "pkg:p-one")).not.toBeNull();
        expect(expanded(rowEl(container, "package:p-one"))).toBe("true");
        expect(rowEl(container, "classifier:n-one").getAttribute("aria-level")).toBe("3");

        // Select the child → collapse its package (stays collapsed, selection kept) → Delete → confirm.
        await clickTreeRow(container, "classifier:n-one");
        await clickTreeArrow(container, "pkg:p-one");
        await waitFor(() => expect(rowCount(container)).toBe(1));
        expect(expanded(rowEl(container, "package:p-one"))).toBe("false");
        await fireEvent.keyDown(window, { key: "Delete" });
        await waitFor(() => expect(queryByTestId(container, "confirm-dialog")).not.toBeNull());
        await fireEvent.click(byTestId(container, "confirm-ok"));
        await waitFor(() => expect(store.getState().file.model.classifiers).toHaveLength(0));

        // Package now has no children: leaf — no aria-expanded, no toggle arrow, equal placeholder.
        expect(treeRowKeys(container)).toEqual(["package:p-one"]);
        const leafRow = rowEl(container, "package:p-one");
        expect(leafRow.hasAttribute("aria-expanded")).toBe(false);
        expect(maybeArrowOf(container, "pkg:p-one")).toBeNull();
        const placeholder = leafRow.firstElementChild as HTMLElement;
        expect(placeholder.classList.contains("uml-t-arrow")).toBe(true);
        expect(placeholder.classList.contains("is-leaf")).toBe(true);

        // Select the package row → ＋ 类 → new class joins p-one, is selected and auto-expands the package.
        await clickTreeRow(container, "package:p-one");
        clock += 10000;
        await fireEvent.click(byTestId(container, "add-class"));
        await waitFor(() => expect(rowCount(container)).toBe(2));
        const created = store.getState().file.model.classifiers[0];
        expect(created.packageId).toBe("p-one");
        expect(expanded(rowEl(container, "package:p-one"))).toBe("true");
        expect(maybeArrowOf(container, "pkg:p-one")).not.toBeNull();
        expect(onRows(container)).toEqual([`classifier:${created.id}`]);
    });
});

// ---- AC-234 (T17): arrow heat zone / placeholder / no selection change / no scroll --------

describe("AC-234 arrow heat zone and placeholder behaviour (T17)", () => {
    it("clicking an arrow never changes the selection, never triggers reveal and never scrolls; clicking a leaf placeholder just hits the row", async () => {
        const { container } = await setup(createSampleModel());
        const scroll = container.querySelector(".uml-canvas-scroll") as HTMLElement;
        scroll.scrollTop = 50;
        scroll.scrollLeft = 20;
        await clickTreeRow(container, "classifier:n-product");
        expect(onRows(container)).toEqual(["classifier:n-product"]);

        // Arrow of an unrelated package: selection unchanged.
        await clickTreeArrow(container, "pkg:pkg-order");
        await waitFor(() => expect(rowCount(container)).toBe(7));
        expect(onRows(container)).toEqual(["classifier:n-product"]);
        expect(byTestId(container, "form-title").textContent).toBe("商品 Product");
        expect(scroll.scrollTop).toBe(50);
        expect(scroll.scrollLeft).toBe(20);

        // Arrow of the package containing the selected node: collapses but selection / canvas highlight stay;
        // no reveal (the manual collapse holds) and still no scroll.
        await clickTreeArrow(container, "pkg:pkg-product");
        await waitFor(() => expect(rowCount(container)).toBe(6));
        expect(onRows(container)).toEqual([]);
        expect(canvasNode(container, "n-product").classList.contains("is-selected")).toBe(true);
        expect(byTestId(container, "form-title").textContent).toBe("商品 Product");
        expect(expanded(rowEl(container, "package:pkg-product"))).toBe("false");
        expect(scroll.scrollTop).toBe(50);
        expect(scroll.scrollLeft).toBe(20);

        // Leaf placeholder (visible node in the still-expanded 支付 package): no data-tree-toggle;
        // a click there behaves like a row click (selects), no toggle.
        const leafLeaf = rowEl(container, "classifier:n-channel").firstElementChild as HTMLElement;
        expect(leafLeaf.classList.contains("is-leaf")).toBe(true);
        expect(leafLeaf.hasAttribute("data-tree-toggle")).toBe(false);
        clock += 10000;
        await fireEvent.click(leafLeaf);
        expect(onRows(container)).toEqual(["classifier:n-channel"]);
        expect(rowCount(container)).toBe(6);
        expect(expanded(rowEl(container, "package:pkg-order"))).toBe("false");
        expect(expanded(rowEl(container, "package:pkg-product"))).toBe("false");

        // Arrow is 24×24 and sits tight at the row start (first child of the row button).
        const row = rowEl(container, "package:pkg-pay");
        const arrow = arrowOf(container, "pkg:pkg-pay");
        expect(row.firstElementChild).toBe(arrow);
        expect(arrow.tagName).toBe("SPAN");
        expect(row.tagName).toBe("BUTTON");
    });
});

// ---- AC-235: English / dark / narrow 390 ---------------------------------------------------

describe("AC-235 English copy, theme variables and narrow viewport (T17 / K16)", () => {
    it("en-US: arrow title / aria-label and group labels use the English keys; collapsing works", async () => {
        const { container } = await setup(groupModel(), { lang: "en_US" });
        const titleOf = (key: string) => arrowOf(container, key).getAttribute("title");
        const ariaOf = (key: string) => arrowOf(container, key).getAttribute("aria-label");
        expect(titleOf("pkg:p-one")).toBe("Collapse");
        expect(ariaOf("pkg:p-one")).toBe("Collapse bounded context “限界上下文一”");
        expect(titleOf("group:__unassigned__")).toBe("Collapse");
        expect(ariaOf("group:__unassigned__")).toBe("Collapse unassigned group");

        await clickTreeArrow(container, "pkg:p-one");
        await waitFor(() => expect(rowCount(container)).toBe(3));
        expect(titleOf("pkg:p-one")).toBe("Expand");
        expect(ariaOf("pkg:p-one")).toBe("Expand bounded context “限界上下文一”");
        expect(arrowOf(container, "group:__unassigned__").getAttribute("aria-label")).toBe("Collapse unassigned group");
        await clickTreeArrow(container, "group:__unassigned__");
        await waitFor(() => expect(rowCount(container)).toBe(1));
        expect(arrowOf(container, "group:__unassigned__").getAttribute("aria-label")).toBe("Expand unassigned group");
        expect(groupRow(container).textContent).toBe("Unassigned");

        // zh / en key sets stay aligned and the §19.7 keys hold the spec copy.
        expect(Object.keys(zhMessages).sort()).toEqual(Object.keys(enMessages).sort());
        expect(zhMessages.treeCollapse).toBe("折叠");
        expect(enMessages.treeCollapse).toBe("Collapse");
        expect(zhMessages.treeExpand).toBe("展开");
        expect(enMessages.treeExpand).toBe("Expand");
        expect(zhMessages.treeToggleAria).toBe("折叠「{name}」限界上下文");
        expect(enMessages.treeToggleAria).toBe("Collapse bounded context “{name}”");
        expect(zhMessages.treeToggleAriaExpand).toBe("展开「{name}」限界上下文");
        expect(enMessages.treeToggleAriaExpand).toBe("Expand bounded context “{name}”");
        expect(zhMessages.treeToggleGroupAria).toBe("折叠未归属分组");
        expect(enMessages.treeToggleGroupAria).toBe("Collapse unassigned group");
        expect(zhMessages.treeToggleGroupAriaExpand).toBe("展开未归属分组");
        expect(enMessages.treeToggleGroupAriaExpand).toBe("Expand unassigned group");
    });

    it("narrow 390 viewport: the tree still collapses and expands without errors", async () => {
        Object.defineProperty(window, "innerWidth", { value: 390, configurable: true, writable: true });
        Object.defineProperty(window, "innerHeight", { value: 844, configurable: true, writable: true });
        const { container } = await setup(createSampleModel());
        expect(rowCount(container)).toBe(9);
        await clickTreeArrow(container, "pkg:pkg-order");
        await waitFor(() => expect(rowCount(container)).toBe(7));
        expect(expanded(rowEl(container, "package:pkg-order"))).toBe("false");
        await clickTreeArrow(container, "pkg:pkg-order");
        await waitFor(() => expect(rowCount(container)).toBe(9));
        // The tree / arrow CSS does not introduce a fixed min-width or forbid wrapping; names keep ellipsis.
        expect(scss).not.toMatch(/\.uml-tree\s*\{[^}]*min-width:\s*\d+px/);
        expect(scss).toMatch(/\.uml-t-name\s*\{[^}]*text-overflow:\s*ellipsis/);
    });

    it("dark theme: arrows use theme variables (ink-3 → hover ink, hover surface) and group / focus styles are token based", () => {
        const arrowBlock = /\.uml-t-arrow\s*\{[^}]*\}/.exec(scss)?.[0] ?? "";
        expect(arrowBlock).toContain("color: var(--uml-ink-3)");
        expect(scss).toMatch(/\.uml-t-arrow:hover\s*\{[^}]*color:\s*var\(--uml-ink\)[^}]*background:\s*var\(--uml-hover\)/);
        expect(scss).toMatch(/\.uml-t-section\s*\{[^}]*color:\s*var\(--uml-ink-3\)/);
        expect(scss).toMatch(/\.uml-t-section:hover\s*\{[^}]*background:\s*var\(--uml-hover\)/);
        expect(scss).toMatch(/\.uml-t-section:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--uml-accent\)/);
    });
});

// ---- large model / regression helpers ------------------------------------------------------

describe("large nested model: only visible rows are rendered, toggle stays O(visible)", () => {
    it("30 nested bounded contexts with classes: collapsing the root renders a single row; expanding brings the visible tree back", async () => {
        const packages: PackageNode[] = [];
        const classifiers: Classifier[] = [];
        for (let i = 0; i < 30; i += 1) {
            packages.push(pkg(`p-${i}`, `包${i}`, i === 0 ? null : `p-${i - 1}`));
            classifiers.push(cls(`n-${i}`, `类${i}`, "class", `p-${i}`));
        }
        const { container } = await setup(makeModel(packages, classifiers));
        expect(rowCount(container)).toBe(60);
        await clickTreeArrow(container, "pkg:p-0");
        await waitFor(() => expect(rowCount(container)).toBe(1));
        expect(treeRowKeys(container)).toEqual(["package:p-0"]);
        // v1.10 §20.3.1 / v1.17 §25.2: the three category arrows (class / usecase / sequence) + the collapsed root package arrow.
        expect(container.querySelectorAll(".uml-tree [data-tree-toggle]")).toHaveLength(4);
        await clickTreeArrow(container, "pkg:p-0");
        await waitFor(() => expect(rowCount(container)).toBe(60));
        // Deepest row aria-level / indent (level +1 under 类图): p-29 is depth 29 → level 31, padding-left 6 + 30×14 = 426px.
        expect(rowEl(container, "package:p-29").getAttribute("aria-level")).toBe("31");
        expect(rowEl(container, "package:p-29").getAttribute("style")).toContain("padding-left: 426px");
    });
});
