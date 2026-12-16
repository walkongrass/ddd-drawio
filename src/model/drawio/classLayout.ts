/**
 * Deterministic auto-layout for the UML class diagram (product spec v1.1
 * §5.1/§5.2, technical baseline #15 §2.1/§3/§4.2). Pure function of the model
 * + language: preview (SVG) and export (.drawio) share this exact result.
 * Text widths use the deterministic width table `estTextWidth` (#15 §6.2).
 */

import { parseMember, type ParsedMember } from "@/model/uml/parseMember";
import type { Classifier, ClassRelation, Model, PackageNode, RelationKind } from "@/model/uml/types";
import { estTextWidth } from "./textMetrics";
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

export interface ClassLayout {
    width: number;
    height: number;
    boxes: Record<string, Box>;
    pkgBoxes: Record<string, PackageBox>;
    /** Package ids in pre-order (parents before children). */
    pkgOrder: string[];
    metrics: Record<string, NodeMetrics>;
    edges: Record<string, EdgeGeometry>;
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
    danger: "#dc2626"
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
    w: number;
    h: number;
    tabW: number;
    tabLabel: string;
    rows: PackedRows;
    own: OwnNode[];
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

/**
 * Anchor point of a relation's label in root coordinates (shared by preview;
 * draw.io positions the edge label itself). Mirrors the demo's placement:
 * - straight edges: near-vertical → 10px right of the midpoint; otherwise
 *   offset 10px along the normal;
 * - polyline edges: centre of the longest segment — vertical segment → 9px
 *   right, horizontal segment → 10px above the line.
 */
export function edgeLabelPosition(geo: EdgeGeometry, label: string): { x: number; y: number; anchor: "start" | "middle"; vertical: boolean } | null {
    if (label.trim() === "") {
        return null;
    }
    if (geo.route === "straight") {
        const vertical = Math.abs(geo.endU.x) < 0.4;
        const mid = { x: (geo.start.x + geo.end.x) / 2, y: (geo.start.y + geo.end.y) / 2 };
        if (vertical) {
            return { x: mid.x + 10, y: mid.y + 1, anchor: "start", vertical: true };
        }
        return { x: mid.x - geo.normal.x * 10, y: mid.y - geo.normal.y * 10, anchor: "middle", vertical: false };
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
    const p = { x: -u.y, y: u.x };
    if (Math.abs(u.x) < 0.5) {
        return { x: (a.x + b.x) / 2 + 9, y: (a.y + b.y) / 2, anchor: "start", vertical: true };
    }
    return { x: (a.x + b.x) / 2 - p.x * 10, y: (a.y + b.y) / 2 - p.y * 10, anchor: "middle", vertical: false };
}

/**
 * Centre of a multiplicity text (shared by preview and export, #15 §3.2):
 * along the edge direction 17–24px from the endpoint and offset 10–12px to
 * one side of the line. `text` is the already-trimmed multiplicity string.
 */
export function multCenter(which: "from" | "to", text: string, geo: EdgeGeometry): Point {
    const w = estTextWidth(text, 10.5);
    const vertical = Math.abs(geo.endU.x) < 0.4;
    if (which === "from") {
        if (vertical) {
            return { x: geo.start.x - 10 - w / 2, y: geo.start.y + geo.startU.y * 17 };
        }
        return {
            x: geo.start.x + geo.startU.x * 24 + geo.normal.x * 12,
            y: geo.start.y + geo.startU.y * 24 + geo.normal.y * 12
        };
    }
    if (vertical) {
        return { x: geo.end.x - 10 - w / 2, y: geo.end.y - geo.endU.y * 17 };
    }
    return {
        x: geo.end.x - geo.endU.x * 24 + geo.normal.x * 12,
        y: geo.end.y - geo.endU.y * 24 + geo.normal.y * 12
    };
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

/** Computes the deterministic class diagram layout for a model. */
export function computeClassLayout(model: Model, lang: ExportLang = "zh"): ClassLayout {
    const labels = umlLabels(lang);
    const mmap = new Map<string, NodeMetrics>();
    for (const classifier of model.classifiers) {
        mmap.set(classifier.id, nodeMetrics(classifier, labels));
    }
    const pkgCache = new Map<string, MeasuredPackage>();
    const boxes: Record<string, Box> = {};
    const pkgBoxes: Record<string, PackageBox> = {};
    const pkgById = (id: string): PackageNode | undefined => model.packages.find((pkg) => pkg.id === id);
    const childPkgs = (parentId: string | null): PackageNode[] => model.packages.filter((pkg) => pkg.parentId === parentId);
    const classifiersOf = (packageId: string | null): Classifier[] => model.classifiers.filter((c) => c.packageId === packageId);

    function measurePkg(pid: string, ancestors: Set<string> = new Set()): MeasuredPackage {
        const cached = pkgCache.get(pid);
        if (cached) {
            return cached;
        }
        const pkg = pkgById(pid);
        const own: OwnNode[] = classifiersOf(pid).map((classifier) => {
            const metrics = mmap.get(classifier.id) as NodeMetrics;
            return { id: classifier.id, w: metrics.w, h: metrics.h };
        });
        const colW = own.length > 0 ? Math.max(...own.map((item) => item.w)) : 0;
        const colH = own.reduce((sum, item) => sum + item.h, 0) + Math.max(0, own.length - 1) * CLASS_GEOM.NODE_GAP;
        const childAncestors = new Set(ancestors);
        childAncestors.add(pid);
        // Ancestor check guards against hand-edited cyclic packages (normalize breaks cycles).
        const kids: PackItem[] = childPkgs(pid)
            .filter((child) => !childAncestors.has(child.id))
            .map((child) => {
                const measured = measurePkg(child.id, childAncestors);
                return { id: child.id, w: measured.w, h: measured.h };
            });
        const rows = packRows(kids, CLASS_GEOM.PKG_ROW_MAX, CLASS_GEOM.PKG_GAP);
        const tabLabel = packageTabLabel(labels, pkg ? pkg.name : "");
        const tabW = Math.round(estTextWidth(tabLabel, 11.5)) + 22;
        const contentW = Math.max(colW, rows.width);
        const contentH = rows.height + (rows.height > 0 && colH > 0 ? CLASS_GEOM.PKG_INNER_GAP : 0) + colH;
        const w = Math.round(Math.max(CLASS_GEOM.PKG_MIN_W, tabW + 10, contentW + 2 * CLASS_GEOM.PKG_PAD));
        const h = Math.round(CLASS_GEOM.PKG_TAB_H + CLASS_GEOM.PKG_PAD_TOP + contentH + CLASS_GEOM.PKG_PAD);
        const result: MeasuredPackage = { w, h, tabW, tabLabel, rows, own, colW, colH, rowsH: rows.height };
        pkgCache.set(pid, result);
        return result;
    }

    function placePkg(pid: string, x: number, y: number, ancestors: Set<string> = new Set()): void {
        const measured = measurePkg(pid);
        pkgBoxes[pid] = { x, y, w: measured.w, h: measured.h, tabW: measured.tabW, tabLabel: measured.tabLabel };
        const innerX = x + CLASS_GEOM.PKG_PAD;
        const innerW = measured.w - 2 * CLASS_GEOM.PKG_PAD;
        const childAncestors = new Set(ancestors);
        childAncestors.add(pid);
        let rowY = y + CLASS_GEOM.PKG_TAB_H + CLASS_GEOM.PKG_PAD_TOP;
        for (const row of measured.rows.rows) {
            let rx = innerX + Math.max(0, (innerW - row.w) / 2);
            for (const item of row.items) {
                if (!childAncestors.has(item.id)) {
                    placePkg(item.id, Math.round(rx), Math.round(rowY), childAncestors);
                }
                rx += item.w + CLASS_GEOM.PKG_GAP;
            }
            rowY += row.h + CLASS_GEOM.PKG_GAP;
        }
        if (measured.rowsH > 0) {
            rowY = rowY - CLASS_GEOM.PKG_GAP + (measured.colH > 0 ? CLASS_GEOM.PKG_INNER_GAP : 0);
        }
        const nx = innerX + Math.max(0, (innerW - measured.colW) / 2);
        let ny = rowY;
        for (const own of measured.own) {
            boxes[own.id] = { x: Math.round(nx), y: Math.round(ny), w: own.w, h: own.h };
            ny += own.h + CLASS_GEOM.NODE_GAP;
        }
    }

    // Top-level blocks: unassigned classifiers column first, then top-level packages.
    const unpackaged = classifiersOf(null);
    const blocks: PackItem[] = [];
    if (unpackaged.length > 0) {
        const colW = Math.max(...unpackaged.map((c) => (mmap.get(c.id) as NodeMetrics).w));
        const colH =
            unpackaged.reduce((sum, c) => sum + (mmap.get(c.id) as NodeMetrics).h, 0) + (unpackaged.length - 1) * CLASS_GEOM.NODE_GAP;
        blocks.push({ id: "__unpackaged__", w: colW, h: colH });
    }
    const rootPkgs = childPkgs(null);
    for (const pkg of rootPkgs) {
        const measured = measurePkg(pkg.id);
        blocks.push({ id: pkg.id, w: measured.w, h: measured.h });
    }
    const rootRows = packRows(blocks, CLASS_GEOM.ROOT_ROW_MAX, CLASS_GEOM.ROOT_GAP);
    const contentW = rootRows.width;
    const contentH = rootRows.height;
    const width = Math.max(CLASS_GEOM.MIN_PAGE_W, Math.round(contentW + 2 * CLASS_GEOM.MARGIN));
    const height = Math.max(CLASS_GEOM.MIN_PAGE_H, Math.round(contentH + 2 * CLASS_GEOM.MARGIN));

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
    const edges: Record<string, EdgeGeometry> = {};
    const allRects: (Box & { id: string })[] = model.classifiers
        .filter((classifier) => boxes[classifier.id] !== undefined)
        .map((classifier) => ({ id: classifier.id, ...boxes[classifier.id] }));
    let laneIdx = 0;
    for (const relation of model.relations) {
        const geometry = computeEdgeGeometry(relation, boxes, allRects, () => laneIdx++);
        if (geometry) {
            edges[relation.id] = geometry;
        }
    }

    return { width, height, boxes, pkgBoxes, pkgOrder, metrics: Object.fromEntries(mmap), edges };
}

function computeEdgeGeometry(
    relation: ClassRelation,
    boxes: Record<string, Box>,
    allRects: (Box & { id: string })[],
    nextLane: () => number
): EdgeGeometry | null {
    const a = boxes[relation.fromId];
    const b = boxes[relation.toId];
    if (!a || !b) {
        return null;
    }
    const ca: Point = { x: a.x + a.w / 2, y: a.y + a.h / 2 };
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
    const blockers = allRects.filter(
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
