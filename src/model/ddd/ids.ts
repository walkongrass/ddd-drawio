import type { Model } from "./types";

let counter = 0;

/**
 * Generates a short, globally unique id for a new model object, e.g.
 * "ctx-m3k2x9a1b4c". `existing` is checked so a generated id never collides
 * with an id already present in the model (ids are immutable once created).
 */
export function createId(prefix: string, existing: Iterable<string> = []): string {
    const taken = existing instanceof Set ? existing : new Set(existing);
    for (;;) {
        counter = (counter + 1) % 46656;
        const candidate = `${prefix}-${Date.now().toString(36)}${counter.toString(36)}${Math.random().toString(36).slice(2, 5)}`;
        if (!taken.has(candidate)) {
            return candidate;
        }
    }
}

/** Collects every id-bearing object id in the model (for uniqueness checks). */
export function collectIds(model: Model): Set<string> {
    const ids = new Set<string>();
    for (const context of model.contexts) {
        ids.add(context.id);
    }
    for (const relationship of model.relationships) {
        ids.add(relationship.id);
    }
    for (const aggregate of model.aggregates) {
        ids.add(aggregate.id);
        for (const entity of aggregate.entities) {
            ids.add(entity.id);
        }
        for (const valueObject of aggregate.valueObjects) {
            ids.add(valueObject.id);
        }
        for (const event of aggregate.events) {
            ids.add(event.id);
        }
    }
    for (const service of model.domainServices) {
        ids.add(service.id);
    }
    for (const reference of model.aggregateReferences) {
        ids.add(reference.id);
    }
    return ids;
}
