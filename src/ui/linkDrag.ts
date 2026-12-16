import { collectIds, createId } from "@/model/ddd/ids";
import {
    findAggregate,
    findContext,
    findRelationship,
    findService,
    hasRelationshipBetween,
    type PanelView,
    type Selection
} from "@/model/ddd/operations";
import type {
    Aggregate,
    AggregateReference,
    ContextRelationship,
    DomainService,
    Model,
    RelationPattern
} from "@/model/ddd/types";

/**
 * Pure helpers for the preview quick-link interaction (technical plan v1.5
 * §2.4 B / product plan v4 §2.6): node keys, drag threshold, link legality
 * (`canLink`), model mutations for creating/swapping/undoing a link, and the
 * popover state shape. No DOM access lives here.
 */

export type LinkNodeType = "ctx" | "agg" | "svc" | "ev";

export interface LinkNode {
    type: LinkNodeType;
    id: string;
}

/** Pointer travel (px) before a press on a node becomes a drag instead of a click. */
export const LINK_DRAG_THRESHOLD = 5;

export const DEFAULT_LINK_PATTERN: RelationPattern = "CUSTOMER_SUPPLIER";

export function nodeKey(node: LinkNode): string {
    return `${node.type}:${node.id}`;
}

export function parseNodeKey(key: string | null | undefined): LinkNode | null {
    const value = String(key ?? "");
    const separator = value.indexOf(":");
    if (separator <= 0) {
        return null;
    }
    const type = value.slice(0, separator);
    const id = value.slice(separator + 1);
    if ((type !== "ctx" && type !== "agg" && type !== "svc" && type !== "ev") || id === "") {
        return null;
    }
    return { type, id };
}

/** True once the pointer moved at least LINK_DRAG_THRESHOLD px from the press point. */
export function dragThresholdExceeded(x0: number, y0: number, x: number, y: number): boolean {
    return Math.hypot(x - x0, y - y0) >= LINK_DRAG_THRESHOLD;
}

export interface ClientPoint {
    x: number;
    y: number;
}

/** Pointer position of a completed link drag (client coordinates). */
export interface LinkDropPoint {
    clientX: number;
    clientY: number;
}

export interface ScreenRect {
    left: number;
    top: number;
    width: number;
    height: number;
}

export interface ViewBox {
    x: number;
    y: number;
    width: number;
    height: number;
}

/**
 * Converts a client (screen) point into SVG viewBox coordinates for an SVG
 * scaled with preserveAspectRatio="xMidYMid meet" inside `rect`.
 */
export function clientToViewBox(clientX: number, clientY: number, rect: ScreenRect, viewBox: ViewBox): ClientPoint {
    const scaleX = viewBox.width > 0 ? rect.width / viewBox.width : 1;
    const scaleY = viewBox.height > 0 ? rect.height / viewBox.height : 1;
    const scale = Math.min(scaleX, scaleY) || 1;
    const offsetX = (rect.width - viewBox.width * scale) / 2;
    const offsetY = (rect.height - viewBox.height * scale) / 2;
    return {
        x: viewBox.x + (clientX - rect.left - offsetX) / scale,
        y: viewBox.y + (clientY - rect.top - offsetY) / scale
    };
}

// ---- Legality checks ----

export interface LinkFailure {
    ok: false;
    code: string;
    /** zh-CN fallback message; the UI may localize by `code`. */
    reason: string;
}

export type LinkCheck =
    | { ok: true; kind: "relationship"; fromContextId: string; toContextId: string }
    | { ok: true; kind: "reference"; contextId: string; fromAggregateId: string; toAggregateId: string }
    | { ok: true; kind: "use"; serviceId: string; aggregateId: string }
    | LinkFailure;

export type LinkSuccess = Extract<LinkCheck, { ok: true }>;

function fail(code: string, reason: string): LinkFailure {
    return { ok: false, code, reason };
}

export const LINK_FAILURE_REASONS: Record<string, string> = {
    "node.missing": "节点不存在",
    self: "不能连到自身",
    "context.crossKind": "上下文只能与其他上下文连线",
    "relationship.duplicate": "这两个上下文之间已有关系（每对上下文仅允许 1 条）",
    "event.forbidden": "领域事件属于发出它的聚合，不能跨节点连线",
    "reference.crossContext": "仅限同一上下文内的聚合",
    "reference.duplicate": "这两个聚合之间已有同方向的引用（可在右侧表单修改，或反向再连）",
    "use.crossContext": "仅限同一上下文内的聚合",
    "use.duplicate": "该领域服务已使用这个聚合",
    unsupported: "这两个节点之间不支持连线"
};

function checkUse(model: Model, serviceId: string, aggregateId: string): LinkCheck {
    const service = findService(model, serviceId);
    const aggregate = findAggregate(model, aggregateId);
    if (!service || !aggregate) {
        return fail("node.missing", LINK_FAILURE_REASONS["node.missing"]);
    }
    if (aggregate.contextId !== service.contextId) {
        return fail("use.crossContext", LINK_FAILURE_REASONS["use.crossContext"]);
    }
    if ((service.uses ?? []).includes(aggregateId)) {
        return fail("use.duplicate", LINK_FAILURE_REASONS["use.duplicate"]);
    }
    return { ok: true, kind: "use", serviceId, aggregateId };
}

/**
 * Decides whether dragging `source` onto `target` may create a link in the
 * given view. Rules follow product plan v4 §2.6 (technical plan v1.5 §2.4 B):
 *
 * - context map: context → context, no self link, at most one relationship per
 *   (undirected) context pair;
 * - domain model: aggregate → aggregate (same context, no same-direction
 *   duplicate; the reverse direction is allowed), service ↔ aggregate (adds
 *   the aggregate to `uses`, no duplicates);
 * - domain events never take part in linking.
 */
export function canLink(
    view: PanelView,
    source: LinkNode,
    target: LinkNode,
    model: Model,
    domainCtxId: string
): LinkCheck {
    if (!source || !target) {
        return fail("node.missing", LINK_FAILURE_REASONS["node.missing"]);
    }
    if (view === "map") {
        if (source.type === "ev" || target.type === "ev") {
            return fail("event.forbidden", LINK_FAILURE_REASONS["event.forbidden"]);
        }
        if (source.type !== "ctx" || target.type !== "ctx") {
            if (source.type === "ctx" || target.type === "ctx") {
                return fail("context.crossKind", LINK_FAILURE_REASONS["context.crossKind"]);
            }
            return fail("unsupported", LINK_FAILURE_REASONS.unsupported);
        }
        if (source.id === target.id) {
            return fail("self", LINK_FAILURE_REASONS.self);
        }
        if (!findContext(model, source.id) || !findContext(model, target.id)) {
            return fail("node.missing", LINK_FAILURE_REASONS["node.missing"]);
        }
        if (hasRelationshipBetween(model, source.id, target.id)) {
            return fail("relationship.duplicate", LINK_FAILURE_REASONS["relationship.duplicate"]);
        }
        return { ok: true, kind: "relationship", fromContextId: source.id, toContextId: target.id };
    }

    // Domain model view
    if (source.type === "ctx" || target.type === "ctx") {
        return fail("unsupported", LINK_FAILURE_REASONS.unsupported);
    }
    if (source.type === "ev" || target.type === "ev") {
        return fail("event.forbidden", LINK_FAILURE_REASONS["event.forbidden"]);
    }
    if (source.type === "agg" && target.type === "agg") {
        if (source.id === target.id) {
            return fail("self", LINK_FAILURE_REASONS.self);
        }
        const from = findAggregate(model, source.id);
        const to = findAggregate(model, target.id);
        if (!from || !to) {
            return fail("node.missing", LINK_FAILURE_REASONS["node.missing"]);
        }
        if (from.contextId !== domainCtxId || to.contextId !== domainCtxId) {
            return fail("reference.crossContext", LINK_FAILURE_REASONS["reference.crossContext"]);
        }
        const duplicate = model.aggregateReferences.some(
            (reference) =>
                reference.contextId === domainCtxId &&
                reference.fromAggregateId === source.id &&
                reference.toAggregateId === target.id
        );
        if (duplicate) {
            return fail("reference.duplicate", LINK_FAILURE_REASONS["reference.duplicate"]);
        }
        return {
            ok: true,
            kind: "reference",
            contextId: domainCtxId,
            fromAggregateId: source.id,
            toAggregateId: target.id
        };
    }
    if (source.type === "svc" && target.type === "agg") {
        return checkUse(model, source.id, target.id);
    }
    if (source.type === "agg" && target.type === "svc") {
        return checkUse(model, target.id, source.id);
    }
    return fail("unsupported", LINK_FAILURE_REASONS.unsupported);
}

// ---- Popover state + creation ----

export type LinkPopoverKind = "relationship" | "reference" | "use";

export interface LinkPopoverState {
    kind: LinkPopoverKind;
    /** Relationship id / reference id / service id. */
    id: string;
    /** For "use": the aggregate appended to the service's uses[]. */
    aggId?: string;
    /** Drop position relative to the preview canvas. */
    x: number;
    y: number;
}

export interface LinkTarget {
    x: number;
    y: number;
}

export type LinkIdGen = (prefix: string, taken: Set<string>) => string;

export interface PerformLinkOptions {
    /** Relationship pattern to use for a new relationship (last chosen in the popover). */
    lastPattern?: RelationPattern;
    target: LinkTarget;
    idGen?: LinkIdGen;
}

export interface LinkToastInfo {
    kind: LinkPopoverKind;
    fromName: string;
    toName: string;
    /** For "use": true when the added aggregate is the service's anchor (first valid use). */
    anchored: boolean;
    /** For "use" when not anchored: the anchor aggregate that keeps the drawn arrow. */
    anchorName: string | null;
}

export interface LinkCreation {
    popover: LinkPopoverState;
    selection: Selection;
    toast: LinkToastInfo;
}

/** The aggregate a service is anchored to: the first valid entry of uses[] in the same context. */
export function serviceAnchorId(model: Model, service: DomainService): string | null {
    const contextAggregates = model.aggregates.filter((aggregate) => aggregate.contextId === service.contextId);
    return (service.uses ?? []).find((id) => contextAggregates.some((aggregate) => aggregate.id === id)) ?? null;
}

function rawName(value: string | undefined): string {
    return (value ?? "").trim();
}

/**
 * Applies a legal link to the model: creates the relationship / reference or
 * appends the aggregate to the service's uses[]. Returns the popover state and
 * the selection to focus.
 */
export function performLink(model: Model, check: LinkSuccess, options: PerformLinkOptions): LinkCreation {
    const idGen = options.idGen ?? createId;
    const taken = collectIds(model);
    const { x, y } = options.target;

    if (check.kind === "relationship") {
        const id = idGen("rel", taken);
        const relationship: ContextRelationship = {
            id,
            fromContextId: check.fromContextId,
            toContextId: check.toContextId,
            pattern: options.lastPattern ?? DEFAULT_LINK_PATTERN,
            label: ""
        };
        model.relationships.push(relationship);
        return {
            popover: { kind: "relationship", id, x, y },
            selection: { kind: "relationship", id },
            toast: {
                kind: "relationship",
                fromName: rawName(findContext(model, check.fromContextId)?.name),
                toName: rawName(findContext(model, check.toContextId)?.name),
                anchored: false,
                anchorName: null
            }
        };
    }

    if (check.kind === "reference") {
        const id = idGen("ref", taken);
        const reference: AggregateReference = {
            id,
            contextId: check.contextId,
            fromAggregateId: check.fromAggregateId,
            toAggregateId: check.toAggregateId,
            label: ""
        };
        model.aggregateReferences.push(reference);
        return {
            popover: { kind: "reference", id, x, y },
            selection: { kind: "reference", id },
            toast: {
                kind: "reference",
                fromName: rawName(findAggregate(model, check.fromAggregateId)?.name),
                toName: rawName(findAggregate(model, check.toAggregateId)?.name),
                anchored: false,
                anchorName: null
            }
        };
    }

    const service = findService(model, check.serviceId);
    if (!service) {
        throw new Error(`performLink: service not found: ${check.serviceId}`);
    }
    service.uses = Array.isArray(service.uses) ? service.uses : [];
    if (!service.uses.includes(check.aggregateId)) {
        service.uses.push(check.aggregateId);
    }
    const anchorId = serviceAnchorId(model, service);
    const anchored = anchorId === check.aggregateId;
    return {
        popover: { kind: "use", id: service.id, aggId: check.aggregateId, x, y },
        selection: { kind: "service", id: service.id },
        toast: {
            kind: "use",
            fromName: rawName(service.name),
            toName: rawName(findAggregate(model, check.aggregateId)?.name),
            anchored,
            anchorName: anchorId === null ? null : rawName(findAggregate(model, anchorId)?.name)
        }
    };
}

/** Writes a pattern chosen in the popover (or the relationship form). */
export function setRelationshipPattern(model: Model, id: string, pattern: RelationPattern): boolean {
    const relationship = findRelationship(model, id);
    if (!relationship) {
        return false;
    }
    relationship.pattern = pattern;
    return true;
}

/** Swaps the two ends of a relationship or reference; returns false for "use". */
export function swapLinkEnds(model: Model, popover: LinkPopoverState): boolean {
    if (popover.kind === "relationship") {
        const relationship = findRelationship(model, popover.id);
        if (!relationship) {
            return false;
        }
        const from = relationship.fromContextId;
        relationship.fromContextId = relationship.toContextId;
        relationship.toContextId = from;
        return true;
    }
    if (popover.kind === "reference") {
        const reference = model.aggregateReferences.find((item) => item.id === popover.id);
        if (!reference) {
            return false;
        }
        const from = reference.fromAggregateId;
        reference.fromAggregateId = reference.toAggregateId;
        reference.toAggregateId = from;
        return true;
    }
    return false;
}

/** Removes the link created by this drag ("撤销这条连线"). */
export function undoLink(model: Model, popover: LinkPopoverState): boolean {
    if (popover.kind === "relationship") {
        const before = model.relationships.length;
        model.relationships = model.relationships.filter((item) => item.id !== popover.id);
        return model.relationships.length !== before;
    }
    if (popover.kind === "reference") {
        const before = model.aggregateReferences.length;
        model.aggregateReferences = model.aggregateReferences.filter((item) => item.id !== popover.id);
        return model.aggregateReferences.length !== before;
    }
    const service = findService(model, popover.id);
    if (!service || popover.aggId === undefined) {
        return false;
    }
    const uses = service.uses ?? [];
    if (!uses.includes(popover.aggId)) {
        return false;
    }
    service.uses = uses.filter((id) => id !== popover.aggId);
    return true;
}

/** True when the object the popover points at still exists. */
export function popoverTargetExists(model: Model, popover: LinkPopoverState): boolean {
    if (popover.kind === "relationship") {
        return !!findRelationship(model, popover.id);
    }
    if (popover.kind === "reference") {
        return model.aggregateReferences.some((item) => item.id === popover.id);
    }
    const service = findService(model, popover.id);
    return !!service && popover.aggId !== undefined && (service.uses ?? []).includes(popover.aggId);
}

/** Writes the popover note input (relationship label / reference label). */
export function setLinkLabel(model: Model, popover: LinkPopoverState, label: string): boolean {
    if (popover.kind === "relationship") {
        const relationship = findRelationship(model, popover.id);
        if (!relationship) {
            return false;
        }
        relationship.label = label;
        return true;
    }
    if (popover.kind === "reference") {
        const reference = model.aggregateReferences.find((item) => item.id === popover.id);
        if (!reference) {
            return false;
        }
        reference.label = label;
        return true;
    }
    return false;
}

/** Name of a linkable aggregate in the model (raw, may be ""). */
export function aggregateRawName(aggregate: Aggregate | undefined): string {
    return rawName(aggregate?.name);
}
