/**
 * Light-weight member line parser (product spec v1.0 §3, technical baseline
 * #15 §1). Attribute / method lines are stored as free text; the parse result
 * is derived at render time only and never persisted. Any input is accepted
 * without error and never loses text, except that {static} / {abstract}
 * markers are removed from the display.
 */

export type MemberVisibility = "+" | "-" | "#" | "~";

export interface ParsedMember {
    /** Text shown in preview and export: `vis + " " + rest` when a visibility mark exists. */
    display: string;
    /** Visibility mark, or null when the line does not start with one. */
    vis: MemberVisibility | null;
    isStatic: boolean;
    isAbstract: boolean;
}

const VISIBILITY_RE = /^([+\-#~])\s*/;

/**
 * Collapses a member line to a single line: newlines, tabs and control
 * characters become spaces. Empty lines are preserved (an empty string stays
 * empty — inline Enter inserts a blank line that must survive a save/load).
 */
export function singleLineText(raw: string): string {
    return String(raw ?? "")
        .replace(/\r\n|\r|\n|\t/g, " ")
        .replace(/[\u0000-\u001f\u007f]/g, " ");
}

/** Parses one attribute / method line. Deterministic and total (never throws). */
export function parseMember(raw: string): ParsedMember {
    // 1. Trim surrounding whitespace.
    let s = String(raw ?? "").trim();
    let isStatic = false;
    let isAbstract = false;
    // 2. Remove every {static} / {abstract} marker (case-insensitive, anywhere);
    //    replace with a space so neighbouring tokens do not glue together.
    s = s.replace(/\{static\}/gi, () => {
        isStatic = true;
        return " ";
    });
    s = s.replace(/\{abstract\}/gi, () => {
        isAbstract = true;
        return " ";
    });
    // 3. Collapse whitespace runs into one space and trim again.
    s = s.replace(/\s+/g, " ").trim();
    // 4. A leading + - # ~ (optionally followed by whitespace) is the visibility mark.
    let vis: MemberVisibility | null = null;
    const match = VISIBILITY_RE.exec(s);
    if (match) {
        vis = match[1] as MemberVisibility;
        s = s.slice(match[0].length);
    }
    // 5. display = vis + " " + rest (only when a mark was written).
    const display = vis ? `${vis} ${s}` : s;
    return { display, vis, isStatic, isAbstract };
}

/**
 * Rendering style derived from the markers: abstract wins over static when
 * both are present (italic only, never italic + underline together).
 */
export function memberFontStyle(parsed: Pick<ParsedMember, "isStatic" | "isAbstract">): { italic: boolean; underline: boolean } {
    if (parsed.isAbstract) {
        return { italic: true, underline: false };
    }
    return { italic: false, underline: parsed.isStatic };
}

/**
 * draw.io / SVG fontStyle code for a member line: 0 plain, 2 italic
 * ({abstract}), 4 underline ({static}); abstract wins when both are present.
 */
export function memberFontStyleCode(parsed: Pick<ParsedMember, "isStatic" | "isAbstract">): 0 | 2 | 4 {
    if (parsed.isAbstract) {
        return 2;
    }
    return parsed.isStatic ? 4 : 0;
}

/** True when a line has no visible content left after parsing (only markers / whitespace). */
export function isEmptyParsedMember(parsed: ParsedMember): boolean {
    return parsed.display.trim() === "";
}
