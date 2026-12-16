import { collectIds, createId } from "./ids";
import type {
    Aggregate,
    AggregateReference,
    BoundedContext,
    ContextRelationship,
    DomainEvent,
    DomainService,
    Entity,
    Model,
    ValueObject
} from "./types";

// ---- Selection model (panel state; not stored in the model) ----

export type SelectionKind =
    | "context"
    | "relationship"
    | "aggregate"
    | "entity"
    | "vo"
    | "event"
    | "repo"
    | "service"
    | "reference";

export interface Selection {
    kind: SelectionKind;
    /** Object id; for a repository this is the fixed string "repo". */
    id: string;
    /** Owning aggregate id for entity / vo / event / repo selections. */
    agg?: string;
}

export type PanelView = "map" | "domain";

/** Lists whose order can be changed from the tree. */
export type MovableList =
    | "contexts"
    | "relationships"
    | "aggregates"
    | "services"
    | "references"
    | "entities"
    | "vos"
    | "events";

export interface ResolvedSelection {
    mapSel: Selection | null;
    domainSel: Selection | null;
    domainCtxId: string;
}

export function selectionKey(sel: Selection | null): string {
    if (!sel) {
        return "none";
    }
    return `${sel.kind}:${sel.agg ?? ""}:${sel.id}`;
}

// ---- Lookups ----

export function findContext(model: Model, id: string): BoundedContext | undefined {
    return model.contexts.find((context) => context.id === id);
}

export function findRelationship(model: Model, id: string): ContextRelationship | undefined {
    return model.relationships.find((relationship) => relationship.id === id);
}

export function findAggregate(model: Model, id: string | undefined): Aggregate | undefined {
    return id === undefined ? undefined : model.aggregates.find((aggregate) => aggregate.id === id);
}

export function findService(model: Model, id: string): DomainService | undefined {
    return model.domainServices.find((service) => service.id === id);
}

export function findReference(model: Model, id: string): AggregateReference | undefined {
    return model.aggregateReferences.find((reference) => reference.id === id);
}

export function findEntity(aggregate: Aggregate | undefined, id: string): Entity | undefined {
    return aggregate?.entities.find((entity) => entity.id === id);
}

export function findValueObject(aggregate: Aggregate | undefined, id: string): ValueObject | undefined {
    return aggregate?.valueObjects.find((valueObject) => valueObject.id === id);
}

export function findEvent(aggregate: Aggregate | undefined, id: string): DomainEvent | undefined {
    return aggregate?.events.find((event) => event.id === id);
}

/** Finds the aggregate that owns the given event (or undefined). */
export function findEventOwner(model: Model, eventId: string): Aggregate | undefined {
    return model.aggregates.find((aggregate) => aggregate.events.some((event) => event.id === eventId));
}

export function contextsOf(model: Model, contextId: string): {
    aggregates: Aggregate[];
    services: DomainService[];
    references: AggregateReference[];
} {
    return {
        aggregates: model.aggregates.filter((aggregate) => aggregate.contextId === contextId),
        services: model.domainServices.filter((service) => service.contextId === contextId),
        references: model.aggregateReferences.filter((reference) => reference.contextId === contextId)
    };
}

// ---- Selection resolution ----

/**
 * Resolves panel selections against the current model: a selection whose
 * object was deleted (or moved to another context) falls back to the first
 * context / first aggregate of the current context, or to null.
 */
export function resolveSelection(
    model: Model,
    mapSel: Selection | null,
    domainSel: Selection | null,
    domainCtxId: string
): ResolvedSelection {
    const contextExists = (id: string): boolean => model.contexts.some((context) => context.id === id);

    let nextMap: Selection | null = null;
    if (mapSel && mapSel.kind === "context" && contextExists(mapSel.id)) {
        nextMap = mapSel;
    } else if (mapSel && mapSel.kind === "relationship" && findRelationship(model, mapSel.id)) {
        nextMap = mapSel;
    }
    if (!nextMap) {
        nextMap = model.contexts.length > 0 ? { kind: "context", id: model.contexts[0].id } : null;
    }

    const ctxId = contextExists(domainCtxId) ? domainCtxId : (model.contexts[0]?.id ?? "");
    let nextDomain: Selection | null = null;
    if (domainSel && ctxId !== "") {
        const owner = findAggregate(model, domainSel.agg);
        let ok = false;
        switch (domainSel.kind) {
            case "aggregate":
                ok = findAggregate(model, domainSel.id)?.contextId === ctxId;
                break;
            case "entity":
                ok = owner?.contextId === ctxId && !!findEntity(owner, domainSel.id);
                break;
            case "vo":
                ok = owner?.contextId === ctxId && !!findValueObject(owner, domainSel.id);
                break;
            case "event":
                ok = owner?.contextId === ctxId && !!findEvent(owner, domainSel.id);
                break;
            case "repo":
                ok = owner?.contextId === ctxId && !!owner.repository;
                break;
            case "service":
                ok = model.domainServices.some((service) => service.id === domainSel!.id && service.contextId === ctxId);
                break;
            case "reference":
                ok = model.aggregateReferences.some((reference) => reference.id === domainSel!.id && reference.contextId === ctxId);
                break;
            default:
                ok = false;
        }
        if (ok) {
            nextDomain = domainSel;
        }
    }
    if (!nextDomain && ctxId !== "") {
        const first = model.aggregates.find((aggregate) => aggregate.contextId === ctxId);
        nextDomain = first ? { kind: "aggregate", id: first.id } : null;
    }
    return { mapSel: nextMap, domainSel: nextDomain, domainCtxId: ctxId };
}

// ---- Creation ----

export function addContext(model: Model, name: string, id: string = createId("ctx", collectIds(model))): BoundedContext {
    const context: BoundedContext = { id, name, type: "SUPPORTING" };
    model.contexts.push(context);
    return context;
}

export function hasRelationshipBetween(model: Model, a: string, b: string): boolean {
    return model.relationships.some(
        (relationship) =>
            (relationship.fromContextId === a && relationship.toContextId === b) ||
            (relationship.fromContextId === b && relationship.toContextId === a)
    );
}

/** First ordered pair of contexts that is not connected yet (array order). */
export function findFreeContextPair(model: Model): [BoundedContext, BoundedContext] | null {
    for (const from of model.contexts) {
        for (const to of model.contexts) {
            if (from.id === to.id) {
                continue;
            }
            if (!hasRelationshipBetween(model, from.id, to.id)) {
                return [from, to];
            }
        }
    }
    return null;
}

/** Adds a relationship on the first free pair (default CUSTOMER_SUPPLIER); null when all pairs are taken. */
export function addRelationship(
    model: Model,
    id: string = createId("rel", collectIds(model))
): ContextRelationship | null {
    const pair = findFreeContextPair(model);
    if (!pair) {
        return null;
    }
    const relationship: ContextRelationship = {
        id,
        fromContextId: pair[0].id,
        toContextId: pair[1].id,
        pattern: "CUSTOMER_SUPPLIER",
        label: "",
        note: ""
    };
    model.relationships.push(relationship);
    return relationship;
}

export function addAggregate(
    model: Model,
    contextId: string,
    name: string,
    id: string = createId("agg", collectIds(model))
): Aggregate {
    const aggregate: Aggregate = {
        id,
        contextId,
        name,
        description: "",
        attributes: [],
        methods: [],
        entities: [],
        valueObjects: [],
        events: [],
        repository: null,
        invariants: []
    };
    model.aggregates.push(aggregate);
    return aggregate;
}

export function addMember(
    model: Model,
    aggregateId: string,
    kind: "entity" | "vo" | "event",
    name: string
): Selection | null {
    const aggregate = findAggregate(model, aggregateId);
    if (!aggregate) {
        return null;
    }
    const taken = collectIds(model);
    if (kind === "entity") {
        const entity: Entity = { id: createId("ent", taken), name, description: "", attributes: [], methods: [] };
        aggregate.entities.push(entity);
        return { kind: "entity", id: entity.id, agg: aggregate.id };
    }
    if (kind === "vo") {
        const valueObject: ValueObject = { id: createId("vo", taken), name, description: "", attributes: [], methods: [] };
        aggregate.valueObjects.push(valueObject);
        return { kind: "vo", id: valueObject.id, agg: aggregate.id };
    }
    const event: DomainEvent = { id: createId("ev", taken), name, description: "" };
    aggregate.events.push(event);
    return { kind: "event", id: event.id, agg: aggregate.id };
}

/** Adds a repository to an aggregate that has none (0..1 per aggregate). */
export function addRepository(model: Model, aggregateId: string, name: string): boolean {
    const aggregate = findAggregate(model, aggregateId);
    if (!aggregate || aggregate.repository) {
        return false;
    }
    aggregate.repository = { name, description: "" };
    return true;
}

export function addService(
    model: Model,
    contextId: string,
    name: string,
    id: string = createId("svc", collectIds(model))
): DomainService {
    const service: DomainService = { id, contextId, name, description: "", uses: [] };
    model.domainServices.push(service);
    return service;
}

/** Adds a reference on the first aggregate pair of the context without a same-direction reference. */
export function addReference(
    model: Model,
    contextId: string,
    id: string = createId("ref", collectIds(model))
): AggregateReference | null {
    const aggregates = model.aggregates.filter((aggregate) => aggregate.contextId === contextId);
    for (const from of aggregates) {
        for (const to of aggregates) {
            if (from.id === to.id) {
                continue;
            }
            const taken = model.aggregateReferences.some(
                (reference) =>
                    reference.contextId === contextId &&
                    reference.fromAggregateId === from.id &&
                    reference.toAggregateId === to.id
            );
            if (!taken) {
                const reference: AggregateReference = {
                    id,
                    contextId,
                    fromAggregateId: from.id,
                    toAggregateId: to.id,
                    label: "",
                    note: ""
                };
                model.aggregateReferences.push(reference);
                return reference;
            }
        }
    }
    return null;
}

// ---- Duplication ----

export interface DuplicateOptions {
    /** Appended to the copied name, e.g. " 副本". */
    nameSuffix: string;
    /** Appended to a copied context code, e.g. "Copy". */
    codeSuffix?: string;
    /** Used when the source name is blank. */
    fallbackName?: string;
}

/** Deep-copies a context with a fresh id, appended to the end; returns the new id. */
export function duplicateContext(model: Model, id: string, options: DuplicateOptions): string | null {
    const source = findContext(model, id);
    if (!source) {
        return null;
    }
    const taken = collectIds(model);
    const copy = structuredClone(source);
    copy.id = createId("ctx", taken);
    copy.name = `${source.name.trim() !== "" ? source.name : (options.fallbackName ?? "")}${options.nameSuffix}`;
    const code = (source.code ?? "").trim();
    if (code !== "") {
        copy.code = `${code}${options.codeSuffix ?? ""}`;
    }
    model.contexts.push(copy);
    return copy.id;
}

/** Deep-copies an aggregate (all members get fresh ids), appended to the end; returns the new id. */
export function duplicateAggregate(model: Model, id: string, options: DuplicateOptions): string | null {
    const source = findAggregate(model, id);
    if (!source) {
        return null;
    }
    const taken = collectIds(model);
    const fresh = (prefix: string): string => {
        const next = createId(prefix, taken);
        taken.add(next);
        return next;
    };
    const copy = structuredClone(source);
    copy.id = fresh("agg");
    copy.name = `${source.name.trim() !== "" ? source.name : (options.fallbackName ?? "")}${options.nameSuffix}`;
    for (const entity of copy.entities) {
        entity.id = fresh("ent");
    }
    for (const valueObject of copy.valueObjects) {
        valueObject.id = fresh("vo");
    }
    for (const event of copy.events) {
        event.id = fresh("ev");
    }
    model.aggregates.push(copy);
    return copy.id;
}

// ---- Deletion ----

export function deleteContext(model: Model, id: string): void {
    model.contexts = model.contexts.filter((context) => context.id !== id);
    model.relationships = model.relationships.filter(
        (relationship) => relationship.fromContextId !== id && relationship.toContextId !== id
    );
    model.aggregates = model.aggregates.filter((aggregate) => aggregate.contextId !== id);
    model.domainServices = model.domainServices.filter((service) => service.contextId !== id);
    model.aggregateReferences = model.aggregateReferences.filter((reference) => reference.contextId !== id);
}

export function deleteRelationship(model: Model, id: string): void {
    model.relationships = model.relationships.filter((relationship) => relationship.id !== id);
}

export function deleteAggregate(model: Model, id: string): void {
    model.aggregates = model.aggregates.filter((aggregate) => aggregate.id !== id);
    model.aggregateReferences = model.aggregateReferences.filter(
        (reference) => reference.fromAggregateId !== id && reference.toAggregateId !== id
    );
    for (const service of model.domainServices) {
        if (service.uses) {
            service.uses = service.uses.filter((aggregateId) => aggregateId !== id);
        }
    }
}

export function deleteMember(model: Model, aggregateId: string, kind: "entity" | "vo" | "event", id: string): void {
    const aggregate = findAggregate(model, aggregateId);
    if (!aggregate) {
        return;
    }
    if (kind === "entity") {
        aggregate.entities = aggregate.entities.filter((entity) => entity.id !== id);
    } else if (kind === "vo") {
        aggregate.valueObjects = aggregate.valueObjects.filter((valueObject) => valueObject.id !== id);
    } else {
        aggregate.events = aggregate.events.filter((event) => event.id !== id);
    }
}

export function deleteRepository(model: Model, aggregateId: string): void {
    const aggregate = findAggregate(model, aggregateId);
    if (aggregate) {
        aggregate.repository = null;
    }
}

export function deleteService(model: Model, id: string): void {
    model.domainServices = model.domainServices.filter((service) => service.id !== id);
}

export function deleteReference(model: Model, id: string): void {
    model.aggregateReferences = model.aggregateReferences.filter((reference) => reference.id !== id);
}

export function deleteSelection(model: Model, sel: Selection): void {
    switch (sel.kind) {
        case "context":
            deleteContext(model, sel.id);
            break;
        case "relationship":
            deleteRelationship(model, sel.id);
            break;
        case "aggregate":
            deleteAggregate(model, sel.id);
            break;
        case "entity":
        case "vo":
        case "event":
            if (sel.agg !== undefined) {
                deleteMember(model, sel.agg, sel.kind, sel.id);
            }
            break;
        case "repo":
            if (sel.agg !== undefined) {
                deleteRepository(model, sel.agg);
            }
            break;
        case "service":
            deleteService(model, sel.id);
            break;
        case "reference":
            deleteReference(model, sel.id);
            break;
    }
}

/**
 * Counts what a delete would cascade to, so the confirmation dialog can name
 * the affected items before anything is removed.
 */
export interface DeleteImpact {
    target: Selection;
    /** Display name of the object being deleted (for the confirmation text). */
    name: string;
    /** Relationship endpoints / reference endpoints (when applicable). */
    fromName?: string;
    toName?: string;
    aggregates: number;
    services: number;
    relationships: number;
    entities: number;
    valueObjects: number;
    events: number;
    hasRepository: boolean;
}

export function getDeleteImpact(model: Model, sel: Selection): DeleteImpact {
    const impact: DeleteImpact = {
        target: sel,
        name: "",
        aggregates: 0,
        services: 0,
        relationships: 0,
        entities: 0,
        valueObjects: 0,
        events: 0,
        hasRepository: false
    };
    switch (sel.kind) {
        case "context": {
            const context = findContext(model, sel.id);
            impact.name = context?.name ?? "";
            impact.aggregates = model.aggregates.filter((aggregate) => aggregate.contextId === sel.id).length;
            impact.services = model.domainServices.filter((service) => service.contextId === sel.id).length;
            impact.relationships = model.relationships.filter(
                (relationship) => relationship.fromContextId === sel.id || relationship.toContextId === sel.id
            ).length;
            break;
        }
        case "relationship": {
            const relationship = findRelationship(model, sel.id);
            if (relationship) {
                impact.fromName = findContext(model, relationship.fromContextId)?.name ?? "";
                impact.toName = findContext(model, relationship.toContextId)?.name ?? "";
                impact.name = `${impact.fromName} → ${impact.toName}`;
            }
            break;
        }
        case "aggregate": {
            const aggregate = findAggregate(model, sel.id);
            if (aggregate) {
                impact.name = aggregate.name;
                impact.entities = aggregate.entities.length;
                impact.valueObjects = aggregate.valueObjects.length;
                impact.events = aggregate.events.length;
                impact.hasRepository = !!aggregate.repository;
            }
            break;
        }
        case "entity": {
            impact.name = findEntity(findAggregate(model, sel.agg), sel.id)?.name ?? "";
            break;
        }
        case "vo": {
            impact.name = findValueObject(findAggregate(model, sel.agg), sel.id)?.name ?? "";
            break;
        }
        case "event": {
            impact.name = findEvent(findAggregate(model, sel.agg), sel.id)?.name ?? "";
            break;
        }
        case "repo": {
            impact.name = findAggregate(model, sel.agg)?.repository?.name ?? "";
            break;
        }
        case "service": {
            impact.name = findService(model, sel.id)?.name ?? "";
            break;
        }
        case "reference": {
            const reference = findReference(model, sel.id);
            if (reference) {
                impact.fromName = findAggregate(model, reference.fromAggregateId)?.name ?? "";
                impact.toName = findAggregate(model, reference.toAggregateId)?.name ?? "";
                impact.name = `${impact.fromName} → ${impact.toName}`;
            }
            break;
        }
    }
    return impact;
}

// ---- Ordering ----

function swapInPlace<T>(list: T[], index: number, dir: -1 | 1): boolean {
    const target = index + dir;
    if (index < 0 || target < 0 || target >= list.length) {
        return false;
    }
    const temp = list[index];
    list[index] = list[target];
    list[target] = temp;
    return true;
}

function moveScoped<T extends { id: string; contextId: string }>(
    list: T[],
    contextId: string,
    id: string,
    dir: -1 | 1
): boolean {
    const scoped = list.filter((item) => item.contextId === contextId);
    const index = scoped.findIndex((item) => item.id === id);
    const neighbour = scoped[index + dir];
    if (index < 0 || neighbour === undefined) {
        return false;
    }
    const a = list.indexOf(scoped[index]);
    const b = list.indexOf(neighbour);
    const temp = list[a];
    list[a] = list[b];
    list[b] = temp;
    return true;
}

/**
 * Moves one item up or down inside its list. Context-scoped lists
 * (aggregates, services, references) are reordered among the items of the
 * same context; members are reordered inside their aggregate. Returns false
 * at the edges (and for unknown targets).
 */
export function moveEntry(
    model: Model,
    contextId: string,
    list: MovableList,
    id: string,
    dir: -1 | 1,
    aggregateId?: string
): boolean {
    switch (list) {
        case "contexts":
            return swapInPlace(model.contexts, model.contexts.findIndex((context) => context.id === id), dir);
        case "relationships":
            return swapInPlace(model.relationships, model.relationships.findIndex((relationship) => relationship.id === id), dir);
        case "aggregates":
            return moveScoped(model.aggregates, contextId, id, dir);
        case "services":
            return moveScoped(model.domainServices, contextId, id, dir);
        case "references":
            return moveScoped(model.aggregateReferences, contextId, id, dir);
        case "entities":
        case "vos":
        case "events": {
            const aggregate = findAggregate(model, aggregateId);
            if (!aggregate) {
                return false;
            }
            const items =
                list === "entities" ? aggregate.entities : list === "vos" ? aggregate.valueObjects : aggregate.events;
            return swapInPlace(items, items.findIndex((item) => item.id === id), dir);
        }
    }
}

/** Splits a textarea value into trimmed, non-empty lines (invariants). */
export function splitLines(text: string): string[] {
    return String(text ?? "")
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line !== "");
}
