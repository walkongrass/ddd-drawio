/**
 * Project export pipeline (product spec v1.10 §20.8, AC-276–279): one .drawio mxfile holding
 * the class diagram page and / or the use case diagram page.
 *
 * Page rules (§20.8.1):
 * - class content + use case content → 2 pages: ① class-diagram 类图 ② use-case-diagram 用例图
 *   (en: Class Diagram / Use Case Diagram);
 * - class only → 1 class page, byte-identical to 0.6.0 (`exportClassDiagram`);
 * - use case only → 1 use-case page (no empty class page);
 * - both empty → ProjectExportError("EMPTY_MODEL").
 *
 * The whole project is regenerated on every export; manual changes in draw.io never flow back.
 */

import { modelCounts } from "@/model/uml/sample";
import { hasUseCaseContent, useCaseCounts } from "@/model/uml/useCase";
import type { Model } from "@/model/uml/types";
import { EMPTY_MODEL_MESSAGE, type ValidationIssue } from "@/model/uml/validate";
import { UML_MXFILE_AGENT, UML_MXFILE_HOST, UML_MXFILE_VERSION, buildClassDiagramLines } from "./classDiagram";
import type { ClassExportCounts } from "./classExport";
import { sanitizeFileName } from "./classExport";
import type { ClassLayout } from "./classLayout";
import { buildUseCaseDiagramLines } from "./useCaseDiagram";
import type { UseCaseLayoutInfo } from "./useCaseLayout";
import { umlLabels, type ExportLang } from "./umlLabels";
import { escapeAttr } from "./xml";

export { EMPTY_MODEL_MESSAGE };

export class ProjectExportError extends Error {
    readonly code: string;

    constructor(message: string, code: string) {
        super(message);
        this.name = "ProjectExportError";
        this.code = code;
    }
}

export interface UseCaseExportCounts {
    actors: number;
    useCases: number;
    boundaries: number;
    relations: number;
}

export type ExportPage =
    | { kind: "class"; name: string; width: number; height: number; counts: ClassExportCounts }
    | { kind: "useCase"; name: string; width: number; height: number; counts: UseCaseExportCounts };

export interface ProjectExportResult {
    xml: string;
    fileName: string;
    /** Primary page size: class page when present, else the use case page. */
    width: number;
    height: number;
    /** Class diagram counts (all zeros when the project has no class content). */
    counts: ClassExportCounts;
    /** Pages in output order (class first, then use case). */
    pages: ExportPage[];
    layout?: ClassLayout;
    useCaseLayout?: UseCaseLayoutInfo;
}

export interface ProjectExportOptions {
    lang?: ExportLang;
    /** Injected clock (tests pass a fixed date). */
    now?: Date;
}

function emptyClassCounts(): ClassExportCounts {
    return { packages: 0, classes: 0, interfaces: 0, attributes: 0, methods: 0, relations: 0, notes: 0 };
}

/**
 * Full project export: builds the 1–2 page mxfile, per-page summaries, file name and page
 * sizes. Throws ProjectExportError("EMPTY_MODEL") when both diagrams are empty; callers run
 * `checkExportGate` first.
 */
export function exportProjectDiagram(model: Model, options: ProjectExportOptions = {}): ProjectExportResult {
    const lang: ExportLang = options.lang ?? "zh";
    const modified = (options.now ?? new Date()).toISOString();
    const hasClass = model.packages.length > 0 || model.classifiers.length > 0;
    const useCase = model.useCase;
    const hasUseCase = !!useCase && hasUseCaseContent(useCase);
    if (!hasClass && !hasUseCase) {
        throw new ProjectExportError(EMPTY_MODEL_MESSAGE, "EMPTY_MODEL");
    }

    const pages: ExportPage[] = [];
    const lines: string[] = [];
    let layout: ClassLayout | undefined;
    let useCaseLayout: UseCaseLayoutInfo | undefined;

    if (hasClass) {
        const built = buildClassDiagramLines(model, { lang, modified });
        layout = built.layout;
        lines.push(...built.lines);
        pages.push({ kind: "class", name: umlLabels(lang).diagramName, width: built.width, height: built.height, counts: modelCounts(model) });
    }
    if (hasUseCase && useCase) {
        const built = buildUseCaseDiagramLines(useCase, { lang });
        useCaseLayout = built.layout;
        lines.push(...built.lines);
        pages.push({ kind: "useCase", name: built.name, width: built.width, height: built.height, counts: useCaseCounts(useCase) });
    }

    const out: string[] = ['<?xml version="1.0" encoding="UTF-8"?>'];
    out.push(
        `<mxfile host="${UML_MXFILE_HOST}" modified="${escapeAttr(modified)}" agent="${UML_MXFILE_AGENT}" version="${UML_MXFILE_VERSION}" type="device">`
    );
    out.push(...lines);
    out.push("</mxfile>");
    const xml = `${out.join("\n")}\n`;
    const primary = pages[0];
    return {
        xml,
        fileName: sanitizeFileName(model.name),
        width: primary.width,
        height: primary.height,
        counts: hasClass ? modelCounts(model) : emptyClassCounts(),
        pages,
        layout,
        useCaseLayout
    };
}

/** Where a gate issue lives: which diagram must be activated and which object selected. */
export interface ExportIssueTarget {
    diagram: "class" | "useCase";
    selection: {
        type: "package" | "classifier" | "relation" | "note" | "actor" | "boundary" | "usecase";
        id: string;
    };
}

/**
 * Locates the first export-gate issue across both diagrams (§20.8.4 / AC-278): class issues
 * target the class diagram selection, use case issues target the use case diagram selection
 * (`actor` / `usecase` / `boundary` / `relation`). Model-level issues (empty model / project
 * name) have no object → null. Callers switch the active view first when needed (D2 wiring).
 */
export function exportIssueTarget(issue: ValidationIssue | null): ExportIssueTarget | null {
    if (!issue || !issue.ownerId) {
        return null;
    }
    const id = issue.ownerId;
    switch (issue.ownerKind) {
        case "package":
            return { diagram: "class", selection: { type: "package", id } };
        case "classifier":
            return { diagram: "class", selection: { type: "classifier", id } };
        case "relation":
            return { diagram: "class", selection: { type: "relation", id } };
        case "note":
            return { diagram: "class", selection: { type: "note", id } };
        case "ucActor":
            return { diagram: "useCase", selection: { type: "actor", id } };
        case "ucUseCase":
            return { diagram: "useCase", selection: { type: "usecase", id } };
        case "ucBoundary":
            return { diagram: "useCase", selection: { type: "boundary", id } };
        case "ucRelation":
            return { diagram: "useCase", selection: { type: "relation", id } };
        default:
            return null;
    }
}
