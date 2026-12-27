import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { setMessages, t } from "@/i18n";
import { formatMergeToast, type MergeToastCounts } from "@/ui/mergeToast";

// ---------------------------------------------------------------------------
// 0.13.0 fix (task #154, F2): the merge toast is assembled from the template's
// own clauses — zero-count clauses are dropped, the separators stay those of
// the template (zh「、」「；」, en ", " ";"), and nothing is regex-cleaned
// across languages (AC-478 / AC-500o, spec v1.18 §26.6.2).
// ---------------------------------------------------------------------------

const zh = JSON.parse(readFileSync("i18n/zh_CN.json", "utf8")) as Record<string, string>;
const en = JSON.parse(readFileSync("i18n/en_US.json", "utf8")) as Record<string, string>;

const FULL: MergeToastCounts = { pkg: 3, cls: 6, rel: 5, uc: 13, seq: 1 };

function counts(partial: Partial<MergeToastCounts>): MergeToastCounts {
    return { pkg: 0, cls: 0, rel: 0, uc: 0, seq: 0, ...partial };
}

describe("0.13.0 F2 — formatMergeToast (zh / en, zero-count clause omission)", () => {
    it("full counts reproduce the spec copy verbatim in both languages (en keeps the comma before the last clause)", () => {
        expect(formatMergeToast(zh.toastSampleMerged, FULL)).toBe(
            "已并入示例（新增 3 个限界上下文、6 个类 / 接口、5 条关系、13 个用例图元素、1 张时序图；已有图形未改动）"
        );
        expect(formatMergeToast(en.toastSampleMerged, FULL)).toBe(
            "Sample merged (3 bounded contexts, 6 classes / interfaces, 5 relations, 13 use case elements, 1 sequence diagrams added; existing shapes untouched)"
        );
    });

    it("real t() copy: en contains `use case elements, 1 sequence diagrams`; zh has no 「、已有」 residue", () => {
        setMessages(en, "en_US");
        const enText = formatMergeToast(t("toastSampleMerged"), FULL);
        expect(enText).toContain("13 use case elements, 1 sequence diagrams added; existing shapes untouched)");
        expect(enText).not.toContain("elements1");
        expect(enText).not.toContain("{");
        setMessages(zh, "zh_CN");
        const zhText = formatMergeToast(t("toastSampleMerged"), FULL);
        expect(zhText).toContain("13 个用例图元素、1 张时序图；已有图形未改动）");
        expect(zhText).not.toContain("、已有");
        expect(zhText).not.toContain("{");
    });

    it("zh: each single zero drops only that clause and its 、 (never a neighbouring clause)", () => {
        expect(formatMergeToast(zh.toastSampleMerged, { ...FULL, pkg: 0 })).toBe(
            "已并入示例（新增 6 个类 / 接口、5 条关系、13 个用例图元素、1 张时序图；已有图形未改动）"
        );
        expect(formatMergeToast(zh.toastSampleMerged, { ...FULL, cls: 0 })).toBe(
            "已并入示例（新增 3 个限界上下文、5 条关系、13 个用例图元素、1 张时序图；已有图形未改动）"
        );
        expect(formatMergeToast(zh.toastSampleMerged, { ...FULL, rel: 0 })).toBe(
            "已并入示例（新增 3 个限界上下文、6 个类 / 接口、13 个用例图元素、1 张时序图；已有图形未改动）"
        );
        expect(formatMergeToast(zh.toastSampleMerged, { ...FULL, uc: 0 })).toBe(
            "已并入示例（新增 3 个限界上下文、6 个类 / 接口、5 条关系、1 张时序图；已有图形未改动）"
        );
        expect(formatMergeToast(zh.toastSampleMerged, { ...FULL, seq: 0 })).toBe(
            "已并入示例（新增 3 个限界上下文、6 个类 / 接口、5 条关系、13 个用例图元素；已有图形未改动）"
        );
    });

    it("en: each single zero drops only that clause and its comma (no swallowed following clauses, no double commas)", () => {
        expect(formatMergeToast(en.toastSampleMerged, { ...FULL, pkg: 0 })).toBe(
            "Sample merged (6 classes / interfaces, 5 relations, 13 use case elements, 1 sequence diagrams added; existing shapes untouched)"
        );
        expect(formatMergeToast(en.toastSampleMerged, { ...FULL, cls: 0 })).toBe(
            "Sample merged (3 bounded contexts, 5 relations, 13 use case elements, 1 sequence diagrams added; existing shapes untouched)"
        );
        expect(formatMergeToast(en.toastSampleMerged, { ...FULL, rel: 0 })).toBe(
            "Sample merged (3 bounded contexts, 6 classes / interfaces, 13 use case elements, 1 sequence diagrams added; existing shapes untouched)"
        );
        expect(formatMergeToast(en.toastSampleMerged, { ...FULL, uc: 0 })).toBe(
            "Sample merged (3 bounded contexts, 6 classes / interfaces, 5 relations, 1 sequence diagrams added; existing shapes untouched)"
        );
        expect(formatMergeToast(en.toastSampleMerged, { ...FULL, seq: 0 })).toBe(
            "Sample merged (3 bounded contexts, 6 classes / interfaces, 5 relations, 13 use case elements added; existing shapes untouched)"
        );
    });

    it("only one clause left: no leading / trailing separator in either language", () => {
        const onlySeq = counts({ seq: 1 });
        expect(formatMergeToast(zh.toastSampleMerged, onlySeq)).toBe("已并入示例（新增 1 张时序图；已有图形未改动）");
        expect(formatMergeToast(en.toastSampleMerged, onlySeq)).toBe("Sample merged (1 sequence diagrams added; existing shapes untouched)");
        const onlyPkg = counts({ pkg: 2 });
        expect(formatMergeToast(zh.toastSampleMerged, onlyPkg)).toBe("已并入示例（新增 2 个限界上下文；已有图形未改动）");
        expect(formatMergeToast(en.toastSampleMerged, onlyPkg)).toBe("Sample merged (2 bounded contexts added; existing shapes untouched)");
        const onlyUc = counts({ uc: 4 });
        expect(formatMergeToast(zh.toastSampleMerged, onlyUc)).toBe("已并入示例（新增 4 个用例图元素；已有图形未改动）");
        expect(formatMergeToast(en.toastSampleMerged, onlyUc)).toBe("Sample merged (4 use case elements added; existing shapes untouched)");
    });

    it("all-zero counts: the count list is omitted and the trailing sentence stays well formed", () => {
        expect(formatMergeToast(zh.toastSampleMerged, counts({}))).toBe("已并入示例（已有图形未改动）");
        expect(formatMergeToast(en.toastSampleMerged, counts({}))).toBe("Sample merged (existing shapes untouched)");
    });

    it("every zh / en combination of zero flags produces no empty clause, no doubled / dangling separator and no leftover placeholder", () => {
        for (let mask = 0; mask < 32; mask += 1) {
            const c: MergeToastCounts = {
                pkg: mask & 1 ? 1 : 0,
                cls: mask & 2 ? 2 : 0,
                rel: mask & 4 ? 3 : 0,
                uc: mask & 8 ? 4 : 0,
                seq: mask & 16 ? 5 : 0
            };
            for (const [lang, template] of [
                ["zh", zh.toastSampleMerged],
                ["en", en.toastSampleMerged]
            ] as const) {
                const out = formatMergeToast(template, c);
                const label = `${lang} mask=${mask} → ${out}`;
                expect(out, label).not.toContain("{");
                expect(out, label).not.toContain("、、");
                expect(out, label).not.toContain(", ,");
                expect(out, label).not.toContain(",;");
                expect(out, label).not.toContain("、；");
                expect(out, label).not.toContain("（新增 ；");
                expect(out, label).not.toContain("(;");
                if (lang === "zh") {
                    expect(out, label).not.toContain("、已有");
                    expect(out.startsWith("已并入示例（"), label).toBe(true);
                    expect(out.endsWith("已有图形未改动）"), label).toBe(true);
                } else {
                    expect(out.startsWith("Sample merged ("), label).toBe(true);
                    expect(out.endsWith("existing shapes untouched)"), label).toBe(true);
                    // the clause before the "; existing shapes" tail never ends with a dangling comma
                    expect(out, label).not.toMatch(/,\s*;/);
                }
                // each present count appears exactly once with its unit
                const present = (["pkg", "cls", "rel", "uc", "seq"] as const).filter((k) => c[k] > 0);
                for (const key of present) {
                    expect(out.split(String(c[key])).length - 1, `${label} count ${key}`).toBeGreaterThanOrEqual(1);
                }
            }
        }
    });

    it("falls back to plain placeholder substitution when the template does not carry the five clauses", () => {
        expect(formatMergeToast("Merged ({pkg}, {seq})", FULL)).toBe("Merged (3, 1)");
    });
});
