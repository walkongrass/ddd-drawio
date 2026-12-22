/**
 * 0.10.0 §23.2.3–§23.2.5 group-move kernel (task #126 D1; AC-345 / 346 / 348–353).
 *
 * Pure model-layer helpers (no Svelte / DOM / store). A drag-start snapshot freezes every shape's
 * page box + override frame (`snapshotClassGroupMove` / `snapshotUcGroupMove`); `apply*GroupMove`
 * writes the whole group at a target delta into a model draft (pins for every automatic shape
 * outside the group, moved overrides, membership by centre-hit on the frozen snapshot) and
 * `commit*GroupMove` resolves the overlap avoidance:
 *   - trial at the target delta → if the WHOLE diagram has any conflicting pair (`layoutConflicts`
 *     / `useCaseLayoutConflicts`, not limited to pairs touching the dragged items) the group yields
 *     as one rigid unit on the 8px Chebyshev rings (ring order euclid² → dy → dx, rings 1..40);
 *     every candidate must make the whole diagram conflict-free; shapes outside the group stay put;
 *   - no candidate within 40 rings → restore the drag-start layout & memberships, `ok: false`
 *     (caller toasts `toastGroupMoveFailed`);
 *   - success → the draft holds the final overrides (one store.update), `movedKeys` lists the moved
 *     items (`pkg:` / `node:` / `note:` / `actor:` / `usecase:` / `boundary:`) for the toast suffix.
 * The commit layer never adds fields: schema 4, existing layout override shapes only.
 */

import { LAYOUT_COORD_MAX, LAYOUT_COORD_MIN } from "@/model/uml/normalize";
import {
    findClassifier,
    findPackage,
    moveClassifier,
    setClassifierLayoutOverride,
    setNoteLayoutOverride,
    setPackageLayoutOverride
} from "@/model/uml/operations";
import type {
    Model,
    ModelLayout,
    UseCaseBoundaryLayoutOverride,
    UseCaseDiagram,
    UseCaseLayout
} from "@/model/uml/types";
import {
    setUseCaseBoundaryLayoutOverride,
    setUseCaseLayoutOverride
} from "@/model/uml/useCaseOperations";
import { layoutConflicts } from "./avoidance";
import { useCaseLayoutConflicts } from "./useCaseAvoidance";
import { CLASS_GEOM, computeClassLayout, type Box, type ClassLayout } from "./classLayout";
import { innermostPackageAt, ringOffsets } from "./placement";
import { computeUseCaseLayout, type UseCaseLayoutInfo } from "./useCaseLayout";
import type { ExportLang } from "./umlLabels";

/** Grid step of the group-yield ring search (px). */
export const GROUP_MOVE_STEP = 8;
/** Maximum number of Chebyshev rings searched for a conflict-free group spot (§23.2.5). */
export const GROUP_MOVE_RINGS = 40;

export type ClassGroupItem = { type: "package" | "classifier" | "note"; id: string };
export type UcGroupItem = { type: "actor" | "usecase" | "boundary"; id: string };

export interface GroupMoveOutcome {
    /** False when no candidate within 40 rings clears the diagram — the draft is back at the drag-start state. */
    ok: boolean;
    /** True when the group was shifted to a neighbouring ring spot (avoidance suffix). */
    avoided: boolean;
    /** Ring index of the accepted spot (0 = target delta was already conflict-free). */
    ring: number;
    /** Moved item keys in move order (`pkg:id` / `node:id` / `note:id` / `actor:id` / `usecase:id` / `boundary:id`). */
    movedKeys: string[];
}

// ---- Shared helpers ----

function cloneValue<T>(value: T): T {
    return value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);
}

function clampAbs(value: number): number {
    return Math.max(LAYOUT_COORD_MIN, Math.min(LAYOUT_COORD_MAX, Math.round(value)));
}

function isFiniteNumber(value: unknown): value is number {
    return typeof value === "number" && Number.isFinite(value);
}

function pkgChainHas(model: Model, set: ReadonlySet<string>, pid: string | null): boolean {
    let cur: string | null = pid;
    let guard = 0;
    while (cur !== null && guard++ < 200) {
        if (set.has(cur)) {
            return true;
        }
        cur = findPackage(model, cur)?.parentId ?? null;
    }
    return false;
}

function keepSize<T extends { w?: number; h?: number }>(ov: T | undefined): { w?: number; h?: number } {
    const out: { w?: number; h?: number } = {};
    if (ov && isFiniteNumber(ov.w)) {
        out.w = Math.round(ov.w);
    }
    if (ov && isFiniteNumber(ov.h)) {
        out.h = Math.round(ov.h);
    }
    return out;
}

// ============================================================================
// Class diagram group move (§23.2.3)
// ============================================================================

export interface ClassGroupStart {
    shift: { x: number; y: number };
    /** Deep copy of the drag-start model.layout (or null). */
    layout: ModelLayout | null;
    /** Drag-start package frames in page coordinates. */
    pkgBoxes: Record<string, Box>;
    /** Drag-start classifier boxes in page coordinates. */
    boxes: Record<string, Box>;
    /** Drag-start note label boxes in page coordinates. */
    noteBoxes: Record<string, Box>;
    /** Drag-start package ownership of every classifier. */
    classifierPkg: Record<string, string | null>;
}

/** Captures the drag-start snapshot used by every preview / candidate of one group drag. */
export function snapshotClassGroupMove(model: Model, layout: ClassLayout): ClassGroupStart {
    const classifierPkg: Record<string, string | null> = {};
    for (const classifier of model.classifiers) {
        classifierPkg[classifier.id] = classifier.packageId ?? null;
    }
    return {
        shift: { x: layout.shift.x, y: layout.shift.y },
        layout: model.layout ? cloneValue(model.layout) : null,
        pkgBoxes: cloneValue(layout.pkgBoxes),
        boxes: cloneValue(layout.boxes),
        noteBoxes: cloneValue(layout.noteBoxes),
        classifierPkg
    };
}

/** Restores the draft's layout + memberships to the drag-start snapshot. */
export function restoreClassGroupStart(model: Model, start: ClassGroupStart): void {
    if (start.layout) {
        model.layout = cloneValue(start.layout);
    } else {
        delete model.layout;
    }
    for (const classifier of model.classifiers) {
        if (start.classifierPkg[classifier.id] !== undefined) {
            classifier.packageId = start.classifierPkg[classifier.id];
        }
    }
}

/** Unassigned association classes anchored below their relation (§10.8): follow the relation, never pinned. */
function anchoredClassifierIds(model: Model): Set<string> {
    const byId = new Map(model.classifiers.map((classifier) => [classifier.id, classifier]));
    const anchored = new Set<string>();
    for (const relation of model.relations) {
        const id = relation.associationClassId;
        if (id === undefined || id === null || id === "") {
            continue;
        }
        const classifier = byId.get(id);
        if (!classifier || classifier.packageId !== null || model.layout?.classifiers?.[id] !== undefined) {
            continue;
        }
        anchored.add(id);
    }
    return anchored;
}

function isManualPackage(model: Model, id: string): boolean {
    const ov = model.layout?.packages?.[id];
    return !!ov && isFiniteNumber(ov.x) && isFiniteNumber(ov.y);
}

/**
 * Writes the class group at `delta` (world px, rounded) into `model` (mutated):
 * restores the drag-start snapshot first, then pins every automatic shape outside the group,
 * applies the moved packages / classifiers / notes and the centre-hit membership changes.
 * Returns the moved item keys in move order. The caller checks `layoutConflicts`.
 */
export function applyClassGroupMove(
    model: Model,
    start: ClassGroupStart,
    items: readonly ClassGroupItem[],
    delta: { dx: number; dy: number }
): string[] {
    restoreClassGroupStart(model, start);
    const sh = start.shift;
    const dxw = Math.round(delta.dx);
    const dyw = Math.round(delta.dy);
    const movedPkgIds = new Set(items.filter((it) => it.type === "package").map((it) => it.id));
    const movedNodeIds = new Set(items.filter((it) => it.type === "classifier").map((it) => it.id));
    const movedNoteIds = new Set(items.filter((it) => it.type === "note").map((it) => it.id));
    const anchored = anchoredClassifierIds(model);

    // 1) Pins: every automatic package / classifier outside the group keeps its drag-start spot.
    for (const p of model.packages) {
        if (movedPkgIds.has(p.id) || isManualPackage(model, p.id)) {
            continue;
        }
        if (p.parentId !== null && pkgChainHas(model, movedPkgIds, p.parentId)) {
            continue; // inside a moved package's subtree → moves along naturally
        }
        const box = start.pkgBoxes[p.id];
        if (!box) {
            continue;
        }
        const size = keepSize(start.layout?.packages?.[p.id]);
        if (p.parentId === null) {
            setPackageLayoutOverride(model, p.id, { x: Math.round(box.x - sh.x), y: Math.round(box.y - sh.y), ...size });
        } else {
            const parentBox = start.pkgBoxes[p.parentId];
            if (!parentBox) {
                continue;
            }
            setPackageLayoutOverride(model, p.id, { x: Math.round(box.x - parentBox.x), y: Math.round(box.y - parentBox.y), ...size });
        }
    }
    for (const c of model.classifiers) {
        if (movedNodeIds.has(c.id) || anchored.has(c.id) || model.layout?.classifiers?.[c.id] !== undefined) {
            continue;
        }
        if (c.packageId !== null && pkgChainHas(model, movedPkgIds, c.packageId)) {
            continue; // member of a moved package → moves along naturally
        }
        const box = start.boxes[c.id];
        if (!box) {
            continue;
        }
        const parentBox = c.packageId !== null ? start.pkgBoxes[c.packageId] : undefined;
        if (parentBox) {
            setClassifierLayoutOverride(model, c.id, { x: Math.round(box.x - parentBox.x), y: Math.round(box.y - parentBox.y) });
        } else {
            setClassifierLayoutOverride(model, c.id, { x: Math.round(box.x - sh.x), y: Math.round(box.y - sh.y) });
        }
    }

    const movedKeys: string[] = [];

    // 2) Moved packages: the top-most moved packages get their manual override (+delta); nested
    //    packages whose ancestor is also moved follow the ancestor (relative coordinates unchanged).
    for (const pid of movedPkgIds) {
        const pkg = findPackage(model, pid);
        if (!pkg || (pkg.parentId !== null && pkgChainHas(model, movedPkgIds, pkg.parentId))) {
            continue;
        }
        const box = start.pkgBoxes[pid];
        if (!box) {
            continue;
        }
        const size = keepSize(start.layout?.packages?.[pid]);
        if (pkg.parentId === null) {
            setPackageLayoutOverride(model, pid, { x: clampAbs(box.x - sh.x + dxw), y: clampAbs(box.y - sh.y + dyw), ...size });
        } else {
            const parentBox = start.pkgBoxes[pkg.parentId];
            if (!parentBox) {
                continue;
            }
            const minX = CLASS_GEOM.PKG_PAD;
            const minY = CLASS_GEOM.PKG_TAB_H + CLASS_GEOM.PKG_PAD_TOP;
            const relX = Math.round(box.x - parentBox.x) + dxw;
            const relY = Math.round(box.y - parentBox.y) + dyw;
            setPackageLayoutOverride(model, pid, {
                x: Math.max(minX, Math.min(LAYOUT_COORD_MAX, relX)),
                y: Math.max(minY, Math.min(LAYOUT_COORD_MAX, relY)),
                ...size
            });
        }
        movedKeys.push(`pkg:${pid}`);
    }

    // 3) Moved classifiers: the centre of the new box hits the drag-start frozen package frames →
    //    membership change (into a package / out to unassigned); members of a moved package move
    //    with it once (no duplicate displacement).
    const padTop = CLASS_GEOM.PKG_TAB_H + CLASS_GEOM.PKG_PAD_TOP;
    for (const nid of movedNodeIds) {
        const classifier = findClassifier(model, nid);
        if (!classifier) {
            continue;
        }
        const startPkg = start.classifierPkg[nid] ?? null;
        if (startPkg !== null && pkgChainHas(model, movedPkgIds, startPkg)) {
            continue;
        }
        const box = start.boxes[nid];
        if (!box) {
            continue;
        }
        const center = { x: box.x + box.w / 2 + dxw, y: box.y + box.h / 2 + dyw };
        const target = innermostPackageAt(model, start.pkgBoxes, center);
        if (target !== null) {
            const parentBox = start.pkgBoxes[target];
            if (parentBox) {
                const relX = Math.round(box.x - parentBox.x) + dxw;
                const relY = Math.round(box.y - parentBox.y) + dyw;
                moveClassifier(model, nid, target);
                setClassifierLayoutOverride(model, nid, {
                    x: Math.max(CLASS_GEOM.PKG_PAD, Math.min(LAYOUT_COORD_MAX, relX)),
                    y: Math.max(padTop, Math.min(LAYOUT_COORD_MAX, relY))
                });
                movedKeys.push(`node:${nid}`);
                continue;
            }
        }
        moveClassifier(model, nid, null);
        setClassifierLayoutOverride(model, nid, {
            x: clampAbs(box.x - sh.x + dxw),
            y: clampAbs(box.y - sh.y + dyw)
        });
        movedKeys.push(`node:${nid}`);
    }

    // 4) Moved notes: manual world position (+delta) → becomes a manual position.
    for (const ntid of movedNoteIds) {
        const box = start.noteBoxes[ntid];
        if (!box || !model.notes?.some((note) => note.id === ntid)) {
            continue;
        }
        setNoteLayoutOverride(model, ntid, { x: clampAbs(box.x - sh.x + dxw), y: clampAbs(box.y - sh.y + dyw) });
        movedKeys.push(`note:${ntid}`);
    }

    return movedKeys;
}

/**
 * Resolves one class group drag release at `delta` into `model` (mutated, one commit):
 * trial at the target delta → whole-diagram conflict check → rigid group yield on the 8px
 * Chebyshev rings 1..40 → fail restores the drag-start snapshot.
 */
export function commitClassGroupMove(
    model: Model,
    start: ClassGroupStart,
    items: readonly ClassGroupItem[],
    delta: { dx: number; dy: number },
    lang: ExportLang = "zh"
): GroupMoveOutcome {
    const direct = applyClassGroupMove(model, start, items, delta);
    if (layoutConflicts(model, lang).length === 0) {
        return { ok: true, avoided: false, ring: 0, movedKeys: direct };
    }
    for (let k = 1; k <= GROUP_MOVE_RINGS; k += 1) {
        for (const [ox, oy] of ringOffsets(k)) {
            const keys = applyClassGroupMove(model, start, items, {
                dx: delta.dx + ox * GROUP_MOVE_STEP,
                dy: delta.dy + oy * GROUP_MOVE_STEP
            });
            if (layoutConflicts(model, lang).length === 0) {
                return { ok: true, avoided: true, ring: k, movedKeys: keys };
            }
        }
    }
    restoreClassGroupStart(model, start);
    return { ok: false, avoided: false, ring: 0, movedKeys: [] };
}

// ============================================================================
// Use case diagram group move (§23.2.4)
// ============================================================================

export interface UcGroupStart {
    shift: { x: number; y: number };
    /** Deep copy of the drag-start useCase.layout (or null). */
    layout: UseCaseLayout | null;
    /** Drag-start boundary membership of every use case. */
    boundaryId: Record<string, string | null>;
    /** Drag-start boxes in world coordinates (page − shift). */
    actors: Record<string, { x: number; y: number }>;
    useCases: Record<string, { x: number; y: number; w: number; h: number }>;
    boundaries: Record<string, { x: number; y: number; w: number; h: number }>;
    /** Drag-start boundary frames in world coordinates (centre-hit snapshot). */
    boundaryBoxes: Record<string, Box>;
    /** Which overrides existed at drag start (only automatic outside shapes are pinned). */
    startOv: {
        actors: Record<string, { x: number; y: number }>;
        useCases: Record<string, { x: number; y: number }>;
        boundaries: Record<string, UseCaseBoundaryLayoutOverride>;
    };
}

/** Captures the drag-start snapshot for one use case group drag. */
export function snapshotUcGroupMove(useCase: UseCaseDiagram, layout: UseCaseLayoutInfo): UcGroupStart {
    const sh = layout.shift;
    const actors: UcGroupStart["actors"] = {};
    const useCases: UcGroupStart["useCases"] = {};
    const boundaries: UcGroupStart["boundaries"] = {};
    const boundaryBoxes: Record<string, Box> = {};
    const boundaryId: Record<string, string | null> = {};
    for (const actor of useCase.actors) {
        const box = layout.actorBoxes[actor.id];
        if (box) {
            actors[actor.id] = { x: Math.round(box.x - sh.x), y: Math.round(box.y - sh.y) };
        }
    }
    for (const node of useCase.useCases) {
        boundaryId[node.id] = node.boundaryId ?? null;
        const box = layout.ucBoxes[node.id];
        if (box) {
            useCases[node.id] = { x: Math.round(box.x - sh.x), y: Math.round(box.y - sh.y), w: box.w, h: box.h };
        }
    }
    for (const boundary of useCase.boundaries) {
        const box = layout.boundaryBoxes[boundary.id];
        if (box) {
            boundaries[boundary.id] = { x: Math.round(box.x - sh.x), y: Math.round(box.y - sh.y), w: box.w, h: box.h };
            boundaryBoxes[boundary.id] = { x: box.x - sh.x, y: box.y - sh.y, w: box.w, h: box.h };
        }
    }
    const sl = useCase.layout ?? {};
    return {
        shift: { x: sh.x, y: sh.y },
        layout: useCase.layout ? cloneValue(useCase.layout) : null,
        boundaryId,
        actors,
        useCases,
        boundaries,
        boundaryBoxes,
        startOv: {
            actors: cloneValue(sl.actors ?? {}),
            useCases: cloneValue(sl.useCases ?? {}),
            boundaries: cloneValue(sl.boundaries ?? {})
        }
    };
}

/** Restores the use case draft's layout + boundary memberships to the drag-start snapshot. */
export function restoreUcGroupStart(model: Model, start: UcGroupStart): void {
    const useCase = model.useCase;
    if (!useCase) {
        return;
    }
    if (start.layout) {
        useCase.layout = cloneValue(start.layout);
    } else {
        delete useCase.layout;
    }
    for (const node of useCase.useCases) {
        if (start.boundaryId[node.id] !== undefined) {
            node.boundaryId = start.boundaryId[node.id];
        }
    }
}

/** First system boundary (document order) whose frozen drag-start frame contains `pt` (world coordinates). */
export function ucBoundaryAtPoint(useCase: UseCaseDiagram, boxes: Record<string, Box>, pt: { x: number; y: number }): string | null {
    for (const boundary of useCase.boundaries) {
        const box = boxes[boundary.id];
        if (!box) {
            continue;
        }
        if (pt.x >= box.x && pt.x <= box.x + box.w && pt.y >= box.y && pt.y <= box.y + box.h) {
            return boundary.id;
        }
    }
    return null;
}

/**
 * Writes the use case group at `delta` (world px, rounded) into `model` (mutated):
 * pins every automatic outside actor / use case / boundary at its drag-start spot, moves selected
 * actors / boundaries / use cases, translates the members of a moved boundary (selected or not,
 * once), and re-assigns moved use cases by centre-hit on the frozen boundary frames.
 */
export function applyUcGroupMove(
    model: Model,
    start: UcGroupStart,
    items: readonly UcGroupItem[],
    delta: { dx: number; dy: number }
): string[] {
    const useCase = model.useCase;
    if (!useCase) {
        return [];
    }
    restoreUcGroupStart(model, start);
    const dxw = Math.round(delta.dx);
    const dyw = Math.round(delta.dy);
    const movedB = new Set(items.filter((it) => it.type === "boundary").map((it) => it.id));
    const movedA = new Set(items.filter((it) => it.type === "actor").map((it) => it.id));
    const movedU = new Set(items.filter((it) => it.type === "usecase").map((it) => it.id));
    const movedKeys: string[] = [];

    for (const actor of useCase.actors) {
        const s0 = start.actors[actor.id];
        if (!s0) {
            continue;
        }
        if (movedA.has(actor.id)) {
            setUseCaseLayoutOverride(model, "actor", actor.id, s0.x + dxw, s0.y + dyw);
            movedKeys.push(`actor:${actor.id}`);
        } else if (!start.startOv.actors[actor.id]) {
            setUseCaseLayoutOverride(model, "actor", actor.id, s0.x, s0.y); // pin
        }
    }

    for (const boundary of useCase.boundaries) {
        const s0 = start.boundaries[boundary.id];
        if (!s0) {
            continue;
        }
        if (movedB.has(boundary.id)) {
            const prev = start.startOv.boundaries[boundary.id];
            const patch: { x: number; y: number; w?: number; h?: number } = { x: s0.x + dxw, y: s0.y + dyw };
            if (prev && isFiniteNumber(prev.w)) {
                patch.w = prev.w;
            }
            if (prev && isFiniteNumber(prev.h)) {
                patch.h = prev.h;
            }
            setUseCaseBoundaryLayoutOverride(model, boundary.id, patch);
            movedKeys.push(`boundary:${boundary.id}`);
        } else if (!start.startOv.boundaries[boundary.id]) {
            // Pin an automatic outside boundary at its drag-start origin; no w / h = natural size (§23.2.5).
            setUseCaseBoundaryLayoutOverride(model, boundary.id, { x: s0.x, y: s0.y });
        }
    }

    for (const node of useCase.useCases) {
        const s0 = start.useCases[node.id];
        if (!s0) {
            continue;
        }
        const inMovedBoundary = node.boundaryId !== null && node.boundaryId !== undefined && movedB.has(node.boundaryId);
        if (inMovedBoundary) {
            // Members of a moved boundary translate rigidly with it (selected or not, exactly once).
            setUseCaseLayoutOverride(model, "usecase", node.id, s0.x + dxw, s0.y + dyw);
            if (movedU.has(node.id)) {
                movedKeys.push(`usecase:${node.id}`);
            }
            continue;
        }
        if (movedU.has(node.id)) {
            setUseCaseLayoutOverride(model, "usecase", node.id, s0.x + dxw, s0.y + dyw);
            const center = { x: s0.x + dxw + s0.w / 2, y: s0.y + dyw + s0.h / 2 };
            node.boundaryId = ucBoundaryAtPoint(useCase, start.boundaryBoxes, center);
            movedKeys.push(`usecase:${node.id}`);
        } else if (!start.startOv.useCases[node.id]) {
            setUseCaseLayoutOverride(model, "usecase", node.id, s0.x, s0.y); // pin
        }
    }

    return movedKeys;
}

/** Resolves one use case group drag release at `delta` into `model` (mutated, one commit). */
export function commitUcGroupMove(
    model: Model,
    start: UcGroupStart,
    items: readonly UcGroupItem[],
    delta: { dx: number; dy: number }
): GroupMoveOutcome {
    if (!model.useCase) {
        return { ok: false, avoided: false, ring: 0, movedKeys: [] };
    }
    const direct = applyUcGroupMove(model, start, items, delta);
    if (useCaseLayoutConflicts(model.useCase).length === 0) {
        return { ok: true, avoided: false, ring: 0, movedKeys: direct };
    }
    for (let k = 1; k <= GROUP_MOVE_RINGS; k += 1) {
        for (const [ox, oy] of ringOffsets(k)) {
            const keys = applyUcGroupMove(model, start, items, {
                dx: delta.dx + ox * GROUP_MOVE_STEP,
                dy: delta.dy + oy * GROUP_MOVE_STEP
            });
            if (useCaseLayoutConflicts(model.useCase).length === 0) {
                return { ok: true, avoided: true, ring: k, movedKeys: keys };
            }
        }
    }
    restoreUcGroupStart(model, start);
    return { ok: false, avoided: false, ring: 0, movedKeys: [] };
}

/** Convenience re-export so callers / tests can build a snapshot from a model without a live layout. */
export function classGroupStartFromModel(model: Model, lang: ExportLang = "zh"): ClassGroupStart {
    return snapshotClassGroupMove(model, computeClassLayout(model, lang));
}

export function ucGroupStartFromModel(model: Model): UcGroupStart | null {
    const useCase = model.useCase;
    if (!useCase) {
        return null;
    }
    return snapshotUcGroupMove(useCase, computeUseCaseLayout(useCase));
}
