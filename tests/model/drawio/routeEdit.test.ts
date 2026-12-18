import { describe, expect, it } from "vitest";
import { moveRoutePoint, nearestRouteSegment, removeRoutePoint, translateRouteSegment } from "@/model/drawio/routeEdit";
import { MAX_ROUTE_POINTS, type RoutePoint } from "@/model/uml/types";

function pt(x: number, y: number): RoutePoint {
    return { x, y };
}

describe("nearestRouteSegment (§14.2 / §14.6)", () => {
    it("returns the closest segment, clamped projection parameter, point and distance", () => {
        const curve = [pt(0, 0), pt(10, 0), pt(10, 10)];
        expect(nearestRouteSegment(curve, pt(5, 3))).toEqual({ index: 0, t: 0.5, point: pt(5, 0), dist: 3 });
        expect(nearestRouteSegment(curve, pt(13, 5))).toEqual({ index: 1, t: 0.5, point: pt(10, 5), dist: 3 });
        // Projection is clamped to the segment ends.
        const before = nearestRouteSegment(curve, pt(-4, 3));
        expect(before.index).toBe(0);
        expect(before.t).toBe(0);
        expect(before.point).toEqual(pt(0, 0));
        expect(before.dist).toBe(5);
        const after = nearestRouteSegment(curve, pt(12, 20));
        expect(after.index).toBe(1);
        expect(after.t).toBe(1);
        expect(after.point).toEqual(pt(10, 10));
        expect(after.dist).toBeCloseTo(Math.hypot(2, 10), 10);
    });

    it("keeps the earlier segment on ties (same rule as nearestPointOnPolyline)", () => {
        const collinear = [pt(0, 0), pt(10, 0), pt(20, 0)];
        const hit = nearestRouteSegment(collinear, pt(10, 5));
        expect(hit.index).toBe(0);
        expect(hit.t).toBe(1);
        expect(hit.point).toEqual(pt(10, 0));
        expect(hit.dist).toBe(5);
    });

    it("handles zero-length segments without NaN and single-point inputs", () => {
        const curve = [pt(0, 0), pt(0, 0), pt(10, 0)];
        const hit = nearestRouteSegment(curve, pt(5, 4));
        expect(hit.index).toBe(1);
        expect(hit.point).toEqual(pt(5, 0));
        expect(hit.dist).toBe(4);
        const onVertex = nearestRouteSegment(curve, pt(0, 3));
        expect(onVertex.index).toBe(0);
        expect(onVertex.dist).toBe(3);
        const single = nearestRouteSegment([pt(7, 8)], pt(10, 12));
        expect(single).toEqual({ index: 0, t: 0, point: pt(7, 8), dist: 5 });
    });
});

describe("translateRouteSegment (§14.2: drag = translate the grabbed segment)", () => {
    it("straight line (k = 0): translating the whole line produces 2 waypoints [S+D, E+D]", () => {
        const curve = [pt(0, 0), pt(100, 0)];
        expect(translateRouteSegment(curve, 0, 0, 20)).toEqual([pt(0, 20), pt(100, 20)]);
        expect(translateRouteSegment(curve, 0, 15.5, -4.25)).toEqual([pt(15.5, -4.25), pt(115.5, -4.25)]);
    });

    it("first segment (k ≥ 1): inserts a new box-side waypoint and translates the adjacent one", () => {
        const curve = [pt(0, 0), pt(100, 0), pt(100, 100), pt(0, 100)]; // k = 2
        expect(translateRouteSegment(curve, 0, 10, -5)).toEqual([pt(10, -5), pt(110, -5), pt(100, 100)]);
    });

    it("last segment (k ≥ 1): symmetric — translates the last waypoint and the end", () => {
        const curve = [pt(0, 0), pt(100, 0), pt(100, 100), pt(0, 100)]; // k = 2, last segment index 2
        expect(translateRouteSegment(curve, 2, 10, -5)).toEqual([pt(100, 0), pt(110, 95), pt(10, 95)]);
    });

    it("middle segment (1 ≤ seg ≤ k−1): translates both adjacent waypoints", () => {
        const curve = [pt(0, 0), pt(50, 0), pt(50, 50), pt(100, 50), pt(100, 100)]; // k = 3
        expect(translateRouteSegment(curve, 1, 5, 6)).toEqual([pt(55, 6), pt(55, 56), pt(100, 50)]);
        expect(translateRouteSegment(curve, 2, -5, -6)).toEqual([pt(50, 0), pt(45, 44), pt(95, 44)]);
    });

    it("at the waypoint limit: first / last segment drags move the adjacent waypoint instead of inserting", () => {
        const curve = [pt(0, 0), pt(100, 0), pt(100, 100), pt(0, 100)]; // k = 2
        expect(translateRouteSegment(curve, 0, 10, -5, 2)).toEqual([pt(110, -5), pt(100, 100)]);
        expect(translateRouteSegment(curve, 2, 10, -5, 2)).toEqual([pt(100, 0), pt(110, 95)]);
        // Default limit is MAX_ROUTE_POINTS = 32: k = 32 inserting would need 33 → move adjacent only.
        const many: RoutePoint[] = [pt(0, 0)];
        for (let i = 0; i < 32; i += 1) {
            many.push(pt(i + 1, i + 2));
        }
        many.push(pt(40, 40));
        expect(many.length - 2).toBe(MAX_ROUTE_POINTS);
        const movedFirst = translateRouteSegment(many, 0, 1, 1);
        expect(movedFirst).toHaveLength(MAX_ROUTE_POINTS);
        expect(movedFirst[0]).toEqual(pt(2, 3));
        const movedLast = translateRouteSegment(many, 32, 1, 1);
        expect(movedLast).toHaveLength(MAX_ROUTE_POINTS);
        expect(movedLast[MAX_ROUTE_POINTS - 1]).toEqual(pt(33, 34));
        // k = 31 inserting stays within the limit.
        const shorter = [...many.slice(0, 32), pt(40, 40)];
        expect(shorter.length - 2).toBe(MAX_ROUTE_POINTS - 1);
        expect(translateRouteSegment(shorter, 0, 1, 1)).toHaveLength(MAX_ROUTE_POINTS);
    });

    it("returns raw unrounded floats and never mutates the input curve", () => {
        const curve = [pt(0, 0), pt(100, 0), pt(100, 100), pt(0, 100)];
        const snapshot = JSON.stringify(curve);
        const out = translateRouteSegment(curve, 1, 0.4, -0.7);
        expect(out).toEqual([pt(100.4, -0.7), pt(100.4, 99.3)]);
        expect(JSON.stringify(curve)).toBe(snapshot);
    });

    it("zero displacement returns a geometrically identical waypoint list (seed equivalence: no jump on first drag)", () => {
        const straight = [pt(0, 0), pt(100, 0)];
        expect(translateRouteSegment(straight, 0, 0, 0)).toEqual([pt(0, 0), pt(100, 0)]);
        // Auto between-lane polyline used as seed: [S, P1, P2, E].
        const between = [pt(100, 100), pt(220, 100), pt(220, 240), pt(300, 240)];
        expect(translateRouteSegment(between, 1, 0, 0)).toEqual([pt(220, 100), pt(220, 240)]);
        // First / last segment zero displacement inserts the on-boundary S / E as a duplicate point (zero-length segment).
        expect(translateRouteSegment(between, 0, 0, 0)).toEqual([pt(100, 100), pt(220, 100), pt(220, 240)]);
        expect(translateRouteSegment(between, 2, 0, 0)).toEqual([pt(220, 100), pt(220, 240), pt(300, 240)]);
        // Auto right-lane polyline used as seed: [S, P1, P2, E].
        const right = [pt(100, 100), pt(318, 100), pt(318, 240), pt(100, 240)];
        expect(translateRouteSegment(right, 1, 0, 0)).toEqual([pt(318, 100), pt(318, 240)]);
        expect(translateRouteSegment(right, 0, 0, 0)).toEqual([pt(100, 100), pt(318, 100), pt(318, 240)]);
        expect(translateRouteSegment(right, 2, 0, 0)).toEqual([pt(318, 100), pt(318, 240), pt(100, 240)]);
    });

    it("clamps out-of-range segment indexes defensively", () => {
        const curve = [pt(0, 0), pt(100, 0), pt(100, 100), pt(0, 100)];
        expect(translateRouteSegment(curve, -3, 1, 0)).toEqual(translateRouteSegment(curve, 0, 1, 0));
        expect(translateRouteSegment(curve, 99, 1, 0)).toEqual(translateRouteSegment(curve, 2, 1, 0));
    });
});

describe("moveRoutePoint / removeRoutePoint (§14.3)", () => {
    it("moves one waypoint with raw deltas and leaves the others / the input untouched", () => {
        const points = [pt(10, 20), pt(30, 40), pt(50, 60)];
        const snapshot = JSON.stringify(points);
        const moved = moveRoutePoint(points, 1, 5.25, -3.5);
        expect(moved).toEqual([pt(10, 20), pt(35.25, 36.5), pt(50, 60)]);
        expect(JSON.stringify(points)).toBe(snapshot);
        expect(moveRoutePoint(points, 99, 1, 1)).toEqual(points);
        expect(moveRoutePoint(points, -1, 1, 1)).toEqual(points);
    });

    it("removes one waypoint; removing the last one returns [] (back to automatic routing)", () => {
        const points = [pt(10, 20), pt(30, 40)];
        expect(removeRoutePoint(points, 0)).toEqual([pt(30, 40)]);
        expect(removeRoutePoint(points, 1)).toEqual([pt(10, 20)]);
        expect(removeRoutePoint([pt(10, 20)], 0)).toEqual([]);
        expect(removeRoutePoint(points, 5)).toEqual(points);
        expect(points).toEqual([pt(10, 20), pt(30, 40)]);
    });
});
