import { describe, expect, it } from "vitest";
import {
    computeClassLayout,
    rectEdge,
    segHitsRect,
    type Box,
    type ClassLayout,
    type Point
} from "@/model/drawio/classLayout";
import type { Classifier, ClassRelation, Model, RoutePoint } from "@/model/uml/types";
import { betweenLaneModel, rightLaneModel } from "./umlFixtures";

function pt(x: number, y: number): RoutePoint {
    return { x, y };
}

function cls(
    id: string,
    name: string,
    attributes: string[] = [],
    methods: string[] = [],
    kind: "class" | "interface" = "class"
): Classifier {
    return {
        id,
        kind,
        packageId: null,
        name,
        abstract: false,
        attributes: attributes.map((text, index) => ({ id: `m-${id}-a${index + 1}`, text })),
        methods: methods.map((text, index) => ({ id: `m-${id}-m${index + 1}`, text }))
    };
}

function rel(id: string, kind: ClassRelation["kind"], fromId: string, toId: string, extra: Partial<ClassRelation> = {}): ClassRelation {
    return { id, kind, fromId, toId, label: "", fromMultiplicity: "", toMultiplicity: "", ...extra };
}

/** Two classes with fixed manual positions (page shift stays 0 for in-page points). */
function twoClassModel(waypoints: RoutePoint[] | null = null, relationExtra: Partial<ClassRelation> = {}): Model {
    const layout: NonNullable<Model["layout"]> = { classifiers: { a: { x: 100, y: 100 }, b: { x: 420, y: 260 } } };
    if (waypoints !== null) {
        layout.relations = { r1: waypoints };
    }
    return {
        name: "线型测试",
        packages: [],
        classifiers: [cls("a", "A", ["- a: int"]), cls("b", "B", ["- b: int"])],
        relations: [rel("r1", "ASSOCIATION", "a", "b", relationExtra)],
        layout
    };
}

/** Three collinear classes a → b whose straight centre-to-centre line crosses the middle box `mid`. */
function straightModel(relationExtra: Partial<ClassRelation> = {}): Model {
    return {
        name: "直线穿框",
        packages: [],
        classifiers: [cls("a", "A", ["- a: int"]), cls("mid", "Mid", ["- m: int"]), cls("b", "B", ["- b: int"])],
        relations: [rel("r1", "DEPENDENCY", "a", "b", relationExtra)],
        layout: {
            classifiers: { a: { x: 100, y: 100 }, mid: { x: 300, y: 100 }, b: { x: 560, y: 100 } }
        }
    };
}

function center(box: Box): Point {
    return { x: box.x + box.w / 2, y: box.y + box.h / 2 };
}

function unit(from: Point, to: Point): Point {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const len = Math.hypot(dx, dy) || 1;
    return { x: dx / len, y: dy / len };
}

/** Expected straight-line endpoints S / E: centre-to-centre ray ∩ box boundary (same formula as auto straight). */
function straightEndpoints(layout: ClassLayout, fromId = "a", toId = "b"): { S: Point; E: Point } {
    const a = layout.boxes[fromId];
    const b = layout.boxes[toId];
    const ca = center(a);
    const cb = center(b);
    const u = unit(ca, cb);
    return { S: rectEdge(ca, a.w, a.h, u.x, u.y), E: rectEdge(cb, b.w, b.h, -u.x, -u.y) };
}

/** Expected manual-route endpoints S / E (page coordinates) from the final boxes and world waypoints. */
function manualEndpoints(layout: ClassLayout, waypoints: RoutePoint[], fromId = "a", toId = "b"): { S: Point; E: Point } {
    const a = layout.boxes[fromId];
    const b = layout.boxes[toId];
    const ca = center(a);
    const cb = center(b);
    const w = waypoints.map((p) => ({ x: p.x + layout.shift.x, y: p.y + layout.shift.y }));
    const uStart = unit(ca, w[0]);
    const uEnd = unit(cb, w[w.length - 1]);
    return { S: rectEdge(ca, a.w, a.h, uStart.x, uStart.y), E: rectEdge(cb, b.w, b.h, uEnd.x, uEnd.y) };
}

describe("straight line style (§22.2.2, AC-313)", () => {
    it("forces the centre-to-centre straight line through a blocker box with no lane and no waypoints", () => {
        const auto = computeClassLayout(straightModel(), "zh");
        expect(auto.edges.r1.route).toBe("polyline");
        expect(auto.edges.r1.lane).toBe("between");
        expect(auto.edges.r1.laneIndex).toBe(0);

        const m = straightModel({ lineStyle: "straight" });
        const layout = computeClassLayout(m, "zh");
        const geo = layout.edges.r1;
        const { S, E } = straightEndpoints(layout);
        expect(geo.route).toBe("straight");
        expect(geo.points).toEqual([S, E]);
        expect(geo.waypoints).toEqual([]);
        expect(geo.lane).toBeNull();
        expect(geo.laneIndex).toBe(0);
        expect(geo.start).toEqual(S);
        expect(geo.end).toEqual(E);
        const dir = unit(center(layout.boxes.a), center(layout.boxes.b));
        expect(geo.startU.x).toBeCloseTo(dir.x, 10);
        expect(geo.startU.y).toBeCloseTo(dir.y, 10);
        expect(geo.endU.x).toBeCloseTo(dir.x, 10);
        expect(geo.endU.y).toBeCloseTo(dir.y, 10);
        expect(geo.normal.x).toBeCloseTo(-dir.y, 10);
        expect(geo.normal.y).toBeCloseTo(dir.x, 10);
        // The segment crosses the middle class box on purpose (no detour, no blocker probing).
        expect(segHitsRect(S.x, S.y, E.x, E.y, layout.boxes.mid, 5)).toBe(true);
        // Boxes and page size are unchanged compared to the automatic layout.
        expect(layout.boxes).toEqual(auto.boxes);
        expect([layout.width, layout.height]).toEqual([auto.width, auto.height]);
        expect(layout.shift).toEqual({ x: 0, y: 0 });
    });

    it("does not consume an automatic right-lane slot or change other relations' routing", () => {
        const control = rightLaneModel();
        control.relations = control.relations.filter((relation) => relation.id !== "r-ac");
        const controlLayout = computeClassLayout(control, "zh");
        expect(controlLayout.edges["r-ca"].lane).toBe("right");
        expect(controlLayout.edges["r-ca"].laneIndex).toBe(0);

        const straight = rightLaneModel();
        straight.relations[0].lineStyle = "straight";
        const layout = computeClassLayout(straight, "zh");
        const geo = layout.edges["r-ac"];
        expect(geo.route).toBe("straight");
        expect(geo.lane).toBeNull();
        expect(geo.laneIndex).toBe(0);
        expect(geo.waypoints).toEqual([]);
        // The straight line still crosses the middle class box B.
        const { S, E } = straightEndpoints(layout, "n-a", "n-c");
        expect(geo.points).toEqual([S, E]);
        expect(segHitsRect(S.x, S.y, E.x, E.y, layout.boxes["n-b"], 5)).toBe(true);
        // r-ca is now the first automatic right-lane edge → laneIndex 0, identical geometry to the control.
        expect(layout.edges["r-ca"]).toEqual(controlLayout.edges["r-ca"]);
        expect(layout.boxes).toEqual(controlLayout.boxes);
    });

    it("does not shift later automatic lanes when a blocked edge switches to straight", () => {
        const plain = computeClassLayout(rightLaneModel(), "zh");
        expect(plain.edges["r-ac"].lane).toBe("right");
        expect(plain.edges["r-ac"].laneIndex).toBe(0);
        expect(plain.edges["r-ca"].laneIndex).toBe(1);

        // Only the second relation is straight: the first keeps lane 0, the straight one takes no lane.
        const m = rightLaneModel();
        m.relations[1].lineStyle = "straight";
        const layout = computeClassLayout(m, "zh");
        expect(layout.edges["r-ac"]).toEqual(plain.edges["r-ac"]);
        expect(layout.edges["r-ca"].route).toBe("straight");
        expect(layout.edges["r-ca"].lane).toBeNull();
        expect(layout.edges["r-ca"].laneIndex).toBe(0);
    });

    it("straight wins over stored bend points (hand-edited) and leaves the points data untouched", () => {
        const W = [pt(320, 160), pt(340, 300)];
        const withPoints = twoClassModel(W, { lineStyle: "straight" });
        const before = structuredClone(withPoints);
        const layout = computeClassLayout(withPoints, "zh");
        const controlLayout = computeClassLayout(twoClassModel(null), "zh");
        const geo = layout.edges.r1;
        const { S, E } = straightEndpoints(layout);
        expect(geo.route).toBe("straight");
        expect(geo.waypoints).toEqual([]);
        expect(geo.lane).toBeNull();
        expect(geo.laneIndex).toBe(0);
        expect(geo.points).toEqual([S, E]);
        // Same geometry as the plain automatic straight edge between the same two boxes.
        expect(layout.shift).toEqual({ x: 0, y: 0 });
        expect(geo).toEqual(controlLayout.edges.r1);
        // The stored bend points are neither used nor removed / modified.
        expect(withPoints).toEqual(before);
        expect(withPoints.layout?.relations?.r1).toEqual(W);
    });
});

describe("bend line style (§22.2.3, AC-314)", () => {
    it("without bend points draws exactly like automatic routing (straight when clear, detour when blocked)", () => {
        const autoClear = computeClassLayout(twoClassModel(), "zh");
        const bendClear = computeClassLayout(twoClassModel(null, { lineStyle: "bend" }), "zh");
        expect(bendClear.edges.r1).toEqual(autoClear.edges.r1);
        expect(bendClear.edges.r1.route).toBe("straight");
        expect(bendClear.edges.r1.lane).toBeNull();
        expect(bendClear.edges.r1.waypoints).toEqual([]);

        // Blocked: identical orthogonal detour and lane as the automatic baseline.
        const autoBlocked = computeClassLayout(betweenLaneModel(), "zh");
        expect(autoBlocked.edges["r-ac"].route).toBe("polyline");
        expect(autoBlocked.edges["r-ac"].lane).toBe("between");
        const blocked = betweenLaneModel();
        blocked.relations[0].lineStyle = "bend";
        const bendBlocked = computeClassLayout(blocked, "zh");
        expect(bendBlocked.edges["r-ac"]).toEqual(autoBlocked.edges["r-ac"]);

        // Right-lane stagger is untouched when both blocked relations are "bend".
        const lanes = rightLaneModel();
        for (const relation of lanes.relations) {
            relation.lineStyle = "bend";
        }
        const laneLayout = computeClassLayout(lanes, "zh");
        const plain = computeClassLayout(rightLaneModel(), "zh");
        expect(laneLayout.edges["r-ac"].laneIndex).toBe(0);
        expect(laneLayout.edges["r-ca"].laneIndex).toBe(1);
        expect(laneLayout.edges["r-ca"]).toEqual(plain.edges["r-ca"]);
    });

    it("with bend points uses the manual polyline [S, …W, E] (same as old data without lineStyle)", () => {
        const W = [pt(320, 160), pt(340, 300)];
        const old = computeClassLayout(twoClassModel(W), "zh");
        const bend = computeClassLayout(twoClassModel(W, { lineStyle: "bend" }), "zh");
        expect(bend.edges.r1).toEqual(old.edges.r1);
        const geo = bend.edges.r1;
        const { S, E } = manualEndpoints(bend, W);
        expect(geo.route).toBe("polyline");
        expect(geo.lane).toBeNull();
        expect(geo.laneIndex).toBe(0);
        expect(geo.waypoints).toEqual(W);
        expect(geo.points).toEqual([S, W[0], W[1], E]);
    });

    it("old data with bend points but no lineStyle is treated as bend (manual geometry)", () => {
        const W = [pt(300, 200)];
        const layout = computeClassLayout(twoClassModel(W), "zh");
        expect(layout.edges.r1.route).toBe("polyline");
        expect(layout.edges.r1.lane).toBeNull();
        expect(layout.edges.r1.laneIndex).toBe(0);
        expect(layout.edges.r1.waypoints).toEqual(W);
    });

    it("auto (no lineStyle, no points) is unchanged: straight when clear, lane when blocked", () => {
        const m = twoClassModel();
        const geo = computeClassLayout(m, "zh").edges.r1;
        expect(geo.route).toBe("straight");
        expect(geo.lane).toBeNull();
        expect(geo.waypoints).toEqual([]);
        const blocked = computeClassLayout(betweenLaneModel(), "zh").edges["r-ac"];
        expect(blocked.route).toBe("polyline");
        expect(blocked.lane).toBe("between");
    });
});

describe("transient routeOverrides with line styles (§14.7 / §22.2.2)", () => {
    it("a transient override wins over 'straight' so a straight relation can be dragged into a polyline preview", () => {
        const m = twoClassModel(null, { lineStyle: "straight" });
        const baseLayout = computeClassLayout(m, "zh");
        expect(baseLayout.edges.r1.route).toBe("straight");
        const override = [pt(200, 140), pt(240, 340)];
        const preview = computeClassLayout(m, "zh", { routeOverrides: { r1: override } });
        const { S, E } = manualEndpoints(preview, override);
        expect(preview.edges.r1.route).toBe("polyline");
        expect(preview.edges.r1.lane).toBeNull();
        expect(preview.edges.r1.laneIndex).toBe(0);
        expect(preview.edges.r1.waypoints).toEqual(override);
        expect(preview.edges.r1.points).toEqual([S, override[0], override[1], E]);
        // The committed model is untouched: still straight, no points written.
        expect(m.relations[0].lineStyle).toBe("straight");
        expect(m.layout?.relations).toBeUndefined();
        expect(computeClassLayout(m, "zh").edges.r1).toEqual(baseLayout.edges.r1);
    });

    it("a transient override wins over committed points + straight; without it the committed straight wins again", () => {
        const committed = [pt(320, 160), pt(340, 300)];
        const m = twoClassModel(committed, { lineStyle: "straight" });
        expect(computeClassLayout(m, "zh").edges.r1.route).toBe("straight");
        const override = [pt(200, 140), pt(240, 340)];
        const preview = computeClassLayout(m, "zh", { routeOverrides: { r1: override } });
        expect(preview.edges.r1.route).toBe("polyline");
        expect(preview.edges.r1.waypoints).toEqual(override);
        expect(m.layout?.relations?.r1).toEqual(committed);
        expect(computeClassLayout(m, "zh").edges.r1.route).toBe("straight");
    });

    it("a bend relation with points previews the transient points; an empty transient override means automatic routing", () => {
        const committed = [pt(320, 160), pt(340, 300)];
        const m = twoClassModel(committed, { lineStyle: "bend" });
        const override = [pt(200, 140), pt(240, 340)];
        expect(computeClassLayout(m, "zh", { routeOverrides: { r1: override } }).edges.r1.waypoints).toEqual(override);
        const auto = computeClassLayout(twoClassModel(), "zh");
        expect(computeClassLayout(m, "zh", { routeOverrides: { r1: [] } }).edges.r1).toEqual(auto.edges.r1);

        // Existing routeOverrides contract (empty array = automatic routing) also applies to "straight".
        const straightBlocked = straightModel({ lineStyle: "straight" });
        const autoBlocked = computeClassLayout(straightModel(), "zh");
        const preview = computeClassLayout(straightBlocked, "zh", { routeOverrides: { r1: [] } });
        expect(preview.edges.r1).toEqual(autoBlocked.edges.r1);
        expect(preview.edges.r1.route).toBe("polyline");
        expect(preview.edges.r1.lane).toBe("between");
        // Without the transient override the same model is straight again.
        expect(computeClassLayout(straightBlocked, "zh").edges.r1.route).toBe("straight");
    });
});
