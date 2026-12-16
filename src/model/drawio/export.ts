import type { Model } from "@/model/ddd/types";
import { CONTEXT_MAP_PAGE_ID, buildContextMapPage } from "./contextMap";
import { DOMAIN_MODEL_PAGE_ID, buildDomainModelPage } from "./domainModel";
import { getLabels, resolveLang, type DrawioLabels, type ExportLang } from "./labels";
import { layoutContextMap, layoutDomainModel } from "./layout";
import { buildMxfile, type DiagramSpec } from "./xml";

export class ExportError extends Error {
    readonly code: string;

    constructor(code: string, message: string) {
        super(message);
        this.name = "ExportError";
        this.code = code;
    }
}

export interface DrawioExportOptions {
    /** Include the legend on both pages (default true). */
    includeLegend?: boolean;
    /** SiYuan UI locale (zh* → zh, everything else → en). */
    lang?: string;
    /** Injectable timestamp for mxfile@modified (golden tests pass a constant). */
    now?: Date | string;
}

export interface ExportPageMeta {
    id: "context-map" | "domain-model";
    name: string;
}

export interface ExportPageInfo extends ExportPageMeta {
    width: number;
    height: number;
}

export interface DrawioExportResult {
    xml: string;
    fileName: string;
    pageCount: number;
    pages: ExportPageInfo[];
    lang: ExportLang;
    includeLegend: boolean;
    labels: DrawioLabels;
}

/** Which pages exist for this model (has data → page; at most two). */
export function exportPages(model: Pick<Model, "contexts" | "aggregates" | "domainServices">, lang?: string): ExportPageMeta[] {
    const labels = getLabels(lang);
    const pages: ExportPageMeta[] = [];
    if ((model.contexts ?? []).length > 0) {
        pages.push({ id: CONTEXT_MAP_PAGE_ID, name: labels.pageContextMap });
    }
    if ((model.aggregates ?? []).length > 0 || (model.domainServices ?? []).length > 0) {
        pages.push({ id: DOMAIN_MODEL_PAGE_ID, name: labels.pageDomainModel });
    }
    return pages;
}

/** True when the model has contexts but no domain-model content (1-page export hint). */
export function isDomainModelEmpty(model: Pick<Model, "contexts" | "aggregates" | "domainServices">): boolean {
    return (
        (model.contexts ?? []).length > 0 &&
        (model.aggregates ?? []).length === 0 &&
        (model.domainServices ?? []).length === 0
    );
}

/**
 * Sanitizes the model name into a `.drawio` file name (technical plan §4.5):
 * `\ / : * ? " < > |` and control characters become spaces, whitespace runs
 * collapse, trailing dots/spaces are stripped, length is capped at 80 chars,
 * and an empty result falls back to `ddd-model`.
 */
export function sanitizeFileName(name: string, labels?: DrawioLabels): string {
    const fallback = labels?.defaultFileName ?? getLabels("zh").defaultFileName;
    let base = String(name ?? "")
        // eslint-disable-next-line no-control-regex
        .replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .replace(/[. ]+$/g, "");
    if (base === "") {
        base = fallback;
    }
    const chars = Array.from(base);
    if (chars.length > 80) {
        base = chars.slice(0, 80).join("").replace(/[. ]+$/g, "");
    }
    if (base === "") {
        base = fallback;
    }
    return `${base}.drawio`;
}

function modifiedStamp(now: Date | string | undefined): string {
    if (typeof now === "string") {
        return now;
    }
    return (now ?? new Date()).toISOString();
}

/**
 * Builds the uncompressed `.drawio` document for a model. Byte-identical for
 * identical input and options (pass a fixed `now` in tests).
 */
export function buildDrawio(model: Model, options: DrawioExportOptions = {}): DrawioExportResult {
    const includeLegend = options.includeLegend !== false;
    const lang = resolveLang(options.lang);
    const labels = getLabels(lang);
    const pageMetas = exportPages(model, lang);
    if (pageMetas.length === 0) {
        throw new ExportError("EMPTY_MODEL", "模型为空：没有可导出的页面");
    }

    const diagrams: DiagramSpec[] = [];
    const pages: ExportPageInfo[] = [];

    if (pageMetas.some((page) => page.id === CONTEXT_MAP_PAGE_ID)) {
        const layout = layoutContextMap(model, { includeLegend });
        const diagram = buildContextMapPage(model, { includeLegend, labels, layout });
        diagrams.push(diagram);
        pages.push({ id: CONTEXT_MAP_PAGE_ID, name: diagram.name, width: diagram.width, height: diagram.height });
    }
    if (pageMetas.some((page) => page.id === DOMAIN_MODEL_PAGE_ID)) {
        const layout = layoutDomainModel(model, { includeLegend, labels });
        const diagram = buildDomainModelPage(model, { includeLegend, labels, layout });
        diagrams.push(diagram);
        pages.push({ id: DOMAIN_MODEL_PAGE_ID, name: diagram.name, width: diagram.width, height: diagram.height });
    }

    const xml = buildMxfile({ modified: modifiedStamp(options.now), diagrams });
    return {
        xml,
        fileName: sanitizeFileName(model.name, labels),
        pageCount: pages.length,
        pages,
        lang,
        includeLegend,
        labels
    };
}
