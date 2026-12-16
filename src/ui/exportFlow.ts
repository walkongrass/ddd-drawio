import type { Selection } from "@/model/ddd/operations";
import type { Model } from "@/model/ddd/types";
import { validateModel, type ValidationIssue } from "@/model/ddd/validate";
import { ExportError, buildDrawio } from "@/model/drawio/export";
import { validateDrawioXml } from "@/model/drawio/validateXml";

/**
 * Pure helpers behind the export flow (product plan v4 §4 / technical plan
 * v1.5 §4.5): page summary for the dialog, the validated document build used
 * before saving, and mapping the first validation error back to the model
 * object the panel should select.
 */

export type ExportPageId = "context-map" | "domain-model";

export interface ExportSummary {
    pages: ExportPageId[];
    hasDomain: boolean;
    contextCount: number;
    relationshipCount: number;
    /** Contexts that actually appear on page 2 (they own an aggregate or service). */
    domainContextCount: number;
    aggregateCount: number;
    serviceCount: number;
    referenceCount: number;
}

/** First hard validation error blocking the export, or null when the model may be exported. */
export function firstBlockingIssue(model: Model): ValidationIssue | null {
    return validateModel(model).find((issue) => issue.severity === "error") ?? null;
}

/** Page list and element counts shown in the export dialog, computed live from the model. */
export function summarizeExport(model: Model): ExportSummary {
    const contexts = model.contexts ?? [];
    const relationships = model.relationships ?? [];
    const aggregates = model.aggregates ?? [];
    const services = model.domainServices ?? [];
    const references = model.aggregateReferences ?? [];
    const hasDomain = aggregates.length > 0 || services.length > 0;

    const pages: ExportPageId[] = [];
    if (contexts.length > 0) {
        pages.push("context-map");
    }
    if (hasDomain) {
        pages.push("domain-model");
    }

    const domainOwners = new Set<string>();
    for (const aggregate of aggregates) {
        domainOwners.add(aggregate.contextId);
    }
    for (const service of services) {
        domainOwners.add(service.contextId);
    }
    const domainContextCount = contexts.filter((context) => domainOwners.has(context.id)).length;

    return {
        pages,
        hasDomain,
        contextCount: contexts.length,
        relationshipCount: relationships.length,
        domainContextCount,
        aggregateCount: aggregates.length,
        serviceCount: services.length,
        referenceCount: references.length
    };
}

export type ExportBuildFailureCode = "INVALID_MODEL" | "EMPTY_MODEL" | "INVALID_XML";

export interface ExportBuildFailure {
    ok: false;
    code: ExportBuildFailureCode;
    message: string;
    /** Present for INVALID_MODEL: the first blocking issue found by validateModel. */
    firstIssue?: ValidationIssue;
}

export interface ExportBuildSuccess {
    ok: true;
    xml: string;
    fileName: string;
    pageCount: number;
    /** Advisory validation issues (never block the export). */
    warnings: ValidationIssue[];
}

export type ExportBuildResult = ExportBuildSuccess | ExportBuildFailure;

export interface BuildExportOptions {
    includeLegend: boolean;
    lang?: string;
    now?: Date | string;
}

/**
 * Full export pre-flight and generation: runs the model validation gate
 * (hard errors block), builds the `.drawio` document and self-checks the XML
 * structure before anything is saved. Never throws.
 */
export function buildExportDocument(model: Model, options: BuildExportOptions): ExportBuildResult {
    const issues = validateModel(model);
    const firstError = issues.find((issue) => issue.severity === "error");
    if (firstError) {
        return { ok: false, code: "INVALID_MODEL", message: firstError.message, firstIssue: firstError };
    }

    let result: ReturnType<typeof buildDrawio>;
    try {
        result = buildDrawio(model, {
            includeLegend: options.includeLegend,
            lang: options.lang,
            now: options.now
        });
    } catch (error) {
        if (error instanceof ExportError) {
            return {
                ok: false,
                code: error.code === "EMPTY_MODEL" ? "EMPTY_MODEL" : "INVALID_MODEL",
                message: error.message
            };
        }
        return {
            ok: false,
            code: "EMPTY_MODEL",
            message: error instanceof Error ? error.message : String(error)
        };
    }

    const xmlIssues = validateDrawioXml(result.xml);
    if (xmlIssues.length > 0) {
        const first = xmlIssues[0];
        return {
            ok: false,
            code: "INVALID_XML",
            message: `生成的 XML 未通过自检：${first.message}`
        };
    }

    return {
        ok: true,
        xml: result.xml,
        fileName: result.fileName,
        pageCount: result.pageCount,
        warnings: issues.filter((issue) => issue.severity === "warning")
    };
}

/**
 * Maps a validation issue's indexed path to the model object the panel should
 * select ("定位到第一处"). Model-level issues (name, empty model) return null.
 */
export function selectionForIssue(model: Model, issue: ValidationIssue): Selection | null {
    const path = issue.path ?? "";

    const contextMatch = /^contexts\[(\d+)\]/.exec(path);
    if (contextMatch) {
        const context = model.contexts[Number(contextMatch[1])];
        return context ? { kind: "context", id: context.id } : null;
    }

    const relationshipMatch = /^relationships\[(\d+)\]/.exec(path);
    if (relationshipMatch) {
        const relationship = model.relationships[Number(relationshipMatch[1])];
        return relationship ? { kind: "relationship", id: relationship.id } : null;
    }

    const aggregateMatch = /^aggregates\[(\d+)\](?:\.(entities|valueObjects|events)\[(\d+)\])?/.exec(path);
    if (aggregateMatch) {
        const aggregate = model.aggregates[Number(aggregateMatch[1])];
        if (!aggregate) {
            return null;
        }
        const memberList = aggregateMatch[2];
        const memberIndex = aggregateMatch[3] === undefined ? -1 : Number(aggregateMatch[3]);
        if (memberList === "entities" && aggregate.entities[memberIndex]) {
            return { kind: "entity", id: aggregate.entities[memberIndex].id, agg: aggregate.id };
        }
        if (memberList === "valueObjects" && aggregate.valueObjects[memberIndex]) {
            return { kind: "vo", id: aggregate.valueObjects[memberIndex].id, agg: aggregate.id };
        }
        if (memberList === "events" && aggregate.events[memberIndex]) {
            return { kind: "event", id: aggregate.events[memberIndex].id, agg: aggregate.id };
        }
        return { kind: "aggregate", id: aggregate.id };
    }

    const serviceMatch = /^domainServices\[(\d+)\]/.exec(path);
    if (serviceMatch) {
        const service = model.domainServices[Number(serviceMatch[1])];
        return service ? { kind: "service", id: service.id } : null;
    }

    const referenceMatch = /^aggregateReferences\[(\d+)\]/.exec(path);
    if (referenceMatch) {
        const reference = model.aggregateReferences[Number(referenceMatch[1])];
        return reference ? { kind: "reference", id: reference.id } : null;
    }

    return null;
}

/** The view that must be active to show the given selection. */
export function viewForSelection(selection: Selection): "map" | "domain" {
    return selection.kind === "context" || selection.kind === "relationship" ? "map" : "domain";
}

/** Context that owns a domain selection (needed when the selection lives in another context). */
export function contextIdForSelection(model: Model, selection: Selection): string | null {
    switch (selection.kind) {
        case "aggregate": {
            return model.aggregates.find((aggregate) => aggregate.id === selection.id)?.contextId ?? null;
        }
        case "entity":
        case "vo":
        case "event":
        case "repo": {
            return model.aggregates.find((aggregate) => aggregate.id === selection.agg)?.contextId ?? null;
        }
        case "service":
            return model.domainServices.find((service) => service.id === selection.id)?.contextId ?? null;
        case "reference":
            return model.aggregateReferences.find((reference) => reference.id === selection.id)?.contextId ?? null;
        default:
            return null;
    }
}
