/**
 * 0.15.0 §28.5 (spec v1.20) marquee-selection pure helpers — no DOM, no Svelte, no store.
 *
 * Shared by the class / use case / sequence canvases (B2/B3 wiring lives in the components):
 * - leaf elements (classifier, note, actor, use case, participant header, message polyline /
 *   label plate, note) are hit by INTERSECTION with the marquee rectangle;
 * - container frames (package / system boundary) are selected only when FULLY CONTAINED
 *   (handled by `rectContains`), so brushing past a large boundary does not drag its members;
 * - relations never take part (same rule as the 0.10.0 multi-select model);
 * - `applyMarquee` turns the hit list into the existing multi-selection state
 *   (`{ selection, multi }`, ≥ 2 items, last = primary selection; additive = Shift + blank drag).
 */

import type { Box, ClassLayout } from "@/model/drawio/classLayout";
import type { SeqMessageGeo, SequenceLayout } from "@/model/drawio/sequenceLayout";
import type { UseCaseLayoutInfo } from "@/model/drawio/useCaseLayout";
import type { Model, SequenceDiagram, UseCaseDiagram } from "@/model/uml/types";
import { sameSelectionItem, type ClassMultiItem, type SeqMultiItem, type SelectionLike, type UcMultiItem } from "./multiSelection";

/** Boundary tolerance for `rectContains` / endpoint containment (view px). */
export const MARQUEE_EPSILON = 0.001;

/** Axis-aligned rectangle normalised from two drag corners (x / y = top-left, w / h ≥ 0). */
export function normalizeRect(x1: number, y1: number, x2: number, y2: number): Box {
    return {
        x: Math.min(x1, x2),
        y: Math.min(y1, y2),
        w: Math.abs(x2 - x1),
        h: Math.abs(y2 - y1)
    };
}

/** Open-interval intersection: rectangles that only touch at an edge / corner do not intersect. */
export function rectsIntersect(a: Box, b: Box): boolean {
    return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

/** True when `inner` lies completely inside `outer` (boundary touching allowed within 0.001 px). */
export function rectContains(outer: Box, inner: Box): boolean {
    return (
        inner.x >= outer.x - MARQUEE_EPSILON &&
        inner.y >= outer.y - MARQUEE_EPSILON &&
        inner.x + inner.w <= outer.x + outer.w + MARQUEE_EPSILON &&
        inner.y + inner.h <= outer.y + outer.h + MARQUEE_EPSILON
    );
}

/** Whether point (x, y) lies inside the rectangle (closed, with the 0.001 px tolerance). */
function pointInRect(rect: Box, x: number, y: number): boolean {
    return (
        x >= rect.x - MARQUEE_EPSILON &&
        x <= rect.x + rect.w + MARQUEE_EPSILON &&
        y >= rect.y - MARQUEE_EPSILON &&
        y <= rect.y + rect.h + MARQUEE_EPSILON
    );
}

/**
 * Whether one polyline segment (p → q) is hit by the rectangle: the segment is treated as a
 * thin box (`0.5` px in its flat direction) and tested with the open-interval intersection, as
 * in Demo v23. Horizontal / vertical segments are the only ones the sequence layout produces.
 */
function segmentIntersectsRect(rect: Box, p: { x: number; y: number }, q: { x: number; y: number }): boolean {
    const seg: Box = {
        x: Math.min(p.x, q.x),
        y: Math.min(p.y, q.y),
        w: Math.abs(q.x - p.x) || 0.5,
        h: Math.abs(q.y - p.y) || 0.5
    };
    return rectsIntersect(rect, seg);
}

/** Class diagram: packages (fully contained, model order) → classifiers (intersect) → notes (intersect). */
export function classMarqueeItems(model: Model, layout: Pick<ClassLayout, "boxes" | "pkgBoxes" | "noteBoxes">, rect: Box): ClassMultiItem[] {
    const out: ClassMultiItem[] = [];
    for (const pkg of model.packages) {
        const box = layout.pkgBoxes[pkg.id];
        if (box && rectContains(rect, box)) {
            out.push({ type: "package", id: pkg.id });
        }
    }
    for (const classifier of model.classifiers) {
        const box = layout.boxes[classifier.id];
        if (box && rectsIntersect(rect, box)) {
            out.push({ type: "classifier", id: classifier.id });
        }
    }
    for (const note of model.notes ?? []) {
        const box = layout.noteBoxes[note.id];
        if (box && rectsIntersect(rect, box)) {
            out.push({ type: "note", id: note.id });
        }
    }
    return out;
}

/** Use case diagram: boundaries (fully contained) → actors (intersect) → use cases (intersect). */
export function ucMarqueeItems(
    useCase: UseCaseDiagram | null | undefined,
    layout: Pick<UseCaseLayoutInfo, "actorBoxes" | "boundaryBoxes" | "ucBoxes">,
    rect: Box
): UcMultiItem[] {
    if (!useCase) {
        return [];
    }
    const out: UcMultiItem[] = [];
    for (const boundary of useCase.boundaries ?? []) {
        const box = layout.boundaryBoxes[boundary.id];
        if (box && rectContains(rect, box)) {
            out.push({ type: "boundary", id: boundary.id });
        }
    }
    for (const actor of useCase.actors ?? []) {
        const box = layout.actorBoxes[actor.id];
        if (box && rectsIntersect(rect, box)) {
            out.push({ type: "actor", id: actor.id });
        }
    }
    for (const node of useCase.useCases ?? []) {
        const box = layout.ucBoxes[node.id];
        if (box && rectsIntersect(rect, box)) {
            out.push({ type: "usecase", id: node.id });
        }
    }
    return out;
}

/** Whether a message (polyline + label plate) is hit by the marquee rectangle. */
function seqMessageHit(geo: SeqMessageGeo, rect: Box): boolean {
    const pts = geo.pts;
    for (const point of pts) {
        if (pointInRect(rect, point.x, point.y)) {
            return true;
        }
    }
    for (let i = 0; i < pts.length - 1; i += 1) {
        if (segmentIntersectsRect(rect, pts[i], pts[i + 1])) {
            return true;
        }
    }
    return rectsIntersect(rect, geo.label);
}

/** Sequence diagram: participants (header box intersects) → messages (polyline / endpoint / label) → notes (intersect). */
export function seqMarqueeItems(
    diagram: SequenceDiagram | null | undefined,
    layout: Pick<SequenceLayout, "headerBoxes" | "messageGeo" | "noteGeo"> | null | undefined,
    rect: Box
): SeqMultiItem[] {
    if (!diagram || !layout) {
        return [];
    }
    const out: SeqMultiItem[] = [];
    for (const participant of diagram.participants) {
        const box = layout.headerBoxes[participant.id];
        if (box && rectsIntersect(rect, box)) {
            out.push({ type: "seqParticipant", id: participant.id });
        }
    }
    for (const message of diagram.messages) {
        const geo = layout.messageGeo[message.id];
        if (geo && seqMessageHit(geo, rect)) {
            out.push({ type: "seqMessage", id: message.id });
        }
    }
    for (const note of diagram.notes ?? []) {
        const geo = layout.noteGeo[note.id];
        if (geo && rectsIntersect(rect, geo)) {
            out.push({ type: "seqNote", id: note.id });
        }
    }
    return out;
}

/**
 * Turns marquee hits into the multi-selection state shared with Shift-click selection:
 * - no hits → `{ selection: null, multi: null }` (caller clears the selection);
 * - 1 item → plain single selection (`multi: null`);
 * - ≥ 2 items → `multi` in hit order (base order first when additive), last item = primary selection;
 * - additive (Shift + blank drag): hits are merged into `base`, de-duplicated by type + id,
 *   keeping the base order first and appending new hits in hit order.
 */
export function applyMarquee<T extends SelectionLike>(
    base: readonly T[] | null | undefined,
    hits: readonly T[],
    additive: boolean
): { selection: T | null; multi: T[] | null } {
    const list: T[] = additive ? (base ?? []).slice() : [];
    for (const hit of hits) {
        if (!list.some((entry) => sameSelectionItem(entry, hit))) {
            list.push(hit);
        }
    }
    if (list.length === 0) {
        return { selection: null, multi: null };
    }
    if (list.length === 1) {
        return { selection: list[0], multi: null };
    }
    return { selection: list[list.length - 1], multi: list };
}
