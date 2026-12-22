import { fireEvent, render, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { layoutConflicts } from "@/model/drawio/avoidance";
import { computeClassLayout } from "@/model/drawio/classLayout";
import { createSampleModel } from "@/model/uml/sample";
import type { Classifier, Model, ModelFile } from "@/model/uml/types";
import type { WorkspaceIndexFile } from "@/model/uml/storage";
import ModelPanel from "@/ui/ModelPanel.svelte";
import { FIXED_NOW, byTestId, fakePlugin, mountPanel, queryByTestId, wait } from "./helpers";

// ---------------------------------------------------------------------------
// Fixtures (offsets come from the plugin layout geometry; see legalizeModel)
// ---------------------------------------------------------------------------

function cls(id: string, name: string, packageId: string | null = null, attrs: string[] = []): Classifier {
    return {
        id,
        kind: "class",
        packageId,
        name,
        abstract: false,
        attributes: attrs.map((text, index) => ({ id: `${id}-a${index + 1}`, text })),
        methods: []
    };
}

/** Auto package p (a, b, c) with manual node b below the auto column (legal: 30px gap to c). */
function pFixture(): Model {
    return {
        name: "P 夹具",
        packages: [{ id: "p", parentId: null, name: "限界上下文P" }],
        classifiers: [cls("a", "A", "p"), cls("b", "B", "p"), cls("c", "C", "p")],
        relations: [],
        layout: { classifiers: { b: { x: 16, y: 210 } } }
    };
}

/** Same as pFixture but a already carries two attributes (a bottom 114, c 144..202, b 210 → gap 8, legal). */
function p2attrsFixture(): Model {
    return {
        name: "P2 夹具",
        packages: [{ id: "p", parentId: null, name: "限界上下文P" }],
        classifiers: [cls("a", "A", "p", ["- a1: int", "- a2: int"]), cls("b", "B", "p"), cls("c", "C", "p")],
        relations: [],
        layout: { classifiers: { b: { x: 16, y: 210 } } }
    };
}

/**
 * AC-197 / Demo V19-like fixture: MANUAL package p1 containing manual b (订单行 OrderItem) and auto
 * a / c. Base: legal (c bottom 180, b top 210 → gap 30). With `bY = 122` it is the legacy conflicting
 * old data (b sits on top of the auto node c).
 */
function manualPFixture(bY = 210): Model {
    return {
        name: "AC-197 夹具",
        packages: [{ id: "p1", parentId: null, name: "限界上下文P" }],
        classifiers: [cls("a", "订单 Order", "p1"), cls("b", "订单行 OrderItem", "p1"), cls("c", "客户 Customer", "p1")],
        relations: [],
        layout: { packages: { p1: { x: 28, y: 28 } }, classifiers: { b: { x: 16, y: bY } } }
    };
}

/** Two manual unassigned nodes side by side with an exact 8px gap (legal). */
function xyFixture(): Model {
    return {
        name: "XY 夹具",
        packages: [],
        classifiers: [cls("x", "X"), cls("y", "Y")],
        relations: [],
        layout: { classifiers: { x: { x: 28, y: 28 }, y: { x: 188, y: 28 } } }
    };
}

/** Two manual root packages 甲 / 乙 side by side with an exact 8px gap (legal). */
function pkgRenameFixture(): Model {
    return {
        name: "限界上下文名夹具",
        packages: [
            { id: "p1", parentId: null, name: "甲" },
            { id: "p2", parentId: null, name: "乙" }
        ],
        classifiers: [],
        relations: [],
        layout: { packages: { p1: { x: 28, y: 28 }, p2: { x: 208, y: 28 } } }
    };
}

/** Manual package p (400,28) holding manual node b (16,34) + auto root package q (28,28). */
function movePkgFixture(): Model {
    return {
        name: "改上级限界上下文夹具",
        packages: [
            { id: "p", parentId: null, name: "限界上下文P" },
            { id: "q", parentId: null, name: "限界上下文Q" }
        ],
        classifiers: [cls("b", "B", "p")],
        relations: [],
        layout: { packages: { p: { x: 400, y: 28 } }, classifiers: { b: { x: 16, y: 34 } } }
    };
}

/** Auto package p with auto node a (one short attribute) and manual b to its right (gap 12, legal). */
function inlineInputFixture(): Model {
    return {
        name: "内联成员夹具",
        packages: [{ id: "p", parentId: null, name: "限界上下文P" }],
        classifiers: [cls("a", "A", "p", ["- a: int"]), cls("b", "B", "p")],
        relations: [],
        layout: { classifiers: { b: { x: 360, y: 34 } } }
    };
}

/** Legacy overlapping project (AC-184 analogue) for load / switch / copy / delete tests. */
function legacyOverlapSample(name = "旧工程"): Model {
    const model = createSampleModel();
    model.name = name;
    model.layout = {
        packages: { "pkg-product": { x: 386, y: 28 } },
        classifiers: { "n-order": { x: 16, y: 126 } }
    };
    return model;
}

function legalSample(name = "合法工程"): Model {
    const model = createSampleModel();
    model.name = name;
    model.layout = { packages: { "pkg-order": { x: 900, y: 420 } } };
    return model;
}

// ---------------------------------------------------------------------------
// Copy templates (§17.10)
// ---------------------------------------------------------------------------

const avoidToast = (names: string): string => `已自动避让重叠：${names} 移到最近空位（位置已保存、导出同步；「重置布局」可恢复自动布局）`;
const avoidSuffix = (names: string): string => `；已自动避让重叠：${names} 移到最近空位`;

const LONG_NODE_NAME = "这是一个非常非常非常长的类名称需要自动避让因为会压到旁边的类";
const LONG_PKG_NAME = "非常非常非常非常非常非常非常非常非常非常长的限界上下文名称要避让";

// ---------------------------------------------------------------------------
// DOM helpers
// ---------------------------------------------------------------------------

function nodeEl(container: HTMLElement, id: string): Element {
    const el = container.querySelector(`.uml-diagram [data-node="${id}"]`);
    if (!el) {
        throw new Error(`node ${id} not found`);
    }
    return el;
}

function nodePos(container: HTMLElement, id: string): { x: number; y: number } {
    const m = /translate\(([-0-9.]+),([-0-9.]+)\)/.exec(nodeEl(container, id).getAttribute("transform") ?? "");
    if (!m) {
        throw new Error(`no transform for ${id}`);
    }
    return { x: Number(m[1]), y: Number(m[2]) };
}

function nodeNums(container: HTMLElement, id: string): { x: number; y: number; w: number; h: number } {
    const rect = nodeEl(container, id).querySelector(".uml-nd-box");
    if (!rect) {
        throw new Error(`no box for ${id}`);
    }
    return { ...nodePos(container, id), w: Number(rect.getAttribute("width")), h: Number(rect.getAttribute("height")) };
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

function toastText(container: HTMLElement): string {
    return byTestId(container, "toast").textContent ?? "";
}

async function selectBy(container: HTMLElement, sel: string): Promise<void> {
    await fireEvent.click(container.querySelector(`[data-sel="${sel}"]`) as HTMLElement);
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

// Double-click simulation (the canvas capture listener compares pointerdown timestamps).
let clock = 1000;

beforeEach(() => {
    clock = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    const doc = document as Document & { elementFromPoint?: (x: number, y: number) => Element | null };
    if (typeof doc.elementFromPoint !== "function") {
        Object.defineProperty(doc, "elementFromPoint", { value: () => null, configurable: true, writable: true });
    }
});

afterEach(() => {
    vi.restoreAllMocks();
});

async function press(target: Element, clientX = 0, clientY = 0): Promise<void> {
    await fireEvent.pointerDown(target, { button: 0, clientX, clientY });
    await fireEvent.pointerUp(window, { clientX, clientY });
}

async function dblClick(target: Element, clientX = 0, clientY = 0): Promise<void> {
    clock += 10000;
    await press(target, clientX, clientY);
    clock += 120;
    await press(target, clientX, clientY);
    clock += 10000;
}

async function openRelation(container: HTMLElement, relationId: string): Promise<void> {
    const edge = container.querySelector(`.uml-diagram [data-edge="${relationId}"]`);
    expect(edge, `edge ${relationId}`).not.toBeNull();
    await fireEvent.pointerDown(edge as Element, { button: 0 });
}

// Workspace seeding for project-switcher tests.
function seedWorkspace(projects: { id: string; name: string; model?: Model; rev?: number }[], activeId: string): Record<string, unknown> {
    const files: Record<string, unknown> = {
        "index.json": {
            schemaVersion: 4,
            rev: 1,
            activeProjectId: activeId,
            projects: projects.map((project) => ({ id: project.id, name: project.name, createdAt: "2026-12-16T08:00:00.000Z" }))
        } satisfies WorkspaceIndexFile
    };
    for (const project of projects) {
        const model = structuredClone(project.model ?? createSampleModel());
        model.name = project.name;
        files[`projects/${project.id}.json`] = {
            schemaVersion: 4,
            rev: project.rev ?? 1,
            updatedAt: "2026-12-16T08:00:00.000Z",
            model
        } satisfies ModelFile;
    }
    return files;
}

function readProjectFile(plugin: { files: Record<string, unknown> }, id: string): ModelFile {
    return plugin.files[`projects/${id}.json`] as ModelFile;
}

async function openProjectMenu(container: HTMLElement): Promise<void> {
    await fireEvent.click(container.querySelector("#uml-btn-proj-menu") as HTMLElement);
    await waitFor(() => expect(byTestId(container, "project-menu")).not.toBeNull());
}

function projectRowAct(container: HTMLElement, name: string, act: "pick" | "dup" | "del"): HTMLButtonElement {
    const rows = Array.from(container.querySelectorAll('[data-testid="project-row"]')) as HTMLElement[];
    const row = rows.find((candidate) => (candidate.querySelector(".uml-proj-row-name")?.textContent ?? "").trim() === name);
    if (!row) {
        throw new Error(`project row not found: ${name}`);
    }
    return row.querySelector(`[data-proj-act="${act}"]`) as HTMLButtonElement;
}

// ===========================================================================
// 新建 / 复制 / 改归属 (v1.8 §17.4 #6–7, §17.8, AC-182, AC-197 新增 UI path)
// ===========================================================================

describe("avoidance on create / duplicate / re-parent (§17.4 #6–7, §17.8, AC-182, AC-197)", () => {
    it("Bounded ContextForm ＋ 类 in a manual bounded context with a manual node (AC-197 / V19 UI path): b yields, p1 keeps its override, new node stays automatic", async () => {
        const { container, store, plugin } = await mountPanel({ model: manualPFixture(), debounceMs: 5 });
        await selectBy(container, "package:p1");
        const updateSpy = vi.spyOn(store, "update");
        const revBefore = store.getState().file.rev;

        await fireEvent.click(container.querySelector('[data-act="add-class-here"]') as HTMLElement);

        const state = store.getState().file.model;
        const created = state.classifiers.find((c) => c.name === "新类");
        expect(created).toMatchObject({ kind: "class", packageId: "p1" });
        // Active = the new automatic node; manual b is the yielding unit; p1 (manual package) never moves.
        expect(state.layout).toEqual({
            packages: { p1: { x: 28, y: 28 } },
            classifiers: { b: { x: 16, y: 282 } }
        });
        expect(layoutConflicts(state)).toEqual([]);
        expect(state.layout?.classifiers?.[created!.id]).toBeUndefined();
        expect(updateSpy).toHaveBeenCalledTimes(1);
        expect(toastText(container)).toBe(avoidToast("「订单行 OrderItem」"));
        // Selection moves to the new node; the DOM reflects the avoided layout (b two rows lower).
        expect(byTestId(container, "form-title").textContent).toBe("新类");
        expect(nodePos(container, "b")).toEqual({ x: 44, y: 310 });
        expect(nodeNums(container, "a")).toEqual({ x: 44, y: 62, w: 152, h: 58 });
        expect(pkgNums(container, "p1")).toEqual({ x: 28, y: 28, w: 184, h: 356 });
        // Persisted: same single layout override, rev +1.
        await waitFor(() => {
            const saved = readProjectFile(plugin, "prj-legacy");
            expect(saved.rev).toBe(revBefore + 1);
            expect(saved.model.layout).toEqual(state.layout);
        });
    });

    it("tree ＋ 类 in a bounded context with a manual sibling: the manual node yields to {16,282} and the new class gets no override", async () => {
        const { container, store } = await mountPanel({ model: pFixture() });
        await selectBy(container, "package:p");
        const updateSpy = vi.spyOn(store, "update");
        await fireEvent.click(byTestId(container, "add-class"));

        const state = store.getState().file.model;
        const created = state.classifiers.find((c) => c.name === "新类");
        expect(created?.packageId).toBe("p");
        expect(state.layout).toEqual({ classifiers: { b: { x: 16, y: 282 } } });
        expect(layoutConflicts(state)).toEqual([]);
        expect(updateSpy).toHaveBeenCalledTimes(1);
        expect(toastText(container)).toBe(avoidToast("「B」"));
        expect(nodePos(container, "b")).toEqual({ x: 44, y: 310 });
        expect(byTestId(container, "form-title").textContent).toBe("新类");
    });

    it("Bounded ContextForm ＋ 接口 in a bounded context with a manual sibling: the auto column grows onto b's spot → b yields to {16,290} + toast, the interface stays automatic", async () => {
        const { container, store } = await mountPanel({ model: pFixture() });
        await selectBy(container, "package:p");
        const updateSpy = vi.spyOn(store, "update");
        await fireEvent.click(container.querySelector('[data-act="add-iface-here"]') as HTMLElement);

        const state = store.getState().file.model;
        const created = state.classifiers.find((c) => c.name === "新接口");
        expect(created).toMatchObject({ kind: "interface", packageId: "p" });
        // Auto column: a (34..92), c (122..180), interface (210..282 = 44 + 14 + 14) — the interface lands
        // on b's manual spot (16,210) → manual b yields to the nearest free spot 290 (gap 8).
        expect(state.layout).toEqual({ classifiers: { b: { x: 16, y: 290 } } });
        expect(state.layout?.classifiers?.[created!.id]).toBeUndefined();
        expect(layoutConflicts(state)).toEqual([]);
        expect(updateSpy).toHaveBeenCalledTimes(1);
        expect(toastText(container)).toBe(avoidToast("「B」"));
        expect(nodePos(container, "b")).toEqual({ x: 44, y: 318 });
        expect(nodeNums(container, created!.id)).toEqual({ x: 44, y: 238, w: 152, h: 72 });
        expect(byTestId(container, "form-title").textContent).toBe("新接口");
    });

    it("normal paths on the pure-auto sample model: tree ＋ 限界上下文, Bounded ContextForm ＋ 子限界上下文 / ＋ 接口 and empty-state 新建 produce 0 conflicts, no overrides and no avoidance toast", async () => {
        // Tree ＋ 包
        {
            const { container, store } = await mountPanel({ model: createSampleModel() });
            const updateSpy = vi.spyOn(store, "update");
            await fireEvent.click(byTestId(container, "add-package"));
            const state = store.getState().file.model;
            expect(state.packages).toHaveLength(4);
            expect(state.packages[3]).toMatchObject({ parentId: null, name: "新限界上下文" });
            expect(state.layout).toBeUndefined();
            expect(layoutConflicts(state)).toEqual([]);
            expect(updateSpy).toHaveBeenCalledTimes(1);
            expect(toastText(container)).toBe("");
        }
        // PackageForm ＋ 子包 (selected pkg-order)
        {
            const { container, store } = await mountPanel({ model: createSampleModel() });
            await selectBy(container, "package:pkg-order");
            const updateSpy = vi.spyOn(store, "update");
            await fireEvent.click(container.querySelector('[data-act="add-subpkg"]') as HTMLElement);
            const state = store.getState().file.model;
            const created = state.packages.find((p) => p.name === "新子限界上下文");
            expect(created?.parentId).toBe("pkg-order");
            expect(state.layout).toBeUndefined();
            expect(layoutConflicts(state)).toEqual([]);
            expect(updateSpy).toHaveBeenCalledTimes(1);
            expect(toastText(container)).toBe("");
        }
        // PackageForm ＋ 接口 (selected pkg-order)
        {
            const { container, store } = await mountPanel({ model: createSampleModel() });
            await selectBy(container, "package:pkg-order");
            const updateSpy = vi.spyOn(store, "update");
            await fireEvent.click(container.querySelector('[data-act="add-iface-here"]') as HTMLElement);
            const state = store.getState().file.model;
            const created = state.classifiers.find((c) => c.name === "新接口");
            expect(created).toMatchObject({ kind: "interface", packageId: "pkg-order" });
            expect(state.layout).toBeUndefined();
            expect(layoutConflicts(state)).toEqual([]);
            expect(updateSpy).toHaveBeenCalledTimes(1);
            expect(toastText(container)).toBe("");
        }
        // Empty state 新建类
        {
            const empty: Model = { name: "", packages: [], classifiers: [], relations: [] };
            const { container, store } = await mountPanel({ model: empty });
            const updateSpy = vi.spyOn(store, "update");
            await fireEvent.click(byTestId(container, "empty-add-class"));
            const state = store.getState().file.model;
            expect(state.classifiers).toHaveLength(1);
            expect(state.classifiers[0]).toMatchObject({ kind: "class", name: "新类", packageId: null });
            expect(state.layout).toBeUndefined();
            expect(layoutConflicts(state)).toEqual([]);
            expect(updateSpy).toHaveBeenCalledTimes(1);
            expect(toastText(container)).toBe("");
        }
    });

    it("duplicate node (复制节点) in a bounded context with a manual sibling: the copy stays automatic, b yields and the toast merges「已复制」+ suffix", async () => {
        const { container, store } = await mountPanel({ model: pFixture() });
        await selectBy(container, "classifier:a");
        const updateSpy = vi.spyOn(store, "update");
        await fireEvent.click(container.querySelector('[data-act="dup-node"]') as HTMLElement);

        const state = store.getState().file.model;
        const copy = state.classifiers.find((c) => c.name === "A 副本");
        expect(copy).toMatchObject({ kind: "class", packageId: "p" });
        expect(state.layout).toEqual({ classifiers: { b: { x: 16, y: 282 } } });
        expect(state.layout?.classifiers?.[copy!.id]).toBeUndefined();
        expect(layoutConflicts(state)).toEqual([]);
        expect(updateSpy).toHaveBeenCalledTimes(1);
        expect(toastText(container)).toBe(`已复制${avoidSuffix("「B」")}`);
        expect(byTestId(container, "form-title").textContent).toBe("A 副本");
        expect(nodePos(container, "b")).toEqual({ x: 44, y: 310 });
    });

    it("duplicate node with no conflict (sample): the original「已复制」toast is byte-identical and no override is added", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        await selectBy(container, "classifier:n-product");
        const updateSpy = vi.spyOn(store, "update");
        await fireEvent.click(container.querySelector('[data-act="dup-node"]') as HTMLElement);

        const state = store.getState().file.model;
        expect(state.classifiers).toHaveLength(7);
        expect(state.layout).toBeUndefined();
        expect(layoutConflicts(state)).toEqual([]);
        expect(updateSpy).toHaveBeenCalledTimes(1);
        expect(toastText(container)).toBe("已复制");
    });

    it("ClassifierForm 改所属限界上下文 in a bounded context with a manual sibling: the node returns to the auto flow, the manual b yields", async () => {
        const model = pFixture();
        model.classifiers.push(cls("u", "U", null));
        const { container, store } = await mountPanel({ model });
        // Legal before: u is the automatic unassigned column left of package p.
        expect(layoutConflicts(model)).toEqual([]);
        await selectBy(container, "classifier:u");
        const updateSpy = vi.spyOn(store, "update");

        await fireEvent.change(container.querySelector('select[data-bind-change="node.packageId"]') as HTMLSelectElement, {
            target: { value: "p" }
        });

        const state = store.getState().file.model;
        expect(state.classifiers.find((c) => c.id === "u")?.packageId).toBe("p");
        expect(state.layout).toEqual({ classifiers: { b: { x: 16, y: 282 } } });
        expect(state.layout?.classifiers?.u).toBeUndefined();
        expect(layoutConflicts(state)).toEqual([]);
        expect(updateSpy).toHaveBeenCalledTimes(1);
        expect(toastText(container)).toBe(avoidToast("「B」"));
        expect(nodePos(container, "b")).toEqual({ x: 44, y: 310 });
    });

    it("ClassifierForm 改所属限界上下文 with no conflict (sample): no override, no toast", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        await selectBy(container, "classifier:n-product");
        const updateSpy = vi.spyOn(store, "update");
        await fireEvent.change(container.querySelector('select[data-bind-change="node.packageId"]') as HTMLSelectElement, {
            target: { value: "pkg-order" }
        });
        const state = store.getState().file.model;
        expect(state.classifiers.find((c) => c.id === "n-product")?.packageId).toBe("pkg-order");
        expect(state.layout).toBeUndefined();
        expect(layoutConflicts(state)).toEqual([]);
        expect(updateSpy).toHaveBeenCalledTimes(1);
        expect(toastText(container)).toBe("");
    });

    it("Bounded ContextForm 改上级限界上下文: moving Q under the manual bounded context P places Q automatically on b's spot → b yields (pinned), P keeps its override", async () => {
        const { container, store } = await mountPanel({ model: movePkgFixture() });
        expect(layoutConflicts(movePkgFixture())).toEqual([]);
        await selectBy(container, "package:q");
        const updateSpy = vi.spyOn(store, "update");

        await fireEvent.change(container.querySelector('select[data-bind-change="pkg.parentId"]') as HTMLSelectElement, {
            target: { value: "p" }
        });

        const state = store.getState().file.model;
        expect(state.packages.find((p) => p.id === "q")?.parentId).toBe("p");
        expect(state.layout).toEqual({
            packages: { p: { x: 400, y: 28 } },
            classifiers: { b: { x: 16, y: 98 } }
        });
        expect(state.layout?.packages?.q).toBeUndefined();
        expect(layoutConflicts(state)).toEqual([]);
        expect(updateSpy).toHaveBeenCalledTimes(1);
        expect(toastText(container)).toBe(avoidToast("「B」"));
        expect(pkgNums(container, "p")).toEqual({ x: 400, y: 28, w: 204, h: 172 });
        expect(pkgNums(container, "q")).toEqual({ x: 416, y: 62, w: 172, h: 50 });
        expect(nodePos(container, "b")).toEqual({ x: 416, y: 126 });
    });

    it("Bounded ContextForm 改上级限界上下文 with no conflict (sample): pure auto re-layout stays legal, no override, no toast", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        await selectBy(container, "package:pkg-pay");
        const updateSpy = vi.spyOn(store, "update");
        await fireEvent.change(container.querySelector('select[data-bind-change="pkg.parentId"]') as HTMLSelectElement, {
            target: { value: "pkg-order" }
        });
        const state = store.getState().file.model;
        expect(state.packages.find((p) => p.id === "pkg-pay")?.parentId).toBe("pkg-order");
        expect(state.layout).toBeUndefined();
        expect(layoutConflicts(state)).toEqual([]);
        expect(updateSpy).toHaveBeenCalledTimes(1);
        expect(toastText(container)).toBe("");
    });
});

// ===========================================================================
// 内容变化 (v1.8 §17.4 #8, §17.8, AC-183, AC-197 内容变化 UI path)
// ===========================================================================

describe("avoidance on content changes (§17.4 #8, §17.8, AC-183, AC-197)", () => {
    it("ClassifierForm name input: a longer name grows the manual box into its neighbour → the edited (manual) box yields + standalone toast", async () => {
        const { container, store } = await mountPanel({ model: xyFixture() });
        await selectBy(container, "classifier:x");
        const updateSpy = vi.spyOn(store, "update");

        await fireEvent.input(container.querySelector('input[data-bind="node.name"]') as HTMLInputElement, {
            target: { value: LONG_NODE_NAME }
        });

        const state = store.getState().file.model;
        expect(state.classifiers.find((c) => c.id === "x")?.name).toBe(LONG_NODE_NAME);
        // x (manual 340 wide) and y (manual) both manual → rule ②: the edited unit (x) yields.
        expect(state.layout).toEqual({ classifiers: { x: { x: 28, y: -44 }, y: { x: 188, y: 28 } } });
        expect(layoutConflicts(state)).toEqual([]);
        expect(updateSpy).toHaveBeenCalledTimes(1);
        // The toast name is resolved against the post-edit model (new name), not the old one.
        expect(toastText(container)).toBe(avoidToast(`「${LONG_NODE_NAME}」`));
        // Page shift y = 72 normalises the negative override: x renders at (28,28) width 340, y at (188,100).
        expect(nodeNums(container, "x")).toEqual({ x: 28, y: 28, w: 340, h: 58 });
        expect(nodePos(container, "y")).toEqual({ x: 188, y: 100 });
    });

    it("inline rename (commitRename, node): the same long name yields the edited manual box and toasts", async () => {
        const { container, store } = await mountPanel({ model: xyFixture() });
        await dblClick(container.querySelector('[data-name-hit="node:x"]') as Element, 10, 10);
        await waitFor(() => expect(container.querySelector("#inline-rename")).not.toBeNull());
        const input = container.querySelector("#inline-rename") as HTMLInputElement;
        const updateSpy = vi.spyOn(store, "update");
        input.value = LONG_NODE_NAME;
        await fireEvent.keyDown(input, { key: "Enter" });

        const state = store.getState().file.model;
        expect(state.layout).toEqual({ classifiers: { x: { x: 28, y: -44 }, y: { x: 188, y: 28 } } });
        expect(layoutConflicts(state)).toEqual([]);
        expect(updateSpy).toHaveBeenCalledTimes(1);
        expect(toastText(container)).toBe(avoidToast(`「${LONG_NODE_NAME}」`));
    });

    it("Bounded ContextForm name input: a longer bounded context name widens the manual bounded context into its neighbour → the edited bounded context yields + toast names the new bounded context name", async () => {
        const { container, store } = await mountPanel({ model: pkgRenameFixture() });
        await selectBy(container, "package:p1");
        const updateSpy = vi.spyOn(store, "update");

        await fireEvent.input(container.querySelector('input[data-bind="pkg.name"]') as HTMLInputElement, {
            target: { value: LONG_PKG_NAME }
        });

        const state = store.getState().file.model;
        expect(state.packages.find((p) => p.id === "p1")?.name).toBe(LONG_PKG_NAME);
        expect(state.layout).toEqual({ packages: { p1: { x: 28, y: -36 }, p2: { x: 208, y: 28 } } });
        expect(layoutConflicts(state)).toEqual([]);
        expect(updateSpy).toHaveBeenCalledTimes(1);
        expect(toastText(container)).toBe(avoidToast(`「${LONG_PKG_NAME}」限界上下文`));
        // Page shift y = 64: p1 renders at (28,28) 418 wide, p2 at (208,92).
        expect(pkgNums(container, "p1")).toMatchObject({ x: 28, y: 28, w: 464, h: 50 });
        expect(pkgNums(container, "p2")).toEqual({ x: 208, y: 92, w: 172, h: 50 });
    });

    it("inline rename (commitRename, bounded context): the long bounded context name yields the edited bounded context and toasts", async () => {
        const { container, store } = await mountPanel({ model: pkgRenameFixture() });
        await dblClick(container.querySelector('[data-name-hit="pkg:p1"]') as Element, 10, 10);
        await waitFor(() => expect(container.querySelector("#inline-rename")).not.toBeNull());
        const input = container.querySelector("#inline-rename") as HTMLInputElement;
        const updateSpy = vi.spyOn(store, "update");
        input.value = LONG_PKG_NAME;
        await fireEvent.keyDown(input, { key: "Enter" });

        const state = store.getState().file.model;
        expect(state.layout).toEqual({ packages: { p1: { x: 28, y: -36 }, p2: { x: 208, y: 28 } } });
        expect(layoutConflicts(state)).toEqual([]);
        expect(updateSpy).toHaveBeenCalledTimes(1);
        expect(toastText(container)).toBe(avoidToast(`「${LONG_PKG_NAME}」限界上下文`));
    });

    it("quick add (single line) that pushes the auto column into the manual sibling: toast merges「已添加」+ suffix, b yields to {16,234}", async () => {
        const { container, store } = await mountPanel({ model: p2attrsFixture() });
        await selectBy(container, "classifier:a");
        const updateSpy = vi.spyOn(store, "update");
        const quick = container.querySelector('[data-role="quick"][data-list="attributes"]') as HTMLInputElement;
        await fireEvent.input(quick, { target: { value: "- a3: int" } });
        await fireEvent.keyDown(quick, { key: "Enter" });

        const state = store.getState().file.model;
        expect(state.classifiers.find((c) => c.id === "a")?.attributes.map((item) => item.text)).toEqual(["- a1: int", "- a2: int", "- a3: int"]);
        expect(state.layout).toEqual({ classifiers: { b: { x: 16, y: 234 } } });
        expect(layoutConflicts(state)).toEqual([]);
        expect(updateSpy).toHaveBeenCalledTimes(1);
        expect(toastText(container)).toBe(`已添加${avoidSuffix("「B」")}`);
        expect(nodeNums(container, "a").h).toBe(98);
        expect(nodePos(container, "c")).toEqual({ x: 44, y: 190 });
        expect(nodePos(container, "b")).toEqual({ x: 44, y: 262 });
    });

    it("quick add single line without a conflict: the original「已添加」toast is byte-identical and the manual override is untouched", async () => {
        const { container, store } = await mountPanel({ model: pFixture() });
        await selectBy(container, "classifier:a");
        const updateSpy = vi.spyOn(store, "update");
        const quick = container.querySelector('[data-role="quick"][data-list="attributes"]') as HTMLInputElement;
        await fireEvent.input(quick, { target: { value: "- a1: int" } });
        await fireEvent.keyDown(quick, { key: "Enter" });

        const state = store.getState().file.model;
        // a grows 58 → 62: c bottom 184, b top 210 → gap 26 ≥ 8 → no conflict.
        expect(state.layout).toEqual({ classifiers: { b: { x: 16, y: 210 } } });
        expect(layoutConflicts(state)).toEqual([]);
        expect(updateSpy).toHaveBeenCalledTimes(1);
        expect(toastText(container)).toBe("已添加");
    });

    it("multi-line paste that grows the auto node into the manual b (AC-197 content-change path): b yields, toast merges「已添加 3 条」+ suffix", async () => {
        const { container, store } = await mountPanel({ model: manualPFixture() });
        await selectBy(container, "classifier:a");
        const updateSpy = vi.spyOn(store, "update");
        const quick = container.querySelector('[data-role="quick"][data-list="attributes"]') as HTMLInputElement;
        await fireEvent.paste(quick, { clipboardData: { getData: () => "- x1: int\n- x2: int\n- x3: int" } });

        const state = store.getState().file.model;
        expect(state.classifiers.find((c) => c.id === "a")?.attributes).toHaveLength(3);
        expect(state.layout).toEqual({
            packages: { p1: { x: 28, y: 28 } },
            classifiers: { b: { x: 16, y: 234 } }
        });
        expect(layoutConflicts(state)).toEqual([]);
        expect(updateSpy).toHaveBeenCalledTimes(1);
        expect(toastText(container)).toBe(`已添加 3 条${avoidSuffix("「订单行 OrderItem」")}`);
        expect(nodeNums(container, "a").h).toBe(98);
        expect(nodePos(container, "b")).toEqual({ x: 44, y: 262 });
    });

    it("inline member rows added on the canvas (finishMemberEdit): the third row pushes c into b → b yields + standalone toast", async () => {
        const { container, store } = await mountPanel({ model: pFixture() });
        const updateSpy = vi.spyOn(store, "update");
        await dblClick(container.querySelector('[data-member-hit="node:a|attributes"]') as Element, 10, 10);
        await waitFor(() => expect(container.querySelector("#inline-member")).not.toBeNull());
        const input = container.querySelector("#inline-member") as HTMLInputElement;
        for (const text of ["- x1: int", "- x2: int", "- x3: int"]) {
            input.value = text;
            await fireEvent.keyDown(input, { key: "Enter" });
        }
        // Enter only buffers the rows; Esc closes the editor and commits them in ONE store update.
        await fireEvent.keyDown(input, { key: "Escape" });
        await waitFor(() => expect(container.querySelector("#inline-member")).toBeNull());

        const state = store.getState().file.model;
        expect(state.classifiers.find((c) => c.id === "a")?.attributes.map((item) => item.text)).toEqual(["- x1: int", "- x2: int", "- x3: int"]);
        expect(state.layout).toEqual({ classifiers: { b: { x: 16, y: 234 } } });
        expect(layoutConflicts(state)).toEqual([]);
        expect(updateSpy).toHaveBeenCalledTimes(1);
        expect(toastText(container)).toBe(avoidToast("「B」"));
        expect(nodeNums(container, "a").h).toBe(98);
        expect(nodePos(container, "b")).toEqual({ x: 44, y: 262 });
    });

    it("inline row edit (MemberListEditor onInlineInput): a long attribute widens the auto box into the manual b → b yields and the toast names it once", async () => {
        const { container, store } = await mountPanel({ model: inlineInputFixture() });
        await selectBy(container, "classifier:a");
        const updateSpy = vi.spyOn(store, "update");
        const row = container.querySelector('input[data-role="inline"][data-list="attributes"]') as HTMLInputElement;
        await fireEvent.input(row, { target: { value: "- aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa: int" } });

        const state = store.getState().file.model;
        // Widened box (320) re-centres and collides with manual b → iterative push ends with b at {504,34}.
        expect(state.layout).toEqual({ classifiers: { b: { x: 504, y: 34 } } });
        expect(layoutConflicts(state)).toEqual([]);
        expect(updateSpy).toHaveBeenCalledTimes(1);
        // b was moved over several solver steps but the toast deduplicates names in move order.
        expect(toastText(container)).toBe(avoidToast("「B」"));
        expect(nodeNums(container, "a")).toEqual({ x: 204, y: 62, w: 320, h: 62 });
        expect(nodePos(container, "b")).toEqual({ x: 532, y: 62 });
    });

    it("inline row Enter (MemberListEditor onInlineKeydown): inserting a blank row grows the box → b yields + standalone toast", async () => {
        const { container, store } = await mountPanel({ model: p2attrsFixture() });
        await selectBy(container, "classifier:a");
        const updateSpy = vi.spyOn(store, "update");
        const row = container.querySelector('input[data-role="inline"][data-list="attributes"]') as HTMLInputElement;
        row.value = "- a1: int";
        await fireEvent.keyDown(row, { key: "Enter" });
        await wait(0);

        const state = store.getState().file.model;
        expect(state.classifiers.find((c) => c.id === "a")?.attributes.map((item) => item.text)).toEqual(["- a1: int", "", "- a2: int"]);
        expect(state.layout).toEqual({ classifiers: { b: { x: 16, y: 234 } } });
        expect(layoutConflicts(state)).toEqual([]);
        expect(updateSpy).toHaveBeenCalledTimes(1);
        expect(toastText(container)).toBe(avoidToast("「B」"));
    });
});

// ===========================================================================
// 关联类 (v1.8 §17.4 #9, AC-182)
// ===========================================================================

describe("avoidance on association classes (§17.4 #9, AC-182)", () => {
    it("new association class keeps the existing anchoring (≥ 8px gap), gets no override and the original toast", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        await openRelation(container, "e-item-product");
        const updateSpy = vi.spyOn(store, "update");

        await fireEvent.click(container.querySelector('[data-act="edge-add-assoc"]') as HTMLElement);

        const state = store.getState().file.model;
        const created = state.classifiers.find((c) => c.name === "关联类");
        expect(created).toMatchObject({ kind: "class", packageId: null });
        expect(state.relations.find((r) => r.id === "e-item-product")?.associationClassId).toBe(created!.id);
        // Anchoring already clears every box by 8px → the default-mode pass is a no-op (no override written).
        expect(state.layout).toBeUndefined();
        expect(layoutConflicts(state)).toEqual([]);
        expect(updateSpy).toHaveBeenCalledTimes(1);
        expect(toastText(container)).toBe("已新建关联类「关联类」并挂到当前关系（自动落在关系线中点下方）");
        expect(nodeNums(container, created!.id)).toEqual({ x: 223, y: 381, w: 152, h: 58 });
        expect(byTestId(container, "form-title").textContent).toBe("关联类");
    });

    it("selecting an existing classifier as association class (改选已有) stays conflict-free with no override / toast", async () => {
        const { container, store } = await mountPanel({ model: createSampleModel() });
        await openRelation(container, "e-order-pay");
        const updateSpy = vi.spyOn(store, "update");
        await fireEvent.change(container.querySelector('select[data-bind-change="edge.associationClassId"]') as HTMLSelectElement, {
            target: { value: "n-card" }
        });
        const state = store.getState().file.model;
        expect(state.relations.find((r) => r.id === "e-order-pay")?.associationClassId).toBe("n-card");
        expect(state.layout).toBeUndefined();
        expect(layoutConflicts(state)).toEqual([]);
        expect(updateSpy).toHaveBeenCalledTimes(1);
        expect(toastText(container)).toBe("");
    });
});

// ===========================================================================
// 双击空白新建 (v1.8 §17.4 #5: findFreeSpot unchanged; default-mode pass no-op)
// ===========================================================================

describe("double-click blank create keeps findFreeSpot (v1.8 §17.4 #5)", () => {
    it("creates the node with the findFreeSpot override only (no extra move, no toast, 0 conflicts)", async () => {
        const model = createSampleModel();
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await mountPanel({ model });
        mockSvgRect(container.querySelector(".uml-diagram") as SVGSVGElement, layout.width, layout.height);
        const svg = container.querySelector(".uml-diagram") as Element;
        const updateSpy = vi.spyOn(store, "update");

        await dblClick(svg, 500, 250);
        await waitFor(() => expect(queryByTestId(container, "create-menu")).not.toBeNull());
        await fireEvent.click(container.querySelector('.uml-create-item[data-create="class"]') as HTMLElement);
        await waitFor(() => expect(queryByTestId(container, "create-menu")).toBeNull());

        const state = store.getState().file.model;
        const created = state.classifiers[6];
        // Same deterministic free spot as before (v7 findFreeSpot behaviour unchanged).
        expect(state.layout).toEqual({ classifiers: { [created.id]: { x: 424, y: 221 } } });
        expect(layoutConflicts(state)).toEqual([]);
        expect(updateSpy).toHaveBeenCalledTimes(1);
        expect(toastText(container)).toBe("");
    });
});

// ===========================================================================
// 加载旧工程 / 项目切换 / 复制 / 删除 (§17.9 UI)
// ===========================================================================

describe("legacy project opening on the panel (§17.9 UI: startup toast, switch, copy, delete)", () => {
    it("startup: a conflicting active project is legalised on load, saved rev + 1, and the avoid toast appears after a short delay", async () => {
        const { container, store, plugin } = await mountPanel({ model: manualPFixture(122) });
        // Nothing is shown immediately (the load toast is deferred briefly, Demo uses 120ms).
        expect(toastText(container)).toBe("");
        await waitFor(() => expect(toastText(container)).toBe(avoidToast("「订单行 OrderItem」")), { timeout: 1500 });

        // AC-197 on open: only b yields; the manual package p1 keeps its override.
        const state = store.getState();
        expect(state.file.model.layout).toEqual({
            packages: { p1: { x: 28, y: 28 } },
            classifiers: { b: { x: 16, y: 194 } }
        });
        expect(layoutConflicts(state.file.model)).toEqual([]);
        expect(state.file.rev).toBe(2);
        expect(state.dirty).toBe(false);
        expect(readProjectFile(plugin, "prj-legacy").rev).toBe(2);
        expect(readProjectFile(plugin, "prj-legacy").model.layout).toEqual(state.file.model.layout);
        // Rendered box reflects the avoided override (page 28 + 194 = 222).
        expect(nodePos(container, "b")).toEqual({ x: 44, y: 222 });
    });

    it("startup with a legal manual layout: nothing is written and no toast appears", async () => {
        const { container, store, plugin } = await mountPanel({ model: legalSample("合法工程") });
        await wait(220);
        expect(toastText(container)).toBe("");
        expect(store.getState().file.rev).toBe(1);
        expect(store.getState().file.model.layout).toEqual({ packages: { "pkg-order": { x: 900, y: 420 } } });
        expect(plugin.files["projects/prj-legacy.json"]).toMatchObject({ rev: 1 });
    });

    it("F7 (AC-184e): a panel instance torn down before the deferred load-avoid toast fires does not swallow it — the next mount shows it exactly once", async () => {
        // SiYuan auto-restoring the custom tab at boot: a transient instance mounts and is destroyed
        // within AVOID_LOAD_TOAST_DELAY_MS; the surviving instance must still show the toast.
        const first = await mountPanel({ model: manualPFixture(122) });
        expect(toastText(first.container)).toBe("");
        first.unmount();
        // Cleanup only cancels the timer — the pending moves were NOT consumed by the dead instance.
        expect(first.store.peekAvoidMoved()).toEqual(["node:b"]);
        await wait(220);
        expect(first.store.peekAvoidMoved()).toEqual(["node:b"]);

        const second = render(ModelPanel, { props: { store: first.store, now: () => FIXED_NOW } });
        await waitFor(() => expect(toastText(second.container)).toBe(avoidToast("「订单行 OrderItem」")), { timeout: 1500 });
        // Consumed exactly once by the instance that actually showed the toast.
        expect(first.store.peekAvoidMoved()).toEqual([]);
        expect(first.store.consumeAvoidMoved()).toEqual([]);

        // "只弹一次": after the surviving instance is gone, a later mount has nothing pending → no toast.
        second.unmount();
        const third = render(ModelPanel, { props: { store: first.store, now: () => FIXED_NOW } });
        await wait(220);
        expect(toastText(third.container)).toBe("");
    });

    it("F7 (AC-184e): two panel instances mounted within the same delay window still emit the load-avoid toast only once", async () => {
        const first = await mountPanel({ model: manualPFixture(122) });
        const second = render(ModelPanel, { props: { store: first.store, now: () => FIXED_NOW } });
        const texts = (): string[] => [toastText(first.container), toastText(second.container)];
        await waitFor(() => expect(texts().filter((text) => text !== "")).toEqual([avoidToast("「订单行 OrderItem」")]), {
            timeout: 1500
        });
        await wait(220);
        expect(texts().filter((text) => text !== "")).toHaveLength(1);
        expect(first.store.peekAvoidMoved()).toEqual([]);
    });

    it("switching to a project with legacy overlaps legalises it on open and shows the avoid toast instead of the switch toast; switching back keeps the plain toast", async () => {
        const plugin = fakePlugin(
            seedWorkspace(
                [
                    { id: "prj-a", name: "甲", model: legalSample("甲"), rev: 1 },
                    { id: "prj-b", name: "乙", model: legacyOverlapSample("乙"), rev: 5 }
                ],
                "prj-a"
            )
        );
        const { container, store } = await mountPanel({ plugin });
        await openProjectMenu(container);
        await fireEvent.click(projectRowAct(container, "乙", "pick"));

        await waitFor(() =>
            expect(toastText(container)).toBe(avoidToast("「订单 Order」、「商品」限界上下文"))
        );
        expect(store.getState().activeProjectId).toBe("prj-b");
        const diskB = readProjectFile(plugin, "prj-b");
        expect(diskB.rev).toBe(6);
        expect(diskB.model.layout).toEqual({
            classifiers: { "n-order": { x: 16, y: 150 } },
            packages: { "pkg-product": { x: 386, y: -132 } }
        });
        expect(layoutConflicts(diskB.model)).toEqual([]);

        // Back to the legal project → normal switch toast (no avoidance).
        await openProjectMenu(container);
        await fireEvent.click(projectRowAct(container, "甲", "pick"));
        await waitFor(() => expect(toastText(container)).toBe("已切换到工程「甲」"));
        expect(store.getState().activeProjectId).toBe("prj-a");
    });

    it("copying a non-active project with legacy overlaps legalises the copy's initial model (rev 1) and toasts the avoid message", async () => {
        const plugin = fakePlugin(
            seedWorkspace(
                [
                    { id: "prj-a", name: "甲", model: legalSample("甲"), rev: 1 },
                    { id: "prj-b", name: "乙", model: legacyOverlapSample("乙"), rev: 5 }
                ],
                "prj-a"
            )
        );
        const sourceBefore = JSON.stringify(readProjectFile(plugin, "prj-b"));
        const { container, store } = await mountPanel({ plugin });
        await openProjectMenu(container);
        await fireEvent.click(projectRowAct(container, "乙", "dup"));

        await waitFor(() => expect(toastText(container)).toBe(avoidToast("「订单 Order」、「商品」限界上下文")));
        const state = store.getState();
        const copyId = state.activeProjectId;
        expect(copyId).not.toBe("prj-b");
        const diskCopy = readProjectFile(plugin, copyId);
        expect(diskCopy.rev).toBe(1);
        expect(diskCopy.model.name).toBe("乙 副本");
        expect(diskCopy.model.layout).toEqual({
            classifiers: { "n-order": { x: 16, y: 150 } },
            packages: { "pkg-product": { x: 386, y: -132 } }
        });
        expect(layoutConflicts(diskCopy.model)).toEqual([]);
        // The source file was only read, never opened or rewritten.
        expect(JSON.stringify(readProjectFile(plugin, "prj-b"))).toBe(sourceBefore);
    });

    it("deleting the active project legalises the neighbour it activates and toasts the avoid message (not the delete toast)", async () => {
        const plugin = fakePlugin(
            seedWorkspace(
                [
                    { id: "prj-a", name: "甲", model: legalSample("甲"), rev: 1 },
                    { id: "prj-b", name: "乙", model: legacyOverlapSample("乙"), rev: 5 }
                ],
                "prj-a"
            )
        );
        const { container, store } = await mountPanel({ plugin });
        await openProjectMenu(container);
        await fireEvent.click(projectRowAct(container, "甲", "del"));
        await waitFor(() => expect(byTestId(container, "confirm-dialog")).not.toBeNull());
        await fireEvent.click(byTestId(container, "confirm-ok"));

        await waitFor(() => expect(toastText(container)).toBe(avoidToast("「订单 Order」、「商品」限界上下文")));
        expect(store.getState().activeProjectId).toBe("prj-b");
        const diskB = readProjectFile(plugin, "prj-b");
        expect(diskB.rev).toBe(6);
        expect(diskB.model.layout).toEqual({
            classifiers: { "n-order": { x: 16, y: 150 } },
            packages: { "pkg-product": { x: 386, y: -132 } }
        });
        expect(layoutConflicts(diskB.model)).toEqual([]);
    });
});
