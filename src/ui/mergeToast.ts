/**
 * 0.13.0 fix (task #154, F2): builds the `toastSampleMerged` text from the localized template's own
 * clauses so zero-count items are omitted without cross-language punctuation regexes.
 *
 * zh: 已并入示例（新增 {pkg} 个限界上下文、{cls} 个类 / 接口、…、{seq} 张时序图；已有图形未改动）
 * en: Sample merged ({pkg} bounded contexts, {cls} classes / interfaces, …, {seq} sequence diagrams added; existing shapes untouched)
 *
 * The parenthesised body is split on the template's own clause separator (`、` for zh, `, ` for en);
 * the part after `；` / `;` is the trailing sentence. Clauses whose placeholder count is 0 are
 * dropped and the kept ones are joined back with the same separator, so no separator is ever left
 * dangling and no clause is ever swallowed. When every count is 0 the count list (and the lead-in
 * 「新增 」 / trailing " added") is dropped and only the trailing sentence remains.
 */

export interface MergeToastCounts {
    pkg: number;
    cls: number;
    rel: number;
    uc: number;
    seq: number;
}

const COUNT_KEYS = ["pkg", "cls", "rel", "uc", "seq"] as const;

function placeholdersOf(clause: string): string[] {
    return Array.from(clause.matchAll(/\{(\w+)\}/g), (match) => match[1]);
}

function isCountClause(clause: string): boolean {
    const names = placeholdersOf(clause);
    return names.length > 0 && names.every((name) => (COUNT_KEYS as readonly string[]).includes(name));
}

function countOf(counts: MergeToastCounts, name: string): number {
    return (counts as unknown as Record<string, number>)[name] ?? 0;
}

/** Fills every `{name}` placeholder from `counts`; unknown names stay untouched. */
function fill(template: string, counts: MergeToastCounts): string {
    return template.replace(/\{(\w+)\}/g, (match, name: string) => {
        const value = (counts as unknown as Record<string, number>)[name];
        return value === undefined ? match : String(value);
    });
}

export function formatMergeToast(template: string, counts: MergeToastCounts): string {
    const zh = template.includes("（");
    const open = zh ? template.indexOf("（") : template.indexOf("(");
    const closeChar = zh ? "）" : ")";
    const close = open >= 0 ? template.indexOf(closeChar, open) : -1;
    if (open < 0 || close < 0) {
        return fill(template, counts);
    }
    const head = template.slice(0, open + 1);
    const inside = template.slice(open + 1, close);
    const after = template.slice(close + 1);
    // The count list ends at the template's own sentence separator (； / ;).
    const tailAt = inside.indexOf(zh ? "；" : ";");
    if (tailAt < 0) {
        // Not the merge-toast shape: plain substitution only.
        return fill(template, counts);
    }
    const listPart = inside.slice(0, tailAt);
    const tailPart = inside.slice(tailAt + 1);

    const sep = zh ? "、" : ", ";
    const clauses = listPart.split(sep);
    if (!clauses.some(isCountClause)) {
        return fill(template, counts);
    }
    // Lead-in before the first clause: zh 「新增 」; en has none (it carries " added" after the last clause).
    const lead = zh ? "新增 " : "";
    const clausesWithoutLead = zh && clauses[0].startsWith(lead) ? [clauses[0].slice(lead.length), ...clauses.slice(1)] : clauses;
    const kept = clausesWithoutLead
        .filter((clause) => !isCountClause(clause) || placeholdersOf(clause).every((name) => countOf(counts, name) > 0))
        .map((clause) => clause.replace(/\s+added$/, "").trimEnd())
        .filter((clause) => clause.trim() !== "");

    if (kept.length === 0) {
        // All counts are 0: keep only the trailing sentence, without a leading separator / stray space.
        const tail = zh ? tailPart : tailPart.replace(/^\s+/, "");
        return fill(head + tail + closeChar + after, counts);
    }
    const list = (zh ? lead : "") + kept.join(sep) + (zh ? "" : " added");
    const tail = zh ? tailPart : tailPart;
    return fill(head + list + (zh ? "；" : ";") + tail + closeChar + after, counts);
}
