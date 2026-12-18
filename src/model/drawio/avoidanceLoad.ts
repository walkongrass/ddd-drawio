/**
 * Load-time overlap legalisation for the commit layer (product spec v1.8 §17.9; task #79 F3).
 *
 * A project loaded / opened from storage may carry overlapping manual overrides (0.4.0 and earlier
 * allowed them). `legalizeLoadedModel` runs the F1 solver once in default mode (no active shape:
 * manual beats automatic; manual vs manual → later in document order yields) and returns the
 * legalised model — the model store persists it with rev + 1 when anything moved. Pure: the input
 * model is never mutated and `normalize` stays untouched; an already legal layout returns the input
 * reference unchanged so the caller writes nothing (idempotent re-open).
 */

import { legalizeModel } from "@/model/drawio/avoidance";
import type { ExportLang } from "@/model/drawio/umlLabels";
import { setClassifierLayoutOverride, setPackageLayoutOverride } from "@/model/uml/operations";
import type { Model } from "@/model/uml/types";

export interface LoadLegalizeResult {
    /** The legalised model (a fresh object) when something moved; the input reference otherwise. */
    model: Model;
    /** Moved shape keys (`node:<id>` / `pkg:<id>`) in move order; empty when the layout was already legal. */
    moved: string[];
    /** True when at least one shape was moved (caller writes the file back with rev + 1 + toast). */
    changed: boolean;
}

/**
 * §17.9 default-mode legalisation of a freshly loaded project model. Returns `changed: false` (and
 * the original reference) when the layout already satisfies the 8px invariant — no write, no rev,
 * no toast.
 */
export function legalizeLoadedModel(model: Model, lang: ExportLang = "zh"): LoadLegalizeResult {
    const result = legalizeModel(model, lang, null);
    if (result.count === 0) {
        return { model, moved: [], changed: false };
    }
    const next = structuredClone(model);
    for (const [id, override] of Object.entries(result.classifiers)) {
        setClassifierLayoutOverride(next, id, override);
    }
    for (const [id, patch] of Object.entries(result.packages)) {
        setPackageLayoutOverride(next, id, patch);
    }
    return { model: next, moved: result.moved, changed: true };
}
