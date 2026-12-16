/**
 * Deterministic text measurement for layout: no canvas, no DOM fonts.
 * Wide (CJK / full-width) code points count as the full font size; every
 * other code point as 0.56 × font size (technical plan v1.5 §4.3).
 */

export const NARROW_CHAR_RATIO = 0.56;

/** True for CJK / full-width code points that occupy a full em. */
export function isWideChar(char: string): boolean {
    const code = char.codePointAt(0) ?? 0;
    return (
        (code >= 0x2e80 && code <= 0x9fff) ||
        (code >= 0xf900 && code <= 0xfaff) ||
        (code >= 0xff00 && code <= 0xffef)
    );
}

/** Estimated rendered width of `text` at font size `fs` (px). */
export function estTextWidth(text: string, fs: number): number {
    let width = 0;
    for (const char of Array.from(String(text ?? ""))) {
        width += isWideChar(char) ? fs : fs * NARROW_CHAR_RATIO;
    }
    return width;
}

function tokenize(text: string): string[] {
    const tokens: string[] = [];
    let buffer = "";
    const flush = (): void => {
        if (buffer !== "") {
            tokens.push(buffer);
            buffer = "";
        }
    };
    for (const char of Array.from(text)) {
        if (isWideChar(char)) {
            flush();
            tokens.push(char);
        } else if (char === " " || char === "\t") {
            flush();
            tokens.push(" ");
        } else {
            buffer += char;
        }
    }
    flush();
    return tokens;
}

/**
 * Greedy line wrapping: CJK breaks per character, Latin prefers whole words,
 * over-long words are hard-broken. Deterministic for a given font size.
 * Explicit newlines in the input force a line break.
 */
export function wrapLines(text: string, maxW: number, fs: number): string[] {
    const source = String(text ?? "").replace(/\r\n?/g, "\n");
    const lines: string[] = [];
    const limit = maxW > 0 ? maxW : fs;

    for (const paragraph of source.split("\n")) {
        if (paragraph === "") {
            lines.push("");
            continue;
        }
        const tokens = tokenize(paragraph);
        let current = "";

        const pushCurrent = (): void => {
            const trimmed = current.replace(/\s+$/g, "");
            lines.push(trimmed);
            current = "";
        };

        const appendHardBroken = (token: string): void => {
            for (const char of Array.from(token)) {
                if (current !== "" && estTextWidth(current + char, fs) > limit) {
                    pushCurrent();
                }
                current += char;
            }
        };

        for (const token of tokens) {
            if (token === " ") {
                if (current === "") {
                    continue;
                }
                if (estTextWidth(current + " ", fs) > limit) {
                    pushCurrent();
                } else {
                    current += " ";
                }
                continue;
            }
            if (estTextWidth(current + token, fs) <= limit) {
                current += token;
                continue;
            }
            if (current !== "") {
                pushCurrent();
            }
            if (estTextWidth(token, fs) <= limit) {
                current = token;
            } else {
                appendHardBroken(token);
            }
        }
        const trimmed = current.replace(/\s+$/g, "");
        if (trimmed !== "") {
            lines.push(trimmed);
        } else if (lines.length === 0) {
            lines.push("");
        }
    }

    return lines.length === 0 ? [""] : lines;
}

/**
 * Wraps `text` into at most `maxLines` lines. When the text needs more lines,
 * the last kept line ends with an ellipsis trimmed to fit `maxW`.
 */
export function wrapMaxLines(text: string, maxW: number, fs: number, maxLines: number): string[] {
    const wrapped = wrapLines(text, maxW, fs);
    if (wrapped.length <= maxLines) {
        return wrapped;
    }
    const kept = wrapped.slice(0, maxLines);
    const last = kept[maxLines - 1];
    let ellipsized = `${last}…`;
    while (ellipsized.length > 1 && estTextWidth(ellipsized, fs) > maxW) {
        const chars = Array.from(ellipsized);
        chars.splice(Math.max(0, chars.length - 2), 1);
        ellipsized = chars.join("");
    }
    kept[maxLines - 1] = ellipsized;
    return kept;
}
