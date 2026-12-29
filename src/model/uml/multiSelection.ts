/**
 * 0.10.0 §23.2.1 multi-selection state model (task #126 D1; AC-339 / AC-343 / AC-344 / AC-357).
 *
 * Pure model-layer helpers (no Svelte / DOM / store). The panel keeps the existing single
 * `selection` / `ucSelection` as the primary selection and adds two ordered multi-select sets:
 * `multiSelection` (class diagram: package / classifier / note) and `ucMultiSelection` (use case
 * diagram: actor / usecase / boundary). Both diagrams are independent; a set is only active when
 * it has ≥ 2 entries and its last entry (the most recently toggled item) equals the primary
 * selection. Any ordinary single-select path that changes the primary selection invalidates the
 * multi set — callers run the set through `syncMultiSelection` after every selection write.
 * Relations never take part in multi-select.
 */

import type { Selection } from "./operations";

/** One multi-selectable item of the class diagram (relation excluded). */
export type ClassMultiItem = { type: "package" | "classifier" | "note"; id: string };

/** One multi-selectable item of the use case diagram (relation excluded). */
export type UcMultiItem = { type: "actor" | "usecase" | "boundary"; id: string };

/**
 * One multi-selectable item of the sequence diagram (0.15.0 §28.5 / AC-537): participant header,
 * message (polyline + label plate) or note. The diagram itself (`seqDiagram`) is not eligible.
 */
export type SeqMultiItem = { type: "seqParticipant" | "seqMessage" | "seqNote"; id: string };

/** Minimal structural shape shared by `Selection`, `UcSelection` and multi items. */
export interface SelectionLike {
    type: string;
    id: string;
}

export function sameSelectionItem(a: SelectionLike | null | undefined, b: SelectionLike | null | undefined): boolean {
    return !!a && !!b && a.type === b.type && a.id === b.id;
}

/** Maps a class-diagram selection to a multi item; `null` for relations / no selection. */
export function classMultiItemOf(selection: SelectionLike | null | undefined): ClassMultiItem | null {
    if (!selection) {
        return null;
    }
    if (selection.type === "package" || selection.type === "classifier" || selection.type === "note") {
        return { type: selection.type, id: selection.id };
    }
    return null;
}

/** Maps a use-case selection to a multi item; `null` for relations / no selection. */
export function ucMultiItemOf(selection: SelectionLike | null | undefined): UcMultiItem | null {
    if (!selection) {
        return null;
    }
    if (selection.type === "actor" || selection.type === "usecase" || selection.type === "boundary") {
        return { type: selection.type, id: selection.id };
    }
    return null;
}

/** Maps a sequence selection to a multi item; `null` for the diagram itself / no selection. */
export function seqMultiItemOf(selection: SelectionLike | null | undefined): SeqMultiItem | null {
    if (!selection) {
        return null;
    }
    if (selection.type === "seqParticipant" || selection.type === "seqMessage" || selection.type === "seqNote") {
        return { type: selection.type, id: selection.id };
    }
    return null;
}

/**
 * `syncMultiSelection(multi, selection)` — keeps the multi set only while it is active
 * (length ≥ 2 and its last / most recently toggled item is the current primary selection).
 * Any ordinary single-select path (tree click, form select, relation select, double-click)
 * changes `selection` without touching the multi set, so the next read drops it.
 */
export function syncMultiSelection<T extends SelectionLike>(
    multi: readonly T[] | null | undefined,
    selection: SelectionLike | null | undefined
): T[] | null {
    if (!multi || multi.length < 2 || !selection) {
        return null;
    }
    if (!sameSelectionItem(multi[multi.length - 1], selection)) {
        return null;
    }
    return multi.slice();
}

/** True when the effective (synced) multi set has ≥ 2 items. */
export function isMultiActive<T extends SelectionLike>(
    multi: readonly T[] | null | undefined,
    selection: SelectionLike | null | undefined
): boolean {
    return syncMultiSelection(multi, selection) !== null;
}

/** Number of selected items in the active multi set (0 when inactive). */
export function multiSelectionCount<T extends SelectionLike>(
    multi: readonly T[] | null | undefined,
    selection: SelectionLike | null | undefined
): number {
    const active = syncMultiSelection(multi, selection);
    return active ? active.length : 0;
}

export interface MultiToggleResult<T> {
    selection: T | null;
    multi: T[] | null;
}

/**
 * Shift + click toggle (§23.2.1 / §23.2.2 / AC-339 / AC-343):
 * - the working list starts from the active multi set, or from the current primary selection
 *   when the set is empty (a relation primary selection behaves as an empty set → the toggled
 *   element becomes the plain single selection, AC-339);
 * - toggling an unselected item appends it (becomes the new primary selection);
 * - toggling a selected item removes it: 0 left → no selection; 1 left → plain single
 *   selection (multi set cleared); ≥ 2 left → the most recently clicked remaining item
 *   (the new last entry) becomes the primary selection.
 */
export function toggleMultiSelection<T extends SelectionLike>(
    multi: readonly T[] | null | undefined,
    selection: T | null | undefined,
    item: T
): MultiToggleResult<T> {
    // Without an eligible primary selection (none / a relation) the working list starts empty —
    // a relation primary selection behaves as an empty multi set (§23.2.1 / AC-339).
    const list: T[] = selection ? (multi && multi.length > 0 ? multi.slice() : [selection]) : [];
    const index = list.findIndex((entry) => sameSelectionItem(entry, item));
    if (index >= 0) {
        list.splice(index, 1);
    } else {
        list.push(item);
    }
    if (list.length === 0) {
        return { selection: null, multi: null };
    }
    if (list.length === 1) {
        return { selection: list[0], multi: null };
    }
    return { selection: list[list.length - 1], multi: list };
}

/** Plain single-select result: the multi set is always cleared (AC-344). */
export function singleSelect<T extends SelectionLike>(selection: T | null): { selection: T | null; multi: null } {
    return { selection, multi: null };
}
