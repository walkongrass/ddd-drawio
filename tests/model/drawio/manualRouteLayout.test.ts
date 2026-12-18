import { describe, expect, it } from "vitest";
import {
    computeClassLayout,
    nearestPointOnBox,
    nearestPointOnPolyline,
    polylineMidpoint,
    rectEdge,
    type Box,
    type ClassLayout,
    type Point
} from "@/model/drawio/classLayout";
import type { Classifier, ClassRelation, Model, RoutePoint } from "@/model/uml/types";
import { rightLaneModel } from "./umlFixtures";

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

function base(partial: Partial<Model>): Model {
    return { name: "手动走线测试", packages: [], classifiers: [], relations: [], ...partial };
}

function routeModel(
    waypoints: RoutePoint[],
    relationExtra: Partial<ClassRelation> = {},
    extra: Partial<Model> = {}
): Model {
    return base({
        classifiers: [cls("a", "A", ["- a: int"]), cls("b", "B", ["- b: int"])],
        relations: [rel("r1", "ASSOCIATION", "a", "b", relationExtra)],
        layout: {
            classifiers: { a: { x: 100, y: 100 }, b: { x: 420, y: 260 } },
            relations: { r1: waypoints }
        },
        ...extra
    });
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

/** Expected manual endpoints S / E (page coordinates) from the final boxes and world waypoints. */
function manualEndpoints(layout: ClassLayout, waypoints: RoutePoint[], fromId = "a", toId = "b"): { S: Point; E: Point; a: Box; b: Box } {
    const a = layout.boxes[fromId];
    const b = layout.boxes[toId];
    const ca = center(a);
    const cb = center(b);
    const w = waypoints.map((p) => ({ x: p.x + layout.shift.x, y: p.y + layout.shift.y }));
    const uStart = unit(ca, w[0]);
    const uEnd = unit(cb, w[w.length - 1]);
    return { S: rectEdge(ca, a.w, a.h, uStart.x, uStart.y), E: rectEdge(cb, b.w, b.h, uEnd.x, uEnd.y), a, b };
}

function expectFinite(points: Point[]): void {
    for (const p of points) {
        expect(Number.isFinite(p.x)).toBe(true);
        expect(Number.isFinite(p.y)).toBe(true);
    }
}

describe("manual route geometry (§14.5)", () => {
    it("routes [S, ...W, E] as a polyline with lane null and S / E on the box boundary", () => {
        const W = [pt(320, 160), pt(340, 300)];
        const layout = computeClassLayout(routeModel(W), "zh");
        const { S, E, a, b } = manualEndpoints(layout, W);
        const geo = layout.edges.r1;
        expect(geo.route).toBe("polyline");
        expect(geo.lane).toBeNull();
        expect(geo.laneIndex).toBe(0);
        expect(geo.waypoints).toEqual(W);
        expect(geo.points).toEqual([S, W[0], W[1], E]);
        expect(geo.start).toEqual(S);
        expect(geo.end).toEqual(E);
        const startU = unit(S, W[0]);
        const endU = unit(W[1], E);
        expect(geo.startU.x).toBeCloseTo(startU.x, 10);
        expect(geo.startU.y).toBeCloseTo(startU.y, 10);
        expect(geo.endU.x).toBeCloseTo(endU.x, 10);
        expect(geo.endU.y).toBeCloseTo(endU.y, 10);
        expect(geo.normal.x).toBeCloseTo(-endU.y, 10);
        expect(geo.normal.y).toBeCloseTo(endU.x, 10);
        // S sits on the source box boundary and E on the target box boundary.
        expect(S.x >= a.x - 1e-6 && S.x <= a.x + a.w + 1e-6).toBe(true);
        expect(S.y >= a.y - 1e-6 && S.y <= a.y + a.h + 1e-6).toBe(true);
        expect(E.x >= b.x - 1e-6 && E.x <= b.x + b.w + 1e-6).toBe(true);
        expect(E.y >= b.y - 1e-6 && E.y <= b.y + b.h + 1e-6).toBe(true);
    });

    it("supports a single waypoint and does not avoid obstacles or clamp waypoints inside boxes", () => {
        const W = [pt(300, 200)];
        const layout = computeClassLayout(routeModel(W), "zh");
        const { S, E } = manualEndpoints(layout, W);
        const geo = layout.edges.r1;
        expect(geo.waypoints).toEqual(W);
        expect(geo.points).toEqual([S, W[0], E]);
        expect(geo.route).toBe("polyline");
        expect(geo.lane).toBeNull();

        // A waypoint strictly inside the source box is kept verbatim; S is still on the boundary.
        const inside = [pt(110, 110)];
        const insideLayout = computeClassLayout(routeModel(inside), "zh");
        expect(insideLayout.edges.r1.waypoints).toEqual(inside);
        const exp = manualEndpoints(insideLayout, inside);
        expect(insideLayout.edges.r1.points).toEqual([exp.S, inside[0], exp.E]);
    });

    it("falls back through zero vectors (waypoint on a centre, coincident centres, zero-length segments) without NaN", () => {
        // Coincident centres: both classes placed at the same position.
        const same = base({
            classifiers: [cls("a", "A", ["- a: int"]), cls("b", "B", ["- b: int"])],
            relations: [rel("r1", "ASSOCIATION", "a", "b")],
            layout: { classifiers: { a: { x: 100, y: 100 }, b: { x: 100, y: 100 } } }
        });
        const probe = computeClassLayout(same, "zh");
        const ca = center(probe.boxes.a);
        const cb = center(probe.boxes.b);
        same.layout!.relations = { r1: [pt(ca.x, ca.y), pt(cb.x, cb.y)] };
        const layout = computeClassLayout(same, "zh");
        const geo = layout.edges.r1;
        expectFinite(geo.points);
        expectFinite([geo.start, geo.end, geo.startU, geo.endU, geo.normal]);
        // ca → W0 is zero → fall back ca → cb (zero) → (1, 0): right edge of a.
        expect(geo.start.x).toBeCloseTo(ca.x + geoStartBox(layout).w / 2, 10);
        expect(geo.start.y).toBeCloseTo(ca.y, 10);
        // cb → Wlast is zero → cb → ca (zero) → (−1, 0): left edge of b.
        expect(geo.end.x).toBeCloseTo(cb.x - geoEndBox(layout).w / 2, 10);
        expect(geo.end.y).toBeCloseTo(cb.y, 10);
        expect(geo.waypoints).toEqual([pt(ca.x, ca.y), pt(cb.x, cb.y)]);

        // Waypoint only at the source centre: zero first vector → ca → cb direction for S.
        const m = base({
            classifiers: [cls("a", "A", ["- a: int"]), cls("b", "B", ["- b: int"])],
            relations: [rel("r1", "ASSOCIATION", "a", "b")],
            layout: { classifiers: { a: { x: 100, y: 100 }, b: { x: 420, y: 100 } } }
        });
        const probe2 = computeClassLayout(m, "zh");
        const ca2 = center(probe2.boxes.a);
        const cb2 = center(probe2.boxes.b);
        const endW = pt(300, 220);
        m.layout!.relations = { r1: [pt(ca2.x, ca2.y), endW] };
        const layout2 = computeClassLayout(m, "zh");
        const dir = unit(ca2, cb2);
        const S2 = rectEdge(ca2, probe2.boxes.a.w, probe2.boxes.a.h, dir.x, dir.y);
        expect(layout2.edges.r1.start.x).toBeCloseTo(S2.x, 10);
        expect(layout2.edges.r1.start.y).toBeCloseTo(S2.y, 10);
        expectFinite(layout2.edges.r1.points);

        // Zero-length segment (two identical waypoints): no NaN anywhere.
        const zero = routeModel([pt(300, 200), pt(300, 200), pt(300, 300)]);
        const zeroGeo = computeClassLayout(zero, "zh").edges.r1;
        expectFinite(zeroGeo.points);
        expectFinite([zeroGeo.startU, zeroGeo.endU, zeroGeo.normal]);
    });

    it("does not consume a right-lane slot or change the automatic routing of other relations", () => {
        const control = rightLaneModel();
        control.relations = control.relations.filter((relation) => relation.id !== "r-ac");
        const controlLayout = computeClassLayout(control, "zh");
        expect(controlLayout.edges["r-ca"].lane).toBe("right");
        expect(controlLayout.edges["r-ca"].laneIndex).toBe(0);

        const manual = rightLaneModel();
        manual.layout = { relations: { "r-ac": [pt(900, 160), pt(900, 560)] } };
        const manualLayout = computeClassLayout(manual, "zh");
        expect(manualLayout.edges["r-ac"].lane).toBeNull();
        expect(manualLayout.edges["r-ac"].laneIndex).toBe(0);
        // r-ca is now the first automatic right-lane edge → laneIndex 0, identical geometry to the control.
        expect(manualLayout.edges["r-ca"]).toEqual(controlLayout.edges["r-ca"]);
        expect(manualLayout.boxes).toEqual(controlLayout.boxes);
    });
});

function geoStartBox(layout: ClassLayout): Box {
    return layout.boxes.a;
}

function geoEndBox(layout: ClassLayout): Box {
    return layout.boxes.b;
}

describe("annotation / association-class / note following (§14.5)", () => {
    it("follows the manual polyline for label (longest segment), multiplicities, association class and relation notes", () => {
        const W = [pt(300, 200), pt(300, 420), pt(900, 420)];
        const m = base({
            classifiers: [
                cls("a", "A", ["- a: int"]),
                cls("b", "B", ["- b: int"]),
                cls("link", "关联类 Link", ["- note: String"])
            ],
            relations: [
                rel("r1", "ASSOCIATION", "a", "b", {
                    label: "走线",
                    fromMultiplicity: "1",
                    toMultiplicity: "0..*",
                    associationClassId: "link"
                })
            ],
            notes: [{ id: "nt-route", text: "沿手动走线", targetKind: "relation", targetId: "r1" }],
            layout: {
                classifiers: { a: { x: 100, y: 100 }, b: { x: 460, y: 100 } },
                relations: { r1: W }
            }
        });
        const layout = computeClassLayout(m, "zh");
        const geo = layout.edges.r1;
        const { S, E } = manualEndpoints(layout, W);
        expect(geo.points).toEqual([S, W[0], W[1], W[2], E]);

        // Label: longest segment is W1 → W2 (600px, horizontal left → right) → centered at its midpoint, 10px above.
        const labelBox = layout.labelBoxes.r1;
        expect(labelBox).not.toBeNull();
        expect(labelBox!.w).toBeGreaterThan(0);
        expect(labelBox!.h).toBe(18);
        expect(labelBox!.x).toBe(600 - labelBox!.w / 2);
        expect(labelBox!.y).toBe(401);

        // Multiplicities: placed beside the first / last segment endpoints.
        const mult = layout.multBoxes.r1;
        expect(mult.from).toBeDefined();
        expect(mult.to).toBeDefined();
        const fromCenter = center(mult.from!);
        const toCenter = center(mult.to!);
        expect(Math.hypot(fromCenter.x - geo.start.x, fromCenter.y - geo.start.y)).toBeLessThan(45);
        expect(Math.hypot(toCenter.x - geo.end.x, toCenter.y - geo.end.y)).toBeLessThan(45);

        // Association class: anchored below the manual polyline's arc-length midpoint.
        const mid = polylineMidpoint(geo.points);
        const linkBox = layout.boxes.link;
        const linkMetrics = layout.metrics.link;
        expect(linkBox).toBeDefined();
        expect(linkBox.x).toBe(Math.round(mid.x - linkMetrics.w / 2));
        expect(linkBox.y).toBe(Math.round(mid.y + 36));
        const assoc = layout.assocEdges.r1;
        expect(assoc).toBeDefined();
        expect(assoc.ax).toBeCloseTo(mid.x, 6);
        expect(assoc.ay).toBeCloseTo(mid.y, 6);

        // Relation note: dashed link anchor lies on the manual polyline; S is on the note box boundary.
        const noteBox = layout.noteBoxes["nt-route"];
        const noteLink = layout.noteEdges["nt-route"];
        expect(noteBox).toBeDefined();
        expect(noteLink).toBeDefined();
        const nearest = nearestPointOnPolyline({ x: noteLink.ex, y: noteLink.ey }, geo.points);
        expect(nearest).not.toBeNull();
        expect(Math.hypot(nearest!.x - noteLink.ex, nearest!.y - noteLink.ey)).toBeLessThan(1e-6);
        const startOnBox = nearestPointOnBox(noteBox, { x: noteLink.ex, y: noteLink.ey }, { x: noteBox.x + noteBox.w / 2, y: noteBox.y + noteBox.h });
        expect(Math.hypot(startOnBox.x - noteLink.sx, startOnBox.y - noteLink.sy)).toBeLessThan(1e-6);
    });
});

describe("bbox, shift and drag previews (§14.4 / §14.5 / §14.7)", () => {
    it("includes manual waypoints in the world bbox: negative coordinates shift the whole page and waypoints stay in the page", () => {
        const W = [pt(-40, 20), pt(60, -10)];
        const m = routeModel(W);
        const layout = computeClassLayout(m, "zh");
        expect(layout.shift).toEqual({ x: 68, y: 38 });
        const geo = layout.edges.r1;
        expect(geo.waypoints).toEqual([pt(28, 58), pt(128, 28)]);
        expectFinite(geo.points);
        for (const p of geo.points) {
            expect(p.x).toBeGreaterThanOrEqual(0);
            expect(p.y).toBeGreaterThanOrEqual(0);
        }
        // The page encloses every shifted waypoint with the 28px right/bottom margin.
        for (const p of geo.waypoints) {
            expect(p.x + 28).toBeLessThanOrEqual(layout.width);
            expect(p.y + 28).toBeLessThanOrEqual(layout.height);
        }
        // The left-most / top-most waypoints land exactly on the 28px page margin.
        expect(Math.min(...geo.waypoints.map((p) => p.x))).toBe(28);
        expect(Math.min(...geo.waypoints.map((p) => p.y))).toBe(28);

        // Control: without the manual route there is no shift.
        const plain = routeModel(W);
        delete plain.layout!.relations;
        expect(computeClassLayout(plain, "zh").shift).toEqual({ x: 0, y: 0 });
    });

    it("routeOverrides win over committed routes, empty overrides fall back to auto, and frozen previews keep shift/page", () => {
        const committed = [pt(320, 160), pt(340, 300)];
        const m = routeModel(committed);
        const baseLayout = computeClassLayout(m, "zh");
        expect(baseLayout.edges.r1.waypoints).toEqual(committed);

        // Transient override wins.
        const override = [pt(200, 140), pt(240, 340)];
        const preview = computeClassLayout(m, "zh", { routeOverrides: { r1: override } });
        expect(preview.edges.r1.waypoints).toEqual(override);
        expect(preview.edges.r1.points).toEqual([manualEndpoints(preview, override).S, override[0], override[1], manualEndpoints(preview, override).E]);

        // Empty override array = automatic routing (falls back to the committed-less model).
        const autoModel = routeModel(committed);
        delete autoModel.layout!.relations;
        const autoLayout = computeClassLayout(autoModel, "zh");
        const emptyOverride = computeClassLayout(m, "zh", { routeOverrides: { r1: [] } });
        expect(emptyOverride.edges.r1).toEqual(autoLayout.edges.r1);
        expect(emptyOverride.edges.r1.route).toBe("straight");
        expect(emptyOverride.edges.r1.waypoints).toEqual([]);

        // Frozen drag frame: shift stays frozen and the page never shrinks while dragging to negative coordinates.
        const drag = [pt(-200, 150), pt(-200, 300)];
        const frozen = { roots: {}, shift: { ...baseLayout.shift }, minWidth: baseLayout.width, minHeight: baseLayout.height };
        const frozenPreview = computeClassLayout(m, "zh", { routeOverrides: { r1: drag }, frozen });
        expect(frozenPreview.shift).toEqual(baseLayout.shift);
        expect(frozenPreview.edges.r1.waypoints[0].x).toBe(-200);
        expect(frozenPreview.width).toBeGreaterThanOrEqual(baseLayout.width);
        expect(frozenPreview.height).toBeGreaterThanOrEqual(baseLayout.height);
        // Without the frozen frame the same drag would normalize immediately (shift > 0).
        const unfrozen = computeClassLayout(m, "zh", { routeOverrides: { r1: drag } });
        expect(unfrozen.shift.x).toBeGreaterThan(0);
    });

    it("re-attaches endpoints to moved / resized nodes while waypoints stay in world coordinates", () => {
        const W = [pt(320, 160), pt(340, 300)];
        const m = routeModel(W);
        const before = computeClassLayout(m, "zh");
        const beforeStart = before.edges.r1.start;

        // Transient node move (drag preview) — waypoints fixed, S re-attached to the new box.
        const moved = computeClassLayout(m, "zh", { nodeOverrides: { a: { packageId: null, x: 60, y: 60 } } });
        expect(moved.edges.r1.waypoints).toEqual(W);
        expect(moved.edges.r1.start).not.toEqual(beforeStart);
        const expMove = manualEndpoints(moved, W);
        expect(moved.edges.r1.start).toEqual(expMove.S);
        expect(moved.edges.r1.end).toEqual(expMove.E);

        // Committed node resize — S / E follow the enlarged box, waypoints unchanged.
        const resized = routeModel(W);
        resized.layout!.classifiers!.a = { x: 100, y: 100, w: 220, h: 120 };
        const resizedLayout = computeClassLayout(resized, "zh");
        expect(resizedLayout.boxes.a.w).toBe(220);
        expect(resizedLayout.boxes.a.h).toBe(120);
        expect(resizedLayout.edges.r1.waypoints).toEqual(W);
        const expResize = manualEndpoints(resizedLayout, W);
        expect(resizedLayout.edges.r1.start).toEqual(expResize.S);
        expect(resizedLayout.edges.r1.start).not.toEqual(beforeStart);
    });
});
