/**
 * UML class diagram schema (product spec v1.0 §1, technical baseline #13
 * schema v2; storage envelope v4 since 0.2.0 §10.4 / #40). Each project holds
 * one Model; packages, classifiers and relations live in flat top-level
 * arrays; ownership is expressed only by `parentId` / `packageId` / `fromId` /
 * `toId`. Array order is display and layout order — there is no `order` field.
 */

export const UML_SCHEMA_VERSION = 4 as const;

// ---- Storage wrapper (metadata, not product fields, not shown in forms) ----

/**
 * One project file `projects/<id>.json` (0.2.0 §10.4 / #40). Schema v4 only
 * changes the storage envelope: the `Model` structure is unchanged, and v2 /
 * v3 files are read and upgraded in memory.
 */
export interface ModelFile {
    schemaVersion: 4;
    rev: number;
    updatedAt: string;
    model: Model;
}

// ---- Top-level model: one Model per workspace ----

/** Manual geometry override for one package (spec v1.2 §1.2/§5.1). Coordinates are relative to the parent package's effective frame; root packages use world coordinates. */
export interface PackageLayoutOverride {
    x?: number;
    y?: number;
    w?: number;
    h?: number;
}

/**
 * Manual position / size override for one class / interface (spec v1.3 §2.9/§5.7,
 * v0.2.0 §10.10). Coordinates are relative to the owning package's effective frame,
 * or world coordinates (before page normalization, may be negative) when unassigned.
 * Optional `w` / `h` enlarge the box beyond its natural content size; absent = natural
 * size (old data without w / h stays byte-identical).
 */
export interface ClassifierLayoutOverride {
    x: number;
    y: number;
    w?: number;
    h?: number;
}

/** Optional layout overrides persisted in schema v3. Present only when at least one override exists. */
export interface ModelLayout {
    packages?: Record<string, PackageLayoutOverride>;
    classifiers?: Record<string, ClassifierLayoutOverride>;
}

export interface Model {
    /** Required, <= 60 chars; default export file name. */
    name: string;
    packages: PackageNode[];
    classifiers: Classifier[];
    relations: ClassRelation[];
    /** Present only when at least one package or classifier override exists (absent = pure auto layout, byte-identical to v2). */
    layout?: ModelLayout;
}

/** A package; nested packages reference their parent via `parentId`. */
export interface PackageNode {
    /** Frontend-generated, globally unique, immutable after creation. */
    id: string;
    /** null = top-level package. Must point to an existing package; never itself or a descendant. */
    parentId: string | null;
    /** Required, <= 40 chars. */
    name: string;
}

export type ClassifierKind = "class" | "interface";

/** A class or interface; both live in `Model.classifiers`, distinguished by `kind`. */
export interface Classifier {
    /** Stable id; export cell id = node-{id}. */
    id: string;
    /** Chosen at creation, never switched afterwards. */
    kind: ClassifierKind;
    /** null = root-level (not inside any package). */
    packageId: string | null;
    /** Required, <= 40 chars. */
    name: string;
    /** Only meaningful for classes (italic class name); ignored for interfaces. */
    abstract: boolean;
    /** Attribute lines (embedded, order = display order). */
    attributes: MemberLine[];
    /** Method lines (embedded, order = display order). */
    methods: MemberLine[];
}

/**
 * One free-text attribute / method line. `text` is the user's verbatim input
 * and the single source of truth (lossless round-trip); visibility / static /
 * abstract / display are derived at render time by `parseMember`.
 */
export interface MemberLine {
    id: string;
    text: string;
}

export const RELATION_KINDS = [
    "INHERITANCE",
    "REALIZATION",
    "ASSOCIATION",
    "DIRECTED_ASSOCIATION",
    "AGGREGATION",
    "COMPOSITION",
    "DEPENDENCY"
] as const;

export type RelationKind = (typeof RELATION_KINDS)[number];

export const DEFAULT_RELATION_KIND: RelationKind = "ASSOCIATION";

export function isRelationKind(value: unknown): value is RelationKind {
    return typeof value === "string" && (RELATION_KINDS as readonly string[]).includes(value);
}

/** A relation between two classifiers. Direction semantics are defined per kind (spec §1.6). */
export interface ClassRelation {
    /** Stable id; export cell ids rel-{id}, rel-mf-{id}, rel-mt-{id}. */
    id: string;
    kind: RelationKind;
    /** Source classifier id (must exist). */
    fromId: string;
    /** Target classifier id (must exist, different from `fromId`). */
    toId: string;
    /** Optional label, <= 40 chars; drawn only when trim() is non-empty. */
    label: string;
    /** Start-end multiplicity, stored verbatim (<= 10 chars); drawn only when trim() is non-empty. */
    fromMultiplicity: string;
    /** End multiplicity, stored verbatim (<= 10 chars); drawn only when trim() is non-empty. */
    toMultiplicity: string;
    /**
     * v0.2.0 §10.8: optional association class (a third class / interface attached to the
     * middle of this relation by a dashed line). Absent when none — never serialized as
     * null so models without an association class stay byte-identical.
     */
    associationClassId?: string | null;
}

export const LIMITS = {
    modelName: 60,
    packageName: 40,
    classifierName: 40,
    label: 40,
    multiplicity: 10
} as const;

/**
 * Endpoint-kind rules for the seven relation kinds (spec v1.4 §10.5 / §1.6).
 * `from` lists the allowed source classifier kinds, `to` the allowed target kinds.
 */
export const RELATION_ENDPOINTS: Record<RelationKind, { from: readonly ClassifierKind[]; to: readonly ClassifierKind[] }> = {
    INHERITANCE: { from: ["class"], to: ["class"] },
    REALIZATION: { from: ["class"], to: ["interface"] },
    ASSOCIATION: { from: ["class", "interface"], to: ["class", "interface"] },
    DIRECTED_ASSOCIATION: { from: ["class", "interface"], to: ["class", "interface"] },
    AGGREGATION: { from: ["class"], to: ["class"] },
    COMPOSITION: { from: ["class"], to: ["class"] },
    DEPENDENCY: { from: ["class", "interface"], to: ["class", "interface"] }
};

/** Preset multiplicity values offered in the combobox (spec §4.2, fixed order). */
export const MULTIPLICITY_PRESETS = ["", "1", "0..1", "0..*", "1..*", "*"] as const;

/** Returns a fresh empty model. */
export function createEmptyModel(name = ""): Model {
    return {
        name,
        packages: [],
        classifiers: [],
        relations: []
    };
}
