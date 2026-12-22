/**
 * 0.10.0 §23.4 multi-selection batch delete (task #126 D1; AC-367–372 core).
 *
 * Pure model-layer helpers. The delete union is computed by running the EXISTING single-delete
 * functions on a clone of the model for each selected item, exactly like single deletes:
 *   class:   notes → packages → classifiers (relations + attached notes cascade inside the functions);
 *   usecase: actors → use cases → boundaries (boundary members survive as unassigned).
 * The dialog counts are 「delete union − selected set」 (overlaps deduplicated naturally):
 *   class   cascade: subpackages / classes / interfaces / relations / notes;
 *   usecase cascade: relations + (boundaries selected) unassigned member use cases sentence.
 * `perform*MultiDelete` runs the same functions on the live draft in one store.update (one rev).
 */

import { isEnglish, tf } from "@/i18n";
import { deleteClassifier, deleteNote, deletePackage } from "./operations";
import type { Model } from "./types";
import { deleteActor, deleteBoundary, deleteUseCase } from "./useCaseOperations";

export type ClassMultiDeleteItem = { type: "package" | "classifier" | "note"; id: string };
export type UcMultiDeleteItem = { type: "actor" | "usecase" | "boundary"; id: string };

export interface ClassMultiDeletePlan {
    kind: "class";
    /** N = number of selected items (dialog title / toast). */
    selectedCount: number;
    selected: { classes: number; interfaces: number; packages: number; notes: number };
    cascade: { subPackages: number; classes: number; interfaces: number; relations: number; notes: number };
    /** True when any cascade bucket is non-zero (2nd dialog line is shown). */
    hasCascade: boolean;
}

export interface UcMultiDeletePlan {
    kind: "usecase";
    selectedCount: number;
    selected: { actors: number; useCases: number; boundaries: number };
    cascade: { relations: number };
    /** Use cases inside a selected boundary that are NOT selected → survive as unassigned. */
    unassignedUseCases: number;
    /** True when the 2nd dialog line (`将一并删除：…`) has content. */
    hasCascade: boolean;
}

export interface MultiDeleteDialogText {
    title: string;
    /** `选中：{parts}。` */
    selectedLine: string;
    /** `将一并删除：{parts}。` — "" when there is no cascade. */
    impactLine: string;
    /** Use case only: `边界内的 {n} 个用例不会删除，将变为未归属。` — "" when none. */
    unassignedLine: string;
    /** Lines in display order (selected, impact?, unassigned?). */
    lines: string[];
}

function uniqueIds(items: readonly { type: string; id: string }[]): string[] {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const item of items) {
        if (!seen.has(item.id)) {
            seen.add(item.id);
            out.push(item.id);
        }
    }
    return out;
}

/** Dialog counts / cascade statistics for a class-diagram batch delete (does not mutate `model`). */
export function planClassMultiDelete(model: Model, items: readonly ClassMultiDeleteItem[]): ClassMultiDeletePlan {
    const work: Model = structuredClone(model);
    const pkgBefore = new Set(model.packages.map((pkg) => pkg.id));
    const clsKind = new Map(model.classifiers.map((classifier) => [classifier.id, classifier.kind]));
    const relBefore = new Set(model.relations.map((relation) => relation.id));
    const noteBefore = new Set((model.notes ?? []).map((note) => note.id));

    const selPkg = uniqueIds(items.filter((it) => it.type === "package" && pkgBefore.has(it.id)));
    const selNode = uniqueIds(items.filter((it) => it.type === "classifier" && clsKind.has(it.id)));
    const selNote = uniqueIds(items.filter((it) => it.type === "note" && noteBefore.has(it.id)));

    for (const id of selNote) {
        deleteNote(work, id);
    }
    for (const id of selPkg) {
        deletePackage(work, id);
    }
    for (const id of selNode) {
        deleteClassifier(work, id);
    }

    const pkgAfter = new Set(work.packages.map((pkg) => pkg.id));
    const clsAfter = new Set(work.classifiers.map((classifier) => classifier.id));
    const relAfter = new Set(work.relations.map((relation) => relation.id));
    const noteAfter = new Set((work.notes ?? []).map((note) => note.id));

    let selClasses = 0;
    let selInterfaces = 0;
    for (const id of selNode) {
        if (clsKind.get(id) === "interface") {
            selInterfaces += 1;
        } else {
            selClasses += 1;
        }
    }
    let delClasses = 0;
    let delInterfaces = 0;
    for (const [id, kind] of clsKind) {
        if (!clsAfter.has(id)) {
            if (kind === "interface") {
                delInterfaces += 1;
            } else {
                delClasses += 1;
            }
        }
    }
    let delPkgs = 0;
    for (const id of pkgBefore) {
        if (!pkgAfter.has(id)) {
            delPkgs += 1;
        }
    }
    let delRels = 0;
    for (const id of relBefore) {
        if (!relAfter.has(id)) {
            delRels += 1;
        }
    }
    let delNotes = 0;
    for (const id of noteBefore) {
        if (!noteAfter.has(id)) {
            delNotes += 1;
        }
    }

    const cascade = {
        subPackages: Math.max(0, delPkgs - selPkg.length),
        classes: Math.max(0, delClasses - selClasses),
        interfaces: Math.max(0, delInterfaces - selInterfaces),
        relations: delRels,
        notes: Math.max(0, delNotes - selNote.length)
    };
    const hasCascade =
        cascade.subPackages > 0 || cascade.classes > 0 || cascade.interfaces > 0 || cascade.relations > 0 || cascade.notes > 0;
    return {
        kind: "class",
        selectedCount: items.length,
        selected: { classes: selClasses, interfaces: selInterfaces, packages: selPkg.length, notes: selNote.length },
        cascade,
        hasCascade
    };
}

/** Dialog counts / cascade statistics for a use case batch delete (does not mutate `model`). */
export function planUcMultiDelete(model: Model, items: readonly UcMultiDeleteItem[]): UcMultiDeletePlan {
    const useCase = model.useCase;
    if (!useCase) {
        return {
            kind: "usecase",
            selectedCount: items.length,
            selected: { actors: 0, useCases: 0, boundaries: 0 },
            cascade: { relations: 0 },
            unassignedUseCases: 0,
            hasCascade: false
        };
    }
    const work: Model = structuredClone(model);
    const actorBefore = new Set(useCase.actors.map((actor) => actor.id));
    const ucBefore = new Set(useCase.useCases.map((node) => node.id));
    const boundaryBefore = new Set(useCase.boundaries.map((boundary) => boundary.id));
    const relBefore = new Set(useCase.relations.map((relation) => relation.id));

    const selA = uniqueIds(items.filter((it) => it.type === "actor" && actorBefore.has(it.id)));
    const selU = uniqueIds(items.filter((it) => it.type === "usecase" && ucBefore.has(it.id)));
    const selB = uniqueIds(items.filter((it) => it.type === "boundary" && boundaryBefore.has(it.id)));
    const selUSet = new Set(selU);
    const selBSet = new Set(selB);

    let unassignedUseCases = 0;
    for (const node of useCase.useCases) {
        if (node.boundaryId !== null && selBSet.has(node.boundaryId) && !selUSet.has(node.id)) {
            unassignedUseCases += 1;
        }
    }

    for (const id of selA) {
        deleteActor(work, id);
    }
    for (const id of selU) {
        deleteUseCase(work, id);
    }
    for (const id of selB) {
        deleteBoundary(work, id);
    }
    const relAfter = new Set((work.useCase?.relations ?? []).map((relation) => relation.id));
    let delRels = 0;
    for (const id of relBefore) {
        if (!relAfter.has(id)) {
            delRels += 1;
        }
    }
    return {
        kind: "usecase",
        selectedCount: items.length,
        selected: { actors: selA.length, useCases: selU.length, boundaries: selB.length },
        cascade: { relations: delRels },
        unassignedUseCases,
        hasCascade: delRels > 0
    };
}

/**
 * Executes the class batch delete on the draft (one store.update): notes → packages → classifiers,
 * reusing the single-delete functions (cascade + dedupe inside). Returns N = selected item count.
 */
export function performClassMultiDelete(model: Model, items: readonly ClassMultiDeleteItem[]): number {
    const selPkg = uniqueIds(items.filter((it) => it.type === "package"));
    const selNode = uniqueIds(items.filter((it) => it.type === "classifier"));
    const selNote = uniqueIds(items.filter((it) => it.type === "note"));
    for (const id of selNote) {
        deleteNote(model, id);
    }
    for (const id of selPkg) {
        deletePackage(model, id);
    }
    for (const id of selNode) {
        deleteClassifier(model, id);
    }
    return items.length;
}

/** Executes the use case batch delete on the draft: actors → use cases → boundaries. Returns N. */
export function performUcMultiDelete(model: Model, items: readonly UcMultiDeleteItem[]): number {
    const selA = uniqueIds(items.filter((it) => it.type === "actor"));
    const selU = uniqueIds(items.filter((it) => it.type === "usecase"));
    const selB = uniqueIds(items.filter((it) => it.type === "boundary"));
    for (const id of selA) {
        deleteActor(model, id);
    }
    for (const id of selU) {
        deleteUseCase(model, id);
    }
    for (const id of selB) {
        deleteBoundary(model, id);
    }
    return items.length;
}

// ---- Dialog copy (§23.4.1 / §23.5) ----

function sep(): string {
    return isEnglish() ? ", " : "、";
}

function classSelectedParts(plan: ClassMultiDeletePlan): string[] {
    const parts: string[] = [];
    const s = plan.selected;
    if (s.classes > 0) {
        parts.push(tf("delCountClass", { n: s.classes }));
    }
    if (s.interfaces > 0) {
        parts.push(tf("delCountInterface", { n: s.interfaces }));
    }
    if (s.packages > 0) {
        parts.push(tf("delCountPackage", { n: s.packages }));
    }
    if (s.notes > 0) {
        parts.push(tf("delCountNote", { n: s.notes }));
    }
    return parts;
}

function classCascadeParts(plan: ClassMultiDeletePlan): string[] {
    const parts: string[] = [];
    const c = plan.cascade;
    if (c.subPackages > 0) {
        parts.push(tf("delCountSubpackage", { n: c.subPackages }));
    }
    if (c.classes > 0) {
        parts.push(tf("delCountClass", { n: c.classes }));
    }
    if (c.interfaces > 0) {
        parts.push(tf("delCountInterface", { n: c.interfaces }));
    }
    if (c.relations > 0) {
        parts.push(tf("delCountRelation", { n: c.relations }));
    }
    if (c.notes > 0) {
        parts.push(tf("delCountNote", { n: c.notes }));
    }
    return parts;
}

/** Title + body lines for the class batch delete confirmation dialog. */
export function formatClassMultiDelete(plan: ClassMultiDeletePlan): MultiDeleteDialogText {
    const title = tf("deleteMultiTitle", { n: plan.selectedCount });
    const selectedLine = tf("deleteMultiList", { parts: classSelectedParts(plan).join(sep()) });
    const impactParts = classCascadeParts(plan);
    const impactLine = impactParts.length > 0 ? tf("deleteMultiImpact", { parts: impactParts.join(sep()) }) : "";
    const lines = [selectedLine];
    if (impactLine !== "") {
        lines.push(impactLine);
    }
    return { title, selectedLine, impactLine, unassignedLine: "", lines };
}

/** Title + body lines for the use case batch delete confirmation dialog. */
export function formatUcMultiDelete(plan: UcMultiDeletePlan): MultiDeleteDialogText {
    const title = tf("deleteMultiTitle", { n: plan.selectedCount });
    const parts: string[] = [];
    if (plan.selected.actors > 0) {
        parts.push(tf("delCountActor", { n: plan.selected.actors }));
    }
    if (plan.selected.useCases > 0) {
        parts.push(tf("delCountUseCase", { n: plan.selected.useCases }));
    }
    if (plan.selected.boundaries > 0) {
        parts.push(tf("delCountBoundary", { n: plan.selected.boundaries }));
    }
    const selectedLine = tf("deleteMultiList", { parts: parts.join(sep()) });
    const impactLine =
        plan.cascade.relations > 0 ? tf("deleteMultiImpact", { parts: tf("delCountRelation", { n: plan.cascade.relations }) }) : "";
    const unassignedLine = plan.unassignedUseCases > 0 ? tf("deleteUcBoundaryImpact", { n: plan.unassignedUseCases }) : "";
    const lines = [selectedLine];
    if (impactLine !== "") {
        lines.push(impactLine);
    }
    if (unassignedLine !== "") {
        lines.push(unassignedLine);
    }
    return { title, selectedLine, impactLine, unassignedLine, lines };
}

/** Re-exported for callers that just need the plain "已删除选中的 {N} 项" text. */
export function multiDeletedToast(count: number): string {
    return tf("toastMultiDeleted", { n: count });
}
