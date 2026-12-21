import { readFileSync } from "node:fs";
import { fireEvent, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EDGE_KIND_STYLE, buildClassDiagramXml } from "@/model/drawio/classDiagram";
import { validateClassXml } from "@/model/drawio/classValidateXml";
import { normalizeModel } from "@/model/uml/normalize";
import { updateRelation } from "@/model/uml/operations";
import { createSampleModel } from "@/model/uml/sample";
import {
    RELATION_KINDS,
    UML_SCHEMA_VERSION,
    type ClassRelation,
    type Classifier,
    type ClassifierKind,
    type Model,
    type RelationKind,
    type RoutePoint
} from "@/model/uml/types";
import { allowedRelationKinds, validateModel } from "@/model/uml/validate";
import { byTestId, enMessages, mountPanel, queryByTestId, useZh, wait, zhMessages } from "./helpers";

const scss = readFileSync("src/index.scss", "utf8");
const NOW = "2026-12-16T08:30:00.000Z";
const TOAST_ROUTED = "已调整连线走线（位置已保存、导出同步；「重置布局」可恢复）";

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

// ---- helpers -------------------------------------------------------------------------------

function cls(id: string, name: string, kind: ClassifierKind = "class"): Classifier {
    return { id, kind, packageId: null, name, abstract: false, attributes: [], methods: [] };
}

function rel(id: string, fromId: string, toId: string, kind: RelationKind, extra: Partial<ClassRelation> = {}): ClassRelation {
    return { id, kind, fromId, toId, label: "", fromMultiplicity: "", toMultiplicity: "", ...extra };
}

/** a (class), b (class), c (class), i1 (interface), i2 (interface) at fixed manual positions. */
function kindFixture(relations: ClassRelation[], layoutRelations?: Record<string, RoutePoint[]>, notes?: Model["notes"]): Model {
    const layout: NonNullable<Model["layout"]> = {
        classifiers: {
            a: { x: 100, y: 100 },
            b: { x: 480, y: 100 },
            c: { x: 100, y: 380 },
            i1: { x: 480, y: 380 },
            i2: { x: 860, y: 100 }
        }
    };
    if (layoutRelations) {
        layout.relations = layoutRelations;
    }
    return {
        name: "类型切换测试",
        packages: [],
        classifiers: [cls("a", "A"), cls("b", "B"), cls("c", "C"), cls("i1", "接口一", "interface"), cls("i2", "接口二", "interface")],
        relations,
        notes: notes ?? [],
        layout
    };
}

/** class→class (a→b), class→interface (a→i1), interface→class (i1→c), interface→interface (i1→i2). */
function defaultRelations(): ClassRelation[] {
    return [
        rel("r-cc", "a", "b", "ASSOCIATION"),
        rel("r-ci", "a", "i1", "REALIZATION"),
        rel("r-ic", "i1", "c", "ASSOCIATION"),
        rel("r-ii", "i1", "i2", "DEPENDENCY")
    ];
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
    const svg = mounted.container.querySelector(".uml-diagram") as SVGSVGElement;
    mockSvgRect(svg);
    return { ...mounted, svg };
}

async function press(target: Element, clientX = 0, clientY = 0): Promise<void> {
    await fireEvent.pointerDown(target, { button: 0, clientX, clientY });
    await fireEvent.pointerUp(window, { clientX, clientY });
}

async function dblClick(target: Element, clientX = 0, clientY = 0, options: { gap?: number; dx?: number; dy?: number } = {}): Promise<void> {
    clock += 10000;
    await press(target, clientX, clientY);
    clock += options.gap ?? 120;
    await press(target, clientX + (options.dx ?? 0), clientY + (options.dy ?? 0));
    clock += 10000;
}

function edgeGroup(container: HTMLElement, id: string): Element {
    const el = container.querySelector(`.uml-diagram .uml-edge-group[data-edge="${id}"]`);
    if (!el) {
        throw new Error(`edge group ${id} not found`);
    }
    return el;
}

function edgeHalo(container: HTMLElement, id: string): Element {
    return edgeGroup(container, id).querySelector(".uml-edge-halo") as Element;
}

function handles(container: HTMLElement): Element[] {
    return Array.from(container.querySelectorAll(".uml-diagram [data-route-point]"));
}

function handleHitCircle(container: HTMLElement, key: string): Element {
    const el = container.querySelector(`.uml-diagram [data-route-point="${key}"]`);
    if (!el) {
        throw new Error(`route handle ${key} not found`);
    }
    return el.querySelector(".route-hit") as Element;
}

function toastText(container: HTMLElement): string {
    return (byTestId(container, "toast").textContent ?? "").trim();
}

function kindMenuOf(container: HTMLElement): HTMLElement {
    return byTestId(container, "kind-menu");
}

function kindItems(container: HTMLElement): HTMLButtonElement[] {
    return Array.from(kindMenuOf(container).querySelectorAll<HTMLButtonElement>(".uml-kind-item"));
}

function itemKinds(container: HTMLElement): string[] {
    return kindItems(container).map((el) => el.getAttribute("data-kind") ?? "");
}

function itemOf(container: HTMLElement, kind: RelationKind): HTMLButtonElement {
    const el = kindMenuOf(container).querySelector<HTMLButtonElement>(`.uml-kind-item[data-kind="${kind}"]`);
    if (!el) {
        throw new Error(`kind item ${kind} not found`);
    }
    return el;
}

async function openPicker(container: HTMLElement, edgeId: string, clientX = 300, clientY = 200): Promise<HTMLElement> {
    await dblClick(edgeHalo(container, edgeId), clientX, clientY);
    await waitFor(() => expect(queryByTestId(container, "kind-menu")).not.toBeNull());
    const menu = kindMenuOf(container);
    await waitFor(() => expect(menu.contains(document.activeElement)).toBe(true));
    return menu;
}

function modelJson(store: { getState(): { file: { model: Model } } }): string {
    return JSON.stringify(store.getState().file.model);
}

function routeFixture(routes?: Record<string, RoutePoint[]>): Model {
    const layout: NonNullable<Model["layout"]> = {
        classifiers: { a: { x: 100, y: 100 }, b: { x: 420, y: 100 }, c: { x: 260, y: 360 } }
    };
    if (routes) {
        layout.relations = routes;
    }
    return {
        name: "走线画布",
        packages: [],
        classifiers: [cls("a", "A"), cls("b", "B"), cls("c", "C")],
        relations: [rel("r1", "a", "b", "ASSOCIATION"), rel("r2", "b", "c", "DEPENDENCY")],
        notes: [],
        layout
    };
}

function parseXml(xml: string): Document {
    const doc = new DOMParser().parseFromString(xml, "text/xml");
    expect(doc.querySelector("parsererror")).toBeNull();
    return doc;
}

function cellById(doc: Document, id: string): Element | undefined {
    return Array.from(doc.querySelectorAll("root > mxCell")).find((el) => el.getAttribute("id") === id);
}

// ---- AC-198: picker appears on double-click (K1) -------------------------------------------

describe("AC-198 double-click a relation line opens the relation-kind picker (K1)", () => {
    it("opens at the double-click point with title, endpoint line, role=menu, legal options, current item focused and highlighted", async () => {
        const model = createSampleModel();
        const { container, store, plugin } = await setup(model);
        const before = modelJson(store);

        // First press only selects the relation (existing §14 behaviour).
        await press(edgeHalo(container, "e-order-items"), 300, 200);
        await waitFor(() => expect(edgeGroup(container, "e-order-items").classList.contains("is-selected")).toBe(true));
        expect(byTestId(container, "form-title").textContent).toBe("订单 Order ◇── 订单行 OrderItem");
        expect(queryByTestId(container, "kind-menu")).toBeNull();

        // Open via a fresh double-click at (300, 200).
        const menu = await openPicker(container, "e-order-items", 300, 200);

        expect(menu.getAttribute("role")).toBe("menu");
        expect(menu.getAttribute("aria-label")).toBe("切换关系类型：订单 Order → 订单行 OrderItem");
        expect(menu.querySelector(".uml-kind-title")?.textContent).toBe("切换关系类型");
        expect(byTestId(container, "kind-target").textContent?.trim()).toBe("订单 Order → 订单行 OrderItem");

        // class → class: 6 legal kinds in canonical order + 0.9.0 「＋ 添加备注」 (B1); no illegal kind is listed.
        expect(itemKinds(container)).toEqual(["INHERITANCE", "ASSOCIATION", "DIRECTED_ASSOCIATION", "AGGREGATION", "COMPOSITION", "DEPENDENCY", "__note"]);
        const items = kindItems(container);
        expect(items.map((el) => el.getAttribute("role"))).toEqual([...Array(6).fill("menuitemradio"), "menuitem"]);
        expect(items.map((el) => el.querySelector(".uml-kind-name")?.textContent)).toEqual(["继承", "关联", "有向关联", "聚合", "组合", "依赖", "＋ 添加备注"]);
        for (const item of items.slice(0, 6)) {
            const svg = item.querySelector(".uml-kind-glyph svg");
            expect(svg).not.toBeNull();
            expect(svg?.getAttribute("viewBox")).toBe("0 0 48 16");
            expect(item.getAttribute("aria-disabled")).toBeNull();
        }
        // The trailing note item is a plain menuitem (no radio semantics, no glyph), below a separator.
        const noteItem = items[6];
        expect(noteItem.getAttribute("data-kind")).toBe("__note");
        expect(noteItem.getAttribute("data-testid")).toBe("kind-note-item");
        expect(noteItem.getAttribute("aria-checked")).toBeNull();
        expect(noteItem.hasAttribute("disabled")).toBe(false);
        expect(noteItem.previousElementSibling?.classList.contains("uml-kind-sep")).toBe(true);

        // Current kind: ✓ + highlight + aria-checked=true + default focus.
        const current = itemOf(container, "COMPOSITION");
        expect(current.getAttribute("aria-checked")).toBe("true");
        expect(current.classList.contains("is-current")).toBe(true);
        expect(current.querySelector(".uml-kind-chk")?.textContent).toBe("✓");
        expect(items.filter((el) => el.getAttribute("aria-checked") === "true")).toEqual([current]);
        expect(document.activeElement).toBe(current);

        // Fixed near the pointer (+2, +2).
        expect(menu.style.left).toBe("302px");
        expect(menu.style.top).toBe("202px");

        // Selection stayed on the relation; the model is untouched, no manual route was created.
        expect(edgeGroup(container, "e-order-items").classList.contains("is-selected")).toBe(true);
        expect(modelJson(store)).toBe(before);
        expect(store.getState().file.model.layout?.relations).toBeUndefined();
        expect(plugin.saveCalls).toBe(0);
    });

    it("the whole [data-edge] group is a target: halo, line, marker, label, multiplicity and association-class dash", async () => {
        // Sample relation with a label ("订单项"), a multiplicity ("0..*") and an association class (c).
        const model = createSampleModel();
        model.relations[0].associationClassId = "n-product";
        const { container } = await setup(model);

        const line = edgeGroup(container, "e-order-items").querySelector(".uml-edge-line") as Element;
        const label = edgeGroup(container, "e-order-items").querySelector(".uml-edge-label") as Element;
        const mult = edgeGroup(container, "e-order-items").querySelector(".uml-edge-mult") as Element;
        const marker = edgeGroup(container, "e-order-items").querySelector("polygon") as Element;
        const assocHalo = edgeGroup(container, "e-order-items").querySelector(".uml-assoc-halo") as Element;
        expect(label.textContent).toBe("订单项");
        expect(mult.textContent).toBe("0..*");
        expect(marker).not.toBeNull();
        expect(assocHalo).not.toBeNull();

        for (const target of [line, label, mult, marker, assocHalo]) {
            await dblClick(target, 400, 240);
            await waitFor(() => expect(queryByTestId(container, "kind-menu")).not.toBeNull());
            expect(kindItems(container)).toHaveLength(7);
            await fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
            await waitFor(() => expect(queryByTestId(container, "kind-menu")).toBeNull());
        }
        // None of those double-clicks created a manual route or opened the blank create menu.
        expect(container.querySelector(".uml-diagram .uml-route-handles")).toBeNull();
    });
});

// ---- AC-199: pick switches kind (K2) -------------------------------------------------------

describe("AC-199 picking another legal kind switches only kind (K2)", () => {
    it("switches COMPOSITION → AGGREGATION, closes, toasts, syncs preview / right panel and saves rev +1", async () => {
        const { container, store, plugin } = await setup(createSampleModel());
        const before = store.getState().file.model;
        const revBefore = store.getState().file.rev;
        const original = JSON.parse(JSON.stringify(before.relations.find((r) => r.id === "e-order-items")));

        await openPicker(container, "e-order-items", 300, 200);
        await fireEvent.click(itemOf(container, "AGGREGATION"));
        await waitFor(() => expect(queryByTestId(container, "kind-menu")).toBeNull());

        // Only kind changed; relation count, id, endpoints, label and multiplicities are kept.
        const state = store.getState().file.model;
        expect(state.relations).toHaveLength(5);
        expect(state.relations.find((r) => r.id === "e-order-items")).toEqual({ ...original, kind: "AGGREGATION" });

        // Toast, selection, preview marker and right-panel form follow.
        expect(toastText(container)).toBe("已将关系类型切换为「聚合」");
        expect(edgeGroup(container, "e-order-items").classList.contains("is-selected")).toBe(true);
        expect(edgeGroup(container, "e-order-items").getAttribute("data-kind")).toBe("AGGREGATION");
        const polygon = edgeGroup(container, "e-order-items").querySelector("polygon") as Element;
        expect(polygon.getAttribute("fill")).toBe("#ffffff");
        const kindSelect = container.querySelector('select[data-bind-change="edge.kind"]') as HTMLSelectElement;
        expect(kindSelect.value).toBe("AGGREGATION");
        expect(container.querySelector(".uml-fkind")?.textContent).toContain("聚合");
        expect(byTestId(container, "rel-desc").textContent).toBe(zhMessages["relDesc.AGGREGATION"]);

        // Saved with rev + 1.
        await waitFor(() => {
            const saved = plugin.files["projects/prj-legacy.json"] as { rev: number; model: Model };
            expect(saved.rev).toBe(revBefore + 1);
            expect(saved.model.relations.find((r) => r.id === "e-order-items")?.kind).toBe("AGGREGATION");
        });
    });

    it("switching back through the picker keeps working and the right-panel select stays the same source", async () => {
        const { container, store } = await setup(createSampleModel());
        await openPicker(container, "e-order-items", 300, 200);
        await fireEvent.click(itemOf(container, "DEPENDENCY"));
        await waitFor(() => expect(toastText(container)).toBe("已将关系类型切换为「依赖」"));
        const relation = store.getState().file.model.relations.find((r) => r.id === "e-order-items")!;
        expect(relation.kind).toBe("DEPENDENCY");

        // Right-panel select shows the new value and still lists the 6 class → class kinds.
        const kindSelect = container.querySelector('select[data-bind-change="edge.kind"]') as HTMLSelectElement;
        expect(kindSelect.value).toBe("DEPENDENCY");
        expect(Array.from(kindSelect.options).map((o) => o.value)).toEqual(["INHERITANCE", "ASSOCIATION", "DIRECTED_ASSOCIATION", "AGGREGATION", "COMPOSITION", "DEPENDENCY"]);
        expect(edgeGroup(container, "e-order-items").querySelector(".uml-edge-line")?.getAttribute("stroke-dasharray")).toBe("6 4");
    });
});

// ---- AC-200: current kind closes only (K3) -------------------------------------------------

describe("AC-200 clicking the current kind only closes (K3)", () => {
    it("closes without writing, bumping rev, toasting; the model stays byte-identical", async () => {
        const { container, store, plugin } = await setup(createSampleModel());
        const before = modelJson(store);
        const revBefore = store.getState().file.rev;
        const savesBefore = plugin.saveCalls;

        await openPicker(container, "e-order-items", 300, 200);
        const current = itemOf(container, "COMPOSITION");
        expect(current.getAttribute("aria-checked")).toBe("true");
        await fireEvent.click(current);
        await waitFor(() => expect(queryByTestId(container, "kind-menu")).toBeNull());

        await wait(40);
        expect(modelJson(store)).toBe(before);
        expect(store.getState().file.rev).toBe(revBefore);
        expect(plugin.saveCalls).toBe(savesBefore);
        expect(toastText(container)).toBe("");
        // The relation stays selected.
        expect(edgeGroup(container, "e-order-items").classList.contains("is-selected")).toBe(true);
    });
});

// ---- AC-201: Esc / outside click (K4 / K5) -------------------------------------------------

describe("AC-201 Esc and outside clicks close the picker (K4 / K5)", () => {
    it("Esc closes without changing the kind or toasting and keeps the selection", async () => {
        const { container, store } = await setup(createSampleModel());
        const before = modelJson(store);
        await openPicker(container, "e-order-items", 300, 200);
        await fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
        await waitFor(() => expect(queryByTestId(container, "kind-menu")).toBeNull());
        expect(modelJson(store)).toBe(before);
        expect(toastText(container)).toBe("");
        expect(edgeGroup(container, "e-order-items").classList.contains("is-selected")).toBe(true);
    });

    it("the global Esc handler also closes the picker when focus is not on a menu item", async () => {
        const { container, store } = await setup(createSampleModel());
        const before = modelJson(store);
        await openPicker(container, "e-order-items", 300, 200);
        await fireEvent.keyDown(window, { key: "Escape" });
        await waitFor(() => expect(queryByTestId(container, "kind-menu")).toBeNull());
        expect(modelJson(store)).toBe(before);
        expect(toastText(container)).toBe("");
    });

    it("mousedown outside closes; mousedown inside the picker keeps it open and does not move focus", async () => {
        const { container } = await setup(createSampleModel());
        await openPicker(container, "e-order-items", 300, 200);
        const current = itemOf(container, "COMPOSITION");
        expect(document.activeElement).toBe(current);
        await fireEvent.mouseDown(kindMenuOf(container));
        expect(queryByTestId(container, "kind-menu")).not.toBeNull();
        await fireEvent.mouseDown(byTestId(container, "kind-target"));
        expect(queryByTestId(container, "kind-menu")).not.toBeNull();
        // Pressing another item (even a mouse press that would normally move focus) is default-prevented:
        // focus stays script-managed on the current item.
        const pressed = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
        itemOf(container, "AGGREGATION").dispatchEvent(pressed);
        expect(pressed.defaultPrevented).toBe(true);
        expect(document.activeElement).toBe(current);
        await fireEvent.mouseDown(document.body);
        await waitFor(() => expect(queryByTestId(container, "kind-menu")).toBeNull());
        expect(toastText(container)).toBe("");
    });

    it("focus moving out of the picker closes it; focus staying inside keeps it open", async () => {
        const { container } = await setup(createSampleModel());
        await openPicker(container, "e-order-items", 300, 200);
        // Focus to another item inside the picker: stays open.
        await fireEvent.focusOut(document.activeElement as Element, { relatedTarget: itemOf(container, "AGGREGATION") });
        expect(queryByTestId(container, "kind-menu")).not.toBeNull();
        // Focus to something outside (or nothing): closes.
        await fireEvent.focusOut(document.activeElement as Element, { relatedTarget: document.body });
        await waitFor(() => expect(queryByTestId(container, "kind-menu")).toBeNull());
    });

    it("deleting the relation behind the open picker closes it (dangling guard)", async () => {
        const { container, store } = await setup(kindFixture(defaultRelations()));
        await openPicker(container, "r-cc", 300, 200);
        store.update((m) => {
            m.relations = m.relations.filter((r) => r.id !== "r-cc");
        });
        await waitFor(() => expect(queryByTestId(container, "kind-menu")).toBeNull());
    });

    it("clicking blank canvas closes the picker and still deselects; the press is a normal first click", async () => {
        const { container, store } = await setup(createSampleModel());
        const before = modelJson(store);
        const svg = container.querySelector(".uml-diagram") as Element;
        await openPicker(container, "e-order-items", 300, 200);
        clock += 10000;
        await fireEvent.pointerDown(svg, { button: 0, clientX: 700, clientY: 520 });
        await fireEvent.mouseDown(svg);
        await fireEvent.pointerUp(window, { clientX: 700, clientY: 520 });
        await waitFor(() => expect(queryByTestId(container, "kind-menu")).toBeNull());
        // The click still took effect: nothing is selected (model info form) and no create menu opened.
        expect(container.querySelector('.uml-diagram [data-edge].is-selected')).toBeNull();
        expect(queryByTestId(container, "create-menu")).toBeNull();
        expect(container.querySelector('input[data-bind="model.name"]')).not.toBeNull();
        expect(modelJson(store)).toBe(before);
    });

    it("clicking another relation closes the old picker and selects it; double-clicking it opens its own picker", async () => {
        const { container } = await setup(kindFixture(defaultRelations()));
        await openPicker(container, "r-cc", 300, 200);
        expect(kindItems(container)).toHaveLength(7);

        clock += 10000;
        await fireEvent.pointerDown(edgeHalo(container, "r-ci"), { button: 0, clientX: 500, clientY: 360 });
        await fireEvent.mouseDown(edgeHalo(container, "r-ci"));
        await fireEvent.pointerUp(window, { clientX: 500, clientY: 360 });
        await waitFor(() => expect(queryByTestId(container, "kind-menu")).toBeNull());
        expect(edgeGroup(container, "r-ci").classList.contains("is-selected")).toBe(true);
        expect(edgeGroup(container, "r-cc").classList.contains("is-selected")).toBe(false);
        expect(byTestId(container, "form-title").textContent).toBe("A ──▷ 接口一");

        // Double-clicking the other relation opens its own picker (class → interface: 4 options).
        const menu = await openPicker(container, "r-ci", 500, 360);
        expect(menu.getAttribute("aria-label")).toBe("切换关系类型：A → 接口一");
        expect(itemKinds(container)).toEqual(["REALIZATION", "ASSOCIATION", "DIRECTED_ASSOCIATION", "DEPENDENCY", "__note"]);
        expect(itemOf(container, "REALIZATION").getAttribute("aria-checked")).toBe("true");
    });
});

// ---- AC-202: keyboard navigation (K6) ------------------------------------------------------

describe("AC-202 keyboard navigation (K6)", () => {
    it("↑ ↓ cycle enabled items, Home / End jump, Enter and Space pick, Esc closes, Tab closes", async () => {
        const { container, store } = await setup(kindFixture(defaultRelations()));
        // r-cc is ASSOCIATION: [INHERITANCE, ASSOCIATION, DIRECTED_ASSOCIATION, AGGREGATION, COMPOSITION, DEPENDENCY, __note] (0.9.0 B1: the note item joins the cycle).
        await openPicker(container, "r-cc", 300, 200);
        const focusName = () => document.activeElement?.getAttribute("data-kind");

        expect(focusName()).toBe("ASSOCIATION");
        await fireEvent.keyDown(document.activeElement as Element, { key: "ArrowDown" });
        expect(focusName()).toBe("DIRECTED_ASSOCIATION");
        await fireEvent.keyDown(document.activeElement as Element, { key: "ArrowDown" });
        expect(focusName()).toBe("AGGREGATION");
        await fireEvent.keyDown(document.activeElement as Element, { key: "ArrowUp" });
        expect(focusName()).toBe("DIRECTED_ASSOCIATION");
        await fireEvent.keyDown(document.activeElement as Element, { key: "End" });
        expect(focusName()).toBe("__note");
        await fireEvent.keyDown(document.activeElement as Element, { key: "Home" });
        expect(focusName()).toBe("INHERITANCE");
        await fireEvent.keyDown(document.activeElement as Element, { key: "ArrowDown" });
        expect(focusName()).toBe("ASSOCIATION");
        await fireEvent.keyDown(document.activeElement as Element, { key: "ArrowUp" });
        expect(focusName()).toBe("INHERITANCE");
        await fireEvent.keyDown(document.activeElement as Element, { key: "ArrowUp" });
        expect(focusName()).toBe("__note");

        // Enter picks the focused item → switch + close + toast.
        await fireEvent.keyDown(document.activeElement as Element, { key: "Home" });
        await fireEvent.keyDown(document.activeElement as Element, { key: "ArrowDown" });
        await fireEvent.keyDown(document.activeElement as Element, { key: "ArrowDown" });
        expect(focusName()).toBe("DIRECTED_ASSOCIATION");
        await fireEvent.keyDown(document.activeElement as Element, { key: "Enter" });
        await waitFor(() => expect(queryByTestId(container, "kind-menu")).toBeNull());
        expect(store.getState().file.model.relations.find((r) => r.id === "r-cc")?.kind).toBe("DIRECTED_ASSOCIATION");
        expect(toastText(container)).toBe("已将关系类型切换为「有向关联」");

        // Space picks as well (open a fresh picker, focus INHERITANCE via Home, Space).
        await openPicker(container, "r-cc", 300, 200);
        await fireEvent.keyDown(document.activeElement as Element, { key: "Home" });
        await fireEvent.keyDown(document.activeElement as Element, { key: " " });
        await waitFor(() => expect(queryByTestId(container, "kind-menu")).toBeNull());
        expect(store.getState().file.model.relations.find((r) => r.id === "r-cc")?.kind).toBe("INHERITANCE");
        expect(toastText(container)).toBe("已将关系类型切换为「继承」");

        // Esc closes without a change; Tab closes without a change.
        await openPicker(container, "r-cc", 300, 200);
        await fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
        await waitFor(() => expect(queryByTestId(container, "kind-menu")).toBeNull());
        expect(store.getState().file.model.relations.find((r) => r.id === "r-cc")?.kind).toBe("INHERITANCE");
        await openPicker(container, "r-cc", 300, 200);
        await fireEvent.keyDown(document.activeElement as Element, { key: "Tab" });
        await waitFor(() => expect(queryByTestId(container, "kind-menu")).toBeNull());
        expect(store.getState().file.model.relations.find((r) => r.id === "r-cc")?.kind).toBe("INHERITANCE");
    });

    it("Delete while the picker is open still goes through the existing confirm (which closes the picker); Ctrl+zoom is not blocked", async () => {
        const { container } = await setup(kindFixture(defaultRelations()));
        await openPicker(container, "r-cc", 300, 200);
        // Ctrl+= zoom is not blocked while the picker is open; the picker stays open (fixed positioning).
        await fireEvent.keyDown(document.activeElement as Element, { key: "=", ctrlKey: true });
        await waitFor(() => expect(byTestId(container, "zoom-pct").textContent).toBe("125%"));
        expect(queryByTestId(container, "kind-menu")).not.toBeNull();

        // Delete opens the relation delete confirm and the picker closes first.
        await fireEvent.keyDown(document.activeElement as Element, { key: "Delete" });
        await waitFor(() => expect(queryByTestId(container, "kind-menu")).toBeNull());
        expect(queryByTestId(container, "confirm-dialog")).not.toBeNull();
        expect(byTestId(container, "confirm-dialog").textContent).toContain("删除这条「关联」关系");
    });
});

// ---- AC-203: only endpoint-legal kinds are listed (K7 / K8) --------------------------------

describe("AC-203 the picker lists only endpoint-legal kinds, same order as the right panel (K7 / K8)", () => {
    it("class→class 6, class→interface 4, interface→class 3, interface→interface 3", async () => {
        const { container } = await setup(kindFixture(defaultRelations()));

        await openPicker(container, "r-cc", 300, 200);
        expect(itemKinds(container)).toEqual(["INHERITANCE", "ASSOCIATION", "DIRECTED_ASSOCIATION", "AGGREGATION", "COMPOSITION", "DEPENDENCY", "__note"]);
        await fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
        await waitFor(() => expect(queryByTestId(container, "kind-menu")).toBeNull());

        // class → interface (A → 接口一): realization / association / directed association / dependency only.
        await openPicker(container, "r-ci", 500, 360);
        expect(itemKinds(container)).toEqual(["REALIZATION", "ASSOCIATION", "DIRECTED_ASSOCIATION", "DEPENDENCY", "__note"]);
        expect(itemKinds(container)).not.toContain("INHERITANCE");
        expect(itemKinds(container)).not.toContain("AGGREGATION");
        expect(itemKinds(container)).not.toContain("COMPOSITION");
        expect(document.activeElement).toBe(itemOf(container, "REALIZATION"));
        await fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
        await waitFor(() => expect(queryByTestId(container, "kind-menu")).toBeNull());

        // interface → class (接口一 → C): 3 options.
        await openPicker(container, "r-ic", 500, 360);
        expect(itemKinds(container)).toEqual(["ASSOCIATION", "DIRECTED_ASSOCIATION", "DEPENDENCY", "__note"]);
        await fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
        await waitFor(() => expect(queryByTestId(container, "kind-menu")).toBeNull());

        // interface → interface (接口一 → 接口二): 3 options.
        await openPicker(container, "r-ii", 700, 300);
        expect(itemKinds(container)).toEqual(["ASSOCIATION", "DIRECTED_ASSOCIATION", "DEPENDENCY", "__note"]);
    });

    it("matches allowedRelationKinds() for every endpoint-kind combination", () => {
        expect(allowedRelationKinds("class", "class")).toEqual(["INHERITANCE", "ASSOCIATION", "DIRECTED_ASSOCIATION", "AGGREGATION", "COMPOSITION", "DEPENDENCY"]);
        expect(allowedRelationKinds("class", "interface")).toEqual(["REALIZATION", "ASSOCIATION", "DIRECTED_ASSOCIATION", "DEPENDENCY"]);
        expect(allowedRelationKinds("interface", "class")).toEqual(["ASSOCIATION", "DIRECTED_ASSOCIATION", "DEPENDENCY"]);
        expect(allowedRelationKinds("interface", "interface")).toEqual(["ASSOCIATION", "DIRECTED_ASSOCIATION", "DEPENDENCY"]);
    });
});

// ---- AC-204: duplicate kinds are greyed out (K10) ------------------------------------------

describe("AC-204 a same-kind same-direction relation greys out that option (K10)", () => {
    // r-cc is a→b ASSOCIATION; r-cc-dup is a→b DEPENDENCY (blocks DEPENDENCY); r-rev is b→a DEPENDENCY (reverse ≠ duplicate).
    function duplicateFixture(): Model {
        return kindFixture([
            rel("r-cc", "a", "b", "ASSOCIATION"),
            rel("r-cc-dup", "a", "b", "DEPENDENCY"),
            rel("r-rev", "b", "a", "DEPENDENCY")
        ]);
    }

    it("aria-disabled + grey style + note + title; not a native disabled button; clicking it does nothing", async () => {
        const { container, store } = await setup(duplicateFixture());
        const before = modelJson(store);
        await openPicker(container, "r-cc", 300, 200);

        const dep = itemOf(container, "DEPENDENCY");
        expect(dep.getAttribute("aria-disabled")).toBe("true");
        expect(dep.classList.contains("is-disabled")).toBe(true);
        expect(dep.hasAttribute("disabled")).toBe(false);
        expect(dep.querySelector(".uml-kind-note")?.textContent).toBe("已存在相同关系");
        expect(dep.getAttribute("title")).toBe("已存在相同的「依赖」关系，不能重复");
        // The reverse-direction relation does not disable either direction's kinds beyond the forward duplicate.
        expect(itemOf(container, "AGGREGATION").getAttribute("aria-disabled")).toBeNull();
        expect(itemOf(container, "INHERITANCE").getAttribute("aria-disabled")).toBeNull();

        // Mouse click on the greyed item: stays open, focus stays on the current item, no toast, no change.
        const current = itemOf(container, "ASSOCIATION");
        expect(document.activeElement).toBe(current);
        await fireEvent.click(dep);
        await waitFor(() => expect(queryByTestId(container, "kind-menu")).not.toBeNull());
        expect(document.activeElement).toBe(current);
        expect(toastText(container)).toBe("");
        expect(modelJson(store)).toBe(before);
        expect(store.getState().file.model.relations).toHaveLength(3);
    });

    it("keyboard navigation skips greyed items (cycle, Home/End, and Enter picks the next enabled one)", async () => {
        const { container, store } = await setup(duplicateFixture());
        await openPicker(container, "r-cc", 300, 200);
        // Enabled order: INHERITANCE, ASSOCIATION(current), DIRECTED_ASSOCIATION, AGGREGATION, COMPOSITION, __note (DEPENDENCY skipped; 0.9.0 B1 note item last).
        const focusName = () => document.activeElement?.getAttribute("data-kind");
        expect(focusName()).toBe("ASSOCIATION");
        await fireEvent.keyDown(document.activeElement as Element, { key: "ArrowDown" });
        expect(focusName()).toBe("DIRECTED_ASSOCIATION");
        await fireEvent.keyDown(document.activeElement as Element, { key: "ArrowDown" });
        expect(focusName()).toBe("AGGREGATION");
        await fireEvent.keyDown(document.activeElement as Element, { key: "ArrowDown" });
        expect(focusName()).toBe("COMPOSITION");
        await fireEvent.keyDown(document.activeElement as Element, { key: "ArrowDown" });
        expect(focusName()).toBe("__note");
        await fireEvent.keyDown(document.activeElement as Element, { key: "ArrowDown" });
        expect(focusName()).toBe("INHERITANCE");
        await fireEvent.keyDown(document.activeElement as Element, { key: "ArrowUp" });
        expect(focusName()).toBe("__note");
        await fireEvent.keyDown(document.activeElement as Element, { key: "ArrowUp" });
        expect(focusName()).toBe("COMPOSITION");
        await fireEvent.keyDown(document.activeElement as Element, { key: "ArrowUp" });
        expect(focusName()).toBe("AGGREGATION");
        await fireEvent.keyDown(document.activeElement as Element, { key: "ArrowUp" });
        expect(focusName()).toBe("DIRECTED_ASSOCIATION");
        await fireEvent.keyDown(document.activeElement as Element, { key: "ArrowUp" });
        expect(focusName()).toBe("ASSOCIATION");
        await fireEvent.keyDown(document.activeElement as Element, { key: "ArrowUp" });
        expect(focusName()).toBe("INHERITANCE");
        await fireEvent.keyDown(document.activeElement as Element, { key: "End" });
        expect(focusName()).toBe("__note");
        await fireEvent.keyDown(document.activeElement as Element, { key: "Home" });
        expect(focusName()).toBe("INHERITANCE");

        // From the end (__note), ↓ wraps to INHERITANCE; ↓ then walks INHERITANCE → ASSOCIATION → DIRECTED_ASSOCIATION (never DEPENDENCY).
        await fireEvent.keyDown(document.activeElement as Element, { key: "End" });
        await fireEvent.keyDown(document.activeElement as Element, { key: "ArrowDown" });
        expect(focusName()).toBe("INHERITANCE");
        await fireEvent.keyDown(document.activeElement as Element, { key: "ArrowDown" });
        expect(focusName()).toBe("ASSOCIATION");
        await fireEvent.keyDown(document.activeElement as Element, { key: "ArrowDown" });
        expect(focusName()).toBe("DIRECTED_ASSOCIATION");
        await fireEvent.keyDown(document.activeElement as Element, { key: "Enter" });
        await waitFor(() => expect(queryByTestId(container, "kind-menu")).toBeNull());
        expect(store.getState().file.model.relations.find((r) => r.id === "r-cc")?.kind).toBe("DIRECTED_ASSOCIATION");
    });
});

// ---- AC-205: shared validation & defensive failure (K11 / K19) -----------------------------

describe("AC-205 shared updateRelation path and defensive rejection (K11 / K19)", () => {
    it("data layer: updateRelation rejects duplicate / illegal kinds with the shared reasons and leaves the model untouched", () => {
        const model = kindFixture([
            rel("r-cc", "a", "b", "ASSOCIATION"),
            rel("r-dup", "a", "b", "DEPENDENCY"),
            rel("r-rev", "b", "a", "DEPENDENCY")
        ]);
        const snapshot = JSON.stringify(model);
        // Duplicate (same kind, same direction).
        expect(updateRelation(model, "r-cc", { kind: "DEPENDENCY" })).toEqual({
            ok: false,
            reason: "已存在相同的「依赖」关系（A → B）"
        });
        expect(JSON.stringify(model)).toBe(snapshot);
        // Reverse direction is not a duplicate.
        expect(updateRelation(model, "r-rev", { kind: "ASSOCIATION" })).toMatchObject({ ok: true });
        // Endpoint rule violation (e.g. class → interface cannot be AGGREGATION / INHERITANCE / COMPOSITION).
        const model2 = kindFixture([rel("r-ci", "a", "i1", "ASSOCIATION")]);
        expect(updateRelation(model2, "r-ci", { kind: "AGGREGATION" })).toEqual({
            ok: false,
            reason: "「聚合/组合」只能从类指向类"
        });
        expect(updateRelation(model2, "r-ci", { kind: "INHERITANCE" })).toEqual({
            ok: false,
            reason: "「继承」只能从类指向类"
        });
        // Same kind → ok, no observable change.
        const same = updateRelation(model2, "r-ci", { kind: "ASSOCIATION" });
        expect(same.ok).toBe(true);
        expect(model2.relations[0].kind).toBe("ASSOCIATION");
    });

    it("picker: a duplicate that appears while the picker is open is rejected with the right-panel toast, the picker stays open and another legal kind can still be picked", async () => {
        const { container, store } = await setup(kindFixture([rel("r-cc", "a", "b", "ASSOCIATION")]));
        await openPicker(container, "r-cc", 300, 200);

        // Model changes behind the open picker: a same-direction ASSOCIATION duplicate appears.
        // AGGREGATION is still shown enabled by the snapshot, so clicking it hits the defensive validation.
        store.update((m) => {
            m.relations.push(rel("r-new-agg", "a", "b", "AGGREGATION"));
        });
        await waitFor(() => expect(container.querySelectorAll(".uml-diagram .uml-edge-group")).toHaveLength(2));

        await fireEvent.click(itemOf(container, "AGGREGATION"));
        await waitFor(() => expect(toastText(container)).toBe("不能改为该类型：已存在相同的「聚合」关系（A → B）"));
        // Picker stays open, the relation is unchanged, and the external duplicate is untouched.
        expect(queryByTestId(container, "kind-menu")).not.toBeNull();
        expect(store.getState().file.model.relations.find((r) => r.id === "r-cc")?.kind).toBe("ASSOCIATION");
        expect(store.getState().file.model.relations).toHaveLength(2);

        // Another legal kind can still be picked: switch to DEPENDENCY → closes + toast.
        await fireEvent.click(itemOf(container, "DEPENDENCY"));
        await waitFor(() => expect(queryByTestId(container, "kind-menu")).toBeNull());
        expect(toastText(container)).toBe("已将关系类型切换为「依赖」");
        expect(store.getState().file.model.relations.find((r) => r.id === "r-cc")?.kind).toBe("DEPENDENCY");
    });

    it("the right-panel select still shares the same failure copy (duplicate → toast + value restored)", async () => {
        const { container } = await setup(
            kindFixture([rel("r-cc", "a", "b", "ASSOCIATION"), rel("r-dup", "a", "b", "DEPENDENCY")])
        );
        await fireEvent.pointerDown(edgeHalo(container, "r-cc"), { button: 0, clientX: 300, clientY: 200 });
        const select = container.querySelector('select[data-bind-change="edge.kind"]') as HTMLSelectElement;
        await fireEvent.change(select, { target: { value: "DEPENDENCY" } });
        expect(toastText(container)).toBe("不能改为该类型：已存在相同的「依赖」关系（A → B）");
        expect(select.value).toBe("ASSOCIATION");
    });
});

// ---- AC-206: preservation matrix (K9) ------------------------------------------------------

describe("AC-206 switching keeps id, endpoints, label, multiplicities, manual route, notes and association class (K9)", () => {
    const ROUTE: RoutePoint[] = [
        { x: 330, y: 140 },
        { x: 330, y: 300 }
    ];
    const NOTE = { id: "nt-1", text: "挂靠备注", targetKind: "relation" as const, targetId: "r-cc" };

    function preservationModel(): Model {
        const model = kindFixture(
            [
                rel("r-cc", "a", "b", "ASSOCIATION", {
                    label: "订单项",
                    fromMultiplicity: "1",
                    toMultiplicity: "0..*",
                    associationClassId: "c"
                })
            ],
            { "r-cc": ROUTE.map((p) => ({ ...p })) },
            [{ ...NOTE }]
        );
        return model;
    }

    it("keeps everything except kind, including manual route handles, label, multiplicities, note and association-class dash", async () => {
        const { container, store } = await setup(preservationModel());
        const before = JSON.parse(JSON.stringify(store.getState().file.model));

        await openPicker(container, "r-cc", 330, 200);
        await fireEvent.click(itemOf(container, "COMPOSITION"));
        await waitFor(() => expect(queryByTestId(container, "kind-menu")).toBeNull());
        expect(toastText(container)).toBe("已将关系类型切换为「组合」");

        const after = store.getState().file.model;
        const relation = after.relations.find((r) => r.id === "r-cc")!;
        expect(relation.kind).toBe("COMPOSITION");
        expect(relation.id).toBe("r-cc");
        expect(relation.fromId).toBe("a");
        expect(relation.toId).toBe("b");
        expect(relation.label).toBe("订单项");
        expect(relation.fromMultiplicity).toBe("1");
        expect(relation.toMultiplicity).toBe("0..*");
        expect(relation.associationClassId).toBe("c");
        expect(after.relations).toHaveLength(1);
        // Manual route points untouched; notes untouched.
        expect(after.layout?.relations?.["r-cc"]).toEqual(before.layout.relations["r-cc"]);
        expect(after.notes).toEqual(before.notes);
        // Nothing else in the model changed (classifiers, packages, other layout).
        expect(after.layout?.classifiers).toEqual(before.layout.classifiers);
        expect(Object.keys(relation).sort()).toEqual(Object.keys(before.relations[0]).sort());
        expect(validateModel(after)).toEqual([]);

        // Preview keeps handles, label, multiplicities, association-class dash.
        expect(handles(container)).toHaveLength(2);
        expect(edgeGroup(container, "r-cc").querySelector(".uml-edge-label")?.textContent).toBe("订单项");
        const mults = Array.from(edgeGroup(container, "r-cc").querySelectorAll(".uml-edge-mult")).map((el) => el.textContent);
        expect(mults).toEqual(["1", "0..*"]);
        expect(edgeGroup(container, "r-cc").querySelector(".uml-assoc-line")).not.toBeNull();
        expect(edgeGroup(container, "r-cc").getAttribute("data-kind")).toBe("COMPOSITION");
        // Still selected; the form title arrow and badge follow the new kind.
        expect(edgeGroup(container, "r-cc").classList.contains("is-selected")).toBe(true);
        expect(container.querySelector(".uml-fkind")?.textContent).toContain("组合");
        expect(byTestId(container, "form-title").textContent).toBe("A ◇── B");
    });

    it("export after switching: the edge style matches the new kind, manual route / port / points and other cells stay", async () => {
        const { container, store } = await setup(preservationModel());
        await openPicker(container, "r-cc", 330, 200);
        await fireEvent.click(itemOf(container, "DEPENDENCY"));
        await waitFor(() => expect(queryByTestId(container, "kind-menu")).toBeNull());
        const model = store.getState().file.model;

        const build = buildClassDiagramXml(model, { lang: "zh", modified: NOW });
        expect(validateClassXml(build.xml)).toEqual([]);
        const doc = parseXml(build.xml);
        const edge = cellById(doc, "rel-r-cc")!;
        const style = edge.getAttribute("style") ?? "";
        expect(style).toContain("edgeStyle=none;");
        expect(style).toContain(EDGE_KIND_STYLE.DEPENDENCY);
        expect(style).not.toContain(EDGE_KIND_STYLE.ASSOCIATION);
        // Manual route points and the edge value stay.
        const points = Array.from(edge.querySelectorAll("mxGeometry Array mxPoint")).map((p) => [p.getAttribute("x"), p.getAttribute("y")]);
        expect(points).toEqual([
            ["330", "140"],
            ["330", "300"]
        ]);
        // Label / multiplicity / association-class / note cells are unchanged.
        expect(cellById(doc, "rel-label-r-cc")).toBeDefined();
        expect(cellById(doc, "rel-mf-r-cc")).toBeDefined();
        expect(cellById(doc, "rel-mt-r-cc")).toBeDefined();
        expect(cellById(doc, "rel-assoc-r-cc")).toBeDefined();
        expect(cellById(doc, "note-nt-1")).toBeDefined();
        expect(cellById(doc, "note-link-nt-1")).toBeDefined();
    });
});

// ---- AC-207: hit conflicts with route drag / waypoints (K12 / K13) -------------------------

describe("AC-207 route drag and waypoint handles never conflict with the picker (K12 / K13)", () => {
    it("dragging a relation line ≥5px still reroutes, commits and never opens the picker; a quick press right after does not either", async () => {
        const { container, store } = await setup(routeFixture());
        await fireEvent.pointerDown(edgeHalo(container, "r1"), { button: 0, clientX: 336, clientY: 131 });
        await fireEvent.pointerMove(window, { clientX: 376, clientY: 191 });
        await fireEvent.pointerUp(window, { clientX: 376, clientY: 191 });
        expect(store.getState().file.model.layout?.relations?.r1).toBeDefined();
        expect(toastText(container)).toBe(TOAST_ROUTED);
        expect(queryByTestId(container, "kind-menu")).toBeNull();

        // The committed drag cleared the edge double-click timer: a press at the original spot within 450ms
        // is a fresh first click and does not open the picker.
        await press(edgeHalo(container, "r1"), 336, 131);
        expect(queryByTestId(container, "kind-menu")).toBeNull();
    });

    it("a selected relation with a manual route: double-clicking the line opens the picker and leaves the route byte-identical", async () => {
        const W: RoutePoint[] = [
            { x: 330, y: 150 },
            { x: 330, y: 280 }
        ];
        const { container, store } = await setup(routeFixture({ r1: W.map((p) => ({ ...p })) }));
        await press(edgeHalo(container, "r1"), 336, 131);
        await waitFor(() => expect(handles(container)).toHaveLength(2));
        expect(edgeGroup(container, "r1").classList.contains("is-selected")).toBe(true);

        await dblClick(edgeHalo(container, "r1"), 336, 131);
        await waitFor(() => expect(queryByTestId(container, "kind-menu")).not.toBeNull());
        expect(store.getState().file.model.layout?.relations?.r1).toEqual(W);
        expect(handles(container)).toHaveLength(2);
        expect(edgeGroup(container, "r1").classList.contains("is-selected")).toBe(true);
    });

    it("double-clicking a waypoint handle still deletes it and never opens the picker", async () => {
        const W: RoutePoint[] = [
            { x: 330, y: 150 },
            { x: 330, y: 280 }
        ];
        const { container, store } = await setup(routeFixture({ r1: W.map((p) => ({ ...p })) }));
        await press(edgeHalo(container, "r1"), 336, 131);
        await waitFor(() => expect(handles(container)).toHaveLength(2));

        await dblClick(handleHitCircle(container, "r1:0"), W[0].x, W[0].y);
        expect(queryByTestId(container, "kind-menu")).toBeNull();
        expect(queryByTestId(container, "create-menu")).toBeNull();
        expect(store.getState().file.model.layout?.relations?.r1).toEqual([W[1]]);
        expect(toastText(container)).toBe("已删除折点（走线已保存、导出同步）");

        // Deleting the last remaining handle clears the route (existing §14.3 behaviour, still no picker).
        await dblClick(handleHitCircle(container, "r1:0"), W[1].x, W[1].y);
        expect(queryByTestId(container, "kind-menu")).toBeNull();
        expect(store.getState().file.model.layout?.relations?.r1).toBeUndefined();
        expect(toastText(container)).toBe("已恢复自动走线");
    });

    it("an unselected manual-route relation double-clicked inside a handle's 10px zone does not open the picker and keeps the route", async () => {
        const W: RoutePoint[] = [
            { x: 330, y: 150 },
            { x: 330, y: 280 }
        ];
        const { container, store } = await setup(routeFixture({ r1: W.map((p) => ({ ...p })) }));
        expect(handles(container)).toHaveLength(0);

        // First press on the line at the handle location selects the relation → handles appear.
        clock += 10000;
        await press(edgeHalo(container, "r1"), W[0].x, W[0].y);
        await waitFor(() => expect(handles(container)).toHaveLength(2));
        // Second press (within 450ms, same spot) lands on the freshly shown handle → route-point hit,
        // not an edge hit: no picker, no deletion, route unchanged.
        clock += 120;
        await press(handleHitCircle(container, "r1:0"), W[0].x, W[0].y);
        clock += 10000;

        expect(queryByTestId(container, "kind-menu")).toBeNull();
        expect(store.getState().file.model.layout?.relations?.r1).toEqual(W);
        expect(handles(container)).toHaveLength(2);
        expect(toastText(container)).toBe("");
    });
});

// ---- AC-208: other double-clicks do not regress (K14) --------------------------------------

describe("AC-208 other canvas double-clicks keep their own action (K14)", () => {
    it("blank → create menu only; class name → inline rename only; member section → inline member only; never the picker", async () => {
        const { container } = await setup(createSampleModel());
        const svg = container.querySelector(".uml-diagram") as Element;

        // Blank canvas → create menu (not the kind picker).
        await dblClick(svg, 900, 620);
        await waitFor(() => expect(queryByTestId(container, "create-menu")).not.toBeNull());
        expect(queryByTestId(container, "kind-menu")).toBeNull();
        await fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
        await waitFor(() => expect(queryByTestId(container, "create-menu")).toBeNull());

        // Class name zone → inline rename.
        await dblClick(container.querySelector('[data-name-hit="node:n-product"]') as Element, 500, 100);
        await waitFor(() => expect(container.querySelector("#inline-rename")).not.toBeNull());
        expect(queryByTestId(container, "kind-menu")).toBeNull();
        await fireEvent.keyDown(container.querySelector("#inline-rename") as Element, { key: "Escape" });
        await waitFor(() => expect(container.querySelector("#inline-rename")).toBeNull());

        // Member section → inline member row.
        await dblClick(container.querySelector('[data-member-hit="node:n-product|attributes"]') as Element, 500, 130);
        await waitFor(() => expect(container.querySelector("#inline-member")).not.toBeNull());
        expect(queryByTestId(container, "kind-menu")).toBeNull();
        await fireEvent.keyDown(container.querySelector("#inline-member") as Element, { key: "Escape" });
        await waitFor(() => expect(container.querySelector("#inline-member")).toBeNull());
    });

    it("inline editing + double-click on an edge: the first click only commits the editor and counts as click 1, the second opens the picker", async () => {
        const { container, store } = await setup(createSampleModel());
        // Open the inline rename editor on n-product and type a new name.
        await dblClick(container.querySelector('[data-name-hit="node:n-product"]') as Element, 500, 100);
        await waitFor(() => expect(container.querySelector("#inline-rename")).not.toBeNull());
        const input = container.querySelector("#inline-rename") as HTMLInputElement;
        input.value = "商品 Item";
        await fireEvent.input(input);

        // First press on the relation edge: commits / closes the editor, blocks select / drag, opens no picker,
        // and counts as the first click of the edge double-click.
        clock += 10000;
        await press(edgeHalo(container, "e-item-product"), 400, 160);
        await waitFor(() => expect(container.querySelector("#inline-rename")).toBeNull());
        expect(queryByTestId(container, "kind-menu")).toBeNull();
        expect(store.getState().file.model.classifiers.find((c) => c.id === "n-product")?.name).toBe("商品 Item");
        expect(edgeGroup(container, "e-item-product").classList.contains("is-selected")).toBe(false);

        // Second press within 450ms / 6px opens the picker for that relation; no manual route is written.
        clock += 120;
        await press(edgeHalo(container, "e-item-product"), 402, 161);
        await waitFor(() => expect(queryByTestId(container, "kind-menu")).not.toBeNull());
        expect(store.getState().file.model.layout?.relations).toBeUndefined();
        expect(kindItems(container)).toHaveLength(7);
    });
});

// ---- AC-209: zoom / fullscreen / hidden panes (K15) ----------------------------------------

describe("AC-209 picker works at zoom, with hidden panes and in canvas fullscreen (K15)", () => {
    it("zoom 150%: fixed-positioned picker opens in the viewport and switches", async () => {
        const { container, store } = await setup(createSampleModel());
        await fireEvent.click(container.querySelector("#uml-zoom-in") as HTMLElement);
        await fireEvent.click(container.querySelector("#uml-zoom-in") as HTMLElement);
        expect(byTestId(container, "zoom-pct").textContent).toBe("150%");

        await openPicker(container, "e-order-items", 360, 240);
        expect(kindMenuOf(container).style.left).toBe("362px");
        expect(kindMenuOf(container).style.top).toBe("242px");
        await fireEvent.click(itemOf(container, "AGGREGATION"));
        await waitFor(() => expect(queryByTestId(container, "kind-menu")).toBeNull());
        expect(store.getState().file.model.relations.find((r) => r.id === "e-order-items")?.kind).toBe("AGGREGATION");
        expect(toastText(container)).toBe("已将关系类型切换为「聚合」");
    });

    it("hidden left / right panes: the picker opens and switches", async () => {
        const { container, store } = await setup(createSampleModel());
        await fireEvent.click(byTestId(container, "btn-pane-left"));
        await fireEvent.click(byTestId(container, "btn-pane-right"));
        await openPicker(container, "e-order-items", 300, 200);
        await fireEvent.click(itemOf(container, "AGGREGATION"));
        await waitFor(() => expect(queryByTestId(container, "kind-menu")).toBeNull());
        expect(store.getState().file.model.relations.find((r) => r.id === "e-order-items")?.kind).toBe("AGGREGATION");
    });

    it("canvas fullscreen: the picker lives inside the fullscreen root, Esc closes the picker first and only then exits fullscreen", async () => {
        const { container, store } = await setup(createSampleModel());
        await fireEvent.click(byTestId(container, "btn-canvas-fs"));
        const panel = container.querySelector(".uml-model-panel") as HTMLElement;
        await waitFor(() => expect(panel.classList.contains("uml-canvas-fs")).toBe(true));

        await openPicker(container, "e-order-items", 300, 200);
        const menu = kindMenuOf(container);
        expect(panel.contains(menu)).toBe(true);

        // First Esc: closes the picker only; fullscreen stays.
        await fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
        await waitFor(() => expect(queryByTestId(container, "kind-menu")).toBeNull());
        expect(panel.classList.contains("uml-canvas-fs")).toBe(true);

        // Re-open and switch in fullscreen (the right panel is collapsed there, the picker is the main entry).
        await openPicker(container, "e-order-items", 300, 200);
        await fireEvent.click(itemOf(container, "AGGREGATION"));
        await waitFor(() => expect(queryByTestId(container, "kind-menu")).toBeNull());
        expect(store.getState().file.model.relations.find((r) => r.id === "e-order-items")?.kind).toBe("AGGREGATION");
        expect(panel.classList.contains("uml-canvas-fs")).toBe(true);

        // Second Esc exits fullscreen.
        await fireEvent.keyDown(window, { key: "Escape" });
        await waitFor(() => expect(panel.classList.contains("uml-canvas-fs")).toBe(false));
    });
});

// ---- AC-210: narrow 390 viewport (K16) -----------------------------------------------------

describe("AC-210 narrow 390 viewport clamps the picker inside the viewport (K16)", () => {
    it("opens at the bottom-right / top-left corners inside the viewport (>= 6px) and still switches", async () => {
        Object.defineProperty(window, "innerWidth", { value: 390, configurable: true, writable: true });
        Object.defineProperty(window, "innerHeight", { value: 844, configurable: true, writable: true });
        const { container, store } = await setup(createSampleModel());

        // Bottom-right corner: clamped to viewport − default menu size (236×240) − 6.
        await openPicker(container, "e-order-items", 386, 838);
        let menu = kindMenuOf(container);
        expect(menu.style.left).toBe("148px");
        expect(menu.style.top).toBe("598px");
        await fireEvent.click(itemOf(container, "AGGREGATION"));
        await waitFor(() => expect(queryByTestId(container, "kind-menu")).toBeNull());
        expect(store.getState().file.model.relations.find((r) => r.id === "e-order-items")?.kind).toBe("AGGREGATION");
        expect(toastText(container)).toBe("已将关系类型切换为「聚合」");

        // Top-left corner: clamped to 6px on both axes.
        await openPicker(container, "e-order-items", 0, 0);
        menu = kindMenuOf(container);
        expect(menu.style.left).toBe("6px");
        expect(menu.style.top).toBe("6px");

        // Styles: 224–280px wide, max-width calc(100vw − 12px).
        const widthMatch = /\.uml-kind-menu\s*\{[^}]*\bwidth:\s*(\d+)px/.exec(scss);
        expect(widthMatch).not.toBeNull();
        const width = Number(widthMatch![1]);
        expect(width).toBeGreaterThanOrEqual(224);
        expect(width).toBeLessThanOrEqual(280);
        expect(scss).toContain("max-width: calc(100vw - 12px)");
    });
});

// ---- AC-211: dark theme / English copy -----------------------------------------------------

describe("AC-211 English copy and theme variables (K17)", () => {
    it("en-US title, aria-label, option names, duplicate note/title and switch toast align with the zh key set", async () => {
        const { container, store } = await setup(
            kindFixture([rel("r-cc", "a", "b", "ASSOCIATION"), rel("r-dup", "a", "b", "DEPENDENCY")]),
            { lang: "en_US" }
        );
        await openPicker(container, "r-cc", 300, 200);
        const menu = kindMenuOf(container);
        expect(menu.querySelector(".uml-kind-title")?.textContent).toBe("Switch relation type");
        expect(byTestId(container, "kind-target").textContent?.trim()).toBe("A → B");
        expect(menu.getAttribute("aria-label")).toBe("Switch relation type: A → B");
        expect(kindItems(container).map((el) => el.querySelector(".uml-kind-name")?.textContent)).toEqual([
            "Inheritance",
            "Association",
            "Directed association",
            "Aggregation",
            "Composition",
            "Dependency",
            "+ Add note"
        ]);
        const dep = itemOf(container, "DEPENDENCY");
        expect(dep.getAttribute("aria-disabled")).toBe("true");
        expect(dep.querySelector(".uml-kind-note")?.textContent).toBe("Same type exists");
        expect(dep.getAttribute("title")).toBe("A “Dependency” relation already exists and cannot be duplicated");

        await fireEvent.click(itemOf(container, "AGGREGATION"));
        await waitFor(() => expect(queryByTestId(container, "kind-menu")).toBeNull());
        expect(toastText(container)).toBe("Relation type switched to 「Aggregation」");
        expect(store.getState().file.model.relations.find((r) => r.id === "r-cc")?.kind).toBe("AGGREGATION");
        expect(container.querySelector(".uml-fkind")?.textContent).toContain("Aggregation");
        expect(byTestId(container, "rel-desc").textContent).toBe(enMessages["relDesc.AGGREGATION"]);

        // zh / en key sets stay aligned and the §18.7 keys hold the exact copy.
        expect(Object.keys(zhMessages).sort()).toEqual(Object.keys(enMessages).sort());
        expect(zhMessages.edgeKindPickerTitle).toBe("切换关系类型");
        expect(enMessages.edgeKindPickerTitle).toBe("Switch relation type");
        expect(zhMessages.edgeKindPickerAria).toBe("切换关系类型：{from} → {to}");
        expect(enMessages.edgeKindPickerAria).toBe("Switch relation type: {from} → {to}");
        expect(zhMessages.edgeKindDuplicateNote).toBe("已存在相同关系");
        expect(enMessages.edgeKindDuplicateNote).toBe("Same type exists");
        expect(zhMessages.edgeKindDuplicateTitle).toBe("已存在相同的「{kind}」关系，不能重复");
        expect(zhMessages.toastEdgeKindSwitched).toBe("已将关系类型切换为「{kind}」");
        expect(enMessages.toastEdgeKindSwitched).toBe("Relation type switched to 「{kind}」");
        expect(zhMessages.canvasHint).toContain("双击连线切换类型");
        expect(enMessages.canvasHint).toContain("double-click a relation to switch its type");
    });

    it("uses theme variables for surfaces / text / accent and currentColor for the glyphs", () => {
        const block = /\.uml-kind-menu\s*\{[^}]*\}/.exec(scss)?.[0] ?? "";
        expect(block).toContain("background: var(--uml-panel)");
        expect(block).toContain("color: var(--uml-ink)");
        expect(block).toContain("border: 1px solid var(--uml-line)");
        expect(scss).toContain(".uml-kind-item.is-current");
        expect(scss).toMatch(/\.uml-kind-item\.is-current\s*\{[^}]*var\(--uml-accent\)/);
        expect(scss).toMatch(/\.uml-kind-item\.is-disabled\s*\{[^}]*color:\s*var\(--uml-ink-2\)/);
        // Glyph strokes / fills use currentColor in the source (hollow markers "none"; composition marker solid currentColor).
        const src = readFileSync("src/ui/ModelPanel.svelte", "utf8");
        expect(src).toContain('stroke="currentColor"');
        expect(src).toContain('fill="currentColor"');
    });
});

// ---- AC-212 / AC-213 / AC-214 / AC-215: export, schema and selection sync ------------------

describe("AC-213 / AC-214 export style, schema and degradation", () => {
    it("every kind switch produces the matching .drawio edge style; no new fields; schema stays 4; validate/normalize stay clean", () => {
        const model = kindFixture([rel("r-cc", "a", "b", "ASSOCIATION", { label: "链接", fromMultiplicity: "1", toMultiplicity: "0..1" })]);
        for (const kind of RELATION_KINDS.filter((k) => allowedRelationKinds("class", "class").includes(k))) {
            const copy = JSON.parse(JSON.stringify(model)) as Model;
            const res = updateRelation(copy, "r-cc", { kind });
            expect(res.ok).toBe(true);
            expect(copy.relations[0].kind).toBe(kind);
            // Only the existing keys remain — no schema / field change.
            expect(Object.keys(copy.relations[0]).sort()).toEqual(["fromId", "fromMultiplicity", "id", "kind", "label", "toId", "toMultiplicity"]);
            expect(UML_SCHEMA_VERSION).toBe(4);
            expect(validateModel(copy)).toEqual([]);
            const normalized = normalizeModel(JSON.parse(JSON.stringify(copy)) as unknown);
            expect(normalized.relations[0].kind).toBe(kind);
            expect(normalized.relations).toEqual(copy.relations);
            expect(normalized.classifiers).toEqual(copy.classifiers);
            expect(normalized.layout).toEqual(copy.layout);

            const doc = parseXml(buildClassDiagramXml(copy, { lang: "zh", modified: NOW }).xml);
            const edge = cellById(doc, "rel-r-cc")!;
            const style = edge.getAttribute("style") ?? "";
            expect(style.endsWith(EDGE_KIND_STYLE[kind])).toBe(true);
            // Labels / multiplicities keep their cell ids and text.
            expect(cellById(doc, "rel-label-r-cc")).toBeDefined();
            expect(cellById(doc, "rel-mf-r-cc")).toBeDefined();
            expect(cellById(doc, "rel-mt-r-cc")).toBeDefined();
        }
    });

    it("a switched project saved to the store is identical in structure to a project created directly with that kind (no schema change)", async () => {
        const { container, store, plugin } = await setup(kindFixture([rel("r-cc", "a", "b", "ASSOCIATION")]));
        await openPicker(container, "r-cc", 300, 200);
        await fireEvent.click(itemOf(container, "COMPOSITION"));
        await waitFor(() => expect(queryByTestId(container, "kind-menu")).toBeNull());
        await waitFor(() => expect(plugin.saveCalls).toBeGreaterThan(0));
        const saved = plugin.files["projects/prj-legacy.json"] as { schemaVersion: number; model: Model };
        expect(saved.schemaVersion).toBe(4);
        expect(saved.model.relations[0].kind).toBe("COMPOSITION");
        expect(Object.keys(saved.model.relations[0]).sort()).toEqual(["fromId", "fromMultiplicity", "id", "kind", "label", "toId", "toMultiplicity"]);
        expect(JSON.parse(JSON.stringify(store.getState().file.model))).toMatchObject(saved.model);
    });
});

describe("AC-215 selection and right panel stay in sync", () => {
    it("keeps the relation selected, updates the kind select, badge and description; other selections are untouched", async () => {
        const { container, store } = await setup(kindFixture(defaultRelations()));
        // Selecting a class then double-clicking a relation → the relation becomes selected (existing first-click rule).
        await fireEvent.click(container.querySelector('[data-sel="classifier:a"]') as HTMLElement);
        expect(byTestId(container, "form-title").textContent).toBe("A");
        await openPicker(container, "r-ci", 500, 360);
        expect(byTestId(container, "form-title").textContent).toBe("A ──▷ 接口一");
        expect(container.querySelector(".uml-fkind")?.textContent).toContain("实现");

        await fireEvent.click(itemOf(container, "ASSOCIATION"));
        await waitFor(() => expect(queryByTestId(container, "kind-menu")).toBeNull());
        const relation = store.getState().file.model.relations.find((r) => r.id === "r-ci")!;
        expect(relation.kind).toBe("ASSOCIATION");
        const kindSelect = container.querySelector('select[data-bind-change="edge.kind"]') as HTMLSelectElement;
        expect(kindSelect.value).toBe("ASSOCIATION");
        expect(container.querySelector(".uml-fkind")?.textContent).toContain("关联");
        expect(byTestId(container, "rel-desc").textContent).toBe(zhMessages["relDesc.ASSOCIATION"]);
        expect(edgeGroup(container, "r-ci").classList.contains("is-selected")).toBe(true);
        // The other relations kept their kinds.
        expect(store.getState().file.model.relations.map((r) => [r.id, r.kind])).toEqual([
            ["r-cc", "ASSOCIATION"],
            ["r-ci", "ASSOCIATION"],
            ["r-ic", "ASSOCIATION"],
            ["r-ii", "DEPENDENCY"]
        ]);
    });
});
