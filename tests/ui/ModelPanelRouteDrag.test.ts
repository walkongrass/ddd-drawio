import { readFileSync } from "node:fs";
import { fireEvent, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computeClassLayout, type Point } from "@/model/drawio/classLayout";
import { translateRouteSegment } from "@/model/drawio/routeEdit";
import type { Classifier, ClassRelation, Model, RoutePoint } from "@/model/uml/types";
import { rightLaneModel } from "../model/drawio/umlFixtures";
import { byTestId, mountPanel, queryByTestId, wait } from "./helpers";

const zh = JSON.parse(readFileSync("i18n/zh_CN.json", "utf8")) as Record<string, string>;
const en = JSON.parse(readFileSync("i18n/en_US.json", "utf8")) as Record<string, string>;
const scss = readFileSync("src/index.scss", "utf8");

const TOAST_ROUTED = "已调整连线走线（位置已保存、导出同步；「重置布局」可恢复）";
const TOAST_POINT_DELETED = "已删除折点（走线已保存、导出同步）";
const TOAST_ROUTE_RESET = "已恢复自动走线";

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

function rel(id: string, fromId: string, toId: string, kind: ClassRelation["kind"] = "ASSOCIATION"): ClassRelation {
    return { id, kind, fromId, toId, label: "", fromMultiplicity: "", toMultiplicity: "" };
}

/** Three unassigned classes at fixed manual positions: a (100,100), b (420,100), c (260,360). */
function routeFixture(routes?: Record<string, RoutePoint[]>, notes?: Model["notes"]): Model {
    const layout: NonNullable<Model["layout"]> = {
        classifiers: { a: { x: 100, y: 100 }, b: { x: 420, y: 100 }, c: { x: 260, y: 360 } }
    };
    if (routes) {
        layout.relations = routes;
    }
    return {
        name: "走线画布",
        packages: [],
        classifiers: [cls("a", "A", ["- a: int"]), cls("b", "B", ["- b: int"]), cls("c", "C", ["- c: int"])],
        relations: [rel("r1", "a", "b"), rel("r2", "b", "c", "DEPENDENCY")],
        notes: notes ?? [],
        layout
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

function edgePathD(container: HTMLElement, id: string): string {
    return edgeHalo(container, id).getAttribute("d") ?? "";
}

function handles(container: HTMLElement): Element[] {
    return Array.from(container.querySelectorAll(".uml-diagram [data-route-point]"));
}

function handleEl(container: HTMLElement, key: string): Element {
    const el = container.querySelector(`.uml-diagram [data-route-point="${key}"]`);
    if (!el) {
        throw new Error(`route handle ${key} not found`);
    }
    return el;
}

function handleHitCircle(container: HTMLElement, key: string): Element {
    return handleEl(container, key).querySelector(".route-hit") as Element;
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

function pagePoint(layout: ReturnType<typeof computeClassLayout>, world: Point): Point {
    return { x: world.x + layout.shift.x, y: world.y + layout.shift.y };
}

function worldCurve(layout: ReturnType<typeof computeClassLayout>, id: string): Point[] {
    return layout.edges[id].points.map((p) => ({ x: p.x - layout.shift.x, y: p.y - layout.shift.y }));
}

function rounded(points: Point[]): RoutePoint[] {
    return points.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }));
}

async function clickEdge(container: HTMLElement, id: string, clientX = 0, clientY = 0): Promise<void> {
    const halo = edgeHalo(container, id);
    await fireEvent.pointerDown(halo, { button: 0, clientX, clientY });
    await fireEvent.pointerUp(window, { clientX, clientY });
}

async function press(target: Element, clientX = 0, clientY = 0): Promise<void> {
    await fireEvent.pointerDown(target, { button: 0, clientX, clientY });
    await fireEvent.pointerUp(window, { clientX, clientY });
}

function confirmLines(container: HTMLElement): string[] {
    return Array.from(container.querySelectorAll('[data-testid="confirm-line"]')).map((el) => el.textContent ?? "");
}

let clock = 1000;

beforeEach(() => {
    clock = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
});

afterEach(() => {
    vi.restoreAllMocks();
});

async function dblClick(target: Element, clientX = 0, clientY = 0, gap = 120): Promise<void> {
    clock += 10000;
    await press(target, clientX, clientY);
    clock += gap;
    await press(target, clientX, clientY);
    clock += 10000;
}

describe("route handles rendering, layers, pointers & zoom (§14.3 / §14.6, AC-142, AC-146, AC-153)", () => {
    it("shows one handle per waypoint only when the relation is selected and has a manual route; attrs & layer order", async () => {
        const W = [{ x: 330, y: 150 }, { x: 330, y: 280 }];
        const note: Model["notes"] = [{ id: "nt-1", text: "备注", targetKind: "classifier", targetId: "a" }];
        const { container } = await setup(routeFixture({ r1: W }, note));
        expect(queryByTestId(container, "relation-route-info")).toBeNull();
        expect(handles(container)).toHaveLength(0);

        // Selecting the relation (no movement) reveals the handles.
        await clickEdge(container, "r1");
        expect(edgeGroup(container, "r1").classList.contains("is-selected")).toBe(true);
        const hs = handles(container);
        expect(hs).toHaveLength(2);
        expect(hs.map((el) => el.getAttribute("data-route-point"))).toEqual(["r1:0", "r1:1"]);
        const layout = computeClassLayout(routeFixture({ r1: W }, note), "zh");
        const expected = layout.edges.r1.waypoints.map((p) => pagePoint(layout, p));
        expect(handleCenters(container)).toEqual(expected);
        for (const el of hs) {
            const dot = el.querySelector(".route-dot") as Element;
            const hit = el.querySelector(".route-hit") as Element;
            expect(dot.getAttribute("r")).toBe("4");
            expect(hit.getAttribute("r")).toBe("10");
            expect(dot.getAttribute("pointer-events")).toBe("none");
            expect(el.getAttribute("style")).toContain("cursor:move");
        }
        // Layer order: ＋ hit layer < route handles < notes layer.
        const children = Array.from(container.querySelector(".uml-diagram")!.children);
        const lnkIndex = children.findIndex((el) => el.classList.contains("uml-lnk-hit-layer"));
        const routeIndex = children.findIndex((el) => el.classList.contains("route-handles"));
        const firstNoteIndex = children.findIndex((el) => el.classList.contains("uml-note") || el.classList.contains("uml-note-link-halo"));
        expect(lnkIndex).toBeGreaterThanOrEqual(0);
        expect(routeIndex).toBeGreaterThan(lnkIndex);
        expect(firstNoteIndex).toBeGreaterThan(routeIndex);

        // Selecting another thing (clicking blank canvas) hides the route handles.
        await fireEvent.pointerDown(container.querySelector(".uml-diagram") as Element, { button: 0, clientX: 5, clientY: 5 });
        await fireEvent.pointerUp(window, { clientX: 5, clientY: 5 });
        expect(handles(container)).toHaveLength(0);
    });

    it("keeps handles screen-constant (dot r 4px / hit r 10px ÷ zoom) and the edge halo screen-constant at 14px below 100%", async () => {
        const W = [{ x: 330, y: 150 }, { x: 330, y: 280 }];
        const { container } = await setup(routeFixture({ r1: W }));
        await clickEdge(container, "r1");
        expect(edgeHalo(container, "r1").getAttribute("stroke-width")).toBe("14");
        const dot = () => handleEl(container, "r1:0").querySelector(".route-dot") as Element;
        const hit = () => handleEl(container, "r1:0").querySelector(".route-hit") as Element;
        expect(Number(dot().getAttribute("r"))).toBe(4);
        expect(Number(hit().getAttribute("r"))).toBe(10);

        // 100% → 75% → 50%
        await fireEvent.click(container.querySelector("#uml-zoom-out") as HTMLElement);
        await fireEvent.click(container.querySelector("#uml-zoom-out") as HTMLElement);
        expect(byTestId(container, "zoom-pct").textContent).toBe("50%");
        expect(Number(dot().getAttribute("r")) * 0.5).toBeCloseTo(4, 5);
        expect(Number(hit().getAttribute("r")) * 0.5).toBeCloseTo(10, 5);
        expect(edgeHalo(container, "r1").getAttribute("stroke-width")).toBe("28");

        // 50% → 75% → 100% → 125% → 150%
        for (let i = 0; i < 4; i += 1) {
            await fireEvent.click(container.querySelector("#uml-zoom-in") as HTMLElement);
        }
        expect(byTestId(container, "zoom-pct").textContent).toBe("150%");
        expect(Number(dot().getAttribute("r")) * 1.5).toBeCloseTo(4, 2);
        expect(Number(hit().getAttribute("r")) * 1.5).toBeCloseTo(10, 2);
        // zoom ≥ 100% keeps the 14px halo.
        expect(edgeHalo(container, "r1").getAttribute("stroke-width")).toBe("14");
    });

    it("declares grab / grabbing cursors, pointer-events and accent-token handle styles in CSS", () => {
        expect(scss).toMatch(/\.uml-diagram\s+\.uml-edge-group\s*\{[^}]*cursor:\s*grab/);
        expect(scss).toMatch(/is-route-dragging[^{]*\{[^}]*cursor:\s*grabbing/);
        expect(scss).toMatch(/\.uml-route-handle\s+\.route-hit\s*\{[^}]*cursor:\s*move/);
        expect(scss).toMatch(/\.uml-route-handle\s+\.route-dot\s*\{[^}]*pointer-events:\s*none/);
        // Handles use the theme accent token (dark mode follows CSS variables), not a fixed light-only colour.
        expect(scss).toMatch(/\.uml-route-handle\s+\.route-dot\s*\{[^}]*stroke:\s*var\(--uml-accent/);
    });
});

describe("dragging a relation line (§14.2 / §14.7, AC-142–145, AC-151)", () => {
    it("below 5px a press only selects the relation (no write, no toast, no handles)", async () => {
        const { container, store } = await setup(routeFixture());
        const halo = edgeHalo(container, "r1");
        await fireEvent.pointerDown(halo, { button: 0, clientX: 336, clientY: 131 });
        await fireEvent.pointerMove(window, { clientX: 339, clientY: 133 }); // dist ≈ 3.6 < 5
        await fireEvent.pointerUp(window, { clientX: 339, clientY: 133 });
        expect(edgeGroup(container, "r1").classList.contains("is-selected")).toBe(true);
        expect(modelOf(store).layout?.relations).toBeUndefined();
        expect(toastText(container)).toBe("");
        expect(handles(container)).toHaveLength(0);
        expect(byTestId(container, "form-title").textContent).toContain("A");
    });

    it("5px activates route-move: dragging a straight edge previews [S′, S+D, E+D, E′] with frozen page, then commits 2 waypoints (Z shape)", async () => {
        const model = routeFixture();
        const { container, store, plugin } = await setup(model);
        const layout = computeClassLayout(model, "zh");
        const [S, E] = layout.edges.r1.points;
        expect([S, E]).toEqual([{ x: 252, y: 131 }, { x: 420, y: 131 }]);
        const initialWidth = container.querySelector(".uml-diagram") as SVGSVGElement;
        const widthBefore = Number(initialWidth.getAttribute("width"));
        const halo = edgeHalo(container, "r1");
        const start = midpoint(S, E);

        await fireEvent.pointerDown(halo, { button: 0, clientX: start.x, clientY: start.y });
        // Exactly 5px → activates.
        await fireEvent.pointerMove(window, { clientX: start.x + 3, clientY: start.y + 4 });
        expect(handles(container)).toHaveLength(2);
        expect(handleCenters(container)).toEqual([
            { x: S.x + 3, y: S.y + 4 },
            { x: E.x + 3, y: E.y + 4 }
        ]);

        // Drag by D = (+40, +60): the whole line translates 1:1; the model is not written yet.
        await fireEvent.pointerMove(window, { clientX: start.x + 40, clientY: start.y + 60 });
        expect(modelOf(store).layout?.relations).toBeUndefined();
        expect(handleCenters(container)).toEqual([
            { x: S.x + 40, y: S.y + 60 },
            { x: E.x + 40, y: E.y + 60 }
        ]);
        expect(container.querySelector(".uml-canvas-scroll")?.classList.contains("is-pkg-drag")).toBe(true);
        // Frozen frame: the page does not shrink during the drag.
        const widthDuring = Number((container.querySelector(".uml-diagram") as SVGSVGElement).getAttribute("width"));
        expect(widthDuring).toBeGreaterThanOrEqual(widthBefore);

        await fireEvent.pointerUp(window, { clientX: start.x + 40, clientY: start.y + 60 });
        const state = modelOf(store);
        expect(state.layout?.relations?.r1).toEqual([
            { x: S.x + 40, y: S.y + 60 },
            { x: E.x + 40, y: E.y + 60 }
        ]);
        expect(state.layout?.relations?.r1).toEqual([{ x: 292, y: 191 }, { x: 460, y: 191 }]);
        expect(toastText(container)).toBe(TOAST_ROUTED);
        // Relation stays selected and the two bend handles are visible.
        expect(edgeGroup(container, "r1").classList.contains("is-selected")).toBe(true);
        expect(handles(container).map((el) => el.getAttribute("data-route-point"))).toEqual(["r1:0", "r1:1"]);
        expect(container.querySelector(".uml-canvas-scroll")?.classList.contains("is-pkg-drag")).toBe(false);
        await wait(20);
        const saved = plugin.files["projects/prj-legacy.json"] as { model: Model };
        expect(saved.model.layout?.relations?.r1).toEqual([{ x: 292, y: 191 }, { x: 460, y: 191 }]);
    });

    it("dragging an automatic polyline uses its intermediate points as seed: zero jump, then both middle points move", async () => {
        const model = rightLaneModel();
        const layout = computeClassLayout(model, "zh");
        const geo = layout.edges["r-ac"];
        expect(geo.route).toBe("polyline");
        expect(geo.lane).toBe("right");
        expect(geo.points).toHaveLength(4);
        const [S, P1, P2, E] = geo.points;
        const { container, store } = await setup(model);
        const dBefore = edgePathD(container, "r-ac");
        const mid = midpoint(P1, P2);

        await fireEvent.pointerDown(edgeHalo(container, "r-ac"), { button: 0, clientX: mid.x, clientY: mid.y });
        await fireEvent.pointerMove(window, { clientX: mid.x, clientY: mid.y + 6 }); // activate with D = (0, 6)
        expect(handles(container)).toHaveLength(2);
        const shifted6 = handleCenters(container);
        expect(shifted6[0].x).toBeCloseTo(P1.x, 1);
        expect(shifted6[0].y).toBeCloseTo(P1.y + 6, 1);
        expect(shifted6[1].x).toBeCloseTo(P2.x, 1);
        expect(shifted6[1].y).toBeCloseTo(P2.y + 6, 1);

        // Back to zero displacement: the preview polyline is identical to the automatic one (no jump; S′ = S, E′ = E).
        await fireEvent.pointerMove(window, { clientX: mid.x, clientY: mid.y });
        expect(edgePathD(container, "r-ac")).toBe(dBefore);
        expect(handleCenters(container)).toEqual([{ x: P1.x, y: P1.y }, { x: P2.x, y: P2.y }]);

        // Drag by D = (+30, +10) → W = [P1+D, P2+D].
        await fireEvent.pointerMove(window, { clientX: mid.x + 30, clientY: mid.y + 10 });
        await fireEvent.pointerUp(window, { clientX: mid.x + 30, clientY: mid.y + 10 });
        const worldP1 = { x: P1.x - layout.shift.x, y: P1.y - layout.shift.y };
        const worldP2 = { x: P2.x - layout.shift.x, y: P2.y - layout.shift.y };
        expect(modelOf(store).layout?.relations?.["r-ac"]).toEqual(rounded([{ x: worldP1.x + 30, y: worldP1.y + 10 }, { x: worldP2.x + 30, y: worldP2.y + 10 }]));
        expect(toastText(container)).toBe(TOAST_ROUTED);
        expect(edgeGroup(container, "r-ac").classList.contains("is-selected")).toBe(true);
        expect(handles(container)).toHaveLength(2);
    });

    it("first segment inserts a new box-side waypoint and translates the adjacent one", async () => {
        const W = [{ x: 330, y: 160 }, { x: 330, y: 300 }];
        const model = routeFixture({ r1: W });
        const layout = computeClassLayout(model, "zh");
        const curve = worldCurve(layout, "r1");
        const pageMid = pagePoint(layout, midpoint(curve[0], curve[1]));
        const { container, store } = await setup(model);
        const D = { x: 10, y: -20 };
        await fireEvent.pointerDown(edgeHalo(container, "r1"), { button: 0, clientX: pageMid.x, clientY: pageMid.y });
        await fireEvent.pointerMove(window, { clientX: pageMid.x + D.x, clientY: pageMid.y + D.y });
        await fireEvent.pointerUp(window, { clientX: pageMid.x + D.x, clientY: pageMid.y + D.y });
        const expected = rounded(translateRouteSegment(curve, 0, D.x, D.y));
        expect(expected).toHaveLength(3);
        expect(modelOf(store).layout?.relations?.r1).toEqual(expected);
        expect(toastText(container)).toBe(TOAST_ROUTED);
    });

    it("last segment is symmetric: translates the last waypoint and the end, inserting one new waypoint", async () => {
        const W = [{ x: 330, y: 160 }, { x: 330, y: 300 }];
        const model = routeFixture({ r1: W });
        const layout = computeClassLayout(model, "zh");
        const curve = worldCurve(layout, "r1");
        const pageMid = pagePoint(layout, midpoint(curve[2], curve[3]));
        const { container, store } = await setup(model);
        const D = { x: -10, y: 20 };
        await fireEvent.pointerDown(edgeHalo(container, "r1"), { button: 0, clientX: pageMid.x, clientY: pageMid.y });
        await fireEvent.pointerMove(window, { clientX: pageMid.x + D.x, clientY: pageMid.y + D.y });
        await fireEvent.pointerUp(window, { clientX: pageMid.x + D.x, clientY: pageMid.y + D.y });
        const expected = rounded(translateRouteSegment(curve, 2, D.x, D.y));
        expect(expected).toHaveLength(3);
        expect(modelOf(store).layout?.relations?.r1).toEqual(expected);
        expect(toastText(container)).toBe(TOAST_ROUTED);
    });

    it("middle segment moves both adjacent waypoints without adding one", async () => {
        const W = [{ x: 330, y: 160 }, { x: 330, y: 300 }];
        const model = routeFixture({ r1: W });
        const layout = computeClassLayout(model, "zh");
        const curve = worldCurve(layout, "r1");
        const pageMid = pagePoint(layout, midpoint(curve[1], curve[2]));
        const { container, store } = await setup(model);
        const D = { x: 15, y: 0 };
        await fireEvent.pointerDown(edgeHalo(container, "r1"), { button: 0, clientX: pageMid.x, clientY: pageMid.y });
        await fireEvent.pointerMove(window, { clientX: pageMid.x + D.x, clientY: pageMid.y + D.y });
        await fireEvent.pointerUp(window, { clientX: pageMid.x + D.x, clientY: pageMid.y + D.y });
        expect(modelOf(store).layout?.relations?.r1).toEqual([
            { x: W[0].x + D.x, y: W[0].y + D.y },
            { x: W[1].x + D.x, y: W[1].y + D.y }
        ]);
    });

    it("at 32 waypoints dragging the first / last segment moves the adjacent waypoint instead of inserting", async () => {
        const W = Array.from({ length: 32 }, (_, i) => ({ x: 280 + i * 3, y: 150 + (i % 2) * 25 }));
        // First segment.
        const model = routeFixture({ r1: W });
        const layout = computeClassLayout(model, "zh");
        const curve = worldCurve(layout, "r1");
        const firstMidPage = pagePoint(layout, midpoint(curve[0], curve[1]));
        const a = await setup(model);
        const D = { x: 5, y: 5 };
        await fireEvent.pointerDown(edgeHalo(a.container, "r1"), { button: 0, clientX: firstMidPage.x, clientY: firstMidPage.y });
        await fireEvent.pointerMove(window, { clientX: firstMidPage.x + D.x, clientY: firstMidPage.y + D.y });
        await fireEvent.pointerUp(window, { clientX: firstMidPage.x + D.x, clientY: firstMidPage.y + D.y });
        const committedFirst = modelOf(a.store).layout?.relations?.r1 ?? [];
        expect(committedFirst).toHaveLength(32);
        expect(committedFirst[0]).toEqual({ x: W[0].x + D.x, y: W[0].y + D.y });
        expect(committedFirst[31]).toEqual(W[31]);

        // Last segment.
        const b = await setup(model);
        const lastMidPage = pagePoint(layout, midpoint(curve[32], curve[33]));
        await fireEvent.pointerDown(edgeHalo(b.container, "r1"), { button: 0, clientX: lastMidPage.x, clientY: lastMidPage.y });
        await fireEvent.pointerMove(window, { clientX: lastMidPage.x + D.x, clientY: lastMidPage.y + D.y });
        await fireEvent.pointerUp(window, { clientX: lastMidPage.x + D.x, clientY: lastMidPage.y + D.y });
        const committedLast = modelOf(b.store).layout?.relations?.r1 ?? [];
        expect(committedLast).toHaveLength(32);
        expect(committedLast[0]).toEqual(W[0]);
        expect(committedLast[31]).toEqual({ x: W[31].x + D.x, y: W[31].y + D.y });
    });

    it("Esc, pointercancel and a zoom change cancel an active route drag without writing or toasting", async () => {
        // Esc
        const a = await setup(routeFixture());
        await fireEvent.pointerDown(edgeHalo(a.container, "r1"), { button: 0, clientX: 336, clientY: 131 });
        await fireEvent.pointerMove(window, { clientX: 376, clientY: 191 });
        expect(handles(a.container)).toHaveLength(2);
        await fireEvent.keyDown(window, { key: "Escape" });
        expect(handles(a.container)).toHaveLength(0);
        expect(modelOf(a.store).layout?.relations).toBeUndefined();
        expect(toastText(a.container)).toBe("");
        expect(edgeGroup(a.container, "r1").classList.contains("is-selected")).toBe(true);
        await fireEvent.pointerUp(window, { clientX: 376, clientY: 191 });
        expect(modelOf(a.store).layout?.relations).toBeUndefined();

        // pointercancel
        const b = await setup(routeFixture());
        await fireEvent.pointerDown(edgeHalo(b.container, "r1"), { button: 0, clientX: 336, clientY: 131 });
        await fireEvent.pointerMove(window, { clientX: 376, clientY: 191 });
        await fireEvent.pointerCancel(window);
        expect(handles(b.container)).toHaveLength(0);
        expect(modelOf(b.store).layout?.relations).toBeUndefined();
        expect(toastText(b.container)).toBe("");
        await fireEvent.pointerUp(window, { clientX: 376, clientY: 191 });
        expect(modelOf(b.store).layout?.relations).toBeUndefined();

        // Zoom change interrupts (cancels) the drag.
        const c = await setup(routeFixture());
        await fireEvent.pointerDown(edgeHalo(c.container, "r1"), { button: 0, clientX: 336, clientY: 131 });
        await fireEvent.pointerMove(window, { clientX: 376, clientY: 191 });
        expect(handles(c.container)).toHaveLength(2);
        await fireEvent.click(c.container.querySelector("#uml-zoom-in") as HTMLElement);
        await waitFor(() => expect(byTestId(c.container, "zoom-pct").textContent).toBe("125%"));
        expect(handles(c.container)).toHaveLength(0);
        expect(modelOf(c.store).layout?.relations).toBeUndefined();
        expect(toastText(c.container)).toBe("");
        await fireEvent.pointerUp(window, { clientX: 376, clientY: 191 });
        expect(modelOf(c.store).layout?.relations).toBeUndefined();
    });

    it("in canvas fullscreen the first Esc only cancels an active route drag; the second Esc exits fullscreen", async () => {
        const { container, store } = await setup(routeFixture());
        await fireEvent.click(byTestId(container, "btn-canvas-fs"));
        await waitFor(() => expect((container.querySelector(".uml-model-panel") as Element).classList.contains("uml-canvas-fs")).toBe(true));
        await fireEvent.pointerDown(edgeHalo(container, "r1"), { button: 0, clientX: 336, clientY: 131 });
        await fireEvent.pointerMove(window, { clientX: 376, clientY: 191 });
        expect(handles(container)).toHaveLength(2);
        await fireEvent.keyDown(window, { key: "Escape" });
        expect(handles(container)).toHaveLength(0);
        expect(modelOf(store).layout?.relations).toBeUndefined();
        expect((container.querySelector(".uml-model-panel") as Element).classList.contains("uml-canvas-fs")).toBe(true);
        await fireEvent.pointerUp(window, { clientX: 376, clientY: 191 });
        await fireEvent.keyDown(window, { key: "Escape" });
        await waitFor(() => expect((container.querySelector(".uml-model-panel") as Element).classList.contains("uml-canvas-fs")).toBe(false));
    });

    it("drags into negative world coordinates at 150% with scrollLeft > 0: frozen preview, shift normalization and scroll compensation", async () => {
        const W = [{ x: 60, y: 160 }, { x: 60, y: 300 }];
        const model = routeFixture({ r1: W });
        const layout = computeClassLayout(model, "zh");
        const { container, store } = await setup(model);
        const svg = container.querySelector(".uml-diagram") as SVGSVGElement;
        const widthBefore = Number(svg.getAttribute("width"));
        const heightBefore = Number(svg.getAttribute("height"));
        await fireEvent.click(container.querySelector("#uml-zoom-in") as HTMLElement);
        await fireEvent.click(container.querySelector("#uml-zoom-in") as HTMLElement);
        expect(byTestId(container, "zoom-pct").textContent).toBe("150%");
        const scroller = container.querySelector(".uml-canvas-scroll") as HTMLElement;
        scroller.scrollLeft = 100;

        const midPage = midpoint(layout.edges.r1.points[1], layout.edges.r1.points[2]); // middle segment W0→W1
        const startClient = { x: midPage.x * 1.5, y: midPage.y * 1.5 };
        const endClient = { x: startClient.x - 240, y: startClient.y }; // −240 screen px → −160 world px at 150%
        await fireEvent.pointerDown(edgeHalo(container, "r1"), { button: 0, clientX: startClient.x, clientY: startClient.y });
        await fireEvent.pointerMove(window, { clientX: endClient.x, clientY: endClient.y });
        // 1:1 preview: both middle waypoints moved by −160 world px; frozen shift keeps them at their raw page position.
        const centers = handleCenters(container);
        expect(centers).toEqual([{ x: -100, y: 160 }, { x: -100, y: 300 }]);
        expect(scroller.classList.contains("is-pkg-drag")).toBe(true);
        const stage = container.querySelector(".uml-canvas-stage") as HTMLElement;
        expect(stage.style.transform).toContain("-100px");
        // Frozen frame: the page never shrinks during the drag.
        expect(Number(svg.getAttribute("width"))).toBeGreaterThanOrEqual(widthBefore);
        expect(Number(svg.getAttribute("height"))).toBeGreaterThanOrEqual(heightBefore);
        // Simulate the overflow: visible scroller snapping scrollLeft to 0.
        scroller.scrollLeft = 0;

        await fireEvent.pointerUp(window, { clientX: endClient.x, clientY: endClient.y });
        const state = modelOf(store);
        expect(state.layout?.relations?.r1).toEqual([{ x: -100, y: 160 }, { x: -100, y: 300 }]);
        expect(toastText(container)).toBe(TOAST_ROUTED);
        const after = computeClassLayout(state, "zh");
        expect(after.shift).toEqual({ x: 128, y: 0 });
        // Page-coordinate waypoints are non-negative and shifted by the new normalization shift.
        expect(after.edges.r1.waypoints).toEqual([{ x: 28, y: 160 }, { x: 28, y: 300 }]);
        expect(handleCenters(container)).toEqual([{ x: 28, y: 160 }, { x: 28, y: 300 }]);
        expect(scroller.classList.contains("is-pkg-drag")).toBe(false);
        expect(stage.style.transform).toBe("");
        // Scroll compensation uses the pre-drag scroll offset (100) + (newShift − frozenShift) × zoom = 128 × 1.5 = 192.
        await waitFor(() => expect(scroller.scrollLeft).toBe(292));
    });
});

describe("route point handles: single drag & double-click delete (§14.3, AC-146–147)", () => {
    it("single-dragging a handle moves only that waypoint (threshold 5px; 1:1; at 150% the delta is divided by zoom)", async () => {
        const W = [{ x: 330, y: 150 }, { x: 330, y: 280 }];
        const model = routeFixture({ r1: W });
        const { container, store } = await setup(model);
        await clickEdge(container, "r1");
        expect(handles(container)).toHaveLength(2);

        // Below threshold: nothing happens.
        const hit0 = handleHitCircle(container, "r1:0");
        await fireEvent.pointerDown(hit0, { button: 0, clientX: W[0].x, clientY: W[0].y });
        await fireEvent.pointerMove(window, { clientX: W[0].x + 2, clientY: W[0].y + 2 });
        await fireEvent.pointerUp(window, { clientX: W[0].x + 2, clientY: W[0].y + 2 });
        expect(modelOf(store).layout?.relations?.r1).toEqual(W);
        expect(toastText(container)).toBe("");

        // Keep the next press outside the 450ms double-click window (a quick second press on the same handle would delete it).
        clock += 1000;
        // Drag waypoint 0 by (+25, −10): only it moves; preview follows 1:1.
        await fireEvent.pointerDown(handleHitCircle(container, "r1:0"), { button: 0, clientX: W[0].x, clientY: W[0].y });
        await fireEvent.pointerMove(window, { clientX: W[0].x + 25, clientY: W[0].y - 10 });
        expect(handleCenters(container)).toEqual([{ x: W[0].x + 25, y: W[0].y - 10 }, W[1]]);
        expect(modelOf(store).layout?.relations?.r1).toEqual(W);
        await fireEvent.pointerUp(window, { clientX: W[0].x + 25, clientY: W[0].y - 10 });
        expect(modelOf(store).layout?.relations?.r1).toEqual([{ x: 355, y: 140 }, { x: 330, y: 280 }]);
        expect(toastText(container)).toBe(TOAST_ROUTED);
        expect(edgeGroup(container, "r1").classList.contains("is-selected")).toBe(true);
        expect(handles(container)).toHaveLength(2);

        // 150% zoom: a 30×15 screen-pixel drag moves the waypoint by 20×10 world px.
        const b = await setup(model);
        await clickEdge(b.container, "r1");
        await fireEvent.click(b.container.querySelector("#uml-zoom-in") as HTMLElement);
        await fireEvent.click(b.container.querySelector("#uml-zoom-in") as HTMLElement);
        expect(byTestId(b.container, "zoom-pct").textContent).toBe("150%");
        const start = { x: W[0].x * 1.5, y: W[0].y * 1.5 };
        await fireEvent.pointerDown(handleHitCircle(b.container, "r1:0"), { button: 0, clientX: start.x, clientY: start.y });
        await fireEvent.pointerMove(window, { clientX: start.x + 30, clientY: start.y + 15 });
        await fireEvent.pointerUp(window, { clientX: start.x + 30, clientY: start.y + 15 });
        expect(modelOf(b.store).layout?.relations?.r1).toEqual([{ x: W[0].x + 20, y: W[0].y + 10 }, W[1]]);
    });

    it("double-clicking a handle deletes it (toast deleted), deleting the last one clears the route (toast reset) and never opens the create menu", async () => {
        const W = [{ x: 330, y: 150 }, { x: 330, y: 280 }];
        const model = routeFixture({ r1: W });
        const { container, store } = await setup(model);
        await clickEdge(container, "r1");
        expect(handles(container)).toHaveLength(2);

        // Double-click handle 0 (two presses within 450ms, < 6px): deletes waypoint 0.
        await dblClick(handleHitCircle(container, "r1:0"), W[0].x, W[0].y, 120);
        expect(modelOf(store).layout?.relations?.r1).toEqual([W[1]]);
        expect(toastText(container)).toBe(TOAST_POINT_DELETED);
        expect(queryByTestId(container, "create-menu")).toBeNull();
        expect(container.querySelector("#inline-rename")).toBeNull();
        expect(container.querySelector("#inline-member")).toBeNull();
        expect(container.querySelector("#inline-note")).toBeNull();
        expect(edgeGroup(container, "r1").classList.contains("is-selected")).toBe(true);
        expect(handles(container).map((el) => el.getAttribute("data-route-point"))).toEqual(["r1:0"]);

        // Double-click the last remaining handle: clears the route and returns to automatic routing.
        await dblClick(handleHitCircle(container, "r1:0"), W[1].x, W[1].y, 120);
        expect(modelOf(store).layout?.relations?.r1).toBeUndefined();
        expect(toastText(container)).toBe(TOAST_ROUTE_RESET);
        expect(handles(container)).toHaveLength(0);
        expect(container.querySelector(".uml-route-handles")).toBeNull();
        expect(queryByTestId(container, "create-menu")).toBeNull();
        expect(edgeGroup(container, "r1").classList.contains("is-selected")).toBe(true);
        expect(computeClassLayout(modelOf(store), "zh").edges.r1.route).toBe("straight");
    });

    it("two presses on the same handle 450ms or more apart do not delete it", async () => {
        const W = [{ x: 330, y: 150 }, { x: 330, y: 280 }];
        const model = routeFixture({ r1: W });
        const { container, store } = await setup(model);
        await clickEdge(container, "r1");
        await dblClick(handleHitCircle(container, "r1:0"), W[0].x, W[0].y, 500);
        expect(modelOf(store).layout?.relations?.r1).toEqual(W);
        expect(toastText(container)).toBe("");
        expect(handles(container)).toHaveLength(2);
    });
});

describe("panel: reset route, reset layout, endpoint change, copy, i18n (§14.3 / §14.10, AC-148, AC-150, AC-156)", () => {
    it("right panel shows the manual route row + native reset button only with a manual route; clicking resets and keeps the selection", async () => {
        const W = [{ x: 330, y: 150 }, { x: 330, y: 280 }];
        const withRoute = await setup(routeFixture({ r1: W }));
        await clickEdge(withRoute.container, "r1");
        const info = byTestId(withRoute.container, "relation-route-info");
        expect(info.textContent?.trim()).toBe("手动走线 · 2 个折点（拖动连线调整；已保存、导出同步）");
        const reset = withRoute.container.querySelector('[data-act="edge-reset-route"]') as HTMLButtonElement;
        expect(reset).not.toBeNull();
        expect(reset.tagName).toBe("BUTTON");
        expect(reset.getAttribute("type")).toBe("button");
        expect(reset.textContent?.trim()).toBe("恢复自动走线");
        expect(handles(withRoute.container)).toHaveLength(2);

        await fireEvent.click(reset);
        expect(modelOf(withRoute.store).layout?.relations?.r1).toBeUndefined();
        expect(toastText(withRoute.container)).toBe(TOAST_ROUTE_RESET);
        expect(queryByTestId(withRoute.container, "relation-route-info")).toBeNull();
        expect(withRoute.container.querySelector('[data-act="edge-reset-route"]')).toBeNull();
        expect(handles(withRoute.container)).toHaveLength(0);
        expect(edgeGroup(withRoute.container, "r1").classList.contains("is-selected")).toBe(true);
        expect(byTestId(withRoute.container, "form-title").textContent).toContain("A");

        // Without a manual route the row and button are absent.
        const plain = await setup(routeFixture());
        await clickEdge(plain.container, "r1");
        expect(queryByTestId(plain.container, "relation-route-info")).toBeNull();
        expect(plain.container.querySelector('[data-act="edge-reset-route"]')).toBeNull();
    });

    it("hasManualLayout counts layout.relations: reset layout is enabled for a route-only override, shows the new confirm copy and clears everything", async () => {
        const model: Model = {
            name: "仅走线",
            packages: [],
            classifiers: [cls("a", "A", ["- a: int"]), cls("b", "B", ["- b: int"])],
            relations: [rel("r1", "a", "b")],
            layout: { relations: { r1: [{ x: 300, y: 200 }, { x: 300, y: 260 }] } }
        };
        const { container, store } = await setup(model);
        await clickEdge(container, "r1");
        expect(handles(container)).toHaveLength(2);
        const resetBtn = container.querySelector("#uml-reset-layout") as HTMLButtonElement;
        expect(resetBtn.disabled).toBe(false);
        const zhLine =
            "将清除所有手动调整的限界上下文位置 / 大小与类 / 接口位置 / 大小，恢复自动布局。备注的手动位置一并清除。关系连线的手动走线一并清除。连线样式一并恢复自动。类、接口、关系与文字内容不受影响。确定重置？";
        await fireEvent.click(resetBtn);
        expect(confirmLines(container)).toEqual([zhLine]);
        await fireEvent.click(byTestId(container, "confirm-cancel"));
        expect(modelOf(store).layout?.relations?.r1).toHaveLength(2);

        await fireEvent.click(resetBtn);
        await fireEvent.click(byTestId(container, "confirm-ok"));
        const state = modelOf(store);
        expect(state.layout).toBeUndefined();
        expect("layout" in state).toBe(false);
        expect(toastText(container)).toBe("已重置为自动布局");
        expect(handles(container)).toHaveLength(0);
        await waitFor(() => expect((container.querySelector("#uml-reset-layout") as HTMLButtonElement).disabled).toBe(true));

        // English confirm line inserts the new sentence in the same position.
        const enMounted = await setup(model, { lang: "en_US" });
        await fireEvent.click(enMounted.container.querySelector("#uml-reset-layout") as HTMLElement);
        expect(confirmLines(enMounted.container)).toEqual([
            "All manually adjusted bounded context positions / sizes and class / interface positions / sizes will be cleared and the automatic layout restored. Manual note positions will also be cleared. Manual relation routes will also be cleared. Line styles are also reset to automatic. Classes, interfaces, relations and text are not affected. Reset?"
        ]);
    });

    it("changing a relation endpoint clears its manual route; deleting the relation clears the route key too", async () => {
        const W = [{ x: 330, y: 150 }, { x: 330, y: 280 }];
        const a = await setup(routeFixture({ r1: W }));
        await clickEdge(a.container, "r1");
        expect(handles(a.container)).toHaveLength(2);
        const toSelect = a.container.querySelector('select[data-bind-change="edge.to"]') as HTMLSelectElement;
        toSelect.value = "c";
        await fireEvent.change(toSelect);
        const changed = modelOf(a.store);
        expect(changed.relations.find((r) => r.id === "r1")?.toId).toBe("c");
        expect(changed.layout?.relations?.r1).toBeUndefined();
        expect(handles(a.container)).toHaveLength(0);
        expect(queryByTestId(a.container, "relation-route-info")).toBeNull();

        const b = await setup(routeFixture({ r1: W }));
        await clickEdge(b.container, "r1");
        await fireEvent.click(b.container.querySelector('[data-act="del-edge"]') as HTMLElement);
        expect(queryByTestId(b.container, "confirm-dialog")).not.toBeNull();
        await fireEvent.click(byTestId(b.container, "confirm-ok"));
        const after = modelOf(b.store);
        expect(after.relations.some((r) => r.id === "r1")).toBe(false);
        expect(after.layout?.relations?.r1).toBeUndefined();
        expect(after.layout?.relations).toBeUndefined();
        expect(handles(b.container)).toHaveLength(0);
    });

    it("copying / switching projects keeps the manual routes", async () => {
        const W = [{ x: 330, y: 150 }, { x: 330, y: 280 }];
        const { container, store } = await setup(routeFixture({ r1: W }));
        const rowAct = (name: string, act: "pick" | "dup"): HTMLButtonElement => {
            const rows = Array.from(container.querySelectorAll('[data-testid="project-row"]')) as HTMLElement[];
            const row = rows.find((candidate) => (candidate.querySelector(".uml-proj-row-name")?.textContent ?? "").trim() === name);
            if (!row) {
                throw new Error(`project row not found: ${name}`);
            }
            return row.querySelector(`[data-proj-act="${act}"]`) as HTMLButtonElement;
        };
        await fireEvent.click(container.querySelector("#uml-btn-proj-menu") as HTMLElement);
        await waitFor(() => expect(queryByTestId(container, "project-menu")).not.toBeNull());
        await fireEvent.click(rowAct("走线画布", "dup"));
        await waitFor(() => expect(store.getState().projects.length).toBe(2));
        expect(modelOf(store).layout?.relations?.r1).toEqual(W);

        await fireEvent.click(container.querySelector("#uml-btn-proj-menu") as HTMLElement);
        await waitFor(() => expect(queryByTestId(container, "project-menu")).not.toBeNull());
        await fireEvent.click(rowAct("走线画布", "pick"));
        await waitFor(() => expect(modelOf(store).name).toBe("走线画布"));
        expect(modelOf(store).layout?.relations?.r1).toEqual(W);
    });

    it("defines the zh / en route copy, reset sentence and reason messages; English UI uses them", async () => {
        expect(zh.resetRoute).toBe("恢复自动走线");
        expect(en.resetRoute).toBe("Reset route");
        expect(zh.toastRelationRouted).toBe(TOAST_ROUTED);
        expect(en.toastRelationRouted).toBe('Route adjusted (saved and exported; "Reset layout" restores automatic)');
        expect(zh.toastRelationRouteReset).toBe(TOAST_ROUTE_RESET);
        expect(en.toastRelationRouteReset).toBe("Route reset to automatic");
        expect(zh.toastRoutePointDeleted).toBe(TOAST_POINT_DELETED);
        expect(en.toastRoutePointDeleted).toBe("Route point removed (saved and exported)");
        expect(zh.relationRouteInfo).toBe("手动走线 · {n} 个折点（拖动连线调整；已保存、导出同步）");
        expect(en.relationRouteInfo).toBe("Manual route · {n} waypoint(s) (drag the line to adjust; saved and exported)");
        expect(zh.resetLayoutConfirmLine).toContain("备注的手动位置一并清除。关系连线的手动走线一并清除。连线样式一并恢复自动。类、接口、关系与文字内容不受影响。");
        expect(en.resetLayoutConfirmLine).toContain("Manual note positions will also be cleared. Manual relation routes will also be cleared. Line styles are also reset to automatic. Classes, interfaces, relations and text are not affected.");

        // English UI: drag → English toast; right panel row / button; reset → English toast; second drag + delete → English toast.
        const enMounted = await setup(routeFixture(), { lang: "en_US" });
        const halo = edgeHalo(enMounted.container, "r1");
        await fireEvent.pointerDown(halo, { button: 0, clientX: 336, clientY: 131 });
        await fireEvent.pointerMove(window, { clientX: 376, clientY: 191 });
        await fireEvent.pointerUp(window, { clientX: 376, clientY: 191 });
        expect(toastText(enMounted.container)).toBe('Route adjusted (saved and exported; "Reset layout" restores automatic)');
        const info = byTestId(enMounted.container, "relation-route-info");
        expect(info.textContent?.trim()).toBe("Manual route · 2 waypoint(s) (drag the line to adjust; saved and exported)");
        const reset = enMounted.container.querySelector('[data-act="edge-reset-route"]') as HTMLButtonElement;
        expect(reset.textContent?.trim()).toBe("Reset route");

        // Deleting one of the two English-mode waypoints shows the English deleted toast.
        const wps = modelOf(enMounted.store).layout?.relations?.r1 ?? [];
        await dblClick(handleHitCircle(enMounted.container, "r1:0"), wps[0].x, wps[0].y, 120);
        expect(toastText(enMounted.container)).toBe("Route point removed (saved and exported)");
        // Resetting the remaining single waypoint via the right panel button shows the English reset toast.
        await fireEvent.click(enMounted.container.querySelector('[data-act="edge-reset-route"]') as HTMLElement);
        expect(toastText(enMounted.container)).toBe("Route reset to automatic");
    });
});

describe("help dialog v0.4.0 route entry & compatibility hint (§14.9–14.10, AC-155–156)", () => {
    const ZH_COMPAT =
        "关系连线的手动走线仅 0.4.0 及以上识别；0.3.0 / 0.2.0 打开并保存含手动走线的工程会丢弃手动走线（模型与其它布局不受影响），建议所有设备升级后再编辑。";
    const EN_COMPAT =
        "Relation manual routes are only recognised by 0.4.0 and later; opening and saving a project that contains manual routes in 0.3.0 / 0.2.0 discards the manual routes (the model and other layout are unaffected); we recommend upgrading all devices before editing.";

    it("lists the route dragging entry, the verbatim compatibility hint and the v1.7 foot in Chinese, keeping old sections", async () => {
        const { container } = await setup(routeFixture());
        await fireEvent.click(container.querySelector("#uml-btn-help") as HTMLElement);
        const help = byTestId(container, "help-dialog");
        const text = help.textContent ?? "";
        expect(text).toContain("v0.4.0 画布全屏、＋ 把手与连线自由拖动");
        // Route dragging entry
        expect(text).toContain("关系连线可拖动改走线");
        expect(text).toContain("按住拖动 = 平移被按住的那一段");
        expect(text).toContain("直线拖成 Z 形折线");
        expect(text).toContain("绕行折线首次拖不跳变");
        expect(text).toContain("折点手柄");
        expect(text).toContain("单个拖微调、双击删除（删到 0 个恢复自动走线）");
        expect(text).toContain("最多 32 个折点");
        expect(text).toContain("「恢复自动走线」按钮");
        expect(text).toContain("「重置布局」也一并清除手动走线");
        expect(text).toContain("手动折点（waypoints）");
        // Verbatim compatibility hint on its own line (a separate list item, after the route entry)
        expect(zh.helpV04_4).toBe(ZH_COMPAT);
        expect(text).toContain(ZH_COMPAT);
        const items = Array.from(help.querySelectorAll("li")).map((el) => el.textContent ?? "");
        const compatItem = items.find((item) => item === ZH_COMPAT);
        expect(compatItem).toBeDefined();
        expect(compatItem).not.toContain("关系连线可拖动改走线");
        expect(items.indexOf(compatItem as string)).toBeGreaterThan(items.findIndex((item) => item.includes("关系连线可拖动改走线")));
        // Foot names the frozen spec v1.7 and Demo v9 / v10
        expect(text).toContain("规格 v1.7 正式版 §12");
        expect(text).toContain("§13");
        expect(text).toContain("§14");
        expect(text).toContain("行为参照 Demo v9 / v10");
        // Old v0.4.0 and earlier entries stay
        expect(text).toContain("「⤢ 全屏」或按 Alt+Shift+F");
        expect(text).toContain("约 90ms 才显示");
        expect(text).toContain("v0.3.0 备注与兼容说明");
        expect(text).toContain("备注仅 0.3.0 及以上识别");
    });

    it("lists the route dragging entry, compatibility hint and foot in English", async () => {
        const { container } = await setup(routeFixture(), { lang: "en_US" });
        await fireEvent.click(container.querySelector("#uml-btn-help") as HTMLElement);
        const text = byTestId(container, "help-dialog").textContent ?? "";
        expect(text).toContain("v0.4.0 canvas fullscreen, ＋ handle & route dragging");
        expect(text).toContain("Relation lines can be dragged to reroute");
        expect(text).toContain("translate the pressed segment");
        expect(text).toContain("Z-shaped polyline");
        expect(text).toContain("automatic detour polyline does not jump");
        expect(text).toContain("waypoint handles");
        expect(text).toContain("double-click to delete (deleting down to 0 restores the automatic route)");
        expect(text).toContain("at most 32 waypoints per relation");
        expect(text).toContain("“Manual route · N waypoint(s)”");
        expect(text).toContain("“Reset route” button");
        expect(text).toContain("“Reset layout” also clears manual routes");
        expect(text).toContain("the .drawio export carries the manual waypoints");
        expect(en.helpV04_4).toBe(EN_COMPAT);
        expect(text).toContain(EN_COMPAT);
        const items = Array.from(byTestId(container, "help-dialog").querySelectorAll("li")).map((el) => el.textContent ?? "");
        const compatItem = items.find((item) => item === EN_COMPAT);
        expect(compatItem).toBeDefined();
        expect(items.indexOf(compatItem as string)).toBeGreaterThan(items.findIndex((item) => item.includes("Relation lines can be dragged to reroute")));
        expect(text).toContain("spec v1.7 (final) §12");
        expect(text).toContain("§13");
        expect(text).toContain("§14");
        expect(text).toContain("behaviour reference Demo v9 / v10");
        expect(text).toContain("“⤢ Fullscreen” at the right end of the canvas toolbar or press Alt+Shift+F");
        expect(text).toContain("v0.3.0 notes & compatibility");
    });
});
