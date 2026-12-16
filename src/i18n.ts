let messages: Record<string, string> = {};
let locale = "";

export function setMessages(next: Record<string, string>, nextLocale?: string): void {
    messages = next ?? {};
    if (nextLocale !== undefined) {
        locale = nextLocale;
    }
}

export function t(key: string, fallback?: string): string {
    return messages[key] ?? fallback ?? key;
}

/** Substitutes `{name}` placeholders; unknown names are left untouched. */
export function tf(key: string, values: Record<string, string | number>): string {
    return t(key).replace(/\{(\w+)\}/g, (match, name: string) => {
        const value = values[name];
        return value === undefined ? match : String(value);
    });
}

/**
 * Picks the singular or plural form of a `"one|many"` message for `count`.
 * Locales without a plural distinction store the same word on both sides.
 */
export function noun(key: string, count: number): string {
    const value = t(key);
    const separator = value.indexOf("|");
    if (separator < 0) {
        return value;
    }
    return count === 1 ? value.slice(0, separator) : value.slice(separator + 1);
}

/** True when a dictionary key exists (used for optional/dynamic keys). */
export function hasMessage(key: string): boolean {
    return key in messages;
}

/** The plugin UI locale (normalized), or the browser's when none was set. */
export function getLocale(): string {
    if (locale !== "") {
        return locale.replace(/_/g, "-");
    }
    if (typeof navigator !== "undefined" && navigator.language) {
        return navigator.language;
    }
    return "zh-CN";
}

/** True for English locales (en, en-US, en_US, …). */
export function isEnglish(): boolean {
    return /^en\b|^en-/i.test(getLocale().replace(/_/g, "-"));
}

/** Export / preview language: labels inside the diagram follow the UI language. */
export function currentExportLang(): "zh" | "en" {
    return isEnglish() ? "en" : "zh";
}
