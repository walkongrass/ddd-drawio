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

/** Manual world-coordinate position override for one note label (spec v1.5 §11.1). Clamped to ±100000, rounded. */
export interface NoteLayoutOverride {
    x: number;
    y: number;
}

/** Manual route bend point for one relation (spec v1.7 §14.4, v0.4.0). World coordinates (before page normalization), rounded integers clamped to ±100000. */
export interface RoutePoint {
    x: number;
    y: number;
}

/** Maximum manual route points per relation (spec v1.7 §14.4). */
export const MAX_ROUTE_POINTS = 32;

/** Optional layout overrides persisted in schema v4. Present only when at least one override exists. */
export interface ModelLayout {
    packages?: Record<string, PackageLayoutOverride>;
    classifiers?: Record<string, ClassifierLayoutOverride>;
    /** Manual note label positions (world coordinates, before page normalization); present only when non-empty (spec v1.5 §11.1). */
    notes?: Record<string, NoteLayoutOverride>;
    /** v1.7 §14.4: manual relation route bend points (world coordinates); present only when non-empty. Empty / absent = automatic routing. */
    relations?: Record<string, RoutePoint[]>;
}

export interface Model {
    /** Required, <= 60 chars; default export file name. */
    name: string;
    packages: PackageNode[];
    classifiers: Classifier[];
    relations: ClassRelation[];
    /**
     * v1.5 §11.1: optional flat note list (spec v1.5 §11.1). Array order = preview draw order = export cell
     * order. Present only when at least one valid note exists — never serialized when empty so models
     * without notes stay byte-identical to v1.4. Storage envelope stays schemaVersion 4.
     */
    notes?: Note[];
    /** Present only when at least one package, classifier or note override exists (absent = pure auto layout). */
    layout?: ModelLayout;
    /**
     * 0.7.0 (spec v1.10 §20.1): optional use case diagram stored in the same project file.
     * Present only when the use case diagram has content (at least one actor / boundary / use
     * case); pure class-diagram models never serialize this key (byte-identical to 0.6.0).
     * Storage envelope stays schemaVersion 4.
     */
    useCase?: UseCaseDiagram;
    /**
     * 0.12.0 (spec v1.17 §25.3): optional sequence diagrams stored in the same project file.
     * Array order = tree order = export page order. Present only when the array is non-empty
     * (empty arrays drop the key → class-only / class + use case projects stay byte-identical).
     * Storage envelope stays schemaVersion 4.
     */
    sequence?: SequenceDiagram[];
}

// ---- Sequence diagram (spec v1.17 §25.3, v0.12.0) ----

export const SEQ_MESSAGE_KINDS = ["sync", "async", "reply"] as const;

export type SeqMessageKind = (typeof SEQ_MESSAGE_KINDS)[number];

export function isSeqMessageKind(value: unknown): value is SeqMessageKind {
    return typeof value === "string" && (SEQ_MESSAGE_KINDS as readonly string[]).includes(value);
}

/** One-way reference from a sequence participant to a class-diagram classifier or use case diagram use case (E1–E6). */
export interface SeqParticipantRef {
    kind: "classifier" | "usecase";
    id: string;
}

/** One sequence diagram participant (header box + lifeline). Export cell ids seq-participant-{id} / seq-lifeline-{id}. */
export interface SeqParticipant {
    /** Prefix sp-; unique within the diagram (shared namespace with messages / notes). */
    id: string;
    /** Required, <= 40 code points; snapshot of the referenced object's name when `ref` is set. */
    name: string;
    /** Optional one-way reference; dropped by normalize when the target no longer exists (the name snapshot is kept). */
    ref?: SeqParticipantRef;
    /**
     * 0.15.0 (spec v1.20 §28.2): extra downward length of this participant's lifeline, relative to
     * the content bottom `lifelineBottom` (view / SVG px, integer, [1, 4000]). Absent = content
     * bottom. `0` is never serialized (resetting deletes the key) so projects without an
     * extension stay byte-identical.
     */
    lifelineExt?: number;
}

/** One sequence message (sync call / async call / reply). Export cells seq-msg-{id} + seq-msg-label-{id}. */
export interface SeqMessage {
    /** Prefix sm-; unique within the diagram. */
    id: string;
    kind: SeqMessageKind;
    /** Participant id; sync / async may target itself (self-call), reply may not. */
    fromId: string;
    toId: string;
    /** Required (trim non-empty), <= 60 code points. */
    label: string;
}

/** One note anchored to the top (messageId = null) or below a message row. Export cell seq-note-{id}. */
export interface SeqNote {
    /** Prefix sn-; unique within the diagram. */
    id: string;
    /** Required, <= 200 code points (normalized like class-diagram notes). */
    text: string;
    /** Anchor message id, or null = top of the diagram (before the first message). */
    messageId: string | null;
}

/** One sequence diagram (model.sequence[], spec v1.17 §25.3.1). No manual layout field in v1. */
export interface SequenceDiagram {
    /** Prefix sd-; unique across model.sequence. */
    id: string;
    /** Required, <= 40 code points; export page name. */
    name: string;
    /** Array order = left-to-right columns. */
    participants: SeqParticipant[];
    /** Array order = top-to-bottom rows. */
    messages: SeqMessage[];
    /** Present only when non-empty. */
    notes?: SeqNote[];
}

// ---- Use case diagram (spec v1.10 §20.1, v0.7.0) ----

export const USE_CASE_RELATION_KINDS = ["ASSOCIATION", "INCLUDE", "EXTEND", "GENERALIZATION"] as const;

export type UseCaseRelationKind = (typeof USE_CASE_RELATION_KINDS)[number];

export function isUseCaseRelationKind(value: unknown): value is UseCaseRelationKind {
    return typeof value === "string" && (USE_CASE_RELATION_KINDS as readonly string[]).includes(value);
}

/** Participant (stick figure). Export cell id = uc-actor-{id}. */
export interface ActorNode {
    /** Frontend-generated, immutable after creation; prefix ac-. */
    id: string;
    /** Required, <= 40 code points. */
    name: string;
}

/** System boundary (non-nested container around use cases). Export cell id = uc-boundary-{id}. */
export interface SystemBoundary {
    id: string;
    /** Required, <= 40 code points. */
    name: string;
}

/** One use case (ellipse). Export cell id = uc-usecase-{id}. */
export interface UseCaseNode {
    id: string;
    /** Required, <= 40 code points. */
    name: string;
    /** Owning system boundary id, or null when unassigned. */
    boundaryId: string | null;
}

/** One use case relation (spec v1.10 §20.1.2). Export cells = uc-rel-{id} (+ uc-rel-label-{id}). */
export interface UseCaseRelation {
    /** Prefix ur-. */
    id: string;
    kind: UseCaseRelationKind;
    fromId: string;
    toId: string;
    /** Optional label (<= 40 code points); only shown for ASSOCIATION. */
    label: string;
}

/** Manual world-coordinate position (element bounding box top-left, before page normalization). */
export interface UseCaseLayoutPoint {
    x: number;
    y: number;
}

/**
 * Manual system boundary geometry (spec v1.12 §21.4): world coordinates of the boundary box top-left
 * (integer, clamped ±50000) plus optional manual size (positive integer, clamped [1, 4000]).
 * `w` / `h` omitted = automatic size (effective size = max(natural size, manual size)).
 */
export interface UseCaseBoundaryLayoutOverride {
    x: number;
    y: number;
    w?: number;
    h?: number;
}

/** Manual geometry overrides (spec v1.10 §20.5.2, v1.12 §21.4); present only when at least one override exists. */
export interface UseCaseLayout {
    actors?: Record<string, UseCaseLayoutPoint>;
    useCases?: Record<string, UseCaseLayoutPoint>;
    /** Manual boundary overrides keyed by system boundary id (v1.12 §21.4). */
    boundaries?: Record<string, UseCaseBoundaryLayoutOverride>;
}

/** The whole use case diagram (model.useCase, spec v1.10 §20.1.1). */
export interface UseCaseDiagram {
    actors: ActorNode[];
    boundaries: SystemBoundary[];
    useCases: UseCaseNode[];
    relations: UseCaseRelation[];
    layout?: UseCaseLayout;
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

/**
 * 0.9.0 §22.2.5 (spec v1.13): three line-style modes for a class-diagram relation —
 * "auto" = automatic routing (default, never serialized), "straight" = forced straight line,
 * "bend" = manual polyline (free bends; without bend points it draws like "auto").
 */
export const LINE_STYLES = ["auto", "straight", "bend"] as const;

export type LineStyle = (typeof LINE_STYLES)[number];

/** Persisted line styles: only these two values are ever written to `ClassRelation.lineStyle`. */
export const RELATION_LINE_STYLES = ["straight", "bend"] as const;

export type RelationLineStyle = (typeof RELATION_LINE_STYLES)[number];

export function isRelationLineStyle(value: unknown): value is RelationLineStyle {
    return typeof value === "string" && (RELATION_LINE_STYLES as readonly string[]).includes(value);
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
    /**
     * 0.9.0 §22.2.5 (spec v1.13): optional line style, key order after `associationClassId`.
     * Absent = automatic routing (equivalent to "auto"); only "straight" / "bend" are ever
     * serialized ("auto" is never written). Old projects with bend points but no lineStyle keep
     * no field — `effectiveLineStyle` treats them as "bend" (normalize never backfills it).
     */
    lineStyle?: RelationLineStyle;
}

/** A note can be attached to a class / interface, a package or a relation (spec v1.5 §11.1). */
export type NoteTargetKind = "classifier" | "package" | "relation";

export const NOTE_TARGET_KINDS = ["classifier", "package", "relation"] as const;

export function isNoteTargetKind(value: unknown): value is NoteTargetKind {
    return typeof value === "string" && (NOTE_TARGET_KINDS as readonly string[]).includes(value);
}

/**
 * One note label attached to a target (spec v1.5 §11.1). A note belongs to exactly one target
 * (class / interface, package or relation); a target may have many notes. Notes cannot exist
 * without a target and cannot point to another note.
 */
export interface Note {
    /** Stable id, createId("nt", …); export cell ids note-{id} and note-link-{id}. */
    id: string;
    /** Plain text, <= LIMITS.noteText code points; data layer allows \n (UI input is single-line). */
    text: string;
    targetKind: NoteTargetKind;
    /** Target id; must exist in the matching collection (dangling notes are dropped by normalize). */
    targetId: string;
}

export const LIMITS = {
    modelName: 60,
    packageName: 40,
    classifierName: 40,
    label: 40,
    multiplicity: 10,
    noteText: 200
} as const;

/** Per-project note count limit (spec v1.5 §11.1; checked by validate and addNote). */
export const MAX_NOTES = 100;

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
