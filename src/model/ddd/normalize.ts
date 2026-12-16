import {
    CONTEXT_TYPES,
    createEmptyModel,
    type Aggregate,
    type AggregateReference,
    type BoundedContext,
    type ContextRelationship,
    type ContextType,
    type DomainEvent,
    type DomainService,
    type Entity,
    type Model,
    type RelationPattern,
    type Repository,
    type ValueObject
} from "./types";

type Dict = Record<string, unknown>;

function isObject(value: unknown): value is Dict {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function asObject(value: unknown): Dict {
    return isObject(value) ? value : {};
}

function asString(value: unknown): string {
    return typeof value === "string" ? value : "";
}

function optionalString(value: unknown): string | undefined {
    return typeof value === "string" ? value : undefined;
}

function asArray(value: unknown): unknown[] {
    return Array.isArray(value) ? value : [];
}

function objects(value: unknown): Dict[] {
    return asArray(value).filter(isObject);
}

function stringList(value: unknown): string[] {
    return asArray(value).filter((item): item is string => typeof item === "string");
}

/**
 * Normalizes a free-text entry list (attributes, methods, invariants):
 * trims every entry, drops blanks, keeps order. Never truncates — entries
 * longer than 80 characters are reported as a soft warning by validate.
 */
export function normalizeEntries(list: unknown): string[] {
    const out: string[] = [];
    for (const item of asArray(list)) {
        if (typeof item !== "string") {
            continue;
        }
        const trimmed = item.trim();
        if (trimmed !== "") {
            out.push(trimmed);
        }
    }
    return out;
}

function normalizeContext(raw: Dict): BoundedContext {
    const type = raw.type;
    const context: BoundedContext = {
        id: asString(raw.id),
        name: asString(raw.name),
        type: (CONTEXT_TYPES as readonly string[]).includes(type as string)
            ? (type as ContextType)
            : "CORE"
    };
    const code = optionalString(raw.code);
    if (code !== undefined) {
        context.code = code;
    }
    const responsibility = optionalString(raw.responsibility);
    if (responsibility !== undefined) {
        context.responsibility = responsibility;
    }
    const team = optionalString(raw.team);
    if (team !== undefined) {
        context.team = team;
    }
    return context;
}

function normalizeRelationship(raw: Dict): ContextRelationship {
    const relationship: ContextRelationship = {
        id: asString(raw.id),
        fromContextId: asString(raw.fromContextId),
        toContextId: asString(raw.toContextId),
        // Invalid/missing patterns are kept as-is so validate can flag them.
        pattern: (typeof raw.pattern === "string" ? raw.pattern : "") as RelationPattern
    };
    const label = optionalString(raw.label);
    if (label !== undefined) {
        relationship.label = label;
    }
    const note = optionalString(raw.note);
    if (note !== undefined) {
        relationship.note = note;
    }
    return relationship;
}

function normalizeEntity(raw: Dict): Entity {
    const entity: Entity = {
        id: asString(raw.id),
        name: asString(raw.name),
        attributes: normalizeEntries(raw.attributes),
        methods: normalizeEntries(raw.methods)
    };
    const description = optionalString(raw.description);
    if (description !== undefined) {
        entity.description = description;
    }
    return entity;
}

function normalizeValueObject(raw: Dict): ValueObject {
    const valueObject: ValueObject = {
        id: asString(raw.id),
        name: asString(raw.name),
        attributes: normalizeEntries(raw.attributes),
        methods: normalizeEntries(raw.methods)
    };
    const description = optionalString(raw.description);
    if (description !== undefined) {
        valueObject.description = description;
    }
    return valueObject;
}

function normalizeEvent(raw: Dict): DomainEvent {
    const event: DomainEvent = {
        id: asString(raw.id),
        name: asString(raw.name)
    };
    const description = optionalString(raw.description);
    if (description !== undefined) {
        event.description = description;
    }
    return event;
}

function normalizeRepository(raw: unknown): Repository | null {
    if (!isObject(raw)) {
        return null;
    }
    const repository: Repository = { name: asString(raw.name) };
    const description = optionalString(raw.description);
    if (description !== undefined) {
        repository.description = description;
    }
    return repository;
}

function normalizeAggregate(raw: Dict): Aggregate {
    const aggregate: Aggregate = {
        id: asString(raw.id),
        contextId: asString(raw.contextId),
        name: asString(raw.name),
        attributes: normalizeEntries(raw.attributes),
        methods: normalizeEntries(raw.methods),
        entities: objects(raw.entities).map(normalizeEntity),
        valueObjects: objects(raw.valueObjects).map(normalizeValueObject),
        events: objects(raw.events).map(normalizeEvent),
        repository: normalizeRepository(raw.repository),
        invariants: normalizeEntries(raw.invariants)
    };
    const description = optionalString(raw.description);
    if (description !== undefined) {
        aggregate.description = description;
    }
    return aggregate;
}

function normalizeService(raw: Dict): DomainService {
    const service: DomainService = {
        id: asString(raw.id),
        contextId: asString(raw.contextId),
        name: asString(raw.name),
        uses: stringList(raw.uses)
    };
    const description = optionalString(raw.description);
    if (description !== undefined) {
        service.description = description;
    }
    return service;
}

function normalizeReference(raw: Dict): AggregateReference {
    const reference: AggregateReference = {
        id: asString(raw.id),
        contextId: asString(raw.contextId),
        fromAggregateId: asString(raw.fromAggregateId),
        toAggregateId: asString(raw.toAggregateId)
    };
    const label = optionalString(raw.label);
    if (label !== undefined) {
        reference.label = label;
    }
    const note = optionalString(raw.note);
    if (note !== undefined) {
        reference.note = note;
    }
    return reference;
}

/**
 * Normalizes arbitrary parsed JSON into a complete Model shape: missing
 * arrays become [], aggregates/entities/value objects get `attributes: []`
 * and `methods: []`, and free-text entries are trimmed with blanks dropped.
 * Unknown/invalid values are never silently repaired beyond shape defaults so
 * validate() can still report them (e.g. an invalid relation pattern).
 */
export function normalizeModel(input: unknown): Model {
    if (!isObject(input)) {
        return createEmptyModel();
    }
    const model: Model = {
        name: asString(input.name),
        contexts: objects(input.contexts).map(normalizeContext),
        relationships: objects(input.relationships).map(normalizeRelationship),
        aggregates: objects(input.aggregates).map(normalizeAggregate),
        domainServices: objects(input.domainServices).map(normalizeService),
        aggregateReferences: objects(input.aggregateReferences).map(normalizeReference)
    };
    const description = optionalString(input.description);
    if (description !== undefined) {
        model.description = description;
    }
    if (isObject(input.noteRef) && typeof input.noteRef.docId === "string" && input.noteRef.docId !== "") {
        const noteRef: { docId: string; hpath?: string } = { docId: input.noteRef.docId };
        const hpath = optionalString(input.noteRef.hpath);
        if (hpath !== undefined) {
            noteRef.hpath = hpath;
        }
        model.noteRef = noteRef;
    }
    return model;
}
