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

import type { ClassifierLayoutOverride, Model, PackageLayoutOverride } from "@/model/uml/types";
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
