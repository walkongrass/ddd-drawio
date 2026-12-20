/**
 * Overlap-free auto avoidance solver (product spec v1.8 §17.2 / §17.3 / §17.7; task #77 F1).
 *
 * Pure model-layer functions: no Svelte / DOM / store access. `computeClassLayout` stays the single
 * geometry source and is never modified — avoidance runs at the commit layer (after a drag / resize /
 * create / edit / project load) and writes its result back through the existing manual layout
 * overrides (`layout.classifiers` / `layout.packages`). Schema stays version 4 with no new fields,
 * so preview = export = data and the 10 golden exports stay byte-identical.
 *
 * Rules in one paragraph: shapes are class / interface boxes + package boxes (never notes, relation
 * lines, labels or multiplicities). Any two non-containment shapes must keep a gap of at least
 * `AVOID_GAP` (8px); containment pairs (node in its own / ancestor package, child package in an
 * ancestor) are exempt. When a conflict exists, one deterministic "unit" is moved to the nearest free
 * spot on an 8px grid (Chebyshev rings 1..`AVOID_RINGS`, fallback to the right of all obstacles +16px)
 * and written back as a manual override; the loop repeats (≤ `AVOID_MAX_MOVES` steps) until the layout
 * has no conflicts. Same stepping semantics as Demo v11 (revision v15): every step lays out the
 * current model, picks the first conflict in shape order, moves one unit, writes the override and
 * re-lays out — no per-candidate probe.
 */

import { LAYOUT_COORD_MAX, LAYOUT_COORD_MIN } from "@/model/uml/normalize";
import { packageDescendants } from "@/model/uml/operations";
import type { Classifier, ClassifierLayoutOverride, Model, PackageLayoutOverride, PackageNode } from "@/model/uml/types";
import { CLASS_GEOM, computeClassLayout, type ClassLayout } from "./classLayout";
import { ringOffsets } from "./placement";
import type { ExportLang } from "./umlLabels";

/** Minimum gap between any two non-containment shapes (px); a smaller gap (even without intersection) is a conflict. */
export const AVOID_GAP = 8;
/** Grid step of the nearest-free-spot ring search (px). */
export const AVOID_STEP = 8;
/** Maximum number of Chebyshev rings searched before the fallback (320 × 8 = 2560px). */
export const AVOID_RINGS = 320;
/** Maximum moves in one legalisation run (guards against pathological loops). */
export const AVOID_MAX_MOVES = 80;

export type AvoidShapeKind = "node" | "pkg";

/** One participating shape in page coordinates. Shape order: classifiers first, then packages (pkgOrder). */
interface AvoidShape {
    key: string;
    kind: AvoidShapeKind;
    id: string;
    x: number;
    y: number;
    w: number;
    h: number;
    rank: number;
}

/** Why a legalisation run stopped. */
export type LegalizeStop = "clear" | "limit" | "same-unit" | "no-mover" | "no-progress";

export interface LegalizeOptions {
    /** Push mode (resize commit): the active shapes + their ancestor packages (+ the active package's subtree) stay put; the pressed shapes yield. */
    push?: boolean;
    /** Override the 80-step cap (tests / callers that want a tighter bound). */
    maxMoves?: number;
    /**
     * v1.11 §17.4 #2 / §17.7 (task #102): the dragged package of a class-diagram package MOVE commit.
     * Only set by `ClassPreview.commitPackageLayout` when `push` is false (never for resizes, content
     * edits, node drags or project loads). When set:
     *  - the ancestor packages of this package map onto its active unit, so a conflict caused by a
     *    grown ancestor frame makes the dragged package yield (not the pinned neighbour);
     *  - candidate spots for a nested mover are probe-checked (a throw-away `computeClassLayout`
     *    call) so every ancestor frame keeps ≥ AVOID_GAP to the shapes outside its subtree;
     *  - when the ring search finds no spot, the mover falls back to `movePkgStart`; a mover that
     *    would be written to its current override again stops the run with `no-progress`.
     */
    movePkg?: string;
    /** Drag-start override position of `movePkg` (parent-relative for nested packages, world for root) — the fallback spot. */
    movePkgStart?: { x: number; y: number };
}

export interface LegalizeResult {
    /** Number of move steps performed (≤ the 80-step cap; same as Demo's `count`). */
    count: number;
    /** Moved shape keys (`node:<id>` / `pkg:<id>`) in move order, duplicates kept. */
    moved: string[];
    /** Classifier overrides to write back (only shapes moved at least once; `w` / `h` preserved when stored). */
    classifiers: Record<string, ClassifierLayoutOverride>;
    /** Package overrides to write back (only packages moved at least once; `w` / `h` preserved when stored). */
    packages: Record<string, PackageLayoutOverride>;
    /** Stop reason: `clear` (no conflicts), `limit` (step cap reached), `same-unit` (invariant broken), `no-mover` (no movable unit). */
    stop: LegalizeStop;
}

interface AvoidContext {
    classifierById: Map<string, Classifier>;
    pkgById: Map<string, PackageNode>;
    parentOf: Map<string, string | null>;
}

function buildContext(model: Model): AvoidContext {
    return {
        classifierById: new Map(model.classifiers.map((classifier) => [classifier.id, classifier])),
        pkgById: new Map(model.packages.map((pkgNode) => [pkgNode.id, pkgNode])),
        parentOf: new Map(model.packages.map((pkgNode) => [pkgNode.id, pkgNode.parentId]))
    };
}

/** Shapes in shape order (§17.7): classifiers in model array order (rank 0..N−1), then packages in pkgOrder. */
function shapesFromLayout(model: Model, layout: ClassLayout): AvoidShape[] {
    const shapes: AvoidShape[] = [];
    for (const classifier of model.classifiers) {
        const box = layout.boxes[classifier.id];
        if (box) {
            shapes.push({
                key: `node:${classifier.id}`,
                kind: "node",
                id: classifier.id,
                x: box.x,
                y: box.y,
                w: box.w,
                h: box.h,
                rank: shapes.length
            });
        }
    }
    for (const pkgId of layout.pkgOrder) {
        if (!pkgId) {
            continue;
        }
        const box = layout.pkgBoxes[pkgId];
        if (box) {
            shapes.push({ key: `pkg:${pkgId}`, kind: "pkg", id: pkgId, x: box.x, y: box.y, w: box.w, h: box.h, rank: shapes.length });
        }
    }
    return shapes;
}

/** Gap < 8px between two boxes (equivalently: both boxes grown by 4px intersect). */
function rectsConflict(a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }): boolean {
    return a.x < b.x + b.w + AVOID_GAP && a.x + a.w + AVOID_GAP > b.x && a.y < b.y + b.h + AVOID_GAP && a.y + a.h + AVOID_GAP > b.y;
}

/** Whether `pkgId` is a strict ancestor container of `sh` (node: its package chain; package: its parent chain). */
function shapeIsInPkg(ctx: AvoidContext, pkgId: string, sh: AvoidShape): boolean {
    let pid: string | null = sh.kind === "node" ? (ctx.classifierById.get(sh.id)?.packageId ?? null) : (ctx.parentOf.get(sh.id) ?? null);
    let guard = 0;
    while (pid !== null && guard++ < 100) {
        if (pid === pkgId) {
            return true;
        }
        pid = ctx.parentOf.get(pid) ?? null;
    }
    return false;
}

/** Conflict predicate (§17.2): containment pairs are exempt; every other pair conflicts when gap < 8px. */
function shapesConflict(ctx: AvoidContext, a: AvoidShape, b: AvoidShape): boolean {
    if (a.kind === "pkg" && shapeIsInPkg(ctx, a.id, b)) {
        return false;
    }
    if (b.kind === "pkg" && shapeIsInPkg(ctx, b.id, a)) {
        return false;
    }
    return rectsConflict(a, b);
}

/** First conflicting pair in shape order: outer i ascending, inner j = i+1 ascending. */
function firstConflict(ctx: AvoidContext, shapes: AvoidShape[]): [AvoidShape, AvoidShape] | null {
    for (let i = 0; i < shapes.length; i += 1) {
        for (let j = i + 1; j < shapes.length; j += 1) {
            if (shapesConflict(ctx, shapes[i], shapes[j])) {
                return [shapes[i], shapes[j]];
            }
        }
    }
    return null;
}

/**
 * All conflicting shape-key pairs of the model's current layout ([] = legal), ordered by shape
 * order (classifiers in model order, then packages in pkgOrder) and (i < j).
 */
export function layoutConflicts(model: Model, lang: ExportLang = "zh"): Array<[string, string]> {
    const ctx = buildContext(model);
    const shapes = shapesFromLayout(model, computeClassLayout(model, lang));
    const out: Array<[string, string]> = [];
    for (let i = 0; i < shapes.length; i += 1) {
        for (let j = i + 1; j < shapes.length; j += 1) {
            if (shapesConflict(ctx, shapes[i], shapes[j])) {
                out.push([shapes[i].key, shapes[j].key]);
            }
        }
    }
    return out;
}

function kindOfKey(key: string): AvoidShapeKind {
    return key.slice(0, key.indexOf(":")) === "pkg" ? "pkg" : "node";
}

function idOfKey(key: string): string {
    return key.slice(key.indexOf(":") + 1);
}

function hasOwn(record: Record<string, unknown> | undefined, id: string): boolean {
    return record !== undefined && Object.prototype.hasOwnProperty.call(record, id);
}

function isManualNode(model: Model, id: string): boolean {
    return hasOwn(model.layout?.classifiers as Record<string, unknown> | undefined, id);
}

function isManualPkg(model: Model, id: string): boolean {
    return hasOwn(model.layout?.packages as Record<string, unknown> | undefined, id);
}

/**
 * Unit (§17.3): the smallest entity that moves / yields together. Returns the key of the unit head.
 * Manual node → itself; manual package → its whole subtree; automatic root package → the package;
 * automatic node / child package inside a package → the enclosing unit (walk up to the manual
 * package or the automatic root package); unassigned automatic node → itself.
 */
function unitKeyFor(ctx: AvoidContext, work: Model, kind: AvoidShapeKind, id: string): string {
    if (kind === "node") {
        if (isManualNode(work, id)) {
            return `node:${id}`;
        }
        const classifier = ctx.classifierById.get(id);
        if (!classifier || classifier.packageId === null) {
            return `node:${id}`;
        }
        let pid: string | null = classifier.packageId;
        let guard = 0;
        while (pid !== null && guard++ < 100) {
            const pkgNode = ctx.pkgById.get(pid);
            if (!pkgNode) {
                break;
            }
            if (isManualPkg(work, pkgNode.id) || pkgNode.parentId === null) {
                return `pkg:${pkgNode.id}`;
            }
            pid = pkgNode.parentId;
        }
        return `node:${id}`;
    }
    if (isManualPkg(work, id)) {
        return `pkg:${id}`;
    }
    const pkgNode = ctx.pkgById.get(id);
    if (!pkgNode || pkgNode.parentId === null) {
        return `pkg:${id}`;
    }
    let pid: string | null = pkgNode.parentId;
    let guard = 0;
    while (pid !== null && guard++ < 100) {
        const parent = ctx.pkgById.get(pid);
        if (!parent) {
            break;
        }
        if (isManualPkg(work, parent.id) || parent.parentId === null) {
            return `pkg:${parent.id}`;
        }
        pid = parent.parentId;
    }
    return `pkg:${id}`;
}

function unitIsManual(work: Model, unitKey: string): boolean {
    const id = idOfKey(unitKey);
    return kindOfKey(unitKey) === "node" ? isManualNode(work, id) : isManualPkg(work, id);
}

function unitRank(unitKey: string, shapes: AvoidShape[]): number {
    const shape = shapes.find((s) => s.key === unitKey);
    return shape ? shape.rank : 0;
}

function clampCoord(value: number): number {
    return Math.max(LAYOUT_COORD_MIN, Math.min(LAYOUT_COORD_MAX, Math.round(value)));
}

/** v1.11 §17.7 (task #102): nested package-move candidate validation via a throw-away layout probe. */
interface MoverProbe {
    /** Ancestor package ids of the dragged package (parent → … → root). */
    ancestors: string[];
    /** Drag-start override position (parent-relative) — the fallback spot when no ring candidate clears the ancestors. */
    start: { x: number; y: number } | null;
    lang: ExportLang;
}

/**
 * v1.11 §17.4 #2 / §17.7 (task #102): whether placing `moverId` at `candidate` keeps every ancestor
 * package frame ≥ AVOID_GAP from every shape outside that ancestor's subtree. Runs a throw-away
 * `computeClassLayout` on a copy of `work` (never mutates `work`); the normal containment-exempt
 * conflict predicate decides which probe shapes sit outside the ancestor (own descendants and
 * ancestors are exempt automatically). Only used for the dragged package of a package MOVE commit.
 */
function ancestorFramesClear(work: Model, ctx: AvoidContext, moverId: string, candidate: PackageLayoutOverride, ancestors: string[], lang: ExportLang): boolean {
    const probe: Model = {
        ...work,
        layout: {
            ...(work.layout ?? {}),
            packages: { ...(work.layout?.packages ?? {}), [moverId]: candidate }
        }
    };
    const lay = computeClassLayout(probe, lang);
    const shapes = shapesFromLayout(probe, lay);
    for (const ancId of ancestors) {
        const box = lay.pkgBoxes[ancId];
        if (!box) {
            continue;
        }
        const anc: AvoidShape = { key: `pkg:${ancId}`, kind: "pkg", id: ancId, x: box.x, y: box.y, w: box.w, h: box.h, rank: 0 };
        for (const other of shapes) {
            if (other.key === anc.key) {
                continue;
            }
            if (shapesConflict(ctx, anc, other)) {
                return false;
            }
        }
    }
    return true;
}

/**
 * Nearest free spot for one yielding shape and write it back as a manual override (§17.7).
 * Origin = the shape's current page position translated into override space (relative to its
 * parent package frame, or world coordinates for root-level shapes). Obstacles = every other shape
 * except the mover, its ancestor packages (their frame grows with content) and — for a package —
 * its own descendants (the subtree travels with it). Candidates step on the 8px grid ring by ring;
 * a candidate fits when it respects the package inner padding (16 / 34) and keeps ≥ 8px gap to every
 * obstacle. When all 320 rings fail: right of every obstacle + 16px, same y (clamped to min y).
 * v1.11 §17.7 (task #102): with a `probe` (nested package MOVE), a candidate must additionally
 * pass `ancestorFramesClear`; if no ring candidate does, the drag-start position is tried before
 * the right-of-obstacles fallback.
 */
function placeMoverAvoid(work: Model, ctx: AvoidContext, shape: AvoidShape, layout: ClassLayout, probe: MoverProbe | null): void {
    const isNode = shape.kind === "node";
    const classifier = isNode ? ctx.classifierById.get(shape.id) : undefined;
    const pkgNode = isNode ? undefined : ctx.pkgById.get(shape.id);
    const parentId: string | null = isNode ? (classifier?.packageId ?? null) : (pkgNode?.parentId ?? null);
    const parentBox = parentId !== null ? layout.pkgBoxes[parentId] : undefined;
    const shift = layout.shift ?? { x: 0, y: 0 };
    const originX = parentBox ? parentBox.x : shift.x;
    const originY = parentBox ? parentBox.y : shift.y;
    const curX = Math.round(shape.x - originX);
    const curY = Math.round(shape.y - originY);
    const { w, h } = shape;

    const exclude = new Set<string>([shape.key]);
    {
        let pk = parentId !== null ? ctx.pkgById.get(parentId) : undefined;
        let guard = 0;
        while (pk && guard++ < 100) {
            exclude.add(`pkg:${pk.id}`);
            pk = pk.parentId !== null ? ctx.pkgById.get(pk.parentId) : undefined;
        }
    }
    if (!isNode) {
        const dead = packageDescendants(work, shape.id);
        for (const id of dead) {
            exclude.add(`pkg:${id}`);
        }
        for (const other of work.classifiers) {
            if (other.packageId !== null && dead.has(other.packageId)) {
                exclude.add(`node:${other.id}`);
            }
        }
    }
    const obstacles: Array<{ x: number; y: number; w: number; h: number }> = [];
    for (const other of shapesFromLayout(work, layout)) {
        if (exclude.has(other.key)) {
            continue;
        }
        obstacles.push({ x: other.x - originX, y: other.y - originY, w: other.w, h: other.h });
    }
    const padTop = CLASS_GEOM.PKG_TAB_H + CLASS_GEOM.PKG_PAD_TOP;
    const minRelX = parentBox ? CLASS_GEOM.PKG_PAD : LAYOUT_COORD_MIN;
    const minRelY = parentBox ? padTop : LAYOUT_COORD_MIN;
    const prevPkg = !isNode ? work.layout?.packages?.[shape.id] : undefined;
    const candidateOverride = (cx: number, cy: number): PackageLayoutOverride => {
        const next: PackageLayoutOverride = { x: clampCoord(cx), y: clampCoord(cy) };
        if (typeof prevPkg?.w === "number") {
            next.w = prevPkg.w;
        }
        if (typeof prevPkg?.h === "number") {
            next.h = prevPkg.h;
        }
        return next;
    };
    const ancestorProbe = !isNode && probe !== null && probe.ancestors.length > 0;
    // v1.11 §17.7 (task #102): cheap lower-bound pre-filter before the layout probe. A nested mover at
    // candidate (cx, cy) makes its ancestor at chain depth d (1 = parent) cover at least
    // [ancestor.x/y (pinned) … cx + w + PKG_PAD·d] × [ … cy + h + PKG_PAD·d]. When that lower-bound
    // frame already conflicts with a shape outside the ancestor's subtree, the probe would reject too.
    let ancestorBounds: Array<{ relX: number; relY: number; depth: number; blockers: Array<{ x: number; y: number; w: number; h: number }> }> | null = null;
    if (ancestorProbe) {
        const allShapes = shapesFromLayout(work, layout);
        ancestorBounds = probe!.ancestors.map((ancId, index) => {
            const ab = layout.pkgBoxes[ancId];
            const blockers: Array<{ x: number; y: number; w: number; h: number }> = [];
            for (const other of allShapes) {
                if (exclude.has(other.key)) {
                    continue; // mover, its ancestors and its own descendants
                }
                if (other.key === `pkg:${ancId}` || shapeIsInPkg(ctx, ancId, other)) {
                    continue; // the ancestor itself / shapes inside its subtree
                }
                blockers.push({ x: other.x - originX, y: other.y - originY, w: other.w, h: other.h });
            }
            return {
                relX: ab ? Math.round(ab.x - originX) : 0,
                relY: ab ? Math.round(ab.y - originY) : 0,
                depth: index + 1,
                blockers
            };
        });
    }
    const ancestorBoundClear = (cx: number, cy: number): boolean => {
        if (!ancestorBounds) {
            return true;
        }
        for (const bound of ancestorBounds) {
            const right = cx + w + CLASS_GEOM.PKG_PAD * bound.depth;
            const bottom = cy + h + CLASS_GEOM.PKG_PAD * bound.depth;
            const box = { x: bound.relX, y: bound.relY, w: right - bound.relX, h: bottom - bound.relY };
            for (const blocker of bound.blockers) {
                if (rectsConflict(box, blocker)) {
                    return false;
                }
            }
        }
        return true;
    };
    const acceptable = (cx: number, cy: number): boolean => {
        if (cx < minRelX || cy < minRelY) {
            return false;
        }
        const candidate = { x: cx, y: cy, w, h };
        for (const obstacle of obstacles) {
            if (rectsConflict(candidate, obstacle)) {
                return false;
            }
        }
        if (ancestorProbe) {
            if (!ancestorBoundClear(cx, cy)) {
                return false;
            }
            return ancestorFramesClear(work, ctx, shape.id, candidateOverride(cx, cy), probe!.ancestors, probe!.lang);
        }
        return true;
    };

    let res: { x: number; y: number } | null = null;
    if (acceptable(curX, curY)) {
        res = { x: curX, y: curY };
    }
    for (let k = 1; k <= AVOID_RINGS && !res; k += 1) {
        for (const [dx, dy] of ringOffsets(k)) {
            const cx = curX + dx * AVOID_STEP;
            const cy = curY + dy * AVOID_STEP;
            if (acceptable(cx, cy)) {
                res = { x: cx, y: cy };
                break;
            }
        }
    }
    if (!res && ancestorProbe && probe!.start) {
        // v1.11 §17.7 fallback (task #102): the drag-start position reproduces the legal snapshot
        // layout; it is accepted only when it still passes both checks.
        const { x: sx, y: sy } = probe!.start;
        if (acceptable(sx, sy)) {
            res = { x: sx, y: sy };
        }
    }
    if (!res) {
        let mr = minRelX;
        for (const obstacle of obstacles) {
            mr = Math.max(mr, obstacle.x + obstacle.w + AVOID_GAP);
        }
        res = { x: mr + AVOID_GAP, y: Math.max(minRelY, curY) };
    }

    const x = clampCoord(res.x);
    const y = clampCoord(res.y);
    if (isNode) {
        const prev = work.layout?.classifiers?.[shape.id];
        const next: ClassifierLayoutOverride = { x, y };
        if (typeof prev?.w === "number") {
            next.w = prev.w;
        }
        if (typeof prev?.h === "number") {
            next.h = prev.h;
        }
        work.layout = { ...(work.layout ?? {}), classifiers: { ...(work.layout?.classifiers ?? {}), [shape.id]: next } };
    } else {
        const prev = work.layout?.packages?.[shape.id];
        const next: PackageLayoutOverride = { x, y };
        if (typeof prev?.w === "number") {
            next.w = prev.w;
        }
        if (typeof prev?.h === "number") {
            next.h = prev.h;
        }
        work.layout = { ...(work.layout ?? {}), packages: { ...(work.layout?.packages ?? {}), [shape.id]: next } };
    }
}

/**
 * Legalises a model at the commit layer (§17.3 / §17.7): loops "lay out the current model → first
 * conflict in shape order → pick the yielding unit → move it to the nearest free spot and write the
 * override" until the layout is legal or the step cap is hit. Pure: the input model is never mutated;
 * the returned `classifiers` / `packages` records are the overrides the caller writes back via the
 * existing `setClassifierLayoutOverride` / `setPackageLayoutOverride` inside one store update.
 *
 * @param active shape keys (`node:<id>` / `pkg:<id>`) of the object the commit acted on (drag,
 *               resize, create, content edit); pass `null` when loading / opening a project.
 * @param opts   `push: true` for a resize commit (active shapes + ancestor packages + the active
 *               package's subtree stay put; pressed shapes yield); `maxMoves` overrides the 80-step
 *               cap (tests only).
 */
export function legalizeModel(
    model: Model,
    lang: ExportLang = "zh",
    active: readonly string[] | ReadonlySet<string> | null = null,
    opts: LegalizeOptions = {}
): LegalizeResult {
    const maxMoves = opts.maxMoves ?? AVOID_MAX_MOVES;
    const ctx = buildContext(model);
    const activeList = active ? Array.from(active) : [];
    const activeUnits = new Set(activeList.map((key) => unitKeyFor(ctx, model, kindOfKey(key), idOfKey(key))));
    // v1.11 §17.4 #2 amendment (task #102): when the active object is a package, its whole subtree
    // travels with it. Pinned neighbours are ordinary manual overrides, so a manual node / manual
    // child package inside the dragged package would otherwise be a manual unit of its own and could
    // lose the "active yields" comparison to a pinned neighbour. Map every unit that lies inside an
    // active package subtree onto that active package's unit before choosing the yielding side
    // (default mode only — push mode keeps its own keep-set below).
    const activePkgSubtrees: Array<{ head: string; members: Set<string> }> = [];
    for (const unitKey of activeUnits) {
        if (kindOfKey(unitKey) !== "pkg") {
            continue;
        }
        const members = packageDescendants(model, idOfKey(unitKey));
        members.add(idOfKey(unitKey));
        activePkgSubtrees.push({ head: unitKey, members });
    }
    // v1.11 §17.4 #2 (task #102): package MOVE commit only (`opts.movePkg`). The dragged package's
    // ancestor packages map onto its active unit too — a conflict caused by a grown ancestor frame
    // then makes the dragged package yield instead of the pinned neighbour.
    const movePkgId = opts.movePkg ?? null;
    const moveHead = movePkgId !== null && activeUnits.has(`pkg:${movePkgId}`) ? `pkg:${movePkgId}` : null;
    const activeAncestorHeads = new Map<string, string>();
    let moveProbe: MoverProbe | null = null;
    if (movePkgId !== null && ctx.pkgById.has(movePkgId)) {
        const ancestors: string[] = [];
        let pid = ctx.parentOf.get(movePkgId) ?? null;
        let guard = 0;
        while (pid !== null && guard++ < 100) {
            ancestors.push(pid);
            if (moveHead !== null) {
                activeAncestorHeads.set(`pkg:${pid}`, moveHead);
            }
            pid = ctx.parentOf.get(pid) ?? null;
        }
        moveProbe = { ancestors, start: opts.movePkgStart ?? null, lang };
    }
    /** The active package unit whose subtree contains `unitKey` (or, for a package move, whose chain it is an ancestor of); the unit itself when none does. */
    const activeOwner = (unitKey: string): string => {
        if (activePkgSubtrees.length === 0) {
            return unitKey;
        }
        let pid: string | null = kindOfKey(unitKey) === "pkg" ? idOfKey(unitKey) : (ctx.classifierById.get(idOfKey(unitKey))?.packageId ?? null);
        let guard = 0;
        while (pid !== null && guard++ < 100) {
            const hit = activePkgSubtrees.find((sub) => sub.members.has(pid as string));
            if (hit) {
                return hit.head;
            }
            pid = ctx.parentOf.get(pid) ?? null;
        }
        return activeAncestorHeads.get(unitKey) ?? unitKey;
    };
    const work: Model = model.layout ? { ...model, layout: { ...model.layout } } : { ...model };
    // Push mode (resize commit): the active shapes, their ancestor packages and — when the active
    // shape is a package — its whole subtree stay put; pressed shapes yield.
    let keepShapes: Set<string> | null = null;
    if (opts.push) {
        keepShapes = new Set<string>();
        const keep = keepShapes;
        const addAncestors = (pid: string | null): void => {
            let current = pid;
            let guard = 0;
            while (current !== null && guard++ < 100) {
                keep.add(`pkg:${current}`);
                current = ctx.parentOf.get(current) ?? null;
            }
        };
        for (const key of activeList) {
            keep.add(key);
            const kind = kindOfKey(key);
            const id = idOfKey(key);
            if (kind === "node") {
                addAncestors(ctx.classifierById.get(id)?.packageId ?? null);
            } else {
                const pkgNode = ctx.pkgById.get(id);
                if (pkgNode) {
                    addAncestors(pkgNode.parentId);
                    const dead = packageDescendants(work, id);
                    for (const desc of dead) {
                        keep.add(`pkg:${desc}`);
                    }
                    for (const other of work.classifiers) {
                        if (other.packageId !== null && dead.has(other.packageId)) {
                            keep.add(`node:${other.id}`);
                        }
                    }
                }
            }
        }
    }
    const moved: string[] = [];
    const movedNodes = new Set<string>();
    const movedPkgs = new Set<string>();
    let steps = 0;
    let stop: LegalizeStop = "clear";

    for (;;) {
        const layout = computeClassLayout(work, lang);
        const shapes = shapesFromLayout(work, layout);
        const pair = firstConflict(ctx, shapes);
        if (!pair) {
            stop = "clear";
            break;
        }
        if (steps >= maxMoves) {
            stop = "limit";
            break;
        }
        let moverShape: AvoidShape | null = null;

        if (keepShapes && keepShapes.size > 0) {
            const ka = keepShapes.has(pair[0].key);
            const kb = keepShapes.has(pair[1].key);
            if (ka !== kb) {
                const other = ka ? pair[1] : pair[0];
                const otherUnit = unitKeyFor(ctx, work, other.kind, other.id);
                // An independent unit (another package) yields as a whole; an automatic sibling inside
                // a kept package is pinned in place as a manual shape and yields by itself.
                moverShape = !keepShapes.has(otherUnit) ? (shapes.find((s) => s.key === otherUnit) ?? other) : other;
            }
        }
        if (!moverShape) {
            const ua = unitKeyFor(ctx, work, pair[0].kind, pair[0].id);
            const ub = unitKeyFor(ctx, work, pair[1].kind, pair[1].id);
            if (ua === ub) {
                stop = "same-unit";
                break;
            }
            const mkA = unitIsManual(work, ua);
            const mkB = unitIsManual(work, ub);
            // Both sides owned by the same active package (e.g. a manual node vs an automatic sibling
            // inside the dragged package) → keep the original units and the existing rules.
            const ma = activeOwner(ua);
            const mb = activeOwner(ub);
            const uaCmp = ma === mb ? ua : ma;
            const ubCmp = ma === mb ? ub : mb;
            let moverUnit: string;
            if (mkA !== mkB) {
                moverUnit = mkA ? ua : ub;
            } else if (activeUnits.has(uaCmp) !== activeUnits.has(ubCmp)) {
                moverUnit = activeUnits.has(uaCmp) ? uaCmp : ubCmp;
            } else {
                moverUnit = unitRank(uaCmp, shapes) > unitRank(ubCmp, shapes) ? uaCmp : ubCmp;
            }
            // r2 yielding-unit validation: the chosen unit must not "yield without yielding".
            let side = moverUnit === uaCmp ? 0 : 1;
            const unitShape = (unitKey: string): AvoidShape | null => shapes.find((s) => s.key === unitKey) ?? null;
            let ms = unitShape(moverUnit);
            // (a) a package unit that contains the other conflicting shape would translate both
            // together (relative position unchanged) → pick the other side's unit instead.
            if (ms && ms.kind === "pkg" && shapeIsInPkg(ctx, ms.id, pair[1 - side])) {
                side = 1 - side;
                moverUnit = side === 0 ? ua : ub;
                ms = unitShape(moverUnit);
            }
            // (b) push mode: a kept shape cannot yield → pick the other side's unit; if both sides
            // are kept, stop (0 moves, no infinite loop).
            if (ms && keepShapes && keepShapes.size > 0 && keepShapes.has(moverUnit)) {
                const otherUnit = side === 0 ? ub : ua;
                if (keepShapes.has(otherUnit)) {
                    ms = null;
                } else {
                    side = 1 - side;
                    moverUnit = otherUnit;
                    ms = unitShape(moverUnit);
                }
            }
            moverShape = ms;
            if (!moverShape) {
                stop = "no-mover";
                break;
            }
        }

        const probeForMover = moveProbe !== null && moverShape.kind === "pkg" && moverShape.id === movePkgId ? moveProbe : null;
        const beforeMove = probeForMover !== null ? work.layout?.packages?.[moverShape.id] : undefined;
        placeMoverAvoid(work, ctx, moverShape, layout, probeForMover);
        if (probeForMover !== null && beforeMove) {
            const afterMove = work.layout?.packages?.[moverShape.id];
            // v1.11 §17.7 (task #102): anti-loop guard — the dragged package was placed back on its
            // current override (pathological data where neither a ring spot nor the start is legal).
            if (afterMove && afterMove.x === beforeMove.x && afterMove.y === beforeMove.y) {
                stop = "no-progress";
                break;
            }
        }
        moved.push(moverShape.key);
        if (moverShape.kind === "node") {
            movedNodes.add(moverShape.id);
        } else {
            movedPkgs.add(moverShape.id);
        }
        steps += 1;
    }

    const classifiers: Record<string, ClassifierLayoutOverride> = {};
    for (const id of movedNodes) {
        const rec = work.layout?.classifiers?.[id];
        if (rec) {
            classifiers[id] = { ...rec };
        }
    }
    const packages: Record<string, PackageLayoutOverride> = {};
    for (const id of movedPkgs) {
        const rec = work.layout?.packages?.[id];
        if (rec) {
            packages[id] = { ...rec };
        }
    }
    return { count: moved.length, moved, classifiers, packages, stop };
}
