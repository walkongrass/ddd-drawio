/**
 * Deterministic placement for elements created by double-clicking blank canvas
 * (product spec v1.4 §10.2, AC-59 / AC-60) and the innermost-package hit test
 * shared by the canvas (drag targets, double-click create menu).
 *
 * The ideal spot is the double-click point (clamped into the target package's
 * inner padding when inside a package). On conflict the search walks 8px grid
 * Chebyshev rings k = 1, 2, … (≤ 320) in a fixed order and returns the first
 * candidate that passes both the static gap check (≥ 8px against every other
 * class / interface box and package box) and the post-insert layout check
 * (probe the real layout with the new element temporarily inserted).
 */

import type { Classifier, Model, PackageNode } from "@/model/uml/types";
import { CLASS_GEOM, computeClassLayout, nodeMetrics, type Box, type ClassLayout, type Point } from "./classLayout";
import { umlLabels, type ExportLang } from "./umlLabels";

/** Minimum gap between a new box and every other class / interface / package box (px). */
export const CREATE_GAP = 8;
/** Grid step of the proximity search (px). */
export const CREATE_STEP = 8;
/** Maximum number of Chebyshev rings (320 × 8 = 2560px). */
export const CREATE_RINGS = 320;
/** Fallback offset to the right of the right-most obstacle when every ring fails (px). */
export const CREATE_FALLBACK_OFFSET = 24;

const PROBE_BASE_ID = "__probe_spot";

export type CreateKind = "class" | "interface" | "pkg";

export interface CreateSpec {
    kind: CreateKind;
    /** Default name used for metrics (must match the name of the committed element). */
    name: string;
}

/**
 * Innermost package whose frame contains `pt` (deepest wins; ties → smaller area).
 * `boxes` are package frames in the same coordinate space as `pt`.
 */
export function innermostPackageAt(
    model: Pick<Model, "packages">,
    boxes: Record<string, { x: number; y: number; w: number; h: number } | undefined>,
    pt: Point
): string | null {
    const parentOf = new Map<string, string | null>(model.packages.map((pkg) => [pkg.id, pkg.parentId]));
    const depthOf = (id: string): number => {
        let depth = 0;
        let current = parentOf.get(id) ?? null;
        let guard = 0;
        while (current !== null && guard++ < 100) {
            depth += 1;
            current = parentOf.get(current) ?? null;
        }
        return depth;
    };
    let best: string | null = null;
    let bestDepth = -1;
    let bestArea = Infinity;
    for (const pkg of model.packages) {
        const box = boxes[pkg.id];
        if (!box) {
            continue;
        }
        if (pt.x < box.x || pt.x > box.x + box.w || pt.y < box.y || pt.y > box.y + box.h) {
            continue;
        }
        const depth = depthOf(pkg.id);
        const area = box.w * box.h;
        if (depth > bestDepth || (depth === bestDepth && area < bestArea)) {
            best = pkg.id;
            bestDepth = depth;
            bestArea = area;
        }
    }
    return best;
}

/** Ring k of the 8px grid: cells (dx, dy) with max(|dx|,|dy|) = k, sorted by dx²+dy², then dy (up), then dx (left). */
export function ringOffsets(k: number): Array<[number, number]> {
    const cells: Array<[number, number]> = [];
    for (let dx = -k; dx <= k; dx += 1) {
        for (let dy = -k; dy <= k; dy += 1) {
            if (Math.max(Math.abs(dx), Math.abs(dy)) === k) {
                cells.push([dx, dy]);
            }
        }
    }
    cells.sort((a, b) => a[0] * a[0] + a[1] * a[1] - (b[0] * b[0] + b[1] * b[1]) || a[1] - b[1] || a[0] - b[0]);
    return cells;
}

function probeClassifier(id: string, spec: CreateSpec, packageId: string | null): Classifier {
    return {
        id,
        kind: spec.kind === "interface" ? "interface" : "class",
        packageId,
        name: spec.name,
        abstract: false,
        attributes: [],
        methods: []
    };
}

function probePackage(id: string, spec: CreateSpec, parentId: string | null): PackageNode {
    return { id, parentId, name: spec.name };
}

/**
 * Natural size of a new element (spec §10.2): class / interface via nodeMetrics
 * (new class 152×58, new interface 152×72); package via the empty-package natural
 * size (172×50 for the default name).
 */
export function newElementSize(spec: CreateSpec, lang: ExportLang = "zh"): { w: number; h: number } {
    if (spec.kind === "pkg") {
        const probeModel: Model = {
            name: "",
            packages: [probePackage(PROBE_BASE_ID, spec, null)],
            classifiers: [],
            relations: []
        };
        const layout = computeClassLayout(probeModel, lang);
        const box = layout.pkgBoxes[PROBE_BASE_ID];
        return { w: box.w, h: box.h };
    }
    const metrics = nodeMetrics(probeClassifier(PROBE_BASE_ID, spec, null), umlLabels(lang));
    return { w: metrics.w, h: metrics.h };
}

/** Obstacles for the static check: every class / interface box and every package box, excluding the target package and its ancestors. */
function createObstacles(layout: ClassLayout, model: Pick<Model, "packages">, targetPkgId: string | null): Box[] {
    const exclude = new Set<string>();
    if (targetPkgId !== null) {
        const byId = new Map(model.packages.map((pkg) => [pkg.id, pkg]));
        let current = byId.get(targetPkgId);
        let guard = 0;
        while (current && guard++ < 100) {
            exclude.add(current.id);
            current = current.parentId !== null ? byId.get(current.parentId) : undefined;
        }
    }
    const obstacles: Box[] = [];
    for (const box of Object.values(layout.boxes)) {
        obstacles.push(box);
    }
    for (const [id, box] of Object.entries(layout.pkgBoxes)) {
        if (!exclude.has(id)) {
            obstacles.push(box);
        }
    }
    return obstacles;
}

function gapsOverlap(a: Box, b: Box, gap: number): boolean {
    return a.x < b.x + b.w + gap && a.x + a.w + gap > b.x && a.y < b.y + b.h + gap && a.y + a.h + gap > b.y;
}

function uniqueProbeId(model: Model): string {
    const taken = (id: string): boolean =>
        model.classifiers.some((c) => c.id === id) ||
        model.packages.some((p) => p.id === id) ||
        model.layout?.classifiers?.[id] !== undefined ||
        model.layout?.packages?.[id] !== undefined;
    let id = PROBE_BASE_ID;
    while (taken(id)) {
        id += "_";
    }
    return id;
}

/**
 * Post-insert verification (spec §10.2): temporarily insert the probe element at the
 * candidate spot, run the full layout, and require ① the probe box lands at the
 * candidate (±1px) and ② in the resulting layout it keeps a ≥ 8px gap to every other
 * class / interface box and every other package box (target package and ancestors excluded).
 */
function verifySpotAfterInsert(
    model: Model,
    lang: ExportLang,
    spec: CreateSpec,
    spot: Point,
    targetPkgId: string | null,
    T: { x: number; y: number } | null,
    sh: { x: number; y: number }
): boolean {
    const probeId = uniqueProbeId(model);
    const relPos = T
        ? { x: Math.round(spot.x - T.x), y: Math.round(spot.y - T.y) }
        : { x: Math.round(spot.x - sh.x), y: Math.round(spot.y - sh.y) };
    const isPkg = spec.kind === "pkg";
    const baseLayout = model.layout ?? {};
    const probeModel: Model = isPkg
        ? {
              ...model,
              packages: [...model.packages, probePackage(probeId, spec, targetPkgId)],
              layout: { ...baseLayout, packages: { ...(baseLayout.packages ?? {}), [probeId]: relPos } }
          }
        : {
              ...model,
              classifiers: [...model.classifiers, probeClassifier(probeId, spec, targetPkgId)],
              layout: { ...baseLayout, classifiers: { ...(baseLayout.classifiers ?? {}), [probeId]: relPos } }
          };
    const laidOut = computeClassLayout(probeModel, lang);
    const box = isPkg ? laidOut.pkgBoxes[probeId] : laidOut.boxes[probeId];
    if (!box || Math.abs(box.x - spot.x) > 1 || Math.abs(box.y - spot.y) > 1) {
        return false;
    }
    const exclude = new Set<string>();
    if (targetPkgId !== null) {
        const byId = new Map(model.packages.map((pkg) => [pkg.id, pkg]));
        let current = byId.get(targetPkgId);
        let guard = 0;
        while (current && guard++ < 100) {
            exclude.add(current.id);
            current = current.parentId !== null ? byId.get(current.parentId) : undefined;
        }
    }
    for (const [id, other] of Object.entries(laidOut.boxes)) {
        if (id !== probeId && gapsOverlap(box, other, CREATE_GAP)) {
            return false;
        }
    }
    for (const [id, other] of Object.entries(laidOut.pkgBoxes)) {
        if (id !== probeId && !exclude.has(id) && gapsOverlap(box, other, CREATE_GAP)) {
            return false;
        }
    }
    return true;
}

/**
 * Finds the deterministic free spot (page coordinates, top-left) for a new element
 * created at view/page point P (already ÷ zoom). `targetPkgId` is the innermost
 * package under P (null = unassigned / top level).
 */
export function findFreeSpot(model: Model, lang: ExportLang, spec: CreateSpec, P: Point, targetPkgId: string | null): Point {
    const layout = computeClassLayout(model, lang);
    const { w, h } = newElementSize(spec, lang);
    const targetBox = targetPkgId !== null ? layout.pkgBoxes[targetPkgId] : undefined;
    const T = targetBox ? { x: targetBox.x, y: targetBox.y, w: targetBox.w, h: targetBox.h } : null;
    const sh = layout.shift;
    const obstacles = createObstacles(layout, model, targetPkgId);
    const minX = T ? T.x + CLASS_GEOM.PKG_PAD : CLASS_GEOM.MARGIN;
    const minY = T ? T.y + CLASS_GEOM.PKG_TAB_H + CLASS_GEOM.PKG_PAD_TOP : CLASS_GEOM.MARGIN;
    const maxXCur = T ? T.x + T.w - CLASS_GEOM.PKG_PAD - w : Infinity;
    const maxYCur = T ? T.y + T.h - CLASS_GEOM.PKG_PAD - h : Infinity;
    // Ideal center: the double-click point, clamped into the target package's inner padding.
    const cx0 = Math.min(Math.max(P.x, minX + w / 2), Math.max(minX + w / 2, maxXCur + w / 2));
    const cy0 = Math.min(Math.max(P.y, minY + h / 2), Math.max(minY + h / 2, maxYCur + h / 2));
    const fits = (cx: number, cy: number): Point | null => {
        const x = Math.round(cx - w / 2);
        const y = Math.round(cy - h / 2);
        if (x < minX || y < minY) {
            return null;
        }
        const candidate: Box = { x, y, w, h };
        for (const obstacle of obstacles) {
            if (gapsOverlap(candidate, obstacle, CREATE_GAP)) {
                return null;
            }
        }
        if (!verifySpotAfterInsert(model, lang, spec, { x, y }, targetPkgId, T, sh)) {
            return null;
        }
        return { x, y };
    };
    const first = fits(cx0, cy0);
    if (first) {
        return first;
    }
    for (let k = 1; k <= CREATE_RINGS; k += 1) {
        for (const [dx, dy] of ringOffsets(k)) {
            const found = fits(cx0 + dx * CREATE_STEP, cy0 + dy * CREATE_STEP);
            if (found) {
                return found;
            }
        }
    }
    // No candidate in 320 rings: fall back to the right of the right-most obstacle + 24px.
    let maxRight = minX;
    for (const obstacle of obstacles) {
        maxRight = Math.max(maxRight, obstacle.x + obstacle.w + CREATE_FALLBACK_OFFSET);
    }
    return { x: Math.round(maxRight), y: Math.round(Math.max(minY, P.y - h / 2)) };
}
