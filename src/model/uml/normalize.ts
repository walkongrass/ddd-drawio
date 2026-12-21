import { singleLineText } from "./parseMember";
import { hasUseCaseContent, normalizeUseCase } from "./useCase";
import {
    DEFAULT_RELATION_KIND,
    LIMITS,
    MAX_ROUTE_POINTS,
    isNoteTargetKind,
    isRelationKind,
    isRelationLineStyle,
    type Classifier,
    type ClassifierKind,
    type ClassifierLayoutOverride,
    type ClassRelation,
    type MemberLine,
    type Model,
    type ModelLayout,
    type Note,
    type NoteLayoutOverride,
    type PackageLayoutOverride,
    type PackageNode,
    type RoutePoint
} from "./types";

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
    if (typeof value === "string" && value !== "") {
        return value;
    }
    return null;
}

function normalizePackages(raw: unknown): PackageNode[] {
    if (!Array.isArray(raw)) {
        return [];
    }
    const packages: PackageNode[] = [];
    const seen = new Set<string>();
    for (const item of raw) {
        if (!isObject(item)) {
            continue;
        }
        const id = asString(item.id);
        if (id === "" || seen.has(id)) {
            continue;
        }
        seen.add(id);
        packages.push({
            id,
            parentId: asNullableId(item.parentId),
            name: asString(item.name)
        });
    }
    const byId = new Map(packages.map((pkg) => [pkg.id, pkg]));
    // Drop dangling / self references.
    for (const pkg of packages) {
        if (pkg.parentId !== null && (!byId.has(pkg.parentId) || pkg.parentId === pkg.id)) {
            pkg.parentId = null;
        }
    }
    // Break cycles: if following parent links loops back, detach that package.
    for (const pkg of packages) {
        const seenChain = new Set<string>([pkg.id]);
        let current = pkg.parentId;
        let guard = 0;
        while (current !== null && guard++ < packages.length + 1) {
            if (seenChain.has(current)) {
                pkg.parentId = null;
                break;
            }
            seenChain.add(current);
            current = byId.get(current)?.parentId ?? null;
        }
    }
    return packages;
}

function normalizeMemberLines(raw: unknown, classifierId: string, field: "a" | "m"): MemberLine[] {
    if (!Array.isArray(raw)) {
        return [];
    }
    const lines: MemberLine[] = [];
    const seen = new Set<string>();
    raw.forEach((item, index) => {
        let id = "";
        let text = "";
        if (typeof item === "string") {
            text = item;
        } else if (isObject(item)) {
            id = asString(item.id);
            text = asString(item.text);
        } else {
            return;
        }
        if (id === "" || seen.has(id)) {
            id = `m-${classifierId}-${field}${index + 1}`;
            let suffix = 1;
            while (seen.has(id)) {
                id = `m-${classifierId}-${field}${index + 1}-${suffix++}`;
            }
        }
        seen.add(id);
        lines.push({ id, text: singleLineText(text) });
    });
    return lines;
}

function normalizeClassifiers(raw: unknown): Classifier[] {
    if (!Array.isArray(raw)) {
        return [];
    }
    const classifiers: Classifier[] = [];
    const seen = new Set<string>();
    for (const item of raw) {
        if (!isObject(item)) {
            continue;
        }
        const id = asString(item.id);
        if (id === "" || seen.has(id)) {
            continue;
        }
        seen.add(id);
        const kind: ClassifierKind = item.kind === "interface" ? "interface" : "class";
        classifiers.push({
            id,
            kind,
            packageId: asNullableId(item.packageId),
            name: asString(item.name),
            // Interfaces never carry the abstract flag (spec §1.4 / #15 §1).
            abstract: kind === "class" && item.abstract === true,
            attributes: normalizeMemberLines(item.attributes, id, "a"),
            methods: normalizeMemberLines(item.methods, id, "m")
        });
    }
    return classifiers;
}

function normalizeRelations(raw: unknown, classifierIds: Set<string>): ClassRelation[] {
    if (!Array.isArray(raw)) {
        return [];
    }
    const relations: ClassRelation[] = [];
    const seen = new Set<string>();
    // v0.2.0 §10.8: a node may be the association class of at most one relation — the first
    // relation in `relations[]` order keeps it, later duplicate references are cleared.
    const usedAssoc = new Set<string>();
    for (const item of raw) {
        if (!isObject(item)) {
            continue;
        }
        const id = asString(item.id);
        if (id === "" || seen.has(id)) {
            continue;
        }
        const fromId = asString(item.fromId);
        const toId = asString(item.toId);
        // Dangling endpoints or self-loops are discarded (spec §1.6 悬空清理).
        if (!classifierIds.has(fromId) || !classifierIds.has(toId) || fromId === toId) {
            continue;
        }
        const rawKind = asString(item.kind).toUpperCase();
        seen.add(id);
        const relation: ClassRelation = {
            id,
            kind: isRelationKind(rawKind) ? rawKind : DEFAULT_RELATION_KIND,
            fromId,
            toId,
            label: asString(item.label),
            fromMultiplicity: asString(item.fromMultiplicity),
            toMultiplicity: asString(item.toMultiplicity)
        };
        // Association class reference: must point to an existing third node (not an endpoint)
        // and not be referenced by an earlier relation; otherwise silently omitted.
        const associationClassId = asString(item.associationClassId);
        if (
            associationClassId !== "" &&
            classifierIds.has(associationClassId) &&
            associationClassId !== fromId &&
            associationClassId !== toId &&
            !usedAssoc.has(associationClassId)
        ) {
            relation.associationClassId = associationClassId;
            usedAssoc.add(associationClassId);
        }
        // 0.9.0 §22.2.5: optional line style — only the exact strings "straight" / "bend" are kept;
        // "auto", wrong case, non-strings and null are dropped and never written. Old projects
        // (bend points without lineStyle) are not backfilled: effectiveLineStyle treats them as "bend".
        if (isRelationLineStyle(item.lineStyle)) {
            relation.lineStyle = item.lineStyle;
        }
        relations.push(relation);
    }
    return relations;
}

export const LAYOUT_COORD_MIN = -100000;
export const LAYOUT_COORD_MAX = 100000;
export const LAYOUT_SIZE_MIN = 1;
export const LAYOUT_SIZE_MAX = 4000;
/** v0.2.0 §10.10: classifier w / h clamp range (effective lower bound = natural content size). */
export const CLASSIFIER_SIZE_MIN = 1;
export const CLASSIFIER_SIZE_MAX = 100000;

/**
 * Canonical note text normalization (spec v1.5 §11.1): \r\n? → \n, strip trailing whitespace on
 * every line, trim overall, truncate to LIMITS.noteText code points. Empty result = invalid note.
 */
export function normalizeNoteText(raw: unknown): string {
    const unified = asString(raw).replace(/\r\n?/g, "\n");
    const trimmed = unified
        .split("\n")
        .map((line) => line.trimEnd())
        .join("\n")
        .trim();
    const chars = Array.from(trimmed);
    return chars.length > LIMITS.noteText ? chars.slice(0, LIMITS.noteText).join("") : trimmed;
}

/**
 * Normalizes `Model.notes` (spec v1.5 §11.1). Items are kept in array order; an item with a
 * missing / duplicate id, an unknown targetKind, a targetId absent from the matching normalized
 * collection, or empty text after normalization is dropped. Count is never truncated silently —
 * MAX_NOTES is enforced by validate / addNote.
 */
function normalizeNotes(
    raw: unknown,
    packageIds: Set<string>,
    classifierIds: Set<string>,
    relationIds: Set<string>
): Note[] {
    if (!Array.isArray(raw)) {
        return [];
    }
    const notes: Note[] = [];
    const seen = new Set<string>();
    for (const item of raw) {
        if (!isObject(item)) {
            continue;
        }
        const id = asString(item.id);
        if (id === "" || seen.has(id)) {
            continue;
        }
        const targetKind = item.targetKind;
        if (!isNoteTargetKind(targetKind)) {
            continue;
        }
        const targetId = asString(item.targetId);
        const pool = targetKind === "classifier" ? classifierIds : targetKind === "package" ? packageIds : relationIds;
        if (targetId === "" || !pool.has(targetId)) {
            continue;
        }
        const text = normalizeNoteText(item.text);
        if (text === "") {
            continue;
        }
        seen.add(id);
        notes.push({ id, text, targetKind, targetId });
    }
    return notes;
}

function normalizeLayout(
    raw: unknown,
    packageIds: Set<string>,
    classifierIds: Set<string>,
    noteIds: Set<string>,
    relationIds: Set<string>
): ModelLayout | undefined {
    if (!isObject(raw)) {
        return undefined;
    }
    const packages: Record<string, PackageLayoutOverride> = {};
    if (isObject(raw.packages)) {
        for (const [id, value] of Object.entries(raw.packages)) {
            if (!packageIds.has(id) || !isObject(value)) {
                continue;
            }
            const num = (field: string): number | undefined => {
                const fieldValue = value[field];
                return typeof fieldValue === "number" && Number.isFinite(fieldValue) ? Math.round(fieldValue) : undefined;
            };
            const x = num("x");
            const y = num("y");
            const w = num("w");
            const h = num("h");
            const entry: PackageLayoutOverride = {};
            // A manual position requires both coordinates; a lone x or y is dropped.
            if (x !== undefined && y !== undefined) {
                entry.x = Math.max(LAYOUT_COORD_MIN, Math.min(LAYOUT_COORD_MAX, x));
                entry.y = Math.max(LAYOUT_COORD_MIN, Math.min(LAYOUT_COORD_MAX, y));
            }
            if (w !== undefined) {
                entry.w = Math.max(LAYOUT_SIZE_MIN, Math.min(LAYOUT_SIZE_MAX, w));
            }
            if (h !== undefined) {
                entry.h = Math.max(LAYOUT_SIZE_MIN, Math.min(LAYOUT_SIZE_MAX, h));
            }
            if (Object.keys(entry).length > 0) {
                packages[id] = entry;
            }
        }
    }
    const classifiers: Record<string, ClassifierLayoutOverride> = {};
    if (isObject(raw.classifiers)) {
        for (const [id, value] of Object.entries(raw.classifiers)) {
            if (!classifierIds.has(id) || !isObject(value)) {
                continue;
            }
            const x = value.x;
            const y = value.y;
            // A classifier manual position requires both finite coordinates; otherwise the whole entry is dropped.
            if (typeof x !== "number" || !Number.isFinite(x) || typeof y !== "number" || !Number.isFinite(y)) {
                continue;
            }
            const entry: ClassifierLayoutOverride = {
                x: Math.max(LAYOUT_COORD_MIN, Math.min(LAYOUT_COORD_MAX, Math.round(x))),
                y: Math.max(LAYOUT_COORD_MIN, Math.min(LAYOUT_COORD_MAX, Math.round(y)))
            };
            // v0.2.0 §10.10: optional w / h — finite numbers rounded and clamped to [1, 100000];
            // invalid or absent values are omitted (never serialized as null) so models without
            // a size override stay byte-identical.
            for (const key of ["w", "h"] as const) {
                const size = value[key];
                if (typeof size === "number" && Number.isFinite(size)) {
                    entry[key] = Math.max(CLASSIFIER_SIZE_MIN, Math.min(CLASSIFIER_SIZE_MAX, Math.round(size)));
                }
            }
            classifiers[id] = entry;
        }
    }
    const notes: Record<string, NoteLayoutOverride> = {};
    if (isObject(raw.notes)) {
        for (const [id, value] of Object.entries(raw.notes)) {
            if (!noteIds.has(id) || !isObject(value)) {
                continue;
            }
            const x = value.x;
            const y = value.y;
            // A note manual position requires both finite coordinates; otherwise the whole entry is dropped.
            if (typeof x !== "number" || !Number.isFinite(x) || typeof y !== "number" || !Number.isFinite(y)) {
                continue;
            }
            notes[id] = {
                x: Math.max(LAYOUT_COORD_MIN, Math.min(LAYOUT_COORD_MAX, Math.round(x))),
                y: Math.max(LAYOUT_COORD_MIN, Math.min(LAYOUT_COORD_MAX, Math.round(y)))
            };
        }
    }
    // v1.7 §14.4: manual relation routes — relation id → [{ x, y }, ...] in world coordinates.
    // Unknown relation keys / non-array values are dropped as a whole; a bad point is skipped while the
    // rest of the route is kept; only the first MAX_ROUTE_POINTS valid points are kept; empty → no key.
    const relations: Record<string, RoutePoint[]> = {};
    if (isObject(raw.relations)) {
        for (const [id, value] of Object.entries(raw.relations)) {
            if (!relationIds.has(id) || !Array.isArray(value)) {
                continue;
            }
            const points: RoutePoint[] = [];
            for (const item of value) {
                if (points.length >= MAX_ROUTE_POINTS) {
                    break;
                }
                if (!isObject(item)) {
                    continue;
                }
                const x = item.x;
                const y = item.y;
                if (typeof x !== "number" || !Number.isFinite(x) || typeof y !== "number" || !Number.isFinite(y)) {
                    continue;
                }
                points.push({
                    x: Math.max(LAYOUT_COORD_MIN, Math.min(LAYOUT_COORD_MAX, Math.round(x))),
                    y: Math.max(LAYOUT_COORD_MIN, Math.min(LAYOUT_COORD_MAX, Math.round(y)))
                });
            }
            if (points.length > 0) {
                relations[id] = points;
            }
        }
    }
    const layout: ModelLayout = {};
    if (Object.keys(packages).length > 0) {
        layout.packages = packages;
    }
    if (Object.keys(classifiers).length > 0) {
        layout.classifiers = classifiers;
    }
    if (Object.keys(notes).length > 0) {
        layout.notes = notes;
    }
    if (Object.keys(relations).length > 0) {
        layout.relations = relations;
    }
    return layout.packages !== undefined ||
        layout.classifiers !== undefined ||
        layout.notes !== undefined ||
        layout.relations !== undefined
        ? layout
        : undefined;
}

/**
 * Normalizes an arbitrary parsed value into a complete schema v4 Model.
 * Always returns fresh objects with every field present (the optional `notes`
 * and `layout` keys are omitted when empty / no valid overrides); never throws.
 */
export function normalizeModel(raw: unknown): Model {
    const source: Record<string, unknown> = isObject(raw) ? raw : {};
    const packages = normalizePackages(source.packages);
    const classifiers = normalizeClassifiers(source.classifiers);
    const packageIds = new Set(packages.map((pkg) => pkg.id));
    for (const classifier of classifiers) {
        if (classifier.packageId !== null && !packageIds.has(classifier.packageId)) {
            classifier.packageId = null;
        }
    }
    const classifierIds = new Set(classifiers.map((classifier) => classifier.id));
    const relations = normalizeRelations(source.relations, classifierIds);
    const relationIds = new Set(relations.map((relation) => relation.id));
    const notes = normalizeNotes(source.notes, packageIds, classifierIds, relationIds);
    const noteIds = new Set(notes.map((note) => note.id));
    const layout = normalizeLayout(source.layout, packageIds, classifierIds, noteIds, relationIds);
    const result: Model = {
        name: asString(source.name),
        packages,
        classifiers,
        relations
    };
    if (notes.length > 0) {
        result.notes = notes;
    }
    if (layout) {
        result.layout = layout;
    }
    // v1.10 §20.1: optional use case diagram — only present when it carries content; empty
    // diagrams are never serialized so class-only models stay byte-identical to 0.6.0.
    const useCase = normalizeUseCase(source.useCase);
    if (hasUseCaseContent(useCase)) {
        result.useCase = useCase;
    }
    return result;
}
