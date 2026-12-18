/**
 * Pure geometry helpers for editing manual relation routes (spec v1.7 §14.2 / §14.3).
 * No DOM access: the preview calls these during a drag and commits the result through
 * `setRelationRouteOverride`, which rounds / clamps / truncates. These functions return
 * raw (unrounded) coordinates so a drag tracks the pointer 1:1.
 */

import { MAX_ROUTE_POINTS, type RoutePoint } from "@/model/uml/types";

export interface RouteSegmentHit {
    /** Index of the closest segment in the polyline (0 .. points.length − 2). */
    index: number;
    /** Clamped projection parameter along that segment (0..1). */
    t: number;
    /** Closest point on the segment. */
    point: RoutePoint;
    /** Distance from the query point to `point`. */
    dist: number;
}

function add(p: RoutePoint, dx: number, dy: number): RoutePoint {
    return { x: p.x + dx, y: p.y + dy };
}

function copy(p: RoutePoint): RoutePoint {
    return { x: p.x, y: p.y };
}

/**
 * Closest point on a polyline (same projection rule as `nearestPointOnPolyline`): every segment
 * clamps t to [0, 1]; the smallest distance wins and ties keep the earlier segment.
 */
export function nearestRouteSegment(points: RoutePoint[], point: RoutePoint): RouteSegmentHit {
    let best: RouteSegmentHit | null = null;
    for (let i = 0; i < points.length - 1; i += 1) {
        const a = points[i];
        const b = points[i + 1];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const len2 = dx * dx + dy * dy;
        let t = len2 > 0 ? ((point.x - a.x) * dx + (point.y - a.y) * dy) / len2 : 0;
        t = Math.max(0, Math.min(1, t));
        const q = { x: a.x + dx * t, y: a.y + dy * t };
        const dist = Math.hypot(q.x - point.x, q.y - point.y);
        if (best === null || dist < best.dist) {
            best = { index: i, t, point: q, dist };
        }
    }
    if (best) {
        return best;
    }
    const only = points[0] ?? { x: 0, y: 0 };
    return { index: 0, t: 0, point: copy(only), dist: Math.hypot(only.x - point.x, only.y - point.y) };
}

/**
 * 「拖动 = 平移被按住的那一段线」 (spec v1.7 §14.2). `curve` is the drag-start polyline in world
 * coordinates: `[S, ...W, E]` with `k = curve.length − 2` waypoints; `segment` is the grabbed
 * segment index (0 .. k); D = (dx, dy) is the pointer displacement.
 *
 * - k = 0 (straight line) → `[S+D, E+D]` (2 waypoints, Z shape when dragged sideways);
 * - k ≥ 1, first segment → `[S+D, W0+D, W1, …]` (or `[W0+D, W1, …]` at the waypoint limit);
 * - k ≥ 1, last segment → `[…, W_{k−1}+D, E+D]` (or `[…, W_{k−1}+D]` at the limit);
 * - middle segment → `[…, W_{seg−1}+D, W_seg+D, …]`.
 *
 * Zero displacement reproduces the current curve shape: the auto-lane intermediate points used
 * as a seed keep S / E on the same box-edge points (no jump on the first drag of an auto polyline).
 * Returned coordinates are raw (not rounded / clamped) — commit through `setRelationRouteOverride`.
 */
export function translateRouteSegment(
    curve: RoutePoint[],
    segment: number,
    dx: number,
    dy: number,
    maxPoints: number = MAX_ROUTE_POINTS
): RoutePoint[] {
    if (curve.length < 2) {
        return [];
    }
    const k = curve.length - 2;
    const first = curve[0];
    const last = curve[curve.length - 1];
    const w = curve.slice(1, -1);
    const seg = Math.max(0, Math.min(k, Math.trunc(segment)));
    if (k === 0) {
        return [add(first, dx, dy), add(last, dx, dy)];
    }
    if (seg === 0) {
        const shifted = [add(first, dx, dy), add(w[0], dx, dy), ...w.slice(1).map(copy)];
        return k + 1 <= maxPoints ? shifted : shifted.slice(1);
    }
    if (seg === k) {
        const shifted = [...w.slice(0, k - 1).map(copy), add(w[k - 1], dx, dy), add(last, dx, dy)];
        return k + 1 <= maxPoints ? shifted : shifted.slice(0, k);
    }
    return w.map((p, index) => (index === seg - 1 || index === seg ? add(p, dx, dy) : copy(p)));
}

/** Moves one waypoint by a raw delta (single-drag handle, spec v1.7 §14.3). */
export function moveRoutePoint(waypoints: RoutePoint[], index: number, dx: number, dy: number): RoutePoint[] {
    return waypoints.map((p, i) => (i === index ? add(p, dx, dy) : copy(p)));
}

/** Removes one waypoint (double-click delete); removing the last one returns `[]` (back to auto routing). */
export function removeRoutePoint(waypoints: RoutePoint[], index: number): RoutePoint[] {
    return waypoints.filter((_, i) => i !== index).map(copy);
}
