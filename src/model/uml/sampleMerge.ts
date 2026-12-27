/**
 * 0.13.0 (spec v1.18 §26.2, task #150): 「加载示例」 = incremental merge, not replace.
 *
 * Pure function `mergeSampleModel(current, sample?)` returns a new Model in which the sample
 * (class diagram + use case diagram + sequence diagrams) is added as NEW content:
 * - existing objects (packages / classifiers / relations / notes / use case elements / sequence
 *   diagrams) and their layout overrides, bend points and notes are never deleted, renamed,
 *   moved or re-laid-out;
 * - a diagram that is currently empty receives the sample as-is (no layout override written);
 * - all three diagrams empty → the whole project becomes the sample (project name kept);
 * - ids: sample ids that do not collide with an existing id are kept; colliding ones are
 *   remapped through `createId(prefix, taken)` and every reference follows the shared idMap;
 * - names: only NEW objects get a ` 2` / ` 3` suffix (per namespace, ≤ 40 code points);
 * - placement: when a diagram already has content, the new block is placed below the existing
 *   content (y = existing world maxY + 2 × gap, x aligned with the existing world minX) and the
 *   new geometry is written as layout overrides (class: root packages {x,y} + classifiers
 *   relative; use case: existing automatic elements are pinned first, then new actors /
 *   boundary overrides go below); sequence diagrams are appended to `model.sequence`.
 *
 * The returned model is a fresh deep clone — neither input is mutated. One merge is meant to be
 * applied as a single `store.update` (one undo step) by the caller.
 */

import { CLASS_GEOM, computeClassLayout } from "@/model/drawio/classLayout";
import { UC_GEOM, computeUseCaseLayout } from "@/model/drawio/useCaseLayout";
import { collectIds, createId } from "./ids";
import { createFullSampleModel } from "./sample";
import { hasSequenceContent } from "./sequence";
import { hasUseCaseContent } from "./useCase";
import type {
    ActorNode,
    ClassRelation,
    Classifier,
    ClassifierLayoutOverride,
    Model,
    ModelLayout,
    Note,
    PackageLayoutOverride,
    PackageNode,
    SeqMessage,
    SeqNote,
    SeqParticipant,
    SequenceDiagram,
    SystemBoundary,
    UseCaseBoundaryLayoutOverride,
    UseCaseDiagram,
    UseCaseNode,
    UseCaseRelation
} from "./types";

/** Name limit shared by bounded contexts / classifiers / use case elements / sequence diagram names. */
export const MERGE_NAME_MAX = 40;

export interface SampleMergeSummary {
    /** New bounded contexts (root packages). */
    packages: number;
    /** New classes / interfaces. */
    classifiers: number;
    /** New class-diagram relations. */
    relations: number;
    /** New class-diagram notes. */
    notes: number;
    ucActors: number;
    ucBoundaries: number;
    ucUseCases: number;
    ucRelations: number;
    /** New use case diagram elements = actors + boundaries + use cases. */
    ucElements: number;
    seqDiagrams: number;
    seqParticipants: number;
    seqMessages: number;
    seqNotes: number;
}

export interface SampleMergeResult {
    model: Model;
    summary: SampleMergeSummary;
    /** True when all three diagrams were empty (whole project = sample, no layout override written). */
    wasEmpty: boolean;
}

function sliceCodePoints(value: string, max: number): string {
    const chars = Array.from(value ?? "");
    return chars.length > max ? chars.slice(0, max).join("") : (value ?? "");
}

/**
 * Returns `name` when free in `takenNames`; otherwise appends ` 2`, ` 3`, … keeping the whole
 * candidate within `MERGE_NAME_MAX` code points. The chosen name is added to `takenNames`.
 */
function uniqueName(name: string, takenNames: Set<string>): string {
    const base = name ?? "";
    if (!takenNames.has(base)) {
        takenNames.add(base);
        return base;
    }
    for (let n = 2; ; n += 1) {
        const suffix = ` ${n}`;
        const budget = Math.max(1, MERGE_NAME_MAX - Array.from(suffix).length);
        const candidate = `${sliceCodePoints(base, budget)}${suffix}`;
        if (!takenNames.has(candidate)) {
            takenNames.add(candidate);
            return candidate;
        }
    }
}

function emptySummary(): SampleMergeSummary {
    return {
        packages: 0,
        classifiers: 0,
        relations: 0,
        notes: 0,
        ucActors: 0,
        ucBoundaries: 0,
        ucUseCases: 0,
        ucRelations: 0,
        ucElements: 0,
        seqDiagrams: 0,
        seqParticipants: 0,
        seqMessages: 0,
        seqNotes: 0
    };
}

/** Empty-project rule (same as ModelPanel `isEmptyAll`): no packages/classifiers, no use case content, no sequence content. */
export function isProjectEmpty(model: Model): boolean {
    const classEmpty = model.packages.length === 0 && model.classifiers.length === 0;
    return classEmpty && !hasUseCaseContent(model.useCase) && !hasSequenceContent(model.sequence);
}

/** Sample clone with its summary counted from the sample itself. */
function summarizeSample(sample: Model): SampleMergeSummary {
    const summary = emptySummary();
    summary.packages = sample.packages.length;
    summary.classifiers = sample.classifiers.length;
    summary.relations = sample.relations.length;
    summary.notes = (sample.notes ?? []).length;
    const uc = sample.useCase;
    if (uc) {
        summary.ucActors = uc.actors.length;
        summary.ucBoundaries = uc.boundaries.length;
        summary.ucUseCases = uc.useCases.length;
        summary.ucRelations = uc.relations.length;
        summary.ucElements = uc.actors.length + uc.boundaries.length + uc.useCases.length;
    }
    for (const diagram of sample.sequence ?? []) {
        if (diagram.participants.length === 0) {
            continue;
        }
        summary.seqDiagrams += 1;
        summary.seqParticipants += diagram.participants.length;
        summary.seqMessages += diagram.messages.length;
        summary.seqNotes += (diagram.notes ?? []).length;
    }
    return summary;
}

/**
 * Merges the sample model into `current` and returns the merged model + increment counts.
 * `sample` defaults to `createFullSampleModel()` (class + use case + sequence samples).
 */
export function mergeSampleModel(current: Model, sample: Model = createFullSampleModel()): SampleMergeResult {
    const currentClone = structuredClone(current);
    const sampleClone = structuredClone(sample);

    // ---- All three diagrams empty → whole project = sample (name kept, no layout override) ----
    if (isProjectEmpty(currentClone)) {
        const model = sampleClone;
        model.name = currentClone.name;
        return { model, summary: summarizeSample(sampleClone), wasEmpty: true };
    }

    const out = currentClone;
    const taken = collectIds(out);
    const idMap = new Map<string, string>();

    /** Remaps a sample id only when it collides with an existing / already-claimed id. */
    const remap = (id: string, prefix: string): string => {
        const key = String(id);
        const existing = idMap.get(key);
        if (existing !== undefined) {
            return existing;
        }
        let next: string;
        if (taken.has(key)) {
            next = createId(prefix, taken);
        } else {
            next = key;
        }
        taken.add(next);
        idMap.set(key, next);
        return next;
    };

    const summary = emptySummary();

    // =====================================================================
    // 1) Class diagram
    // =====================================================================
    const classEmpty = out.packages.length === 0 && out.classifiers.length === 0;
    const sPackages = sampleClone.packages;
    const sClassifiers = sampleClone.classifiers;
    const sRelations = sampleClone.relations;
    const sNotes = sampleClone.notes ?? [];
    if (sPackages.length > 0 || sClassifiers.length > 0) {
        const pkgNames = new Set(out.packages.map((pkg) => pkg.name));
        const clsNames = new Set(out.classifiers.map((classifier) => classifier.name));

        // Remap ids first (all sample objects claim ids before any reference is resolved).
        const pkgIdMap = new Map<string, string>();
        const clsIdMap = new Map<string, string>();
        for (const pkg of sPackages) {
            pkgIdMap.set(pkg.id, remap(pkg.id, "pkg"));
        }
        for (const classifier of sClassifiers) {
            clsIdMap.set(classifier.id, remap(classifier.id, "n"));
            for (const line of classifier.attributes) {
                remap(line.id, "m");
            }
            for (const line of classifier.methods) {
                remap(line.id, "m");
            }
        }
        for (const relation of sRelations) {
            remap(relation.id, "e");
        }
        for (const note of sNotes) {
            remap(note.id, "nt");
        }

        // New packages / classifiers / relations / notes built from the remapped ids.
        const newPackages: PackageNode[] = sPackages.map((pkg) => ({
            id: pkgIdMap.get(pkg.id)!,
            parentId: pkg.parentId !== null && pkgIdMap.has(pkg.parentId) ? pkgIdMap.get(pkg.parentId)! : null,
            name: uniqueName(pkg.name, pkgNames)
        }));
        const newClassifiers: Classifier[] = sClassifiers.map((classifier) => ({
            id: clsIdMap.get(classifier.id)!,
            kind: classifier.kind,
            packageId: classifier.packageId !== null && pkgIdMap.has(classifier.packageId) ? pkgIdMap.get(classifier.packageId)! : null,
            name: uniqueName(classifier.name, clsNames),
            abstract: classifier.kind === "class" && classifier.abstract === true,
            attributes: classifier.attributes.map((line) => ({ id: idMap.get(line.id)!, text: line.text })),
            methods: classifier.methods.map((line) => ({ id: idMap.get(line.id)!, text: line.text }))
        }));
        const newRelations: ClassRelation[] = sRelations.map((relation) => {
            const next: ClassRelation = {
                id: idMap.get(relation.id)!,
                kind: relation.kind,
                fromId: clsIdMap.get(relation.fromId) ?? relation.fromId,
                toId: clsIdMap.get(relation.toId) ?? relation.toId,
                label: relation.label,
                fromMultiplicity: relation.fromMultiplicity,
                toMultiplicity: relation.toMultiplicity
            };
            if (relation.associationClassId !== undefined && relation.associationClassId !== null && relation.associationClassId !== "") {
                next.associationClassId = clsIdMap.get(relation.associationClassId) ?? relation.associationClassId;
            }
            if (relation.lineStyle !== undefined) {
                next.lineStyle = relation.lineStyle;
            }
            return next;
        });
        const newNotes: Note[] = [];
        for (const note of sNotes) {
            let targetId: string | undefined;
            if (note.targetKind === "classifier") {
                targetId = clsIdMap.get(note.targetId);
            } else if (note.targetKind === "package") {
                targetId = pkgIdMap.get(note.targetId);
            } else {
                targetId = idMap.get(note.targetId);
            }
            if (targetId === undefined) {
                continue;
            }
            newNotes.push({ id: idMap.get(note.id)!, text: note.text, targetKind: note.targetKind, targetId });
        }

        if (classEmpty) {
            // Empty class diagram → the sample is appended as-is, no layout override (same as the old single load).
            out.packages.push(...newPackages);
            out.classifiers.push(...newClassifiers);
            out.relations.push(...newRelations);
            if (newNotes.length > 0) {
                out.notes = [...(out.notes ?? []), ...newNotes];
            }
            summary.packages += newPackages.length;
            summary.classifiers += newClassifiers.length;
            summary.relations += newRelations.length;
            summary.notes += newNotes.length;
        } else {
            // Non-empty class diagram: the sample's own layout is computed in isolation, then the
            // whole block is translated below the existing content and written as overrides.
            const sampleClassModel: Model = {
                name: sampleClone.name,
                packages: sPackages,
                classifiers: sClassifiers,
                relations: sRelations,
                ...(sNotes.length > 0 ? { notes: sNotes } : {})
            };
            const sampleLayout = computeClassLayout(sampleClassModel, "zh");
            const sShift = sampleLayout.shift;
            let sMinX = Infinity;
            let sMinY = Infinity;
            for (const box of [...Object.values(sampleLayout.pkgBoxes), ...Object.values(sampleLayout.boxes)]) {
                sMinX = Math.min(sMinX, box.x - sShift.x);
                sMinY = Math.min(sMinY, box.y - sShift.y);
            }
            if (!Number.isFinite(sMinX) || !Number.isFinite(sMinY)) {
                sMinX = 0;
                sMinY = 0;
            }

            const curLayout = computeClassLayout(out, "zh");
            const cShift = curLayout.shift;
            let cMinX = Infinity;
            let cMaxY = -Infinity;
            const includeCurrent = (box: { x: number; y: number; w: number; h: number } | undefined): void => {
                if (!box) {
                    return;
                }
                cMinX = Math.min(cMinX, box.x - cShift.x);
                cMaxY = Math.max(cMaxY, box.y - cShift.y + box.h);
            };
            Object.values(curLayout.pkgBoxes).forEach(includeCurrent);
            Object.values(curLayout.boxes).forEach(includeCurrent);
            Object.values(curLayout.noteBoxes).forEach(includeCurrent);
            if (!Number.isFinite(cMinX) || !Number.isFinite(cMaxY)) {
                cMinX = 0;
                cMaxY = 0;
            }
            const blockLeft = Math.round(cMinX);
            const blockTop = Math.round(cMaxY + 2 * CLASS_GEOM.ROOT_GAP);
            const dx = blockLeft - sMinX;
            const dy = blockTop - sMinY;

            const layout: ModelLayout = out.layout ?? {};
            out.layout = layout;
            const pkgOverrides: Record<string, PackageLayoutOverride> = layout.packages ?? {};
            const clsOverrides: Record<string, ClassifierLayoutOverride> = layout.classifiers ?? {};
            layout.packages = pkgOverrides;
            layout.classifiers = clsOverrides;

            for (const pkg of sPackages) {
                const newId = pkgIdMap.get(pkg.id)!;
                const sb = sampleLayout.pkgBoxes[pkg.id];
                if (!sb) {
                    continue;
                }
                const parentBox = pkg.parentId !== null ? sampleLayout.pkgBoxes[pkg.parentId] : undefined;
                if (parentBox) {
                    // Nested sample package: relative to its parent's frame.
                    pkgOverrides[newId] = { x: Math.round(sb.x - parentBox.x), y: Math.round(sb.y - parentBox.y) };
                } else {
                    pkgOverrides[newId] = { x: Math.round(sb.x - sShift.x + dx), y: Math.round(sb.y - sShift.y + dy) };
                }
            }
            for (const classifier of sClassifiers) {
                const newId = clsIdMap.get(classifier.id)!;
                const nb = sampleLayout.boxes[classifier.id];
                if (!nb) {
                    continue;
                }
                const parentBox = classifier.packageId !== null ? sampleLayout.pkgBoxes[classifier.packageId] : undefined;
                if (parentBox) {
                    // Inside a package: relative to the package's effective frame (top-left).
                    clsOverrides[newId] = { x: Math.round(nb.x - parentBox.x), y: Math.round(nb.y - parentBox.y) };
                } else {
                    clsOverrides[newId] = { x: Math.round(nb.x - sShift.x + dx), y: Math.round(nb.y - sShift.y + dy) };
                }
            }

            out.packages.push(...newPackages);
            out.classifiers.push(...newClassifiers);
            out.relations.push(...newRelations);
            if (newNotes.length > 0) {
                out.notes = [...(out.notes ?? []), ...newNotes];
            }
            summary.packages += newPackages.length;
            summary.classifiers += newClassifiers.length;
            summary.relations += newRelations.length;
            summary.notes += newNotes.length;
        }
    }

    // =====================================================================
    // 2) Use case diagram
    // =====================================================================
    const sUc = sampleClone.useCase;
    if (sUc && hasUseCaseContent(sUc)) {
        const curUcEmpty = !hasUseCaseContent(out.useCase);
        const beforeUc: UseCaseDiagram = out.useCase ?? { actors: [], boundaries: [], useCases: [], relations: [] };

        // Remap ids of the sample use case elements first.
        const actorIdMap = new Map<string, string>();
        const boundaryIdMap = new Map<string, string>();
        const ucIdMap = new Map<string, string>();
        for (const actor of sUc.actors) {
            actorIdMap.set(actor.id, remap(actor.id, "ac"));
        }
        for (const boundary of sUc.boundaries) {
            boundaryIdMap.set(boundary.id, remap(boundary.id, "sb"));
        }
        for (const node of sUc.useCases) {
            ucIdMap.set(node.id, remap(node.id, "uc"));
        }
        for (const relation of sUc.relations) {
            remap(relation.id, "ur");
        }

        const actorNames = new Set(beforeUc.actors.map((actor) => actor.name));
        const boundaryNames = new Set(beforeUc.boundaries.map((boundary) => boundary.name));
        const useCaseNames = new Set(beforeUc.useCases.map((node) => node.name));

        const newActors: ActorNode[] = sUc.actors.map((actor) => ({
            id: actorIdMap.get(actor.id)!,
            name: uniqueName(actor.name, actorNames)
        }));
        const newBoundaries: SystemBoundary[] = sUc.boundaries.map((boundary) => ({
            id: boundaryIdMap.get(boundary.id)!,
            name: uniqueName(boundary.name, boundaryNames)
        }));
        const newUseCases: UseCaseNode[] = sUc.useCases.map((node) => ({
            id: ucIdMap.get(node.id)!,
            name: uniqueName(node.name, useCaseNames),
            boundaryId: node.boundaryId !== null && boundaryIdMap.has(node.boundaryId) ? boundaryIdMap.get(node.boundaryId)! : null
        }));
        const newUcRelations: UseCaseRelation[] = [];
        for (const relation of sUc.relations) {
            const fromId = actorIdMap.get(relation.fromId) ?? ucIdMap.get(relation.fromId);
            const toId = actorIdMap.get(relation.toId) ?? ucIdMap.get(relation.toId);
            if (fromId === undefined || toId === undefined) {
                continue;
            }
            newUcRelations.push({
                id: idMap.get(relation.id)!,
                kind: relation.kind,
                fromId,
                toId,
                label: relation.label
            });
        }

        if (curUcEmpty) {
            // Empty use case diagram → append as-is, no layout override.
            out.useCase = {
                actors: newActors,
                boundaries: newBoundaries,
                useCases: newUseCases,
                relations: newUcRelations
            };
            if (beforeUc.layout) {
                out.useCase.layout = beforeUc.layout;
            }
        } else {
            // Non-empty: pin existing automatic elements at their current world positions so the
            // global actor-column / content-start coupling cannot move them once the new actors
            // and boundary are appended; then place the new block below existing content.
            const before = computeUseCaseLayout(beforeUc, {});
            const shB = before.shift;
            const existingLayout = beforeUc.layout ?? {};
            const actorOv: Record<string, { x: number; y: number }> = { ...(existingLayout.actors ?? {}) };
            const ucOv: Record<string, { x: number; y: number }> = { ...(existingLayout.useCases ?? {}) };
            const boundaryOv: Record<string, UseCaseBoundaryLayoutOverride> = { ...(existingLayout.boundaries ?? {}) };
            const existingBoundaryIds = new Set(beforeUc.boundaries.map((boundary) => boundary.id));
            for (const boundary of beforeUc.boundaries) {
                const ov = boundaryOv[boundary.id];
                if (ov && typeof ov.x === "number" && typeof ov.y === "number") {
                    continue; // already manual — keep as-is
                }
                const box = before.boundaryBoxes[boundary.id];
                if (!box) {
                    continue;
                }
                const pinned: UseCaseBoundaryLayoutOverride = {
                    x: Math.round(box.x - shB.x),
                    y: Math.round(box.y - shB.y),
                    w: ov && typeof ov.w === "number" ? ov.w : Math.round(box.w),
                    h: ov && typeof ov.h === "number" ? ov.h : Math.round(box.h)
                };
                boundaryOv[boundary.id] = pinned;
            }
            for (const actor of beforeUc.actors) {
                if (actorOv[actor.id]) {
                    continue;
                }
                const box = before.actorBoxes[actor.id];
                if (!box) {
                    continue;
                }
                actorOv[actor.id] = { x: Math.round(box.x - shB.x), y: Math.round(box.y - shB.y) };
            }
            for (const node of beforeUc.useCases) {
                if (ucOv[node.id]) {
                    continue;
                }
                if (node.boundaryId !== null && existingBoundaryIds.has(node.boundaryId)) {
                    continue; // boundary members follow their boundary
                }
                const box = before.ucBoxes[node.id];
                if (!box) {
                    continue;
                }
                ucOv[node.id] = { x: Math.round(box.x - shB.x), y: Math.round(box.y - shB.y) };
            }

            // Existing content world bbox (from the before layout: pinning preserves every box).
            let cMinX = Infinity;
            let cMaxY = -Infinity;
            const includeCurrent = (box: { x: number; y: number; w: number; h: number } | undefined): void => {
                if (!box) {
                    return;
                }
                cMinX = Math.min(cMinX, box.x - shB.x);
                cMaxY = Math.max(cMaxY, box.y - shB.y + box.h);
            };
            Object.values(before.actorBoxes).forEach(includeCurrent);
            Object.values(before.boundaryBoxes).forEach(includeCurrent);
            Object.values(before.ucBoxes).forEach(includeCurrent);
            if (!Number.isFinite(cMinX) || !Number.isFinite(cMaxY)) {
                cMinX = 0;
                cMaxY = 0;
            }
            const blockLeft = Math.round(cMinX);
            const blockTop = Math.round(cMaxY + 2 * UC_GEOM.UN_GAP);

            // Sample's own layout in isolation.
            const sLay = computeUseCaseLayout(sUc, {});
            const sShift = sLay.shift;
            let sMinX = Infinity;
            let sMinY = Infinity;
            const includeSample = (box: { x: number; y: number } | undefined): void => {
                if (!box) {
                    return;
                }
                sMinX = Math.min(sMinX, box.x - sShift.x);
                sMinY = Math.min(sMinY, box.y - sShift.y);
            };
            Object.values(sLay.actorBoxes).forEach(includeSample);
            Object.values(sLay.boundaryBoxes).forEach(includeSample);
            Object.values(sLay.ucBoxes).forEach(includeSample);
            if (!Number.isFinite(sMinX) || !Number.isFinite(sMinY)) {
                sMinX = 0;
                sMinY = 0;
            }
            const dx = blockLeft - sMinX;
            const dy = blockTop - sMinY;
            const toWorld = (x: number, y: number): { x: number; y: number } => ({
                x: Math.round(x - sShift.x + dx),
                y: Math.round(y - sShift.y + dy)
            });

            for (const actor of sUc.actors) {
                const box = sLay.actorBoxes[actor.id];
                if (!box) {
                    continue;
                }
                actorOv[actorIdMap.get(actor.id)!] = toWorld(box.x, box.y);
            }
            for (const boundary of sUc.boundaries) {
                const box = sLay.boundaryBoxes[boundary.id];
                if (!box) {
                    continue;
                }
                const pos = toWorld(box.x, box.y);
                boundaryOv[boundaryIdMap.get(boundary.id)!] = { x: pos.x, y: pos.y, w: Math.round(box.w), h: Math.round(box.h) };
            }
            for (const node of sUc.useCases) {
                const box = sLay.ucBoxes[node.id];
                if (!box) {
                    continue;
                }
                // Members of a sample boundary follow that boundary's grid; unassigned ones get an override.
                if (node.boundaryId !== null && boundaryIdMap.has(node.boundaryId)) {
                    continue;
                }
                ucOv[ucIdMap.get(node.id)!] = toWorld(box.x, box.y);
            }

            out.useCase = {
                actors: [...beforeUc.actors, ...newActors],
                boundaries: [...beforeUc.boundaries, ...newBoundaries],
                useCases: [...beforeUc.useCases, ...newUseCases],
                relations: [...beforeUc.relations, ...newUcRelations],
                layout: {
                    ...(Object.keys(actorOv).length > 0 ? { actors: actorOv } : {}),
                    ...(Object.keys(ucOv).length > 0 ? { useCases: ucOv } : {}),
                    ...(Object.keys(boundaryOv).length > 0 ? { boundaries: boundaryOv } : {})
                }
            };
        }
        summary.ucActors += newActors.length;
        summary.ucBoundaries += newBoundaries.length;
        summary.ucUseCases += newUseCases.length;
        summary.ucRelations += newUcRelations.length;
        summary.ucElements += newActors.length + newBoundaries.length + newUseCases.length;
    }

    // =====================================================================
    // 3) Sequence diagrams — append to the end of model.sequence
    // =====================================================================
    const sSequence = sampleClone.sequence ?? [];
    if (sSequence.length > 0) {
        const sdNames = new Set((out.sequence ?? []).map((diagram) => diagram.name));
        const sampleClassifierIds = new Set(sampleClone.classifiers.map((classifier) => classifier.id));
        const sampleUseCaseIds = new Set((sampleClone.useCase?.useCases ?? []).map((node) => node.id));
        for (const diagram of sSequence) {
            if (diagram.participants.length === 0) {
                continue; // an empty sample diagram carries no content
            }
            const newDiagramId = remap(diagram.id, "sd");
            const participantIdMap = new Map<string, string>();
            const messageIdMap = new Map<string, string>();
            const participants: SeqParticipant[] = [];
            for (const participant of diagram.participants) {
                const pid = remap(participant.id, "sp");
                participantIdMap.set(participant.id, pid);
                const next: SeqParticipant = { id: pid, name: participant.name };
                if (participant.ref) {
                    const ref = participant.ref;
                    if (ref.kind === "classifier" && sampleClassifierIds.has(ref.id)) {
                        next.ref = { kind: "classifier", id: idMap.get(ref.id) ?? ref.id };
                    } else if (ref.kind === "usecase" && sampleUseCaseIds.has(ref.id)) {
                        next.ref = { kind: "usecase", id: idMap.get(ref.id) ?? ref.id };
                    } else {
                        next.ref = { ...ref };
                    }
                }
                participants.push(next);
            }
            const messages: SeqMessage[] = [];
            for (const message of diagram.messages) {
                const mid = remap(message.id, "sm");
                messageIdMap.set(message.id, mid);
                const fromId = participantIdMap.get(message.fromId);
                const toId = participantIdMap.get(message.toId);
                if (fromId === undefined || toId === undefined) {
                    continue;
                }
                messages.push({ id: mid, kind: message.kind, fromId, toId, label: message.label });
            }
            const notes: SeqNote[] = [];
            for (const note of diagram.notes ?? []) {
                const nid = remap(note.id, "sn");
                notes.push({
                    id: nid,
                    text: note.text,
                    messageId: note.messageId !== null && messageIdMap.has(note.messageId) ? messageIdMap.get(note.messageId)! : null
                });
            }
            const newDiagram: SequenceDiagram = {
                id: newDiagramId,
                name: uniqueName(diagram.name, sdNames),
                participants,
                messages
            };
            if (notes.length > 0) {
                newDiagram.notes = notes;
            }
            if (out.sequence) {
                out.sequence.push(newDiagram);
            } else {
                out.sequence = [newDiagram];
            }
            summary.seqDiagrams += 1;
            summary.seqParticipants += participants.length;
            summary.seqMessages += messages.length;
            summary.seqNotes += notes.length;
        }
    }

    return { model: out, summary, wasEmpty: false };
}
