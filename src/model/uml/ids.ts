import type { Model } from "./types";

let counter = 0;

/**
 * Generates a short, globally unique id for a new model object, e.g.
 * "pkg-m3k2x9a1b4c". `existing` is checked so a generated id never collides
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

/** Collects every object id in the model (packages, classifiers, relations, member lines, notes). */
export function collectIds(model: Model): Set<string> {
    const ids = new Set<string>();
    for (const pkg of model.packages) {
        ids.add(pkg.id);
    }
    for (const classifier of model.classifiers) {
        ids.add(classifier.id);
        for (const line of classifier.attributes) {
            ids.add(line.id);
        }
        for (const line of classifier.methods) {
            ids.add(line.id);
        }
    }
    for (const relation of model.relations) {
        ids.add(relation.id);
    }
    for (const note of model.notes ?? []) {
        ids.add(note.id);
    }
    if (model.useCase) {
        for (const actor of model.useCase.actors) {
            ids.add(actor.id);
        }
        for (const boundary of model.useCase.boundaries) {
            ids.add(boundary.id);
        }
        for (const node of model.useCase.useCases) {
            ids.add(node.id);
        }
        for (const relation of model.useCase.relations) {
            ids.add(relation.id);
        }
    }
    if (model.sequence) {
        for (const diagram of model.sequence) {
            ids.add(diagram.id);
            for (const participant of diagram.participants) {
                ids.add(participant.id);
            }
            for (const message of diagram.messages) {
                ids.add(message.id);
            }
            for (const note of diagram.notes ?? []) {
                ids.add(note.id);
            }
        }
    }
    return ids;
}

/** Collects ids in a single member list (for generating a unique line id). */
export function collectMemberIds(classifier: { attributes: { id: string }[]; methods: { id: string }[] }): Set<string> {
    const ids = new Set<string>();
    for (const line of classifier.attributes) {
        ids.add(line.id);
    }
    for (const line of classifier.methods) {
        ids.add(line.id);
    }
    return ids;
}
