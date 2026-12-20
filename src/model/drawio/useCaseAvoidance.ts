/**
 * Overlap-free auto avoidance solver for the use case diagram (product spec v1.10 §20.5.3,
 * AC-260; ported from Demo v14 `ucLegalizeOverlaps` / `ucRelocateShape` /
 * `ucYieldBoundaryConflict` / `ucShiftBoundaryRigid`). Independent from the class diagram
 * solver (`avoidance.ts` is untouched).
 *
 * Rules in one paragraph: shapes are actor boxes + use case ellipse boxes + system boundary
 * boxes; a member use case inside its own boundary is exempt, every other pair must keep a gap
 * of at least 8px. When a conflict exists:
 * - an "active" object (dragged / created / re-parented / renamed / duplicated) yields: its
 *   nearest conflict-free spot is searched on an 8px Chebyshev-ring grid in the Demo ring order
 *   (ring cells sorted by dy ascending then dx ascending; rings 1..320), fallback = right of
 *   all shapes + 16px; the position is written back as a `useCase.layout` override;
 * - on load (no active shape) leftovers are resolved by document order (actors → boundaries →
 *   use cases): a non-boundary shape yields before a boundary; otherwise the later shape yields;
 * - boundary–boundary conflicts (r2, AC-260): the later boundary in document order yields via
 *   its member use cases — last member first, reverse fallback to the other members, a rigid
 *   shift of all members when no single member move can clear the conflict, and the right-of-
 *   all fallback; empty boundaries fall back to the other boundary's last member; two empty
 *   boundaries are skipped (unreachable with the current layout engine, documented limitation).
 *
 * Candidate positions are validated against the raw (pre-shift) layout from
 * `layoutUseCaseRawBoxes` — conflicts are translation invariant, so this is exact and avoids
 * re-measuring text for every candidate.
 *
 * The result is deterministic and idempotent; the input diagram is never mutated (a clone is
 * returned only when something moved).
 */

import {
    UC_GEOM,
    computeUseCaseLayout,
    layoutUseCaseRawBoxes,
    measureUseCaseDefs,
    ucBoundaryTitleWidth,
    type UseCaseRawBoxes,
    type UseCaseRawDefs
} from "./useCaseLayout";
import {
    actorDisplayName,
    boundaryDisplayName,
    hasUseCaseContent,
    normalizeUseCaseBoundarySize,
    useCaseDisplayName
} from "@/model/uml/useCase";
import type { Model, UseCaseBoundaryLayoutOverride, UseCaseDiagram, UseCaseLayout } from "@/model/uml/types";
import type { Box } from "./classLayout";

/** Minimum gap between any two non-containment shapes (px). */
export const UC_AVOID_GAP = 8;
/** Grid step of the nearest-free-spot ring search (px). */
export const UC_AVOID_STEP = 8;
/** Maximum number of Chebyshev rings searched before the fallback (320 × 8 = 2560px). */
export const UC_AVOID_RINGS = 320;
/** Maximum moves in one legalisation run. */
export const UC_AVOID_MAX_MOVES = 80;
/** Coordinate clamp for moved overrides (0..50000). */
export const UC_AVOID_CLAMP = 50000;

type UcShapeType = "actor" | "boundary" | "usecase";

interface UcShape {
    key: string;
    type: UcShapeType;
    id: string;
    ownerId: string | null;
    name: string;
    x: number;
    y: number;
    w: number;
    h: number;
}

export interface UseCaseMoved {
    /** `<type>:<id>` (`actor:` / `boundary:` / `usecase:`). */
    key: string;
    /** Display name reported in the avoidance toast (boundary name for boundary–boundary yields). */
    name: string;
}

export interface UseCaseLegalizeResult {
    /** The legalised diagram; the input reference when nothing moved. */
    useCase: UseCaseDiagram;
    /** Number of yield steps performed. */
    count: number;
    /** One entry per yield step (`key` + display `name`), in move order. */
    moved: UseCaseMoved[];
    /** Display names of `moved`, deduplicated, in order (toast text). */
    movedNames: string[];
}

export interface UseCaseLoadLegalizeResult {
    /** The legalised model (fresh object) when something moved; the input reference otherwise. */
    model: Model;
    /** Moved shape keys in move order (mirrors the class loader: one entry per moved step). */
    moved: string[];
    changed: boolean;
}

// ---- Geometry helpers ----

function rectsConflict(a: Box, b: Box): boolean {
    return (
        a.x < b.x + b.w + UC_AVOID_GAP &&
        a.x + a.w + UC_AVOID_GAP > b.x &&
        a.y < b.y + b.h + UC_AVOID_GAP &&
        a.y + a.h + UC_AVOID_GAP > b.y
    );
}

/**
 * Ring k offsets in Demo order: dy ascending, then dx ascending.
 * (dy = -k row: dx -k..k; interior rows: dx = -k then +k; dy = +k row: dx -k..k.)
 */
export function useCaseRingOffsets(k: number): Array<{ dx: number; dy: number }> {
    const ring: Array<{ dx: number; dy: number }> = [];
    for (let dy = -k; dy <= k; dy += 1) {
        if (Math.abs(dy) === k) {
            for (let dx = -k; dx <= k; dx += 1) {
                ring.push({ dx: dx * UC_AVOID_STEP, dy: dy * UC_AVOID_STEP });
            }
        } else {
            ring.push({ dx: -k * UC_AVOID_STEP, dy: dy * UC_AVOID_STEP });
            ring.push({ dx: k * UC_AVOID_STEP, dy: dy * UC_AVOID_STEP });
        }
    }
    return ring;
}

/**
 * Ring k offsets for whole-boundary yields (v1.12 §21.6, Demo v15 `ucBoundaryRingOffsets`):
 * same 8px Chebyshev ring, but cells are sorted by euclidean distance², then dy, then dx —
 * the class diagram §17 `placeMoverAvoid` order (axial cells before diagonal ones). Actor /
 * use case yields keep `useCaseRingOffsets` (dy → dx).
 */
export function useCaseBoundaryRingOffsets(k: number): Array<{ dx: number; dy: number }> {
    const ring: Array<{ dx: number; dy: number }> = [];
    for (let dy = -k; dy <= k; dy += 1) {
        for (let dx = -k; dx <= k; dx += 1) {
            if (Math.max(Math.abs(dx), Math.abs(dy)) !== k) {
                continue;
            }
            ring.push({ dx: dx * UC_AVOID_STEP, dy: dy * UC_AVOID_STEP });
        }
    }
    ring.sort((p, q) => (p.dx * p.dx + p.dy * p.dy - (q.dx * q.dx + q.dy * q.dy)) || (p.dy - q.dy) || (p.dx - q.dx));
    return ring;
}

/** Shapes in document order (§20.5.3): actors (array order) → boundaries (array order) → use cases (array order). */
function shapesFromRawBoxes(useCase: UseCaseDiagram, boxes: UseCaseRawBoxes): UcShape[] {
    const shapes: UcShape[] = [];
    for (const actor of useCase.actors) {
        const box = boxes.actorBoxes[actor.id];
        if (box) {
            shapes.push({ key: `actor:${actor.id}`, type: "actor", id: actor.id, ownerId: null, name: actorDisplayName(actor), ...box });
        }
    }
    for (const boundary of useCase.boundaries) {
        const box = boxes.boundaryBoxes[boundary.id];
        if (box) {
            shapes.push({ key: `boundary:${boundary.id}`, type: "boundary", id: boundary.id, ownerId: null, name: boundaryDisplayName(boundary), ...box });
        }
    }
    for (const node of useCase.useCases) {
        const box = boxes.ucBoxes[node.id];
        if (box) {
            shapes.push({
                key: `usecase:${node.id}`,
                type: "usecase",
                id: node.id,
                ownerId: node.boundaryId || null,
                name: useCaseDisplayName(node),
                ...box
            });
        }
    }
    return shapes;
}

function shapeFromLayoutInfo(useCase: UseCaseDiagram, layout: ReturnType<typeof computeUseCaseLayout>): UcShape[] {
    return shapesFromRawBoxes(useCase, {
        actorBoxes: layout.actorBoxes,
        boundaryBoxes: layout.boundaryBoxes,
        ucBoxes: layout.ucBoxes
    });
}

/** Conflict pairs: a use case inside its own boundary is exempt; everything else conflicts when gap < 8px. */
function conflictPairs(shapes: UcShape[]): Array<[UcShape, UcShape]> {
    const out: Array<[UcShape, UcShape]> = [];
    for (let i = 0; i < shapes.length; i += 1) {
        for (let j = i + 1; j < shapes.length; j += 1) {
            const a = shapes[i];
            const b = shapes[j];
            if (a.type === "boundary" && b.type === "usecase" && b.ownerId === a.id) {
                continue;
            }
            if (b.type === "boundary" && a.type === "usecase" && a.ownerId === b.id) {
                continue;
            }
            if (rectsConflict(a, b)) {
                out.push([a, b]);
            }
        }
    }
    return out;
}

/** All conflicting shape-key pairs of the diagram's current layout ([] = legal). */
export function useCaseLayoutConflicts(useCase: UseCaseDiagram | null | undefined): Array<[string, string]> {
    if (!useCase) {
        return [];
    }
    const layout = computeUseCaseLayout(useCase);
    const shapes = shapeFromLayoutInfo(useCase, layout);
    return conflictPairs(shapes).map(([a, b]) => [a.key, b.key]);
}

// ---- Layout override helpers (mutate the work clone) ----

function clampCoord(value: number): number {
    return Math.max(-UC_AVOID_CLAMP, Math.min(UC_AVOID_CLAMP, Math.round(value)));
}

function cleanupLayout(useCase: UseCaseDiagram): void {
    const layout = useCase.layout;
    if (!layout) {
        return;
    }
    if (layout.actors && Object.keys(layout.actors).length === 0) {
        delete layout.actors;
    }
    if (layout.useCases && Object.keys(layout.useCases).length === 0) {
        delete layout.useCases;
    }
    if (layout.boundaries && Object.keys(layout.boundaries).length === 0) {
        delete layout.boundaries;
    }
    if (!layout.actors && !layout.useCases && !layout.boundaries) {
        delete useCase.layout;
    }
}

function setOverride(useCase: UseCaseDiagram, kind: "actor" | "usecase", id: string, x: number, y: number): void {
    const key = kind === "actor" ? "actors" : "useCases";
    const layout: UseCaseLayout = { ...(useCase.layout ?? {}) };
    layout[key] = { ...(layout[key] ?? {}), [id]: { x: clampCoord(x), y: clampCoord(y) } };
    useCase.layout = layout;
}

function deleteOverride(useCase: UseCaseDiagram, kind: "actor" | "usecase", id: string): void {
    const key = kind === "actor" ? "actors" : "useCases";
    const record = useCase.layout?.[key];
    if (!record || !(id in record)) {
        return;
    }
    delete record[id];
    cleanupLayout(useCase);
}

function getOverride(useCase: UseCaseDiagram, kind: "actor" | "usecase", id: string): { x: number; y: number } | null {
    const key = kind === "actor" ? "actors" : "useCases";
    const point = useCase.layout?.[key]?.[id];
    return point ? { x: point.x, y: point.y } : null;
}

/** Whether an actor / use case carries a manual (finite) world override. */
function hasPointOverride(useCase: UseCaseDiagram, kind: "actor" | "usecase", id: string): boolean {
    const point = kind === "actor" ? useCase.layout?.actors?.[id] : useCase.layout?.useCases?.[id];
    return !!point && typeof point.x === "number" && Number.isFinite(point.x) && typeof point.y === "number" && Number.isFinite(point.y);
}

/** Whether a boundary carries a manual override (finite x / y) — v1.12 §21.4. */
function isManualBoundary(useCase: UseCaseDiagram, id: string): boolean {
    const record = useCase.layout?.boundaries?.[id];
    return !!record && typeof record.x === "number" && Number.isFinite(record.x) && typeof record.y === "number" && Number.isFinite(record.y);
}

/** Writes a boundary override (same rules as `setUseCaseBoundaryLayoutOverride`, Demo `ucSetBoundaryOverride`). */
function setBoundaryOverride(useCase: UseCaseDiagram, id: string, x: number, y: number, w?: number, h?: number): void {
    const entry: UseCaseBoundaryLayoutOverride = { x: clampCoord(x), y: clampCoord(y) };
    const nw = normalizeUseCaseBoundarySize(w);
    const nh = normalizeUseCaseBoundarySize(h);
    if (nw !== undefined) {
        entry.w = nw;
    }
    if (nh !== undefined) {
        entry.h = nh;
    }
    const layout: UseCaseLayout = { ...(useCase.layout ?? {}) };
    layout.boundaries = { ...(layout.boundaries ?? {}), [id]: entry };
    useCase.layout = layout;
}

/** Override maps of the work diagram (copies; candidate patches are layered on top). */
function overrideMaps(work: UseCaseDiagram): {
    actorOv: Record<string, { x: number; y: number }>;
    ucOv: Record<string, { x: number; y: number }>;
    bndOv: Record<string, UseCaseBoundaryLayoutOverride>;
} {
    return {
        actorOv: { ...(work.layout?.actors ?? {}) },
        ucOv: { ...(work.layout?.useCases ?? {}) },
        bndOv: { ...(work.layout?.boundaries ?? {}) }
    };
}

/** Lightweight shape metadata in document order (actors → boundaries → use cases). */
interface ShapeMeta {
    key: string;
    type: UcShapeType;
    id: string;
    ownerId: string | null;
}

function shapeMetas(work: UseCaseDiagram): ShapeMeta[] {
    const metas: ShapeMeta[] = [];
    for (const actor of work.actors) {
        metas.push({ key: `actor:${actor.id}`, type: "actor", id: actor.id, ownerId: null });
    }
    for (const boundary of work.boundaries) {
        metas.push({ key: `boundary:${boundary.id}`, type: "boundary", id: boundary.id, ownerId: null });
    }
    for (const node of work.useCases) {
        metas.push({ key: `usecase:${node.id}`, type: "usecase", id: node.id, ownerId: node.boundaryId || null });
    }
    return metas;
}

function metaBox(meta: ShapeMeta, boxes: UseCaseRawBoxes): Box {
    if (meta.type === "actor") {
        return boxes.actorBoxes[meta.id];
    }
    if (meta.type === "boundary") {
        return boxes.boundaryBoxes[meta.id];
    }
    return boxes.ucBoxes[meta.id];
}

/** Whether the candidate overrides leave neither `ownKey` nor `boundaryKey` in any conflict (allocation-light). */
function candidateValid(
    work: UseCaseDiagram,
    metas: ShapeMeta[],
    defs: UseCaseRawDefs,
    actorOv: Record<string, { x: number; y: number }>,
    ucOv: Record<string, { x: number; y: number }>,
    bndOv: Record<string, UseCaseBoundaryLayoutOverride>,
    ownKey: string,
    boundaryKey: string | null
): boolean {
    const boxes = layoutUseCaseRawBoxes(work, defs, actorOv, ucOv, bndOv);
    for (let i = 0; i < metas.length; i += 1) {
        const a = metas[i];
        const aRelevant = a.key === ownKey || a.key === boundaryKey;
        for (let j = i + 1; j < metas.length; j += 1) {
            const b = metas[j];
            if (!aRelevant && b.key !== ownKey && b.key !== boundaryKey) {
                continue;
            }
            if (a.type === "boundary" && b.type === "usecase" && b.ownerId === a.id) {
                continue;
            }
            if (b.type === "boundary" && a.type === "usecase" && a.ownerId === b.id) {
                continue;
            }
            const aBox = metaBox(a, boxes);
            const bBox = metaBox(b, boxes);
            if (aBox && bBox && rectsConflict(aBox, bBox)) {
                return false;
            }
        }
    }
    return true;
}

/**
 * Nearest free spot for one yielding actor / use case (`shape`), writing the override back.
 * A candidate is valid when neither the shape nor (for a use case) its owning boundary takes
 * part in any conflict of the complete layout. With `noFallback` the previous override is
 * restored when all rings fail and false is returned; otherwise the shape is placed right of
 * all shapes + 16px (computed after restoring the previous override).
 */
function relocateShape(work: UseCaseDiagram, shape: UcShape, opts: { noFallback?: boolean } = {}): boolean {
    const kind = shape.type;
    if (kind !== "actor" && kind !== "usecase") {
        return false;
    }
    const layout0 = computeUseCaseLayout(work);
    const shift = layout0.shift || { x: 0, y: 0 };
    const seed = { x: shape.x - shift.x, y: shape.y - shift.y };
    const ownKey = `${kind}:${shape.id}`;
    const boundaryKey = kind === "usecase" && shape.ownerId ? `boundary:${shape.ownerId}` : null;
    const prevOv = getOverride(work, kind, shape.id);
    const defs = measureUseCaseDefs(work);
    const base = overrideMaps(work);
    const metas = shapeMetas(work);
    const M = UC_GEOM;

    // Fast candidate check: moving an actor never changes any other shape's position; moving a
    // use case only changes its own box and its boundary frame. A manual boundary (v1.12 §21.5)
    // floats at its override origin and never advances the automatic row cursor, so moving its
    // member only changes that boundary's effective size — the fast path's auto-frame formula
    // does not apply; manual-boundary members always take the full raw-layout validation.
    // Otherwise later boundaries' automatic positions only depend on earlier boundary widths, so
    // the fast path is exact whenever the moving use case belongs to the last boundary (or none).
    const boundaryIndex = boundaryKey !== null ? work.boundaries.findIndex((candidate) => candidate.id === shape.ownerId) : -1;
    const dynamicBoundary = boundaryIndex >= 0 ? work.boundaries[boundaryIndex] : undefined;
    const dynamicManual = dynamicBoundary ? isManualBoundary(work, dynamicBoundary.id) : false;
    const fastOk = boundaryIndex < 0 || (!dynamicManual && boundaryIndex === work.boundaries.length - 1);
    let validCandidate: (cx: number, cy: number) => boolean;
    if (fastOk) {
        const rawShapes = shapeFromLayoutInfo(work, layout0).map((candidate) => ({
            ...candidate,
            x: candidate.x - shift.x,
            y: candidate.y - shift.y
        }));
        const staticShapes = rawShapes
            .filter((candidate) => candidate.key !== ownKey && candidate.key !== boundaryKey)
            .map((candidate) => ({
                type: candidate.type,
                ownerId: candidate.ownerId,
                key: candidate.key,
                box: { x: candidate.x, y: candidate.y, w: candidate.w, h: candidate.h }
            }));
        let baseMinX = Infinity;
        let baseMinY = Infinity;
        let baseMaxX = -Infinity;
        let baseMaxY = -Infinity;
        let hasOtherMembers = false;
        if (dynamicBoundary) {
            for (const node of work.useCases) {
                if (node.boundaryId !== dynamicBoundary.id || node.id === shape.id) {
                    continue;
                }
                const found = rawShapes.find((candidate) => candidate.key === `usecase:${node.id}`);
                if (!found) {
                    continue;
                }
                hasOtherMembers = true;
                baseMinX = Math.min(baseMinX, found.x);
                baseMinY = Math.min(baseMinY, found.y);
                baseMaxX = Math.max(baseMaxX, found.x + found.w);
                baseMaxY = Math.max(baseMaxY, found.y + found.h);
            }
        }
        const titleW = dynamicBoundary ? ucBoundaryTitleWidth(boundaryDisplayName(dynamicBoundary)) : 0;
        const boundaryKeyLocal = boundaryKey;
        validCandidate = (cx: number, cy: number): boolean => {
            const ownBox = { x: cx, y: cy, w: shape.w, h: shape.h };
            for (const other of staticShapes) {
                if (rectsConflict(ownBox, other.box)) {
                    return false;
                }
            }
            if (dynamicBoundary) {
                let minX = hasOtherMembers ? baseMinX : Infinity;
                let minY = hasOtherMembers ? baseMinY : Infinity;
                let maxX = hasOtherMembers ? baseMaxX : -Infinity;
                let maxY = hasOtherMembers ? baseMaxY : -Infinity;
                minX = Math.min(minX, cx);
                minY = Math.min(minY, cy);
                maxX = Math.max(maxX, cx + shape.w);
                maxY = Math.max(maxY, cy + shape.h);
                const bbox = {
                    x: minX - M.BND_PAD,
                    y: minY - M.BND_TAB_H - M.BND_PAD_TOP,
                    w: Math.max(M.BND_MIN_W, maxX - minX + 2 * M.BND_PAD, titleW),
                    h: Math.max(M.BND_MIN_H, maxY - minY + M.BND_TAB_H + M.BND_PAD_TOP + M.BND_PAD)
                };
                for (const other of staticShapes) {
                    if (other.type === "usecase" && other.ownerId === dynamicBoundary.id) {
                        continue; // dynamic boundary contains its own members
                    }
                    if (other.type === "boundary" && other.key === boundaryKeyLocal) {
                        continue;
                    }
                    if (rectsConflict(bbox, other.box)) {
                        return false;
                    }
                }
            }
            return true;
        };
    } else {
        validCandidate = (cx: number, cy: number): boolean => {
            const actorOv = kind === "actor" ? { ...base.actorOv, [shape.id]: { x: cx, y: cy } } : base.actorOv;
            const ucOv = kind === "usecase" ? { ...base.ucOv, [shape.id]: { x: cx, y: cy } } : base.ucOv;
            return candidateValid(work, metas, defs, actorOv, ucOv, base.bndOv, ownKey, boundaryKey);
        };
    }

    let found: { x: number; y: number } | null = null;
    for (let r = 1; r <= UC_AVOID_RINGS && !found; r += 1) {
        for (const offset of useCaseRingOffsets(r)) {
            const x = seed.x + offset.dx;
            const y = seed.y + offset.dy;
            if (x < 0 || y < 0 || x > UC_AVOID_CLAMP || y > UC_AVOID_CLAMP) {
                continue;
            }
            if (validCandidate(x, y)) {
                found = { x, y };
                break;
            }
        }
    }
    if (found) {
        setOverride(work, kind, shape.id, found.x, found.y);
        return true;
    }
    if (opts.noFallback) {
        if (prevOv) {
            setOverride(work, kind, shape.id, prevOv.x, prevOv.y);
        } else {
            deleteOverride(work, kind, shape.id);
        }
        return false;
    }
    // Fallback: right of every other shape + 16 (restore the previous override first so a
    // failed candidate never inflates the right edge).
    if (prevOv) {
        setOverride(work, kind, shape.id, prevOv.x, prevOv.y);
    } else {
        deleteOverride(work, kind, shape.id);
    }
    const layout = computeUseCaseLayout(work);
    let maxRight = 0;
    for (const boxes of [layout.actorBoxes, layout.ucBoxes, layout.boundaryBoxes]) {
        for (const box of Object.values(boxes)) {
            maxRight = Math.max(maxRight, box.x + box.w);
        }
    }
    const x = Math.min(UC_AVOID_CLAMP, maxRight + 16);
    const y = Math.max(0, seed.y);
    setOverride(work, kind, shape.id, x, y);
    return true;
}

/** Whether moving `memberId` out of boundary `bid` would still leave the rest of that boundary conflicting. */
function boundaryRestBoxConflicts(work: UseCaseDiagram, memberId: string, bid: string, layout: ReturnType<typeof computeUseCaseLayout>): boolean {
    const boundary = work.boundaries.find((candidate) => candidate.id === bid);
    if (!boundary) {
        return true;
    }
    const others = work.useCases.filter((node) => node.boundaryId === bid && node.id !== memberId);
    if (others.length === 0) {
        return false;
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const other of others) {
        const box = layout.ucBoxes[other.id];
        if (!box) {
            continue;
        }
        minX = Math.min(minX, box.x);
        minY = Math.min(minY, box.y);
        maxX = Math.max(maxX, box.x + box.w);
        maxY = Math.max(maxY, box.y + box.h);
    }
    if (!Number.isFinite(minX)) {
        return false;
    }
    const defs = measureUseCaseDefs(work);
    const titleW = defs.boundaryTitleW.get(bid) ?? UC_GEOM.BND_MIN_W;
    const box: Box = {
        x: minX - UC_GEOM.BND_PAD,
        y: minY - UC_GEOM.BND_TAB_H - UC_GEOM.BND_PAD_TOP,
        w: Math.max(UC_GEOM.BND_MIN_W, maxX - minX + 2 * UC_GEOM.BND_PAD, titleW),
        h: Math.max(UC_GEOM.BND_MIN_H, maxY - minY + UC_GEOM.BND_TAB_H + UC_GEOM.BND_PAD_TOP + UC_GEOM.BND_PAD)
    };
    for (const shape of shapeFromLayoutInfo(work, layout)) {
        if (shape.type === "usecase" && shape.ownerId === bid) {
            continue;
        }
        if (shape.type === "boundary" && shape.id === bid) {
            continue;
        }
        if (rectsConflict(box, shape)) {
            return true;
        }
    }
    return false;
}

/**
 * Rigid shift fallback for a boundary–boundary conflict: translate ALL member use cases of the
 * boundary by the same 8px ring offset (writing each override) until the boundary and all its
 * members take part in no conflict. Restores the previous overrides and returns false when no
 * offset works (including when the members already conflict among themselves — their relative
 * layout never changes under a rigid shift).
 */
function shiftBoundaryRigid(work: UseCaseDiagram, members: UseCaseDiagram["useCases"]): boolean {
    const ids = members.map((member) => member.id);
    if (ids.length === 0) {
        return false;
    }
    const layout0 = computeUseCaseLayout(work);
    const shift0 = layout0.shift || { x: 0, y: 0 };
    const seeds = ids.map((id) => {
        const box = layout0.ucBoxes[id];
        return { id, x: box.x - shift0.x, y: box.y - shift0.y };
    });
    // Members overlapping each other can never be separated by a rigid shift.
    for (let i = 0; i < seeds.length; i += 1) {
        for (let j = i + 1; j < seeds.length; j += 1) {
            const a = layout0.ucBoxes[seeds[i].id];
            const b = layout0.ucBoxes[seeds[j].id];
            if (rectsConflict(a, b)) {
                return false;
            }
        }
    }
    const prev = ids.map((id) => getOverride(work, "usecase", id));
    const restore = (): void => {
        ids.forEach((id, index) => {
            const record = prev[index];
            if (record) {
                setOverride(work, "usecase", id, record.x, record.y);
            } else {
                deleteOverride(work, "usecase", id);
            }
        });
    };
    const watch = new Set<string>([`boundary:${members[0].boundaryId ?? ""}`, ...ids.map((id) => `usecase:${id}`)]);
    const defs = measureUseCaseDefs(work);
    const base = overrideMaps(work);
    const valid = (offset: { dx: number; dy: number }): boolean => {
        const ucOv = { ...base.ucOv };
        for (const seed of seeds) {
            ucOv[seed.id] = { x: seed.x + offset.dx, y: seed.y + offset.dy };
        }
        const boxes = layoutUseCaseRawBoxes(work, defs, base.actorOv, ucOv, base.bndOv);
        const shapes = shapesFromRawBoxes(work, boxes);
        for (const [a, b] of conflictPairs(shapes)) {
            if (watch.has(a.key) || watch.has(b.key)) {
                return false;
            }
        }
        return true;
    };
    for (let r = 1; r <= UC_AVOID_RINGS; r += 1) {
        for (const offset of useCaseRingOffsets(r)) {
            let inBounds = true;
            for (const seed of seeds) {
                const x = seed.x + offset.dx;
                const y = seed.y + offset.dy;
                if (x < 0 || y < 0 || x > UC_AVOID_CLAMP || y > UC_AVOID_CLAMP) {
                    inBounds = false;
                    break;
                }
            }
            if (!inBounds) {
                continue;
            }
            if (valid(offset)) {
                for (const seed of seeds) {
                    setOverride(work, "usecase", seed.id, seed.x + offset.dx, seed.y + offset.dy);
                }
                return true;
            }
        }
    }
    restore();
    return false;
}

/**
 * Boundary–boundary conflict yielding (r2, §20.5.3): the later boundary in document order
 * yields through its member use cases; the toast name is the yielded boundary's name.
 */
function yieldBoundaryConflict(
    work: UseCaseDiagram,
    a: UcShape,
    b: UcShape,
    shapes: UcShape[],
    layout: ReturnType<typeof computeUseCaseLayout>,
    noteMoved: (shape: { key: string; name: string }) => void
): boolean {
    const boundaries = work.boundaries;
    const ia = boundaries.findIndex((candidate) => candidate.id === a.id);
    const ib = boundaries.findIndex((candidate) => candidate.id === b.id);
    const yielder = ia <= ib ? b : a;
    const other = yielder === b ? a : b;
    const membersOf = (bid: string): UseCaseDiagram["useCases"] => work.useCases.filter((node) => node.boundaryId === bid);
    let members = membersOf(yielder.id).slice().reverse(); // last member in document order first
    if (members.length === 0) {
        members = membersOf(other.id).slice().reverse(); // empty yielder → the other boundary's members
    }
    if (members.length === 0) {
        return false; // both boundaries empty: unreachable, documented limitation
    }
    const boundaryShapeOf = (bid: string): { key: string; name: string } | null => {
        const shape = shapes.find((candidate) => candidate.key === `boundary:${bid}`);
        return shape ? { key: shape.key, name: shape.name } : null;
    };
    for (const member of members) {
        const shape = shapes.find((candidate) => candidate.key === `usecase:${member.id}`);
        if (!shape) {
            continue;
        }
        if (boundaryRestBoxConflicts(work, member.id, member.boundaryId ?? "", layout)) {
            continue;
        }
        if (relocateShape(work, shape, { noFallback: true })) {
            noteMoved(boundaryShapeOf(member.boundaryId ?? "") ?? { key: shape.key, name: shape.name });
            return true;
        }
    }
    // No single member move clears the conflict → rigid shift of all members of that boundary.
    const shiftBid = members[0].boundaryId || yielder.id;
    if (shiftBoundaryRigid(work, membersOf(shiftBid))) {
        const boundary = work.boundaries.find((candidate) => candidate.id === shiftBid);
        noteMoved(boundaryShapeOf(shiftBid) ?? { key: `boundary:${shiftBid}`, name: boundaryDisplayName(boundary) });
        return true;
    }
    // Fallback: the last member in document order goes right of every shape + 16.
    const last = members[0];
    const shape = shapes.find((candidate) => candidate.key === `usecase:${last.id}`);
    if (!shape || !relocateShape(work, shape)) {
        return false;
    }
    noteMoved(boundaryShapeOf(last.boundaryId ?? "") ?? { key: shape.key, name: shape.name });
    return true;
}

// ---- Manual boundary whole-package yields (v1.12 §21.6, Demo v15 B4-A) ----

/** Members of a boundary in document order. */
function boundaryMembers(work: UseCaseDiagram, bid: string): UseCaseDiagram["useCases"] {
    return work.useCases.filter((node) => node.boundaryId === bid);
}

/**
 * Translates the manual member overrides of boundary `bid` by (dx, dy). Whole-boundary yields
 * move the boundary origin together with its members: automatic members follow the origin
 * through the layout engine, manual members are world coordinates and move by the same delta.
 */
function translateBoundaryMembers(work: UseCaseDiagram, bid: string, dx: number, dy: number): void {
    if (!dx && !dy) {
        return;
    }
    const overrides = work.layout?.useCases;
    if (!overrides) {
        return;
    }
    for (const member of boundaryMembers(work, bid)) {
        const record = overrides[member.id];
        if (record && typeof record.x === "number" && Number.isFinite(record.x) && typeof record.y === "number" && Number.isFinite(record.y)) {
            setOverride(work, "usecase", member.id, record.x + dx, record.y + dy);
        }
    }
}

/**
 * Whole-boundary yield (v1.12 §21.6, Demo v15 `ucRelocateBoundary`): moves a manual boundary to
 * the nearest conflict-free spot on the 8px Chebyshev grid in the boundary ring order (euclidean
 * distance² → dy → dx, §17 `placeMoverAvoid`), keeping its manual w / h and translating its
 * manual member overrides by the same delta. Candidate coordinates may be negative
 * (−50000..50000; unlike the actor / use case yields which stay ≥ 0). When no cell within the
 * ring cap works, the fallback puts the boundary right of every shape + 16px (adjusted for the
 * page shift, never left of startX + 1) at the same y. With `noFallback` the previous override
 * is restored and false is returned. Returns false when the boundary has no manual override.
 */
function relocateBoundary(work: UseCaseDiagram, bid: string, opts: { noFallback?: boolean } = {}): boolean {
    const ov = work.layout?.boundaries?.[bid];
    if (!ov || typeof ov.x !== "number" || !Number.isFinite(ov.x) || typeof ov.y !== "number" || !Number.isFinite(ov.y)) {
        return false;
    }
    const startX = Math.round(ov.x);
    const startY = Math.round(ov.y);
    const keepW = typeof ov.w === "number" && Number.isFinite(ov.w) ? ov.w : undefined;
    const keepH = typeof ov.h === "number" && Number.isFinite(ov.h) ? ov.h : undefined;
    const ownKey = `boundary:${bid}`;
    let appliedDx = 0;
    let appliedDy = 0;
    const moveTo = (x: number, y: number): void => {
        setBoundaryOverride(work, bid, x, y, keepW, keepH);
        const dx = x - startX - appliedDx;
        const dy = y - startY - appliedDy;
        translateBoundaryMembers(work, bid, dx, dy);
        appliedDx += dx;
        appliedDy += dy;
    };
    const valid = (): boolean => {
        const layout = computeUseCaseLayout(work);
        const shapes = shapeFromLayoutInfo(work, layout);
        for (const [a, b] of conflictPairs(shapes)) {
            if (a.key === ownKey || b.key === ownKey) {
                return false;
            }
        }
        return true;
    };
    for (let r = 1; r <= UC_AVOID_RINGS; r += 1) {
        for (const offset of useCaseBoundaryRingOffsets(r)) {
            const x = startX + offset.dx;
            const y = startY + offset.dy;
            if (x < -UC_AVOID_CLAMP || y < -UC_AVOID_CLAMP || x > UC_AVOID_CLAMP || y > UC_AVOID_CLAMP) {
                continue;
            }
            moveTo(x, y);
            if (valid()) {
                return true;
            }
        }
    }
    if (opts.noFallback) {
        moveTo(startX, startY);
        return false;
    }
    // Fallback: right of every shape + 16px (page coordinates → raw world via the shift).
    const layout = computeUseCaseLayout(work);
    let maxRight = 0;
    for (const boxes of [layout.actorBoxes, layout.ucBoxes, layout.boundaryBoxes]) {
        for (const box of Object.values(boxes)) {
            maxRight = Math.max(maxRight, box.x + box.w);
        }
    }
    const shift = layout.shift || { x: 0, y: 0 };
    moveTo(Math.min(UC_AVOID_CLAMP, Math.max(startX + 1, Math.round(maxRight + 16 - shift.x))), startY);
    return true;
}

function dedupeNames(names: string[]): string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const name of names) {
        if (!seen.has(name)) {
            seen.add(name);
            out.push(name);
        }
    }
    return out;
}

export interface UseCaseLegalizeOptions {
    /**
     * Push mode (boundary resize release, v1.12 §21.6 / AC-301): this boundary keeps its new size
     * and position; every shape pressed by it yields (actors / unassigned use cases to the nearest
     * free spot; other boundaries — manual or auto boundaries pinned at the resize start — yield
     * whole-package, no D1 under push).
     */
    pushBoundary?: string | null;
    /**
     * Ids of boundaries that were automatic at the drag / resize start and were pinned to manual
     * overrides at the release commit (Demo v15 `pinnedAuto`). The legacy pass keeps treating them
     * with auto semantics; when omitted they count as ordinary manual boundaries.
     */
    pinnedAuto?: ReadonlySet<string> | null;
}

/**
 * Legalises the use case diagram's layout (§20.5.3, v1.12 §21.6). `activeKeys` are the
 * `actor:<id>` / `usecase:<id>` / `boundary:<id>` keys of the object the commit acted on (drag
 * release, create, re-parent, rename, duplicate); pass null / [] when loading / opening a project
 * (or for push mode, which names the active boundary via `opts.pushBoundary`).
 *
 * Rules beyond actors / use cases:
 * - active `boundary:<id>`: the dragged boundary yields whole-package (boundary override + manual
 *   members shifted by the same delta), other shapes stay put;
 * - push mode: only conflicts involving the active boundary are resolved (pressed shapes yield);
 * - legacy conflicts: boundary–boundary (both automatic → D1 via members; manual vs auto → the
 *   manual boundary yields whole; manual vs manual → the later boundary yields whole);
 *   boundary–non-boundary (manual boundary vs automatic actor / unassigned use case → the manual
 *   boundary yields whole; otherwise the non-boundary yields).
 *
 * Pure: the input diagram is never mutated; a clone is returned only when something moved
 * (`count === 0` returns the input reference).
 */
export function legalizeUseCase(
    useCase: UseCaseDiagram | null | undefined,
    activeKeys: readonly string[] | null = null,
    opts: UseCaseLegalizeOptions = {}
): UseCaseLegalizeResult {
    if (!useCase || !hasUseCaseContent(useCase)) {
        return { useCase: useCase as UseCaseDiagram, count: 0, moved: [], movedNames: [] };
    }
    const keys = (activeKeys ?? []).filter(Boolean);
    const pushBoundary = opts.pushBoundary ?? null;
    const pinnedAuto = opts.pinnedAuto ?? null;
    let work: UseCaseDiagram | null = null;
    const ensureWork = (): UseCaseDiagram => {
        if (!work) {
            work = structuredClone(useCase);
        }
        return work;
    };
    const moved: UseCaseMoved[] = [];
    const noteMoved = (shape: { key: string; name: string }): void => {
        moved.push({ key: shape.key, name: shape.name });
    };

    // 1) Active objects yield first (each until it no longer takes part in any conflict, ≤ 12 steps each).
    let guard = 0;
    if (keys.length > 0) {
        const w = ensureWork();
        for (const key of keys) {
            const colon = key.indexOf(":");
            const kind = colon >= 0 ? key.slice(0, colon) : key;
            if (kind === "boundary") {
                // v1.12 §21.6 (B4-A): the dragged boundary yields whole-package; other shapes stay put.
                const bid = key.slice(colon + 1);
                let guardB = 0;
                while (guardB < 12 && guard < UC_AVOID_MAX_MOVES) {
                    guardB += 1;
                    guard += 1;
                    const layout = computeUseCaseLayout(w);
                    const shapes = shapeFromLayoutInfo(w, layout);
                    const own = shapes.find((candidate) => candidate.key === key);
                    if (!own) {
                        break;
                    }
                    const involved = conflictPairs(shapes).some(([a, b]) => a.key === key || b.key === key);
                    if (!involved) {
                        break;
                    }
                    if (!relocateBoundary(w, bid)) {
                        break;
                    }
                    noteMoved(own);
                }
                continue;
            }
            if (kind !== "actor" && kind !== "usecase") {
                continue;
            }
            let guard2 = 0;
            while (guard2 < 12 && guard < UC_AVOID_MAX_MOVES) {
                guard2 += 1;
                guard += 1;
                const layout = computeUseCaseLayout(w);
                const shapes = shapeFromLayoutInfo(w, layout);
                const own = shapes.find((candidate) => candidate.key === key);
                if (!own) {
                    break;
                }
                const bndKey = kind === "usecase" && own.ownerId ? `boundary:${own.ownerId}` : null;
                const involved = conflictPairs(shapes).some(
                    ([a, b]) => [a.key, b.key].includes(key) || (bndKey !== null && [a.key, b.key].includes(bndKey))
                );
                if (!involved) {
                    break;
                }
                if (!relocateShape(w, own)) {
                    break;
                }
                noteMoved(own);
            }
        }
    }

    // 1b) Push mode (boundary resize release, v1.12 §21.6): the active boundary keeps its new size;
    //     pressed actors / unassigned use cases yield to the nearest spot; pressed boundaries
    //     (manual or pinned-at-start auto boundaries) yield whole-package — no D1 under push.
    if (pushBoundary) {
        const w = ensureWork();
        const ownKey = `boundary:${pushBoundary}`;
        let guardP = 0;
        while (guardP < UC_AVOID_MAX_MOVES) {
            guardP += 1;
            const layout = computeUseCaseLayout(w);
            const shapes = shapeFromLayoutInfo(w, layout);
            const pair = conflictPairs(shapes).find(([a, b]) => a.key === ownKey || b.key === ownKey);
            if (!pair) {
                break;
            }
            const other = pair[0].key === ownKey ? pair[1] : pair[0];
            if (other.type === "actor" || other.type === "usecase") {
                if (!relocateShape(w, other)) {
                    break;
                }
                noteMoved(other);
                continue;
            }
            if (other.type === "boundary") {
                if (!relocateBoundary(w, other.id)) {
                    break;
                }
                noteMoved(other);
                continue;
            }
            break;
        }
    }

    // 2) Leftover conflicts (load-time / hand-edited data / non-active shapes).
    let guard3 = 0;
    while (guard3 < UC_AVOID_MAX_MOVES) {
        guard3 += 1;
        const w = ensureWork();
        const layout = computeUseCaseLayout(w);
        const shapes = shapeFromLayoutInfo(w, layout);
        const conflicts = conflictPairs(shapes);
        if (conflicts.length === 0) {
            break;
        }
        // (a) Boundary–boundary conflicts first (v1.12 §21.6):
        //     both automatic → D1 (the later boundary yields via its members, §20.5.3);
        //     manual vs auto → the manual boundary yields whole;
        //     manual vs manual → the later boundary in document order yields whole.
        const bb = conflicts.find(([x, y]) => x.type === "boundary" && y.type === "boundary");
        if (bb) {
            const ma = isManualBoundary(w, bb[0].id) && !(pinnedAuto && pinnedAuto.has(bb[0].id));
            const mb = isManualBoundary(w, bb[1].id) && !(pinnedAuto && pinnedAuto.has(bb[1].id));
            if (!ma && !mb) {
                if (yieldBoundaryConflict(w, bb[0], bb[1], shapes, layout, noteMoved)) {
                    continue;
                }
            } else {
                let mover: UcShape;
                if (ma !== mb) {
                    mover = ma ? bb[0] : bb[1];
                } else {
                    const ia = w.boundaries.findIndex((candidate) => candidate.id === bb[0].id);
                    const ib = w.boundaries.findIndex((candidate) => candidate.id === bb[1].id);
                    mover = ia <= ib ? bb[1] : bb[0];
                }
                if (relocateBoundary(w, mover.id)) {
                    noteMoved(mover);
                    continue;
                }
            }
        }
        // (b) Other conflicts (v1.12 §21.6): boundary vs non-boundary — a manual boundary pressing an
        //     automatic actor / unassigned use case yields whole; otherwise (automatic boundary vs
        //     non-boundary, manual boundary vs manual non-boundary) the non-boundary yields. Between
        //     two non-boundaries the later in document order yields.
        let pick: UcShape | null = null;
        let pickBoundary = false;
        for (const [a, b] of conflicts) {
            if (a.type === "boundary" && b.type === "boundary") {
                continue; // empty–empty boundary pair (unreachable): skip, keep resolving other conflicts
            }
            if (a.type === "boundary" || b.type === "boundary") {
                const bd = a.type === "boundary" ? a : b;
                const oth = a.type === "boundary" ? b : a;
                const mBd = isManualBoundary(w, bd.id) && !(pinnedAuto && pinnedAuto.has(bd.id));
                const mOth = hasPointOverride(w, oth.type as "actor" | "usecase", oth.id);
                if (mBd && !mOth) {
                    pick = bd;
                    pickBoundary = true;
                } else {
                    pick = oth;
                }
            } else {
                pick = shapes.indexOf(b) >= shapes.indexOf(a) ? b : a;
            }
            break;
        }
        if (!pick) {
            break;
        }
        if (pickBoundary) {
            if (!relocateBoundary(w, pick.id)) {
                break;
            }
            noteMoved(pick);
            continue;
        }
        if (pick.type !== "actor" && pick.type !== "usecase") {
            break;
        }
        if (!relocateShape(w, pick)) {
            break;
        }
        noteMoved(pick);
    }

    if (!work || moved.length === 0) {
        return { useCase, count: 0, moved: [], movedNames: [] };
    }
    return {
        useCase: work,
        count: moved.length,
        moved,
        movedNames: dedupeNames(moved.map((entry) => entry.name))
    };
}

/**
 * Load-time legalisation of a freshly loaded project model (§20.5.3): runs the solver with no
 * active shape on `model.useCase`. Returns `changed: false` and the original model reference
 * when nothing moved (no write, no rev, no toast — idempotent re-open).
 */
export function legalizeLoadedUseCase(model: Model): UseCaseLoadLegalizeResult {
    if (!model.useCase) {
        return { model, moved: [], changed: false };
    }
    const result = legalizeUseCase(model.useCase, null);
    if (result.count === 0) {
        return { model, moved: [], changed: false };
    }
    const next = structuredClone(model);
    next.useCase = result.useCase;
    return { model: next, moved: result.moved.map((entry) => entry.key), changed: true };
}

/**
 * Display names for moved shape keys (`actor:` / `boundary:` / `usecase:`), deduplicated in
 * order — used to format the avoidance toast from `consumeAvoidMoved()` keys.
 */
export function useCaseAvoidNames(useCase: UseCaseDiagram | null | undefined, keys: readonly string[]): string[] {
    if (!useCase) {
        return [];
    }
    const names: string[] = [];
    for (const key of keys) {
        const colon = key.indexOf(":");
        if (colon < 0) {
            continue;
        }
        const kind = key.slice(0, colon);
        const id = key.slice(colon + 1);
        if (kind === "actor") {
            const actor = useCase.actors.find((candidate) => candidate.id === id);
            if (actor) {
                names.push(actorDisplayName(actor));
            }
        } else if (kind === "boundary") {
            const boundary = useCase.boundaries.find((candidate) => candidate.id === id);
            if (boundary) {
                names.push(boundaryDisplayName(boundary));
            }
        } else if (kind === "usecase") {
            const node = useCase.useCases.find((candidate) => candidate.id === id);
            if (node) {
                names.push(useCaseDisplayName(node));
            }
        }
    }
    return dedupeNames(names);
}
