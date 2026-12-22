/**
 * Package drag freeze frame + pins (task #102; product spec v1.11 §2.5 / §5.7 / §17.3).
 *
 * Dragging a package used to reflow the remaining automatic units on release: the dragged package
 * receives a manual override and leaves the automatic flow, so the other automatic root packages
 * re-pack (`packRows`), nested siblings re-pack inside their parent and a parent's natural size
 * change re-centres its own-node column. v1.11: every other package / class / interface keeps its
 * drag-start position; only the dragged package (and the natural growth of its ancestors) moves.
 *
 * Pure model-layer helper (no Svelte / DOM / store). From the drag-start model + layout it computes:
 *  - `frozen`: a preview frozen frame, extended to nested packages — root packages pinned at their
 *    snapshot world positions (the dragged package's ancestors without w/h so their natural frame
 *    follows the dragged child; committed w/h kept), the ancestor chain and their automatic sibling
 *    child packages pinned parent-relative, and the ancestors' automatic own classifiers pinned via
 *    transient node overrides (`FrozenLayoutFrame.nodeOverrides`).
 *  - `pins`: ordinary manual layout overrides (existing `layout.packages` / `layout.classifiers`
 *    fields — schema unchanged, layout engine unchanged) for every other AUTOMATIC shape of the
 *    affected containers: automatic root packages + automatic unassigned classifiers (world
 *    coordinates; anchored association classes excluded) and, under every ancestor, its automatic
 *    sibling child packages + automatic own classifiers (parent-relative). The commit layer writes
 *    them in the same store update as the dragged package's override, so the final layout keeps
 *    every other shape exactly where it was.
 */

import type { ClassifierLayoutOverride, Model, NoteLayoutOverride, PackageLayoutOverride } from "@/model/uml/types";
import type { Box, ClassLayout, FrozenLayoutFrame, FrozenRootSnapshot, NodeLayoutOverride } from "./classLayout";

/** Manual overrides the commit layer writes to pin the other automatic shapes at their drag-start position. */
export interface PackageDragPins {
    /** Pinned packages: world coordinates for root packages, parent-relative for nested packages. */
    packages: Record<string, PackageLayoutOverride>;
    /** Pinned classifiers: world coordinates for unassigned nodes, package-relative otherwise. */
    classifiers: Record<string, ClassifierLayoutOverride>;
}

export interface PackageDragFreeze {
    /** Drag-start frozen frame for the live preview (v1.11 §2.5: works for root and nested packages). */
    frozen: FrozenLayoutFrame;
    /** Overrides written together with the dragged package's override on release. */
    pins: PackageDragPins;
}

function isFiniteNumber(value: unknown): value is number {
    return typeof value === "number" && Number.isFinite(value);
}

/** Committed package override with numeric x and y = manual (same rule as computeClassLayout `isManual`). */
function isManualPackage(model: Model, id: string): boolean {
    const ov = model.layout?.packages?.[id];
    return !!ov && isFiniteNumber(ov.x) && isFiniteNumber(ov.y);
}

function hasClassifierOverride(model: Model, id: string): boolean {
    return model.layout?.classifiers?.[id] !== undefined;
}

/** Stored w / h of a committed package override (kept when a frozen or pinned record replaces its x / y). */
function keepSize(ov: PackageLayoutOverride | undefined): { w?: number; h?: number } {
    const out: { w?: number; h?: number } = {};
    if (ov && isFiniteNumber(ov.w)) {
        out.w = Math.round(ov.w);
    }
    if (ov && isFiniteNumber(ov.h)) {
        out.h = Math.round(ov.h);
    }
    return out;
}

/**
 * Unassigned association classes anchored below their relation polyline (same rule as
 * `computeClassLayout`: attached as `associationClassId`, unassigned, no committed override).
 * They follow their relation geometry and must never be pinned as manual world positions.
 */
function anchoredClassifierIds(model: Model): Set<string> {
    const byId = new Map(model.classifiers.map((classifier) => [classifier.id, classifier]));
    const anchored = new Set<string>();
    for (const relation of model.relations) {
        const id = relation.associationClassId;
        if (id === undefined || id === null || id === "") {
            continue;
        }
        const classifier = byId.get(id);
        if (!classifier || classifier.packageId !== null || hasClassifierOverride(model, id)) {
            continue;
        }
        anchored.add(id);
    }
    return anchored;
}

/**
 * Snapshot of the drag-start layout for a package move / resize of `pkgId` (root or nested).
 * Returns `null` when the package or its layout box is missing.
 */
export function freezePackageDrag(model: Model, layout: ClassLayout, pkgId: string): PackageDragFreeze | null {
    if (!model.packages.some((p) => p.id === pkgId) || !layout.pkgBoxes[pkgId]) {
        return null;
    }
    const sh = layout.shift;
    const parentOf = new Map(model.packages.map((p) => [p.id, p.parentId]));
    /** Ancestors of the dragged package: parent → … → root ancestor. */
    const ancestors = new Set<string>();
    for (let cur = parentOf.get(pkgId) ?? null; cur !== null; cur = parentOf.get(cur) ?? null) {
        if (ancestors.has(cur)) {
            break; // defensive cycle guard (normalize breaks cycles)
        }
        ancestors.add(cur);
    }
    const anchored = anchoredClassifierIds(model);
    const roots: Record<string, FrozenRootSnapshot> = {};
    const boxes: Record<string, Box> = {};
    const nodeOverrides: Record<string, NodeLayoutOverride> = {};
    const pins: PackageDragPins = { packages: {}, classifiers: {} };

    for (const p of model.packages) {
        const box = layout.pkgBoxes[p.id];
        if (!box) {
            continue;
        }
        const ov = model.layout?.packages?.[p.id];
        const manual = isManualPackage(model, p.id);
        if (p.parentId === null) {
            const x = Math.round(box.x - sh.x);
            const y = Math.round(box.y - sh.y);
            if (ancestors.has(p.id)) {
                // Root ancestor of the dragged nested package: no w/h so the natural frame follows the
                // dragged child; a committed size override must survive (frozen wins over committed).
                roots[p.id] = { x, y, ...keepSize(ov) };
            } else {
                roots[p.id] = { x, y, w: box.w, h: box.h };
            }
            if (!manual && p.id !== pkgId) {
                pins.packages[p.id] = { x, y, ...keepSize(ov) };
            }
            continue;
        }
        const parentBox = layout.pkgBoxes[p.parentId];
        if (!parentBox) {
            continue;
        }
        const rx = Math.round(box.x - parentBox.x);
        const ry = Math.round(box.y - parentBox.y);
        if (ancestors.has(p.id)) {
            // Intermediate ancestor: parent-relative, natural size follows the dragged child.
            roots[p.id] = { x: rx, y: ry, ...keepSize(ov) };
            if (!manual) {
                pins.packages[p.id] = { x: rx, y: ry, ...keepSize(ov) };
            }
        } else if (ancestors.has(p.parentId)) {
            // Direct child of an ancestor: the dragged package itself (transient override wins) and its
            // automatic siblings are pinned parent-relative for the preview.
            if (p.id === pkgId) {
                roots[p.id] = { x: rx, y: ry };
            } else if (!manual) {
                roots[p.id] = { x: rx, y: ry };
                pins.packages[p.id] = { x: rx, y: ry };
            }
        }
    }

    for (const c of model.classifiers) {
        const box = layout.boxes[c.id];
        if (!box) {
            continue;
        }
        if (c.packageId === null) {
            const x = Math.round(box.x - sh.x);
            const y = Math.round(box.y - sh.y);
            boxes[c.id] = { x, y, w: box.w, h: box.h };
            if (!hasClassifierOverride(model, c.id) && !anchored.has(c.id)) {
                pins.classifiers[c.id] = { x, y };
            }
        } else if (ancestors.has(c.packageId)) {
            const parentBox = layout.pkgBoxes[c.packageId];
            if (!parentBox) {
                continue;
            }
            const rx = Math.round(box.x - parentBox.x);
            const ry = Math.round(box.y - parentBox.y);
            if (!hasClassifierOverride(model, c.id)) {
                // Pinned own node of an ancestor: must carry its packageId (effectivePackageId reads it).
                nodeOverrides[c.id] = { packageId: c.packageId, x: rx, y: ry };
                pins.classifiers[c.id] = { x: rx, y: ry };
            }
        }
    }

    return {
        frozen: {
            roots,
            boxes,
            nodeOverrides,
            shift: { x: sh.x, y: sh.y },
            minWidth: layout.width,
            minHeight: layout.height
        },
        pins
    };
}

// ---- 0.11.0 §24.3: package resize keeps every inner shape at its screen position ----

/** Inner content padding when computing the shrink lower bound (spec AC-399: left/right/bottom 16, top 34 = tab 24 + 10). */
export const PACKAGE_RESIZE_PAD = 16;
export const PACKAGE_RESIZE_PAD_TOP = 34;

export interface PackageResizeMemberSnapshot {
    id: string;
    /** Drag-start offset to the resized package's origin (override coordinate space). */
    relX: number;
    relY: number;
    /** True when the shape already had a committed override at drag start. */
    manual: boolean;
    /** Start box size (layout pixels). */
    w: number;
    h: number;
    /** Committed override w/h carried through to the new override (keeps manual sizes). */
    ovW?: number;
    ovH?: number;
}

/**
 * Drag-start snapshot for resizing `pkgId` (root or nested). The pending box keeps every inner shape
 * pixel-identical on screen, so all members are pinned: automatic ones become manual overrides
 * (schema v4 fields only) and already-manual ones shift by −δ. Every AUTOMATIC note diagram-wide is
 * also captured (a resized frame changes obstacle geometry for their auto placement), keyed by world
 * coordinates. Fixing a direct child package's position freezes its whole subtree.
 */
export interface PackageResizeSnapshot {
    pkgId: string;
    /** Drag-start box in the override coordinate space (world for root, parent-relative for nested). */
    start: { x: number; y: number; w: number; h: number };
    /** Drag-start box origin in world coordinates (for note relative geometry). */
    worldOrigin: { x: number; y: number };
    /** Direct classifiers (automatic + manual). */
    classifiers: PackageResizeMemberSnapshot[];
    /** Direct child packages (automatic + manual); pinning freezes each subtree. */
    packages: PackageResizeMemberSnapshot[];
    /** Every automatic note diagram-wide, world coordinates. */
    autoNotes: Array<{ id: string; x: number; y: number; w: number; h: number }>;
}

export interface PackageResizePins {
    /** New parent-relative overrides for direct classifiers (automatic → position-only; manual keeps committed w/h). */
    classifiers: Record<string, ClassifierLayoutOverride>;
    /** New parent-relative overrides for direct child packages (automatic → position-only; manual keeps committed w/h). */
    packages: Record<string, PackageLayoutOverride>;
    /** World-coordinate overrides pinning every automatic note at its drag-start spot. */
    notes: Record<string, NoteLayoutOverride>;
}

/**
 * Snapshot the drag-start frame for a package resize. Returns `null` when the package or its layout
 * box is missing. Pure: reads only `model` + `layout`.
 */
export function freezePackageResize(model: Model, layout: ClassLayout, pkgId: string): PackageResizeSnapshot | null {
    const box = layout.pkgBoxes[pkgId];
    if (!model.packages.some((p) => p.id === pkgId) || !box) {
        return null;
    }
    const sh = layout.shift;
    const pkgNode = model.packages.find((p) => p.id === pkgId);
    const parentId = pkgNode?.parentId ?? null;
    const parentBox = parentId !== null ? layout.pkgBoxes[parentId] : undefined;
    const relative = !!parentBox;
    const startX = Math.round(relative ? box.x - parentBox.x : box.x - sh.x);
    const startY = Math.round(relative ? box.y - parentBox.y : box.y - sh.y);
    const worldX = Math.round(box.x - sh.x);
    const worldY = Math.round(box.y - sh.y);

    const classifiers: PackageResizeMemberSnapshot[] = [];
    for (const c of model.classifiers) {
        if (c.packageId !== pkgId) {
            continue;
        }
        const memberBox = layout.boxes[c.id];
        if (!memberBox) {
            continue;
        }
        const ov = model.layout?.classifiers?.[c.id];
        classifiers.push({
            id: c.id,
            relX: Math.round(memberBox.x - box.x),
            relY: Math.round(memberBox.y - box.y),
            manual: hasClassifierOverride(model, c.id),
            w: memberBox.w,
            h: memberBox.h,
            ...(ov && isFiniteNumber(ov.w) ? { ovW: Math.round(ov.w) } : {}),
            ...(ov && isFiniteNumber(ov.h) ? { ovH: Math.round(ov.h) } : {})
        });
    }

    const packages: PackageResizeMemberSnapshot[] = [];
    for (const p of model.packages) {
        if (p.parentId !== pkgId) {
            continue;
        }
        const memberBox = layout.pkgBoxes[p.id];
        if (!memberBox) {
            continue;
        }
        const ov = model.layout?.packages?.[p.id];
        packages.push({
            id: p.id,
            relX: Math.round(memberBox.x - box.x),
            relY: Math.round(memberBox.y - box.y),
            manual: isManualPackage(model, p.id),
            w: memberBox.w,
            h: memberBox.h,
            ...(ov && isFiniteNumber(ov.w) ? { ovW: Math.round(ov.w) } : {}),
            ...(ov && isFiniteNumber(ov.h) ? { ovH: Math.round(ov.h) } : {})
        });
    }

    const autoNotes: PackageResizeSnapshot["autoNotes"] = [];
    const committedNotes = model.layout?.notes ?? {};
    for (const note of model.notes ?? []) {
        if (committedNotes[note.id] !== undefined) {
            continue; // manual notes already sit at fixed world coordinates
        }
        const noteBox = layout.noteBoxes[note.id];
        if (!noteBox) {
            continue;
        }
        autoNotes.push({
            id: note.id,
            x: Math.round(noteBox.x - sh.x),
            y: Math.round(noteBox.y - sh.y),
            w: noteBox.w,
            h: noteBox.h
        });
    }

    return {
        pkgId,
        start: { x: startX, y: startY, w: box.w, h: box.h },
        worldOrigin: { x: worldX, y: worldY },
        classifiers,
        packages,
        autoNotes
    };
}

/**
 * Overrides that keep every captured shape at its drag-start screen position when the package frame
 * moves from `snapshot.start` to `pending` (override coordinate space; δ = pending origin − start
 * origin). Members: new relative offset = rel0 − δ (screen-fixed). Notes: world coordinates are
 * unchanged by definition. Pure.
 */
export function applyPackageResizeOverrides(snapshot: PackageResizeSnapshot, pending: { x: number; y: number; w?: number; h?: number }): PackageResizePins {
    const dx = pending.x - snapshot.start.x;
    const dy = pending.y - snapshot.start.y;
    const classifiers: Record<string, ClassifierLayoutOverride> = {};
    for (const member of snapshot.classifiers) {
        const next: ClassifierLayoutOverride = { x: Math.round(member.relX - dx), y: Math.round(member.relY - dy) };
        if (member.ovW !== undefined) {
            next.w = member.ovW;
        }
        if (member.ovH !== undefined) {
            next.h = member.ovH;
        }
        classifiers[member.id] = next;
    }
    const packages: Record<string, PackageLayoutOverride> = {};
    for (const member of snapshot.packages) {
        const next: PackageLayoutOverride = { x: Math.round(member.relX - dx), y: Math.round(member.relY - dy) };
        if (member.ovW !== undefined) {
            next.w = member.ovW;
        }
        if (member.ovH !== undefined) {
            next.h = member.ovH;
        }
        packages[member.id] = next;
    }
    const notes: Record<string, NoteLayoutOverride> = {};
    for (const note of snapshot.autoNotes) {
        notes[note.id] = { x: note.x, y: note.y };
    }
    return { classifiers, packages, notes };
}

/**
 * Content bounding box relative to the drag-start origin, in the override coordinate space. Notes
 * are compared in world coordinates translated into the package-relative space via
 * `worldOrigin`. Returns `null` when there is no content at all.
 */
export function packageResizeContentBounds(snapshot: PackageResizeSnapshot): {
    minRelX: number;
    minRelY: number;
    maxRight: number;
    maxBottom: number;
} | null {
    let minRelX = Infinity;
    let minRelY = Infinity;
    let maxRight = -Infinity;
    let maxBottom = -Infinity;
    const absorb = (relX: number, relY: number, w: number, h: number): void => {
        minRelX = Math.min(minRelX, relX);
        minRelY = Math.min(minRelY, relY);
        maxRight = Math.max(maxRight, relX + w);
        maxBottom = Math.max(maxBottom, relY + h);
    };
    for (const member of snapshot.classifiers) {
        absorb(member.relX, member.relY, member.w, member.h);
    }
    for (const member of snapshot.packages) {
        absorb(member.relX, member.relY, member.w, member.h);
    }
    for (const note of snapshot.autoNotes) {
        // Notes are world-coordinate; translate into the start-relative space.
        absorb(note.x - snapshot.worldOrigin.x, note.y - snapshot.worldOrigin.y, note.w, note.h);
    }
    if (minRelX === Infinity) {
        return null;
    }
    return { minRelX, minRelY, maxRight, maxBottom };
}

/**
 * Shrink lower bound for a resize direction (AC-399 / AC-400). East/south keeps the origin fixed:
 * the frame must reach `content + padding`. West/north keeps the opposite edge fixed: the moving
 * edge stops at `leftmost content − padding` / `topmost content − top padding`. An empty package
 * falls back to the natural minimums the caller passes in (current behaviour).
 */
export function packageResizeMinSize(
    snapshot: PackageResizeSnapshot,
    natural: { minW: number; minH: number },
    axis: { west: boolean; north: boolean }
): { minW: number; minH: number } {
    const bounds = packageResizeContentBounds(snapshot);
    if (!bounds) {
        return { minW: natural.minW, minH: natural.minH };
    }
    const minW = axis.west
        ? Math.round(snapshot.start.w - bounds.minRelX + PACKAGE_RESIZE_PAD)
        : Math.round(bounds.maxRight + PACKAGE_RESIZE_PAD);
    const minH = axis.north
        ? Math.round(snapshot.start.h - bounds.minRelY + PACKAGE_RESIZE_PAD_TOP)
        : Math.round(bounds.maxBottom + PACKAGE_RESIZE_PAD);
    return { minW, minH };
}
