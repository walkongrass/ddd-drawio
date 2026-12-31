/**
 * Sequence diagram layout (product spec v1.17 §25.4, 0.12.0).
 *
 * Single deterministic geometry source shared by preview (SVG) and .drawio export
 * (`computeSequenceLayout`). Text widths use `estTextWidth`; notes reuse NOTE_GEOM / noteMetrics
 * from the class layout. Pure function of the diagram + model (display names follow references).
 */

import {
    seqMessageLabelText,
    seqParticipantDisplayName,
    type SeqMessageKind
} from "@/model/uml/sequence";
import type { Model, SeqMessage, SeqNote, SeqParticipant, SequenceDiagram } from "@/model/uml/types";
import { NOTE_GEOM, noteMetrics } from "./classLayout";
import { estTextWidth } from "./textMetrics";

export const SEQ_GEOM = {
    MARGIN: 28,
    HEADER_H: 36,
    HEADER_MIN_W: 120,
    HEADER_PAD_X: 24,
    HEADER_FS: 12,
    COL_GAP: 28,
    ROW_PITCH: 44,
    ROW_TOP_GAP: 28,
    ACT_W: 10,
    ACT_MIN_H: 16,
    SELF_W: 36,
    SELF_H: 18,
    LABEL_FS: 11,
    LABEL_H: 16,
    LIFELINE_TAIL: 24,
    MIN_PAGE_W: 380,
    MIN_PAGE_H: 240
} as const;

/** Reserved width used for column-gap widening and self-call label reserve (§25.4.2 / AC-436). */
export const SEQ_RESERVE_FS = 12;
export const SEQ_LABEL_MIN_W = 24;
export const SEQ_LABEL_PAD = 16;
export const SEQ_RESERVE_PAD = 24;
export const SEQ_RESERVE_SPAN_PAD = 32;
export const SEQ_NOTE_TOP_GAP = 16;
export const SEQ_NOTE_GAP = 12;
export const SEQ_NOTE_OFFSET_Y = 14;
export const SEQ_NOTE_BAND_TAIL = 4;

export interface SeqHeaderBox {
    x: number;
    y: number;
    w: number;
    h: number;
    cx: number;
}

export interface SeqPoint {
    x: number;
    y: number;
}

export interface SeqMessageGeo {
    pts: SeqPoint[];
    label: { text: string; x: number; y: number; w: number; h: number };
}

export interface SeqActivation {
    id: string;
    opener: string;
    participantId: string;
    startY: number;
    endY: number;
    /** True for self-call activations (single row). */
    self: boolean;
}

export interface SeqNoteGeo {
    lines: string[];
    x: number;
    y: number;
    w: number;
    h: number;
}

export interface SeqActivationBox extends SeqActivation {
    x: number;
    y: number;
    w: number;
    h: number;
}

export interface SequenceLayout {
    width: number;
    height: number;
    /** Content bottom: the default lifeline end (messages.length > 0 ? lastRowY + LIFELINE_TAIL : …). */
    lifelineBottom: number;
    /**
     * 0.15.0 (spec v1.20 §28.2 / AC-525): effective lifeline end per participant id =
     * `lifelineBottom + (participant.lifelineExt ?? 0)`; one entry per participant (absent = lifelineBottom).
     */
    lifelineEnd: Record<string, number>;
    headerY: number;
    headerBottom: number;
    /** Participant centre x in participant order. */
    lifelineX: number[];
    headerBoxes: Record<string, SeqHeaderBox>;
    activations: SeqActivationBox[];
    /** (kept in sync with `activations`, used for message endpoint snapping) */
    messageGeo: Record<string, SeqMessageGeo>;
    noteGeo: Record<string, SeqNoteGeo>;
    rowY: Map<string, number>;
}

/** Header box width: max(120, ceil(estTextWidth(displayName, 12)) + 2 × HEADER_PAD_X). */
export function seqHeaderWidth(displayName: string): number {
    return Math.max(
        SEQ_GEOM.HEADER_MIN_W,
        Math.ceil(estTextWidth(displayName, SEQ_GEOM.HEADER_FS)) + 2 * SEQ_GEOM.HEADER_PAD_X
    );
}

/** Message label plate width: max(24, ceil(estTextWidth(label, 11)) + 16). */
export function seqLabelWidth(label: string): number {
    return Math.max(SEQ_LABEL_MIN_W, Math.ceil(estTextWidth(label, SEQ_GEOM.LABEL_FS)) + SEQ_LABEL_PAD);
}

/** Column-gap reserve width: max(24, ceil(estTextWidth(label, 12)) + 24). */
export function seqReserveWidth(label: string): number {
    return Math.max(SEQ_LABEL_MIN_W, Math.ceil(estTextWidth(label, SEQ_RESERVE_FS)) + SEQ_RESERVE_PAD);
}

/** Participant lookup across a diagram (id → participant); dangling ids are simply absent. */
function participantIndex(diagram: SequenceDiagram): Map<string, number> {
    const index = new Map<string, number>();
    diagram.participants.forEach((participant, i) => index.set(participant.id, i));
    return index;
}

/**
 * Activation stack derivation (§25.4.4 / AC-440 D1–D4).
 * - D1 sync / async non-self: push on the target stack.
 * - D2 self-call: single-row activation, startY = rowY, endY = rowY + 18, not pushed.
 * - D3 reply: pop the topmost activation on the sender's stack opened by the receiver
 *   (opener.fromId === toId); when none matches the reply is ignored.
 * - D4 still-open activations end at the last row's y.
 */
export function deriveActivations(
    diagram: Pick<SequenceDiagram, "participants" | "messages">,
    rowY: Map<string, number>
): SeqActivation[] {
    const participantIds = new Set(diagram.participants.map((participant) => participant.id));
    const messages = diagram.messages.filter((message) => rowY.has(message.id));
    const lastY = messages.length > 0 ? rowY.get(messages[messages.length - 1].id)! : 0;
    const stackByParticipant = new Map<string, Array<SeqActivation & { openerFromId: string }>>();
    for (const participant of diagram.participants) {
        stackByParticipant.set(participant.id, []);
    }
    const result: Array<SeqActivation & { openerFromId: string }> = [];
    for (const message of messages) {
        const y = rowY.get(message.id)!;
        if (message.kind === "reply") {
            const stack = stackByParticipant.get(message.fromId);
            if (!stack) {
                continue;
            }
            let found = -1;
            for (let i = stack.length - 1; i >= 0; i -= 1) {
                if (stack[i].openerFromId === message.toId) {
                    found = i;
                    break;
                }
            }
            if (found >= 0) {
                const [popped] = stack.splice(found, 1);
                popped.endY = y;
            }
            continue;
        }
        // sync / async
        if (!participantIds.has(message.fromId) || !participantIds.has(message.toId)) {
            continue;
        }
        if (message.fromId === message.toId) {
            result.push({
                id: `seq-act-${message.id}`,
                opener: message.id,
                participantId: message.fromId,
                startY: y,
                endY: y + SEQ_GEOM.SELF_H,
                self: true,
                openerFromId: message.fromId
            });
            continue;
        }
        const stack = stackByParticipant.get(message.toId);
        if (stack) {
            const record = {
                id: `seq-act-${message.id}`,
                opener: message.id,
                participantId: message.toId,
                startY: y,
                endY: lastY,
                self: false,
                openerFromId: message.fromId
            };
            stack.push(record);
            result.push(record);
        }
    }
    return result.map((entry) => ({
        id: entry.id,
        opener: entry.opener,
        participantId: entry.participantId,
        startY: entry.startY,
        endY: entry.endY,
        self: entry.self
    }));
}

/**
 * Full sequence layout (§25.4 C1–C6). Deterministic pure function: the same diagram + model
 * always yields deep-equal output. Dangling message endpoints are skipped defensively.
 */
export function computeSequenceLayout(diagram: SequenceDiagram, model: Pick<Model, "classifiers" | "useCase"> | null | undefined): SequenceLayout {
    const participants = diagram.participants;
    const messages = diagram.messages;
    const notes = diagram.notes ?? [];
    const n = participants.length;
    const index = participantIndex(diagram);

    // ---- Columns (§25.4.2) ----
    const displayName = (participant: SeqParticipant): string => seqParticipantDisplayName(model, participant);
    const headerW = participants.map((participant) => seqHeaderWidth(displayName(participant)));
    const gap: number[] = [];
    for (let i = 0; i < n - 1; i += 1) {
        gap[i] = headerW[i] / 2 + headerW[i + 1] / 2 + SEQ_GEOM.COL_GAP;
    }
    const labelW = new Map<string, number>();
    const reserveW = new Map<string, number>();
    const labelText = new Map<string, string>();
    for (const message of messages) {
        const text = seqMessageLabelText(message);
        const lw = seqLabelWidth(text);
        const rw = seqReserveWidth(text);
        labelText.set(message.id, text);
        labelW.set(message.id, lw);
        reserveW.set(message.id, rw);
        if (message.fromId === message.toId) {
            continue;
        }
        const i = index.get(message.fromId);
        const j = index.get(message.toId);
        if (i === undefined || j === undefined) {
            continue;
        }
        const a = Math.min(i, j);
        const b = Math.max(i, j);
        let span = 0;
        for (let k = a; k < b; k += 1) {
            span += gap[k];
        }
        const need = rw + SEQ_RESERVE_SPAN_PAD;
        if (span < need && b > a) {
            const add = (need - span) / (b - a);
            for (let k = a; k < b; k += 1) {
                gap[k] += add;
            }
        }
    }
    const center: number[] = [];
    if (n > 0) {
        center[0] = SEQ_GEOM.MARGIN + headerW[0] / 2;
        for (let i = 1; i < n; i += 1) {
            center[i] = center[i - 1] + gap[i - 1];
        }
    }

    const headerY = SEQ_GEOM.MARGIN;
    const headerBottom = headerY + SEQ_GEOM.HEADER_H;
    const headerBoxes: Record<string, SeqHeaderBox> = {};
    participants.forEach((participant, i) => {
        headerBoxes[participant.id] = {
            x: center[i] - headerW[i] / 2,
            y: headerY,
            w: headerW[i],
            h: SEQ_GEOM.HEADER_H,
            cx: center[i]
        };
    });

    let right = n > 0 ? Math.max(...participants.map((_, i) => center[i] + headerW[i] / 2)) : SEQ_GEOM.MARGIN;

    // ---- Notes: metrics first (§25.4.5) ----
    const noteGeo: Record<string, SeqNoteGeo> = {};
    for (const note of notes as SeqNote[]) {
        const metrics = noteMetrics(note.text ?? "");
        noteGeo[note.id] = {
            lines: metrics.lines,
            x: SEQ_GEOM.MARGIN,
            y: 0,
            w: Math.min(NOTE_GEOM.MAX_W, Math.max(NOTE_GEOM.MIN_W, metrics.w)),
            h: metrics.h
        };
    }

    // ---- Rows & note bands (§25.4.3) ----
    let cursor = headerBottom;
    const topAnchorX = n > 0 ? center[0] - headerW[0] / 2 : SEQ_GEOM.MARGIN;
    const topNotes = notes.filter((note) => note.messageId === null || note.messageId === undefined);
    if (topNotes.length > 0) {
        cursor += SEQ_NOTE_TOP_GAP;
        for (const note of topNotes) {
            const geo = noteGeo[note.id];
            geo.x = topAnchorX;
            geo.y = cursor;
            right = Math.max(right, geo.x + geo.w);
            cursor += geo.h + SEQ_NOTE_GAP;
        }
        // topEnd = last note y + h + 12 — cursor already is topEnd; first message y = max(92, topEnd + 12).
        cursor += SEQ_NOTE_GAP;
    }
    const byAnchor = new Map<string, SeqNote[]>();
    for (const note of notes) {
        if (note.messageId !== null && note.messageId !== undefined) {
            const list = byAnchor.get(note.messageId);
            if (list) {
                list.push(note);
            } else {
                byAnchor.set(note.messageId, [note]);
            }
        }
    }
    let rowCursor = Math.max(headerBottom + SEQ_GEOM.ROW_TOP_GAP, topNotes.length > 0 ? cursor : 0);
    const rowY = new Map<string, number>();
    for (const message of messages) {
        rowY.set(message.id, rowCursor);
        const anchored = byAnchor.get(message.id) ?? [];
        if (anchored.length > 0) {
            const sourceIdx = index.get(message.fromId);
            const anchorX = sourceIdx !== undefined ? center[sourceIdx] : SEQ_GEOM.MARGIN;
            let noteY = rowCursor + SEQ_NOTE_OFFSET_Y;
            for (const note of anchored) {
                const geo = noteGeo[note.id];
                geo.x = anchorX;
                geo.y = noteY;
                right = Math.max(right, geo.x + geo.w);
                noteY += geo.h + SEQ_NOTE_GAP;
            }
            rowCursor = noteY + SEQ_NOTE_BAND_TAIL;
        } else {
            rowCursor += SEQ_GEOM.ROW_PITCH;
        }
    }
    const lastRowY = messages.length > 0 ? rowY.get(messages[messages.length - 1].id)! : 0;
    const topEnd = topNotes.length > 0 ? cursor - SEQ_NOTE_GAP : headerBottom;
    const lifelineBottom =
        messages.length > 0 ? lastRowY + SEQ_GEOM.LIFELINE_TAIL : Math.max(headerBottom + 60, topEnd + 24);

    // ---- Activations & message geometry (§25.4.4 / §25.4.1) ----
    const rawActivations = deriveActivations(diagram, rowY);
    const half = SEQ_GEOM.ACT_W / 2;
    const actByOpener = new Map<string, SeqActivationBox>();
    for (const act of rawActivations) {
        const idx = index.get(act.participantId);
        const cx = idx !== undefined ? center[idx] : SEQ_GEOM.MARGIN;
        actByOpener.set(act.id, {
            ...act,
            x: cx - half,
            y: act.startY,
            w: SEQ_GEOM.ACT_W,
            h: Math.max(SEQ_GEOM.ACT_MIN_H, act.endY - act.startY)
        });
    }
    const activations = [...actByOpener.values()];
    const covers = (participantId: string, y: number): boolean =>
        activations.some((act) => act.participantId === participantId && act.startY <= y && y <= act.endY);

    const messageGeo: Record<string, SeqMessageGeo> = {};
    for (const message of messages) {
        const ry = rowY.get(message.id)!;
        const i = index.get(message.fromId);
        const j = index.get(message.toId);
        if (i === undefined || j === undefined) {
            continue;
        }
        const lw = labelW.get(message.id) ?? SEQ_LABEL_MIN_W;
        const rw = reserveW.get(message.id) ?? SEQ_LABEL_MIN_W;
        const text = labelText.get(message.id) ?? "";
        let pts: SeqPoint[];
        let label: SeqMessageGeo["label"];
        if (message.fromId === message.toId) {
            const startX = center[i] + half;
            pts = [
                { x: startX, y: ry },
                { x: startX + SEQ_GEOM.SELF_W, y: ry },
                { x: startX + SEQ_GEOM.SELF_W, y: ry + SEQ_GEOM.SELF_H },
                { x: startX, y: ry + SEQ_GEOM.SELF_H }
            ];
            label = { text, x: startX + SEQ_GEOM.SELF_W + 12, y: ry - SEQ_GEOM.LABEL_H, w: lw, h: SEQ_GEOM.LABEL_H };
            right = Math.max(right, center[i] + SEQ_GEOM.SELF_W + 12 + rw);
        } else {
            const startX = center[i] + (covers(message.fromId, ry) ? half : 0);
            const endX = center[j] - (covers(message.toId, ry) ? half : 0);
            pts = [
                { x: startX, y: ry },
                { x: endX, y: ry }
            ];
            label = { text, x: (startX + endX) / 2 - lw / 2, y: ry - SEQ_GEOM.LABEL_H, w: lw, h: SEQ_GEOM.LABEL_H };
        }
        messageGeo[message.id] = { pts, label };
        right = Math.max(right, label.x + label.w);
    }

    const width = Math.max(SEQ_GEOM.MIN_PAGE_W, Math.ceil(right + SEQ_GEOM.MARGIN));
    // 0.15.0 §28.2 / AC-525: each participant's lifeline end = content bottom + its own extension;
    // the page height follows the largest end. Without any extension this is the old formula
    // (max over participants of lifelineBottom + MARGIN = lifelineBottom + MARGIN).
    const lifelineEnd: Record<string, number> = {};
    let maxLifelineEnd = lifelineBottom;
    for (const participant of participants) {
        const end = lifelineBottom + (participant.lifelineExt ?? 0);
        lifelineEnd[participant.id] = end;
        maxLifelineEnd = Math.max(maxLifelineEnd, end);
    }
    const height = Math.max(SEQ_GEOM.MIN_PAGE_H, Math.ceil(maxLifelineEnd + SEQ_GEOM.MARGIN));

    return {
        width,
        height,
        lifelineBottom,
        lifelineEnd,
        headerY,
        headerBottom,
        lifelineX: center,
        headerBoxes,
        activations,
        messageGeo,
        noteGeo,
        rowY
    };
}

// ---- 0.13.0 hit-test helpers (spec v1.18 §26.3–§26.4, AC-483 / AC-487 / AC-492 / AC-493) ----
// Pure functions over an existing SequenceLayout — the geometry itself is untouched
// (`computeSequenceLayout` stays the single source shared by preview and export).

/** Extra vertical tolerance below the lifeline end for drop hit-tests (AC-487: Y ∈ [headerY, lifelineBottom + 16]). */
export const SEQ_DROP_BOTTOM_PAD = 16;

/**
 * Column index at view X, partitioned by the midpoints between adjacent lifeline centres
 * (AC-487 / AC-492). The outer edges mirror the adjacent half-interval; with a single
 * participant the column is bounded by that participant's header box. Returns null when X is
 * outside every column interval (or the layout has no lifelines).
 * `mode: "nearest"` (AC-492 participant header reorder, Demo v21) always returns the nearest
 * column — no outer bound; use `"bounded"` (default) for the link-drop hit-test (AC-487).
 */
export function seqParticipantIndexAtX(
    layout: Pick<SequenceLayout, "lifelineX" | "headerBoxes"> | null | undefined,
    x: number,
    mode: "bounded" | "nearest" = "bounded"
): number | null {
    if (!layout || !Number.isFinite(x)) {
        return null;
    }
    const xs = layout.lifelineX;
    const n = xs.length;
    if (n === 0) {
        return null;
    }
    const nearest = (): number => {
        let best = 0;
        let bestDist = Infinity;
        for (let i = 0; i < n; i += 1) {
            const d = Math.abs(xs[i] - x);
            if (d < bestDist) {
                bestDist = d;
                best = i;
            }
        }
        return best;
    };
    if (mode === "nearest") {
        return nearest();
    }
    if (n === 1) {
        const box = Object.values(layout.headerBoxes)[0];
        if (!box) {
            return null;
        }
        return x >= box.x && x <= box.x + box.w ? 0 : null;
    }
    // Midpoints between adjacent centres.
    const mid: number[] = [];
    for (let i = 0; i < n - 1; i += 1) {
        mid[i] = (xs[i] + xs[i + 1]) / 2;
    }
    const leftEdge = xs[0] - (mid[0] - xs[0]);
    const rightEdge = xs[n - 1] + (xs[n - 1] - mid[n - 2]);
    if (x < leftEdge || x > rightEdge) {
        return null;
    }
    for (let i = 0; i < n - 1; i += 1) {
        if (x <= mid[i]) {
            return i;
        }
    }
    return n - 1;
}

/**
 * Drop target for a link drag (AC-487): X inside a column interval (see `seqParticipantIndexAtX`)
 * AND Y inside `[headerY, lifelineBottom + SEQ_DROP_BOTTOM_PAD]` (no extension data), or — when
 * the layout carries `lifelineEnd` (D4 lifelineExt, #173 ①) — up to the greatest extended end
 * + PAD, so the hit test matches the visually extended lifelines. Out of bounds → null → the drag
 * is cancelled (no draft, no undo step, toast `seqDropLinkHint`).
 */
export function seqParticipantIndexAtPoint(
    layout: Pick<SequenceLayout, "lifelineX" | "headerBoxes" | "headerY" | "lifelineBottom" | "lifelineEnd"> | null | undefined,
    point: { x: number; y: number } | null | undefined
): number | null {
    if (!layout || !point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
        return null;
    }
    // #173 ①: the extension zone belongs to the extended column — the column-level bound is
    // checked below against that column's own lifelineEnd; the cheap global bound only guards
    // the no-extension case.
    const ends = layout.lifelineEnd;
    const maxEnd = ends ? Math.max(layout.lifelineBottom, ...Object.values(ends)) : layout.lifelineBottom;
    if (point.y < layout.headerY || point.y > maxEnd + SEQ_DROP_BOTTOM_PAD) {
        return null;
    }
    const index = seqParticipantIndexAtX(layout, point.x);
    if (index === null || !ends) {
        return index;
    }
    // Column-scoped bound: a non-extended column still ends at lifelineBottom (+PAD).
    const pid = layout.headerBoxes && layout.lifelineX
        ? Object.keys(layout.headerBoxes)[index]
        : undefined;
    if (!pid) {
        return index;
    }
    const colEnd = ends[pid] ?? layout.lifelineBottom;
    if (point.y > colEnd + SEQ_DROP_BOTTOM_PAD) {
        return null;
    }
    return index;
}

/**
 * Insertion index for a draft message dropped at view Y (AC-483): index of the first message
 * whose `rowY > dropY`, else the end (`rowY.size`). Iterates `layout.rowY` in message order.
 */
export function seqInsertIndexAtY(layout: Pick<SequenceLayout, "rowY"> | null | undefined, dropY: number): number {
    if (!layout || !Number.isFinite(dropY)) {
        return 0;
    }
    let index = 0;
    for (const y of layout.rowY.values()) {
        if (y > dropY) {
            return index;
        }
        index += 1;
    }
    return index;
}

/**
 * Target row index while dragging an existing message to `dropY` (AC-493): counts the other
 * messages whose `rowY < dropY` (the dragged message itself is excluded), clamped to
 * `[0, rowY.size - 1]` — i.e. the absolute final index passed to `moveSeqMessageTo`.
 */
export function seqReorderIndexByY(layout: Pick<SequenceLayout, "rowY"> | null | undefined, dropY: number, draggedId: string | null | undefined): number {
    if (!layout || !Number.isFinite(dropY)) {
        return 0;
    }
    const total = layout.rowY.size;
    if (total === 0) {
        return 0;
    }
    let j = 0;
    for (const [id, y] of layout.rowY.entries()) {
        if (id === draggedId) {
            continue;
        }
        if (y < dropY) {
            j += 1;
        }
    }
    return Math.max(0, Math.min(total - 1, j));
}
