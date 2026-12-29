/**
 * Sequence diagram domain rules (product spec v1.17 §25.3, 0.12.0).
 *
 * Pure data helpers shared by normalize / operations / layout / export / UI: constants,
 * normalization, content checks, counts and the display-name rules (including the one-way
 * references to class-diagram classifiers / use case diagram use cases, §25.6).
 */

import { classifierDisplayName } from "./validate";
import { useCaseDisplayName } from "./useCase";
import { normalizeNoteText } from "./noteText";
import {
    isSeqMessageKind,
    type Model,
    type SeqMessage,
    type SeqNote,
    type SeqParticipant,
    type SequenceDiagram
} from "./types";

export { SEQ_MESSAGE_KINDS, isSeqMessageKind } from "./types";
export type { SeqMessageKind, SeqParticipantRef } from "./types";

/** Maximum diagram / participant name length (code points), §25.3.1. */
export const SEQ_NAME_MAX = 40;
/** Maximum message label length (code points). */
export const SEQ_MESSAGE_LABEL_MAX = 60;
/** Maximum note text length (code points; same as LIMITS.noteText). */
export const SEQ_NOTE_MAX = 200;
/** Maximum lifeline extension in px (spec v1.20 §28.2 / AC-524): relative to the content bottom. */
export const SEQ_LIFELINE_EXT_MAX = 4000;

/**
 * Normalizes a participant's lifeline extension (spec v1.20 §28.2 / AC-524): a finite number is
 * rounded and clamped to [0, 4000]; the result 0 (explicit 0, negative, non-finite, non-number)
 * means "content bottom" and is returned as `undefined` so the key is never serialized.
 */
export function normalizeSeqLifelineExt(value: unknown): number | undefined {
    if (typeof value !== "number" || !Number.isFinite(value)) {
        return undefined;
    }
    const ext = Math.min(SEQ_LIFELINE_EXT_MAX, Math.max(0, Math.round(value)));
    return ext > 0 ? ext : undefined;
}

function isObject(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function asString(value: unknown): string {
    if (typeof value === "string") {
        return value;
    }
    return value === null || value === undefined ? "" : String(value);
}

function sliceCodePoints(value: string, max: number): string {
    const chars = Array.from(value);
    return chars.length > max ? chars.slice(0, max).join("") : value;
}

// ---- Content / counts (§25.3.2 / AC-428) ----

/** A single diagram counts as content when it has at least one participant. */
export function hasSeqDiagramContent(diagram: Partial<SequenceDiagram> | null | undefined): boolean {
    return !!diagram && Array.isArray(diagram.participants) && diagram.participants.length > 0;
}

/** `hasSequenceContent(sequence)` = at least one diagram with >= 1 participant (export / validate "has content" rule). */
export function hasSequenceContent(sequence: Partial<SequenceDiagram>[] | null | undefined): boolean {
    return Array.isArray(sequence) && sequence.some((diagram) => hasSeqDiagramContent(diagram));
}

/** Counts shown in the tree toolbar and export dialog. */
export function sequenceCounts(diagram: Pick<SequenceDiagram, "id" | "name" | "participants" | "messages" | "notes">): {
    participants: number;
    messages: number;
    notes: number;
} {
    return {
        participants: diagram.participants.length,
        messages: diagram.messages.length,
        notes: (diagram.notes ?? []).length
    };
}

// ---- Display names (§25.6 / AC-446) ----

export function seqDiagramDisplayName(diagram: Pick<SequenceDiagram, "id" | "name" | "participants" | "messages" | "notes"> | null | undefined): string {
    const trimmed = (diagram?.name ?? "").trim();
    return trimmed !== "" ? trimmed : "未命名时序图";
}

/** Export page name: `sd.name || 未命名时序图 / Untitled sequence diagram` (language-dependent placeholder). */
export function seqDiagramExportName(diagram: Pick<SequenceDiagram, "id" | "name" | "participants" | "messages" | "notes"> | null | undefined, lang: "zh" | "en"): string {
    const trimmed = (diagram?.name ?? "").trim();
    if (trimmed !== "") {
        return trimmed;
    }
    return lang === "en" ? "Untitled sequence diagram" : "未命名时序图";
}

export function seqMessageLabelText(message: Pick<SeqMessage, "id" | "kind" | "fromId" | "toId" | "label"> | null | undefined): string {
    const trimmed = (message?.label ?? "").trim();
    return trimmed !== "" ? trimmed : "（未填消息）";
}

/**
 * Display name of a sequence participant (E3 / AC-446): when `ref` points at an existing
 * classifier / use case, the target's current display name (following renames live; blank
 * target names fall back to the existing placeholders 未命名类 / 未命名接口 / 未命名用例);
 * otherwise the trimmed snapshot name or 未命名参与者.
 */
export function seqParticipantDisplayName(model: Pick<Model, "classifiers" | "useCase"> | null | undefined, participant: Pick<SeqParticipant, "id" | "name" | "ref"> | null | undefined): string {
    const ref = participant?.ref;
    if (ref) {
        if (ref.kind === "classifier") {
            const target = model?.classifiers.find((classifier) => classifier.id === ref.id);
            if (target) {
                return classifierDisplayName(target);
            }
        } else if (ref.kind === "usecase") {
            const target = model?.useCase?.useCases.find((node) => node.id === ref.id);
            if (target) {
                return useCaseDisplayName(target);
            }
        }
    }
    const trimmed = (participant?.name ?? "").trim();
    return trimmed !== "" ? trimmed : "未命名参与者";
}

/** Whether a participant's reference currently resolves to a live target (classifier / use case). */
export function seqRefResolves(model: Pick<Model, "classifiers" | "useCase"> | null | undefined, ref: SeqParticipant["ref"] | null | undefined): boolean {
    if (!ref) {
        return false;
    }
    if (ref.kind === "classifier") {
        return !!model?.classifiers.some((classifier) => classifier.id === ref.id);
    }
    if (ref.kind === "usecase") {
        return !!model?.useCase?.useCases.some((node) => node.id === ref.id);
    }
    return false;
}

// ---- Normalization (§25.3.2 / AC-427) ----

function normalizeParticipantRef(ref: unknown, refNodeIds: Set<string>, refUcIds: Set<string>): SeqParticipant["ref"] | null {
    if (!isObject(ref)) {
        return null;
    }
    if (ref.kind === "classifier") {
        const id = asString(ref.id);
        return id !== "" && refNodeIds.has(id) ? { kind: "classifier", id } : null;
    }
    if (ref.kind === "usecase") {
        const id = asString(ref.id);
        return id !== "" && refUcIds.has(id) ? { kind: "usecase", id } : null;
    }
    return null;
}

/**
 * Normalizes `Model.sequence` (spec v1.17 §25.3.2). Never throws. Returns [] when `raw` is not
 * an array. Per diagram: id must be non-empty and unique across the array (later duplicates are
 * dropped); name truncated to 40 code points; participants keep their first occurrence per id
 * (shared namespace with messages / notes); refs whose shape is invalid or whose target is not
 * in `refNodeIds` (classifier ids) / `refUcIds` (use case ids) drop the `ref` key while keeping
 * the name snapshot; messages with duplicate ids, illegal kinds, missing endpoints or reply
 * self-references are dropped; labels truncated to 60 (blank labels are kept for validate);
 * notes: duplicate ids dropped, text normalized with `normalizeNoteText` (empty → dropped),
 * dangling anchors re-anchored to null (top); the `notes` key appears only when non-empty.
 */
export function normalizeSequence(raw: unknown, refNodeIds: Set<string>, refUcIds: Set<string>): SequenceDiagram[] {
    if (!Array.isArray(raw)) {
        return [];
    }
    const out: SequenceDiagram[] = [];
    const seenDiagramIds = new Set<string>();
    for (const item of raw) {
        if (!isObject(item)) {
            continue;
        }
        const id = asString(item.id);
        if (id === "" || seenDiagramIds.has(id)) {
            continue;
        }
        seenDiagramIds.add(id);

        const participants: SeqParticipant[] = [];
        const participantIds = new Set<string>();
        for (const rawParticipant of Array.isArray(item.participants) ? item.participants : []) {
            if (!isObject(rawParticipant)) {
                continue;
            }
            const pid = asString(rawParticipant.id);
            if (pid === "" || participantIds.has(pid)) {
                continue;
            }
            participantIds.add(pid);
            const participant: SeqParticipant = { id: pid, name: sliceCodePoints(asString(rawParticipant.name), SEQ_NAME_MAX) };
            const ref = normalizeParticipantRef(rawParticipant.ref, refNodeIds, refUcIds);
            if (ref) {
                participant.ref = ref;
            }
            const lifelineExt = normalizeSeqLifelineExt(rawParticipant.lifelineExt);
            if (lifelineExt !== undefined) {
                participant.lifelineExt = lifelineExt;
            }
            participants.push(participant);
        }

        const messages: SeqMessage[] = [];
        const messageIds = new Set<string>();
        for (const rawMessage of Array.isArray(item.messages) ? item.messages : []) {
            if (!isObject(rawMessage)) {
                continue;
            }
            const mid = asString(rawMessage.id);
            if (mid === "" || messageIds.has(mid) || participantIds.has(mid)) {
                continue;
            }
            const kind = rawMessage.kind;
            if (!isSeqMessageKind(kind)) {
                continue;
            }
            const fromId = asString(rawMessage.fromId);
            const toId = asString(rawMessage.toId);
            if (!participantIds.has(fromId) || !participantIds.has(toId)) {
                continue;
            }
            if (kind === "reply" && fromId === toId) {
                continue;
            }
            messageIds.add(mid);
            messages.push({ id: mid, kind, fromId, toId, label: sliceCodePoints(asString(rawMessage.label), SEQ_MESSAGE_LABEL_MAX) });
        }

        const notes: SeqNote[] = [];
        const noteIds = new Set<string>();
        for (const rawNote of Array.isArray(item.notes) ? item.notes : []) {
            if (!isObject(rawNote)) {
                continue;
            }
            const nid = asString(rawNote.id);
            if (nid === "" || noteIds.has(nid) || participantIds.has(nid) || messageIds.has(nid)) {
                continue;
            }
            const text = normalizeNoteText(sliceCodePoints(asString(rawNote.text), SEQ_NOTE_MAX));
            if (text === "") {
                continue;
            }
            noteIds.add(nid);
            const anchor = asString(rawNote.messageId);
            notes.push({ id: nid, text, messageId: anchor !== "" && messageIds.has(anchor) ? anchor : null });
        }

        const diagram: SequenceDiagram = {
            id,
            name: sliceCodePoints(asString(item.name), SEQ_NAME_MAX),
            participants,
            messages
        };
        if (notes.length > 0) {
            diagram.notes = notes;
        }
        out.push(diagram);
    }
    return out;
}
