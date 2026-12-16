import { describe, expect, it } from "vitest";
import { createEmptyModel, type Model } from "@/model/ddd/types";
import { canExport, firstErrorMessage, summarizeIssues, validateModel } from "@/model/ddd/validate";
import { clone, validModel } from "./fixtures";

function codes(model: Model, severity?: "error" | "warning"): string[] {
    return validateModel(model)
        .filter((issue) => severity === undefined || issue.severity === severity)
        .map((issue) => issue.code);
}

function errorCodes(model: Model): string[] {
    return codes(model, "error");
}

function warningCodes(model: Model): string[] {
    return codes(model, "warning");
}

describe("validateModel — baseline", () => {
    it("accepts a fully valid model with no issues at all", () => {
        expect(validateModel(validModel())).toEqual([]);
    });

    it("exposes helpers built on the issue list", () => {
        const model = createEmptyModel("空模型");
        const issues = validateModel(model);
        const summary = summarizeIssues(issues);
        expect(summary.errors.map((issue) => issue.code)).toEqual(["model.empty"]);
        expect(summary.warnings).toEqual([]);
        expect(canExport(model)).toBe(false);
        expect(firstErrorMessage(model)).toBe(summary.errors[0].message);

        const ok = validModel();
        expect(canExport(ok)).toBe(true);
        expect(firstErrorMessage(ok)).toBe("");
    });

    it("reports errors with a severity, stable code, path and owner id", () => {
        const model = validModel();
        model.contexts[0].name = "  ";
        const issue = validateModel(model).find((item) => item.code === "name.required");
        expect(issue).toMatchObject({
            severity: "error",
            code: "name.required",
            path: "contexts[0].name",
            ownerId: "ctx-order"
        });
        expect(issue?.message).toContain("上下文");
    });
});

describe("validateModel — hard errors", () => {
    it("requires a model name of at most 60 characters", () => {
        const missing = validModel();
        missing.name = "   ";
        expect(errorCodes(missing)).toEqual(["model.name.required"]);

        const ok = validModel();
        ok.name = "模".repeat(60);
        expect(errorCodes(ok)).toEqual([]);

        const long = validModel();
        long.name = "模".repeat(61);
        expect(errorCodes(long)).toEqual(["model.name.tooLong"]);
    });

    it("requires non-empty ids that are unique across the whole model", () => {
        const missing = validModel();
        missing.aggregates[0].entities[0].id = "";
        expect(errorCodes(missing)).toEqual(["id.required"]);

        const dupWithContext = validModel();
        dupWithContext.aggregates[0].events.push({ id: "ctx-order", name: "串号事件" });
        expect(errorCodes(dupWithContext)).toEqual(["id.duplicate"]);

        const dupNested = validModel();
        dupNested.aggregates[0].valueObjects[0].id = "ent-order-line";
        expect(errorCodes(dupNested)).toEqual(["id.duplicate"]);

        const dupRelationship = validModel();
        dupRelationship.relationships[0].id = "svc-pricing";
        expect(errorCodes(dupRelationship)).toEqual(["id.duplicate"]);
    });

    it.each([
        ["context", (m: Model) => (m.contexts[0].name = " ")],
        ["aggregate", (m: Model) => (m.aggregates[0].name = " ")],
        ["entity", (m: Model) => (m.aggregates[0].entities[0].name = " ")],
        ["value object", (m: Model) => (m.aggregates[0].valueObjects[0].name = " ")],
        ["event", (m: Model) => (m.aggregates[0].events[0].name = " ")],
        ["repository", (m: Model) => (m.aggregates[0].repository = { name: " " })],
        ["service", (m: Model) => (m.domainServices[0].name = " ")]
    ])("requires a non-empty %s name", (_kind, mutate) => {
        const model = validModel();
        mutate(model);
        expect(errorCodes(model)).toEqual(["name.required"]);
    });

    it.each([
        ["context", (m: Model) => (m.contexts[0].name = "名".repeat(41))],
        ["aggregate", (m: Model) => (m.aggregates[0].name = "名".repeat(41))],
        ["entity", (m: Model) => (m.aggregates[0].entities[0].name = "名".repeat(41))],
        ["value object", (m: Model) => (m.aggregates[0].valueObjects[0].name = "名".repeat(41))],
        ["event", (m: Model) => (m.aggregates[0].events[0].name = "名".repeat(41))],
        ["repository", (m: Model) => (m.aggregates[0].repository = { name: "名".repeat(41) })],
        ["service", (m: Model) => (m.domainServices[0].name = "名".repeat(41))]
    ])("limits a %s name to 40 characters", (_kind, mutate) => {
        const model = validModel();
        mutate(model);
        expect(errorCodes(model)).toEqual(["name.tooLong"]);
        const atLimit = validModel();
        mutate(atLimit);
        // Swap the 41-char value with exactly 40 characters: still valid.
        const json = JSON.stringify(atLimit).replaceAll("名".repeat(41), "名".repeat(40));
        expect(errorCodes(JSON.parse(json) as Model)).toEqual([]);
    });

    it("rejects an invalid relation pattern", () => {
        const model = validModel();
        (model.relationships[0] as { pattern: string }).pattern = "MADE_UP";
        expect(errorCodes(model)).toEqual(["relationship.pattern.invalid"]);
    });

    it("validates relationship endpoints, self-links and duplicate pairs", () => {
        const missingFrom = validModel();
        missingFrom.relationships[0].toContextId = "ctx-unknown";
        expect(errorCodes(missingFrom)).toEqual(["relationship.to.missing"]);

        const missingTo = validModel();
        missingTo.relationships[0].fromContextId = "ctx-unknown";
        expect(errorCodes(missingTo)).toEqual(["relationship.from.missing"]);

        const self = validModel();
        self.relationships.push({
            id: "rel-self",
            fromContextId: "ctx-order",
            toContextId: "ctx-order",
            pattern: "PARTNERSHIP"
        });
        expect(errorCodes(self)).toEqual(["relationship.fromTo.same"]);

        const duplicate = validModel();
        duplicate.relationships.push({
            id: "rel-reverse",
            fromContextId: "ctx-inventory",
            toContextId: "ctx-order",
            pattern: "ANTICORRUPTION_LAYER"
        });
        expect(errorCodes(duplicate)).toEqual(["relationship.duplicate"]);
    });

    it("requires aggregates to belong to an existing context", () => {
        const model = validModel();
        model.aggregates[0].contextId = "ctx-missing";
        expect(errorCodes(model)).toContain("aggregate.context.missing");
    });

    it("validates domain service context and uses", () => {
        const badContext = validModel();
        badContext.domainServices[0] = { id: "svc-pricing", contextId: "ctx-missing", name: "计价服务" };
        expect(errorCodes(badContext)).toEqual(["service.context.missing"]);

        const missingUse = validModel();
        missingUse.domainServices[0].uses = ["agg-order", "agg-missing"];
        expect(errorCodes(missingUse)).toEqual(["service.use.missing"]);

        const crossContext = validModel();
        crossContext.domainServices[0].uses = ["agg-stock"];
        expect(errorCodes(crossContext)).toEqual(["service.use.crossContext"]);

        const noUses = validModel();
        noUses.domainServices[0].uses = [];
        expect(errorCodes(noUses)).toEqual([]);
        expect(warningCodes(noUses)).toEqual([]);
    });

    it("validates aggregate references", () => {
        const badContext = validModel();
        badContext.aggregateReferences[0].contextId = "ctx-missing";
        expect(errorCodes(badContext)).toEqual(
            expect.arrayContaining([
                "reference.context.missing",
                "reference.from.crossContext",
                "reference.to.crossContext"
            ])
        );

        const missingFrom = validModel();
        missingFrom.aggregateReferences[0].fromAggregateId = "agg-missing";
        expect(errorCodes(missingFrom)).toEqual(["reference.from.missing"]);

        const missingTo = validModel();
        missingTo.aggregateReferences[0].toAggregateId = "agg-missing";
        expect(errorCodes(missingTo)).toEqual(["reference.to.missing"]);

        const self = validModel();
        self.aggregateReferences[0].toAggregateId = "agg-order";
        expect(errorCodes(self)).toEqual(["reference.fromTo.same"]);

        const crossFrom = validModel();
        crossFrom.aggregateReferences[0].fromAggregateId = "agg-stock";
        expect(errorCodes(crossFrom)).toEqual(["reference.from.crossContext"]);

        const crossTo = validModel();
        crossTo.aggregateReferences[0].toAggregateId = "agg-stock";
        expect(errorCodes(crossTo)).toEqual(["reference.to.crossContext"]);
    });

    it("forbids exporting a model with neither contexts nor aggregates/services", () => {
        expect(errorCodes(createEmptyModel(""))).toEqual(["model.name.required", "model.empty"]);

        const contextsOnly = validModel();
        contextsOnly.aggregates = [];
        contextsOnly.domainServices = [];
        contextsOnly.aggregateReferences = [];
        expect(errorCodes(contextsOnly)).toEqual([]);

        const serviceOnly = createEmptyModel("仅服务");
        serviceOnly.domainServices = [{ id: "s1", contextId: "c1", name: "服务" }];
        expect(errorCodes(serviceOnly)).toEqual(["service.context.missing"]);
    });

    it("returns every error before any warning", () => {
        const model = validModel();
        model.contexts[0].name = "";
        model.aggregates[0].events[0].name = "";
        model.contexts.push({ id: "ctx-isolated", name: "孤立上下文", type: "GENERIC" });
        const issues = validateModel(model);
        const firstWarning = issues.findIndex((issue) => issue.severity === "warning");
        const lastError = issues.map((issue) => issue.severity).lastIndexOf("error");
        expect(lastError).toBeLessThan(firstWarning);
    });
});

describe("validateModel — soft warnings", () => {
    it("warns about isolated contexts and contexts without aggregates or services", () => {
        const model = validModel();
        model.contexts.push({ id: "ctx-pay", name: "支付上下文", type: "GENERIC" });
        expect(warningCodes(model)).toEqual(["context.isolated", "context.empty"]);

        const noAggregates = clone(validModel());
        noAggregates.aggregates = noAggregates.aggregates.filter((item) => item.id !== "agg-stock");
        expect(errorCodes(noAggregates)).toEqual([]);
        expect(warningCodes(noAggregates)).toEqual(["context.empty"]);
    });

    it("warns about a sparse aggregate without entities, value objects or events", () => {
        const model = validModel();
        model.aggregates[1].entities = [];
        model.aggregates[1].events = [];
        expect(errorCodes(model)).toEqual([]);
        expect(warningCodes(model)).toEqual(["aggregate.sparse"]);
    });

    it("flags duplicate names within the same scope only", () => {
        const sameContext = validModel();
        sameContext.contexts.push({
            id: "ctx-order-2",
            name: "订单上下文",
            type: "SUPPORTING"
        });
        sameContext.relationships.push({
            id: "rel-extra",
            fromContextId: "ctx-order-2",
            toContextId: "ctx-inventory",
            pattern: "CONFORMIST"
        });
        expect(warningCodes(sameContext)).toContain("context.name.duplicate");

        const dupAggregate = validModel();
        dupAggregate.aggregates[1].name = "订单";
        expect(warningCodes(dupAggregate)).toContain("aggregate.name.duplicate");

        const differentContext = validModel();
        differentContext.aggregates[2].name = "订单";
        expect(warningCodes(differentContext)).not.toContain("aggregate.name.duplicate");

        const dupEntity = validModel();
        dupEntity.aggregates[0].entities.push({ id: "ent-dup", name: "订单行" });
        expect(warningCodes(dupEntity)).toContain("entity.name.duplicate");

        const dupValue = validModel();
        dupValue.aggregates[0].valueObjects.push({ id: "vo-dup", name: "收货地址" });
        expect(warningCodes(dupValue)).toContain("valueObject.name.duplicate");

        const dupEvent = validModel();
        dupEvent.aggregates[0].events.push({ id: "evt-dup", name: "订单已支付" });
        expect(warningCodes(dupEvent)).toContain("event.name.duplicate");

        const dupService = validModel();
        dupService.domainServices.push({ id: "svc-dup", contextId: "ctx-order", name: "计价服务" });
        expect(warningCodes(dupService)).toContain("service.name.duplicate");

        const sameNameDifferentAggregate = validModel();
        sameNameDifferentAggregate.aggregates[0].entities.push({ id: "ent-ok", name: "客户档案" });
        expect(warningCodes(sameNameDifferentAggregate)).not.toContain("entity.name.duplicate");
    });

    it("warns when attributes or methods entries exceed 80 characters", () => {
        const ok = validModel();
        ok.aggregates[0].attributes = ["a".repeat(80)];
        ok.aggregates[0].methods = ["m".repeat(80)];
        expect(warningCodes(ok)).toEqual([]);

        const longAttr = validModel();
        longAttr.aggregates[0].attributes = ["a".repeat(81)];
        const attrIssues = validateModel(longAttr).filter((item) => item.code === "aggregate.attributes.tooLong");
        expect(attrIssues).toHaveLength(1);
        expect(attrIssues[0]).toMatchObject({
            severity: "warning",
            path: "aggregates[0].attributes[0]",
            ownerId: "agg-order"
        });

        const longMethod = validModel();
        longMethod.aggregates[0].entities[0].methods = ["m".repeat(81)];
        expect(warningCodes(longMethod)).toEqual(["entity.methods.tooLong"]);

        const longVoMethod = validModel();
        longVoMethod.aggregates[0].valueObjects[0].methods = ["m".repeat(81)];
        expect(warningCodes(longVoMethod)).toEqual(["valueObject.methods.tooLong"]);

        const longEntityAttr = validModel();
        longEntityAttr.aggregates[0].entities[0].attributes = ["a".repeat(81)];
        expect(warningCodes(longEntityAttr)).toEqual(["entity.attributes.tooLong"]);

        const longVoAttr = validModel();
        longVoAttr.aggregates[0].valueObjects[0].attributes = ["a".repeat(81)];
        expect(warningCodes(longVoAttr)).toEqual(["valueObject.attributes.tooLong"]);
    });

    it("warns when relationship or reference labels exceed 30 characters", () => {
        const rel = validModel();
        rel.relationships[0].label = "l".repeat(31);
        expect(warningCodes(rel)).toEqual(["label.tooLong"]);

        const ref = validModel();
        ref.aggregateReferences[0].label = "l".repeat(31);
        expect(warningCodes(ref)).toEqual(["label.tooLong"]);

        const ok = validModel();
        ok.relationships[0].label = "l".repeat(30);
        ok.aggregateReferences[0].label = "r".repeat(30);
        expect(warningCodes(ok)).toEqual([]);
    });

    it("warns when the same pair of aggregates has multiple references (in either direction)", () => {
        const model = validModel();
        model.aggregateReferences.push({
            id: "ref-customer-order",
            contextId: "ctx-order",
            fromAggregateId: "agg-customer",
            toAggregateId: "agg-order",
            label: "orderIds"
        });
        expect(errorCodes(model)).toEqual([]);
        const issues = validateModel(model).filter((item) => item.code === "reference.duplicate");
        expect(issues).toHaveLength(1);
        expect(issues[0]).toMatchObject({
            severity: "warning",
            path: "aggregateReferences[1]",
            ownerId: "ref-customer-order"
        });
    });

    it("adds the one-page export hint when page 2 has no content", () => {
        const model = validModel();
        model.aggregates = [];
        model.domainServices = [];
        model.aggregateReferences = [];
        expect(errorCodes(model)).toEqual([]);
        const hints = validateModel(model).filter((item) => item.code === "page2.empty");
        expect(hints).toHaveLength(1);
        expect(hints[0].message).toContain("领域模型暂无内容，本次导出 1 页");
    });

    it("warns when more than 30 contexts are present", () => {
        const model = validModel();
        for (let index = 0; index < 29; index += 1) {
            model.contexts.push({ id: `ctx-extra-${index}`, name: `上下文 ${index}`, type: "GENERIC" });
        }
        expect(model.contexts).toHaveLength(31);
        expect(warningCodes(model)).toContain("contexts.many");
    });
});
