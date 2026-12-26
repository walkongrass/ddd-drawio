/**
 * Use case diagram mutations (product spec v1.10 §20.1 / §20.5.4 / §20.6, v0.7.0).
 *
 * Pure functions operating on a Model draft (inside `store.update`): create / rename /
 * delete / duplicate actors, use cases, system boundaries and relations, plus layout
 * override bookkeeping. Failure results never mutate the model (no empty `useCase` key is
 * left behind). Cleanup rules: `model.useCase` is deleted when the diagram becomes empty
 * (no actors, boundaries or use cases); `useCase.layout` is deleted when both override
 * records are empty.
 */

import { collectIds, createId } from "./ids";
import { clearSeqRefsToUseCase } from "./sequenceOperations";
import {
    USE_CASE_LABEL_MAX,
    USE_CASE_NAME_MAX,
    createEmptyUseCase,
    duplicateUseCaseRelationMessage,
    findDuplicateUseCaseRelation,
    hasUseCaseContent,
    normalizeUseCaseBoundarySize,
    useCaseEndpointError,
    useCaseKindsFor,
    useCaseLinkError,
    useCaseNodeKind
} from "./useCase";
import {
    isUseCaseRelationKind,
    type ActorNode,
    type Model,
    type SystemBoundary,
    type UseCaseBoundaryLayoutOverride,
    type UseCaseDiagram,
    type UseCaseLayout,
    type UseCaseLayoutPoint,
    type UseCaseNode,
    type UseCaseRelation,
    type UseCaseRelationKind
} from "./types";

/** Layout override kinds: actors / use cases (point overrides) and boundaries (point + optional w/h, v1.12 §21.4). */
export type UseCaseLayoutKind = "actor" | "usecase" | "boundary";
/** Element kinds that carry a point-only world override. */
export type UseCasePointLayoutKind = Exclude<UseCaseLayoutKind, "boundary">;

function sliceCodePoints(value: string, max: number): string {
    const chars = Array.from(value ?? "");
    return chars.length > max ? chars.slice(0, max).join("") : value ?? "";
}

function clampCoord(value: number): number {
    return Math.max(-50000, Math.min(50000, Math.round(value)));
}

function layoutKey(kind: UseCaseLayoutKind): "actors" | "useCases" | "boundaries" {
    if (kind === "actor") {
        return "actors";
    }
    return kind === "usecase" ? "useCases" : "boundaries";
}

/** Makes sure `model.useCase` exists and returns it (used by add operations only after validation). */
function ensureUseCase(model: Model): UseCaseDiagram {
    if (!model.useCase) {
        model.useCase = createEmptyUseCase();
    }
    return model.useCase;
}

/** Drops empty override records and deletes the layout when all three maps are empty. */
function cleanupUseCaseLayout(useCase: UseCaseDiagram): void {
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

/** Deletes `model.useCase` when the diagram has no actors, boundaries or use cases left. */
function pruneEmptyUseCase(model: Model): void {
    if (model.useCase && !hasUseCaseContent(model.useCase)) {
        delete model.useCase;
    }
}

// ---- Finders ----

export function findActor(model: Model, id: string | null | undefined): ActorNode | undefined {
    return id == null ? undefined : model.useCase?.actors.find((actor) => actor.id === id);
}

export function findBoundary(model: Model, id: string | null | undefined): SystemBoundary | undefined {
    return id == null ? undefined : model.useCase?.boundaries.find((boundary) => boundary.id === id);
}

export function findUseCase(model: Model, id: string | null | undefined): UseCaseNode | undefined {
    return id == null ? undefined : model.useCase?.useCases.find((node) => node.id === id);
}

export function findUseCaseRelation(model: Model, id: string | null | undefined): UseCaseRelation | undefined {
    return id == null ? undefined : model.useCase?.relations.find((relation) => relation.id === id);
}

// ---- Actors / boundaries / use cases ----

/** Appends a new actor (default name 新参与者). Creates `model.useCase` when absent. */
export function addActor(model: Model, name = "新参与者", id?: string): ActorNode {
    const useCase = ensureUseCase(model);
    const actor: ActorNode = {
        id: id ?? createId("ac", collectIds(model)),
        name: sliceCodePoints(name, USE_CASE_NAME_MAX)
    };
    useCase.actors.push(actor);
    return actor;
}

/** Appends a new system boundary (default name 新系统边界). */
export function addBoundary(model: Model, name = "新系统边界", id?: string): SystemBoundary {
    const useCase = ensureUseCase(model);
    const boundary: SystemBoundary = {
        id: id ?? createId("sb", collectIds(model)),
        name: sliceCodePoints(name, USE_CASE_NAME_MAX)
    };
    useCase.boundaries.push(boundary);
    return boundary;
}

/**
 * Appends a new use case (default name 新用例) owned by `boundaryId` (null = unassigned).
 * Returns null without touching the model when `boundaryId` points to a missing boundary.
 */
export function addUseCase(model: Model, boundaryId: string | null = null, name = "新用例", id?: string): UseCaseNode | null {
    if (boundaryId !== null && !findBoundary(model, boundaryId)) {
        return null;
    }
    const useCase = ensureUseCase(model);
    const node: UseCaseNode = {
        id: id ?? createId("uc", collectIds(model)),
        name: sliceCodePoints(name, USE_CASE_NAME_MAX),
        boundaryId
    };
    useCase.useCases.push(node);
    return node;
}

export function setActorName(model: Model, id: string, name: string): boolean {
    const actor = findActor(model, id);
    if (!actor) {
        return false;
    }
    actor.name = sliceCodePoints(name, USE_CASE_NAME_MAX);
    return true;
}

export function setBoundaryName(model: Model, id: string, name: string): boolean {
    const boundary = findBoundary(model, id);
    if (!boundary) {
        return false;
    }
    boundary.name = sliceCodePoints(name, USE_CASE_NAME_MAX);
    return true;
}

export function setUseCaseName(model: Model, id: string, name: string): boolean {
    const node = findUseCase(model, id);
    if (!node) {
        return false;
    }
    node.name = sliceCodePoints(name, USE_CASE_NAME_MAX);
    return true;
}

/**
 * Moves a use case into another system boundary (null = unassigned). The manual layout override
 * (if any) is kept — the caller re-runs the overlap solver with the use case as active shape.
 */
export function setUseCaseBoundary(model: Model, useCaseId: string, boundaryId: string | null): boolean {
    const node = findUseCase(model, useCaseId);
    if (!node) {
        return false;
    }
    if (boundaryId !== null && !findBoundary(model, boundaryId)) {
        return false;
    }
    node.boundaryId = boundaryId;
    return true;
}

// ---- Relations ----

export type UseCaseRelationResult = { ok: true; relation: UseCaseRelation } | { ok: false; reason: string };

export interface NewUseCaseRelationInput {
    /** Omitted = default kind for the direction (actor→usecase association; actor→actor generalization; usecase→usecase include). */
    kind?: UseCaseRelationKind;
    fromId: string;
    toId: string;
    label?: string;
}

/**
 * Default relation kind for a drag / new-relation direction (§20.5.4): actor→usecase 关联,
 * actor→actor 泛化, usecase→usecase 包含, usecase→actor 关联 (reversed to actor→usecase).
 */
function defaultRelationKind(fromKind: "actor" | "usecase", toKind: "actor" | "usecase"): UseCaseRelationKind | null {
    if (fromKind === "actor" && toKind === "usecase") {
        return "ASSOCIATION";
    }
    if (fromKind === "actor" && toKind === "actor") {
        return "GENERALIZATION";
    }
    if (fromKind === "usecase" && toKind === "usecase") {
        return "INCLUDE";
    }
    if (fromKind === "usecase" && toKind === "actor") {
        return "ASSOCIATION";
    }
    return null;
}

/**
 * Creates a relation after applying the §20.1.2 rules. Direction normalization: an ASSOCIATION
 * requested from a use case to an actor is reversed to actor → use case. On failure the model is
 * untouched (no empty `useCase` key is created).
 */
export function addUseCaseRelation(model: Model, input: NewUseCaseRelationInput, id?: string): UseCaseRelationResult {
    const useCase = model.useCase;
    if (!useCase) {
        return { ok: false, reason: "元素不存在" };
    }
    let fromId = input.fromId;
    let toId = input.toId;
    const fromKind = useCaseNodeKind(useCase, fromId);
    const toKind = useCaseNodeKind(useCase, toId);
    if (!fromKind || !toKind) {
        return { ok: false, reason: "元素不存在" };
    }
    if (fromId === toId) {
        return { ok: false, reason: "不能连到自身" };
    }
    let kind: UseCaseRelationKind;
    if (input.kind === undefined) {
        const fallback = defaultRelationKind(fromKind, toKind);
        if (fallback === null) {
            return { ok: false, reason: "这两个元素之间没有可用的关系类型" };
        }
        kind = fallback;
    } else {
        kind = input.kind;
    }
    if (!isUseCaseRelationKind(kind)) {
        return { ok: false, reason: "未知的关系类型" };
    }
    let fk = fromKind;
    let tk = toKind;
    if (kind === "ASSOCIATION" && fk === "usecase" && tk === "actor") {
        [fromId, toId] = [toId, fromId];
        [fk, tk] = [tk, fk];
    }
    const endpointError = useCaseEndpointError(kind, fk, tk);
    if (endpointError !== null) {
        return { ok: false, reason: endpointError };
    }
    if (findDuplicateUseCaseRelation(useCase, kind, fromId, toId)) {
        return { ok: false, reason: duplicateUseCaseRelationMessage(useCase, kind, fromId, toId) };
    }
    const relation: UseCaseRelation = {
        id: id ?? createId("ur", collectIds(model)),
        kind,
        fromId,
        toId,
        label: kind === "ASSOCIATION" ? sliceCodePoints(input.label ?? "", USE_CASE_LABEL_MAX) : ""
    };
    useCase.relations.push(relation);
    return { ok: true, relation };
}

/**
 * Switches a relation's kind (double-click picker / form kind dropdown; §20.7). Only `kind`
 * changes — id, endpoints and label are preserved. Duplicate / illegal targets are rejected.
 */
export function setUseCaseRelationKind(model: Model, id: string, kind: UseCaseRelationKind): UseCaseRelationResult {
    const useCase = model.useCase;
    const relation = useCase?.relations.find((candidate) => candidate.id === id);
    if (!useCase || !relation) {
        return { ok: false, reason: "关系不存在" };
    }
    if (!isUseCaseRelationKind(kind)) {
        return { ok: false, reason: "未知的关系类型" };
    }
    if (kind === relation.kind) {
        return { ok: true, relation };
    }
    const error = useCaseLinkError(useCase, kind, relation.fromId, relation.toId, relation.id);
    if (error !== null) {
        return { ok: false, reason: error };
    }
    relation.kind = kind;
    return { ok: true, relation };
}

export interface UseCaseRelationAutoSwitch {
    from: UseCaseRelationKind;
    to: UseCaseRelationKind;
}

export type UseCaseRelationEndpointResult =
    | { ok: true; relation: UseCaseRelation; autoSwitched?: UseCaseRelationAutoSwitch }
    | { ok: false; reason: string };

/**
 * Re-points a relation's endpoints (form 起点 / 终点 dropdowns). When the current kind is no
 * longer legal for the new endpoint kinds it auto-switches to ASSOCIATION or the first legal
 * kind and reports the switch. Rejections leave the relation untouched.
 */
export function updateUseCaseRelationEndpoints(
    model: Model,
    id: string,
    fromId: string,
    toId: string
): UseCaseRelationEndpointResult {
    const useCase = model.useCase;
    const relation = useCase?.relations.find((candidate) => candidate.id === id);
    if (!useCase || !relation) {
        return { ok: false, reason: "关系不存在" };
    }
    const fromKind = useCaseNodeKind(useCase, fromId);
    const toKind = useCaseNodeKind(useCase, toId);
    if (!fromKind || !toKind) {
        return { ok: false, reason: "元素不存在" };
    }
    if (fromId === toId) {
        return { ok: false, reason: "关系的起点和终点不能是同一个元素" };
    }
    const kinds = useCaseKindsFor(fromKind, toKind);
    if (kinds.length === 0) {
        return { ok: false, reason: "这两个元素之间没有可用的关系类型" };
    }
    let nextKind = relation.kind;
    if (!kinds.includes(nextKind)) {
        nextKind = kinds.includes("ASSOCIATION") ? "ASSOCIATION" : kinds[0];
    }
    const error = useCaseLinkError(useCase, nextKind, fromId, toId, relation.id);
    if (error !== null) {
        return { ok: false, reason: error };
    }
    const autoSwitched = nextKind !== relation.kind ? { from: relation.kind, to: nextKind } : undefined;
    relation.fromId = fromId;
    relation.toId = toId;
    relation.kind = nextKind;
    return autoSwitched ? { ok: true, relation, autoSwitched } : { ok: true, relation };
}

/** Sets the optional association label (truncated to 40 code points). */
export function setUseCaseRelationLabel(model: Model, id: string, label: string): boolean {
    const relation = findUseCaseRelation(model, id);
    if (!relation) {
        return false;
    }
    relation.label = sliceCodePoints(label ?? "", USE_CASE_LABEL_MAX);
    return true;
}

export function deleteUseCaseRelation(model: Model, id: string): boolean {
    const useCase = model.useCase;
    if (!useCase) {
        return false;
    }
    const index = useCase.relations.findIndex((relation) => relation.id === id);
    if (index < 0) {
        return false;
    }
    useCase.relations.splice(index, 1);
    return true;
}

// ---- Duplicate ----

function duplicateName(base: string, unnamed: string, suffix = " 副本"): string {
    return sliceCodePoints(`${base.trim() || unnamed}${suffix}`, USE_CASE_NAME_MAX);
}

/**
 * Copies an actor right after the original ("{name} 副本", ≤ 40 code points; `options`
 * localises the fallback base name and suffix). No layout override is copied.
 */
export function duplicateActor(model: Model, id: string, newId?: string, options: { suffix?: string; unnamed?: string } = {}): ActorNode | null {
    const useCase = model.useCase;
    const index = useCase ? useCase.actors.findIndex((actor) => actor.id === id) : -1;
    if (!useCase || index < 0) {
        return null;
    }
    const original = useCase.actors[index];
    const copy: ActorNode = {
        id: newId ?? createId("ac", collectIds(model)),
        name: duplicateName(original.name, options.unnamed ?? "未命名", options.suffix)
    };
    useCase.actors.splice(index + 1, 0, copy);
    return copy;
}

/** Copies a use case right after the original (same boundary, no layout override copied). */
export function duplicateUseCase(model: Model, id: string, newId?: string, options: { suffix?: string; unnamed?: string } = {}): UseCaseNode | null {
    const useCase = model.useCase;
    const index = useCase ? useCase.useCases.findIndex((node) => node.id === id) : -1;
    if (!useCase || index < 0) {
        return null;
    }
    const original = useCase.useCases[index];
    const copy: UseCaseNode = {
        id: newId ?? createId("uc", collectIds(model)),
        name: duplicateName(original.name, options.unnamed ?? "未命名", options.suffix),
        boundaryId: original.boundaryId
    };
    useCase.useCases.splice(index + 1, 0, copy);
    return copy;
}

// ---- Delete (cascade + cleanup) ----

export interface UseCaseDeleteImpact {
    removedRelations: number;
}

/** Number of relations touching an actor / use case (delete confirmation text). */
export function useCaseRelationCountForNode(model: Model, id: string): number {
    return (model.useCase?.relations ?? []).filter((relation) => relation.fromId === id || relation.toId === id).length;
}

/** Number of use cases inside a boundary (delete confirmation text). */
export function boundaryUseCaseCount(model: Model, boundaryId: string): number {
    return (model.useCase?.useCases ?? []).filter((node) => node.boundaryId === boundaryId).length;
}

/** Deletes an actor, every relation touching it and its layout override; prunes an empty diagram. */
export function deleteActor(model: Model, id: string): UseCaseDeleteImpact | null {
    const useCase = model.useCase;
    const index = useCase ? useCase.actors.findIndex((actor) => actor.id === id) : -1;
    if (!useCase || index < 0) {
        return null;
    }
    const before = useCase.relations.length;
    useCase.relations = useCase.relations.filter((relation) => relation.fromId !== id && relation.toId !== id);
    useCase.actors.splice(index, 1);
    if (useCase.layout?.actors && id in useCase.layout.actors) {
        delete useCase.layout.actors[id];
        cleanupUseCaseLayout(useCase);
    }
    pruneEmptyUseCase(model);
    return { removedRelations: before - useCase.relations.length };
}

/** Deletes a use case, every relation touching it and its layout override; prunes an empty diagram. */
export function deleteUseCase(model: Model, id: string): UseCaseDeleteImpact | null {
    const useCase = model.useCase;
    const index = useCase ? useCase.useCases.findIndex((node) => node.id === id) : -1;
    if (!useCase || index < 0) {
        return null;
    }
    const before = useCase.relations.length;
    useCase.relations = useCase.relations.filter((relation) => relation.fromId !== id && relation.toId !== id);
    useCase.useCases.splice(index, 1);
    if (useCase.layout?.useCases && id in useCase.layout.useCases) {
        delete useCase.layout.useCases[id];
        cleanupUseCaseLayout(useCase);
    }
    pruneEmptyUseCase(model);
    // v1.17 §25.6 / AC-429: sequence participants referencing this use case drop their ref (name snapshot kept).
    clearSeqRefsToUseCase(model, id);
    return { removedRelations: before - useCase.relations.length };
}

export interface BoundaryDeleteImpact {
    unassignedUseCases: number;
}

/** Deletes a system boundary; its use cases survive as unassigned (boundaryId = null). */
export function deleteBoundary(model: Model, id: string): BoundaryDeleteImpact | null {
    const useCase = model.useCase;
    const index = useCase ? useCase.boundaries.findIndex((boundary) => boundary.id === id) : -1;
    if (!useCase || index < 0) {
        return null;
    }
    let unassignedUseCases = 0;
    for (const node of useCase.useCases) {
        if (node.boundaryId === id) {
            node.boundaryId = null;
            unassignedUseCases += 1;
        }
    }
    useCase.boundaries.splice(index, 1);
    if (useCase.layout?.boundaries && id in useCase.layout.boundaries) {
        delete useCase.layout.boundaries[id];
    }
    cleanupUseCaseLayout(useCase);
    pruneEmptyUseCase(model);
    return { unassignedUseCases };
}

// ---- Layout overrides (§20.5.2; boundary overrides v1.12 §21.4) ----

export function getUseCaseLayoutOverride(model: Model, kind: UseCasePointLayoutKind, id: string): UseCaseLayoutPoint | undefined {
    const point = model.useCase?.layout?.[layoutKey(kind)]?.[id];
    return point ? { x: point.x, y: point.y } : undefined;
}

/**
 * Writes a manual world-coordinate position (element bounding box top-left) for an actor or use
 * case, rounded and clamped to ±50000. Returns false when the element does not exist or the
 * coordinates are not finite numbers.
 */
export function setUseCaseLayoutOverride(model: Model, kind: UseCasePointLayoutKind, id: string, x: number, y: number): boolean {
    const useCase = model.useCase;
    if (!useCase) {
        return false;
    }
    const exists = kind === "actor" ? useCase.actors.some((a) => a.id === id) : useCase.useCases.some((u) => u.id === id);
    if (!exists || typeof x !== "number" || !Number.isFinite(x) || typeof y !== "number" || !Number.isFinite(y)) {
        return false;
    }
    const key = layoutKey(kind);
    const layout: UseCaseLayout = { ...(useCase.layout ?? {}) };
    layout[key] = { ...(layout[key] ?? {}), [id]: { x: clampCoord(x), y: clampCoord(y) } };
    useCase.layout = layout;
    return true;
}

/** Reads back a manual boundary override (copy), or undefined when the boundary has none. */
export function getUseCaseBoundaryLayoutOverride(model: Model, id: string): UseCaseBoundaryLayoutOverride | undefined {
    const record = model.useCase?.layout?.boundaries?.[id];
    if (!record || typeof record.x !== "number" || !Number.isFinite(record.x) || typeof record.y !== "number" || !Number.isFinite(record.y)) {
        return undefined;
    }
    const out: UseCaseBoundaryLayoutOverride = { x: record.x, y: record.y };
    if (typeof record.w === "number" && Number.isFinite(record.w)) {
        out.w = record.w;
    }
    if (typeof record.h === "number" && Number.isFinite(record.h)) {
        out.h = record.h;
    }
    return out;
}

/**
 * Writes a manual boundary override (spec v1.12 §21.4): world coordinates x / y rounded and
 * clamped to ±50000; optional w / h normalized like `normalizeUseCaseBoundarySize` (finite
 * positive → round-clamped [1, 4000], otherwise omitted). Replaces the boundary's record.
 * Returns false when the boundary does not exist or x / y are not finite numbers.
 */
export function setUseCaseBoundaryLayoutOverride(
    model: Model,
    id: string,
    patch: { x: number; y: number; w?: number; h?: number }
): boolean {
    const useCase = model.useCase;
    if (!useCase || !useCase.boundaries.some((b) => b.id === id)) {
        return false;
    }
    const { x, y } = patch;
    if (typeof x !== "number" || !Number.isFinite(x) || typeof y !== "number" || !Number.isFinite(y)) {
        return false;
    }
    const entry: UseCaseBoundaryLayoutOverride = { x: clampCoord(x), y: clampCoord(y) };
    const w = normalizeUseCaseBoundarySize(patch.w);
    const h = normalizeUseCaseBoundarySize(patch.h);
    if (w !== undefined) {
        entry.w = w;
    }
    if (h !== undefined) {
        entry.h = h;
    }
    const layout: UseCaseLayout = { ...(useCase.layout ?? {}) };
    layout.boundaries = { ...(layout.boundaries ?? {}), [id]: entry };
    useCase.layout = layout;
    return true;
}

/** Clears one actor / use case / boundary layout override; removes the layout object when it was the last one. */
export function clearUseCaseLayoutOverride(model: Model, kind: UseCaseLayoutKind, id: string): boolean {
    const useCase = model.useCase;
    const key = layoutKey(kind);
    const record = useCase?.layout?.[key] as Record<string, unknown> | undefined;
    if (!useCase || !record || !(id in record)) {
        return false;
    }
    delete record[id];
    cleanupUseCaseLayout(useCase);
    return true;
}

/** 「重置布局」(use case view): clears every manual actor / use case / boundary override. */
export function clearUseCaseLayout(model: Model): boolean {
    const useCase = model.useCase;
    if (!useCase?.layout) {
        return false;
    }
    delete useCase.layout;
    return true;
}

export function hasUseCaseManualLayout(model: Model): boolean {
    const layout = model.useCase?.layout;
    if (!layout) {
        return false;
    }
    return (
        Object.keys(layout.actors ?? {}).length > 0 ||
        Object.keys(layout.useCases ?? {}).length > 0 ||
        Object.keys(layout.boundaries ?? {}).length > 0
    );
}
