import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const zh = JSON.parse(readFileSync("i18n/zh_CN.json", "utf8")) as Record<string, string>;
const en = JSON.parse(readFileSync("i18n/en_US.json", "utf8")) as Record<string, string>;

function placeholders(text: string): string[] {
    return Array.from(text.matchAll(/\{(\w+)\}/g), (match) => match[1]).sort();
}

function sourceFiles(dir: string): string[] {
    const files: string[] = [];
    for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) {
            files.push(...sourceFiles(full));
        } else if (/\.(ts|svelte)$/.test(entry)) {
            files.push(full);
        }
    }
    return files;
}

describe("i18n dictionaries (zh_CN / en_US)", () => {
    it("have exactly the same key set", () => {
        expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort());
        expect(Object.keys(zh).length).toBeGreaterThan(100);
    });

    it("have non-empty strings with matching placeholders", () => {
        for (const key of Object.keys(zh)) {
            expect(typeof zh[key], `zh ${key}`).toBe("string");
            expect(typeof en[key], `en ${key}`).toBe("string");
            expect(zh[key].trim(), `zh ${key}`).not.toBe("");
            expect(en[key].trim(), `en ${key}`).not.toBe("");
            expect(placeholders(en[key]), `placeholders of ${key}`).toEqual(placeholders(zh[key]));
        }
    });

    it("covers every literal key used by the UI source", () => {
        const used = new Set<string>();
        for (const file of sourceFiles("src")) {
            const text = readFileSync(file, "utf8");
            for (const match of text.matchAll(/\b(?:t|tf)\(\s*"([^"]+)"/g)) {
                used.add(match[1]);
            }
        }
        // dynamic link error keys: every failure code returned by canLink
        for (const code of [
            "node.missing",
            "self",
            "context.crossKind",
            "relationship.duplicate",
            "event.forbidden",
            "reference.crossContext",
            "reference.duplicate",
            "use.crossContext",
            "use.duplicate",
            "unsupported"
        ]) {
            used.add(`linkError.${code}`);
        }
        const missing = [...used].filter((key) => !(key in zh)).sort();
        expect(missing).toEqual([]);
        expect(used.size).toBeGreaterThan(80);
    });
});
