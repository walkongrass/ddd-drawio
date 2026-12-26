import { collectIds, collectMemberIds, createId } from "./ids";
import {
    CLASSIFIER_SIZE_MAX,
    CLASSIFIER_SIZE_MIN,
    LAYOUT_COORD_MAX,
    LAYOUT_COORD_MIN,
    LAYOUT_SIZE_MAX,
    LAYOUT_SIZE_MIN,
    normalizeNoteText
} from "./normalize";
import { singleLineText } from "./parseMember";
import { clearSeqRefsToClassifier } from "./sequenceOperations";
import {
    DEFAULT_RELATION_KIND,
    LIMITS,
    MAX_NOTES,
    MAX_ROUTE_POINTS,
    isRelationLineStyle,
    type Classifier,
    type ClassifierKind,
    type ClassifierLayoutOverride,
    type ClassRelation,
    type LineStyle,
    type MemberLine,
    type Model,
    type ModelLayout,
    type Note,
    type NoteLayoutOverride,
    type NoteTargetKind,
    type PackageLayoutOverride,
    type PackageNode,
    type RelationKind,
    type RelationLineStyle,
    type RoutePoint
} from "./types";
import {
    allowedRelationKinds,
    classifierDisplayName,
    duplicateRelationMessage,
    findDuplicateRelation,
    relationEndpointError
} from "./validate";

/** Selection in the modeling panel. */
export type Selection =
    | { type: "package"; id: string }
    | { type: "classifier"; id: string }
    | { type: "relation"; id: string }
    | { type: "note"; id: string };

export type MemberField = "attributes" | "methods";

// ---- Finders ----

export function findPackage(model: Model, id: string | null | undefined): PackageNode | undefined {
    return id == null ? undefined : model.packages.find((pkg) => pkg.id === id);
}

export function findClassifier(model: Model, id: string | null | undefined): Classifier | undefined {
    return id == null ? undefined : model.classifiers.find((classifier) => classifier.id === id);
}

export function findRelation(model: Model, id: string | null | undefined): ClassRelation | undefined {
    return id == null ? undefined : model.relations.find((relation) => relation.id === id);
}

export function findNote(model: Model, id: string | null | undefined): Note | undefined {
    return id == null ? undefined : (model.notes ?? []).find((note) => note.id === id);
}

// ---- Tree helpers ----

/** Direct child packages of `parentId` (null = top level) in `packages` array order. */
export function childPackages(model: Model, parentId: string | null): PackageNode[] {
    return model.packages.filter((pkg) => pkg.parentId === parentId);
}

/** All descendant package ids of `id`, including `id` itself. */
export function packageDescendants(model: Model, id: string): Set<string> {
    const result = new Set<string>([id]);
    let changed = true;
    while (changed) {
        changed = false;
        for (const pkg of model.packages) {
            if (pkg.parentId !== null && result.has(pkg.parentId) && !result.has(pkg.id)) {
                result.add(pkg.id);
                changed = true;
            }
        }
    }
    return result;
}

/** Pre-order walk: each package, then its child packages in array order. */
export function packagesInPreorder(model: Model, parentId: string | null = null): PackageNode[] {
    const out: PackageNode[] = [];
    for (const pkg of childPackages(model, parentId)) {
        out.push(pkg);
        out.push(...packagesInPreorder(model, pkg.id));
    }
    return out;
}

/** Depth of a package in the tree (top-level = 0). */
export function packageDepth(model: Model, id: string | null): number {
    let depth = 0;
    let cursor = findPackage(model, id);
    const guard = new Set<string>();
    while (cursor && cursor.parentId !== null && !guard.has(cursor.id)) {
        guard.add(cursor.id);
        depth += 1;
        cursor = findPackage(model, cursor.parentId);
    }
    return depth;
}

/**
 * Package options for "上级包" / "所属包" dropdowns, listed in indented tree
 * order. When `excludeId` is given, that package and all its descendants are
 * omitted (so a package can never be moved inside itself).
 */
export function listPackageOptions(model: Model, excludeId?: string | null): { id: string; name: string; depth: number }[] {
    const excluded = excludeId ? packageDescendants(model, excludeId) : new Set<string>();
    const options: { id: string; name: string; depth: number }[] = [];
    const walk = (parentId: string | null, depth: number): void => {
        for (const pkg of childPackages(model, parentId)) {
            if (excluded.has(pkg.id)) {
                continue;
            }
            options.push({ id: pkg.id, name: pkg.name, depth });
            walk(pkg.id, depth + 1);
        }
    };
    walk(null, 0);
    return options;
}

/** Direct classifiers of a package (null = root-level) in `classifiers` array order. */
export function classifiersInPackage(model: Model, packageId: string | null): Classifier[] {
    return model.classifiers.filter((classifier) => classifier.packageId === packageId);
}

export function unassignedClassifiers(model: Model): Classifier[] {
    return classifiersInPackage(model, null);
}

/** Relations touching a classifier (as source or target). */
export function relatedRelations(model: Model, classifierId: string): ClassRelation[] {
    return model.relations.filter((relation) => relation.fromId === classifierId || relation.toId === classifierId);
}

export interface PackageStats {
    /** Descendant packages (excluding the package itself). */
    packages: number;
    classes: number;
    interfaces: number;
    /** Relations that would be removed because at least one end is inside the package. */
    relations: number;
}

/** Counts everything inside a package (including all descendants) for the delete dialog / stats line. */
export function packageStats(model: Model, id: string): PackageStats {
    const ids = packageDescendants(model, id);
    let packages = 0;
    let classes = 0;
    let interfaces = 0;
    const classifierIds = new Set<string>();
    for (const pkg of model.packages) {
        if (pkg.id !== id && ids.has(pkg.id)) {
            packages += 1;
        }
    }
    for (const classifier of model.classifiers) {
        if (classifier.packageId !== null && ids.has(classifier.packageId)) {
            classifierIds.add(classifier.id);
            if (classifier.kind === "interface") {
                interfaces += 1;
            } else {
                classes += 1;
            }
        }
    }
    let relations = 0;
    for (const relation of model.relations) {
        if (classifierIds.has(relation.fromId) || classifierIds.has(relation.toId)) {
            relations += 1;
        }
    }
    return { packages, classes, interfaces, relations };
}

/** Count of relations attached to a classifier (for the delete dialog). */
export function classifierDeleteImpact(model: Model, id: string): { relations: number; notes: number } {
    return { relations: relatedRelations(model, id).length, notes: noteDeleteImpact(model, "classifier", id) };
}

/**
 * The "current package" for the ＋ 类 / ＋ 接口 buttons (spec §2.2): the
 * selected package; or the owning package of a selected classifier; otherwise
 * null (root level).
 */
export function contextPackageId(model: Model, selection: Selection | null): string | null {
    if (!selection) {
        return null;
    }
    if (selection.type === "package") {
        return findPackage(model, selection.id) ? selection.id : null;
    }
    if (selection.type === "classifier") {
        return findClassifier(model, selection.id)?.packageId ?? null;
    }
    return null;
}

// ---- Packages ----

/** Creates a package (appended to `packages`; sibling order = array order). */
export function addPackage(model: Model, parentId: string | null = null, name = "新限界上下文", id?: string): PackageNode | null {
    if (parentId !== null && !findPackage(model, parentId)) {
        return null;
    }
    const pkg: PackageNode = {
        id: id ?? createId("pkg", collectIds(model)),
        parentId,
        name
    };
    model.packages.push(pkg);
    return pkg;
}

/**
 * Moves a package under `newParentId` (null = top level). Returns false when
 * the package or target is missing, or when the target is the package itself
 * or one of its descendants.
 */
export function movePackage(model: Model, id: string, newParentId: string | null): boolean {
    const pkg = findPackage(model, id);
    if (!pkg) {
        return false;
    }
    if (newParentId !== null) {
        if (!findPackage(model, newParentId)) {
            return false;
        }
        if (packageDescendants(model, id).has(newParentId)) {
            return false;
        }
    }
    pkg.parentId = newParentId;
    // A moved package's own override used the old parent's coordinate frame; descendants keep theirs.
    clearPackageOverride(model, id);
    return true;
}

// ---- Layout overrides (schema v3, spec v1.2 §5.1 + v1.3 §5.7) ----

function cleanupLayout(model: Model): void {
    const layout = model.layout;
    if (!layout) {
        return;
    }
    if (layout.packages && Object.keys(layout.packages).length === 0) {
        delete layout.packages;
    }
    if (layout.classifiers && Object.keys(layout.classifiers).length === 0) {
        delete layout.classifiers;
    }
    if (layout.notes && Object.keys(layout.notes).length === 0) {
        delete layout.notes;
    }
    if (layout.relations && Object.keys(layout.relations).length === 0) {
        delete layout.relations;
    }
    if (!layout.packages && !layout.classifiers && !layout.notes && !layout.relations) {
        delete model.layout;
    }
}

/** Sets or merges a package geometry override. Moving passes { x, y } (keeps any stored w/h); resizing passes all four. */
export function setPackageLayoutOverride(model: Model, id: string, patch: PackageLayoutOverride): boolean {
    if (!findPackage(model, id)) {
        return false;
    }
    const next: PackageLayoutOverride = { ...(model.layout?.packages?.[id] ?? {}) };
    let changed = false;
    const apply = (key: "x" | "y" | "w" | "h", min: number, max: number): void => {
        const raw = patch[key];
        if (typeof raw === "number" && Number.isFinite(raw)) {
            next[key] = Math.max(min, Math.min(max, Math.round(raw)));
            changed = true;
        }
    };
    apply("x", LAYOUT_COORD_MIN, LAYOUT_COORD_MAX);
    apply("y", LAYOUT_COORD_MIN, LAYOUT_COORD_MAX);
    apply("w", LAYOUT_SIZE_MIN, LAYOUT_SIZE_MAX);
    apply("h", LAYOUT_SIZE_MIN, LAYOUT_SIZE_MAX);
    if (!changed) {
        return false;
    }
    model.layout = { ...(model.layout ?? {}), packages: { ...(model.layout?.packages ?? {}), [id]: next } };
    return true;
}

/** Clears one package's layout override. */
export function clearPackageOverride(model: Model, id: string): boolean {
    const packages = model.layout?.packages;
    if (!packages || !(id in packages)) {
        return false;
    }
    delete packages[id];
    cleanupLayout(model);
    return true;
}

/**
 * Sets a class / interface manual position override (spec v1.3 §2.9 / §5.7; x/y relative to its
 * package frame, or world coordinates when unassigned). v0.2.0 §10.10: optional w / h enlarge the
 * box (clamped to [1, 100000]); when the patch omits them an existing size override is kept, so a
 * node-move ({x, y}) preserves w / h and only changes the position.
 */
export function setClassifierLayoutOverride(model: Model, id: string, override: ClassifierLayoutOverride): boolean {
    if (!findClassifier(model, id)) {
        return false;
    }
    const x = override.x;
    const y = override.y;
    if (typeof x !== "number" || !Number.isFinite(x) || typeof y !== "number" || !Number.isFinite(y)) {
        return false;
    }
    const prev = model.layout?.classifiers?.[id];
    const entry: ClassifierLayoutOverride = {
        x: Math.max(LAYOUT_COORD_MIN, Math.min(LAYOUT_COORD_MAX, Math.round(x))),
        y: Math.max(LAYOUT_COORD_MIN, Math.min(LAYOUT_COORD_MAX, Math.round(y)))
    };
    for (const key of ["w", "h"] as const) {
        const raw = override[key];
        const size = typeof raw === "number" && Number.isFinite(raw) ? raw : prev?.[key];
        if (typeof size === "number" && Number.isFinite(size)) {
            entry[key] = Math.max(CLASSIFIER_SIZE_MIN, Math.min(CLASSIFIER_SIZE_MAX, Math.round(size)));
        }
    }
    model.layout = { ...(model.layout ?? {}), classifiers: { ...(model.layout?.classifiers ?? {}), [id]: entry } };
    return true;
}

/** Clears one class / interface manual position override. */
export function clearClassifierOverride(model: Model, id: string): boolean {
    const classifiers = model.layout?.classifiers;
    if (!classifiers || !(id in classifiers)) {
        return false;
    }
    delete classifiers[id];
    cleanupLayout(model);
    return true;
}

/**
 * 「重置布局」: clears every manual package position / size, class / interface position, note
 * position and relation route override, plus every relation's `lineStyle` (0.9.0 §22.2.4: all
 * relations back to "auto"), and returns to pure auto layout. Returns true when anything was cleared.
 */
export function clearLayoutOverrides(model: Model): boolean {
    let cleared = false;
    if (model.layout) {
        delete model.layout;
        cleared = true;
    }
    for (const relation of model.relations) {
        if ("lineStyle" in relation) {
            delete relation.lineStyle;
            cleared = true;
        }
    }
    return cleared;
}

// ---- Manual relation routes (spec v1.7 §14.4, v0.4.0) ----

/**
 * Sets (replaces) the manual route bend points of one relation. Each point is rounded and clamped to
 * ±100000; only the first MAX_ROUTE_POINTS valid points are stored. Returns false without touching the
 * model when the relation does not exist or no valid point remains (an existing route is NOT cleared —
 * call clearRelationRouteOverride for that).
 */
export function setRelationRouteOverride(model: Model, id: string, points: RoutePoint[]): boolean {
    if (!findRelation(model, id) || !Array.isArray(points)) {
        return false;
    }
    const entry: RoutePoint[] = [];
    for (const point of points) {
        if (entry.length >= MAX_ROUTE_POINTS) {
            break;
        }
        const x = point !== null && typeof point === "object" ? point.x : undefined;
        const y = point !== null && typeof point === "object" ? point.y : undefined;
        if (typeof x !== "number" || !Number.isFinite(x) || typeof y !== "number" || !Number.isFinite(y)) {
            continue;
        }
        entry.push({
            x: Math.max(LAYOUT_COORD_MIN, Math.min(LAYOUT_COORD_MAX, Math.round(x))),
            y: Math.max(LAYOUT_COORD_MIN, Math.min(LAYOUT_COORD_MAX, Math.round(y)))
        });
    }
    if (entry.length === 0) {
        return false;
    }
    model.layout = { ...(model.layout ?? {}), relations: { ...(model.layout?.relations ?? {}), [id]: entry } };
    return true;
}

/** Clears one relation's manual route override; the last override removes the whole `layout` key. */
export function clearRelationRouteOverride(model: Model, id: string): boolean {
    const relations = model.layout?.relations;
    if (!relations || !(id in relations)) {
        return false;
    }
    delete relations[id];
    cleanupLayout(model);
    return true;
}

/** Whether `id` currently has a non-empty manual route override. */
export function hasRelationRoute(model: Model, id: string): boolean {
    return (model.layout?.relations?.[id]?.length ?? 0) > 0;
}

// ---- Relation line styles (0.9.0 §22.2, spec v1.13) ----

/**
 * 0.9.0 §22.2.5: effective line style of a relation —
 * `relation.lineStyle ?? (layout?.relations?.[relation.id]?.length ? "bend" : "auto")`.
 * Older projects (0.8.1 and earlier) with bend points but no `lineStyle` count as "bend";
 * an explicit "straight" always wins over leftover bend points.
 */
export function effectiveLineStyle(relation: ClassRelation, layout: ModelLayout | undefined): LineStyle {
    if (isRelationLineStyle(relation.lineStyle)) {
        return relation.lineStyle;
    }
    return (layout?.relations?.[relation.id]?.length ?? 0) > 0 ? "bend" : "auto";
}

export interface SetRelationLineStyleResult {
    /** False when the relation does not exist (or `style` is not a known style); the model is untouched. */
    ok: boolean;
    /** Bend points removed from this relation's manual route (0 when none were stored, or when switching to "bend"). */
    clearedPoints: number;
    /** True when the line style or the bend points changed; false for a no-op. */
    changed: boolean;
}

/**
 * 0.9.0 §22.2.4: switches one relation's line style for the store commit.
 * - "bend": writes `lineStyle: "bend"`; existing bend points are kept and no points are created;
 * - "straight": writes `lineStyle: "straight"` and clears the relation's bend points;
 * - "auto": deletes `lineStyle` and clears the relation's bend points.
 * Selecting the style already in effect (`effectiveLineStyle`) is a no-op (`changed: false`) so an
 * old project with bend points but no `lineStyle` stays byte-identical when "折线" is re-selected.
 * `clearedPoints` is the number of bend points removed (drives the `toastLineStyleRouteCleared` toast).
 */
export function setRelationLineStyle(model: Model, id: string, style: LineStyle): SetRelationLineStyleResult {
    const relation = findRelation(model, id);
    if (!relation || (style !== "auto" && !isRelationLineStyle(style))) {
        return { ok: false, clearedPoints: 0, changed: false };
    }
    if (effectiveLineStyle(relation, model.layout) === style) {
        return { ok: true, clearedPoints: 0, changed: false };
    }
    if (style === "bend") {
        relation.lineStyle = "bend";
        return { ok: true, clearedPoints: 0, changed: true };
    }
    if (style === "straight") {
        relation.lineStyle = "straight";
    } else {
        delete relation.lineStyle;
    }
    const clearedPoints = model.layout?.relations?.[id]?.length ?? 0;
    if (clearedPoints > 0) {
        clearRelationRouteOverride(model, id);
    }
    return { ok: true, clearedPoints, changed: true };
}

/**
 * 0.9.0 §22.2.4: commits a manual route drag (route-move / waypoint drag) in one step — stores the
 * bend points (same rounding / clamping / 32-point cap as `setRelationRouteOverride`) and marks the
 * relation as `lineStyle: "bend"` (already "bend" → unchanged). Returns false without touching the
 * model when the relation is missing or no valid point remains (same contract as
 * `setRelationRouteOverride`: an existing route and lineStyle are left untouched).
 */
export function commitRelationManualRoute(model: Model, id: string, points: RoutePoint[]): boolean {
    const relation = findRelation(model, id);
    if (!relation || !setRelationRouteOverride(model, id, points)) {
        return false;
    }
    if (relation.lineStyle !== "bend") {
        relation.lineStyle = "bend";
    }
    return true;
}

/**
 * 0.9.0 §22.2.4: commits the result of deleting one bend point (double-click on a handle).
 * - remaining points → stored as the manual route (rounded / clamped / capped) and the relation is
 *   marked `lineStyle: "bend"`;
 * - no remaining points → the route is cleared and `lineStyle` is deleted (back to "auto").
 * Returns false without touching the model when the relation is missing (or when non-empty
 * `remaining` holds no valid point).
 */
export function commitRelationRoutePointDeletion(model: Model, id: string, remaining: RoutePoint[]): boolean {
    const relation = findRelation(model, id);
    if (!relation || !Array.isArray(remaining)) {
        return false;
    }
    if (remaining.length === 0) {
        clearRelationRouteOverride(model, id);
        delete relation.lineStyle;
        return true;
    }
    if (!setRelationRouteOverride(model, id, remaining)) {
        return false;
    }
    if (relation.lineStyle !== "bend") {
        relation.lineStyle = "bend";
    }
    return true;
}

// ---- Notes (spec v1.5 §11.1 / §11.4) ----

/** Whether a note target exists in the matching collection for `targetKind`. */
export function noteTargetExists(model: Model, targetKind: NoteTargetKind, targetId: string): boolean {
    if (targetKind === "classifier") {
        return findClassifier(model, targetId) !== undefined;
    }
    if (targetKind === "package") {
        return findPackage(model, targetId) !== undefined;
    }
    if (targetKind === "relation") {
        return findRelation(model, targetId) !== undefined;
    }
    return false;
}

/** Notes attached to one target, in `model.notes` order. */
export function notesForTarget(model: Model, targetKind: NoteTargetKind, targetId: string): Note[] {
    return (model.notes ?? []).filter((note) => note.targetKind === targetKind && note.targetId === targetId);
}

/**
 * Adds a note to an existing target (appended at the end of `model.notes`). Returns null when the
 * target does not exist, the project already holds MAX_NOTES notes, or the text is empty after
 * normalization (the UI passes the localized default text "新备注" / "New note").
 */
export function addNote(model: Model, targetKind: NoteTargetKind, targetId: string, text = "新备注", id?: string): Note | null {
    if (!noteTargetExists(model, targetKind, targetId)) {
        return null;
    }
    if ((model.notes?.length ?? 0) >= MAX_NOTES) {
        return null;
    }
    const normalized = normalizeNoteText(text);
    if (normalized === "") {
        return null;
    }
    const note: Note = {
        id: id ?? createId("nt", collectIds(model)),
        text: normalized,
        targetKind,
        targetId
    };
    if (model.notes) {
        model.notes.push(note);
    } else {
        model.notes = [note];
    }
    return note;
}

/** Updates a note's text (same normalization as normalize; empty text is rejected without writing). */
export function updateNote(model: Model, id: string, text: string): boolean {
    const note = findNote(model, id);
    if (!note) {
        return false;
    }
    const normalized = normalizeNoteText(text);
    if (normalized === "") {
        return false;
    }
    note.text = normalized;
    return true;
}

/** Deletes one note and its manual layout override; removes the `notes` key when the last note is gone. */
export function deleteNote(model: Model, id: string): boolean {
    const notes = model.notes;
    if (!notes) {
        return false;
    }
    const index = notes.findIndex((note) => note.id === id);
    if (index < 0) {
        return false;
    }
    notes.splice(index, 1);
    if (notes.length === 0) {
        delete model.notes;
    }
    const layoutNotes = model.layout?.notes;
    if (layoutNotes && id in layoutNotes) {
        delete layoutNotes[id];
        cleanupLayout(model);
    }
    return true;
}

/** Sets a note's manual world-coordinate position override (rounded, clamped to ±100000). */
export function setNoteLayoutOverride(model: Model, id: string, override: NoteLayoutOverride): boolean {
    if (!findNote(model, id)) {
        return false;
    }
    const x = override?.x;
    const y = override?.y;
    if (typeof x !== "number" || !Number.isFinite(x) || typeof y !== "number" || !Number.isFinite(y)) {
        return false;
    }
    const entry: NoteLayoutOverride = {
        x: Math.max(LAYOUT_COORD_MIN, Math.min(LAYOUT_COORD_MAX, Math.round(x))),
        y: Math.max(LAYOUT_COORD_MIN, Math.min(LAYOUT_COORD_MAX, Math.round(y)))
    };
    model.layout = { ...(model.layout ?? {}), notes: { ...(model.layout?.notes ?? {}), [id]: entry } };
    return true;
}

/** Clears one note's manual position override (returns to auto placement). */
export function clearNoteLayoutOverride(model: Model, id: string): boolean {
    const notes = model.layout?.notes;
    if (!notes || !(id in notes)) {
        return false;
    }
    delete notes[id];
    cleanupLayout(model);
    return true;
}

/**
 * Removes every note matching `predicate` (plus its layout.notes override) and returns the count.
 * Keeps `Model.notes` absent when no note remains so models without notes stay byte-identical.
 */
function removeNotesWhere(model: Model, predicate: (note: Note) => boolean): number {
    const notes = model.notes;
    if (!notes) {
        return 0;
    }
    const kept: Note[] = [];
    let removed = 0;
    for (const note of notes) {
        if (predicate(note)) {
            removed += 1;
            if (model.layout?.notes) {
                delete model.layout.notes[note.id];
            }
        } else {
            kept.push(note);
        }
    }
    if (removed > 0) {
        if (kept.length > 0) {
            model.notes = kept;
        } else {
            delete model.notes;
        }
        if (model.layout) {
            cleanupLayout(model);
        }
    }
    return removed;
}

/**
 * Number of notes that deleting the given target will also remove (confirmed in the delete
 * dialog, spec v1.5 §11.4): a classifier's own notes + notes on its removed relations; a
 * package's own + descendants' notes + notes on removed classifiers and relations; a relation's
 * own notes. Association-class references cleared by the delete do not remove the relation.
 */
export function noteDeleteImpact(model: Model, targetKind: NoteTargetKind, targetId: string): number {
    const notes = model.notes ?? [];
    if (notes.length === 0) {
        return 0;
    }
    if (targetKind === "relation") {
        if (!findRelation(model, targetId)) {
            return 0;
        }
        return notes.filter((note) => note.targetKind === "relation" && note.targetId === targetId).length;
    }
    if (targetKind === "classifier") {
        if (!findClassifier(model, targetId)) {
            return 0;
        }
        const removedRelationIds = new Set(relatedRelations(model, targetId).map((relation) => relation.id));
        return notes.filter(
            (note) =>
                (note.targetKind === "classifier" && note.targetId === targetId) ||
                (note.targetKind === "relation" && removedRelationIds.has(note.targetId))
        ).length;
    }
    if (targetKind === "package") {
        if (!findPackage(model, targetId)) {
            return 0;
        }
        const pkgIds = packageDescendants(model, targetId);
        const classifierIds = new Set(
            model.classifiers
                .filter((classifier) => classifier.packageId !== null && pkgIds.has(classifier.packageId))
                .map((classifier) => classifier.id)
        );
        const relationIds = new Set(
            model.relations
                .filter((relation) => classifierIds.has(relation.fromId) || classifierIds.has(relation.toId))
                .map((relation) => relation.id)
        );
        return notes.filter(
            (note) =>
                (note.targetKind === "package" && pkgIds.has(note.targetId)) ||
                (note.targetKind === "classifier" && classifierIds.has(note.targetId)) ||
                (note.targetKind === "relation" && relationIds.has(note.targetId))
        ).length;
    }
    return 0;
}

export interface DeletePackageResult {
    packages: number;
    classifiers: number;
    relations: number;
    notes: number;
}

/**
 * Cascades a package delete: the package and all descendant packages, the
 * classifiers inside them, every relation touching those classifiers and the
 * notes attached to any of the removed packages / classifiers / relations.
 */
export function deletePackage(model: Model, id: string): DeletePackageResult | null {
    if (!findPackage(model, id)) {
        return null;
    }
    const ids = packageDescendants(model, id);
    const removedPackageCount = [...ids].filter((pkgId) => model.packages.some((pkg) => pkg.id === pkgId)).length;
    const removedClassifierIds = new Set<string>();
    for (const classifier of model.classifiers) {
        if (classifier.packageId !== null && ids.has(classifier.packageId)) {
            removedClassifierIds.add(classifier.id);
        }
    }
    const beforeRelations = model.relations.length;
    const removedRelationIds = new Set<string>();
    model.relations = model.relations.filter((relation) => {
        if (removedClassifierIds.has(relation.fromId) || removedClassifierIds.has(relation.toId)) {
            removedRelationIds.add(relation.id);
            return false;
        }
        // v0.2.0 §10.8: deleting the association class clears the reference; the relation survives.
        if (
            relation.associationClassId !== undefined &&
            relation.associationClassId !== null &&
            removedClassifierIds.has(relation.associationClassId)
        ) {
            delete relation.associationClassId;
        }
        return true;
    });
    model.classifiers = model.classifiers.filter((classifier) => !removedClassifierIds.has(classifier.id));
    model.packages = model.packages.filter((pkg) => !ids.has(pkg.id));
    const layoutPackages = model.layout?.packages;
    if (layoutPackages) {
        for (const removedId of ids) {
            delete layoutPackages[removedId];
        }
    }
    const layoutClassifiers = model.layout?.classifiers;
    if (layoutClassifiers) {
        for (const removedId of removedClassifierIds) {
            delete layoutClassifiers[removedId];
        }
    }
    const layoutRelations = model.layout?.relations;
    if (layoutRelations) {
        for (const removedRelationId of removedRelationIds) {
            delete layoutRelations[removedRelationId];
        }
    }
    if (model.layout) {
        cleanupLayout(model);
    }
    const removedNotes = removeNotesWhere(
        model,
        (note) =>
            (note.targetKind === "package" && ids.has(note.targetId)) ||
            (note.targetKind === "classifier" && removedClassifierIds.has(note.targetId)) ||
            (note.targetKind === "relation" && removedRelationIds.has(note.targetId))
    );
    // v1.17 §25.6 / AC-429: cascade to sequence participants referencing any removed classifier.
    for (const removedId of removedClassifierIds) {
        clearSeqRefsToClassifier(model, removedId);
    }
    return {
        packages: removedPackageCount,
        classifiers: removedClassifierIds.size,
        relations: beforeRelations - model.relations.length,
        notes: removedNotes
    };
}

// ---- Classifiers ----

/** Creates a class or interface (appended to `classifiers`). */
export function addClassifier(
    model: Model,
    kind: ClassifierKind,
    packageId: string | null = null,
    name?: string,
    id?: string
): Classifier | null {
    if (packageId !== null && !findPackage(model, packageId)) {
        return null;
    }
    const classifier: Classifier = {
        id: id ?? createId("n", collectIds(model)),
        kind,
        packageId,
        name: name ?? (kind === "interface" ? "新接口" : "新类"),
        abstract: false,
        attributes: [],
        methods: []
    };
    model.classifiers.push(classifier);
    return classifier;
}

/** Truncates to `max` Unicode code points. */
export function truncateCodePoints(value: string, max: number): string {
    const chars = Array.from(value);
    return chars.length > max ? chars.slice(0, max).join("") : value;
}

/**
 * Duplicates a classifier: name = original (or "未命名") + " 副本" truncated
 * to 40 code points; members are copied with fresh ids; the copy is inserted
 * right after the original and relations are not copied.
 */
export function duplicateClassifier(
    model: Model,
    id: string,
    newId?: string,
    options: { suffix?: string; unnamed?: string } = {}
): Classifier | null {
    const index = model.classifiers.findIndex((classifier) => classifier.id === id);
    if (index < 0) {
        return null;
    }
    const original = model.classifiers[index];
    const base = original.name.trim() || options.unnamed || "未命名";
    const suffix = options.suffix ?? " 副本";
    const copy: Classifier = {
        id: newId ?? createId("n", collectIds(model)),
        kind: original.kind,
        packageId: original.packageId,
        name: truncateCodePoints(`${base}${suffix}`, LIMITS.classifierName),
        abstract: original.kind === "class" ? original.abstract : false,
        attributes: [],
        methods: []
    };
    const taken = collectIds(model);
    taken.add(copy.id);
    const cloneLines = (lines: MemberLine[]): MemberLine[] =>
        lines.map((line) => {
            const lineId = createId("m", taken);
            taken.add(lineId);
            return { id: lineId, text: line.text };
        });
    copy.attributes = cloneLines(original.attributes);
    copy.methods = cloneLines(original.methods);
    model.classifiers.splice(index + 1, 0, copy);
    return copy;
}

/**
 * Moves a classifier into another package (null = root level) and clears its
 * manual position override (the old coordinate frame no longer applies; spec
 * v1.3 §2.9 cleanup rules, symmetric with `movePackage`). Drag-drop commits
 * write membership + override together via a separate path.
 */
export function moveClassifier(model: Model, id: string, packageId: string | null): boolean {
    const classifier = findClassifier(model, id);
    if (!classifier) {
        return false;
    }
    if (packageId !== null && !findPackage(model, packageId)) {
        return false;
    }
    classifier.packageId = packageId;
    clearClassifierOverride(model, id);
    return true;
}

/**
 * Deletes a classifier, every relation touching it, its manual position override and the notes
 * attached to it / to its removed relations; returns the removed relation count.
 */
export function deleteClassifier(model: Model, id: string): number | null {
    const index = model.classifiers.findIndex((classifier) => classifier.id === id);
    if (index < 0) {
        return null;
    }
    const beforeRelations = model.relations.length;
    const removedRelationIds = new Set<string>();
    model.relations = model.relations.filter((relation) => {
        if (relation.fromId === id || relation.toId === id) {
            removedRelationIds.add(relation.id);
            return false;
        }
        // v0.2.0 §10.8: deleting the association class clears the reference; the relation survives.
        if (relation.associationClassId === id) {
            delete relation.associationClassId;
        }
        return true;
    });
    model.classifiers.splice(index, 1);
    clearClassifierOverride(model, id);
    const layoutRelations = model.layout?.relations;
    if (layoutRelations) {
        for (const removedRelationId of removedRelationIds) {
            delete layoutRelations[removedRelationId];
        }
        cleanupLayout(model);
    }
    removeNotesWhere(
        model,
        (note) =>
            (note.targetKind === "classifier" && note.targetId === id) ||
            (note.targetKind === "relation" && removedRelationIds.has(note.targetId))
    );
    // v1.17 §25.6 / AC-429: sequence participants referencing this classifier drop their ref (name snapshot kept).
    clearSeqRefsToClassifier(model, id);
    return beforeRelations - model.relations.length;
}

// ---- Relations ----

export type RelationResult = { ok: true; relation: ClassRelation } | { ok: false; reason: string };

export interface NewRelationInput {
    kind?: RelationKind;
    fromId: string;
    toId: string;
    label?: string;
    fromMultiplicity?: string;
    toMultiplicity?: string;
}

/** Creates a relation after applying the spec §1.6 rules; nothing changes on failure. */
export function addRelation(model: Model, input: NewRelationInput, id?: string): RelationResult {
    const from = findClassifier(model, input.fromId);
    const to = findClassifier(model, input.toId);
    if (!from || !to) {
        return { ok: false, reason: "起点或终点不存在" };
    }
    if (from.id === to.id) {
        return { ok: false, reason: "不能连到自身" };
    }
    const kind = input.kind ?? DEFAULT_RELATION_KIND;
    const endpointError = relationEndpointError(kind, from.kind, to.kind);
    if (endpointError !== null) {
        return { ok: false, reason: endpointError };
    }
    if (findDuplicateRelation(model, kind, from.id, to.id)) {
        return { ok: false, reason: duplicateRelationMessage(model, kind, from.id, to.id) };
    }
    const relation: ClassRelation = {
        id: id ?? createId("e", collectIds(model)),
        kind,
        fromId: from.id,
        toId: to.id,
        label: input.label ?? "",
        fromMultiplicity: input.fromMultiplicity ?? "",
        toMultiplicity: input.toMultiplicity ?? ""
    };
    model.relations.push(relation);
    return { ok: true, relation };
}

export type RelationUpdatePatch = Partial<
    Pick<ClassRelation, "kind" | "fromId" | "toId" | "label" | "fromMultiplicity" | "toMultiplicity">
> & {
    /**
     * 0.9.0 §22.2.4: line style patch — "straight" / "bend" writes the field, null deletes it
     * (back to "auto"), undefined leaves it unchanged (never writes an `undefined` key).
     */
    lineStyle?: RelationLineStyle | null;
};

export interface RelationUpdateAutoSwitch {
    from: RelationKind;
    to: RelationKind;
}

export type RelationUpdateResult =
    | { ok: true; relation: ClassRelation; autoSwitched?: RelationUpdateAutoSwitch }
    | { ok: false; reason: string };

/**
 * Updates a relation (kind / endpoints / label / multiplicities).
 *
 * Changing an endpoint re-validates against the spec §1.6 rules:
 * - same node at both ends → rejected ("关系的起点和终点不能是同一个节点");
 * - current kind no longer allowed for the new endpoint kinds → auto-switches to
 *   ASSOCIATION (or the first allowed kind), reported via `autoSwitched`;
 * - no allowed kind at all → rejected ("这两个节点之间没有可用的关系类型");
 * - duplicate (same kind + same direction) → rejected, original value restored.
 * On any rejection the relation is left untouched.
 */
export function updateRelation(model: Model, id: string, patch: RelationUpdatePatch): RelationUpdateResult {
    const relation = findRelation(model, id);
    if (!relation) {
        return { ok: false, reason: "关系不存在" };
    }
    // `lineStyle: null` is a patch command (delete the field), never a value stored on the relation.
    const { lineStyle: lineStylePatch, ...fieldPatch } = patch;
    const next: ClassRelation = { ...relation, ...fieldPatch };
    const from = findClassifier(model, next.fromId);
    const to = findClassifier(model, next.toId);
    if (!from || !to) {
        return { ok: false, reason: "起点或终点不存在" };
    }
    if (next.fromId === next.toId) {
        return { ok: false, reason: "关系的起点和终点不能是同一个节点" };
    }
    const endpointsChanged = next.fromId !== relation.fromId || next.toId !== relation.toId;
    let autoSwitched: RelationUpdateAutoSwitch | undefined;
    if (endpointsChanged) {
        const allowed = allowedRelationKinds(from.kind, to.kind);
        if (allowed.length === 0) {
            return { ok: false, reason: "这两个节点之间没有可用的关系类型" };
        }
        if (!allowed.includes(next.kind)) {
            if (patch.kind !== undefined) {
                // Caller explicitly asked for this kind together with new endpoints.
                return { ok: false, reason: relationEndpointError(next.kind, from.kind, to.kind) ?? "关系类型与两端的节点类型不匹配" };
            }
            const fallback: RelationKind = allowed.includes("ASSOCIATION") ? "ASSOCIATION" : allowed[0];
            autoSwitched = { from: relation.kind, to: fallback };
            next.kind = fallback;
        }
    } else {
        const endpointError = relationEndpointError(next.kind, from.kind, to.kind);
        if (endpointError !== null) {
            return { ok: false, reason: endpointError };
        }
    }
    if (findDuplicateRelation(model, next.kind, next.fromId, next.toId, id)) {
        return { ok: false, reason: duplicateRelationMessage(model, next.kind, next.fromId, next.toId) };
    }
    relation.kind = next.kind;
    relation.fromId = next.fromId;
    relation.toId = next.toId;
    relation.label = next.label;
    relation.fromMultiplicity = next.fromMultiplicity;
    relation.toMultiplicity = next.toMultiplicity;
    // 0.9.0 §22.2.4: line style patch — null deletes the field (auto); undefined leaves it unchanged.
    if (lineStylePatch === null) {
        delete relation.lineStyle;
    } else if (isRelationLineStyle(lineStylePatch)) {
        relation.lineStyle = lineStylePatch;
    }
    // v0.2.0 §10.8: an association class cannot be an endpoint — changing endpoints clears it.
    if (relation.associationClassId !== undefined && relation.associationClassId !== null) {
        if (relation.associationClassId === relation.fromId || relation.associationClassId === relation.toId) {
            delete relation.associationClassId;
        }
    }
    // v1.7 §14.9: a manual route belongs to the old endpoints — changing fromId / toId clears it
    // (kind / label / multiplicity / association class changes keep it). Rejected updates return above.
    if (endpointsChanged) {
        clearRelationRouteOverride(model, id);
    }
    return autoSwitched ? { ok: true, relation, autoSwitched } : { ok: true, relation };
}

/**
 * v0.2.0 §10.8: attaches (`classifierId`) or clears (`null`) the association class of a
 * relation. A node can be the association class of at most one relation: attaching it here
 * detaches it from any other relation. The association class cannot be an endpoint of this
 * relation; unknown nodes / relations are rejected without touching the model.
 */
export function setRelationAssociationClass(
    model: Model,
    relationId: string,
    classifierId: string | null
): { ok: true; relation: ClassRelation } | { ok: false; reason: string } {
    const relation = findRelation(model, relationId);
    if (!relation) {
        return { ok: false, reason: "关系不存在" };
    }
    if (classifierId === null || classifierId === "") {
        delete relation.associationClassId;
        return { ok: true, relation };
    }
    if (!findClassifier(model, classifierId)) {
        return { ok: false, reason: "关联类不存在" };
    }
    if (classifierId === relation.fromId || classifierId === relation.toId) {
        return { ok: false, reason: "关联类不能是该关系的起点或终点" };
    }
    for (const other of model.relations) {
        if (other.id !== relation.id && other.associationClassId === classifierId) {
            delete other.associationClassId;
        }
    }
    relation.associationClassId = classifierId;
    // 0.9.0 §22.2.5: keep the canonical key order … associationClassId?, lineStyle? when lineStyle
    // was set before the association class (delete + re-add moves it back to the end).
    if (relation.lineStyle !== undefined) {
        const lineStyle = relation.lineStyle;
        delete relation.lineStyle;
        relation.lineStyle = lineStyle;
    }
    return { ok: true, relation };
}

export function deleteRelation(model: Model, id: string): boolean {
    const index = model.relations.findIndex((relation) => relation.id === id);
    if (index < 0) {
        return false;
    }
    // v0.2.0 §10.8: the association class node (if any) stays and returns to the normal auto layout.
    model.relations.splice(index, 1);
    // v1.7 §14.9: the manual route (if any) is removed with the relation.
    clearRelationRouteOverride(model, id);
    // v1.5 §11.4: notes attached to this relation are deleted with it.
    removeNotesWhere(model, (note) => note.targetKind === "relation" && note.targetId === id);
    return true;
}

// ---- Member lines ----

/** Splits a free-text input into trimmed non-empty member lines (batch entry / paste). */
export function splitMemberLines(text: string): string[] {
    return String(text ?? "")
        .split(/\r\n|\r|\n/)
        .map((line) => line.trim())
        .filter((line) => line !== "");
}

function memberList(classifier: Classifier, field: MemberField): MemberLine[] {
    return classifier[field];
}

/**
 * Appends lines to a classifier's attribute / method list (batch entry:
 * trims each line, ignores empty lines, gives every line a fresh id).
 * Returns the newly added lines.
 */
export function addMemberLines(model: Model, classifierId: string, field: MemberField, texts: string[]): { classifier: Classifier | null; added: MemberLine[] } {
    const classifier = findClassifier(model, classifierId);
    if (!classifier) {
        return { classifier: null, added: [] };
    }
    const list = memberList(classifier, field);
    const taken = collectMemberIds(classifier);
    const added: MemberLine[] = [];
    for (const raw of texts) {
        const text = singleLineText(raw).trim();
        if (text === "") {
            continue;
        }
        const id = createId("m", taken);
        taken.add(id);
        const line: MemberLine = { id, text };
        list.push(line);
        added.push(line);
    }
    return { classifier, added };
}

/**
 * Inserts a new line (default empty — inline Enter) after `afterId`; when
 * `afterId` is null or not found the line is appended at the end. Returns the
 * new line.
 */
export function insertMemberLine(model: Model, classifierId: string, field: MemberField, afterId: string | null, text = ""): MemberLine | null {
    const classifier = findClassifier(model, classifierId);
    if (!classifier) {
        return null;
    }
    const list = memberList(classifier, field);
    const index = afterId === null ? -1 : list.findIndex((line) => line.id === afterId);
    const line: MemberLine = { id: createId("m", collectMemberIds(classifier)), text: singleLineText(text) };
    if (index < 0) {
        list.push(line);
    } else {
        list.splice(index + 1, 0, line);
    }
    return line;
}

/** Inline edit: updates the text of one line (single-line normalized). */
export function updateMemberLine(model: Model, classifierId: string, field: MemberField, lineId: string, text: string): boolean {
    const classifier = findClassifier(model, classifierId);
    const line = classifier ? memberList(classifier, field).find((item) => item.id === lineId) : undefined;
    if (!line) {
        return false;
    }
    line.text = singleLineText(text);
    return true;
}

export function deleteMemberLine(model: Model, classifierId: string, field: MemberField, lineId: string): boolean {
    const classifier = findClassifier(model, classifierId);
    if (!classifier) {
        return false;
    }
    const list = memberList(classifier, field);
    const index = list.findIndex((line) => line.id === lineId);
    if (index < 0) {
        return false;
    }
    list.splice(index, 1);
    return true;
}

/** Moves a line up (delta = -1) or down (delta = +1) by one position; false at boundaries. */
export function moveMemberLine(model: Model, classifierId: string, field: MemberField, lineId: string, delta: -1 | 1): boolean {
    const classifier = findClassifier(model, classifierId);
    if (!classifier) {
        return false;
    }
    const list = memberList(classifier, field);
    const index = list.findIndex((line) => line.id === lineId);
    const target = index + delta;
    if (index < 0 || target < 0 || target >= list.length) {
        return false;
    }
    const [line] = list.splice(index, 1);
    list.splice(target, 0, line);
    return true;
}

/** Human-readable name for a classifier (used in confirm dialogs / chips). */
export function classifierLabel(classifier: Classifier | null | undefined): string {
    return classifierDisplayName(classifier) || "?";
}
