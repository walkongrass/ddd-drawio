import { readFileSync } from "node:fs";
import { fireEvent, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildClassDiagramXml } from "@/model/drawio/classDiagram";
import { computeClassLayout } from "@/model/drawio/classLayout";
import { computeUseCaseLayout } from "@/model/drawio/useCaseLayout";
import { createSampleProjectModel } from "@/model/uml/sample";
import {
    MAX_NOTES,
    type Classifier,
    type ClassRelation,
    type Model,
    type Note,
    type PackageNode
} from "@/model/uml/types";
import { byTestId, enMessages, mountPanel, queryByTestId, wait, zhMessages } from "./helpers";

const scss = readFileSync("src/index.scss", "utf8");
const NOTE_PICK_HINT_ZH = "点击要挂备注的类 / 接口 / 限界上下文 / 连线（Esc 取消）";
const NOTE_PICK_HINT_EN = "Click a class / interface / bounded context / relation to attach the note (Esc to cancel)";
const NOTE_LIMIT_ZH = "每个工程最多 100 条备注";
const NOTE_LIMIT_EN = "At most 100 notes per project";

function pkg(id: string, name: string, parentId: string | null = null): PackageNode {
    return { id, name, parentId };
}

function cls(
    id: string,
    name: string,
    kind: "class" | "interface" = "class",
    packageId: string | null = null,
    attributes: string[] = [],
    methods: string[] = []
): Classifier {
    return {
        id,
        kind,
        packageId,
        name,
        abstract: false,
        attributes: attributes.map((text, index) => ({ id: `m-${id}-a${index + 1}`, text })),
        methods: methods.map((text, index) => ({ id: `m-${id}-m${index + 1}`, text }))
    };
}

function rel(id: string, kind: ClassRelation["kind"], fromId: string, toId: string, extra: Partial<ClassRelation> = {}): ClassRelation {
    return { id, kind, fromId, toId, label: "", fromMultiplicity: "", toMultiplicity: "", ...extra };
}

function note(id: string, text: string, targetKind: Note["targetKind"], targetId: string): Note {
    return { id, text, targetKind, targetId };
}

/**
 * 0.9.0 note-menu fixture: packages 订单 (class 订单 Order) / 支付 (interface 支付渠道 Channel, class 支付 Payment)
 * + unassigned class 优惠券 Coupon; r1 订单 → 支付 (label + multiplicities), r2 支付 → 渠道 (label).
 * Manual overrides are legal (gaps ≥ 8px) so opening the project never legalises anything.
 */
function menuFixture(notes?: Note[]): Model {
    const model: Model = {
        name: "备注菜单测试",
        packages: [pkg("p1", "订单"), pkg("p2", "支付")],
        classifiers: [
            cls("a", "订单 Order", "class", "p1", ["- id: UUID"]),
            cls("i", "支付渠道 Channel", "interface", "p2", [], ["+ pay(): void"]),
            cls("b", "支付 Payment", "class", "p2", ["- amount: Money"]),
            cls("c", "优惠券 Coupon", "class", null, ["- code: String"])
        ],
        relations: [
            rel("r1", "ASSOCIATION", "a", "b", { label: "支付", fromMultiplicity: "1", toMultiplicity: "0..*" }),
            rel("r2", "DEPENDENCY", "b", "i", { label: "调用" })
        ],
        layout: {
            packages: { p1: { x: 120, y: 120, w: 260, h: 200 }, p2: { x: 460, y: 120, w: 260, h: 220 } },
            classifiers: {
                a: { x: 24, y: 50 },
                i: { x: 24, y: 50 },
                b: { x: 24, y: 140 },
                c: { x: 120, y: 420 }
            }
        }
    };
    if (notes && notes.length > 0) {
        model.notes = notes;
    }
    return model;
}

/** Two nested packages: p1 (outer, manual 420×260) containing p1a (inner, manual relative 200, 80). */
function nestedPkgFixture(): Model {
    return {
        name: "嵌套限界上下文画布",
        packages: [pkg("p1", "订单"), pkg("p1a", "子限界上下文", "p1")],
        classifiers: [],
        relations: [],
        layout: { packages: { p1: { x: 100, y: 100, w: 420, h: 260 }, p1a: { x: 200, y: 80 } } }
    };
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

async function setup(model: Model, options: { lang?: "zh_CN" | "en_US" } = {}) {
    const mounted = await mountPanel({ model, debounceMs: 5, lang: options.lang });
    const svg = mounted.container.querySelector(".uml-diagram") as SVGSVGElement;
    const layout = computeClassLayout(model, "zh");
    mockSvgRect(svg, layout.width, layout.height);
    return { ...mounted, svg, layout };
}

function modelOf(store: { getState(): { file: { model: Model } } }): Model {
    return store.getState().file.model;
}

function notesOf(store: { getState(): { file: { model: Model } } }): Note[] {
    return modelOf(store).notes ?? [];
}

function toastText(container: HTMLElement): string {
    return (byTestId(container, "toast").textContent ?? "").trim();
}

function hintBar(container: HTMLElement): HTMLElement | null {
    return queryByTestId(container, "note-pick-hint");
}

function scrollEl(container: HTMLElement): HTMLElement {
    return container.querySelector(".uml-canvas-scroll") as HTMLElement;
}

function isPicking(container: HTMLElement): boolean {
    return hintBar(container) !== null || scrollEl(container).classList.contains("is-note-pick");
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

function noteFormInput(container: HTMLElement): HTMLInputElement {
    return container.querySelector('#uml-form input[data-bind="note.text"]') as HTMLInputElement;
}

function assertNoteFormFocused(container: HTMLElement, targetLabel: string, text = "新备注"): HTMLInputElement {
    expect(byTestId(container, "form-title").textContent).toBe("备注");
    expect(byTestId(container, "note-target").textContent).toContain(`挂靠：${targetLabel}`);
    const input = noteFormInput(container);
    expect(input).not.toBeNull();
    expect(input.value).toBe(text);
    expect(document.activeElement).toBe(input);
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe(text.length);
    return input;
}

function assertCanvasNote(container: HTMLElement, id: string, text = "新备注"): void {
    const group = container.querySelector(`.uml-diagram .uml-note[data-note="${id}"]`);
    expect(group).not.toBeNull();
    expect(group?.textContent?.trim()).toBe(text);
    expect(container.querySelector(`.uml-diagram .uml-note-link-halo[data-note-link="${id}"]`)).not.toBeNull();
}

let clock = 1000;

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
});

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

/** Double-clicks a relation line → class relation kind picker (r1/r2). */
async function openKindMenu(container: HTMLElement, relationId = "r1"): Promise<HTMLElement> {
    await dblClick(edgeHalo(container, relationId), 300, 200);
    await waitFor(() => expect(queryByTestId(container, "kind-menu")).not.toBeNull());
    return byTestId(container, "kind-menu");
}

/** Double-clicks the blank top-left corner of the class canvas → top-level create menu (pkgId null). */
async function openTopCreateMenu(container: HTMLElement, svg: Element): Promise<HTMLElement> {
    await dblClick(svg, 40, 40);
    await waitFor(() => expect(queryByTestId(container, "create-menu")).not.toBeNull());
    return byTestId(container, "create-menu");
}

/** Double-clicks inside package p1 (blank area, away from node a) → package create menu (pkgId "p1"). */
async function openPkgCreateMenu(container: HTMLElement, layout: ReturnType<typeof computeClassLayout>): Promise<HTMLElement> {
    const box = layout.pkgBoxes.p1;
    const x = Math.round(box.x + box.w - 24);
    const y = Math.round(box.y + box.h - 16);
    const pkgBox = container.querySelector('.uml-diagram .uml-pkg-frame[data-pkg="p1"] .uml-pkg-box') as Element;
    await dblClick(pkgBox, x, y);
    await waitFor(() => expect(queryByTestId(container, "create-menu")).not.toBeNull());
    return byTestId(container, "create-menu");
}

function createNoteItem(container: HTMLElement): HTMLButtonElement {
    return container.querySelector('[data-testid="create-note-item"]') as HTMLButtonElement;
}

function kindNoteItem(container: HTMLElement): HTMLButtonElement {
    return byTestId(container, "kind-note-item") as HTMLButtonElement;
}

/** Opens the top-level create menu and clicks its 「＋ 添加备注」 item → enters the pick state. */
async function enterPickFromTopMenu(container: HTMLElement, svg: Element): Promise<void> {
    await openTopCreateMenu(container, svg);
    await fireEvent.click(createNoteItem(container));
    await waitFor(() => expect(hintBar(container)).not.toBeNull());
}

// ============================================================================================
// B1 — double-click relation menu「＋ 添加备注」 (class relations only, §22.3.2, AC-322 / AC-323)
// ============================================================================================

describe("B1 relation kind picker「＋ 添加备注」(§22.3.2, AC-322)", () => {
    it("class menus get a separator + plain menuitem at the bottom; clicking creates a default note on that relation", async () => {
        const { container, store, plugin } = await setup(menuFixture());
        const beforeClassifiers = JSON.stringify(modelOf(store).classifiers);
        await openKindMenu(container, "r1");

        const item = kindNoteItem(container);
        expect(item).not.toBeNull();
        expect(item.tagName).toBe("BUTTON");
        expect(item.getAttribute("type")).toBe("button");
        expect(item.getAttribute("role")).toBe("menuitem");
        expect(item.getAttribute("data-kind")).toBe("__note");
        expect(item.getAttribute("aria-checked")).toBeNull();
        expect(item.className).toContain("uml-kind-item");
        expect(item.className).not.toContain("is-current");
        expect(item.textContent?.trim()).toBe("＋ 添加备注");
        expect(item.previousElementSibling?.classList.contains("uml-kind-sep")).toBe(true);
        // It is the last item in the picker (after the six class→class kinds).
        const allItems = Array.from(byTestId(container, "kind-menu").querySelectorAll(".uml-kind-item"));
        expect(allItems[allItems.length - 1]).toBe(item);
        expect(allItems).toHaveLength(7);

        await fireEvent.click(item);
        await waitFor(() => expect(queryByTestId(container, "kind-menu")).toBeNull());

        // Same path as the right-panel ＋ 添加备注: default text, selected + focused note form, canvas label + link.
        const notes = notesOf(store);
        expect(notes).toHaveLength(1);
        const created = notes[0];
        expect(created.id.startsWith("nt-")).toBe(true);
        expect(created).toMatchObject({ text: "新备注", targetKind: "relation", targetId: "r1" });
        const input = assertNoteFormFocused(container, "关系 · 订单 Order ── 支付 Payment");
        expect(input.value).toBe("新备注");
        assertCanvasNote(container, created.id);
        expect(toastText(container)).toBe("");
        expect(isPicking(container)).toBe(false);
        expect(JSON.stringify(modelOf(store).classifiers)).toBe(beforeClassifiers);
        // No relation / route / layout change: only the note was added.
        expect(modelOf(store).layout?.relations).toBeUndefined();
        expect(edgeGroup(container, "r1").classList.contains("is-selected")).toBe(false);
        // Export sync: the note cells are in the .drawio output.
        const xml = buildClassDiagramXml(modelOf(store), { lang: "zh", modified: "2026-12-21T00:00:00.000Z" }).xml;
        expect(xml).toContain(`id="note-${created.id}"`);
        expect(xml).toContain(`id="note-link-${created.id}"`);
        // Saved after the debounce.
        await wait(20);
        const saved = plugin.files["projects/prj-legacy.json"] as { model: Model };
        expect(saved.model.notes).toHaveLength(1);
    });

    it("keyboard: the note item joins ↑ ↓ / Home / End; Enter and Space trigger it; Esc closes without creating", async () => {
        // Enter on the focused note item (End jumps to the last enabled item).
        const a = await setup(menuFixture());
        await openKindMenu(a.container, "r1");
        await fireEvent.keyDown(document.activeElement as Element, { key: "End" });
        expect((document.activeElement as HTMLElement).getAttribute("data-kind")).toBe("__note");
        await fireEvent.keyDown(document.activeElement as Element, { key: "Enter" });
        await waitFor(() => expect(queryByTestId(a.container, "kind-menu")).toBeNull());
        expect(notesOf(a.store)).toHaveLength(1);
        expect(notesOf(a.store)[0]).toMatchObject({ targetKind: "relation", targetId: "r1", text: "新备注" });

        // Space on the note item (Home then ↑ wraps to the last item = the note item).
        const b = await setup(menuFixture());
        await openKindMenu(b.container, "r1");
        await fireEvent.keyDown(document.activeElement as Element, { key: "Home" });
        expect((document.activeElement as HTMLElement).getAttribute("data-kind")).toBe("INHERITANCE");
        await fireEvent.keyDown(document.activeElement as Element, { key: "ArrowUp" });
        expect((document.activeElement as HTMLElement).getAttribute("data-kind")).toBe("__note");
        await fireEvent.keyDown(document.activeElement as Element, { key: " " });
        await waitFor(() => expect(queryByTestId(b.container, "kind-menu")).toBeNull());
        expect(notesOf(b.store)).toHaveLength(1);
        expect(notesOf(b.store)[0]).toMatchObject({ targetKind: "relation", targetId: "r1", text: "新备注" });

        // Esc with the note item focused only closes the picker (no note written).
        const c = await setup(menuFixture());
        await openKindMenu(c.container, "r1");
        await fireEvent.keyDown(document.activeElement as Element, { key: "End" });
        await fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
        await waitFor(() => expect(queryByTestId(c.container, "kind-menu")).toBeNull());
        expect(notesOf(c.store)).toHaveLength(0);
        expect(toastText(c.container)).toBe("");
    });

    it("use-case relation pickers never render the note item (A6 / AC-323)", async () => {
        const model = createSampleProjectModel();
        const { container } = await mountPanel({ model, debounceMs: 5, lang: "zh_CN" });
        await fireEvent.click(byTestId(container, "view-tab-usecase"));
        await waitFor(() => expect(container.querySelector(".uml-uc-diagram")).not.toBeNull());
        const uc = model.useCase!;
        const layout = computeUseCaseLayout(uc);
        mockSvgRect(container.querySelector(".uml-uc-diagram") as SVGSVGElement, layout.width, layout.height);
        const plate = container.querySelector('.uml-uc-edge-label-layer[data-uc-edge="ur-order-ship"] rect') as Element;
        expect(plate).not.toBeNull();
        await dblClick(plate, 300, 150);
        await waitFor(() => expect(queryByTestId(container, "kind-menu")).not.toBeNull());
        const menu = byTestId(container, "kind-menu");
        const items = Array.from(menu.querySelectorAll(".uml-kind-item"));
        expect(items.map((el) => el.getAttribute("data-kind"))).toEqual(["INCLUDE", "EXTEND", "GENERALIZATION"]);
        expect(menu.querySelector('[data-kind="__note"]')).toBeNull();
        expect(menu.querySelector('[data-testid="kind-note-item"]')).toBeNull();
        expect(menu.querySelector(".uml-kind-sep")).toBeNull();
        expect(menu.textContent ?? "").not.toContain("添加备注");
        expect(menu.textContent ?? "").not.toContain("Add note");
    });
});

// ============================================================================================
// B2 — package blank double-click create menu (§22.3.3, AC-324)
// ============================================================================================

describe("B2 bounded context create menu「＋ 添加备注」(§22.3.3, AC-324)", () => {
    it("adds a separator + 4th item; clicking attaches a default note to that bounded context without creating anything", async () => {
        const { container, store, plugin } = await setup(menuFixture());
        const before = structuredClone(modelOf(store));
        await openPkgCreateMenu(container, computeClassLayout(modelOf(store), "zh"));
        expect(byTestId(container, "create-target").textContent?.trim()).toBe("在「订单」限界上下文内新建");

        const menu = byTestId(container, "create-menu");
        const items = Array.from(menu.querySelectorAll<HTMLButtonElement>(".uml-create-item"));
        expect(items.map((el) => el.getAttribute("data-create"))).toEqual(["class", "interface", "pkg", "note"]);
        const item = createNoteItem(container);
        expect(item).toBe(items[3]);
        expect(item.tagName).toBe("BUTTON");
        expect(item.getAttribute("type")).toBe("button");
        expect(item.getAttribute("role")).toBe("menuitem");
        expect(item.textContent?.trim()).toBe("✎＋ 添加备注");
        expect(item.previousElementSibling?.classList.contains("uml-create-sep")).toBe(true);
        expect(item.getAttribute("aria-disabled")).toBeNull();

        await fireEvent.click(item);
        await waitFor(() => expect(queryByTestId(container, "create-menu")).toBeNull());

        const notes = notesOf(store);
        expect(notes).toHaveLength(1);
        const created = notes[0];
        expect(created).toMatchObject({ text: "新备注", targetKind: "package", targetId: "p1" });
        assertNoteFormFocused(container, "限界上下文 · 订单");
        assertCanvasNote(container, created.id);
        expect(toastText(container)).toBe("");
        expect(isPicking(container)).toBe(false);
        // No element created / moved; layout untouched (no manual note override, no avoidance).
        const state = modelOf(store);
        expect(state.packages).toEqual(before.packages);
        expect(state.classifiers).toEqual(before.classifiers);
        expect(state.relations).toEqual(before.relations);
        expect(state.layout).toEqual(before.layout);
        await wait(20);
        const saved = plugin.files["projects/prj-legacy.json"] as { model: Model };
        expect(saved.model.notes?.[0]).toMatchObject({ text: "新备注", targetKind: "package", targetId: "p1" });
    });

    it("keyboard: the 4th item joins ↑ ↓ and Enter attaches the note to the bounded context", async () => {
        const { container, store, layout } = await setup(menuFixture());
        const before = structuredClone(modelOf(store));
        await openPkgCreateMenu(container, layout);
        const items = Array.from(byTestId(container, "create-menu").querySelectorAll<HTMLButtonElement>(".uml-create-item"));
        // First item focused on open; ↓ ×3 reaches the note item.
        expect(document.activeElement).toBe(items[0]);
        for (let i = 0; i < 3; i += 1) {
            await fireEvent.keyDown(document.activeElement as Element, { key: "ArrowDown" });
        }
        expect(document.activeElement).toBe(items[3]);
        expect(items[3].getAttribute("data-create")).toBe("note");
        await fireEvent.keyDown(document.activeElement as Element, { key: "Enter" });
        await waitFor(() => expect(queryByTestId(container, "create-menu")).toBeNull());
        expect(notesOf(store)).toHaveLength(1);
        expect(notesOf(store)[0]).toMatchObject({ targetKind: "package", targetId: "p1", text: "新备注" });
        expect(modelOf(store).packages).toEqual(before.packages);
        expect(modelOf(store).classifiers).toEqual(before.classifiers);
        expect(modelOf(store).layout).toEqual(before.layout);
        assertNoteFormFocused(container, "限界上下文 · 订单");
    });
});

// ============================================================================================
// B3 — top-level blank double-click → click-to-attach pick state (§22.3.4, AC-325 / 326 / 327)
// ============================================================================================

describe("B3 top-level create menu → click-to-attach pick state (§22.3.4, AC-325)", () => {
    it("the 4th item enters the transient pick state: menu closes, hint bar (role=status) + crosshair class appear, nothing is written", async () => {
        const { container, store, plugin, svg } = await setup(menuFixture());
        const before = JSON.stringify(modelOf(store));
        await openTopCreateMenu(container, svg);
        const items = Array.from(byTestId(container, "create-menu").querySelectorAll<HTMLButtonElement>(".uml-create-item"));
        expect(items.map((el) => el.getAttribute("data-create"))).toEqual(["class", "interface", "pkg", "note"]);
        expect(createNoteItem(container).previousElementSibling?.classList.contains("uml-create-sep")).toBe(true);
        expect(createNoteItem(container).textContent?.trim()).toBe("✎＋ 添加备注");
        expect(plugin.saveCalls).toBe(0);

        await fireEvent.click(createNoteItem(container));
        await waitFor(() => expect(queryByTestId(container, "create-menu")).toBeNull());
        const hint = hintBar(container);
        expect(hint).not.toBeNull();
        expect(hint?.getAttribute("role")).toBe("status");
        expect(hint?.textContent?.trim()).toBe(NOTE_PICK_HINT_ZH);
        expect(hint?.textContent?.trim()).toBe(zhMessages.notePickHint);
        expect(scrollEl(container).classList.contains("is-note-pick")).toBe(true);
        // The hint pill has its own CSS rule; pick state forces a crosshair cursor across the canvas.
        expect(scss).toMatch(/\.uml-note-pick-hint\s*\{/);
        expect(scss).toMatch(/\.uml-canvas-scroll\.is-note-pick[\s\S]*?cursor:\s*crosshair/);
        // Pure transient state: no model / project write, no toast, no selection change.
        expect(JSON.stringify(modelOf(store))).toBe(before);
        expect(plugin.saveCalls).toBe(0);
        expect(toastText(container)).toBe("");
    });

    it("keyboard: Enter on the focused note item also enters the pick state", async () => {
        const { container, store, svg } = await setup(menuFixture());
        await openTopCreateMenu(container, svg);
        for (let i = 0; i < 3; i += 1) {
            await fireEvent.keyDown(document.activeElement as Element, { key: "ArrowDown" });
        }
        expect((document.activeElement as HTMLElement).getAttribute("data-create")).toBe("note");
        await fireEvent.keyDown(document.activeElement as Element, { key: "Enter" });
        await waitFor(() => expect(hintBar(container)).not.toBeNull());
        expect(queryByTestId(container, "create-menu")).toBeNull();
        expect(scrollEl(container).classList.contains("is-note-pick")).toBe(true);
        expect(notesOf(store)).toHaveLength(0);
        expect(toastText(container)).toBe("");
    });
});

describe("B3 click-to-attach hits (§22.3.4, AC-326)", () => {
    it("clicking a class or interface node attaches a new note to that classifier, exits pick state, no select / drag / menu / toast", async () => {
        for (const [nodeId, label, name] of [
            ["a", "类 · 订单 Order", "订单 Order"],
            ["i", "接口 · 支付渠道 Channel", "支付渠道 Channel"]
        ] as const) {
            const { container, store, svg } = await setup(menuFixture());
            await enterPickFromTopMenu(container, svg);
            const beforeLayout = JSON.stringify(modelOf(store).layout);
            const rect = container.querySelector(`.uml-diagram [data-node="${nodeId}"] .uml-nd-box`) as Element;
            expect(rect, name).not.toBeNull();

            await press(rect, 160, 180);
            expect(hintBar(container)).toBeNull();
            expect(scrollEl(container).classList.contains("is-note-pick")).toBe(false);
            const notes = notesOf(store);
            expect(notes, name).toHaveLength(1);
            const created = notes[0];
            expect(created).toMatchObject({ text: "新备注", targetKind: "classifier", targetId: nodeId });
            assertNoteFormFocused(container, label);
            assertCanvasNote(container, created.id);
            expect(toastText(container)).toBe("");
            // The press was swallowed: the node is not selected, nothing moved, no menu opened.
            const nodeEl = container.querySelector(`.uml-diagram [data-node="${nodeId}"]`) as Element;
            expect(nodeEl.classList.contains("is-selected")).toBe(false);
            expect(queryByTestId(container, "create-menu")).toBeNull();
            expect(queryByTestId(container, "kind-menu")).toBeNull();
            expect(JSON.stringify(modelOf(store).layout)).toBe(beforeLayout);
            expect(container.querySelectorAll(".uml-diagram .uml-route-handles")).toHaveLength(0);
        }
    });

    it("clicking anywhere on a relation group (line body, label, multiplicity, association-class dash) attaches to that relation", async () => {
        const model = menuFixture();
        model.relations[0].associationClassId = "c";
        const { container, layout } = await setup(model);
        // Sanity: the relation carries label, multiplicities and an association-class dashed line.
        expect(layout.assocEdges.r1).toBeDefined();
        expect(edgeGroup(container, "r1").querySelector(".uml-assoc-halo")).not.toBeNull();

        const targets: [string, string][] = [
            [".uml-edge-halo", "halo"],
            [".uml-edge-line", "line body"],
            [".uml-edge-label", "label"],
            [".uml-edge-mult", "multiplicity"],
            [".uml-assoc-halo", "association-class dash"]
        ];
        for (const [selector, name] of targets) {
            const mount = await setup(structuredClone(model));
            await enterPickFromTopMenu(mount.container, mount.svg);
            const target = edgeGroup(mount.container, "r1").querySelector(selector) as Element;
            expect(target, name).not.toBeNull();
            await press(target, 300, 230);
            expect(hintBar(mount.container), name).toBeNull();
            expect(scrollEl(mount.container).classList.contains("is-note-pick"), name).toBe(false);
            const notes = notesOf(mount.store);
            expect(notes, name).toHaveLength(1);
            expect(notes[0], name).toMatchObject({ text: "新备注", targetKind: "relation", targetId: "r1" });
            expect(edgeGroup(mount.container, "r1").classList.contains("is-selected"), name).toBe(false);
            expect(toastText(mount.container), name).toBe("");
            expect(byTestId(mount.container, "form-title").textContent, name).toBe("备注");
            expect(byTestId(mount.container, "note-target").textContent, name).toContain("挂靠：关系 · 订单 Order ── 支付 Payment");
        }
        expect(edgeGroup(container, "r1").querySelector(".uml-assoc-halo")).not.toBeNull();
    });

    it("clicking a bounded context frame attaches to the innermost bounded context (frame blank or title band); nested bounded context wins", async () => {
        const { layout } = await setup(nestedPkgFixture());
        expect(layout.pkgBoxes.p1a).toMatchObject({ x: 300, y: 180 });
        const cases: [string, string, string][] = [
            ['.uml-pkg-frame[data-pkg="p1a"] .uml-pkg-box', "p1a", "限界上下文 · 子限界上下文"],
            ['.uml-pkg-frame[data-pkg="p1a"] .uml-pkg-tab', "p1a", "限界上下文 · 子限界上下文"],
            ['.uml-pkg-frame[data-pkg="p1"] .uml-pkg-box', "p1", "限界上下文 · 订单"],
            ['.uml-pkg-frame[data-pkg="p1"] .uml-pkg-tab', "p1", "限界上下文 · 订单"]
        ];
        for (const [selector, pkgId, label] of cases) {
            const mount = await setup(structuredClone(nestedPkgFixture()));
            const boxesBefore = JSON.stringify(computeClassLayout(modelOf(mount.store), "zh").pkgBoxes);
            await enterPickFromTopMenu(mount.container, mount.svg);
            const target = mount.container.querySelector(`.uml-diagram ${selector}`) as Element;
            expect(target, selector).not.toBeNull();
            await press(target, 300, 200);
            expect(hintBar(mount.container), selector).toBeNull();
            expect(scrollEl(mount.container).classList.contains("is-note-pick"), selector).toBe(false);
            const notes = notesOf(mount.store);
            expect(notes, selector).toHaveLength(1);
            expect(notes[0], selector).toMatchObject({ text: "新备注", targetKind: "package", targetId: pkgId });
            assertNoteFormFocused(mount.container, label);
            assertCanvasNote(mount.container, notes[0].id);
            expect(mount.container.querySelector(`.uml-pkg-frame[data-pkg="${pkgId}"]`)?.classList.contains("is-selected"), selector).toBe(false);
            // Nothing moved: the package boxes are identical before / after the hit.
            expect(JSON.stringify(computeClassLayout(modelOf(mount.store), "zh").pkgBoxes), selector).toBe(boxesBefore);
            expect(toastText(mount.container), selector).toBe("");
        }
    });
});

describe("B3 cancelling the pick state (§22.3.4, AC-327)", () => {
    it("clicking blank canvas cancels silently: no note, no toast, no write, hint + crosshair gone", async () => {
        const { container, store, plugin, svg } = await setup(menuFixture());
        const before = JSON.stringify(modelOf(store));
        await enterPickFromTopMenu(container, svg);
        expect(isPicking(container)).toBe(true);
        await press(svg, 40, 40);
        expect(hintBar(container)).toBeNull();
        expect(scrollEl(container).classList.contains("is-note-pick")).toBe(false);
        expect(notesOf(store)).toHaveLength(0);
        expect(toastText(container)).toBe("");
        expect(JSON.stringify(modelOf(store))).toBe(before);
        expect(plugin.saveCalls).toBe(0);
        expect(queryByTestId(container, "create-menu")).toBeNull();
    });

    it("clicking a note label or its dashed link cancels the pick state and selects that note normally (no new note)", async () => {
        for (const selector of ['.uml-diagram .uml-note[data-note="nt-1"] rect', '.uml-diagram .uml-note-link-halo[data-note-link="nt-1"]']) {
            const model = menuFixture([note("nt-1", "既有备注", "classifier", "a")]);
            const { container, store, svg } = await setup(model);
            await enterPickFromTopMenu(container, svg);
            const target = container.querySelector(selector) as Element;
            expect(target, selector).not.toBeNull();
            await press(target, 200, 200);
            expect(hintBar(container), selector).toBeNull();
            expect(scrollEl(container).classList.contains("is-note-pick"), selector).toBe(false);
            expect(notesOf(store)).toHaveLength(1);
            expect(notesOf(store)[0]).toMatchObject({ id: "nt-1", text: "既有备注", targetId: "a" });
            expect(container.querySelector('.uml-diagram .uml-note[data-note="nt-1"]')?.classList.contains("is-selected"), selector).toBe(true);
            expect(byTestId(container, "form-title").textContent, selector).toBe("备注");
            expect(noteFormInput(container).value, selector).toBe("既有备注");
            expect(toastText(container), selector).toBe("");
        }
    });

    it("clicking a node or bounded context resize handle cancels the pick state without attaching a note or moving anything", async () => {
        // Node handles: select the node from the tree while picking (tree clicks keep the pick state).
        const nodeMount = await setup(menuFixture());
        await enterPickFromTopMenu(nodeMount.container, nodeMount.svg);
        await fireEvent.click(nodeMount.container.querySelector('[data-sel="classifier:a"]') as HTMLElement);
        await waitFor(() => expect(nodeMount.container.querySelector('[data-node-handle="se"]')).not.toBeNull());
        const nodeBefore = JSON.stringify(modelOf(nodeMount.store));
        await press(nodeMount.container.querySelector('[data-node-handle="se"]') as Element, 300, 240);
        expect(hintBar(nodeMount.container)).toBeNull();
        expect(scrollEl(nodeMount.container).classList.contains("is-note-pick")).toBe(false);
        expect(notesOf(nodeMount.store)).toHaveLength(0);
        expect(toastText(nodeMount.container)).toBe("");
        expect(JSON.stringify(modelOf(nodeMount.store))).toBe(nodeBefore);
        expect(queryByTestId(nodeMount.container, "confirm-dialog")).toBeNull();

        // Package handles: select the package from the tree while picking.
        const pkgMount = await setup(menuFixture());
        await enterPickFromTopMenu(pkgMount.container, pkgMount.svg);
        await fireEvent.click(pkgMount.container.querySelector('[data-sel="package:p1"]') as HTMLElement);
        await waitFor(() => expect(pkgMount.container.querySelector('[data-pkg-handle="e"]')).not.toBeNull());
        const pkgBefore = JSON.stringify(modelOf(pkgMount.store));
        await press(pkgMount.container.querySelector('[data-pkg-handle="e"]') as Element, 300, 220);
        expect(hintBar(pkgMount.container)).toBeNull();
        expect(scrollEl(pkgMount.container).classList.contains("is-note-pick")).toBe(false);
        expect(notesOf(pkgMount.store)).toHaveLength(0);
        expect(toastText(pkgMount.container)).toBe("");
        expect(JSON.stringify(modelOf(pkgMount.store))).toBe(pkgBefore);
    });

    it("Esc cancels the pick state silently; in canvas fullscreen the first Esc only cancels the pick state, the second exits fullscreen", async () => {
        const { container, store, svg } = await setup(menuFixture());
        await enterPickFromTopMenu(container, svg);
        await fireEvent.keyDown(window, { key: "Escape" });
        expect(hintBar(container)).toBeNull();
        expect(scrollEl(container).classList.contains("is-note-pick")).toBe(false);
        expect(notesOf(store)).toHaveLength(0);
        expect(toastText(container)).toBe("");

        // Fullscreen: Esc priority — pick state first, fullscreen stays.
        await fireEvent.click(byTestId(container, "btn-canvas-fs"));
        const panel = container.querySelector(".uml-model-panel") as HTMLElement;
        await waitFor(() => expect(panel.classList.contains("uml-canvas-fs")).toBe(true));
        await enterPickFromTopMenu(container, svg);
        expect(hintBar(container)).not.toBeNull();
        const toastBefore = toastText(container);
        await fireEvent.keyDown(window, { key: "Escape" });
        expect(hintBar(container)).toBeNull();
        expect(scrollEl(container).classList.contains("is-note-pick")).toBe(false);
        expect(panel.classList.contains("uml-canvas-fs")).toBe(true);
        expect(notesOf(store)).toHaveLength(0);
        // Esc only cancelled the pick state — no new toast (the fullscreen-enter toast stays as it was).
        expect(toastText(container)).toBe(toastBefore);
        expect(toastBefore).toBe("已进入画布全屏（Esc 或「退出全屏」退出）");
        await fireEvent.keyDown(window, { key: "Escape" });
        await waitFor(() => expect(panel.classList.contains("uml-canvas-fs")).toBe(false));
    });

    it("switching view, opening the project menu, a dialog or an inline editor cancels the pick state", async () => {
        // Switch to the use case view and back.
        const a = await setup(menuFixture());
        await enterPickFromTopMenu(a.container, a.svg);
        await fireEvent.click(byTestId(a.container, "view-tab-usecase"));
        await waitFor(() => expect(byTestId(a.container, "view-tab-usecase").getAttribute("aria-selected")).toBe("true"));
        expect(hintBar(a.container)).toBeNull();
        expect(a.container.querySelector(".uml-canvas-scroll.is-note-pick")).toBeNull();
        await fireEvent.click(byTestId(a.container, "view-tab-class"));
        await waitFor(() => expect(a.container.querySelector(".uml-diagram")).not.toBeNull());
        expect(hintBar(a.container)).toBeNull();
        expect(scrollEl(a.container).classList.contains("is-note-pick")).toBe(false);
        expect(notesOf(a.store)).toHaveLength(0);

        // Project menu.
        const b = await setup(menuFixture());
        await enterPickFromTopMenu(b.container, b.svg);
        await fireEvent.click(b.container.querySelector("#uml-btn-proj-menu") as HTMLElement);
        await waitFor(() => expect(queryByTestId(b.container, "project-menu")).not.toBeNull());
        expect(hintBar(b.container)).toBeNull();
        expect(scrollEl(b.container).classList.contains("is-note-pick")).toBe(false);
        expect(notesOf(b.store)).toHaveLength(0);

        // Help dialog.
        const c = await setup(menuFixture());
        await enterPickFromTopMenu(c.container, c.svg);
        await fireEvent.click(c.container.querySelector("#uml-btn-help") as HTMLElement);
        await waitFor(() => expect(queryByTestId(c.container, "help-dialog")).not.toBeNull());
        expect(hintBar(c.container)).toBeNull();
        expect(scrollEl(c.container).classList.contains("is-note-pick")).toBe(false);
        expect(notesOf(c.store)).toHaveLength(0);

        // Export dialog.
        const d = await setup(menuFixture());
        await enterPickFromTopMenu(d.container, d.svg);
        await fireEvent.click(d.container.querySelector("#uml-btn-export") as HTMLElement);
        await waitFor(() => expect(queryByTestId(d.container, "export-dialog")).not.toBeNull());
        expect(hintBar(d.container)).toBeNull();
        expect(scrollEl(d.container).classList.contains("is-note-pick")).toBe(false);
        expect(notesOf(d.store)).toHaveLength(0);

        // Confirm dialog (reset layout is enabled because the fixture carries manual layout).
        const e = await setup(menuFixture());
        await enterPickFromTopMenu(e.container, e.svg);
        await fireEvent.click(e.container.querySelector("#uml-reset-layout") as HTMLElement);
        await waitFor(() => expect(queryByTestId(e.container, "confirm-dialog")).not.toBeNull());
        expect(hintBar(e.container)).toBeNull();
        expect(scrollEl(e.container).classList.contains("is-note-pick")).toBe(false);
        expect(notesOf(e.store)).toHaveLength(0);
        await fireEvent.click(byTestId(e.container, "confirm-cancel"));

        // Inline editor (F2 on the node selected from the tree while picking).
        const f = await setup(menuFixture());
        await enterPickFromTopMenu(f.container, f.svg);
        await fireEvent.click(f.container.querySelector('[data-sel="classifier:a"]') as HTMLElement);
        expect(isPicking(f.container)).toBe(true);
        await fireEvent.keyDown(window, { key: "F2" });
        await waitFor(() => expect(f.container.querySelector("#inline-rename")).not.toBeNull());
        expect(hintBar(f.container)).toBeNull();
        expect(scrollEl(f.container).classList.contains("is-note-pick")).toBe(false);
        expect(notesOf(f.store)).toHaveLength(0);
    });
});

// ============================================================================================
// B4 — 100-note limit, a11y, English copy (§22.3.5, AC-328 / 329 / 330)
// ============================================================================================

describe("B4 100-note limit greys out all three menu entries (§22.3.5, AC-329)", () => {
    function fullNotes(): Note[] {
        const list: Note[] = [];
        for (let index = 0; index < MAX_NOTES; index += 1) {
            list.push(note(`nt-${index}`, `n${index}`, "classifier", "c"));
        }
        return list;
    }

    function ninetyNineNotes(): Note[] {
        return fullNotes().slice(0, MAX_NOTES - 1);
    }

    it("kind picker: aria-disabled + disabled + title, skipped by ↑ ↓ / End, click writes nothing; right panel agrees", async () => {
        const { container, store } = await setup(menuFixture(fullNotes()));
        await openKindMenu(container, "r1");
        const item = kindNoteItem(container);
        expect(item.getAttribute("aria-disabled")).toBe("true");
        expect(item.hasAttribute("disabled")).toBe(true);
        expect(item.title).toBe(NOTE_LIMIT_ZH);
        expect(item.classList.contains("is-disabled")).toBe(true);
        expect(item.getAttribute("role")).toBe("menuitem");

        // Click: nothing happens (picker stays open, no 101st note, no write).
        const before = JSON.stringify(modelOf(store));
        await fireEvent.click(item);
        expect(queryByTestId(container, "kind-menu")).not.toBeNull();
        expect(notesOf(store)).toHaveLength(MAX_NOTES);
        expect(JSON.stringify(modelOf(store))).toBe(before);
        expect(toastText(container)).toBe("");

        // Keyboard: End lands on the last enabled kind (DEPENDENCY), ↓ wraps to INHERITANCE — the note item is skipped.
        const focusName = () => document.activeElement?.getAttribute("data-kind");
        await fireEvent.keyDown(document.activeElement as Element, { key: "End" });
        expect(focusName()).toBe("DEPENDENCY");
        await fireEvent.keyDown(document.activeElement as Element, { key: "ArrowDown" });
        expect(focusName()).toBe("INHERITANCE");
        await fireEvent.keyDown(document.activeElement as Element, { key: "ArrowUp" });
        expect(focusName()).toBe("DEPENDENCY");

        // Right panel note button for the same relation is disabled with the same title (consistency).
        await fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
        await waitFor(() => expect(queryByTestId(container, "kind-menu")).toBeNull());
        const openRel = container.querySelector('.uml-diagram .uml-edge-group[data-edge="r1"]') as Element;
        await press(openRel, 300, 200);
        const addButton = container.querySelector('[data-act="note-add"]') as HTMLButtonElement;
        expect(addButton.disabled).toBe(true);
        expect(addButton.title).toBe(NOTE_LIMIT_ZH);
    });

    it("bounded context + top-level create menus: greyed 4th item, keyboard skips it, click does not attach / enter the pick state", async () => {
        const model = menuFixture(fullNotes());
        const { container, store, svg, layout } = await setup(model);
        const before = JSON.stringify(modelOf(store));

        // Package create menu.
        await openPkgCreateMenu(container, layout);
        const pkgItem = createNoteItem(container);
        expect(pkgItem.getAttribute("aria-disabled")).toBe("true");
        expect(pkgItem.hasAttribute("disabled")).toBe(true);
        expect(pkgItem.title).toBe(NOTE_LIMIT_ZH);
        expect(pkgItem.classList.contains("is-disabled")).toBe(true);
        await fireEvent.click(pkgItem);
        expect(queryByTestId(container, "create-menu")).not.toBeNull();
        expect(notesOf(store)).toHaveLength(MAX_NOTES);
        // Keyboard: only the 3 kinds are navigable → ↓ ×3 wraps back to 类, never lands on the note item.
        const items = Array.from(byTestId(container, "create-menu").querySelectorAll<HTMLButtonElement>(".uml-create-item"));
        await fireEvent.keyDown(document.activeElement as Element, { key: "ArrowDown" });
        expect(document.activeElement).toBe(items[1]);
        await fireEvent.keyDown(document.activeElement as Element, { key: "ArrowDown" });
        expect(document.activeElement).toBe(items[2]);
        await fireEvent.keyDown(document.activeElement as Element, { key: "ArrowDown" });
        expect(document.activeElement).toBe(items[0]);
        await fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
        await waitFor(() => expect(queryByTestId(container, "create-menu")).toBeNull());
        expect(JSON.stringify(modelOf(store))).toBe(before);
        expect(toastText(container)).toBe("");

        // Top-level create menu: same greyed item; clicking neither writes a note nor enters the pick state.
        await openTopCreateMenu(container, svg);
        const topItem = createNoteItem(container);
        expect(topItem.getAttribute("aria-disabled")).toBe("true");
        expect(topItem.hasAttribute("disabled")).toBe(true);
        expect(topItem.title).toBe(NOTE_LIMIT_ZH);
        await fireEvent.click(topItem);
        expect(hintBar(container)).toBeNull();
        expect(scrollEl(container).classList.contains("is-note-pick")).toBe(false);
        expect(queryByTestId(container, "create-menu")).not.toBeNull();
        expect(notesOf(store)).toHaveLength(MAX_NOTES);
        expect(JSON.stringify(modelOf(store))).toBe(before);
        // Enter on the focused first item still creates a normal element (only the note entry is greyed).
        await fireEvent.keyDown(document.activeElement as Element, { key: "ArrowDown" });
        await fireEvent.keyDown(document.activeElement as Element, { key: "ArrowDown" });
        await fireEvent.keyDown(document.activeElement as Element, { key: "ArrowDown" });
        expect(document.activeElement).toBe(byTestId(container, "create-menu").querySelector('[data-create="class"]'));
    });

    it("below 100 all three entries work; creating the 100th note turns them grey (never a 101st)", async () => {
        const { container, store, svg, layout } = await setup(menuFixture(ninetyNineNotes()));
        expect(notesOf(store)).toHaveLength(99);

        // Kind picker entry is enabled and creates the 100th note.
        await openKindMenu(container, "r1");
        const item = kindNoteItem(container);
        expect(item.getAttribute("aria-disabled")).toBeNull();
        expect(item.hasAttribute("disabled")).toBe(false);
        expect(item.title).toBe("");
        await fireEvent.click(item);
        await waitFor(() => expect(queryByTestId(container, "kind-menu")).toBeNull());
        expect(notesOf(store)).toHaveLength(MAX_NOTES);

        // Package create menu is now greyed: click writes nothing.
        await openPkgCreateMenu(container, layout);
        expect(createNoteItem(container).getAttribute("aria-disabled")).toBe("true");
        expect(createNoteItem(container).hasAttribute("disabled")).toBe(true);
        await fireEvent.click(createNoteItem(container));
        expect(notesOf(store)).toHaveLength(MAX_NOTES);
        await fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
        await waitFor(() => expect(queryByTestId(container, "create-menu")).toBeNull());

        // Top-level create menu is greyed too and does not enter the pick state.
        await openTopCreateMenu(container, svg);
        expect(createNoteItem(container).getAttribute("aria-disabled")).toBe("true");
        await fireEvent.click(createNoteItem(container));
        expect(hintBar(container)).toBeNull();
        expect(notesOf(store)).toHaveLength(MAX_NOTES);
    });

    it("English labels: + Add note / At most 100 notes per project across the menus and the pick hint", async () => {
        // Below the limit: kind picker + package menu + top-level pick hint in English.
        const a = await setup(menuFixture(), { lang: "en_US" });
        await openKindMenu(a.container, "r1");
        expect(kindNoteItem(a.container).textContent?.trim()).toBe("+ Add note");
        expect(kindNoteItem(a.container).title).toBe("");
        await fireEvent.click(kindNoteItem(a.container));
        await waitFor(() => expect(queryByTestId(a.container, "kind-menu")).toBeNull());
        expect(notesOf(a.store)[0]).toMatchObject({ text: "New note", targetKind: "relation", targetId: "r1" });
        expect(byTestId(a.container, "form-title").textContent).toBe("Note");

        const b = await setup(menuFixture(), { lang: "en_US" });
        await openPkgCreateMenu(b.container, b.layout);
        expect(createNoteItem(b.container).textContent?.trim()).toBe("✎+ Add note");
        await fireEvent.click(createNoteItem(b.container));
        await waitFor(() => expect(queryByTestId(b.container, "create-menu")).toBeNull());
        expect(notesOf(b.store)[0]).toMatchObject({ text: "New note", targetKind: "package", targetId: "p1" });

        const c = await setup(menuFixture(), { lang: "en_US" });
        await enterPickFromTopMenu(c.container, c.svg);
        expect(hintBar(c.container)?.textContent?.trim()).toBe(NOTE_PICK_HINT_EN);
        await press(c.container.querySelector('.uml-diagram [data-node="a"] .uml-nd-box') as Element, 160, 180);
        expect(notesOf(c.store)[0]).toMatchObject({ text: "New note", targetKind: "classifier", targetId: "a" });

        // Full: English title on all three entries.
        const d = await setup(menuFixture(fullNotes()), { lang: "en_US" });
        await openKindMenu(d.container, "r1");
        expect(kindNoteItem(d.container).title).toBe(NOTE_LIMIT_EN);
        await fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
        await waitFor(() => expect(queryByTestId(d.container, "kind-menu")).toBeNull());
        await openPkgCreateMenu(d.container, d.layout);
        expect(createNoteItem(d.container).title).toBe(NOTE_LIMIT_EN);
        await fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
        await waitFor(() => expect(queryByTestId(d.container, "create-menu")).toBeNull());
        await openTopCreateMenu(d.container, d.svg);
        expect(createNoteItem(d.container).title).toBe(NOTE_LIMIT_EN);
    });

    it("narrow 390 viewport keeps both menus (with the new item) clamped inside the viewport", async () => {
        Object.defineProperty(window, "innerWidth", { value: 390, configurable: true, writable: true });
        Object.defineProperty(window, "innerHeight", { value: 844, configurable: true, writable: true });
        const originalWidth = window.innerWidth;
        try {
            const { container, svg } = await setup(menuFixture());
            // Kind picker at the bottom-right corner → clamped to viewport − default size (236×240) − 6.
            clock += 10000;
            await press(edgeHalo(container, "r1"), 386, 838);
            clock += 100;
            await press(edgeHalo(container, "r1"), 386, 838);
            clock += 10000;
            await waitFor(() => expect(queryByTestId(container, "kind-menu")).not.toBeNull());
            const kindMenu = byTestId(container, "kind-menu");
            expect(kindMenu.style.left).toBe("148px");
            expect(kindMenu.style.top).toBe("598px");
            await fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
            await waitFor(() => expect(queryByTestId(container, "kind-menu")).toBeNull());

            // Create menu at the bottom-right corner → clamped to viewport − default size (168×156) − 6.
            clock += 10000;
            await press(svg, 386, 838);
            clock += 100;
            await press(svg, 386, 838);
            clock += 10000;
            await waitFor(() => expect(queryByTestId(container, "create-menu")).not.toBeNull());
            const createMenu = byTestId(container, "create-menu");
            // (386, 838) lies outside every package → top-level menu.
            expect(createMenu.style.left).toBe("216px");
            expect(createMenu.style.top).toBe("682px");
            expect(createNoteItem(container)).not.toBeNull();
            expect(scss).toContain("max-width: calc(100vw - 12px)");
        } finally {
            Object.defineProperty(window, "innerWidth", { value: originalWidth, configurable: true, writable: true });
        }
    });
});

// ============================================================================================
// Help / i18n (§22.6.1–§22.6.2, AC-337)
// ============================================================================================

describe("0.9.0 help dialog and i18n keys (§22.6.1–§22.6.2, AC-337)", () => {
    const V09_ZH = [
        "连线样式：选中关系 → 右栏「连线样式」选 自动（默认）/ 直线 / 折线（任意弯折）。直线 = 两框之间强制画直线（可穿过其它图形）；折线 = 按住连线拖动任意弯折（拖动即记折线，折点手柄单拖、双击删，最多 32 个）；切回自动 / 直线会清空该连线的折点；「恢复自动走线」与「重置布局」一并恢复线型。",
        "添加备注菜单：双击类图关系连线 →「切换关系类型」菜单底部「＋ 添加备注」；在上下文框内空白双击 →「在「限界上下文名」限界上下文内新建」菜单底部「＋ 添加备注」挂给该限界上下文；顶层空白双击 →「未归属（顶层）新建」菜单底部「＋ 添加备注」→ 再点选要挂的类 / 接口 / 限界上下文 / 连线（Esc 取消）。每个工程最多 100 条，满额置灰。",
        "更新提醒：打开面板时静默检查（30 分钟内复用缓存）；集市有新版本时顶栏「说明与口径」左侧出现「⬆ 更新到 vX.Y.Z」，点击先保存当前编辑再更新，成功后插件自动重载并提示一次；失败变「重试更新」并显示原因；无更新 / 离线不提示；全屏画布下顶栏隐藏时不可见。",
        "兼容提示：连线样式仅 0.9.0 及以上识别；0.8.1 及更早版本打开并保存含连线样式的工程会丢弃「直线」设置（折线与折点、布局、备注等其余内容保留），建议所有设备升级后再编辑。"
    ];

    it("defines the 7 new zh / en keys with the exact §22.6.1 copy and aligned key sets (748 keys incl. 0.12.0 §25.7 + D2 + 0.13.0 + 0.14.0 + 0.15.0 keys)", () => {
        expect(Object.keys(zhMessages)).toHaveLength(748);
        expect(Object.keys(zhMessages).sort()).toEqual(Object.keys(enMessages).sort());
        expect(zhMessages.notePickHint).toBe(NOTE_PICK_HINT_ZH);
        expect(enMessages.notePickHint).toBe(NOTE_PICK_HINT_EN);
        expect(zhMessages.helpH5V09).toBe("v0.9.0 连线线型、添加备注菜单与更新提醒");
        expect(enMessages.helpH5V09).toBe("v0.9.0 line styles, add-note menus & update notice");
        expect(zhMessages.helpV09_1).toBe(V09_ZH[0]);
        expect(zhMessages.helpV09_2).toBe(V09_ZH[1]);
        expect(zhMessages.helpV09_3).toBe(V09_ZH[2]);
        expect(zhMessages.helpV09_4).toBe(V09_ZH[3]);
        expect(enMessages.helpV09_4).toBe(
            'Compatibility: line styles are recognised only by 0.9.0 and later; saving a project with line styles in 0.8.1 or earlier drops the "Straight" setting (polylines, bend points, layout, notes and other content are kept). Upgrade all devices before editing.'
        );
        expect(zhMessages.helpFoot7).toBe("0.9.0 新增口径：规格 v1.13 正式版 §22（连线线型 / 添加备注菜单入口 / 更新检测提醒），行为参照 Demo v16。");
        expect(enMessages.helpFoot7).toBe("New in 0.9.0: spec v1.13 §22 (line styles / add-note menu entries / update notice); behaviour reference Demo v16.");
        expect(zhMessages.helpFoot7).not.toContain("更新稿");
        expect(enMessages.helpFoot7).not.toContain("draft");
    });

    it("help dialog: v0.9.0 section (heading + 4 entries) after v0.8.0, new footer after helpFoot6, old sections kept — zh and en", async () => {
        const zhMount = await mountPanel({ model: menuFixture(), debounceMs: 5, lang: "zh_CN" });
        await fireEvent.click(zhMount.container.querySelector("#uml-btn-help") as HTMLElement);
        const zhDialog = byTestId(zhMount.container, "help-dialog");
        const zhText = zhDialog.textContent ?? "";
        expect(zhText).toContain("v0.9.0 连线线型、添加备注菜单与更新提醒");
        for (const entry of V09_ZH) {
            expect(zhText).toContain(entry);
        }
        expect(zhText).toContain("0.9.0 新增口径：规格 v1.13 正式版 §22（连线线型 / 添加备注菜单入口 / 更新检测提醒），行为参照 Demo v16。");
        expect(zhText).not.toContain("规格 v1.13 更新稿");
        expect(zhText.indexOf(zhMessages.helpH5V09)).toBeGreaterThan(zhText.indexOf(zhMessages.helpH5V08));
        expect(zhText.indexOf(zhMessages.helpFoot7)).toBeGreaterThan(zhText.indexOf(zhMessages.helpFoot6));
        // Old entries stay.
        expect(zhText).toContain(zhMessages.helpH5V08);
        expect(zhText).toContain(zhMessages.helpFoot6);

        const enMount = await mountPanel({ model: menuFixture(), debounceMs: 5, lang: "en_US" });
        await fireEvent.click(enMount.container.querySelector("#uml-btn-help") as HTMLElement);
        const enDialog = byTestId(enMount.container, "help-dialog");
        const enText = enDialog.textContent ?? "";
        expect(enText).toContain("v0.9.0 line styles, add-note menus & update notice");
        for (const key of ["helpV09_1", "helpV09_2", "helpV09_3", "helpV09_4", "helpFoot7"]) {
            expect(enText, key).toContain(enMessages[key]);
        }
        expect(enText).toContain("New in 0.9.0: spec v1.13 §22 (line styles / add-note menu entries / update notice); behaviour reference Demo v16.");
        expect(enText.indexOf(enMessages.helpH5V09)).toBeGreaterThan(enText.indexOf(enMessages.helpH5V08));
        expect(enText.indexOf(enMessages.helpFoot7)).toBeGreaterThan(enText.indexOf(enMessages.helpFoot6));
        expect(enText).toContain(enMessages.helpH5V08);
    });
});
