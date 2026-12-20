/**
 * Use case diagram layout — the single geometry source shared by the preview canvas and the
 * .drawio export (product spec v1.10 §20.4.1 / §20.5.1, AC-256 / AC-250–252; ported from
 * Demo v14 `computeUcLayout`).
 *
 * - actors: left column at x = 28 in array order (gap 34, row height 64), box = max(46, name
 *   width + 10) × 64;
 * - system boundaries: laid out left to right after the actor column (start x = 28 + actor
 *   column width + 104, gap 44); member use cases form a 2-column grid (1 column when ≤ 1
 *   member; gap 28 / 26); empty boundary 220×84; boundary box = members union + padding
 *   (left/right/bottom 24, top 20) + title band 34, width >= max(220, grid width + 48, title
 *   width + 32);
 * - unassigned use cases: below all boundaries (lowest bottom + 40), max 3 per row, gap 28;
 *   without boundaries they start right of the actor column;
 * - manual overrides (useCase.layout.actors / useCases) are world coordinates of the element
 *   bounding box top-left, used instead of the auto stream; boundary boxes are always
 *   recomputed from their members' (possibly manual) positions;
 * - page = all shapes union + 28 margin (min 380×240); negative coordinates shift the whole
 *   diagram so every shape stays inside the page.
 *
 * The placement is split into `measureUseCaseDefs` (text measurement: box sizes) and
 * `layoutUseCaseRawBoxes` (pure placement in world coordinates) so the overlap solver can
 * validate thousands of candidate positions without re-measuring text. `computeUseCaseLayout`
 * composes both and adds page normalization + relation geometry.
 *
 * Text measurement uses the plugin's deterministic `estTextWidth` (textMetrics.ts: wide
 * code points = font size, others = 0.56 × font size; font weight ignored) — Demo v14 uses
 * canvas measureText, so exact pixel widths may differ slightly; the formulas are identical.
 */

import { estTextWidth } from "./textMetrics";
import { fitText, type Box, type Point } from "./classLayout";
import { actorDisplayName, boundaryDisplayName, useCaseDisplayName, useCaseNodeKind, useCaseRelationLabelText } from "@/model/uml/useCase";
import type { UseCaseBoundaryLayoutOverride, UseCaseDiagram, UseCaseRelationKind } from "@/model/uml/types";

export const UC_GEOM = {
    MARGIN: 28,
    ACTOR_W_MIN: 46,
    ACTOR_ICON_W: 30,
    ACTOR_ICON_H: 42,
    ACTOR_H: 64,
    ACTOR_GAP: 34,
    ACTOR_COL_GAP: 104,
    ACTOR_FS: 12,
    USECASE_H: 46,
    USECASE_MIN_W: 112,
    USECASE_MAX_W: 280,
    USECASE_PAD_X: 46,
    USECASE_GAP_X: 28,
    USECASE_GAP_Y: 26,
    USECASE_FS: 12,
    BND_TAB_H: 34,
    BND_PAD: 24,
    BND_PAD_TOP: 20,
    BND_GAP: 44,
    BND_MIN_W: 220,
    BND_MIN_H: 84,
    UN_GAP: 40,
    LABEL_FS: 11,
    LABEL_H: 16,
    LABEL_PAD_X: 12,
    MIN_PAGE_W: 380,
    MIN_PAGE_H: 240
} as const;

export const UC_COLORS = {
    fill: "#dae8fc",
    stroke: "#6c8ebf",
    bFill: "#fff2cc",
    bStroke: "#c9b25c",
    bText: "#7c5a12",
    actor: "#1f2328",
    edge: "#475569",
    label: "#334155",
    accent: "#2563eb",
    bad: "#dc2626",
    good: "#2563eb"
} as const;

export interface UseCaseLabelBox extends Box {
    text: string;
}

export interface UseCaseEdgeGeometry {
    kind: UseCaseRelationKind;
    /** Clipped straight segment: [start on the from shape, end on the to shape]. */
    pts: [Point, Point];
    /** Midpoint label plate (include / extend stereo, optional association label); null when none. */
    label: UseCaseLabelBox | null;
}

export interface UseCaseLayoutInfo {
    width: number;
    height: number;
    /** Page-normalization offset applied to every raw (world) coordinate. */
    shift: Point;
    actorBoxes: Record<string, Box>;
    boundaryBoxes: Record<string, Box>;
    ucBoxes: Record<string, Box>;
    edgeGeo: Record<string, UseCaseEdgeGeometry>;
}

/**
 * Transient override used while dragging / resizing (world coordinates; never written to the model).
 * Boundary live overrides may carry `w` / `h` (resize preview); when omitted the stored override's
 * `w` / `h` (if any) are kept (v1.12 §21.5, B4-A).
 */
export interface UseCaseLiveOverride {
    type: "actor" | "usecase" | "boundary";
    id: string;
    x: number;
    y: number;
    w?: number;
    h?: number;
}

export interface UseCaseLayoutOptions {
    /** Transient override used while dragging (world coordinates; never written to the model). */
    live?: UseCaseLiveOverride | null;
    /**
     * Additional transient overrides layered under `live` (v1.12 §21.3.4 / §21.3.5): while a
     * boundary is dragged / resized, its manual member overrides move with the origin by the
     * same delta. Never written to the model.
     */
    liveOverrides?: {
        actors?: Record<string, { x: number; y: number }>;
        useCases?: Record<string, { x: number; y: number }>;
    } | null;
}

/** Pre-measured box sizes (text measurement happens once per layout / solver run). */
export interface UseCaseRawDefs {
    actorDefs: Array<{ id: string; w: number; h: number }>;
    ucDefs: Array<{ id: string; w: number; h: number; boundaryId: string | null }>;
    boundaryTitleW: Map<string, number>;
}

export interface UseCaseRawBoxes {
    actorBoxes: Record<string, Box>;
    boundaryBoxes: Record<string, Box>;
    ucBoxes: Record<string, Box>;
}

/** Actor bounding box: max(46, name width + 10) × 64. */
export function ucActorBox(name: string): { w: number; h: number } {
    return { w: Math.max(UC_GEOM.ACTOR_W_MIN, Math.ceil(estTextWidth(name, UC_GEOM.ACTOR_FS)) + 10), h: UC_GEOM.ACTOR_H };
}

/** Use case ellipse bounding box: max(112, min(280, name width + 46)) × 46. */
export function ucUseCaseBox(name: string): { w: number; h: number } {
    return {
        w: Math.max(UC_GEOM.USECASE_MIN_W, Math.min(UC_GEOM.USECASE_MAX_W, Math.ceil(estTextWidth(name, UC_GEOM.USECASE_FS)) + UC_GEOM.USECASE_PAD_X)),
        h: UC_GEOM.USECASE_H
    };
}

/** Minimum boundary width needed to show its title without truncation: ceil(title width at 12px) + 32. */
export function ucBoundaryTitleWidth(name: string): number {
    return Math.ceil(estTextWidth(name, 12)) + 32;
}

/** Preview-only name truncation for a use case ellipse (export keeps the full name). */
export function fitUseCaseName(text: string, maxW: number): string {
    return fitText(text, UC_GEOM.USECASE_FS, maxW);
}

/** Clips the segment from a rectangle's centre towards (tx, ty) to the rectangle boundary. */
export function ucClipRect(cx: number, cy: number, w: number, h: number, tx: number, ty: number): Point {
    const dx = tx - cx;
    const dy = ty - cy;
    if (!dx && !dy) {
        return { x: cx, y: cy };
    }
    const sx = dx === 0 ? Infinity : w / 2 / Math.abs(dx);
    const sy = dy === 0 ? Infinity : h / 2 / Math.abs(dy);
    const s = Math.min(sx, sy);
    return { x: cx + dx * s, y: cy + dy * s };
}

/** Clips the segment from an ellipse's centre towards (tx, ty) to the ellipse boundary. */
export function ucClipEllipse(cx: number, cy: number, rx: number, ry: number, tx: number, ty: number): Point {
    const dx = tx - cx;
    const dy = ty - cy;
    const d = Math.hypot(dx, dy);
    if (!d) {
        return { x: cx, y: cy };
    }
    const ux = dx / d;
    const uy = dy / d;
    const t = 1 / Math.sqrt((ux * ux) / (rx * rx) + (uy * uy) / (ry * ry));
    return { x: cx + ux * t, y: cy + uy * t };
}

/** Measures the natural box sizes of every actor / use case / boundary title (no placement). */
export function measureUseCaseDefs(useCase: UseCaseDiagram | null | undefined): UseCaseRawDefs {
    const u = useCase ?? { actors: [], boundaries: [], useCases: [], relations: [] };
    return {
        actorDefs: u.actors.map((actor) => ({ id: actor.id, ...ucActorBox(actorDisplayName(actor)) })),
        ucDefs: u.useCases.map((node) => ({ id: node.id, ...ucUseCaseBox(useCaseDisplayName(node)), boundaryId: node.boundaryId })),
        boundaryTitleW: new Map(u.boundaries.map((boundary) => [boundary.id, ucBoundaryTitleWidth(boundaryDisplayName(boundary))]))
    };
}

/**
 * Places all shapes in raw (pre-normalization) world coordinates (§20.5.1; manual boundary
 * overrides v1.12 §21.5). `actorOv` / `ucOv` map element ids to manual override positions;
 * `boundaryOv` maps system boundary ids to manual boundary geometry (x / y, optional w / h).
 * A manual boundary floats at its override origin and leaves the automatic row; automatic
 * boundaries skip it and keep streaming. Member grid is anchored to the boundary origin
 * (manual or auto); the effective boundary size is `max(natural size, manual w / h, member hull
 * + padding)`. Empty boundaries are title-aware: `max(220, title width + 32)` × 84. The returned
 * records are freshly allocated. Pure & deterministic.
 */
export function layoutUseCaseRawBoxes(
    useCase: UseCaseDiagram | null | undefined,
    defs: UseCaseRawDefs,
    actorOv: Record<string, { x: number; y: number }>,
    ucOv: Record<string, { x: number; y: number }>,
    boundaryOv: Record<string, UseCaseBoundaryLayoutOverride> = {}
): UseCaseRawBoxes {
    const M = UC_GEOM;
    const u = useCase ?? { actors: [], boundaries: [], useCases: [], relations: [] };

    // ---- Actors: left column; manual override wins, auto stream skips overridden actors ----
    let actorColW = 0;
    for (const a of defs.actorDefs) {
        actorColW = Math.max(actorColW, a.w);
    }
    const actorBoxes: Record<string, Box> = {};
    let autoAy: number = M.MARGIN;
    for (const a of defs.actorDefs) {
        const ov = actorOv[a.id];
        if (ov) {
            actorBoxes[a.id] = { x: Math.round(ov.x), y: Math.round(ov.y), w: a.w, h: a.h };
        } else {
            actorBoxes[a.id] = { x: M.MARGIN, y: autoAy, w: a.w, h: a.h };
            autoAy += a.h + M.ACTOR_GAP;
        }
    }
    const contentStartX = M.MARGIN + (defs.actorDefs.length ? actorColW + M.ACTOR_COL_GAP : 0);

    // ---- Boundaries: one auto row to the right of the actors; manual boundaries float at their override ----
    const boundaryBoxes: Record<string, Box> = {};
    const ucBoxes: Record<string, Box> = {};
    let cursorX: number = contentStartX;
    const by0 = M.MARGIN;
    let maxBottom: number = M.MARGIN;
    for (const boundary of u.boundaries) {
        const members = defs.ucDefs.filter((def) => def.boundaryId === boundary.id);
        const n = members.length;
        const rawOv = boundaryOv[boundary.id];
        const ovB: UseCaseBoundaryLayoutOverride | null =
            rawOv && typeof rawOv === "object" && Number.isFinite(rawOv.x) && Number.isFinite(rawOv.y) ? rawOv : null;
        const manual = ovB !== null;
        const originX = manual && ovB ? Math.round(ovB.x) : cursorX;
        const originY = manual && ovB ? Math.round(ovB.y) : by0;
        const titleW = defs.boundaryTitleW.get(boundary.id) ?? M.BND_MIN_W;
        if (n === 0) {
            // v1.12 §21.5 / F: empty boundaries are title-aware — max(220, title width + 32) × 84;
            // manual w / h grow the frame: bw = max(220, titleW, ov.w), bh = max(84, ov.h).
            const bw0 = Math.max(M.BND_MIN_W, titleW, manual && ovB && ovB.w ? Math.round(ovB.w) : 0);
            const bh0 = Math.max(M.BND_MIN_H, manual && ovB && ovB.h ? Math.round(ovB.h) : 0);
            boundaryBoxes[boundary.id] = { x: originX, y: originY, w: bw0, h: bh0 };
            maxBottom = Math.max(maxBottom, originY + bh0);
            if (!manual) {
                cursorX += bw0 + M.BND_GAP;
            }
            continue;
        }
        const cols = n <= 1 ? 1 : 2;
        const colW = [0, 0];
        const rowH = M.USECASE_H + M.USECASE_GAP_Y;
        members.forEach((member, idx) => {
            const c = idx % cols;
            colW[c] = Math.max(colW[c], member.w);
        });
        const gridX = originX + M.BND_PAD;
        const gridY = originY + M.BND_TAB_H + M.BND_PAD_TOP;
        const colX: number[] = [];
        let acc = gridX;
        for (let c = 0; c < cols; c += 1) {
            colX[c] = acc;
            acc += colW[c] + M.USECASE_GAP_X;
        }
        members.forEach((member, idx) => {
            const c = idx % cols;
            const r = Math.floor(idx / cols);
            const ov = ucOv[member.id];
            if (ov) {
                ucBoxes[member.id] = { x: Math.round(ov.x), y: Math.round(ov.y), w: member.w, h: member.h };
            } else {
                ucBoxes[member.id] = { x: colX[c], y: gridY + r * rowH, w: member.w, h: member.h };
            }
        });
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        for (const member of members) {
            const box = ucBoxes[member.id];
            if (!box) {
                continue;
            }
            minX = Math.min(minX, box.x);
            minY = Math.min(minY, box.y);
            maxX = Math.max(maxX, box.x + box.w);
            maxY = Math.max(maxY, box.y + box.h);
        }
        const natW = Math.max(M.BND_MIN_W, maxX - minX + 2 * M.BND_PAD, titleW);
        const natH = Math.max(M.BND_MIN_H, maxY - minY + M.BND_TAB_H + M.BND_PAD_TOP + M.BND_PAD);
        if (manual && ovB) {
            // v1.12 §21.5: effective size = max(natural size, manual w / h, member hull + padding)
            const bw = Math.max(natW, ovB.w ? Math.round(ovB.w) : 0, Math.round(maxX - originX + M.BND_PAD));
            const bh = Math.max(natH, ovB.h ? Math.round(ovB.h) : 0, Math.round(maxY - originY + M.BND_PAD));
            boundaryBoxes[boundary.id] = { x: originX, y: originY, w: bw, h: bh };
            maxBottom = Math.max(maxBottom, originY + bh);
        } else {
            const bx = minX - M.BND_PAD;
            const by = minY - M.BND_TAB_H - M.BND_PAD_TOP;
            boundaryBoxes[boundary.id] = { x: bx, y: by, w: natW, h: natH };
            maxBottom = Math.max(maxBottom, by + natH);
            cursorX = bx + natW + M.BND_GAP;
        }
    }

    // ---- Unassigned use cases: below all boundaries (max 3 per row), or right of the actor column ----
    const unassigned = defs.ucDefs.filter((def) => !def.boundaryId);
    let unCursorX: number = contentStartX;
    let unY: number = u.boundaries.length ? maxBottom + M.UN_GAP : M.MARGIN;
    let inRow = 0;
    for (const member of unassigned) {
        const ov = ucOv[member.id];
        if (ov) {
            ucBoxes[member.id] = { x: Math.round(ov.x), y: Math.round(ov.y), w: member.w, h: member.h };
            continue;
        }
        if (inRow >= 3) {
            unCursorX = contentStartX;
            unY += M.USECASE_H + M.USECASE_GAP_Y;
            inRow = 0;
        }
        ucBoxes[member.id] = { x: unCursorX, y: unY, w: member.w, h: member.h };
        unCursorX += member.w + M.USECASE_GAP_X;
        inRow += 1;
    }
    return { actorBoxes, boundaryBoxes, ucBoxes };
}

/**
 * Computes the complete use case diagram geometry (boxes, boundary frames, edge segments,
 * label plates, page size and normalization shift). Pure and deterministic; preview and export
 * both consume this result (§20.8.3).
 */
export function computeUseCaseLayout(useCase: UseCaseDiagram | null | undefined, options: UseCaseLayoutOptions = {}): UseCaseLayoutInfo {
    const M = UC_GEOM;
    const u = useCase ?? { actors: [], boundaries: [], useCases: [], relations: [] };
    const layout = u.layout;
    const actorOv: Record<string, { x: number; y: number }> = { ...(layout?.actors ?? {}), ...(options.liveOverrides?.actors ?? {}) };
    const ucOv: Record<string, { x: number; y: number }> = { ...(layout?.useCases ?? {}), ...(options.liveOverrides?.useCases ?? {}) };
    const bndOv: Record<string, UseCaseBoundaryLayoutOverride> = { ...(layout?.boundaries ?? {}) };
    const live = options.live;
    if (live) {
        if (live.type === "actor") {
            actorOv[live.id] = { x: live.x, y: live.y };
        } else if (live.type === "usecase") {
            ucOv[live.id] = { x: live.x, y: live.y };
        } else {
            const base = bndOv[live.id];
            const next: UseCaseBoundaryLayoutOverride = { x: live.x, y: live.y };
            if (typeof live.w === "number" && Number.isFinite(live.w)) {
                next.w = live.w;
            } else if (base && typeof base.w === "number") {
                next.w = base.w;
            }
            if (typeof live.h === "number" && Number.isFinite(live.h)) {
                next.h = live.h;
            } else if (base && typeof base.h === "number") {
                next.h = base.h;
            }
            bndOv[live.id] = next;
        }
    }
    const defs = measureUseCaseDefs(u);
    const raw = layoutUseCaseRawBoxes(u, defs, actorOv, ucOv, bndOv);

    // ---- Page normalization: shift negative / overflowing raw coordinates inside the margin ----
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const acc = (box: Box | undefined): void => {
        if (!box) {
            return;
        }
        minX = Math.min(minX, box.x);
        minY = Math.min(minY, box.y);
        maxX = Math.max(maxX, box.x + box.w);
        maxY = Math.max(maxY, box.y + box.h);
    };
    Object.values(raw.actorBoxes).forEach(acc);
    Object.values(raw.boundaryBoxes).forEach(acc);
    Object.values(raw.ucBoxes).forEach(acc);
    if (!Number.isFinite(minX)) {
        minX = 0;
        minY = 0;
        maxX = 0;
        maxY = 0;
    }
    const dx = minX < M.MARGIN ? Math.round(M.MARGIN - minX) : 0;
    const dy = minY < M.MARGIN ? Math.round(M.MARGIN - minY) : 0;
    const shiftBox = (box: Box): Box => ({ x: box.x + dx, y: box.y + dy, w: box.w, h: box.h });
    const out: UseCaseLayoutInfo = {
        width: Math.max(M.MIN_PAGE_W, Math.ceil(maxX + dx + M.MARGIN)),
        height: Math.max(M.MIN_PAGE_H, Math.ceil(maxY + dy + M.MARGIN)),
        shift: { x: dx, y: dy },
        actorBoxes: {},
        boundaryBoxes: {},
        ucBoxes: {},
        edgeGeo: {}
    };
    for (const [id, box] of Object.entries(raw.actorBoxes)) {
        out.actorBoxes[id] = shiftBox(box);
    }
    for (const [id, box] of Object.entries(raw.boundaryBoxes)) {
        out.boundaryBoxes[id] = shiftBox(box);
    }
    for (const [id, box] of Object.entries(raw.ucBoxes)) {
        out.ucBoxes[id] = shiftBox(box);
    }

    // ---- Relations: straight centre-to-centre lines clipped to the shape boundary + midpoint labels ----
    for (const relation of u.relations) {
        const fk = useCaseNodeKind(u, relation.fromId);
        const tk = useCaseNodeKind(u, relation.toId);
        if (!fk || !tk) {
            continue;
        }
        const fb = fk === "actor" ? out.actorBoxes[relation.fromId] : out.ucBoxes[relation.fromId];
        const tb = tk === "actor" ? out.actorBoxes[relation.toId] : out.ucBoxes[relation.toId];
        if (!fb || !tb) {
            continue;
        }
        const fc = { x: fb.x + fb.w / 2, y: fb.y + fb.h / 2 };
        const tc = { x: tb.x + tb.w / 2, y: tb.y + tb.h / 2 };
        const start =
            fk === "actor"
                ? ucClipRect(fc.x, fc.y, fb.w, fb.h, tc.x, tc.y)
                : ucClipEllipse(fc.x, fc.y, fb.w / 2, fb.h / 2, tc.x, tc.y);
        const end =
            tk === "actor"
                ? ucClipRect(tc.x, tc.y, tb.w, tb.h, fc.x, fc.y)
                : ucClipEllipse(tc.x, tc.y, tb.w / 2, tb.h / 2, fc.x, fc.y);
        const text = useCaseRelationLabelText(relation);
        const mid = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
        let label: UseCaseLabelBox | null = null;
        if (text) {
            const w = Math.ceil(estTextWidth(text, M.LABEL_FS)) + M.LABEL_PAD_X;
            const h = M.LABEL_H;
            label = { text, x: mid.x - w / 2, y: mid.y - h / 2, w, h };
        }
        out.edgeGeo[relation.id] = { kind: relation.kind, pts: [start, end], label };
    }
    return out;
}

/**
 * Natural (auto-fit) size of a system boundary — the resize lower bound (spec v1.12 §21.3.3 /
 * §21.5 / §21.3.5, Demo v15 `ucBoundaryNaturalSize`). Uses the same formula as the automatic
 * boundary box: members hull + padding + title band, width >= max(220, title width + 32);
 * empty boundary = max(220, title width + 32) × 84. Member boxes are read from the computed
 * layout (page coordinates; the hull is translation invariant).
 */
export function ucBoundaryNaturalSize(
    useCase: UseCaseDiagram | null | undefined,
    layout: UseCaseLayoutInfo,
    boundaryId: string
): { w: number; h: number } {
    const M = UC_GEOM;
    const boundary = useCase?.boundaries.find((candidate) => candidate.id === boundaryId);
    if (!useCase || !boundary) {
        return { w: M.BND_MIN_W, h: M.BND_MIN_H };
    }
    const titleW = ucBoundaryTitleWidth(boundaryDisplayName(boundary));
    const members = useCase.useCases.filter((node) => node.boundaryId === boundaryId);
    if (members.length === 0) {
        return { w: Math.max(M.BND_MIN_W, titleW), h: M.BND_MIN_H };
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const member of members) {
        const box = layout.ucBoxes[member.id];
        if (!box) {
            continue;
        }
        minX = Math.min(minX, box.x);
        minY = Math.min(minY, box.y);
        maxX = Math.max(maxX, box.x + box.w);
        maxY = Math.max(maxY, box.y + box.h);
    }
    if (!Number.isFinite(minX)) {
        return { w: Math.max(M.BND_MIN_W, titleW), h: M.BND_MIN_H };
    }
    return {
        w: Math.max(M.BND_MIN_W, maxX - minX + 2 * M.BND_PAD, titleW),
        h: Math.max(M.BND_MIN_H, maxY - minY + M.BND_TAB_H + M.BND_PAD_TOP + M.BND_PAD)
    };
}
