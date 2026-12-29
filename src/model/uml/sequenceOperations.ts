/**
 * Sequence diagram mutations (product spec v1.17 §25.3.2 / §25.6, 0.12.0).
 *
 * Pure functions operating on a Model draft (inside `store.update`): every function mutates the
 * draft in place and returns a result; failures never touch the model. Cleanup rules:
 * `model.sequence` is deleted when the last diagram is removed; a diagram's `notes` key is
 * deleted when its last note is removed; a participant's `ref` key is deleted when unbound.
 * Cascade rules: deleting a participant removes every message touching it and re-anchors notes
 * to the top (messageId = null); deleting a message re-anchors its notes to the top.
 */

import { collectIds, createId } from "./ids";
import { normalizeNoteText } from "./noteText";
import {
    SEQ_LIFELINE_EXT_MAX,
    SEQ_MESSAGE_LABEL_MAX,
    SEQ_NAME_MAX,
    SEQ_NOTE_MAX,
    normalizeSeqLifelineExt,
    seqMessageLabelText,
    seqParticipantDisplayName,
    type SeqMessageKind,
    type SeqParticipantRef
} from "./sequence";
import {
    isSeqMessageKind,
    type Model,
    type SeqMessage,
    type SeqNote,
    type SeqParticipant,
    type SequenceDiagram
} from "./types";

export { SEQ_LIFELINE_EXT_MAX, SEQ_MESSAGE_LABEL_MAX, SEQ_NAME_MAX, SEQ_NOTE_MAX } from "./sequence";

function sliceCodePoints(value: string, max: number): string {
    const chars = Array.from(value ?? "");
    return chars.length > max ? chars.slice(0, max).join("") : value ?? "";
}

// ---- Finders ----

export function findSeqDiagram(model: Model, id: string | null | undefined): SequenceDiagram | undefined {
    return id == null ? undefined : model.sequence?.find((diagram) => diagram.id === id);
}

export function findSeqParticipant(diagram: SequenceDiagram | null | undefined, id: string | null | undefined): SeqParticipant | undefined {
    return id == null || !diagram ? undefined : diagram.participants.find((participant) => participant.id === id);
}

export function findSeqMessage(diagram: SequenceDiagram | null | undefined, id: string | null | undefined): SeqMessage | undefined {
    return id == null || !diagram ? undefined : diagram.messages.find((message) => message.id === id);
}

export function findSeqNote(diagram: SequenceDiagram | null | undefined, id: string | null | undefined): SeqNote | undefined {
    return id == null || !diagram ? undefined : (diagram.notes ?? []).find((note) => note.id === id);
}

// ---- Diagrams ----

/** Appends a new sequence diagram (default name 新时序图). Creates `model.sequence` when absent. */
export function addSequenceDiagram(model: Model, name = "新时序图", id?: string): SequenceDiagram {
    const diagram: SequenceDiagram = {
        id: id ?? createId("sd", collectIds(model)),
        name: sliceCodePoints(name, SEQ_NAME_MAX),
        participants: [],
        messages: []
    };
    if (model.sequence) {
        model.sequence.push(diagram);
    } else {
        model.sequence = [diagram];
    }
    return diagram;
}

/** Renames a sequence diagram (truncated to 40 code points; a blank name is kept for validate). */
export function renameSequenceDiagram(model: Model, diagramId: string, name: string): boolean {
    const diagram = findSeqDiagram(model, diagramId);
    if (!diagram) {
        return false;
    }
    diagram.name = sliceCodePoints(name, SEQ_NAME_MAX);
    return true;
}

/** Deletes a sequence diagram; removes the `sequence` key when the last one is gone. */
export function deleteSeqDiagram(model: Model, diagramId: string): boolean {
    if (!model.sequence) {
        return false;
    }
    const index = model.sequence.findIndex((diagram) => diagram.id === diagramId);
    if (index < 0) {
        return false;
    }
    model.sequence.splice(index, 1);
    if (model.sequence.length === 0) {
        delete model.sequence;
    }
    return true;
}

// ---- Participants ----

/** Appends a new participant (default name 新参与者). Returns null when the diagram does not exist. */
export function addSeqParticipant(model: Model, diagramId: string, name = "新参与者", id?: string): SeqParticipant | null {
    const diagram = findSeqDiagram(model, diagramId);
    if (!diagram) {
        return null;
    }
    const participant: SeqParticipant = {
        id: id ?? createId("sp", collectIds(model)),
        name: sliceCodePoints(name, SEQ_NAME_MAX)
    };
    diagram.participants.push(participant);
    return participant;
}

/** Renames a participant's own (snapshot) name, truncated to 40 code points. */
export function setSeqParticipantName(model: Model, diagramId: string, participantId: string, name: string): boolean {
    const participant = findSeqParticipant(findSeqDiagram(model, diagramId), participantId);
    if (!participant) {
        return false;
    }
    participant.name = sliceCodePoints(name, SEQ_NAME_MAX);
    return true;
}

/**
 * Sets a participant's lifeline extension (spec v1.20 §28.2 / AC-526): the extra downward
 * length relative to the content bottom, in px. Mutates the model in place (like
 * `setSeqParticipantName`). `ext` is rounded and clamped to [0, 4000]; 0 / negative /
 * non-finite delete the key (back to the content bottom). Returns false without touching the
 * model when the diagram or participant does not exist.
 */
export function setSeqParticipantLifeline(model: Model, diagramId: string, participantId: string, ext: number): boolean {
    const participant = findSeqParticipant(findSeqDiagram(model, diagramId), participantId);
    if (!participant) {
        return false;
    }
    const normalized = normalizeSeqLifelineExt(ext);
    if (normalized === undefined) {
        delete participant.lifelineExt;
    } else {
        participant.lifelineExt = normalized;
    }
    return true;
}

/**
 * Binds (or clears, with `null`) a participant's one-way reference (E3 / AC-446 / AC-447).
 * Binding writes the referenced object's current display name into `participant.name` as the
 * snapshot. Invalid / dangling targets are rejected without touching the model. Clearing the
 * reference keeps the current display name (i.e. the referenced object's current name) as the
 * snapshot so the participant does not suddenly show a stale name.
 */
export function setSeqParticipantRef(model: Model, diagramId: string, participantId: string, ref: SeqParticipantRef | null): boolean {
    const participant = findSeqParticipant(findSeqDiagram(model, diagramId), participantId);
    if (!participant) {
        return false;
    }
    if (ref === null) {
        if (!participant.ref) {
            return true;
        }
        participant.name = sliceCodePoints(seqParticipantDisplayName(model, participant), SEQ_NAME_MAX);
        delete participant.ref;
        return true;
    }
    if (!ref || typeof ref.id !== "string" || ref.id === "") {
        return false;
    }
    if (ref.kind === "classifier") {
        const target = model.classifiers.find((classifier) => classifier.id === ref.id);
        if (!target) {
            return false;
        }
        participant.ref = { kind: "classifier", id: ref.id };
        participant.name = sliceCodePoints(seqParticipantDisplayName(model, participant), SEQ_NAME_MAX);
        return true;
    }
    if (ref.kind === "usecase") {
        const target = model.useCase?.useCases.find((node) => node.id === ref.id);
        if (!target) {
            return false;
        }
        participant.ref = { kind: "usecase", id: ref.id };
        participant.name = sliceCodePoints(seqParticipantDisplayName(model, participant), SEQ_NAME_MAX);
        return true;
    }
    return false;
}

export interface SeqParticipantImpact {
    /** Messages involving the participant (deleted with it). */
    msgs: number;
    /** Notes anchored to those messages (re-anchored to the top of the diagram). */
    notes: number;
}

/** Counts shown in the delete-participant confirmation dialog (AC-454). */
export function seqParticipantImpact(model: Model, diagramId: string, participantId: string): SeqParticipantImpact {
    const diagram = findSeqDiagram(model, diagramId);
    if (!diagram || !findSeqParticipant(diagram, participantId)) {
        return { msgs: 0, notes: 0 };
    }
    const dead = new Set(diagram.messages.filter((m) => m.fromId === participantId || m.toId === participantId).map((m) => m.id));
    return {
        msgs: dead.size,
        notes: (diagram.notes ?? []).filter((note) => note.messageId !== null && dead.has(note.messageId)).length
    };
}

/**
 * Deletes a participant, cascades its messages and re-anchors notes of those messages to the
 * top of the diagram. Returns the impact, or null when the participant / diagram does not exist.
 */
export function deleteSeqParticipant(model: Model, diagramId: string, participantId: string): SeqParticipantImpact | null {
    const diagram = findSeqDiagram(model, diagramId);
    if (!diagram) {
        return null;
    }
    const index = diagram.participants.findIndex((participant) => participant.id === participantId);
    if (index < 0) {
        return null;
    }
    const dead = new Set(diagram.messages.filter((m) => m.fromId === participantId || m.toId === participantId).map((m) => m.id));
    diagram.messages = diagram.messages.filter((m) => !dead.has(m.id));
    diagram.participants.splice(index, 1);
    let reanchored = 0;
    for (const note of diagram.notes ?? []) {
        if (note.messageId !== null && dead.has(note.messageId)) {
            note.messageId = null;
            reanchored += 1;
        }
    }
    return { msgs: dead.size, notes: reanchored };
}

/**
 * Moves a participant to an absolute column index (0.13.0 §26.4, drag-to-reorder / AC-492).
 * The target is clamped to `[0, participants.length - 1]`; moving onto its current index,
 * a missing participant or a missing diagram returns false without touching the model.
 */
export function moveSeqParticipantTo(model: Model, diagramId: string, participantId: string, targetIndex: number): boolean {
    const diagram = findSeqDiagram(model, diagramId);
    if (!diagram) {
        return false;
    }
    const index = diagram.participants.findIndex((participant) => participant.id === participantId);
    if (index < 0 || !Number.isFinite(targetIndex)) {
        return false;
    }
    const target = Math.max(0, Math.min(diagram.participants.length - 1, Math.round(targetIndex)));
    if (target === index) {
        return false;
    }
    const [moved] = diagram.participants.splice(index, 1);
    diagram.participants.splice(target, 0, moved);
    return true;
}

/** Moves a participant one column left / right (array order = left-to-right). False at the ends. */
export function moveSeqParticipant(model: Model, diagramId: string, participantId: string, direction: "left" | "right"): boolean {
    const diagram = findSeqDiagram(model, diagramId);
    if (!diagram) {
        return false;
    }
    const index = diagram.participants.findIndex((participant) => participant.id === participantId);
    if (index < 0) {
        return false;
    }
    return moveSeqParticipantTo(model, diagramId, participantId, index + (direction === "left" ? -1 : 1));
}

// ---- Messages ----

export interface NewSeqMessageInput {
    kind?: SeqMessageKind;
    fromId?: string;
    toId?: string;
    label?: string;
}

/**
 * Adds a new message. Defaults (AC-458): kind sync, first participant → second participant
 * (self-call when only one participant exists), empty label. `index` (0.13.0 §26.3, AC-483)
 * inserts at that position in `messages` (clamped to 0..messages.length); absent = append.
 * Returns null when the diagram is missing, has no participants, or the explicit input is
 * invalid (illegal kind, missing endpoint, reply self-reference).
 */
export function addSeqMessage(model: Model, diagramId: string, input: NewSeqMessageInput = {}, id?: string, index?: number): SeqMessage | null {
    const diagram = findSeqDiagram(model, diagramId);
    if (!diagram || diagram.participants.length === 0) {
        return null;
    }
    const kind: SeqMessageKind = input.kind ?? "sync";
    if (!isSeqMessageKind(kind)) {
        return null;
    }
    const fromId = input.fromId ?? diagram.participants[0].id;
    const toId = input.toId ?? (diagram.participants.length > 1 ? diagram.participants[1].id : fromId);
    if (!findSeqParticipant(diagram, fromId) || !findSeqParticipant(diagram, toId)) {
        return null;
    }
    if (kind === "reply" && fromId === toId) {
        return null;
    }
    const message: SeqMessage = {
        id: id ?? createId("sm", collectIds(model)),
        kind,
        fromId,
        toId,
        label: sliceCodePoints(input.label ?? "", SEQ_MESSAGE_LABEL_MAX)
    };
    if (index === undefined || !Number.isFinite(index)) {
        diagram.messages.push(message);
    } else {
        const at = Math.max(0, Math.min(diagram.messages.length, Math.round(index)));
        diagram.messages.splice(at, 0, message);
    }
    return message;
}

export type SeqMessageReason = "not-found" | "invalid-kind" | "reply-self" | "reply-self-same" | "endpoint-missing";

export type SeqMessageResult =
    | { ok: true; message: SeqMessage }
    | { ok: false; reason: SeqMessageReason; message: string };

/** zh-CN reasons (mapped to English in reasonI18n.ts FIXED). */
export const SEQ_REASON_TEXT = {
    replySelf: "返回消息不能发给自己：请先改发送方或接收方",
    replySelfSame: "返回消息不能发给自己：发送方与接收方不能相同",
    endpointMissing: "消息的发送方 / 接收方不存在",
    notFound: "消息不存在",
    invalidKind: "消息类型无效"
} as const;

/** Switches a message kind; switching a self-call to reply is rejected with the reply-self toast text. */
export function setSeqMessageKind(model: Model, diagramId: string, messageId: string, kind: SeqMessageKind): SeqMessageResult {
    const message = findSeqMessage(findSeqDiagram(model, diagramId), messageId);
    if (!message) {
        return { ok: false, reason: "not-found", message: SEQ_REASON_TEXT.notFound };
    }
    if (!isSeqMessageKind(kind)) {
        return { ok: false, reason: "invalid-kind", message: SEQ_REASON_TEXT.invalidKind };
    }
    if (kind === "reply" && message.fromId === message.toId) {
        return { ok: false, reason: "reply-self", message: SEQ_REASON_TEXT.replySelf };
    }
    message.kind = kind;
    return { ok: true, message };
}

/**
 * Re-points a message's endpoints (form 发送方 / 接收方). Rejects missing participants and a
 * reply that would target itself (toast texts per AC-434 / AC-453).
 */
export function setSeqMessageEndpoints(model: Model, diagramId: string, messageId: string, fromId: string, toId: string): SeqMessageResult {
    const diagram = findSeqDiagram(model, diagramId);
    const message = findSeqMessage(diagram, messageId);
    if (!diagram || !message) {
        return { ok: false, reason: "not-found", message: SEQ_REASON_TEXT.notFound };
    }
    if (!findSeqParticipant(diagram, fromId) || !findSeqParticipant(diagram, toId)) {
        return { ok: false, reason: "endpoint-missing", message: SEQ_REASON_TEXT.endpointMissing };
    }
    if (message.kind === "reply" && fromId === toId) {
        return { ok: false, reason: "reply-self-same", message: SEQ_REASON_TEXT.replySelfSame };
    }
    message.fromId = fromId;
    message.toId = toId;
    return { ok: true, message };
}

/** Sets the message label, truncated to 60 code points (empty allowed at the data layer; validate blocks export). */
export function setSeqMessageLabel(model: Model, diagramId: string, messageId: string, label: string): boolean {
    const message = findSeqMessage(findSeqDiagram(model, diagramId), messageId);
    if (!message) {
        return false;
    }
    message.label = sliceCodePoints(label, SEQ_MESSAGE_LABEL_MAX);
    return true;
}

/**
 * Moves a message to an absolute row index (0.13.0 §26.4, drag-to-reorder / AC-493).
 * `targetIndex` is the final index after removing the dragged message (0..messages.length - 1);
 * out-of-range values clamp to the ends. Notes stay anchored to their message ids.
 */
export function moveSeqMessageTo(model: Model, diagramId: string, messageId: string, targetIndex: number): boolean {
    const diagram = findSeqDiagram(model, diagramId);
    if (!diagram) {
        return false;
    }
    const index = diagram.messages.findIndex((message) => message.id === messageId);
    if (index < 0 || !Number.isFinite(targetIndex)) {
        return false;
    }
    const target = Math.max(0, Math.min(diagram.messages.length - 1, Math.round(targetIndex)));
    if (target === index) {
        return false;
    }
    const [moved] = diagram.messages.splice(index, 1);
    diagram.messages.splice(target, 0, moved);
    return true;
}

/** Moves a message one row up / down (array order = top-to-bottom). False at the ends. */
export function moveSeqMessage(model: Model, diagramId: string, messageId: string, direction: "up" | "down"): boolean {
    const diagram = findSeqDiagram(model, diagramId);
    if (!diagram) {
        return false;
    }
    const index = diagram.messages.findIndex((message) => message.id === messageId);
    if (index < 0) {
        return false;
    }
    return moveSeqMessageTo(model, diagramId, messageId, index + (direction === "up" ? -1 : 1));
}

/** Deletes a message and re-anchors its notes to the top of the diagram (AC-455). */
export function deleteSeqMessage(model: Model, diagramId: string, messageId: string): boolean {
    const diagram = findSeqDiagram(model, diagramId);
    if (!diagram) {
        return false;
    }
    const index = diagram.messages.findIndex((message) => message.id === messageId);
    if (index < 0) {
        return false;
    }
    diagram.messages.splice(index, 1);
    for (const note of diagram.notes ?? []) {
        if (note.messageId === messageId) {
            note.messageId = null;
        }
    }
    return true;
}

// ---- Notes ----

/**
 * Appends a note (default text 新注释). `anchorMessageId` must be an existing message id; any
 * other value (null / missing) anchors the note at the top of the diagram. Returns null when the
 * diagram does not exist.
 */
export function addSeqNote(model: Model, diagramId: string, anchorMessageId: string | null = null, text = "新注释", id?: string): SeqNote | null {
    const diagram = findSeqDiagram(model, diagramId);
    if (!diagram) {
        return null;
    }
    const note: SeqNote = {
        id: id ?? createId("sn", collectIds(model)),
        text: normalizeNoteText(sliceCodePoints(text, SEQ_NOTE_MAX)),
        messageId: anchorMessageId !== null && findSeqMessage(diagram, anchorMessageId) ? anchorMessageId : null
    };
    if (diagram.notes) {
        diagram.notes.push(note);
    } else {
        diagram.notes = [note];
    }
    return note;
}

/** Sets a note's text: normalized like class-diagram notes and truncated to 200 code points (empty text is stored as-is for validate to catch). */
export function setSeqNoteText(model: Model, diagramId: string, noteId: string, text: string): boolean {
    const note = findSeqNote(findSeqDiagram(model, diagramId), noteId);
    if (!note) {
        return false;
    }
    note.text = normalizeNoteText(sliceCodePoints(text, SEQ_NOTE_MAX));
    return true;
}

/** Moves a note to another anchor message (or null = top). A missing message id is rejected without changing the note. */
export function setSeqNoteAnchor(model: Model, diagramId: string, noteId: string, anchorMessageId: string | null): boolean {
    const diagram = findSeqDiagram(model, diagramId);
    const note = findSeqNote(diagram, noteId);
    if (!diagram || !note) {
        return false;
    }
    if (anchorMessageId === null) {
        note.messageId = null;
        return true;
    }
    if (!findSeqMessage(diagram, anchorMessageId)) {
        return false;
    }
    note.messageId = anchorMessageId;
    return true;
}

/** Deletes a note; removes the diagram's `notes` key when the last note is gone. */
export function deleteSeqNote(model: Model, diagramId: string, noteId: string): boolean {
    const diagram = findSeqDiagram(model, diagramId);
    const notes = diagram?.notes;
    if (!diagram || !notes) {
        return false;
    }
    const index = notes.findIndex((note) => note.id === noteId);
    if (index < 0) {
        return false;
    }
    notes.splice(index, 1);
    if (notes.length === 0) {
        delete diagram.notes;
    }
    return true;
}

/** Text used in the delete-message confirmation line (AC-454): trimmed label or the placeholder. */
export function seqMessageDeleteLabel(message: SeqMessage): string {
    return seqMessageLabelText(message);
}

/**
 * Clears every `ref` in `model.sequence` that points at a deleted class-diagram classifier /
 * use case diagram use case (AC-429 / E5). The participant keeps its `name` snapshot.
 * Returns the number of references cleared.
 */
export function pruneSeqRefs(model: Model, predicate: (ref: SeqParticipantRef) => boolean): number {
    let cleared = 0;
    for (const diagram of model.sequence ?? []) {
        for (const participant of diagram.participants) {
            if (participant.ref && predicate(participant.ref)) {
                delete participant.ref;
                cleared += 1;
            }
        }
    }
    return cleared;
}

/** Clears refs to one classifier id (deleteClassifier / deletePackage cascade / batch delete). */
export function clearSeqRefsToClassifier(model: Model, classifierId: string): number {
    return pruneSeqRefs(model, (ref) => ref.kind === "classifier" && ref.id === classifierId);
}

/** Clears refs to one use case id (deleteUseCase / batch delete). */
export function clearSeqRefsToUseCase(model: Model, useCaseId: string): number {
    return pruneSeqRefs(model, (ref) => ref.kind === "usecase" && ref.id === useCaseId);
}
