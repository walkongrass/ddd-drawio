/**
 * Canonical note-text normalization shared by class-diagram notes (spec v1.5 §11.1) and
 * sequence-diagram notes (spec v1.17 §25.3.1): \r\n? → \n, strip trailing whitespace on every
 * line, trim overall, truncate to LIMITS.noteText code points. Empty result = invalid note.
 *
 * Lives in its own module so `normalize.ts` and `sequence.ts` can both use it without a cycle.
 */

import { LIMITS } from "./types";

function asString(value: unknown): string {
    if (typeof value === "string") {
        return value;
    }
    return value === null || value === undefined ? "" : String(value);
}

/**
 * Canonical note text normalization (spec v1.5 §11.1): \r\n? → \n, strip trailing whitespace on
 * every line, trim overall, truncate to LIMITS.noteText code points. Empty result = invalid note.
 */
export function normalizeNoteText(raw: unknown): string {
    const unified = asString(raw).replace(/\r\n?/g, "\n");
    const trimmed = unified
        .split("\n")
        .map((line) => line.trimEnd())
        .join("\n")
        .trim();
    const chars = Array.from(trimmed);
    return chars.length > LIMITS.noteText ? chars.slice(0, LIMITS.noteText).join("") : trimmed;
}
