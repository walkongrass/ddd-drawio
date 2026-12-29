import { describe, expect, it } from "vitest";
import {
    classMultiItemOf,
    isMultiActive,
    multiSelectionCount,
    seqMultiItemOf,
    singleSelect,
    syncMultiSelection,
    toggleMultiSelection,
    ucMultiItemOf,
    type ClassMultiItem,
    type SeqMultiItem,
    type UcMultiItem
} from "@/model/uml/multiSelection";

describe("0.10.0 §23.2.1 multi-selection state model (AC-339 / AC-343 / AC-344 / AC-357)", () => {
    it("maps only multi-eligible selections; relations map to null", () => {
        expect(classMultiItemOf({ type: "classifier", id: "n1" })).toEqual({ type: "classifier", id: "n1" });
        expect(classMultiItemOf({ type: "package", id: "p1" })).toEqual({ type: "package", id: "p1" });
        expect(classMultiItemOf({ type: "note", id: "note1" })).toEqual({ type: "note", id: "note1" });
        expect(classMultiItemOf({ type: "relation", id: "e1" })).toBeNull();
        expect(classMultiItemOf(null)).toBeNull();
        expect(ucMultiItemOf({ type: "actor", id: "a1" })).toEqual({ type: "actor", id: "a1" });
        expect(ucMultiItemOf({ type: "usecase", id: "u1" })).toEqual({ type: "usecase", id: "u1" });
        expect(ucMultiItemOf({ type: "boundary", id: "b1" })).toEqual({ type: "boundary", id: "b1" });
        expect(ucMultiItemOf({ type: "relation", id: "r1" })).toBeNull();
        expect(ucMultiItemOf(null)).toBeNull();
    });

    it("toggles items in click order: last toggled = primary; main removed falls back to the most recent remaining", () => {
        const a: ClassMultiItem = { type: "classifier", id: "a" };
        const b: ClassMultiItem = { type: "classifier", id: "b" };
        const c: ClassMultiItem = { type: "note", id: "c" };
        // Shift+click b while a is the plain single selection → multi [a, b], primary b.
        let state = toggleMultiSelection<ClassMultiItem>(null, a, b);
        expect(state).toEqual({ selection: b, multi: [a, b] });
        // Add c → multi [a, b, c], primary c.
        state = toggleMultiSelection(state.multi, state.selection, c);
        expect(state).toEqual({ selection: c, multi: [a, b, c] });
        // Toggle b out (not the primary) → multi [a, c], primary stays c.
        state = toggleMultiSelection(state.multi, state.selection, b);
        expect(state).toEqual({ selection: c, multi: [a, c] });
        // Toggle c out (the primary / last) → falls back to the nearest remaining item a → plain single.
        state = toggleMultiSelection(state.multi, state.selection, c);
        expect(state).toEqual({ selection: a, multi: null });
        expect(isMultiActive(state.multi, state.selection)).toBe(false);
        // Toggle the last item out → no selection.
        state = toggleMultiSelection(state.multi, state.selection, a);
        expect(state).toEqual({ selection: null, multi: null });
    });

    it("toggling the last-added element removes it and falls back to the previous one", () => {
        const a: ClassMultiItem = { type: "package", id: "p1" };
        const b: ClassMultiItem = { type: "package", id: "p2" };
        let state = toggleMultiSelection<ClassMultiItem>(null, a, b);
        expect(state.multi).toEqual([a, b]);
        state = toggleMultiSelection(state.multi, state.selection, b);
        expect(state).toEqual({ selection: a, multi: null });
    });

    it("a relation primary selection behaves as an empty multi set → Shift+click collapses to a plain single select (AC-339)", () => {
        const b: ClassMultiItem = { type: "classifier", id: "b" };
        const c: ClassMultiItem = { type: "note", id: "c" };
        const state = toggleMultiSelection<ClassMultiItem>(null, null, b);
        expect(state).toEqual({ selection: b, multi: null });
        // Stale multi set + relation-like primary (mapped to null by the caller) → starts from empty.
        const stale = toggleMultiSelection<ClassMultiItem>([c], null, b);
        expect(stale).toEqual({ selection: b, multi: null });
    });

    it("syncMultiSelection invalidates the set whenever a plain single-select path changes the primary (AC-344)", () => {
        const a: ClassMultiItem = { type: "classifier", id: "a" };
        const b: ClassMultiItem = { type: "classifier", id: "b" };
        const multi = [a, b];
        expect(syncMultiSelection(multi, b)).toEqual([a, b]);
        expect(isMultiActive(multi, b)).toBe(true);
        expect(multiSelectionCount(multi, b)).toBe(2);
        // Plain click on another element → primary no longer the last multi entry → inactive.
        expect(syncMultiSelection(multi, { type: "classifier", id: "z" })).toBeNull();
        expect(isMultiActive(multi, { type: "classifier", id: "z" })).toBe(false);
        // Plain click on the first (non-last) entry → still invalidated.
        expect(syncMultiSelection(multi, a)).toBeNull();
        // Relation or empty selection → invalidated.
        expect(syncMultiSelection(multi, { type: "relation", id: "e" })).toBeNull();
        expect(syncMultiSelection(multi, null)).toBeNull();
        // Length < 2 is never active.
        expect(syncMultiSelection([a], a)).toBeNull();
        expect(isMultiActive([], null)).toBe(false);
        // singleSelect always clears the set.
        expect(singleSelect(a)).toEqual({ selection: a, multi: null });
        expect(singleSelect(null)).toEqual({ selection: null, multi: null });
    });

    it("keeps the class and use case sets independent (same toggle helpers work for both shapes)", () => {
        const actor: UcMultiItem = { type: "actor", id: "ac1" };
        const uc: UcMultiItem = { type: "usecase", id: "uc1" };
        const boundary: UcMultiItem = { type: "boundary", id: "sb1" };
        let state = toggleMultiSelection<UcMultiItem>(null, actor, uc);
        state = toggleMultiSelection(state.multi, state.selection, boundary);
        expect(state.multi).toEqual([actor, uc, boundary]);
        expect(state.selection).toEqual(boundary);
        // Independent class set is untouched.
        const classMulti: ClassMultiItem[] = [
            { type: "classifier", id: "a" },
            { type: "classifier", id: "b" }
        ];
        expect(syncMultiSelection(classMulti, { type: "classifier", id: "b" })).toEqual(classMulti);
    });
});

describe("SeqMultiItem / seqMultiItemOf (spec v1.20 §28.5 / AC-537)", () => {
    it("maps the three sequence item types; seqDiagram and unknown types map to null", () => {
        expect(seqMultiItemOf({ type: "seqParticipant", id: "sp-1" })).toEqual({ type: "seqParticipant", id: "sp-1" });
        expect(seqMultiItemOf({ type: "seqMessage", id: "sm-1" })).toEqual({ type: "seqMessage", id: "sm-1" });
        expect(seqMultiItemOf({ type: "seqNote", id: "sn-1" })).toEqual({ type: "seqNote", id: "sn-1" });
        expect(seqMultiItemOf({ type: "seqDiagram", id: "sd-1" })).toBeNull();
        expect(seqMultiItemOf({ type: "classifier", id: "c1" })).toBeNull();
        expect(seqMultiItemOf({ type: "relation", id: "e1" })).toBeNull();
        expect(seqMultiItemOf(null)).toBeNull();
        expect(seqMultiItemOf(undefined)).toBeNull();
    });

    it("the sequence multi set works with the existing sync / toggle helpers", () => {
        const p: SeqMultiItem = { type: "seqParticipant", id: "sp-1" };
        const m: SeqMultiItem = { type: "seqMessage", id: "sm-1" };
        const n: SeqMultiItem = { type: "seqNote", id: "sn-1" };
        let state = toggleMultiSelection<SeqMultiItem>(null, p, m);
        expect(state).toEqual({ selection: m, multi: [p, m] });
        state = toggleMultiSelection<SeqMultiItem>(state.multi, state.selection, n);
        expect(state.multi).toEqual([p, m, n]);
        expect(state.selection).toEqual(n);
        expect(syncMultiSelection([p, m], m)).toEqual([p, m]);
        expect(isMultiActive([p, m], m)).toBe(true);
        expect(multiSelectionCount([p, m], m)).toBe(2);
        // a single seqDiagram selection invalidates the set
        expect(syncMultiSelection([p, m], { type: "seqDiagram", id: "sd-1" })).toBeNull();
        expect(multiSelectionCount([p, m], null)).toBe(0);
    });
});
