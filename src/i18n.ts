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
