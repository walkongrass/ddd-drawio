/**
 * Deterministic auto-layout for the UML class diagram (product spec v1.1
 * §5.1/§5.2, technical baseline #15 §2.1/§3/§4.2). Pure function of the model
 * + language: preview (SVG) and export (.drawio) share this exact result.
 * Text widths use the deterministic width table `estTextWidth` (#15 §6.2).
 */

import { parseMember, type ParsedMember } from "@/model/uml/parseMember";
import { CLASSIFIER_SIZE_MAX, CLASSIFIER_SIZE_MIN, LAYOUT_COORD_MAX, LAYOUT_COORD_MIN } from "@/model/uml/normalize";
import { effectiveLineStyle } from "@/model/uml/operations";
import type { Classifier, ClassRelation, LineStyle, Model, Note, PackageLayoutOverride, PackageNode, RelationKind, RoutePoint } from "@/model/uml/types";
import { estTextWidth, wrapLines } from "./textMetrics";
import { classifierBoxTitle, packageTabLabel, umlLabels, type ExportLang, type UmlLabels } from "./umlLabels";

export interface Point {
    x: number;
    y: number;
}

export interface Box {
    x: number;
    y: number;
    w: number;
    h: number;
}

export interface PackageBox extends Box {
    tabW: number;
    tabLabel: string;
}

export interface NodeMetrics {
    attrs: ParsedMember[];
    meths: ParsedMember[];
    /** Trimmed name or the unnamed placeholder. */
    name: string;
    w: number;
    h: number;
    headerH: number;
    attrH: number;
    methH: number;
    /** Inner text width available (w - 2 * padding), used by preview truncation. */
    maxInner: number;
}

export type EdgeLane = "between" | "right";

export interface EdgeGeometry {
    route: "straight" | "polyline";
    /** straight: [start, end]; polyline: [start, corner1, corner2, end]. */
    points: Point[];
    /** Waypoints written to draw.io for polyline edges (the 2 middle points, absolute). */
    waypoints: Point[];
    lane: EdgeLane | null;
    /** Right-lane index (n) when lane === "right"; 0 otherwise. */
    laneIndex: number;
    start: Point;
    end: Point;
    startU: Point;
    endU: Point;
    /** Normal of the last segment: (-endU.y, endU.x). */
    normal: Point;
}

export interface MultiplicityBoxes {
    from?: Box;
    to?: Box;
}

/** v0.2.0 §10.8: dashed line from the relation midpoint to the association class box. */
export interface AssocEdgeGeometry {
    /** Relation polyline length-midpoint (the anchor point). */
    ax: number;
    ay: number;
    /** Dashed-line start: the midpoint, or the box edge (+2px) when the midpoint falls inside the box. */
    sx: number;
    sy: number;
    /** Dashed-line end: the point on the association class box boundary nearest to the start. */
    ex: number;
    ey: number;
}

/** v1.5 §11.2: dashed link between a note label and its target anchor (page coordinates). */
export interface NoteLinkGeometry {
    /** Label-end point S: point on the note box nearest to the target anchor E. */
    sx: number;
    sy: number;
    /** Target anchor E: nearest point on the target box / relation polyline to the note centre. */
    ex: number;
    ey: number;
}

/**
 * Snapshot of one pinned package in the frozen frame. Coordinates live in the package's override
 * space: world coordinates for root packages, parent-relative for nested packages. `w` / `h` are
 * optional — a package move snapshot pins the size of uninvolved packages, while the dragged
 * package's ancestors omit them so their natural frame follows the dragged child (v1.11 §2.5).
 */
export interface FrozenRootSnapshot {
    x: number;
    y: number;
    w?: number;
    h?: number;
}

/** Drag-start frozen frame for a package move / resize (spec v1.2 §2.5 / AC-49; v1.11 §2.5 nested packages). */
export interface FrozenLayoutFrame {
    /**
     * Pinned packages at drag start: root packages in world coordinates (before the page shift),
     * nested packages (the dragged package's ancestor chain and their automatic siblings) in
     * parent-relative coordinates. Dragged-package ancestors omit `w` / `h` unless committed.
     */
    roots: Record<string, FrozenRootSnapshot>;
    /**
     * v1.11 §2.5 (task #102): package drag (root or nested) — drag-start positions of the automatic
     * own classifiers of the dragged package's ancestor chain (package-relative), pinned during the
     * preview so a widening ancestor does not re-centre its own-node column.
     */
    nodeOverrides?: Record<string, NodeLayoutOverride>;
    /** Unassigned classifiers at drag start, in world coordinates. */
    boxes?: Record<string, Box>;
    /** World→page shift kept frozen during the drag (no real-time normalization). */
    shift: { x: number; y: number };
    /** Page size at drag start; the page never shrinks during the drag. */
    minWidth: number;
    minHeight: number;
    /**
     * v1.3 node drag: every package frame (root + nested) at drag start in world coordinates.
     * When both `packages` and `nodes` are present the whole scene is frozen: only ids in
     * `nodeOverrides` move, edges / labels / annotations still recompute from the final boxes.
     */
    packages?: Record<string, Required<FrozenRootSnapshot>>;
    /** v1.3 node drag: every classifier box at drag start in world coordinates (ids in nodeOverrides are skipped). */
    nodes?: Record<string, Box>;
}

export interface ClassLayoutOptions {
    /** Transient overrides that win over model.layout.packages (drag preview). */
    overrides?: Record<string, PackageLayoutOverride>;
    /** Transient class / interface overrides (ownership + position) that win over model.layout.classifiers (drag preview, v1.3). */
    nodeOverrides?: Record<string, NodeLayoutOverride>;
    /** Frozen frame used while dragging a root package / a node. */
    frozen?: FrozenLayoutFrame;
    /** v1.5 §11.4: transient note position overrides (world coordinates) that win over model.layout.notes (note drag preview). */
    noteOverrides?: Record<string, { x: number; y: number }>;
    /** v1.5 §11.4: drag-start world boxes of every note — other notes stay put while one note is dragged. */
    frozenNotes?: Record<string, Box>;
    /** v1.7 §14.7: transient manual route waypoints (world coordinates) that win over model.layout.relations[id]; an empty array means automatic routing. */
    routeOverrides?: Record<string, RoutePoint[]>;
}

/** Transient drag-preview override for one class / interface: effective package ownership + coordinates (+ optional v0.2.0 §10.10 size). */
export interface NodeLayoutOverride {
    packageId: string | null;
    x: number;
    y: number;
    w?: number;
    h?: number;
}

export interface ClassLayout {
    width: number;
    height: number;
    boxes: Record<string, Box>;
    pkgBoxes: Record<string, PackageBox>;
    /** Package ids in pre-order (parents before children). */
    pkgOrder: string[];
    metrics: Record<string, NodeMetrics>;
    edges: Record<string, EdgeGeometry>;
    /** Relation label rectangles (centered text boxes); null when the trimmed label is empty. */
    labelBoxes: Record<string, Box | null>;
    /** Multiplicity rectangles, the single source shared by preview and export. */
    multBoxes: Record<string, MultiplicityBoxes>;
    /** v0.2.0 §10.8: association-class dashed lines, keyed by relation id. */
    assocEdges: Record<string, AssocEdgeGeometry>;
    /** v1.5 §11.2: note label boxes in page coordinates (+shift), keyed by note id. */
    noteBoxes: Record<string, Box>;
    /** v1.5 §11.2: pre-wrapped note label lines (shared by preview tspans and export <br> value). */
    noteLines: Record<string, string[]>;
    /** v1.5 §11.2: note dashed-link endpoints in page coordinates, keyed by note id. */
    noteEdges: Record<string, NoteLinkGeometry>;
    /** Natural (content-driven) package sizes used as the resize minimum. */
    pkgNatural: Record<string, { w: number; h: number }>;
    /** World→page normalization shift (dx, dy) applied to all root-level coordinates. */
    shift: { x: number; y: number };
}

// ---- Geometry / color tokens (spec §5.1–§5.5) ----

export const UML_COLORS = {
    classFill: "#dae8fc",
    classStroke: "#6c8ebf",
    ifaceFill: "#d5e8d4",
    ifaceStroke: "#82b366",
    ifaceDark: "#2f5d27",
    pkgTab: "#fff2cc",
    pkgLine: "#c9b25c",
    pkgText: "#7c5a12",
    ink: "#1f2328",
    edge: "#475569",
    edgeLabel: "#334155",
    accent: "#2563eb",
    danger: "#dc2626",
    noteFill: "#f5f0ff",
    noteStroke: "#9c85d6",
    noteText: "#4a3a7a",
    noteLink: "#9c85d6"
} as const;

export const CLASS_GEOM = {
    NODE_GAP: 30,
    PKG_GAP: 22,
    PKG_INNER_GAP: 16,
    ROOT_GAP: 26,
    ROOT_ROW_MAX: 1120,
    PKG_ROW_MAX: 760,
    PKG_PAD: 16,
    PKG_TAB_H: 24,
    PKG_PAD_TOP: 10,
    PKG_MIN_W: 172,
    PKG_MIN_H: 50,
    MARGIN: 28,
    NODE_PAD_X: 12,
    NODE_MIN_W: 152,
    NODE_MAX_W: 340,
    ROW_H: 18,
    EMPTY_H: 14,
    HDR_CLASS: 30,
    HDR_IFACE: 44,
    NAME_FS: 13.5,
    MEM_FS: 11.5,
    IFACE_FS: 10.5,
    MIN_PAGE_W: 380,
    MIN_PAGE_H: 240
} as const;

/** Width of a class / interface box: round(clamp(152, 340, maxTextW + 2*12 + 6)). */
export function nodeMetrics(classifier: Classifier, labels: UmlLabels): NodeMetrics {
    const attrs = classifier.attributes.map((line) => parseMember(line.text));
    const meths = classifier.methods.map((line) => parseMember(line.text));
    const name = classifierBoxTitle(labels, classifier.name);
    const nameW = estTextWidth(name, CLASS_GEOM.NAME_FS);
    const ifaceW = classifier.kind === "interface" ? estTextWidth(labels.interfaceKeyword, CLASS_GEOM.IFACE_FS) : 0;
    let contentW = Math.max(nameW, ifaceW);
    for (const attr of attrs) {
        contentW = Math.max(contentW, estTextWidth(attr.display, CLASS_GEOM.MEM_FS));
    }
    for (const meth of meths) {
        contentW = Math.max(contentW, estTextWidth(meth.display, CLASS_GEOM.MEM_FS));
    }
    const w = Math.round(Math.min(CLASS_GEOM.NODE_MAX_W, Math.max(CLASS_GEOM.NODE_MIN_W, contentW + 2 * CLASS_GEOM.NODE_PAD_X + 6)));
    const headerH = classifier.kind === "interface" ? CLASS_GEOM.HDR_IFACE : CLASS_GEOM.HDR_CLASS;
    const attrH = attrs.length > 0 ? attrs.length * CLASS_GEOM.ROW_H : CLASS_GEOM.EMPTY_H;
    const methH = meths.length > 0 ? meths.length * CLASS_GEOM.ROW_H : CLASS_GEOM.EMPTY_H;
    return {
        attrs,
        meths,
        name,
        w,
        h: headerH + attrH + methH,
        headerH,
        attrH,
        methH,
        maxInner: w - 2 * CLASS_GEOM.NODE_PAD_X
    };
}

interface PackItem {
    id: string;
    w: number;
    h: number;
}

interface PackedRow {
    items: PackItem[];
    w: number;
    h: number;
}

export interface PackedRows {
    rows: PackedRow[];
    width: number;
    height: number;
}

/** Greedy row packing (left-to-right, wrap when adding an item exceeds maxW). */
export function packRows(items: PackItem[], maxW: number, gap: number): PackedRows {
    const rows: PackedRow[] = [];
    let current: PackedRow | null = null;
    for (const item of items) {
        if (!current || (current.items.length > 0 && current.w + gap + item.w > maxW)) {
            current = { items: [], w: 0, h: 0 };
            rows.push(current);
        }
        current.items.push(item);
        current.w = current.items.length === 1 ? item.w : current.w + gap + item.w;
        current.h = Math.max(current.h, item.h);
    }
    const width = rows.length > 0 ? Math.max(...rows.map((row) => row.w)) : 0;
    const height = rows.reduce((sum, row) => sum + row.h, 0) + Math.max(0, rows.length - 1) * gap;
    return { rows, width, height };
}

interface OwnNode {
    id: string;
    w: number;
    h: number;
}

interface MeasuredPackage {
    /** Natural (un-overridden) size. */
    w: number;
    h: number;
    /** Effective size = max(natural, override w/h). */
    effW: number;
    effH: number;
    tabW: number;
    tabLabel: string;
    rows: PackedRows;
    autoKids: PackItem[];
    own: OwnNode[];
    /** Own classes / interfaces with a manual position override (placed outside the auto column, v1.3). */
    manualOwn: OwnNode[];
    colW: number;
    colH: number;
    rowsH: number;
}

function noNegZero(value: number): number {
    return value === 0 ? 0 : value;
}

function unitVec(a: Point, b: Point): Point {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    return { x: noNegZero(dx / len), y: noNegZero(dy / len) };
}

/** Point at half of the polyline's total arc length (v0.2.0 §10.8). */
export function polylineMidpoint(points: Point[]): Point {
    if (!points || points.length === 0) {
        return { x: 0, y: 0 };
    }
    if (points.length === 1) {
        return { x: points[0].x, y: points[0].y };
    }
    let total = 0;
    for (let i = 0; i < points.length - 1; i += 1) {
        total += Math.hypot(points[i + 1].x - points[i].x, points[i + 1].y - points[i].y);
    }
    let half = total / 2;
    for (let i = 0; i < points.length - 1; i += 1) {
        const len = Math.hypot(points[i + 1].x - points[i].x, points[i + 1].y - points[i].y);
        if (half <= len && len > 0) {
            const t = half / len;
            return { x: points[i].x + (points[i + 1].x - points[i].x) * t, y: points[i].y + (points[i + 1].y - points[i].y) * t };
        }
        half -= len;
    }
    const last = points[points.length - 1];
    return { x: last.x, y: last.y };
}

/** Liang–Barsky segment vs axis-aligned rectangle intersection test. */
export function segHitsRect(x1: number, y1: number, x2: number, y2: number, rect: Box, pad = 0): boolean {
    const minX = rect.x - pad;
    const maxX = rect.x + rect.w + pad;
    const minY = rect.y - pad;
    const maxY = rect.y + rect.h + pad;
    const dx = x2 - x1;
    const dy = y2 - y1;
    let t0 = 0;
    let t1 = 1;
    const p = [-dx, dx, -dy, dy];
    const q = [x1 - minX, maxX - x1, y1 - minY, maxY - y1];
    for (let i = 0; i < 4; i += 1) {
        if (p[i] === 0) {
            if (q[i] < 0) {
                return false;
            }
            continue;
        }
        const t = q[i] / p[i];
        if (p[i] < 0) {
            if (t > t1) {
                return false;
            }
            if (t > t0) {
                t0 = t;
            }
        } else {
            if (t < t0) {
                return false;
            }
            if (t < t1) {
                t1 = t;
            }
        }
    }
    return t0 <= t1;
}

/** Intersection of the ray from the box centre in direction (ux, uy) with the box boundary. */
export function rectEdge(center: Point, w: number, h: number, ux: number, uy: number): Point {
    const tx = ux !== 0 ? w / 2 / Math.abs(ux) : Infinity;
    const ty = uy !== 0 ? h / 2 / Math.abs(uy) : Infinity;
    const t = Math.min(tx, ty);
    return { x: center.x + ux * t, y: center.y + uy * t };
}

// ---- Label / multiplicity annotation boxes (spec v1.2 §5.4, #25 rev v1.1) ----

export const ANNOTATION_GEOM = {
    MULT_H: 16,
    MULT_FS: 10.5,
    LABEL_FS: 11.5,
    LABEL_H: 18,
    TEXT_PAD_X: 10,
    LABEL_OFFSET: 10,
    LABEL_VERTICAL_DY: 1,
    POLY_VERTICAL_OFFSET: 9,
    POLY_HORIZONTAL_OFFSET: 10,
    MULT_GAP: 4,
    MULT_WIDE_GAP: 10,
    SIDE_GAP: 4,
    MARKER_SIDE_GAP: 8,
    LABEL_SHIFTS: [0, 12, 24, 36, 48] as const,
    LABEL_HORIZONTAL_SHIFTS: [12, 24, 36, 48] as const,
    OBSTACLE_PAD: 2
} as const;

export type RelationEnd = "from" | "to";

interface LabelBase {
    box: Box;
    /** Unit direction pointing away from the line, used for the outward let-way shifts. */
    side: Point;
}

/**
 * Base (unshifted) label rectangle: beside the midpoint of a straight edge or the
 * longest segment of a polyline, converted to the centered text box shared by
 * preview and export (spec v1.2 §5.4).
 */
function baseLabelBox(geo: EdgeGeometry, label: string): LabelBase | null {
    const text = label.trim();
    if (text === "") {
        return null;
    }
    const w = Math.round(estTextWidth(text, ANNOTATION_GEOM.LABEL_FS)) + ANNOTATION_GEOM.TEXT_PAD_X;
    const h = ANNOTATION_GEOM.LABEL_H;
    if (geo.route === "straight") {
        const vertical = Math.abs(geo.endU.x) < 0.4;
        const mid = { x: (geo.start.x + geo.end.x) / 2, y: (geo.start.y + geo.end.y) / 2 };
        if (vertical) {
            return {
                box: {
                    x: noNegZero(mid.x + ANNOTATION_GEOM.LABEL_OFFSET),
                    y: noNegZero(mid.y + ANNOTATION_GEOM.LABEL_VERTICAL_DY - h / 2),
                    w,
                    h
                },
                side: { x: 1, y: 0 }
            };
        }
        const side = { x: noNegZero(-geo.normal.x), y: noNegZero(-geo.normal.y) };
        const cx = noNegZero(mid.x + side.x * ANNOTATION_GEOM.LABEL_OFFSET);
        const cy = noNegZero(mid.y + side.y * ANNOTATION_GEOM.LABEL_OFFSET);
        return { box: { x: noNegZero(cx - w / 2), y: noNegZero(cy - h / 2), w, h }, side };
    }
    let best = 0;
    let bestLen = -1;
    for (let i = 0; i < geo.points.length - 1; i += 1) {
        const len = Math.hypot(geo.points[i + 1].x - geo.points[i].x, geo.points[i + 1].y - geo.points[i].y);
        if (len > bestLen) {
            bestLen = len;
            best = i;
        }
    }
    const a = geo.points[best];
    const b = geo.points[best + 1];
    const u = unitVec(a, b);
    const p = { x: noNegZero(-u.y), y: noNegZero(u.x) };
    if (Math.abs(u.x) < 0.5) {
        return {
            box: {
                x: noNegZero((a.x + b.x) / 2 + ANNOTATION_GEOM.POLY_VERTICAL_OFFSET),
                y: noNegZero((a.y + b.y) / 2 - h / 2),
                w,
                h
            },
            side: { x: 1, y: 0 }
        };
    }
    const side = { x: noNegZero(-p.x), y: noNegZero(-p.y) };
    const cx = noNegZero((a.x + b.x) / 2 + side.x * ANNOTATION_GEOM.POLY_HORIZONTAL_OFFSET);
    const cy = noNegZero((a.y + b.y) / 2 + side.y * ANNOTATION_GEOM.POLY_HORIZONTAL_OFFSET);
    return { box: { x: noNegZero(cx - w / 2), y: noNegZero(cy - h / 2), w, h }, side };
}

const MULT_CANDIDATES: ReadonlyArray<{ side: 1 | -1; gap: number }> = [
    { side: 1, gap: ANNOTATION_GEOM.MULT_GAP },
    { side: -1, gap: ANNOTATION_GEOM.MULT_GAP },
    { side: 1, gap: ANNOTATION_GEOM.MULT_WIDE_GAP },
    { side: -1, gap: ANNOTATION_GEOM.MULT_WIDE_GAP }
];

/** Side gap of a multiplicity box: 8px at marker ends (diamond / triangle / open arrow), else 4px. */
export function multMarkerGap(which: RelationEnd, kind: RelationKind): number {
    const marker =
        which === "from"
            ? kind === "AGGREGATION" || kind === "COMPOSITION"
            : kind === "INHERITANCE" || kind === "REALIZATION" || kind === "DEPENDENCY" || kind === "DIRECTED_ASSOCIATION";
    return marker ? ANNOTATION_GEOM.MARKER_SIDE_GAP : ANNOTATION_GEOM.SIDE_GAP;
}

/** One candidate multiplicity rectangle: P + U·(gap + hu) + ±S·(sideGap + hs). */
function multCandidateBox(
    which: RelationEnd,
    text: string,
    geo: EdgeGeometry,
    kind: RelationKind,
    side: 1 | -1,
    gap: number
): Box {
    const P = which === "from" ? geo.start : geo.end;
    const U =
        which === "from" ? geo.startU : { x: noNegZero(-geo.endU.x), y: noNegZero(-geo.endU.y) };
    const S = { x: noNegZero(-U.y), y: noNegZero(U.x) };
    const dir = side === 1 ? S : { x: noNegZero(-S.x), y: noNegZero(-S.y) };
    const w = Math.round(estTextWidth(text, ANNOTATION_GEOM.MULT_FS)) + ANNOTATION_GEOM.TEXT_PAD_X;
    const h = ANNOTATION_GEOM.MULT_H;
    const hu = Math.abs(U.x) * (w / 2) + Math.abs(U.y) * (h / 2);
    const hs = Math.abs(S.x) * (w / 2) + Math.abs(S.y) * (h / 2);
    const sideGap = multMarkerGap(which, kind);
    const cx = noNegZero(P.x + U.x * (gap + hu) + dir.x * (sideGap + hs));
    const cy = noNegZero(P.y + U.y * (gap + hu) + dir.y * (sideGap + hs));
    return { x: noNegZero(cx - w / 2), y: noNegZero(cy - h / 2), w, h };
}

/** AABB intersection area with the obstacle expanded by 2px (spec §5.4). */
function overlapArea(a: Box, b: Box, pad: number = ANNOTATION_GEOM.OBSTACLE_PAD): number {
    const x1 = Math.max(a.x, b.x - pad);
    const y1 = Math.max(a.y, b.y - pad);
    const x2 = Math.min(a.x + a.w, b.x + b.w + pad);
    const y2 = Math.min(a.y + a.h, b.y + b.h + pad);
    return x2 > x1 && y2 > y1 ? (x2 - x1) * (y2 - y1) : 0;
}

function conflictArea(box: Box, obstacles: Box[], pad: number = ANNOTATION_GEOM.OBSTACLE_PAD): number {
    let area = 0;
    for (const obstacle of obstacles) {
        area += overlapArea(box, obstacle, pad);
    }
    return area;
}

function chooseMultBox(
    which: RelationEnd,
    text: string,
    geo: EdgeGeometry,
    kind: RelationKind,
    obstacles: Box[]
): { box: Box; conflict: number } {
    let best: { box: Box; conflict: number } | null = null;
    for (const candidate of MULT_CANDIDATES) {
        const box = multCandidateBox(which, text, geo, kind, candidate.side, candidate.gap);
        const conflict = conflictArea(box, obstacles);
        if (conflict === 0) {
            return { box, conflict: 0 };
        }
        if (best === null || conflict < best.conflict) {
            best = { box, conflict };
        }
    }
    return best as { box: Box; conflict: number };
}

/**
 * Places one multiplicity text box beside its endpoint (spec v1.2 §5.4): 4px
 * along the edge and 4px beside the line (8px at marker ends). When class boxes
 * (or `extraObstacles`: the relation label / the other endpoint's multiplicity)
 * collide, tries the fixed candidate sequence (S,4) → (−S,4) → (S,10) → (−S,10)
 * and takes the first zero-overlap candidate, else the smallest overlap area.
 */
export function multBox(
    which: RelationEnd,
    text: string,
    geo: EdgeGeometry,
    kind: RelationKind,
    layout: Pick<ClassLayout, "boxes">,
    extraObstacles: Box[] = []
): Box {
    const obstacles = [...Object.values(layout.boxes), ...extraObstacles];
    return chooseMultBox(which, text, geo, kind, obstacles).box;
}

interface EdgeAnnotations {
    label: Box | null;
    from?: Box;
    to?: Box;
}

/**
 * Deterministic joint placement of the label and both multiplicities of one
 * relation (spec v1.2 §5.4): label candidates are the base rectangle plus
 * outward shifts of 12 / 24 / 36 / 48px; for each candidate the from then to
 * multiplicity pick the first collision-free candidate. The first label
 * candidate whose whole combination has zero overlap wins; otherwise the
 * smallest total overlap area wins (ties keep the earlier candidate).
 */
function solveEdgeAnnotations(relation: ClassRelation, geo: EdgeGeometry, classBoxes: Box[]): EdgeAnnotations {
    const labelText = (relation.label ?? "").trim();
    const fromText = (relation.fromMultiplicity ?? "").trim();
    const toText = (relation.toMultiplicity ?? "").trim();
    const base = baseLabelBox(geo, labelText);
    const labelCandidates: (Box | null)[] = [];
    if (base) {
        for (const shift of ANNOTATION_GEOM.LABEL_SHIFTS) {
            labelCandidates.push({
                x: noNegZero(base.box.x + base.side.x * shift),
                y: noNegZero(base.box.y + base.side.y * shift),
                w: base.box.w,
                h: base.box.h
            });
        }
        // Fallback for diagonal edges whose normal shift runs into an adjacent class box:
        // try moving the label straight out sideways (toward the side it already sits on).
        if (base.side.x !== 0) {
            const horizontal = base.side.x < 0 ? -1 : 1;
            for (const shift of ANNOTATION_GEOM.LABEL_HORIZONTAL_SHIFTS) {
                labelCandidates.push({
                    x: noNegZero(base.box.x + horizontal * shift),
                    y: base.box.y,
                    w: base.box.w,
                    h: base.box.h
                });
            }
        }
    } else {
        labelCandidates.push(null);
    }
    let best: { result: EdgeAnnotations; conflict: number } | null = null;
    for (const labelBox of labelCandidates) {
        // Label-vs-class-box overlap is checked without the obstacle padding: a label
        // just clearing a class box counts as clear ("先剔除压到任何类框的候选").
        const labelConflict = labelBox ? conflictArea(labelBox, classBoxes, 0) : 0;
        const obstacles: Box[] = labelBox ? [...classBoxes, labelBox] : [...classBoxes];
        let fromBox: Box | undefined;
        let toBox: Box | undefined;
        let fromConflict = 0;
        let toConflict = 0;
        if (fromText !== "") {
            const placed = chooseMultBox("from", fromText, geo, relation.kind, obstacles);
            fromBox = placed.box;
            fromConflict = placed.conflict;
            obstacles.push(fromBox);
        }
        if (toText !== "") {
            const placed = chooseMultBox("to", toText, geo, relation.kind, obstacles);
            toBox = placed.box;
            toConflict = placed.conflict;
        }
        const total = labelConflict + fromConflict + toConflict;
        const result: EdgeAnnotations = { label: labelBox };
        if (fromBox) {
            result.from = fromBox;
        }
        if (toBox) {
            result.to = toBox;
        }
        if (total === 0) {
            return result;
        }
        if (best === null || total < best.conflict) {
            best = { result, conflict: total };
        }
    }
    return (best as { result: EdgeAnnotations; conflict: number }).result;
}

/** Truncates text to fit `maxW` at font size `fs`, ending with "…" (preview only; export clips via nowrap). */
export function fitText(text: string, fs: number, maxW: number): string {
    const s = String(text ?? "");
    if (estTextWidth(s, fs) <= maxW) {
        return s;
    }
    const chars = Array.from(s);
    let lo = 0;
    let hi = chars.length;
    while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (estTextWidth(chars.slice(0, mid).join("") + "…", fs) <= maxW) {
            lo = mid;
        } else {
            hi = mid - 1;
        }
    }
    return lo > 0 ? chars.slice(0, lo).join("") + "…" : "…";
}

/**
 * v0.2.0 §10.8: dashed line geometry from a relation midpoint to the association class box.
 * Starts at the midpoint, or at the box edge (+2px) when the midpoint lies inside the box;
 * ends at the point on the box boundary nearest to the start.
 */
export function assocDashGeometry(mid: Point, box: Box): AssocEdgeGeometry {
    let sx = mid.x;
    let sy = mid.y;
    const inside = mid.x > box.x && mid.x < box.x + box.w && mid.y > box.y && mid.y < box.y + box.h;
    if (inside) {
        const cx = box.x + box.w / 2;
        const cy = box.y + box.h / 2;
        const u = unitVec({ x: cx, y: cy }, { x: mid.x, y: mid.y });
        sx = cx + u.x * (box.w / 2 + 2);
        sy = cy + u.y * (box.h / 2 + 2);
    }
    const ex = Math.min(Math.max(sx, box.x), box.x + box.w);
    const ey = Math.min(Math.max(sy, box.y), box.y + box.h);
    return { ax: mid.x, ay: mid.y, sx, sy, ex, ey };
}

// ---- Notes (v1.5 §11.2 / §11.3) ----

/** Note label geometry tokens (frozen by golden notes.drawio). */
export const NOTE_GEOM = {
    FS: 11.5,
    LINE_H: 16,
    PAD_X: 8,
    PAD_Y: 6,
    MAX_TEXT_W: 200,
    MIN_W: 56,
    MAX_W: 222,
    RADIUS: 4,
    GAP: 24,
    CLEAR: 8,
    STEP: 8,
    MAX_STEPS: 300,
    EDGE_MIN: 4
} as const;

export interface NoteMetrics {
    /** Pre-wrapped text lines (wrapLines(text, 200, 11.5)). */
    lines: string[];
    w: number;
    h: number;
}

/**
 * v1.5 §11.2: deterministic note label size. Width = clamp(56, 222, round(longest line width) + 16 + 6),
 * height = lines × 16 + 12 (single line = 28). Size depends only on the text.
 */
export function noteMetrics(text: string): NoteMetrics {
    const lines = wrapLines(text, NOTE_GEOM.MAX_TEXT_W, NOTE_GEOM.FS);
    let longest = 0;
    for (const line of lines) {
        longest = Math.max(longest, estTextWidth(line, NOTE_GEOM.FS));
    }
    const w = Math.min(NOTE_GEOM.MAX_W, Math.max(NOTE_GEOM.MIN_W, Math.round(longest) + 2 * NOTE_GEOM.PAD_X + 6));
    const h = lines.length * NOTE_GEOM.LINE_H + 2 * NOTE_GEOM.PAD_Y;
    return { lines, w, h };
}

/** Two boxes conflict when both expanded by `gap` (default 8px) intersect (same rule as association-class anchoring). */
export function boxesConflict(a: Box, b: Box, gap: number = NOTE_GEOM.CLEAR): boolean {
    return a.x < b.x + b.w + gap && a.x + a.w + gap > b.x && a.y < b.y + b.h + gap && a.y + a.h + gap > b.y;
}

/** Clamps a point to a box (the nearest point on the box when the point lies outside it). */
function clampPointToBox(box: Box, point: Point): Point {
    return {
        x: Math.min(Math.max(point.x, box.x), box.x + box.w),
        y: Math.min(Math.max(point.y, box.y), box.y + box.h)
    };
}

/**
 * v1.5 §11.2: the nearest point on `box` to `point`. Outside → per-axis clamp to the box;
 * strictly inside → intersection of the ray from the box centre through `point` with the box
 * boundary; `point` coincides with the centre → `degenerate` (target box: top-centre; note box:
 * bottom-centre).
 */
export function nearestPointOnBox(box: Box, point: Point, degenerate: Point): Point {
    const inside = point.x > box.x && point.x < box.x + box.w && point.y > box.y && point.y < box.y + box.h;
    if (!inside) {
        return clampPointToBox(box, point);
    }
    const center = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
    const dx = point.x - center.x;
    const dy = point.y - center.y;
    if (Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9) {
        return { x: degenerate.x, y: degenerate.y };
    }
    const len = Math.hypot(dx, dy);
    return rectEdge(center, box.w, box.h, dx / len, dy / len);
}

/**
 * v1.5 §11.2: nearest point on a polyline to `point` — per-segment projection clamped to [0, 1];
 * the smallest distance wins, ties keep the earlier segment.
 */
export function nearestPointOnPolyline(point: Point, points: Point[]): Point | null {
    if (!points || points.length === 0) {
        return null;
    }
    if (points.length === 1) {
        return { x: points[0].x, y: points[0].y };
    }
    let best: Point | null = null;
    let bestDist = Infinity;
    for (let i = 0; i < points.length - 1; i += 1) {
        const a = points[i];
        const b = points[i + 1];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const len2 = dx * dx + dy * dy;
        let t = len2 > 0 ? ((point.x - a.x) * dx + (point.y - a.y) * dy) / len2 : 0;
        t = Math.max(0, Math.min(1, t));
        const q = { x: a.x + dx * t, y: a.y + dy * t };
        const dist = Math.hypot(q.x - point.x, q.y - point.y);
        if (dist < bestDist) {
            bestDist = dist;
            best = q;
        }
    }
    return best;
}

/**
 * v1.5 §11.3: arc-length midpoint of a polyline together with the unit direction of the segment
 * the midpoint lies on (same arithmetic as `polylineMidpoint`, used as the base normal for
 * relation-note auto placement).
 */
export function midpointSegmentDirection(points: Point[]): { mid: Point; u: Point } {
    if (!points || points.length === 0) {
        return { mid: { x: 0, y: 0 }, u: { x: 1, y: 0 } };
    }
    if (points.length === 1) {
        return { mid: { x: points[0].x, y: points[0].y }, u: { x: 1, y: 0 } };
    }
    const lens: number[] = [];
    let total = 0;
    for (let i = 0; i < points.length - 1; i += 1) {
        const len = Math.hypot(points[i + 1].x - points[i].x, points[i + 1].y - points[i].y);
        lens.push(len);
        total += len;
    }
    let half = total / 2;
    for (let i = 0; i < points.length - 1; i += 1) {
        const len = lens[i];
        if (half <= len && len > 0) {
            const t = half / len;
            const mid = {
                x: points[i].x + (points[i + 1].x - points[i].x) * t,
                y: points[i].y + (points[i + 1].y - points[i].y) * t
            };
            return { mid, u: unitVec(points[i], points[i + 1]) };
        }
        half -= len;
    }
    const last = points[points.length - 1];
    for (let i = points.length - 2; i >= 0; i -= 1) {
        if (lens[i] > 0) {
            return { mid: { x: last.x, y: last.y }, u: unitVec(points[i], points[i + 1]) };
        }
    }
    return { mid: { x: last.x, y: last.y }, u: { x: 1, y: 0 } };
}

/** Computes the deterministic class diagram layout for a model (world frame + page normalization, spec v1.2 §5.1). */
export function computeClassLayout(model: Model, lang: ExportLang = "zh", options: ClassLayoutOptions = {}): ClassLayout {
    const labels = umlLabels(lang);
    const pkgCache = new Map<string, MeasuredPackage>();
    const boxes: Record<string, Box> = {};
    const pkgBoxes: Record<string, PackageBox> = {};
    const pkgById = (id: string): PackageNode | undefined => model.packages.find((pkg) => pkg.id === id);
    const childPkgs = (parentId: string | null): PackageNode[] => model.packages.filter((pkg) => pkg.parentId === parentId);
    const committed = model.layout?.packages ?? {};
    const transient = options.overrides ?? {};
    const committedClassifiers = model.layout?.classifiers ?? {};
    const transientNodes = options.nodeOverrides ?? {};
    const frozen = options.frozen;

    // v0.2.0 §10.10: effective node metrics — manual nodes with a size override are at least
    // max(natural, w) × max(natural, h); preview truncation (maxInner) and export share them.
    const mmap = new Map<string, NodeMetrics>();
    for (const classifier of model.classifiers) {
        const natural = nodeMetrics(classifier, labels);
        const ov = classifierOverride(classifier.id);
        const ovW = ov && typeof ov.w === "number" && Number.isFinite(ov.w) ? Math.max(CLASSIFIER_SIZE_MIN, Math.min(CLASSIFIER_SIZE_MAX, Math.round(ov.w))) : 0;
        const ovH = ov && typeof ov.h === "number" && Number.isFinite(ov.h) ? Math.max(CLASSIFIER_SIZE_MIN, Math.min(CLASSIFIER_SIZE_MAX, Math.round(ov.h))) : 0;
        if (ovW > natural.w || ovH > natural.h) {
            const w = Math.max(natural.w, ovW);
            const h = Math.max(natural.h, ovH);
            mmap.set(classifier.id, { ...natural, w, h, maxInner: Math.max(0, w - 2 * CLASS_GEOM.NODE_PAD_X) });
        } else {
            mmap.set(classifier.id, natural);
        }
    }

    // v0.2.0 §10.8: association-class anchoring. A node referenced as some relation's association
    // class that is unassigned (effective) and has no position override leaves the unassigned
    // auto column and is anchored below that relation's polyline midpoint (two-step, see below).
    const attachedIds = new Set<string>();
    for (const relation of model.relations) {
        const aid = relation.associationClassId;
        if (aid !== undefined && aid !== null && aid !== "" && model.classifiers.some((c) => c.id === aid)) {
            attachedIds.add(aid);
        }
    }
    const anchoredIds = new Set<string>();
    for (const classifier of model.classifiers) {
        if (!attachedIds.has(classifier.id)) {
            continue;
        }
        if (effectivePackageId(classifier) !== null) {
            continue;
        }
        if (classifierOverride(classifier.id) !== undefined) {
            continue;
        }
        anchoredIds.add(classifier.id);
    }

    /**
     * Transient drag override for a node wins over its committed override (spec v1.3 §5.7).
     * v0.2.0 §10.10: a transient node-move override omits w / h and keeps the committed size override.
     */
    function classifierOverride(id: string): { x: number; y: number; w?: number; h?: number } | undefined {
        const live = transientNodes[id];
        if (live !== undefined) {
            const committedEntry = committedClassifiers[id];
            const out: { x: number; y: number; w?: number; h?: number } = { x: live.x, y: live.y };
            const w = typeof live.w === "number" && Number.isFinite(live.w) ? live.w : committedEntry?.w;
            const h = typeof live.h === "number" && Number.isFinite(live.h) ? live.h : committedEntry?.h;
            if (typeof w === "number" && Number.isFinite(w)) {
                out.w = Math.round(w);
            }
            if (typeof h === "number" && Number.isFinite(h)) {
                out.h = Math.round(h);
            }
            return out;
        }
        return committedClassifiers[id];
    }

    /** Effective owning package of a classifier (transient drag ownership wins over the model field). */
    function effectivePackageId(classifier: Classifier): string | null {
        const live = transientNodes[classifier.id];
        if (live !== undefined) {
            return live.packageId !== null && pkgById(live.packageId) ? live.packageId : null;
        }
        return classifier.packageId;
    }

    const classifiersOf = (packageId: string | null): Classifier[] => model.classifiers.filter((c) => effectivePackageId(c) === packageId);

    /** Transient drag override wins, then the frozen root snapshot, then the committed model layout. */
    function effectiveOverride(pid: string): PackageLayoutOverride | undefined {
        const live = transient[pid];
        if (live !== undefined) {
            return live;
        }
        if (frozen && frozen.roots[pid]) {
            return frozen.roots[pid];
        }
        return committed[pid];
    }

    /** A package is manual (floats out of the auto flow) only when both x and y are numbers. */
    function isManual(pid: string): boolean {
        const ov = effectiveOverride(pid);
        return !!ov && typeof ov.x === "number" && typeof ov.y === "number" && Number.isFinite(ov.x) && Number.isFinite(ov.y);
    }

    function manualXY(pid: string): { x: number; y: number } {
        const ov = effectiveOverride(pid) as PackageLayoutOverride;
        return { x: Math.round(ov.x as number), y: Math.round(ov.y as number) };
    }

    function sizeOverride(pid: string): { w: number; h: number } {
        const ov = effectiveOverride(pid);
        const w = ov && typeof ov.w === "number" && Number.isFinite(ov.w) ? Math.round(ov.w) : 0;
        const h = ov && typeof ov.h === "number" && Number.isFinite(ov.h) ? Math.round(ov.h) : 0;
        return { w, h };
    }

    function measurePkg(pid: string, ancestors: Set<string> = new Set()): MeasuredPackage {
        const cached = pkgCache.get(pid);
        if (cached) {
            return cached;
        }
        const pkg = pkgById(pid);
        const ownAll = classifiersOf(pid);
        const own: OwnNode[] = ownAll
            .filter((classifier) => classifierOverride(classifier.id) === undefined)
            .map((classifier) => {
                const metrics = mmap.get(classifier.id) as NodeMetrics;
                return { id: classifier.id, w: metrics.w, h: metrics.h };
            });
        // Manual own nodes float out of the auto column; the package natural size still encloses them (v1.3 §5.7).
        const manualOwn: OwnNode[] = ownAll
            .filter((classifier) => classifierOverride(classifier.id) !== undefined)
            .map((classifier) => {
                const metrics = mmap.get(classifier.id) as NodeMetrics;
                return { id: classifier.id, w: metrics.w, h: metrics.h };
            });
        const colW = own.length > 0 ? Math.max(...own.map((item) => item.w)) : 0;
        const colH = own.reduce((sum, item) => sum + item.h, 0) + Math.max(0, own.length - 1) * CLASS_GEOM.NODE_GAP;
        const childAncestors = new Set(ancestors);
        childAncestors.add(pid);
        // Ancestor check guards against hand-edited cyclic packages (normalize breaks cycles).
        const kids = childPkgs(pid).filter((child) => !childAncestors.has(child.id));
        const autoKids: PackItem[] = [];
        const manualKids: PackageNode[] = [];
        for (const child of kids) {
            if (isManual(child.id)) {
                manualKids.push(child);
            } else {
                const measured = measurePkg(child.id, childAncestors);
                autoKids.push({ id: child.id, w: measured.effW, h: measured.effH });
            }
        }
        const rows = packRows(autoKids, CLASS_GEOM.PKG_ROW_MAX, CLASS_GEOM.PKG_GAP);
        const tabLabel = packageTabLabel(labels, pkg ? pkg.name : "");
        const tabW = Math.round(estTextWidth(tabLabel, 11.5)) + 22;
        const contentW = Math.max(colW, rows.width);
        const contentH = rows.height + (rows.height > 0 && colH > 0 ? CLASS_GEOM.PKG_INNER_GAP : 0) + colH;
        let w = Math.round(Math.max(CLASS_GEOM.PKG_MIN_W, tabW + 10, contentW + 2 * CLASS_GEOM.PKG_PAD));
        let h = Math.round(CLASS_GEOM.PKG_TAB_H + CLASS_GEOM.PKG_PAD_TOP + contentH + CLASS_GEOM.PKG_PAD);
        // Manual child packages expand the parent's natural size so they are never clipped.
        for (const child of manualKids) {
            const measured = measurePkg(child.id, childAncestors);
            const xy = manualXY(child.id);
            const mx = Math.max(CLASS_GEOM.PKG_PAD, xy.x);
            const my = Math.max(CLASS_GEOM.PKG_TAB_H + CLASS_GEOM.PKG_PAD_TOP, xy.y);
            w = Math.max(w, Math.round(mx + measured.effW + CLASS_GEOM.PKG_PAD));
            h = Math.max(h, Math.round(my + measured.effH + CLASS_GEOM.PKG_PAD));
        }
        // Manual own nodes expand the natural size the same way (never clipped by resize).
        for (const node of manualOwn) {
            const xy = classifierOverride(node.id) as { x: number; y: number };
            const mx = Math.max(CLASS_GEOM.PKG_PAD, xy.x);
            const my = Math.max(CLASS_GEOM.PKG_TAB_H + CLASS_GEOM.PKG_PAD_TOP, xy.y);
            w = Math.max(w, Math.round(mx + node.w + CLASS_GEOM.PKG_PAD));
            h = Math.max(h, Math.round(my + node.h + CLASS_GEOM.PKG_PAD));
        }
        const ov = sizeOverride(pid);
        const effW = Math.max(w, ov.w);
        const effH = Math.max(h, ov.h);
        const result: MeasuredPackage = { w, h, effW, effH, tabW, tabLabel, rows, autoKids, own, manualOwn, colW, colH, rowsH: rows.height };
        pkgCache.set(pid, result);
        return result;
    }

    function placePkg(pid: string, x: number, y: number, ancestors: Set<string> = new Set()): void {
        const measured = measurePkg(pid);
        pkgBoxes[pid] = { x, y, w: measured.effW, h: measured.effH, tabW: measured.tabW, tabLabel: measured.tabLabel };
        const innerX = x + CLASS_GEOM.PKG_PAD;
        const innerW = measured.effW - 2 * CLASS_GEOM.PKG_PAD;
        const childAncestors = new Set(ancestors);
        childAncestors.add(pid);
        const hasCyclicChild = childPkgs(pid).some((child) => childAncestors.has(child.id));
        // A widened package re-wraps its auto sub-packages to the available inner width.
        const rows = innerW > CLASS_GEOM.PKG_ROW_MAX && !hasCyclicChild ? packRows(measured.autoKids, innerW, CLASS_GEOM.PKG_GAP) : measured.rows;
        let rowY = y + CLASS_GEOM.PKG_TAB_H + CLASS_GEOM.PKG_PAD_TOP;
        for (const row of rows.rows) {
            let rx = innerX + Math.max(0, (innerW - row.w) / 2);
            for (const item of row.items) {
                if (!childAncestors.has(item.id)) {
                    placePkg(item.id, Math.round(rx), Math.round(rowY), childAncestors);
                }
                rx += item.w + CLASS_GEOM.PKG_GAP;
            }
            rowY += row.h + CLASS_GEOM.PKG_GAP;
        }
        if (rows.height > 0) {
            rowY = rowY - CLASS_GEOM.PKG_GAP + (measured.colH > 0 ? CLASS_GEOM.PKG_INNER_GAP : 0);
        }
        const nx = innerX + Math.max(0, (innerW - measured.colW) / 2);
        let ny = rowY;
        for (const own of measured.own) {
            boxes[own.id] = { x: Math.round(nx), y: Math.round(ny), w: own.w, h: own.h };
            ny += own.h + CLASS_GEOM.NODE_GAP;
        }
        // Manual own nodes: coordinates relative to this package's effective frame, clamped inside it (v1.3 §5.7).
        const padTop = CLASS_GEOM.PKG_TAB_H + CLASS_GEOM.PKG_PAD_TOP;
        for (const node of measured.manualOwn) {
            const xy = classifierOverride(node.id) as { x: number; y: number };
            const minX = CLASS_GEOM.PKG_PAD;
            const maxX = Math.max(minX, measured.effW - CLASS_GEOM.PKG_PAD - node.w);
            const minY = padTop;
            const maxY = Math.max(minY, measured.effH - CLASS_GEOM.PKG_PAD - node.h);
            const relX = Math.max(minX, Math.min(maxX, xy.x));
            const relY = Math.max(minY, Math.min(maxY, xy.y));
            boxes[node.id] = { x: Math.round(x + relX), y: Math.round(y + relY), w: node.w, h: node.h };
        }
        // Manual nested packages: coordinates relative to this package's effective frame, clamped inside it.
        for (const child of childPkgs(pid)) {
            if (childAncestors.has(child.id) || !isManual(child.id)) {
                continue;
            }
            const cm = measurePkg(child.id);
            const xy = manualXY(child.id);
            const minX = CLASS_GEOM.PKG_PAD;
            const maxX = Math.max(minX, measured.effW - CLASS_GEOM.PKG_PAD - cm.effW);
            const minY = CLASS_GEOM.PKG_TAB_H + CLASS_GEOM.PKG_PAD_TOP;
            const maxY = Math.max(minY, measured.effH - CLASS_GEOM.PKG_PAD - cm.effH);
            const relX = Math.max(minX, Math.min(maxX, xy.x));
            const relY = Math.max(minY, Math.min(maxY, xy.y));
            placePkg(child.id, x + relX, y + relY, childAncestors);
        }
    }

    // Top-level blocks (world frame): unassigned classifiers column first, then auto root packages.
    const rootPkgs = childPkgs(null);
    const rootManual = rootPkgs.filter((pkg) => isManual(pkg.id));
    const rootAuto = rootPkgs.filter((pkg) => !isManual(pkg.id));
    const unpackagedAll = classifiersOf(null);
    // Manual unassigned nodes leave the auto column and are placed at world coordinates (v1.3 §5.7);
    // v0.2.0 §10.8: anchored association classes also stay out of the auto column.
    const unpackaged = unpackagedAll.filter((c) => classifierOverride(c.id) === undefined && !anchoredIds.has(c.id));
    const unpackagedManual = unpackagedAll.filter((c) => classifierOverride(c.id) !== undefined);
    const blocks: PackItem[] = [];
    const frozenBoxes = frozen?.boxes;
    if (unpackaged.length > 0 && frozenBoxes === undefined) {
        const colW = Math.max(...unpackaged.map((c) => (mmap.get(c.id) as NodeMetrics).w));
        const colH =
            unpackaged.reduce((sum, c) => sum + (mmap.get(c.id) as NodeMetrics).h, 0) + (unpackaged.length - 1) * CLASS_GEOM.NODE_GAP;
        blocks.push({ id: "__unpackaged__", w: colW, h: colH });
    }
    for (const pkg of rootAuto) {
        const measured = measurePkg(pkg.id);
        blocks.push({ id: pkg.id, w: measured.effW, h: measured.effH });
    }
    const rootRows = packRows(blocks, CLASS_GEOM.ROOT_ROW_MAX, CLASS_GEOM.ROOT_GAP);
    const contentW = rootRows.width;

    let rowY = CLASS_GEOM.MARGIN;
    for (const row of rootRows.rows) {
        let rx = CLASS_GEOM.MARGIN + Math.max(0, (contentW - row.w) / 2);
        for (const block of row.items) {
            if (block.id === "__unpackaged__") {
                let ny = Math.round(rowY);
                for (const classifier of unpackaged) {
                    const metrics = mmap.get(classifier.id) as NodeMetrics;
                    boxes[classifier.id] = { x: Math.round(rx), y: Math.round(ny), w: metrics.w, h: metrics.h };
                    ny += metrics.h + CLASS_GEOM.NODE_GAP;
                }
            } else {
                placePkg(block.id, Math.round(rx), Math.round(rowY), new Set());
            }
            rx += block.w + CLASS_GEOM.ROOT_GAP;
        }
        rowY += row.h + CLASS_GEOM.ROOT_GAP;
    }
    // Frozen frame: unassigned classifiers stay at their drag-start world positions.
    if (frozenBoxes !== undefined) {
        for (const classifier of unpackaged) {
            const snap = frozenBoxes[classifier.id];
            if (snap) {
                boxes[classifier.id] = { x: snap.x, y: snap.y, w: snap.w, h: snap.h };
            }
        }
    }
    // Manual root packages float at their override coordinates (world frame; may be negative).
    for (const pkg of rootManual) {
        const xy = manualXY(pkg.id);
        placePkg(pkg.id, xy.x, xy.y, new Set());
    }
    // Manual root-level (unassigned) nodes float at their world coordinates (may be negative; ±100000).
    for (const classifier of unpackagedManual) {
        const metrics = mmap.get(classifier.id) as NodeMetrics;
        const xy = classifierOverride(classifier.id) as { x: number; y: number };
        const cl = (v: number): number => Math.max(LAYOUT_COORD_MIN, Math.min(LAYOUT_COORD_MAX, Math.round(v)));
        boxes[classifier.id] = { x: cl(xy.x), y: cl(xy.y), w: metrics.w, h: metrics.h };
    }
    // v1.3 full-scene frozen frame (node drag): every package frame and non-dragged node stays at its
    // drag-start world position; the dragged node is placed from its transient override against the
    // frozen target package frame. Edges / labels / annotations below recompute from these boxes.
    if (frozen && frozen.packages && frozen.nodes) {
        for (const pkg of model.packages) {
            const snap = frozen.packages[pkg.id];
            const box = pkgBoxes[pkg.id];
            if (snap && box) {
                box.x = snap.x;
                box.y = snap.y;
                box.w = snap.w;
                box.h = snap.h;
            }
        }
        for (const classifier of model.classifiers) {
            if (transientNodes[classifier.id] !== undefined) {
                continue;
            }
            const snap = frozen.nodes[classifier.id];
            if (snap) {
                boxes[classifier.id] = { x: snap.x, y: snap.y, w: snap.w, h: snap.h };
            }
        }
        const padTop = CLASS_GEOM.PKG_TAB_H + CLASS_GEOM.PKG_PAD_TOP;
        const clampWorld = (v: number): number => Math.max(LAYOUT_COORD_MIN, Math.min(LAYOUT_COORD_MAX, Math.round(v)));
        for (const classifier of model.classifiers) {
            const live = transientNodes[classifier.id];
            if (live === undefined) {
                continue;
            }
            const metrics = mmap.get(classifier.id) as NodeMetrics;
            if (!metrics) {
                continue;
            }
            const targetBox = live.packageId !== null ? pkgBoxes[live.packageId] : undefined;
            if (targetBox) {
                // v0.2.0 §10.6 / AC-71: left / top keep the inner padding (16 / 34); right / bottom are no
                // longer clamped — the target package's right / bottom edge expands in real time to
                // enclose the dragged node (+16), and every ancestor package follows (+16 per level).
                const minX = CLASS_GEOM.PKG_PAD;
                const minY = padTop;
                const relX = Math.max(minX, Math.round(live.x));
                const relY = Math.max(minY, Math.round(live.y));
                boxes[classifier.id] = { x: Math.round(targetBox.x + relX), y: Math.round(targetBox.y + relY), w: metrics.w, h: metrics.h };
                targetBox.w = Math.max(targetBox.w, relX + metrics.w + CLASS_GEOM.PKG_PAD);
                targetBox.h = Math.max(targetBox.h, relY + metrics.h + CLASS_GEOM.PKG_PAD);
                let childId: string | null = live.packageId;
                let ancestorGuard = 0;
                while (childId !== null && ancestorGuard++ < 64) {
                    const childPkg = pkgById(childId);
                    if (!childPkg || childPkg.parentId === null) {
                        break;
                    }
                    const childBox = pkgBoxes[childId];
                    const ancBox = pkgBoxes[childPkg.parentId];
                    if (!childBox || !ancBox) {
                        break;
                    }
                    ancBox.w = Math.max(ancBox.w, Math.round(childBox.x + childBox.w + CLASS_GEOM.PKG_PAD - ancBox.x));
                    ancBox.h = Math.max(ancBox.h, Math.round(childBox.y + childBox.h + CLASS_GEOM.PKG_PAD - ancBox.y));
                    childId = childPkg.parentId;
                }
            } else {
                boxes[classifier.id] = { x: clampWorld(live.x), y: clampWorld(live.y), w: metrics.w, h: metrics.h };
            }
        }
    }

    // Package draw order: pre-order (parents before children).
    const pkgOrder: string[] = [];
    const visitPkg = (pid: string, trail: Set<string>): void => {
        if (trail.has(pid) || !pkgById(pid)) {
            return;
        }
        trail.add(pid);
        pkgOrder.push(pid);
        for (const child of childPkgs(pid)) {
            visitPkg(child.id, trail);
        }
    };
    for (const pkg of rootPkgs) {
        visitPkg(pkg.id, new Set());
    }

    // Edge geometry: straight unless blocked; blocked edges route orthogonally.
    // v1.7 §14.5: a relation with manual waypoints (committed or transient) uses the manual
    // branch instead — it does not probe obstacles and does not consume an automatic lane slot.
    // 0.9.0 §22.2: line styles — "straight" forces the straight centre-to-centre line (stored bend
    // points ignored, no blocker probing, no lane slot); "bend" with points = manual polyline;
    // "bend" without points and "auto" use the automatic routing. A transient routeOverrides entry
    // (drag preview) wins over the committed line style, so a "straight" relation can be dragged.
    const committedRoutes = model.layout?.relations ?? {};
    const transientRoutes = options.routeOverrides ?? {};
    const lineStyleFor = (relation: ClassRelation): LineStyle => {
        const transient = transientRoutes[relation.id];
        if (transient !== undefined) {
            // Existing routeOverrides contract: non-empty points = manual polyline preview, an
            // empty array = automatic routing.
            return transient.length > 0 ? "bend" : "auto";
        }
        return effectiveLineStyle(relation, model.layout);
    };
    const routeFor = (relationId: string): RoutePoint[] | undefined => transientRoutes[relationId] ?? committedRoutes[relationId];
    const edges: Record<string, EdgeGeometry> = {};
    let laneIdx = 0;
    const computeEdge = (relation: ClassRelation): boolean => {
        const allRects: (Box & { id: string })[] = model.classifiers
            .filter((classifier) => boxes[classifier.id] !== undefined)
            .map((classifier) => ({ id: classifier.id, ...boxes[classifier.id] }));
        const lineStyle = lineStyleFor(relation);
        // Manual points are used only for "bend": "straight" wins over stored points, and "auto"
        // never reads them.
        const manual = lineStyle === "bend" ? routeFor(relation.id) : undefined;
        const geometry = computeEdgeGeometry(relation, boxes, allRects, () => laneIdx++, manual, lineStyle);
        if (geometry) {
            edges[relation.id] = geometry;
            return true;
        }
        return false;
    };
    // Step ① (§10.8): route every relation whose endpoints are already positioned. Anchored nodes
    // have no box yet, so an anchored association class is never an obstacle for its own relation.
    for (const relation of model.relations) {
        computeEdge(relation);
    }
    // Step ②: anchor association classes below their relation's polyline midpoint. Chained
    // anchoring (endpoints that are anchored themselves) converges in rounds, at most 8.
    const anchoredClassifiers = model.classifiers.filter((classifier) => anchoredIds.has(classifier.id));
    let anchorProgress = true;
    let anchorRounds = 0;
    while (anchorProgress && anchorRounds++ < 8) {
        anchorProgress = false;
        for (const relation of model.relations) {
            const aid = relation.associationClassId;
            if (aid === undefined || aid === null || !anchoredIds.has(aid) || boxes[aid] !== undefined) {
                continue;
            }
            const geo = edges[relation.id];
            if (!geo) {
                continue;
            }
            const metrics = mmap.get(aid);
            if (!metrics) {
                continue;
            }
            const mid = polylineMidpoint(geo.points);
            const anchorX = Math.round(mid.x - metrics.w / 2);
            let anchorY = Math.round(mid.y + 36);
            const conflicts = (b: Box): boolean =>
                anchorX < b.x + b.w + 8 && anchorX + metrics.w + 8 > b.x && anchorY < b.y + b.h + 8 && anchorY + metrics.h + 8 > b.y;
            const hits = (): boolean => {
                for (const id of Object.keys(boxes)) {
                    if (id !== aid && conflicts(boxes[id])) {
                        return true;
                    }
                }
                for (const id of Object.keys(pkgBoxes)) {
                    if (conflicts(pkgBoxes[id])) {
                        return true;
                    }
                }
                return false;
            };
            let guard = 0;
            while (hits() && guard++ < 300) {
                anchorY += 8;
            }
            boxes[aid] = { x: anchorX, y: anchorY, w: metrics.w, h: metrics.h };
            anchorProgress = true;
        }
        // Step ③: relations that involve the just-anchored nodes are routed after anchoring.
        for (const relation of model.relations) {
            if (edges[relation.id] === undefined && computeEdge(relation)) {
                anchorProgress = true;
            }
        }
    }
    // Fallback for association classes that still cannot be anchored (anchoring cycle):
    // place them to the right of the current content, at the page margin.
    for (const classifier of anchoredClassifiers) {
        if (boxes[classifier.id] !== undefined) {
            continue;
        }
        const metrics = mmap.get(classifier.id);
        if (!metrics) {
            continue;
        }
        let right: number = CLASS_GEOM.MARGIN;
        for (const box of Object.values(boxes)) {
            right = Math.max(right, box.x + box.w + 26);
        }
        for (const box of Object.values(pkgBoxes)) {
            right = Math.max(right, box.x + box.w + 26);
        }
        boxes[classifier.id] = { x: Math.round(right), y: CLASS_GEOM.MARGIN, w: metrics.w, h: metrics.h };
        for (const relation of model.relations) {
            if (edges[relation.id] === undefined) {
                computeEdge(relation);
            }
        }
    }

    // Annotation boxes (labels + multiplicities) are solved after the edges and
    // before the page size, so let-way labels can never fall outside the page.
    const classBoxes = Object.values(boxes);
    const labelBoxes: Record<string, Box | null> = {};
    const multBoxes: Record<string, MultiplicityBoxes> = {};
    for (const relation of model.relations) {
        const geo = edges[relation.id];
        if (!geo) {
            labelBoxes[relation.id] = null;
            multBoxes[relation.id] = {};
            continue;
        }
        const solved = solveEdgeAnnotations(relation, geo, classBoxes);
        labelBoxes[relation.id] = solved.label;
        const mult: MultiplicityBoxes = {};
        if (solved.from) {
            mult.from = solved.from;
        }
        if (solved.to) {
            mult.to = solved.to;
        }
        multBoxes[relation.id] = mult;
    }

    // Association-class dashed lines (v0.2.0 §10.8): relation midpoint → nearest association class box edge.
    const assocEdges: Record<string, AssocEdgeGeometry> = {};
    for (const relation of model.relations) {
        const aid = relation.associationClassId;
        if (aid === undefined || aid === null || aid === "") {
            continue;
        }
        const box = boxes[aid];
        const geo = edges[relation.id];
        if (!box || !geo) {
            continue;
        }
        assocEdges[relation.id] = assocDashGeometry(polylineMidpoint(geo.points), box);
    }

    // ---- Notes (v1.5 §11.2 / §11.3) ----
    // Notes are pure annotations solved last in world coordinates: they never affect nodes,
    // package natural sizes, relation routing, association-class anchoring or edge annotations
    // (labels / multiplicities); earlier notes only become obstacles for later notes.
    const committedNotes = model.layout?.notes ?? {};
    const transientNotes = options.noteOverrides ?? {};
    const frozenNotes = options.frozenNotes ?? {};
    const noteBoxesWorld: Record<string, Box> = {};
    const noteLines: Record<string, string[]> = {};
    const classBoxList = Object.values(boxes);
    const pkgBoxList = Object.values(pkgBoxes);
    const labelList: Box[] = [];
    for (const box of Object.values(labelBoxes)) {
        if (box) {
            labelList.push(box);
        }
    }
    const multList: Box[] = [];
    for (const mult of Object.values(multBoxes)) {
        if (mult.from) {
            multList.push(mult.from);
        }
        if (mult.to) {
            multList.push(mult.to);
        }
    }
    const pkgTabList: Box[] = pkgBoxList.map((pkg) => ({ x: pkg.x, y: pkg.y, w: pkg.tabW, h: CLASS_GEOM.PKG_TAB_H }));
    const clampNoteCoord = (value: number): number => Math.max(LAYOUT_COORD_MIN, Math.min(LAYOUT_COORD_MAX, Math.round(value)));
    const classifierById = (id: string): Classifier | undefined => model.classifiers.find((classifier) => classifier.id === id);
    /** Outermost ancestor package id of `packageId` (itself when top-level; cycle-guarded). */
    const rootPackageIdOf = (packageId: string): string => {
        let cursor = packageId;
        const guard = new Set<string>();
        for (;;) {
            const pkg = pkgById(cursor);
            if (!pkg || pkg.parentId === null || guard.has(cursor)) {
                return cursor;
            }
            guard.add(cursor);
            cursor = pkg.parentId;
        }
    };
    const noteHits = (candidate: Box, obstacles: Box[]): boolean => {
        for (const obstacle of obstacles) {
            if (boxesConflict(candidate, obstacle)) {
                return true;
            }
        }
        return false;
    };

    /**
     * §11.3 class / interface / package notes: outermost container R right (top-aligned with the
     * target, shifting down but not past R's bottom edge) → R below (left-aligned with the target)
     * → R left (x < 4 void) → fallback right of every obstacle shifted down from the target's top.
     */
    const autoPlaceBoxNote = (note: Note, w: number, h: number): Box | null => {
        let T: Box | undefined;
        let R: Box | undefined;
        if (note.targetKind === "classifier") {
            const classifier = classifierById(note.targetId);
            T = boxes[note.targetId];
            if (!classifier || !T) {
                return null;
            }
            const ownerPkg = effectivePackageId(classifier);
            R = ownerPkg === null ? T : pkgBoxes[rootPackageIdOf(ownerPkg)] ?? T;
        } else if (note.targetKind === "package") {
            T = pkgBoxes[note.targetId];
            if (!T) {
                return null;
            }
            R = pkgBoxes[rootPackageIdOf(note.targetId)] ?? T;
        } else {
            return null;
        }
        const obstacles: Box[] = [...classBoxList, ...pkgBoxList, ...labelList, ...multList, ...Object.values(noteBoxesWorld)];
        const fits = (x: number, y: number): boolean => !noteHits({ x, y, w, h }, obstacles);
        // Candidate 1: right of R, top-aligned with the target; may shift down, never past R's bottom edge.
        {
            const x = R.x + R.w + NOTE_GEOM.GAP;
            const maxY = R.y + R.h;
            let y = T.y;
            for (let step = 0; step <= NOTE_GEOM.MAX_STEPS && y <= maxY; step += 1) {
                if (fits(x, y)) {
                    return { x, y, w, h };
                }
                y += NOTE_GEOM.STEP;
            }
        }
        // Candidate 2: below R, left-aligned with the target.
        {
            const x = T.x;
            let y = R.y + R.h + 16;
            for (let step = 0; step <= NOTE_GEOM.MAX_STEPS; step += 1) {
                if (fits(x, y)) {
                    return { x, y, w, h };
                }
                y += NOTE_GEOM.STEP;
            }
        }
        // Candidate 3: left of R (void when x < 4).
        {
            const x = R.x - NOTE_GEOM.GAP - w;
            if (x >= NOTE_GEOM.EDGE_MIN) {
                const maxY = R.y + R.h;
                let y = T.y;
                for (let step = 0; step <= NOTE_GEOM.MAX_STEPS && y <= maxY; step += 1) {
                    if (fits(x, y)) {
                        return { x, y, w, h };
                    }
                    y += NOTE_GEOM.STEP;
                }
            }
        }
        // Fallback: right of every obstacle's right edge, shifting down from the target's top.
        let right = R.x;
        for (const obstacle of obstacles) {
            right = Math.max(right, obstacle.x + obstacle.w);
        }
        const x = right + NOTE_GEOM.GAP;
        let y = T.y;
        for (let step = 0; step <= NOTE_GEOM.MAX_STEPS; step += 1) {
            if (fits(x, y)) {
                return { x, y, w, h };
            }
            y += NOTE_GEOM.STEP;
        }
        return { x, y, w, h };
    };

    /**
     * §11.3 relation notes: perpendicular to the segment at the polyline length-midpoint, on the
     * up / right side first (n.y < 0, or n.y = 0 && n.x > 0), centre = M + n × (dist + half
     * projection), dist 24 + 8 per conflict step; a candidate leaving the page's left / top edge
     * (x < 4 or y < 4) voids that direction and switches to −n. v18 fallback: both sides fail →
     * the last examined in-page candidate (or −n at dist 24 when none was in-page).
     */
    const autoPlaceLineNote = (note: Note, w: number, h: number): Box | null => {
        const geo = edges[note.targetId];
        if (!geo || geo.points.length === 0) {
            return null;
        }
        const { mid, u } = midpointSegmentDirection(geo.points);
        let nx = -u.y;
        let ny = u.x;
        if (ny > 0 || (ny === 0 && nx < 0)) {
            nx = -nx;
            ny = -ny;
        }
        const obstacles: Box[] = [...classBoxList, ...labelList, ...multList, ...pkgTabList, ...Object.values(noteBoxesWorld)];
        const half = (Math.abs(nx) * w + Math.abs(ny) * h) / 2;
        const placeAt = (sign: number, dist: number): { x: number; y: number } => {
            const cx = mid.x + sign * nx * (dist + half);
            const cy = mid.y + sign * ny * (dist + half);
            return { x: Math.round(cx - w / 2), y: Math.round(cy - h / 2) };
        };
        let lastValid: Box | null = null;
        for (const sign of [1, -1]) {
            let dist = NOTE_GEOM.GAP;
            for (let step = 0; step <= NOTE_GEOM.MAX_STEPS; step += 1) {
                const pos = placeAt(sign, dist);
                if (pos.x < NOTE_GEOM.EDGE_MIN || pos.y < NOTE_GEOM.EDGE_MIN) {
                    break;
                }
                const candidate: Box = { x: pos.x, y: pos.y, w, h };
                lastValid = candidate;
                if (!noteHits(candidate, obstacles)) {
                    return candidate;
                }
                dist += NOTE_GEOM.STEP;
            }
        }
        if (lastValid) {
            return lastValid;
        }
        return { ...placeAt(-1, NOTE_GEOM.GAP), w, h };
    };

    for (const note of model.notes ?? []) {
        const metrics = noteMetrics(note.text);
        noteLines[note.id] = metrics.lines;
        const { w, h } = metrics;
        let box: Box | null = null;
        const transient = transientNotes[note.id];
        const frozenBox = frozenNotes[note.id];
        const committed = committedNotes[note.id];
        if (transient !== undefined && typeof transient.x === "number" && Number.isFinite(transient.x) && typeof transient.y === "number" && Number.isFinite(transient.y)) {
            box = { x: clampNoteCoord(transient.x), y: clampNoteCoord(transient.y), w, h };
        } else if (frozenBox !== undefined) {
            box = { x: clampNoteCoord(frozenBox.x), y: clampNoteCoord(frozenBox.y), w: frozenBox.w, h: frozenBox.h };
        } else if (committed !== undefined && typeof committed.x === "number" && Number.isFinite(committed.x) && typeof committed.y === "number" && Number.isFinite(committed.y)) {
            box = { x: clampNoteCoord(committed.x), y: clampNoteCoord(committed.y), w, h };
        } else if (note.targetKind === "relation") {
            box = autoPlaceLineNote(note, w, h);
        } else if (note.targetKind === "classifier" || note.targetKind === "package") {
            box = autoPlaceBoxNote(note, w, h);
        }
        if (box) {
            noteBoxesWorld[note.id] = box;
        }
    }

    // Dashed links (world frame): E = nearest point on the target box / polyline to the note centre;
    // S = nearest point on the note box to E. Computed from the final boxes, so links follow target
    // moves / resizes / reroutes and manual note positions automatically.
    const noteEdgesWorld: Record<string, NoteLinkGeometry> = {};
    for (const note of model.notes ?? []) {
        const box = noteBoxesWorld[note.id];
        if (!box) {
            continue;
        }
        const center: Point = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
        let anchor: Point | null = null;
        if (note.targetKind === "classifier") {
            const targetBox = boxes[note.targetId];
            if (targetBox) {
                anchor = nearestPointOnBox(targetBox, center, { x: targetBox.x + targetBox.w / 2, y: targetBox.y });
            }
        } else if (note.targetKind === "package") {
            const targetBox = pkgBoxes[note.targetId];
            if (targetBox) {
                anchor = nearestPointOnBox(targetBox, center, { x: targetBox.x + targetBox.w / 2, y: targetBox.y });
            }
        } else if (note.targetKind === "relation") {
            const geo = edges[note.targetId];
            if (geo) {
                anchor = nearestPointOnPolyline(center, geo.points);
            }
        }
        if (!anchor) {
            continue;
        }
        const start = nearestPointOnBox(box, anchor, { x: box.x + box.w / 2, y: box.y + box.h });
        noteEdgesWorld[note.id] = { sx: start.x, sy: start.y, ex: anchor.x, ey: anchor.y };
    }

    // World bounding box: every placed box plus all annotation boxes (labels / multiplicities).
    let minX: number = CLASS_GEOM.MARGIN;
    let minY: number = CLASS_GEOM.MARGIN;
    let maxX = 0;
    let maxY = 0;
    const include = (box: Box | null | undefined): void => {
        if (!box) {
            return;
        }
        minX = Math.min(minX, box.x);
        minY = Math.min(minY, box.y);
        maxX = Math.max(maxX, box.x + box.w);
        maxY = Math.max(maxY, box.y + box.h);
    };
    Object.values(boxes).forEach(include);
    Object.values(pkgBoxes).forEach(include);
    Object.values(labelBoxes).forEach(include);
    Object.values(multBoxes).forEach((mult) => {
        include(mult.from);
        include(mult.to);
    });
    for (const assoc of Object.values(assocEdges)) {
        minX = Math.min(minX, assoc.sx, assoc.ex);
        minY = Math.min(minY, assoc.sy, assoc.ey);
        maxX = Math.max(maxX, assoc.sx, assoc.ex);
        maxY = Math.max(maxY, assoc.sy, assoc.ey);
    }
    // v1.5 §11.6: note labels (and link endpoints as a safety net) participate in the page size.
    Object.values(noteBoxesWorld).forEach(include);
    for (const link of Object.values(noteEdgesWorld)) {
        minX = Math.min(minX, link.sx, link.ex);
        minY = Math.min(minY, link.sy, link.ey);
        maxX = Math.max(maxX, link.sx, link.ex);
        maxY = Math.max(maxY, link.sy, link.ey);
    }
    // v1.7 §14.5: manual waypoints (world coordinates) participate in the page size so the page
    // encloses the manual route and exported waypoints stay inside it. Automatic lane points are
    // NOT included (keeps the existing golden page sizes). S / E lie on the box boundary already.
    for (const relation of model.relations) {
        if (edges[relation.id] === undefined) {
            continue;
        }
        const route = routeFor(relation.id);
        if (!route || route.length === 0) {
            continue;
        }
        for (const point of route) {
            minX = Math.min(minX, point.x);
            minY = Math.min(minY, point.y);
            maxX = Math.max(maxX, point.x);
            maxY = Math.max(maxY, point.y);
        }
    }

    // World → page normalization (spec v1.2 §5.1): shift right / down only when content crosses the
    // 28px top-left margin; a frozen drag frame keeps the drag-start shift and never shrinks the page.
    let dx: number;
    let dy: number;
    let width: number;
    let height: number;
    if (frozen) {
        dx = frozen.shift.x;
        dy = frozen.shift.y;
        width = Math.max(CLASS_GEOM.MIN_PAGE_W, frozen.minWidth, Math.ceil(maxX + dx + CLASS_GEOM.MARGIN));
        height = Math.max(CLASS_GEOM.MIN_PAGE_H, frozen.minHeight, Math.ceil(maxY + dy + CLASS_GEOM.MARGIN));
    } else {
        dx = Math.max(0, CLASS_GEOM.MARGIN - minX);
        dy = Math.max(0, CLASS_GEOM.MARGIN - minY);
        width = Math.max(CLASS_GEOM.MIN_PAGE_W, Math.ceil(maxX + dx + CLASS_GEOM.MARGIN));
        height = Math.max(CLASS_GEOM.MIN_PAGE_H, Math.ceil(maxY + dy + CLASS_GEOM.MARGIN));
    }
    if (dx !== 0 || dy !== 0) {
        const shiftBox = (box: Box): Box => ({ x: noNegZero(box.x + dx), y: noNegZero(box.y + dy), w: box.w, h: box.h });
        for (const id of Object.keys(boxes)) {
            boxes[id] = shiftBox(boxes[id]);
        }
        for (const id of Object.keys(pkgBoxes)) {
            pkgBoxes[id].x = noNegZero(pkgBoxes[id].x + dx);
            pkgBoxes[id].y = noNegZero(pkgBoxes[id].y + dy);
        }
        for (const geo of Object.values(edges)) {
            const shiftPoint = (p: Point): Point => ({ x: noNegZero(p.x + dx), y: noNegZero(p.y + dy) });
            geo.points = geo.points.map(shiftPoint);
            geo.waypoints = geo.waypoints.map(shiftPoint);
            geo.start = shiftPoint(geo.start);
            geo.end = shiftPoint(geo.end);
        }
        for (const id of Object.keys(labelBoxes)) {
            const box = labelBoxes[id];
            if (box) {
                labelBoxes[id] = shiftBox(box);
            }
        }
        for (const id of Object.keys(multBoxes)) {
            const mult = multBoxes[id];
            if (mult.from) {
                mult.from = shiftBox(mult.from);
            }
            if (mult.to) {
                mult.to = shiftBox(mult.to);
            }
        }
        for (const assoc of Object.values(assocEdges)) {
            assoc.ax = noNegZero(assoc.ax + dx);
            assoc.ay = noNegZero(assoc.ay + dy);
            assoc.sx = noNegZero(assoc.sx + dx);
            assoc.sy = noNegZero(assoc.sy + dy);
            assoc.ex = noNegZero(assoc.ex + dx);
            assoc.ey = noNegZero(assoc.ey + dy);
        }
        for (const id of Object.keys(noteBoxesWorld)) {
            noteBoxesWorld[id] = shiftBox(noteBoxesWorld[id]);
        }
        for (const link of Object.values(noteEdgesWorld)) {
            link.sx = noNegZero(link.sx + dx);
            link.sy = noNegZero(link.sy + dy);
            link.ex = noNegZero(link.ex + dx);
            link.ey = noNegZero(link.ey + dy);
        }
    }
    const pkgNatural: Record<string, { w: number; h: number }> = {};
    for (const [id, measured] of pkgCache) {
        pkgNatural[id] = { w: measured.w, h: measured.h };
    }
    return {
        width,
        height,
        boxes,
        pkgBoxes,
        pkgOrder,
        metrics: Object.fromEntries(mmap),
        edges,
        labelBoxes,
        multBoxes,
        assocEdges,
        noteBoxes: noteBoxesWorld,
        noteLines,
        noteEdges: noteEdgesWorld,
        pkgNatural,
        shift: { x: dx, y: dy }
    };
}

/** Unit vector from `from` to `to`, or null for a zero / non-finite vector (manual-route direction fallback). */
function unitToward(from: Point, to: Point): Point | null {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const len = Math.hypot(dx, dy);
    if (!Number.isFinite(len) || len <= 0) {
        return null;
    }
    return { x: noNegZero(dx / len), y: noNegZero(dy / len) };
}

function computeEdgeGeometry(
    relation: ClassRelation,
    boxes: Record<string, Box>,
    allRects: (Box & { id: string })[],
    nextLane: () => number,
    manual?: RoutePoint[],
    lineStyle: LineStyle = relation.lineStyle ?? "auto"
): EdgeGeometry | null {
    const a = boxes[relation.fromId];
    const b = boxes[relation.toId];
    if (!a || !b) {
        return null;
    }
    const caCenter: Point = { x: a.x + a.w / 2, y: a.y + a.h / 2 };
    const cbCenter: Point = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
    // 0.9.0 §22.2.2: "straight" forces the centre-to-centre straight line through other boxes.
    // The manual branch applies only to a polyline with points — "straight" wins over stored points.
    const straight = lineStyle === "straight";
    if (!straight && manual && manual.length > 0) {
        // v1.7 §14.5 manual route: [S, ...waypoints, E]; S / E are where the ray from the box
        // centre toward the first / last waypoint meets the box boundary. No obstacle probing,
        // no automatic lane allocation; waypoints are kept verbatim (order = visit order).
        const first = manual[0];
        const last = manual[manual.length - 1];
        const dirStart = unitToward(caCenter, first) ?? unitToward(caCenter, cbCenter) ?? { x: 1, y: 0 };
        const dirEnd = unitToward(cbCenter, last) ?? unitToward(cbCenter, caCenter) ?? { x: -1, y: 0 };
        const manualStart = rectEdge(caCenter, a.w, a.h, dirStart.x, dirStart.y);
        const manualEnd = rectEdge(cbCenter, b.w, b.h, dirEnd.x, dirEnd.y);
        const points: Point[] = [manualStart, ...manual.map((point) => ({ x: point.x, y: point.y })), manualEnd];
        const n = points.length;
        const startU = unitVec(points[0], points[1]);
        const endU = unitVec(points[n - 2], points[n - 1]);
        const normal = { x: noNegZero(-endU.y), y: noNegZero(endU.x) };
        return {
            route: "polyline",
            points,
            waypoints: points.slice(1, n - 1),
            lane: null,
            laneIndex: 0,
            start: manualStart,
            end: manualEnd,
            startU,
            endU,
            normal
        };
    }
    const ca: Point = caCenter;
    const cb: Point = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
    const dx = cb.x - ca.x;
    const dy = cb.y - ca.y;
    const clen = Math.hypot(dx, dy);
    if (clen < 1) {
        return null;
    }
    const ux = dx / clen;
    const uy = dy / clen;
    const sa = rectEdge(ca, a.w, a.h, ux, uy);
    const sb = rectEdge(cb, b.w, b.h, -ux, -uy);
    // 0.9.0 §22.2.2: "straight" never probes blockers (crossing other shapes is intended) and
    // therefore never allocates an automatic lane slot.
    const blockers = straight
        ? []
        : allRects.filter(
              (rect) => rect.id !== relation.fromId && rect.id !== relation.toId && segHitsRect(sa.x, sa.y, sb.x, sb.y, rect, 5)
          );

    let points: Point[];
    let route: EdgeGeometry["route"];
    let lane: EdgeLane | null = null;
    let laneIndex = 0;

    if (blockers.length > 0) {
        const colRight = Math.max(a.x + a.w, ...blockers.map((rect) => rect.x + rect.w));
        const laneBetween = colRight + 22;
        if (b.x > a.x + 20 && laneBetween <= b.x - 14) {
            lane = "between";
            points = [
                { x: a.x + a.w, y: ca.y },
                { x: laneBetween, y: ca.y },
                { x: laneBetween, y: cb.y },
                { x: b.x, y: cb.y }
            ];
        } else {
            lane = "right";
            laneIndex = nextLane();
            const maxRight = Math.max(colRight, b.x + b.w);
            const laneX = maxRight + 26 + laneIndex * 12;
            points = [
                { x: a.x + a.w, y: ca.y },
                { x: laneX, y: ca.y },
                { x: laneX, y: cb.y },
                { x: b.x + b.w, y: cb.y }
            ];
        }
        route = "polyline";
    } else {
        points = [sa, sb];
        route = "straight";
    }

    const n = points.length;
    const start = points[0];
    const end = points[n - 1];
    const startU = unitVec(points[0], points[1]);
    const endU = unitVec(points[n - 2], points[n - 1]);
    const normal = { x: noNegZero(-endU.y), y: noNegZero(endU.x) };
    const waypoints = route === "polyline" ? points.slice(1, n - 1) : [];

    return { route, points, waypoints, lane, laneIndex, start, end, startU, endU, normal };
}

/** Relation kinds that use a dashed line (preview + legend helpers). */
export function isDashedRelation(kind: RelationKind): boolean {
    return kind === "REALIZATION" || kind === "DEPENDENCY";
}
