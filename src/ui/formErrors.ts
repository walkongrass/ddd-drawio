export type NameIssue = "required" | "tooLong" | null;

/** Counts characters by code point after trimming (names are length-checked trimmed). */
export function trimmedLength(value: string | undefined): number {
    return Array.from(String(value ?? "").trim()).length;
}

/**
 * Shared name rule for forms: a required name is trimmed and at most `max`
 * characters (technical plan v1.5 §3.3; model name 60, other names 40).
 */
export function nameIssue(value: string | undefined, max: number): NameIssue {
    const length = trimmedLength(value);
    if (length === 0) {
        return "required";
    }
    if (length > max) {
        return "tooLong";
    }
    return null;
}
