/**
 * Single-page export pipeline for the UML class diagram (product spec v1.1
 * §6): validation gate issues, deterministic .drawio generation, file-name
 * sanitizing and the summary counts shown in the export dialog.
 */

import { modelCounts } from "@/model/uml/sample";
import type { Model } from "@/model/uml/types";
import { EMPTY_MODEL_MESSAGE as GATE_EMPTY_MODEL_MESSAGE, validateModel, type ValidationIssue } from "@/model/uml/validate";
import { buildClassDiagramXml } from "./classDiagram";
import type { ClassLayout } from "./classLayout";
import type { ExportLang } from "./umlLabels";

/** Spec v1.10 §20.8.4: empty-model gate text (triggered only when both diagrams are empty). */
export const EMPTY_MODEL_MESSAGE = GATE_EMPTY_MODEL_MESSAGE;

export class ClassExportError extends Error {
    readonly code: string;

    constructor(message: string, code: string) {
        super(message);
        this.name = "ClassExportError";
        this.code = code;
    }
}

/**
 * Sanitizes the model name into a .drawio file name (spec §6.3):
 * - replace [\ / : * ? " < > |] and control characters with a space;
 * - collapse whitespace, trim, drop trailing dots/spaces;
 * - empty → "uml-class-diagram";
 * - truncate to 80 Unicode code points, drop trailing dots/spaces again;
 * - append ".drawio".
 */
export function sanitizeFileName(name: string): string {
    let base = String(name ?? "")
        // eslint-disable-next-line no-control-regex
        .replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .replace(/[. ]+$/g, "");
    if (base === "") {
        base = "uml-class-diagram";
    }
    const chars = Array.from(base);
    if (chars.length > 80) {
        base = chars
            .slice(0, 80)
            .join("")
            .replace(/[. ]+$/g, "");
    }
    return `${base}.drawio`;
}

export interface ClassExportCounts {
    packages: number;
    classes: number;
    interfaces: number;
    attributes: number;
    methods: number;
    relations: number;
    notes: number;
}

export interface ClassExportResult {
    xml: string;
    width: number;
    height: number;
    fileName: string;
    counts: ClassExportCounts;
    layout: ClassLayout;
}

export interface ClassExportOptions {
    lang?: ExportLang;
    /** Injected clock (tests pass a fixed date). */
    now?: Date;
}

export interface ExportGateResult {
    ok: boolean;
    issues: ValidationIssue[];
    first: ValidationIssue | null;
    /** Toast text for the gate: "无法导出：{第一条原因}" or "" when clean. */
    toast: string;
}

/** Validation gate for the export button (spec §6.1). */
export function checkExportGate(model: Model): ExportGateResult {
    const issues = validateModel(model);
    const first = issues.length > 0 ? issues[0] : null;
    return { ok: first === null, issues, first, toast: first ? `无法导出：${first.message}` : "" };
}

/**
 * Full export: builds the single-page XML, file name, page size, counts and
 * layout. Throws ClassExportError("EMPTY_MODEL") for an empty model (no
 * packages and no classifiers). Callers run `checkExportGate` first.
 */
export function exportClassDiagram(model: Model, options: ClassExportOptions = {}): ClassExportResult {
    if (model.packages.length === 0 && model.classifiers.length === 0) {
        throw new ClassExportError(EMPTY_MODEL_MESSAGE, "EMPTY_MODEL");
    }
    const lang: ExportLang = options.lang ?? "zh";
    const now = options.now ?? new Date();
    const build = buildClassDiagramXml(model, { lang, modified: now.toISOString() });
    return {
        xml: build.xml,
        width: build.width,
        height: build.height,
        fileName: sanitizeFileName(model.name),
        counts: modelCounts(model),
        layout: build.layout
    };
}
