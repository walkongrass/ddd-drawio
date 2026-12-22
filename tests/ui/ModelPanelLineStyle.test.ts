import { readFileSync } from "node:fs";
import { fireEvent, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computeClassLayout, type Point } from "@/model/drawio/classLayout";
import { createSampleProjectModel } from "@/model/uml/sample";
import type { Classifier, ClassRelation, Model, RoutePoint } from "@/model/uml/types";
import { rightLaneModel } from "../model/drawio/umlFixtures";
import { byTestId, enMessages, mountPanel, queryByTestId, wait, zhMessages } from "./helpers";

const scss = readFileSync("src/index.scss", "utf8");
const TOAST_ROUTED = "已调整连线走线（位置已保存、导出同步；「重置布局」可恢复）";
const TOAST_POINT_DELETED = "已删除折点（走线已保存、导出同步）";
const TOAST_ROUTE_RESET = "已恢复自动走线";
const ZH_RESET_LINE =
    "将清除所有手动调整的限界上下文位置 / 大小与类 / 接口位置 / 大小，恢复自动布局。备注的手动位置一并清除。关系连线的手动走线一并清除。连线样式一并恢复自动。类、接口、关系与文字内容不受影响。确定重置？";
const EN_RESET_LINE =
    "All manually adjusted bounded context positions / sizes and class / interface positions / sizes will be cleared and the automatic layout restored. Manual note positions will also be cleared. Manual relation routes will also be cleared. Line styles are also reset to automatic. Classes, interfaces, relations and text are not affected. Reset?";

function cls(id: string, name: string, attributes: string[] = []): Classifier {
    return {
        id,
        kind: "class",
        packageId: null,
        name,
        abstract: false,
        attributes: attributes.map((text, index) => ({ id: `m-${id}-a${index + 1}`, text })),
        methods: []
    };
}

function rel(
    id: string,
    fromId: string,
    toId: string,
    kind: ClassRelation["kind"] = "ASSOCIATION",
    extra: Partial<ClassRelation> = {}
): ClassRelation {
    return { id, kind, fromId, toId, label: "", fromMultiplicity: "", toMultiplicity: "", ...extra };
}

/** Three unassigned classes at fixed manual positions: a (100,100), b (420,100), c (260,360). */
function fixture(relations: ClassRelation[], routes?: Record<string, RoutePoint[]>): Model {
    const layout: NonNullable<Model["layout"]> = {
        classifiers: { a: { x: 100, y: 100 }, b: { x: 420, y: 100 }, c: { x: 260, y: 360 } }
    };
    if (routes) {
        layout.relations = routes;
    }
    return {
        name: "线型画布",
        packages: [],
        classifiers: [cls("a", "A", ["- a: int"]), cls("b", "B", ["- b: int"]), cls("c", "C", ["- c: int"])],
        relations,
        layout
    };
}

/** Three collinear classes: the straight a → b line crosses the middle box `mid`. */
function blockedFixture(relations: ClassRelation[], routes?: Record<string, RoutePoint[]>): Model {
    const layout: NonNullable<Model["layout"]> = {
        classifiers: { a: { x: 100, y: 100 }, mid: { x: 300, y: 100 }, b: { x: 560, y: 100 } }
    };
    if (routes) {
        layout.relations = routes;
    }
    return {
        name: "直线穿框预览",
        packages: [],
        classifiers: [cls("a", "A", ["- a: int"]), cls("mid", "Mid", ["- m: int"]), cls("b", "B", ["- b: int"])],
        relations,
        layout
    };
}

/** Pure auto-layout model (no `layout` key at all): two classes a → b. */
function autoModel(relations: ClassRelation[]): Model {
    return {
        name: "仅线型",
        packages: [],
        classifiers: [cls("a", "A", ["- a: int"]), cls("b", "B", ["- b: int"])],
        relations
    };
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

function modelOf(store: { getState(): { file: { model: Model } } }): Model {
    return store.getState().file.model;
}

function relationOf(store: { getState(): { file: { model: Model } } }, id: string): ClassRelation | undefined {
    return store.getState().file.model.relations.find((relation) => relation.id === id);
}

function toastText(container: HTMLElement): string {
    return (byTestId(container, "toast").textContent ?? "").trim();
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

function edgeHaloD(container: HTMLElement, id: string): string {
    return edgeHalo(container, id).getAttribute("d") ?? "";
}

function lineStyleSelect(container: HTMLElement): HTMLSelectElement {
    const select = container.querySelector('select[data-bind-change="edge.lineStyle"]');
    if (!select) {
        throw new Error("line style select not found");
    }
    return select as HTMLSelectElement;
}

async function chooseLineStyle(container: HTMLElement, value: "auto" | "straight" | "bend"): Promise<void> {
    const select = lineStyleSelect(container);
    select.value = value;
    await fireEvent.change(select);
}

async function clickEdge(container: HTMLElement, id: string, clientX = 0, clientY = 0): Promise<void> {
    const halo = edgeHalo(container, id);
    await fireEvent.pointerDown(halo, { button: 0, clientX, clientY });
    await fireEvent.pointerUp(window, { clientX, clientY });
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

function handleCenters(container: HTMLElement): Point[] {
    return handles(container).map((el) => {
        const dot = el.querySelector(".route-dot") as Element;
        return { x: Number(dot.getAttribute("cx")), y: Number(dot.getAttribute("cy")) };
    });
}

function midpoint(a: Point, b: Point): Point {
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

function rounded(points: Point[]): RoutePoint[] {
    return points.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }));
}

function confirmLines(container: HTMLElement): string[] {
    return Array.from(container.querySelectorAll('[data-testid="confirm-line"]')).map((el) => el.textContent ?? "");
}

function routeInfoText(container: HTMLElement): string {
    return (byTestId(container, "relation-route-info").textContent ?? "").trim();
}

let clock = 1000;

beforeEach(() => {
    clock = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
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

describe("RelationForm — 连线样式 select (§22.2.1, AC-312)", () => {
    it("renders 连线样式 after the association-class section and before the route row, defaulting to 自动", async () => {
        const { container } = await setup(fixture([rel("r1", "a", "b")]));
        await clickEdge(container, "r1");

        const select = lineStyleSelect(container);
        expect(select.tagName).toBe("SELECT");
        expect(select.getAttribute("data-testid")).toBe("edge-line-style");
        expect(Array.from(select.options).map((o) => o.value)).toEqual(["auto", "straight", "bend"]);
        expect(Array.from(select.options).map((o) => o.textContent)).toEqual(["自动", "直线", "折线（任意弯折）"]);
        expect(select.value).toBe("auto");
        expect(select.closest("label")?.textContent ?? "").toContain("连线样式");
        // No hint for 自动; no manual-route row without bend points.
        expect(queryByTestId(container, "line-style-bend-hint")).toBeNull();
        expect(queryByTestId(container, "relation-route-info")).toBeNull();

        // DOM order with a routed relation: association-class section → 连线样式 select → 手动走线 / 恢复自动走线 row.
        const W = [{ x: 330, y: 160 }, { x: 330, y: 280 }];
        const routed = await setup(fixture([rel("r1", "a", "b", "ASSOCIATION", { lineStyle: "straight" })], { r1: W }));
        await clickEdge(routed.container, "r1");
        expect(routeInfoText(routed.container)).toBe("手动走线 · 2 个折点（拖动连线调整；已保存、导出同步）");
        const body = routed.container.querySelector("#uml-form .uml-fbody") as HTMLElement;
        const order = Array.from(body.querySelectorAll("[data-bind-change], [data-act]")).map((el) => el.getAttribute("data-bind-change") ?? el.getAttribute("data-act"));
        expect(order.indexOf("edge.lineStyle")).toBeGreaterThan(order.indexOf("edge.associationClassId"));
        expect(order.indexOf("edge.lineStyle")).toBeLessThan(order.indexOf("edge-reset-route"));
        // The hint row has its own CSS rule right under the select.
        expect(scss).toMatch(/\.uml-line-style-hint\s*\{[^}]*margin:/);
    });

    it("uses the English labels (Line style / Auto / Straight / Polyline (free bends)) and shows no hint for Auto", async () => {
        const { container } = await setup(fixture([rel("r1", "a", "b")]), { lang: "en_US" });
        await clickEdge(container, "r1");
        const select = lineStyleSelect(container);
        expect(Array.from(select.options).map((o) => o.textContent)).toEqual(["Auto", "Straight", "Polyline (free bends)"]);
        expect(select.closest("label")?.textContent ?? "").toContain("Line style");
        expect(select.value).toBe("auto");
        expect(queryByTestId(container, "line-style-bend-hint")).toBeNull();
    });

    it("three options take effect and save immediately: straight / bend write lineStyle, auto deletes the field", async () => {
        const { container, store, plugin } = await setup(fixture([rel("r1", "a", "b")]));
        await clickEdge(container, "r1");
        const select = lineStyleSelect(container);

        await chooseLineStyle(container, "straight");
        expect(relationOf(store, "r1")?.lineStyle).toBe("straight");
        expect(modelOf(store).layout?.relations).toBeUndefined();
        expect(JSON.stringify(relationOf(store, "r1"))).toContain('"lineStyle":"straight"');
        expect(toastText(container)).toBe("");

        await chooseLineStyle(container, "bend");
        expect(relationOf(store, "r1")?.lineStyle).toBe("bend");
        expect(modelOf(store).layout?.relations).toBeUndefined();
        expect(select.value).toBe("bend");
        expect(toastText(container)).toBe("");
        // 「折线」 without bend points shows the hint row (and no manual-route row yet).
        const hint = byTestId(container, "line-style-bend-hint");
        expect(hint.textContent?.trim()).toBe("拖动连线即可弯折");
        expect(queryByTestId(container, "relation-route-info")).toBeNull();

        await chooseLineStyle(container, "auto");
        const relation = relationOf(store, "r1");
        expect(relation && "lineStyle" in relation).toBe(false);
        expect(JSON.stringify(modelOf(store))).not.toContain("lineStyle");
        expect(select.value).toBe("auto");
        expect(queryByTestId(container, "line-style-bend-hint")).toBeNull();
        expect(toastText(container)).toBe("");
        // Saved without any lineStyle / "auto" value.
        await wait(20);
        const saved = plugin.files["projects/prj-legacy.json"] as { model: Model };
        expect(JSON.stringify(saved.model)).not.toContain("lineStyle");
    });

    it("keeps the hint hidden when points exist; 自动 / 直线 never show the hint", async () => {
        // Old project: bend points but no lineStyle → displays 折线 + points row, no hint.
        const W = [{ x: 330, y: 160 }, { x: 330, y: 280 }];
        const { container, store } = await setup(fixture([rel("r1", "a", "b")], { r1: W }));
        await clickEdge(container, "r1");
        const select = lineStyleSelect(container);
        expect(select.value).toBe("bend");
        expect(queryByTestId(container, "line-style-bend-hint")).toBeNull();
        expect(routeInfoText(container)).toBe("手动走线 · 2 个折点（拖动连线调整；已保存、导出同步）");
        expect("lineStyle" in (relationOf(store, "r1") as object)).toBe(false);

        // 折线 re-selected on old data: no-op, lineStyle is NOT written (byte-identical).
        const before = JSON.stringify(modelOf(store));
        await chooseLineStyle(container, "bend");
        expect(JSON.stringify(modelOf(store))).toBe(before);
        expect("lineStyle" in (relationOf(store, "r1") as object)).toBe(false);

        // 自动 clears the points (toast once) → no hint, no route row.
        await chooseLineStyle(container, "auto");
        expect(relationOf(store, "r1")?.lineStyle).toBeUndefined();
        expect(modelOf(store).layout?.relations).toBeUndefined();
        expect(queryByTestId(container, "line-style-bend-hint")).toBeNull();
        expect(queryByTestId(container, "relation-route-info")).toBeNull();
        expect(toastText(container)).toBe("已切换为「自动」，该连线的 2 个折点已清除");
        expect(select.value).toBe("auto");

        // 直线 → no hint; switching bend (no points) → hint again; straight → hint hidden.
        const plain = await setup(fixture([rel("r1", "a", "b")]));
        await clickEdge(plain.container, "r1");
        await chooseLineStyle(plain.container, "straight");
        expect(queryByTestId(plain.container, "line-style-bend-hint")).toBeNull();
        expect(relationOf(plain.store, "r1")?.lineStyle).toBe("straight");
        await chooseLineStyle(plain.container, "bend");
        expect(byTestId(plain.container, "line-style-bend-hint").textContent?.trim()).toBe("拖动连线即可弯折");
        await chooseLineStyle(plain.container, "straight");
        expect(queryByTestId(plain.container, "line-style-bend-hint")).toBeNull();
        expect(toastText(plain.container)).toBe("");
    });

    it("switching from bend-with-points to 直线 clears the points and toasts once with 直线 and the count", async () => {
        const W = [{ x: 330, y: 160 }, { x: 330, y: 240 }, { x: 330, y: 300 }];
        const { container, store } = await setup(fixture([rel("r1", "a", "b", "ASSOCIATION", { lineStyle: "bend" })], { r1: W }));
        await clickEdge(container, "r1");
        expect(handles(container)).toHaveLength(3);
        await chooseLineStyle(container, "straight");
        expect(relationOf(store, "r1")?.lineStyle).toBe("straight");
        expect(modelOf(store).layout?.relations?.r1).toBeUndefined();
        expect(handles(container)).toHaveLength(0);
        expect(queryByTestId(container, "relation-route-info")).toBeNull();
        expect(queryByTestId(container, "line-style-bend-hint")).toBeNull();
        expect(lineStyleSelect(container).value).toBe("straight");
        expect(toastText(container)).toBe("已切换为「直线」，该连线的 3 个折点已清除");
        // Saved: lineStyle straight, points gone.
        await wait(20);
        const savedModel = modelOf(store);
        expect(savedModel.layout?.relations).toBeUndefined();
        expect(savedModel.relations.find((r) => r.id === "r1")?.lineStyle).toBe("straight");
    });

    it("hand-edited straight + bend points shows 直线 + the points row, previews a straight line; 折线 activates the existing points", async () => {
        const W = [{ x: 330, y: 160 }, { x: 330, y: 280 }];
        const handEdited = fixture([rel("r1", "a", "b", "ASSOCIATION", { lineStyle: "straight" })], { r1: W });
        const { container, store } = await setup(handEdited);
        await clickEdge(container, "r1");
        const select = lineStyleSelect(container);
        expect(select.value).toBe("straight");
        expect(queryByTestId(container, "line-style-bend-hint")).toBeNull();
        expect(routeInfoText(container)).toBe("手动走线 · 2 个折点（拖动连线调整；已保存、导出同步）");
        expect(container.querySelector('[data-act="edge-reset-route"]')).not.toBeNull();
        // Preview geometry = straight (no waypoints, no handles); the points data stays untouched.
        expect(computeClassLayout(modelOf(store), "zh").edges.r1.route).toBe("straight");
        expect(computeClassLayout(modelOf(store), "zh").edges.r1.waypoints).toEqual([]);
        expect(handles(container)).toHaveLength(0);
        expect(modelOf(store).layout?.relations?.r1).toEqual(W);
        // The drawn edge has no bend: same path as the same fixture without stored points.
        const control = await setup(fixture([rel("r1", "a", "b")]));
        await clickEdge(control.container, "r1");
        expect(edgeHaloD(container, "r1")).toBe(edgeHaloD(control.container, "r1"));
        expect(edgeHaloD(container, "r1").match(/ L /g)?.length).toBe(1);

        // 直线 → 折线: existing points take effect immediately, nothing cleared, no toast.
        await chooseLineStyle(container, "bend");
        expect(relationOf(store, "r1")?.lineStyle).toBe("bend");
        expect(modelOf(store).layout?.relations?.r1).toEqual(W);
        expect(select.value).toBe("bend");
        expect(queryByTestId(container, "line-style-bend-hint")).toBeNull();
        expect(routeInfoText(container)).toBe("手动走线 · 2 个折点（拖动连线调整；已保存、导出同步）");
        expect(handles(container)).toHaveLength(2);
        expect(toastText(container)).toBe("");
        expect(computeClassLayout(modelOf(store), "zh").edges.r1.route).toBe("polyline");
        expect(edgeHaloD(container, "r1").match(/ L /g)?.length).toBe(3);

        // 折线 with points → 自动 clears them and toasts once.
        await chooseLineStyle(container, "auto");
        expect(relationOf(store, "r1")?.lineStyle).toBeUndefined();
        expect("lineStyle" in (relationOf(store, "r1") as object)).toBe(false);
        expect(modelOf(store).layout?.relations).toBeUndefined();
        expect(toastText(container)).toBe("已切换为「自动」，该连线的 2 个折点已清除");
    });

    it("preview follows the line style: straight crosses the blocker, auto detours, bend without points shares the auto curve", async () => {
        const { container, store } = await setup(blockedFixture([rel("r1", "a", "b", "DEPENDENCY")]));
        await clickEdge(container, "r1");
        const autoD = edgeHaloD(container, "r1");
        expect(autoD.match(/ L /g)?.length).toBe(3);
        expect(computeClassLayout(modelOf(store), "zh").edges.r1.route).toBe("polyline");
        expect(computeClassLayout(modelOf(store), "zh").edges.r1.lane).toBe("between");

        // 直线: no detour — the edge is drawn as a single straight segment (crossing the middle box).
        await chooseLineStyle(container, "straight");
        expect(relationOf(store, "r1")?.lineStyle).toBe("straight");
        expect(edgeHaloD(container, "r1").match(/ L /g)?.length).toBe(1);
        expect(edgeHaloD(container, "r1")).not.toBe(autoD);
        expect(computeClassLayout(modelOf(store), "zh").edges.r1.route).toBe("straight");
        expect(computeClassLayout(modelOf(store), "zh").edges.r1.lane).toBeNull();

        // 折线 without points: draws exactly like auto again (no points created, hint shown).
        await chooseLineStyle(container, "bend");
        expect(relationOf(store, "r1")?.lineStyle).toBe("bend");
        expect(modelOf(store).layout?.relations).toBeUndefined();
        expect(edgeHaloD(container, "r1")).toBe(autoD);
        expect(byTestId(container, "line-style-bend-hint").textContent?.trim()).toBe("拖动连线即可弯折");

        // Back to 自动: lineStyle deleted, still the same auto curve.
        await chooseLineStyle(container, "auto");
        expect(relationOf(store, "r1") && "lineStyle" in (relationOf(store, "r1") as object)).toBe(false);
        expect(edgeHaloD(container, "r1")).toBe(autoD);
        expect(toastText(container)).toBe("");
    });

    it("changing an endpoint clears the bend points but keeps the line style (straight stays straight)", async () => {
        const W = [{ x: 330, y: 160 }, { x: 330, y: 280 }];
        const { container, store } = await setup(fixture([rel("r1", "a", "b", "ASSOCIATION", { lineStyle: "straight" })], { r1: W }));
        await clickEdge(container, "r1");
        expect(routeInfoText(container)).toBe("手动走线 · 2 个折点（拖动连线调整；已保存、导出同步）");
        const toSelect = container.querySelector('select[data-bind-change="edge.to"]') as HTMLSelectElement;
        toSelect.value = "c";
        await fireEvent.change(toSelect);
        const r1 = relationOf(store, "r1") as ClassRelation;
        expect(r1.toId).toBe("c");
        expect(r1.lineStyle).toBe("straight");
        expect(modelOf(store).layout?.relations?.r1).toBeUndefined();
        expect(queryByTestId(container, "relation-route-info")).toBeNull();
        expect(lineStyleSelect(container).value).toBe("straight");
        expect(queryByTestId(container, "line-style-bend-hint")).toBeNull();
        expect(toastText(container)).toBe("");
    });

    it("「恢复自动走线」 clears points and resets the line style to 自动 with the existing toast (bend + straight + old data)", async () => {
        const W = [{ x: 330, y: 150 }, { x: 330, y: 280 }];
        const cases: { name: string; lineStyle?: "straight" | "bend" }[] = [
            { name: "bend", lineStyle: "bend" },
            { name: "straight", lineStyle: "straight" },
            { name: "old data", lineStyle: undefined }
        ];
        for (const entry of cases) {
            const relation = entry.lineStyle === undefined ? rel("r1", "a", "b") : rel("r1", "a", "b", "ASSOCIATION", { lineStyle: entry.lineStyle });
            const { container, store } = await setup(fixture([relation], { r1: W }));
            await clickEdge(container, "r1");
            // straight + stored points: the points row / reset button are shown, but the preview is straight (no handles).
            expect(handles(container), entry.name).toHaveLength(entry.lineStyle === "straight" ? 0 : 2);
            const reset = container.querySelector('[data-act="edge-reset-route"]') as HTMLButtonElement;
            expect(reset, entry.name).not.toBeNull();
            await fireEvent.click(reset);
            const r1 = relationOf(store, "r1") as ClassRelation;
            expect("lineStyle" in r1, entry.name).toBe(false);
            expect(modelOf(store).layout?.relations, entry.name).toBeUndefined();
            expect(toastText(container), entry.name).toBe(TOAST_ROUTE_RESET);
            expect(queryByTestId(container, "relation-route-info"), entry.name).toBeNull();
            expect(container.querySelector('[data-act="edge-reset-route"]'), entry.name).toBeNull();
            expect(handles(container), entry.name).toHaveLength(0);
            expect(lineStyleSelect(container).value, entry.name).toBe("auto");
            expect(queryByTestId(container, "line-style-bend-hint"), entry.name).toBeNull();
            // Selection stays on the relation.
            expect(edgeGroup(container, "r1").classList.contains("is-selected"), entry.name).toBe(true);
            expect(byTestId(container, "form-title").textContent, entry.name).toContain("A");
        }
    });
});

describe("dragging commits points + lineStyle bend in one update (§22.2.3 / §22.2.4, AC-314 / AC-315)", () => {
    it("dragging a straight relation previews a polyline (transient override) then commits 2 points + bend", async () => {
        const model = fixture([
            rel("r1", "a", "b", "ASSOCIATION", { lineStyle: "straight" }),
            rel("r2", "b", "c", "DEPENDENCY")
        ]);
        const layout = computeClassLayout(model, "zh");
        const [S, E] = layout.edges.r1.points;
        expect(layout.edges.r1.route).toBe("straight");
        expect([S, E]).toEqual([{ x: 252, y: 131 }, { x: 420, y: 131 }]);
        const { container, store, plugin } = await setup(model);
        const seen: Model[] = [];
        const unsubscribe = store.subscribe((state) => {
            seen.push(state.file.model);
        });
        const revBefore = store.getState().file.rev;
        const start = midpoint(S, E);
        const dBefore = edgeHaloD(container, "r1");
        expect(dBefore.match(/ L /g)?.length).toBe(1);

        await fireEvent.pointerDown(edgeHalo(container, "r1"), { button: 0, clientX: start.x, clientY: start.y });
        await fireEvent.pointerMove(window, { clientX: start.x + 3, clientY: start.y + 4 }); // 5px → activate
        // Preview: the straight relation is drawn as a manual polyline via the transient route override.
        expect(handles(container)).toHaveLength(2);
        expect(handleCenters(container)).toEqual([
            { x: S.x + 3, y: S.y + 4 },
            { x: E.x + 3, y: E.y + 4 }
        ]);
        expect(edgeHaloD(container, "r1").match(/ L /g)?.length).toBe(3);
        expect(relationOf(store, "r1")?.lineStyle).toBe("straight");
        expect(modelOf(store).layout?.relations).toBeUndefined();

        await fireEvent.pointerMove(window, { clientX: start.x + 40, clientY: start.y + 60 });
        await fireEvent.pointerUp(window, { clientX: start.x + 40, clientY: start.y + 60 });
        const state = modelOf(store);
        expect(state.layout?.relations?.r1).toEqual([{ x: 292, y: 191 }, { x: 460, y: 191 }]);
        expect(state.relations.find((r) => r.id === "r1")?.lineStyle).toBe("bend");
        expect(state.relations.find((r) => r.id === "r2")?.lineStyle).toBeUndefined();
        expect(toastText(container)).toBe(TOAST_ROUTED);
        expect(edgeGroup(container, "r1").classList.contains("is-selected")).toBe(true);
        expect(handles(container).map((el) => el.getAttribute("data-route-point"))).toEqual(["r1:0", "r1:1"]);
        expect(lineStyleSelect(container).value).toBe("bend");
        // With bend points present, the hint gives way to the existing manual-route row.
        expect(queryByTestId(container, "line-style-bend-hint")).toBeNull();
        expect(routeInfoText(container)).toBe("手动走线 · 2 个折点（拖动连线调整；已保存、导出同步）");
        expect(container.querySelector(".uml-canvas-scroll")?.classList.contains("is-pkg-drag")).toBe(false);
        // Points and lineStyle were written by the SAME store.update: no observed state has points without "bend".
        const withPoints = seen.filter((m) => m.layout?.relations?.r1 !== undefined);
        expect(withPoints.length).toBeGreaterThan(0);
        for (const snapshot of withPoints) {
            expect(snapshot.relations.find((r) => r.id === "r1")?.lineStyle).toBe("bend");
        }
        unsubscribe();
        // One save (rev + 1) carries both the points and lineStyle: "bend".
        await wait(20);
        const saved = plugin.files["projects/prj-legacy.json"] as { rev: number; model: Model };
        expect(saved.rev).toBe(revBefore + 1);
        const savedR1 = saved.model.relations.find((r) => r.id === "r1");
        expect(savedR1?.lineStyle).toBe("bend");
        expect(saved.model.layout?.relations?.r1).toEqual([{ x: 292, y: 191 }, { x: 460, y: 191 }]);
    });

    it("bend without points first drag seeds from the automatic polyline geometry (no jump) and stays bend", async () => {
        const model = rightLaneModel();
        model.relations[0].lineStyle = "bend";
        const layout = computeClassLayout(model, "zh");
        const geo = layout.edges["r-ac"];
        expect(geo.route).toBe("polyline");
        expect(geo.lane).toBe("right");
        const [S, P1, P2, E] = geo.points;
        const { container, store } = await setup(model);
        const dBefore = edgeHaloD(container, "r-ac");
        const mid = midpoint(P1, P2);

        await fireEvent.pointerDown(edgeHalo(container, "r-ac"), { button: 0, clientX: mid.x, clientY: mid.y });
        await fireEvent.pointerMove(window, { clientX: mid.x, clientY: mid.y + 6 });
        expect(handles(container)).toHaveLength(2);
        const shifted = handleCenters(container);
        expect(shifted[0].x).toBeCloseTo(P1.x, 1);
        expect(shifted[0].y).toBeCloseTo(P1.y + 6, 1);
        expect(shifted[1].x).toBeCloseTo(P2.x, 1);
        expect(shifted[1].y).toBeCloseTo(P2.y + 6, 1);
        // Zero displacement: identical to the automatic curve (no jump).
        await fireEvent.pointerMove(window, { clientX: mid.x, clientY: mid.y });
        expect(edgeHaloD(container, "r-ac")).toBe(dBefore);
        expect(handleCenters(container)).toEqual([{ x: P1.x, y: P1.y }, { x: P2.x, y: P2.y }]);

        await fireEvent.pointerMove(window, { clientX: mid.x + 30, clientY: mid.y + 10 });
        await fireEvent.pointerUp(window, { clientX: mid.x + 30, clientY: mid.y + 10 });
        const worldP1 = { x: P1.x - layout.shift.x, y: P1.y - layout.shift.y };
        const worldP2 = { x: P2.x - layout.shift.x, y: P2.y - layout.shift.y };
        expect(modelOf(store).layout?.relations?.["r-ac"]).toEqual(rounded([{ x: worldP1.x + 30, y: worldP1.y + 10 }, { x: worldP2.x + 30, y: worldP2.y + 10 }]));
        expect(relationOf(store, "r-ac")?.lineStyle).toBe("bend");
        expect(relationOf(store, "r-ca")?.lineStyle).toBeUndefined();
        expect(toastText(container)).toBe(TOAST_ROUTED);
        // The first drag turns the hint row into the existing manual-route row.
        expect(queryByTestId(container, "line-style-bend-hint")).toBeNull();
        expect(routeInfoText(container)).toBe("手动走线 · 2 个折点（拖动连线调整；已保存、导出同步）");
    });

    it("waypoint drag keeps bend; dragging a waypoint of an old (no lineStyle) route writes lineStyle bend", async () => {
        const W = [{ x: 330, y: 150 }, { x: 330, y: 280 }];
        const expected = [{ x: 355, y: 140 }, { x: 330, y: 280 }];
        for (const lineStyle of ["bend", undefined] as const) {
            const relation = lineStyle === undefined ? rel("r1", "a", "b") : rel("r1", "a", "b", "ASSOCIATION", { lineStyle });
            const { container, store } = await setup(fixture([relation], { r1: W }));
            await clickEdge(container, "r1");
            expect(handles(container)).toHaveLength(2);
            await fireEvent.pointerDown(handleHitCircle(container, "r1:0"), { button: 0, clientX: W[0].x, clientY: W[0].y });
            await fireEvent.pointerMove(window, { clientX: W[0].x + 25, clientY: W[0].y - 10 });
            expect(handleCenters(container)).toEqual([{ x: W[0].x + 25, y: W[0].y - 10 }, W[1]]);
            await fireEvent.pointerUp(window, { clientX: W[0].x + 25, clientY: W[0].y - 10 });
            expect(modelOf(store).layout?.relations?.r1).toEqual(expected);
            expect(relationOf(store, "r1")?.lineStyle, String(lineStyle)).toBe("bend");
            expect(toastText(container)).toBe(TOAST_ROUTED);
            expect(handles(container)).toHaveLength(2);
            expect(lineStyleSelect(container).value).toBe("bend");
        }
    });
});

describe("deleting a bend point keeps / resets the line style (§22.2.4, AC-316)", () => {
    it("remaining > 0 keeps bend; deleting the last point clears the route and returns to 自动 (reset toast)", async () => {
        const W = [{ x: 330, y: 150 }, { x: 330, y: 280 }];
        for (const lineStyle of ["bend", undefined] as const) {
            const relation = lineStyle === undefined ? rel("r1", "a", "b") : rel("r1", "a", "b", "ASSOCIATION", { lineStyle });
            const { container, store } = await setup(fixture([relation], { r1: W }));
            await clickEdge(container, "r1");
            expect(handles(container)).toHaveLength(2);

            await dblClick(handleHitCircle(container, "r1:0"), W[0].x, W[0].y, 120);
            expect(modelOf(store).layout?.relations?.r1).toEqual([W[1]]);
            expect(relationOf(store, "r1")?.lineStyle, String(lineStyle)).toBe("bend");
            expect(toastText(container)).toBe(TOAST_POINT_DELETED);
            expect(handles(container).map((el) => el.getAttribute("data-route-point"))).toEqual(["r1:0"]);
            expect(routeInfoText(container)).toBe("手动走线 · 1 个折点（拖动连线调整；已保存、导出同步）");
            expect(queryByTestId(container, "line-style-bend-hint")).toBeNull();
            expect(lineStyleSelect(container).value).toBe("bend");
            expect(edgeGroup(container, "r1").classList.contains("is-selected")).toBe(true);

            await dblClick(handleHitCircle(container, "r1:0"), W[1].x, W[1].y, 120);
            const r1 = relationOf(store, "r1") as ClassRelation;
            expect(modelOf(store).layout?.relations?.r1).toBeUndefined();
            expect(modelOf(store).layout?.relations).toBeUndefined();
            expect("lineStyle" in r1, String(lineStyle)).toBe(false);
            expect(toastText(container)).toBe(TOAST_ROUTE_RESET);
            expect(handles(container)).toHaveLength(0);
            expect(queryByTestId(container, "relation-route-info")).toBeNull();
            expect(lineStyleSelect(container).value).toBe("auto");
            expect(queryByTestId(container, "line-style-bend-hint")).toBeNull();
            expect(edgeGroup(container, "r1").classList.contains("is-selected")).toBe(true);
            expect(computeClassLayout(modelOf(store), "zh").edges.r1.route).toBe("straight");
        }
    });
});

describe("「重置布局」 with line styles only (§22.2.4, AC-317)", () => {
    it("is enabled when only lineStyle is set; confirm body carries the new sentence; confirming clears layout + line styles", async () => {
        const model = autoModel([
            rel("r1", "a", "b", "ASSOCIATION", { lineStyle: "straight" }),
            rel("r2", "b", "a", "DEPENDENCY", { lineStyle: "bend" })
        ]);
        const { container, store } = await setup(model);
        const resetBtn = container.querySelector("#uml-reset-layout") as HTMLButtonElement;
        expect(resetBtn.disabled).toBe(false);

        await fireEvent.click(resetBtn);
        expect(confirmLines(container)).toEqual([ZH_RESET_LINE]);
        await fireEvent.click(byTestId(container, "confirm-cancel"));
        expect(relationOf(store, "r1")?.lineStyle).toBe("straight");
        expect(relationOf(store, "r2")?.lineStyle).toBe("bend");

        await fireEvent.click(resetBtn);
        await fireEvent.click(byTestId(container, "confirm-ok"));
        const state = modelOf(store);
        expect("layout" in state).toBe(false);
        for (const relation of state.relations) {
            expect("lineStyle" in relation).toBe(false);
        }
        expect(JSON.stringify(state)).not.toContain("lineStyle");
        expect(toastText(container)).toBe("已重置为自动布局");
        await waitFor(() => expect((container.querySelector("#uml-reset-layout") as HTMLButtonElement).disabled).toBe(true));

        // English confirm line carries the appended sentence too.
        const enMounted = await setup(model, { lang: "en_US" });
        await fireEvent.click(enMounted.container.querySelector("#uml-reset-layout") as HTMLElement);
        expect(confirmLines(enMounted.container)).toEqual([EN_RESET_LINE]);
        await fireEvent.click(byTestId(enMounted.container, "confirm-ok"));
        const enState = modelOf(enMounted.store);
        expect(enState.relations.every((relation) => !("lineStyle" in relation))).toBe(true);
        expect(toastText(enMounted.container)).toBe("Reset to the automatic layout");
        await waitFor(() => expect((enMounted.container.querySelector("#uml-reset-layout") as HTMLButtonElement).disabled).toBe(true));
    });

    it("bend only (no points) also enables reset layout; reset button stays disabled for an untouched model", async () => {
        const bendOnly = await setup(autoModel([rel("r1", "a", "b", "ASSOCIATION", { lineStyle: "bend" })]));
        expect((bendOnly.container.querySelector("#uml-reset-layout") as HTMLButtonElement).disabled).toBe(false);

        const plain = await setup(autoModel([rel("r1", "a", "b")]));
        expect((plain.container.querySelector("#uml-reset-layout") as HTMLButtonElement).disabled).toBe(true);
    });
});

describe("use case diagram has no line-style control (A6)", () => {
    it("the use case relation form renders no 连线样式 select or hint", async () => {
        const { container } = await mountPanel({ model: createSampleProjectModel() });
        await fireEvent.click(byTestId(container, "view-tab-usecase"));
        await waitFor(() => expect(container.querySelector(".uml-uc-diagram")).not.toBeNull());
        await fireEvent.click(container.querySelector('.uml-tree [data-uc-sel="actor:ac-customer"]') as HTMLElement);
        await waitFor(() => expect(container.querySelector('#uml-form [data-rel-chip="ur-c-browse"]')).not.toBeNull());
        await fireEvent.click(container.querySelector('#uml-form [data-rel-chip="ur-c-browse"]') as HTMLElement);
        await waitFor(() => expect(container.querySelector('#uml-form select[data-bind-change="uc.kind"]')).not.toBeNull());
        expect(container.querySelector('select[data-bind-change="edge.lineStyle"]')).toBeNull();
        expect(container.querySelector('[data-testid="edge-line-style"]')).toBeNull();
        expect(container.querySelector('[data-testid="line-style-bend-hint"]')).toBeNull();
        const form = container.querySelector("#uml-form") as HTMLElement;
        expect(form.textContent ?? "").not.toContain("连线样式");
        expect(form.textContent ?? "").not.toContain("Line style");
    });
});

describe("0.9.0 D2 i18n keys (§22.6.1)", () => {
    it("defines the 6 line-style keys and the appended reset-layout sentence in zh / en", () => {
        expect(zhMessages.relationLineStyle).toBe("连线样式");
        expect(enMessages.relationLineStyle).toBe("Line style");
        expect(zhMessages.lineStyleAuto).toBe("自动");
        expect(enMessages.lineStyleAuto).toBe("Auto");
        expect(zhMessages.lineStyleStraight).toBe("直线");
        expect(enMessages.lineStyleStraight).toBe("Straight");
        expect(zhMessages.lineStyleBend).toBe("折线（任意弯折）");
        expect(enMessages.lineStyleBend).toBe("Polyline (free bends)");
        expect(zhMessages.lineStyleBendHint).toBe("拖动连线即可弯折");
        expect(enMessages.lineStyleBendHint).toBe("Drag the line to bend it");
        expect(zhMessages.toastLineStyleRouteCleared).toBe("已切换为「{style}」，该连线的 {n} 个折点已清除");
        expect(enMessages.toastLineStyleRouteCleared).toBe("Switched to “{style}”: cleared {n} bend points on this line");
        expect(zhMessages.resetLayoutConfirmLine).toBe(ZH_RESET_LINE);
        expect(enMessages.resetLayoutConfirmLine).toBe(EN_RESET_LINE);
        expect(zhMessages.resetLayoutConfirmLine).toContain("连线样式一并恢复自动。");
        expect(enMessages.resetLayoutConfirmLine).toContain("Line styles are also reset to automatic.");
    });

    it("English UI uses the English cleared-points toast", async () => {
        const W = [{ x: 330, y: 160 }, { x: 330, y: 280 }];
        const { container } = await setup(fixture([rel("r1", "a", "b", "ASSOCIATION", { lineStyle: "bend" })], { r1: W }), {
            lang: "en_US"
        });
        await clickEdge(container, "r1");
        await chooseLineStyle(container, "auto");
        expect(toastText(container)).toBe("Switched to “Auto”: cleared 2 bend points on this line");
    });
});
