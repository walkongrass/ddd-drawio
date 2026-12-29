import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { noun, setMessages } from "@/i18n";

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
        // 0.12.0: 700 keys (604 from 0.11.0 + 96 sequence keys, v1.17 §25.7 AC-459) + D2 UI additions
        // (3 short kind labels, zero-count, ref badge, tree sub label, 4 toolbar titles) = 710.
        // 0.13.0: +22 new keys (v1.18 §26.6.2: merge sample + quick sequence linking / layout) = 732.
        // 0.14.0: +4 new keys (v1.19 §27.9: white-paper canvas fill section) = 736.
        // 0.15.0 D2: +5 new keys (v1.20 §28.9: sequence lifeline extension label / hint / placeholder + two toasts) = 741.
        // 0.15.0 D3: +2 new keys (v1.20 §28.9: toastMarqueeSelected / toastMarqueeEmpty) = 743.
        // 0.15.0 D4: +1 new key (v1.20 §28.9 / AC-540: multiSelectedHintSeq, sequence-view multi hint) = 744.
        // 0.15.0 D5: +4 new keys (v1.20 §28.9 + v1.21 §28.13 E: helpH5V14L / helpV14L_1 / helpV14L_2 / helpFoot13) = 748.
        expect(Object.keys(zh).length).toBe(748);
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
        for (const dir of ["src/ui", "src/stores"]) {
            for (const file of sourceFiles(dir)) {
                const text = readFileSync(file, "utf8");
                for (const match of text.matchAll(/\b(?:t|tf)\(\s*"([^"]+)"/g)) {
                    used.add(match[1]);
                }
            }
        }
        const missing = [...used].filter((key) => !(key in zh)).sort();
        expect(missing).toEqual([]);
        expect(used.size).toBeGreaterThan(80);
    });

    it("covers dynamic relation / multiplicity keys", () => {
        for (const kind of ["INHERITANCE", "REALIZATION", "ASSOCIATION", "DIRECTED_ASSOCIATION", "AGGREGATION", "COMPOSITION", "DEPENDENCY"]) {
            for (const prefix of ["relLabel.", "relShort.", "relDesc."]) {
                expect(zh[prefix + kind], prefix + kind).toBeTruthy();
                expect(en[prefix + kind], "en " + prefix + kind).toBeTruthy();
            }
        }
        for (const kind of ["ASSOCIATION", "INCLUDE", "EXTEND", "GENERALIZATION"]) {
            for (const prefix of ["ucRelLabel.", "ucRelDesc."]) {
                expect(zh[prefix + kind], prefix + kind).toBeTruthy();
                expect(en[prefix + kind], "en " + prefix + kind).toBeTruthy();
            }
        }
        for (const key of [
            "multDescNone",
            "multDesc1",
            "multDesc01",
            "multDesc0Star",
            "multDesc1Star",
            "multDescStar",
            "multCustom"
        ]) {
            expect(key in zh, `zh ${key}`).toBe(true);
            expect(key in en, `en ${key}`).toBe(true);
        }
    });

    it("has no diagram-type tab / placeholder keys or copy (AC-34)", () => {
        const removed = [
            "diagramTabsAria",
            "tabClass",
            "tabClassTitle",
            "tabActivity",
            "tabActivityTitle",
            "tabSequence",
            "tabSequenceTitle",
            "tabSoon",
            "futureDisabledSampleTitle",
            "futureDisabledExportTitle",
            "futureBadge",
            "futureBack",
            "futureNote",
            "helpH5Future",
            "helpFuture1",
            "helpFuture2"
        ];
        for (const key of removed) {
            expect(key in zh, `zh should not have ${key}`).toBe(false);
            expect(key in en, `en should not have ${key}`).toBe(false);
        }
        for (const key of [...Object.keys(zh), ...Object.keys(en)]) {
            expect(/^(future|tab)/.test(key), `placeholder key left: ${key}`).toBe(false);
        }
        for (const [lang, dict] of [
            ["zh", zh],
            ["en", en]
        ] as const) {
            for (const [key, value] of Object.entries(dict)) {
                // v0.12.0 adds real sequence diagrams (规格 v1.17 §25); only the other future-only kinds stay forbidden.
                for (const forbidden of ["活动图", "即将支持", "后续版本规划", "Activity Diagram", "Coming soon", "Roadmap", "coming soon"]) {
                    expect(value, `${lang} ${key} still mentions ${forbidden}`).not.toContain(forbidden);
                }
            }
        }
    });

    it("includes the plugin entry / command keys read by SiYuan langKey lookup", () => {
        for (const key of ["openPanel", "exportDrawio", "topBarTitle", "panelTitle"]) {
            expect(zh[key], key).toBeTruthy();
            expect(en[key], key).toBeTruthy();
        }
        expect(zh.openPanel).toBe("打开 UML-DDD 面板");
        expect(zh.exportDrawio).toBe("导出 Draw.io (.drawio)");
    });

    it("resolves one|many noun forms: English inflects, Chinese keeps the same word", () => {
        try {
            setMessages(en, "en_US");
            expect(noun("treeNounInterface", 0)).toBe("interfaces");
            expect(noun("treeNounInterface", 1)).toBe("interface");
            expect(noun("treeNounInterface", 3)).toBe("interfaces");
            expect(noun("exportNounPackage", 1)).toBe("bounded context");
            expect(noun("exportNounAttribute", 12)).toBe("attributes");

            setMessages(zh, "zh_CN");
            expect(noun("treeNounPackage", 1)).toBe("限界上下文");
            expect(noun("treeNounPackage", 3)).toBe("限界上下文");
            expect(noun("exportNounInterface", 1)).toBe("个接口");
            expect(noun("exportNounInterface", 2)).toBe("个接口");
        } finally {
            setMessages({}, "");
        }
    });
});
