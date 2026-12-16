import { describe, expect, it } from "vitest";
import { createSampleModel } from "@/model/ddd/sample";
import { createEmptyModel, type Model } from "@/model/ddd/types";
import { buildDrawio, sanitizeFileName } from "@/model/drawio/export";
import { getLabels } from "@/model/drawio/labels";
import {
    buildExportDocument,
    contextIdForSelection,
    firstBlockingIssue,
    selectionForIssue,
    summarizeExport,
    viewForSelection
} from "@/ui/exportFlow";
import { validModel } from "../model/ddd/fixtures";

const NOW = "2026-12-16T05:30:00.000Z";

function contextsOnly(): Model {
    const model = createEmptyModel("只有上下文");
    model.contexts = [
        { id: "a", name: "A", type: "CORE" },
        { id: "b", name: "B", type: "SUPPORTING" }
    ];
    return model;
}

describe("summarizeExport", () => {
    it("summarizes the sample model as two pages with element counts", () => {
        expect(summarizeExport(createSampleModel())).toEqual({
            pages: ["context-map", "domain-model"],
            hasDomain: true,
            contextCount: 4,
            relationshipCount: 4,
            domainContextCount: 4,
            aggregateCount: 5,
            serviceCount: 2,
            referenceCount: 1
        });
    });

    it("reports one page and no domain content for a contexts-only model", () => {
        expect(summarizeExport(contextsOnly())).toEqual({
            pages: ["context-map"],
            hasDomain: false,
            contextCount: 2,
            relationshipCount: 0,
            domainContextCount: 0,
            aggregateCount: 0,
            serviceCount: 0,
            referenceCount: 0
        });
    });

    it("counts only contexts that own an aggregate or service on page 2", () => {
        const model = createEmptyModel("m");
        model.contexts = [
            { id: "a", name: "A", type: "CORE" },
            { id: "b", name: "B", type: "SUPPORTING" },
            { id: "empty", name: "Empty", type: "GENERIC" }
        ];
        model.aggregates = [
            { id: "agg", contextId: "a", name: "Agg", entities: [], valueObjects: [], events: [], repository: null }
        ];
        model.domainServices = [{ id: "svc", contextId: "b", name: "Svc", uses: [] }];
        const summary = summarizeExport(model);
        expect(summary.pages).toEqual(["context-map", "domain-model"]);
        expect(summary.domainContextCount).toBe(2);
        expect(summary.contextCount).toBe(3);
        expect(summary.aggregateCount).toBe(1);
        expect(summary.serviceCount).toBe(1);
    });
});

describe("firstBlockingIssue / buildExportDocument", () => {
    it("builds the same document as buildDrawio for the sample model (zh, legend on)", () => {
        const model = createSampleModel();
        const result = buildExportDocument(model, { includeLegend: true, lang: "zh", now: NOW });
        expect(result.ok).toBe(true);
        if (result.ok) {
            expect(result.fileName).toBe("电商订单系统.drawio");
            expect(result.pageCount).toBe(2);
            expect(result.xml).toBe(buildDrawio(model, { includeLegend: true, lang: "zh", now: NOW }).xml);
            expect(result.xml).toContain('id="legend-box"');
            expect(result.xml).toContain('id="legend-domain"');
            for (const warning of result.warnings) {
                expect(warning.severity).toBe("warning");
            }
        }
        expect(firstBlockingIssue(model)).toBeNull();
    });

    it("honours includeLegend=false and the English locale", () => {
        const model = createSampleModel();
        const noLegend = buildExportDocument(model, { includeLegend: false, lang: "zh", now: NOW });
        expect(noLegend.ok).toBe(true);
        if (noLegend.ok) {
            expect(noLegend.xml).toBe(buildDrawio(model, { includeLegend: false, lang: "zh", now: NOW }).xml);
            expect(noLegend.xml).not.toContain('id="legend-box"');
            expect(noLegend.xml).not.toContain('id="legend-domain"');
        }

        const en = buildExportDocument(model, { includeLegend: true, lang: "en_US", now: NOW });
        expect(en.ok).toBe(true);
        if (en.ok) {
            expect(en.xml).toBe(buildDrawio(model, { includeLegend: true, lang: "en_US", now: NOW }).xml);
            expect(en.xml).toContain('name="Context Map"');
            expect(en.xml).toContain('name="Domain Model"');
            expect(en.fileName).toBe("电商订单系统.drawio"); // user data is never translated
        }
    });

    it("exports a single page when there is no domain-model content", () => {
        const result = buildExportDocument(contextsOnly(), { includeLegend: true, lang: "zh", now: NOW });
        expect(result.ok).toBe(true);
        if (result.ok) {
            expect(result.pageCount).toBe(1);
            expect(result.xml).not.toContain('id="domain-model"');
            expect(result.xml.match(/<diagram /g)).toHaveLength(1);
        }
    });

    it("sanitizes the file name (illegal chars → spaces, fallback ddd-model.drawio)", () => {
        const model = contextsOnly();
        model.name = '电商:订单/系统*?"<>|  v2';
        const named = buildExportDocument(model, { includeLegend: true, lang: "zh", now: NOW });
        expect(named.ok).toBe(true);
        if (named.ok) {
            expect(named.fileName).toBe(sanitizeFileName(model.name, getLabels("zh")));
            expect(named.fileName).toBe("电商 订单 系统 v2.drawio");
        }

        const dots = contextsOnly();
        dots.name = "...";
        const fallback = buildExportDocument(dots, { includeLegend: true, lang: "zh", now: NOW });
        expect(fallback.ok).toBe(true);
        if (fallback.ok) {
            expect(fallback.fileName).toBe("ddd-model.drawio");
        }
    });

    it("blocks on hard validation errors and reports the first issue", () => {
        const model = createSampleModel();
        model.relationships[0].toContextId = model.relationships[0].fromContextId;
        const result = buildExportDocument(model, { includeLegend: true, lang: "zh", now: NOW });
        expect(result.ok).toBe(false);
        if (!result.ok) {
            expect(result.code).toBe("INVALID_MODEL");
            expect(result.firstIssue?.code).toBe("relationship.fromTo.same");
            expect(result.message).toBe("关系的两端不能是同一个上下文");
        }
        expect(firstBlockingIssue(model)?.code).toBe("relationship.fromTo.same");
    });

    it("blocks an empty model (nothing to export)", () => {
        const result = buildExportDocument(createEmptyModel("空"), { includeLegend: true, lang: "zh", now: NOW });
        expect(result.ok).toBe(false);
        if (!result.ok) {
            expect(result.code).toBe("INVALID_MODEL");
            expect(result.firstIssue?.code).toBe("model.empty");
        }
    });

    it("blocks when the model name is empty", () => {
        const model = validModel();
        model.name = "   ";
        const result = buildExportDocument(model, { includeLegend: true, lang: "zh", now: NOW });
        expect(result.ok).toBe(false);
        if (!result.ok) {
            expect(result.firstIssue?.code).toBe("model.name.required");
        }
    });
});

describe("selectionForIssue (locate the first error)", () => {
    it("maps relationship, context and model issues", () => {
        const model = createSampleModel();
        expect(selectionForIssue(model, { severity: "error", code: "x", path: "relationships[1].fromContextId", message: "" })).toEqual({
            kind: "relationship",
            id: "rel-2"
        });
        expect(selectionForIssue(model, { severity: "error", code: "x", path: "contexts[2].name", message: "" })).toEqual({
            kind: "context",
            id: "ctx-inventory"
        });
        expect(selectionForIssue(model, { severity: "error", code: "x", path: "name", message: "" })).toBeNull();
        expect(selectionForIssue(model, { severity: "error", code: "x", path: "model", message: "" })).toBeNull();
        expect(selectionForIssue(model, { severity: "error", code: "x", path: "relationships[99]", message: "" })).toBeNull();
    });

    it("maps aggregate and member issues", () => {
        const model = createSampleModel();
        expect(selectionForIssue(model, { severity: "error", code: "x", path: "aggregates[1].name", message: "" })).toEqual({
            kind: "aggregate",
            id: "agg-customer"
        });
        expect(selectionForIssue(model, { severity: "error", code: "x", path: "aggregates[0].contextId", message: "" })).toEqual({
            kind: "aggregate",
            id: "agg-order"
        });
        expect(selectionForIssue(model, { severity: "error", code: "x", path: "aggregates[0].entities[0].name", message: "" })).toEqual({
            kind: "entity",
            id: "ent-order-item",
            agg: "agg-order"
        });
        expect(selectionForIssue(model, { severity: "error", code: "x", path: "aggregates[0].valueObjects[0].name", message: "" })).toEqual({
            kind: "vo",
            id: "vo-address",
            agg: "agg-order"
        });
        expect(selectionForIssue(model, { severity: "error", code: "x", path: "aggregates[0].events[1].name", message: "" })).toEqual({
            kind: "event",
            id: "ev-order-paid",
            agg: "agg-order"
        });
        // an out-of-range member index falls back to the aggregate itself
        expect(selectionForIssue(model, { severity: "error", code: "x", path: "aggregates[0].entities[9].name", message: "" })).toEqual({
            kind: "aggregate",
            id: "agg-order"
        });
    });

    it("maps service and reference issues", () => {
        const model = createSampleModel();
        expect(selectionForIssue(model, { severity: "error", code: "x", path: "domainServices[1].uses[0]", message: "" })).toEqual({
            kind: "service",
            id: "svc-allocation"
        });
        expect(selectionForIssue(model, { severity: "error", code: "x", path: "aggregateReferences[0].toAggregateId", message: "" })).toEqual({
            kind: "reference",
            id: "ref-1"
        });
    });

    it("tells which view / context shows a selection", () => {
        expect(viewForSelection({ kind: "context", id: "c" })).toBe("map");
        expect(viewForSelection({ kind: "relationship", id: "r" })).toBe("map");
        expect(viewForSelection({ kind: "aggregate", id: "a" })).toBe("domain");
        expect(viewForSelection({ kind: "service", id: "s" })).toBe("domain");

        const model = createSampleModel();
        expect(contextIdForSelection(model, { kind: "aggregate", id: "agg-stock" })).toBe("ctx-inventory");
        expect(contextIdForSelection(model, { kind: "service", id: "svc-allocation" })).toBe("ctx-inventory");
        expect(contextIdForSelection(model, { kind: "reference", id: "ref-1" })).toBe("ctx-order");
        expect(contextIdForSelection(model, { kind: "entity", id: "ent-order-item", agg: "agg-order" })).toBe("ctx-order");
        expect(contextIdForSelection(model, { kind: "aggregate", id: "missing" })).toBeNull();
    });
});
