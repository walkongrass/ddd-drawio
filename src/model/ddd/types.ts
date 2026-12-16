/**
 * DDD modelling schema (technical plan v1.5 §3.3, product plan v4).
 *
 * One workspace holds one Model. Aggregates, domain services and aggregate
 * references live in flat top-level arrays; ownership is expressed only by
 * `contextId`. Array order is display order — there is no `order` field.
 */

// ---- Storage wrapper (metadata, not product fields, not shown in forms) ----

export interface ModelFile {
    schemaVersion: 1;
    rev: number;
    updatedAt: string;
    model: Model;
}

// ---- Top-level model: one Model per workspace ----

export interface Model {
    /** Required, <= 60 chars; default export file name. */
    name: string;
    description?: string;
    contexts: BoundedContext[];
    relationships: ContextRelationship[];
    aggregates: Aggregate[];
    domainServices: DomainService[];
    aggregateReferences: AggregateReference[];
    /** Optional: linked note (read-only jump, never written to). */
    noteRef?: { docId: string; hpath?: string };
}

// ---- Page 1: bounded context map ----

export type ContextType = "CORE" | "SUPPORTING" | "GENERIC";

export const CONTEXT_TYPES: readonly ContextType[] = ["CORE", "SUPPORTING", "GENERIC"];

export interface BoundedContext {
    /** Frontend-generated, globally unique, immutable after creation. */
    id: string;
    /** Required, <= 40 chars. */
    name: string;
    /** Short English name, e.g. Ordering. */
    code?: string;
    type: ContextType;
    responsibility?: string;
    team?: string;
}

export const RELATION_PATTERNS = [
    "PARTNERSHIP",
    "SHARED_KERNEL",
    "CUSTOMER_SUPPLIER",
    "CONFORMIST",
    "ANTICORRUPTION_LAYER",
    "OPEN_HOST_SERVICE",
    "PUBLISHED_LANGUAGE",
    "SEPARATE_WAYS"
] as const;

export type RelationPattern = (typeof RELATION_PATTERNS)[number];

export function isRelationPattern(value: unknown): value is RelationPattern {
    return typeof value === "string" && (RELATION_PATTERNS as readonly string[]).includes(value);
}

export interface ContextRelationship {
    id: string;
    /** Downstream / consumer (for symmetric patterns: participant A). */
    fromContextId: string;
    /** Upstream / supplier (for symmetric patterns: participant B). */
    toContextId: string;
    pattern: RelationPattern;
    /** Optional extra note on the edge, <= 30 chars (e.g. OHS + PL combo). */
    label?: string;
    note?: string;
}

// ---- Page 2: domain model ----

/** An aggregate is its aggregate root: there is no separate root object. */
export interface Aggregate {
    id: string;
    /** Required: owning context. */
    contextId: string;
    /** Required, <= 40 chars (aggregate root display name). */
    name: string;
    description?: string;
    /** Root key attributes "field: Type" — never drawn in the export. */
    attributes?: string[];
    /** Root methods "name(args): ReturnType" — never drawn in the export. */
    methods?: string[];
    entities: Entity[];
    valueObjects: ValueObject[];
    events: DomainEvent[];
    /** 0..1 repository per aggregate. */
    repository?: Repository | null;
    /** Invariants (drawn as bullet lines on the card). */
    invariants?: string[];
}

export interface Entity {
    id: string;
    /** Required, <= 40 chars. */
    name: string;
    description?: string;
    /** Never drawn in the export. */
    attributes?: string[];
    /** Never drawn in the export. */
    methods?: string[];
}

export interface ValueObject {
    id: string;
    /** Required, <= 40 chars. */
    name: string;
    description?: string;
    /** Never drawn in the export. */
    attributes?: string[];
    /** Never drawn in the export. */
    methods?: string[];
}

export interface DomainEvent {
    id: string;
    /** Required, <= 40 chars. */
    name: string;
    description?: string;
}

/** No id: at most one repository per aggregate; its cell id derives from the aggregate id. */
export interface Repository {
    /** Required, <= 40 chars. */
    name: string;
    description?: string;
}

/** Context-level domain service. */
export interface DomainService {
    id: string;
    /** Required: owning context. */
    contextId: string;
    /** Required, <= 40 chars. */
    name: string;
    description?: string;
    /** Aggregate ids it uses; drawn as a dashed "uses" arrow. */
    uses?: string[];
}

/** Aggregate-to-aggregate reference (same context only). */
export interface AggregateReference {
    id: string;
    /** Required: owning context. */
    contextId: string;
    /** Referencing aggregate. */
    fromAggregateId: string;
    /** Referenced aggregate. */
    toAggregateId: string;
    /** e.g. customerId (drawn as "引用 · label"). */
    label?: string;
    note?: string;
}

export const LIMITS = {
    modelName: 60,
    name: 40,
    label: 30,
    entry: 80
} as const;

/** Returns a fresh empty model. */
export function createEmptyModel(name = ""): Model {
    return {
        name,
        contexts: [],
        relationships: [],
        aggregates: [],
        domainServices: [],
        aggregateReferences: []
    };
}
