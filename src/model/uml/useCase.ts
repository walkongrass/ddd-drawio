/**
 * Use case diagram domain rules (product spec v1.10 §20.1, v0.7.0).
 *
 * Pure data helpers shared by normalize / operations / layout / export / UI:
 * relation kind table, display names, duplicate detection, normalization and
 * the placeholder names used when a name is blank.
 */

import {
    USE_CASE_RELATION_KINDS,
    isUseCaseRelationKind,
    type ActorNode,
    type SystemBoundary,
    type UseCaseBoundaryLayoutOverride,
    type UseCaseDiagram,
    type UseCaseLayout,
    type UseCaseLayoutPoint,
    type UseCaseNode,
    type UseCaseRelation,
    type UseCaseRelationKind
} from "./types";

export { USE_CASE_RELATION_KINDS, isUseCaseRelationKind } from "./types";

/** Maximum name length (code points) for actors / use cases / system boundaries (§20.1.1). */
export const USE_CASE_NAME_MAX = 40;
/** Maximum optional association label length (code points). */
export const USE_CASE_LABEL_MAX = 40;
/** Absolute coordinate clamp for manual layout overrides (world coordinates, §20.1.1). */
export const USE_CASE_COORD_MAX = 50000;
/** Maximum manual boundary size `w` / `h` (spec v1.12 §21.4). */
export const USE_CASE_BOUNDARY_SIZE_MAX = 4000;

/**
 * Normalizes a manual boundary size (`w` / `h`, spec v1.12 §21.4 / AC-302): a finite positive
 * number is rounded and clamped to [1, 4000] (> 4000 → 4000; 0 < v < 0.5 rounds to 0 then clamps
 * to 1); ≤ 0 / non-finite / non-number → `undefined` (the key is omitted, x / y are kept).
 */
export function normalizeUseCaseBoundarySize(value: unknown): number | undefined {
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
        return undefined;
    }
    return Math.min(USE_CASE_BOUNDARY_SIZE_MAX, Math.max(1, Math.round(value)));
}

export type UseCaseNodeKind = "actor" | "usecase";

/** Short Chinese names of the four use case relation kinds (spec §20.1.2). */
export const USE_CASE_RELATION_SHORT_ZH: Record<UseCaseRelationKind, string> = {
    ASSOCIATION: "关联",
    INCLUDE: "包含",
    EXTEND: "扩展",
    GENERALIZATION: "泛化"
};

function isObject(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function asString(value: unknown): string {
    if (typeof value === "string") {
        return value;
    }
    return value === null || value === undefined ? "" : String(value);
}

function asNullableId(value: unknown): string | null {
    return typeof value === "string" && value !== "" ? value : null;
}

function sliceCodePoints(value: string, max: number): string {
    const chars = Array.from(value);
    return chars.length > max ? chars.slice(0, max).join("") : value;
}

function clampCoord(value: number): number {
    return Math.max(-USE_CASE_COORD_MAX, Math.min(USE_CASE_COORD_MAX, Math.round(value)));
}

/** Returns a fresh empty use case diagram. */
export function createEmptyUseCase(): UseCaseDiagram {
    return { actors: [], boundaries: [], useCases: [], relations: [] };
}

/**
 * Whether the use case diagram carries content (at least one actor, boundary or use case).
 * A diagram without content is never serialized (`model.useCase` key omitted, §20.1).
 */
export function hasUseCaseContent(useCase: Partial<UseCaseDiagram> | null | undefined): boolean {
    if (!useCase) {
        return false;
    }
    const actors = Array.isArray(useCase.actors) ? useCase.actors.length : 0;
    const boundaries = Array.isArray(useCase.boundaries) ? useCase.boundaries.length : 0;
    const useCases = Array.isArray(useCase.useCases) ? useCase.useCases.length : 0;
    return actors + boundaries + useCases > 0;
}

// ---- Display names ----

export function actorDisplayName(actor: Pick<ActorNode, "name"> | null | undefined): string {
    const trimmed = (actor?.name ?? "").trim();
    return trimmed !== "" ? trimmed : "未命名参与者";
}

export function useCaseDisplayName(useCase: Pick<UseCaseNode, "name"> | null | undefined): string {
    const trimmed = (useCase?.name ?? "").trim();
    return trimmed !== "" ? trimmed : "未命名用例";
}

export function boundaryDisplayName(boundary: Pick<SystemBoundary, "name"> | null | undefined): string {
    const trimmed = (boundary?.name ?? "").trim();
    return trimmed !== "" ? trimmed : "未命名边界";
}

// ---- Relation kind rules (§20.1.2) ----

export function useCaseKindAllowed(kind: UseCaseRelationKind, fromKind: UseCaseNodeKind, toKind: UseCaseNodeKind): boolean {
    switch (kind) {
        case "ASSOCIATION":
            return fromKind === "actor" && toKind === "usecase";
        case "INCLUDE":
        case "EXTEND":
            return fromKind === "usecase" && toKind === "usecase";
        case "GENERALIZATION":
            return fromKind === toKind && (fromKind === "actor" || fromKind === "usecase");
        default:
            return false;
    }
}

/** All legal relation kinds for a pair of endpoint kinds, in canonical order. */
export function useCaseKindsFor(fromKind: UseCaseNodeKind, toKind: UseCaseNodeKind): UseCaseRelationKind[] {
    return USE_CASE_RELATION_KINDS.filter((kind) => useCaseKindAllowed(kind, fromKind, toKind));
}

/** zh-CN rejection reason when `kind` is not allowed between the endpoint kinds, or null when allowed. */
export function useCaseEndpointError(kind: UseCaseRelationKind, fromKind: UseCaseNodeKind, toKind: UseCaseNodeKind): string | null {
    if (useCaseKindAllowed(kind, fromKind, toKind)) {
        return null;
    }
    const short = USE_CASE_RELATION_SHORT_ZH[kind] ?? kind;
    switch (kind) {
        case "ASSOCIATION":
            return "「关联」只能从参与者指向用例";
        case "INCLUDE":
        case "EXTEND":
            return `「${short}」只能从用例指向用例`;
        case "GENERALIZATION":
            return "「泛化」只能从参与者指向参与者，或从用例指向用例";
        default:
            return `这两个元素之间不支持「${short}」`;
    }
}

/** Kind of a relation endpoint id: actor or use case (boundaries and unknown ids → null). */
export function useCaseNodeKind(useCase: Pick<UseCaseDiagram, "actors" | "useCases">, id: string | null | undefined): UseCaseNodeKind | null {
    if (id === null || id === undefined) {
        return null;
    }
    if (useCase.actors.some((actor) => actor.id === id)) {
        return "actor";
    }
    if (useCase.useCases.some((node) => node.id === id)) {
        return "usecase";
    }
    return null;
}

/** Display name of an actor / use case by id ("?" when missing). */
export function useCaseNodeDisplayName(useCase: Pick<UseCaseDiagram, "actors" | "useCases">, id: string): string {
    const actor = useCase.actors.find((candidate) => candidate.id === id);
    if (actor) {
        return actorDisplayName(actor);
    }
    const node = useCase.useCases.find((candidate) => candidate.id === id);
    return node ? useCaseDisplayName(node) : "?";
}

/** Existing relation with the same kind and direction, optionally ignoring one relation id. */
export function findDuplicateUseCaseRelation(
    useCase: Pick<UseCaseDiagram, "relations">,
    kind: UseCaseRelationKind,
    fromId: string,
    toId: string,
    ignoreId?: string
): UseCaseRelation | undefined {
    return useCase.relations.find(
        (relation) => relation.id !== ignoreId && relation.kind === kind && relation.fromId === fromId && relation.toId === toId
    );
}

/** zh-CN rejection reason for a duplicate use case relation (§20.1.2). */
export function duplicateUseCaseRelationMessage(
    useCase: Pick<UseCaseDiagram, "actors" | "useCases">,
    kind: UseCaseRelationKind,
    fromId: string,
    toId: string
): string {
    const fromName = useCaseNodeDisplayName(useCase, fromId);
    const toName = useCaseNodeDisplayName(useCase, toId);
    return `已存在相同的「${USE_CASE_RELATION_SHORT_ZH[kind] ?? kind}」关系（${fromName} → ${toName}）`;
}

/**
 * Endpoint rule check for creating / re-pointing a use case relation (drag linking, forms and
 * the kind picker share this). Returns the zh-CN reason or null when the link is legal.
 */
export function useCaseLinkError(
    useCase: Pick<UseCaseDiagram, "actors" | "useCases" | "relations">,
    kind: UseCaseRelationKind,
    fromId: string,
    toId: string,
    excludeId?: string
): string | null {
    if (!isUseCaseRelationKind(kind)) {
        return "未知的关系类型";
    }
    const fromKind = useCaseNodeKind(useCase, fromId);
    const toKind = useCaseNodeKind(useCase, toId);
    if (!fromKind || !toKind) {
        return "元素不存在";
    }
    if (fromId === toId) {
        return "不能连到自身";
    }
    const endpointError = useCaseEndpointError(kind, fromKind, toKind);
    if (endpointError !== null) {
        return endpointError;
    }
    if (findDuplicateUseCaseRelation(useCase, kind, fromId, toId, excludeId)) {
        return duplicateUseCaseRelationMessage(useCase, kind, fromId, toId);
    }
    return null;
}

export interface UseCaseLinkCandidate {
    ok: boolean;
    kind: UseCaseRelationKind;
    fromId: string;
    toId: string;
    /** zh-CN rejection reason; "" when ok. "no-target" when the pointer is not on an actor / use case. */
    reason: string;
}

/**
 * Default relation created by dragging the ＋ handle from a source actor / use case onto a target
 * (spec §20.5.4 / AC-263): actor→use case 关联; use case→actor 关联 reversed to actor→use case;
 * actor→actor 泛化; use case→use case 包含. Returns the candidate and rejection reason.
 */
export function useCaseLinkCandidate(
    useCase: Pick<UseCaseDiagram, "actors" | "useCases" | "relations">,
    srcKind: UseCaseNodeKind,
    sourceId: string,
    targetKind: UseCaseNodeKind | null,
    targetId: string | null
): UseCaseLinkCandidate {
    if (!targetKind || !targetId) {
        return { ok: false, kind: "ASSOCIATION", fromId: sourceId, toId: "", reason: "no-target" };
    }
    if (targetId === sourceId) {
        return { ok: false, kind: "ASSOCIATION", fromId: sourceId, toId: targetId, reason: "不能连到自身" };
    }
    let kind: UseCaseRelationKind;
    let fromId = sourceId;
    let toId = targetId;
    if (srcKind === "actor" && targetKind === "usecase") {
        kind = "ASSOCIATION";
    } else if (srcKind === "usecase" && targetKind === "actor") {
        kind = "ASSOCIATION";
        fromId = targetId;
        toId = sourceId;
    } else if (srcKind === "actor" && targetKind === "actor") {
        kind = "GENERALIZATION";
    } else {
        kind = "INCLUDE";
    }
    const error = useCaseLinkError(useCase, kind, fromId, toId);
    return { ok: error === null, kind, fromId, toId, reason: error ?? "" };
}

/** Text drawn on a relation label plate (spec §20.4.2): fixed «include» / «extend», optional association label, none for generalization. */
export function useCaseRelationLabelText(relation: Pick<UseCaseRelation, "kind" | "label">): string {
    if (relation.kind === "INCLUDE") {
        return "«include»";
    }
    if (relation.kind === "EXTEND") {
        return "«extend»";
    }
    if (relation.kind === "ASSOCIATION") {
        return (relation.label ?? "").trim();
    }
    return "";
}

/** Counts shown in the toolbar, model info and export dialog. */
export function useCaseCounts(useCase: Pick<UseCaseDiagram, "actors" | "boundaries" | "useCases" | "relations">): {
    actors: number;
    useCases: number;
    boundaries: number;
    relations: number;
} {
    return {
        actors: useCase.actors.length,
        useCases: useCase.useCases.length,
        boundaries: useCase.boundaries.length,
        relations: useCase.relations.length
    };
}

// ---- Normalization (§20.1.1, AC-239) ----

/**
 * Normalizes an arbitrary parsed value into a complete UseCaseDiagram. Never throws; drops
 * malformed entries, duplicate ids (shared namespace across actors / boundaries / use cases),
 * dangling boundary references, illegal / self / dangling / duplicate relations and invalid
 * layout overrides. Empty `layout` is omitted.
 */
export function normalizeUseCase(raw: unknown): UseCaseDiagram {
    const out: UseCaseDiagram = { actors: [], boundaries: [], useCases: [], relations: [] };
    if (!isObject(raw)) {
        return out;
    }
    const seen = new Set<string>();
    for (const item of Array.isArray(raw.actors) ? raw.actors : []) {
        if (!isObject(item)) {
            continue;
        }
        const id = asString(item.id);
        if (id === "" || seen.has(id)) {
            continue;
        }
        seen.add(id);
        out.actors.push({ id, name: sliceCodePoints(asString(item.name), USE_CASE_NAME_MAX) });
    }
    for (const item of Array.isArray(raw.boundaries) ? raw.boundaries : []) {
        if (!isObject(item)) {
            continue;
        }
        const id = asString(item.id);
        if (id === "" || seen.has(id)) {
            continue;
        }
        seen.add(id);
        out.boundaries.push({ id, name: sliceCodePoints(asString(item.name), USE_CASE_NAME_MAX) });
    }
    const boundaryIds = new Set(out.boundaries.map((boundary) => boundary.id));
    for (const item of Array.isArray(raw.useCases) ? raw.useCases : []) {
        if (!isObject(item)) {
            continue;
        }
        const id = asString(item.id);
        if (id === "" || seen.has(id)) {
            continue;
        }
        seen.add(id);
        const boundaryId = asNullableId(item.boundaryId);
        out.useCases.push({
            id,
            name: sliceCodePoints(asString(item.name), USE_CASE_NAME_MAX),
            boundaryId: boundaryId !== null && boundaryIds.has(boundaryId) ? boundaryId : null
        });
    }
    const nodeKinds = new Map<string, UseCaseNodeKind>();
    out.actors.forEach((actor) => nodeKinds.set(actor.id, "actor"));
    out.useCases.forEach((node) => nodeKinds.set(node.id, "usecase"));
    const seenRelationIds = new Set<string>();
    const seenRelationKeys = new Set<string>();
    for (const item of Array.isArray(raw.relations) ? raw.relations : []) {
        if (!isObject(item)) {
            continue;
        }
        const id = asString(item.id);
        if (id === "" || seenRelationIds.has(id)) {
            continue;
        }
        const kind = item.kind;
        if (!isUseCaseRelationKind(kind)) {
            continue;
        }
        const fromId = asString(item.fromId);
        const toId = asString(item.toId);
        const fromKind = nodeKinds.get(fromId);
        const toKind = nodeKinds.get(toId);
        if (!fromKind || !toKind || fromId === toId || !useCaseKindAllowed(kind, fromKind, toKind)) {
            continue;
        }
        const duplicateKey = `${kind}\u0000${fromId}\u0000${toId}`;
        if (seenRelationKeys.has(duplicateKey)) {
            continue;
        }
        seenRelationIds.add(id);
        seenRelationKeys.add(duplicateKey);
        out.relations.push({
            id,
            kind,
            fromId,
            toId,
            label: kind === "ASSOCIATION" ? sliceCodePoints(asString(item.label), USE_CASE_LABEL_MAX) : ""
        });
    }
    const rawLayout = isObject(raw.layout) ? raw.layout : null;
    if (rawLayout) {
        const actorIds = new Set(out.actors.map((actor) => actor.id));
        const useCaseIds = new Set(out.useCases.map((node) => node.id));
        const layout: UseCaseLayout = {};
        const readRecord = (source: unknown, ids: Set<string>): Record<string, UseCaseLayoutPoint> | null => {
            if (!isObject(source)) {
                return null;
            }
            const record: Record<string, UseCaseLayoutPoint> = {};
            for (const [id, value] of Object.entries(source)) {
                if (!ids.has(id) || !isObject(value)) {
                    continue;
                }
                const x = value.x;
                const y = value.y;
                if (typeof x !== "number" || !Number.isFinite(x) || typeof y !== "number" || !Number.isFinite(y)) {
                    continue;
                }
                record[id] = { x: clampCoord(x), y: clampCoord(y) };
            }
            return Object.keys(record).length > 0 ? record : null;
        };
        const actors = readRecord(rawLayout.actors, actorIds);
        const useCases = readRecord(rawLayout.useCases, useCaseIds);
        const readBoundaries = (source: unknown, ids: Set<string>): Record<string, UseCaseBoundaryLayoutOverride> | null => {
            if (!isObject(source)) {
                return null;
            }
            const record: Record<string, UseCaseBoundaryLayoutOverride> = {};
            for (const [id, value] of Object.entries(source)) {
                if (!ids.has(id) || !isObject(value)) {
                    continue;
                }
                const x = value.x;
                const y = value.y;
                if (typeof x !== "number" || !Number.isFinite(x) || typeof y !== "number" || !Number.isFinite(y)) {
                    continue;
                }
                const entry: UseCaseBoundaryLayoutOverride = { x: clampCoord(x), y: clampCoord(y) };
                const w = normalizeUseCaseBoundarySize(value.w);
                const h = normalizeUseCaseBoundarySize(value.h);
                if (w !== undefined) {
                    entry.w = w;
                }
                if (h !== undefined) {
                    entry.h = h;
                }
                record[id] = entry;
            }
            return Object.keys(record).length > 0 ? record : null;
        };
        const boundaries = readBoundaries(rawLayout.boundaries, boundaryIds);
        if (actors) {
            layout.actors = actors;
        }
        if (useCases) {
            layout.useCases = useCases;
        }
        if (boundaries) {
            layout.boundaries = boundaries;
        }
        if (layout.actors || layout.useCases || layout.boundaries) {
            out.layout = layout;
        }
    }
    return out;
}
