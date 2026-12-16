import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { collectIds, createId } from "@/model/ddd/ids";
import { normalizeModel } from "@/model/ddd/normalize";
import {
    addAggregate,
    addContext,
    addMember,
    addReference,
    addRelationship,
    addRepository,
    addService,
    deleteAggregate,
    deleteContext,
    deleteMember,
    deleteReference,
    deleteRelationship,
    deleteRepository,
    deleteSelection,
    deleteService,
    duplicateAggregate,
    duplicateContext,
    findAggregate,
    findEventOwner,
    findFreeContextPair,
    getDeleteImpact,
    hasRelationshipBetween,
    moveEntry,
    resolveSelection,
    selectionKey,
    splitLines,
    type Selection
} from "@/model/ddd/operations";
import { createSampleModel } from "@/model/ddd/sample";
import { createEmptyModel, type Model } from "@/model/ddd/types";
import { validModel } from "./fixtures";

function modelWithContexts(): Model {
    const model = validModel();
    model.contexts.push({ id: "ctx-payment", name: "支付", type: "GENERIC" });
    return model;
}

describe("sample model", () => {
    it("matches the frozen fixture (4 contexts, 4 relationships, 5 aggregates, 2 services, 1 reference)", () => {
        const fixture = normalizeModel(JSON.parse(readFileSync("tests/fixtures/sample-model.json", "utf8")));
        const sample = createSampleModel();
        expect(sample).toEqual(fixture);
        expect(sample.contexts).toHaveLength(4);
        expect(sample.relationships).toHaveLength(4);
        expect(sample.aggregates).toHaveLength(5);
        expect(sample.domainServices).toHaveLength(2);
        expect(sample.aggregateReferences).toHaveLength(1);
    });

    it("returns a fresh deep clone every time", () => {
        const first = createSampleModel();
        first.contexts[0].name = "changed";
        const second = createSampleModel();
        expect(second.contexts[0].name).toBe("订单");
    });
});

describe("createId / collectIds", () => {
    it("collects every id-bearing object (repositories have no id)", () => {
        const sample = createSampleModel();
        const ids = collectIds(sample);
        expect(ids.has("ctx-order")).toBe(true);
        expect(ids.has("rel-1")).toBe(true);
        expect(ids.has("agg-order")).toBe(true);
        expect(ids.has("ent-order-item")).toBe(true);
        expect(ids.has("vo-money")).toBe(true);
        expect(ids.has("ev-order-paid")).toBe(true);
        expect(ids.has("svc-pricing")).toBe(true);
        expect(ids.has("ref-1")).toBe(true);
        // 4 contexts + 4 relationships + 5 aggregates + 1 entity + 7 value objects + 9 events + 2 services + 1 reference
        expect(ids.size).toBe(4 + 4 + 5 + 1 + 7 + 9 + 2 + 1);
    });

    it("generates prefixed ids that avoid every existing id", () => {
        const taken = new Set<string>();
        for (let i = 0; i < 20; i += 1) {
            const id = createId("agg", taken);
            expect(id.startsWith("agg-")).toBe(true);
            expect(taken.has(id)).toBe(false);
            taken.add(id);
        }
        // Pretend the next candidate collides: the generator must retry with a fresh one.
        const first = createId("ctx", []);
        const second = createId("ctx", [first]);
        expect(second).not.toBe(first);
    });
});

describe("creation operations", () => {
    it("addContext appends a SUPPORTING context with the given id", () => {
        const model = createEmptyModel("m");
        const context = addContext(model, "新上下文", "ctx-new");
        expect(context).toEqual({ id: "ctx-new", name: "新上下文", type: "SUPPORTING" });
        expect(model.contexts).toHaveLength(1);
    });

    it("addRelationship connects the first free ordered pair with CUSTOMER_SUPPLIER defaults", () => {
        const model = createEmptyModel("m");
        addContext(model, "A", "a");
        addContext(model, "B", "b");
        addContext(model, "C", "c");

        const first = addRelationship(model, "rel-1");
        expect(first).toEqual({
            id: "rel-1",
            fromContextId: "a",
            toContextId: "b",
            pattern: "CUSTOMER_SUPPLIER",
            label: "",
            note: ""
        });
        const second = addRelationship(model, "rel-2");
        expect(second?.fromContextId).toBe("a");
        expect(second?.toContextId).toBe("c");
        // a–b is taken (undirected), so the third free pair is b→c; after that all 3 pairs are connected.
        const third = addRelationship(model, "rel-3");
        expect([third?.fromContextId, third?.toContextId]).toEqual(["b", "c"]);
        expect(hasRelationshipBetween(model, "b", "a")).toBe(true);
        expect(findFreeContextPair(model)).toBeNull();
        expect(addRelationship(model, "rel-4")).toBeNull();
        expect(model.relationships).toHaveLength(3);
    });

    it("addRelationship returns null with fewer than two contexts", () => {
        const model = createEmptyModel("m");
        addContext(model, "A", "a");
        expect(addRelationship(model)).toBeNull();
        expect(model.relationships).toHaveLength(0);
    });

    it("addAggregate creates an aggregate root with empty members and no repository", () => {
        const model = createEmptyModel("m");
        addContext(model, "A", "a");
        const aggregate = addAggregate(model, "a", "订单", "agg-1");
        expect(aggregate).toEqual({
            id: "agg-1",
            contextId: "a",
            name: "订单",
            description: "",
            attributes: [],
            methods: [],
            entities: [],
            valueObjects: [],
            events: [],
            repository: null,
            invariants: []
        });
        expect(model.aggregates[0]).toBe(aggregate);
    });

    it("addMember creates entities, value objects and events under the aggregate", () => {
        const model = createEmptyModel("m");
        addContext(model, "A", "a");
        addAggregate(model, "a", "订单", "agg-1");

        const entity = addMember(model, "agg-1", "entity", "订单项");
        const vo = addMember(model, "agg-1", "vo", "金额");
        const event = addMember(model, "agg-1", "event", "订单已创建");
        expect(entity?.kind).toBe("entity");
        expect(entity?.agg).toBe("agg-1");
        expect(vo?.kind).toBe("vo");
        expect(event?.kind).toBe("event");

        const aggregate = findAggregate(model, "agg-1")!;
        expect(aggregate.entities[0]).toMatchObject({ id: entity!.id, name: "订单项", attributes: [], methods: [] });
        expect(aggregate.valueObjects[0]).toMatchObject({ id: vo!.id, name: "金额", attributes: [], methods: [] });
        expect(aggregate.events[0]).toMatchObject({ id: event!.id, name: "订单已创建" });
        expect(addMember(model, "missing", "entity", "x")).toBeNull();
    });

    it("addRepository only succeeds while the aggregate has no repository (0..1)", () => {
        const model = createEmptyModel("m");
        addContext(model, "A", "a");
        addAggregate(model, "a", "订单", "agg-1");
        expect(addRepository(model, "agg-1", "OrderRepository")).toBe(true);
        expect(findAggregate(model, "agg-1")!.repository).toEqual({ name: "OrderRepository", description: "" });
        expect(addRepository(model, "agg-1", "Second")).toBe(false);
        expect(findAggregate(model, "agg-1")!.repository?.name).toBe("OrderRepository");
        expect(addRepository(model, "missing", "x")).toBe(false);
    });

    it("addService appends a service in the context with an empty uses list", () => {
        const model = createEmptyModel("m");
        addContext(model, "A", "a");
        const service = addService(model, "a", "定价服务", "svc-1");
        expect(service).toEqual({ id: "svc-1", contextId: "a", name: "定价服务", description: "", uses: [] });
    });

    it("addReference picks the first same-context pair without a same-direction reference", () => {
        const model = createEmptyModel("m");
        addContext(model, "A", "a");
        addAggregate(model, "a", "订单", "agg-order");
        addAggregate(model, "a", "客户", "agg-customer");
        addAggregate(model, "a", "商品", "agg-product");
        addAggregate(model, "a", "外部", "agg-other"); // still context a
        model.contexts[0].id = "a";
        // an aggregate in another context must never be picked
        addContext(model, "B", "b");
        addAggregate(model, "b", "库存", "agg-stock");

        const first = addReference(model, "a", "ref-1");
        expect(first).toMatchObject({ id: "ref-1", contextId: "a", fromAggregateId: "agg-order", toAggregateId: "agg-customer", label: "" });
        const second = addReference(model, "a", "ref-2");
        expect(second).toMatchObject({ fromAggregateId: "agg-order", toAggregateId: "agg-product" });
        const third = addReference(model, "a", "ref-3");
        expect(third).toMatchObject({ fromAggregateId: "agg-order", toAggregateId: "agg-other" });
        const fourth = addReference(model, "a", "ref-4");
        expect(fourth).toMatchObject({ fromAggregateId: "agg-customer", toAggregateId: "agg-order" }); // reverse is allowed

        const tiny = createEmptyModel("m");
        addContext(tiny, "A", "a");
        addAggregate(tiny, "a", "订单", "o");
        expect(addReference(tiny, "a")).toBeNull();
    });
});

describe("duplication", () => {
    it("duplicateContext deep-copies with a new id, name/code suffixes and appends it", () => {
        const model = modelWithContexts();
        const newId = duplicateContext(model, "ctx-order", { nameSuffix: " 副本", codeSuffix: "Copy" });
        expect(newId).not.toBeNull();
        expect(newId).not.toBe("ctx-order");
        const copy = model.contexts[model.contexts.length - 1];
        expect(copy.id).toBe(newId);
        expect(copy.name).toBe("订单上下文 副本");
        expect(copy.code).toBe("OrderingCopy");
        expect(copy.type).toBe("CORE");
        copy.name = "changed";
        expect(model.contexts[0].name).toBe("订单上下文");
        // the models referenced by the copy are NOT duplicated
        expect(model.aggregates).toHaveLength(3);

        expect(duplicateContext(model, "missing", { nameSuffix: " 副本" })).toBeNull();
    });

    it("duplicateContext handles blank names and missing codes", () => {
        const model = createEmptyModel("m");
        addContext(model, "", "ctx-empty");
        const newId = duplicateContext(model, "ctx-empty", { nameSuffix: " Copy", codeSuffix: "Copy", fallbackName: "Untitled" });
        const copy = model.contexts.find((context) => context.id === newId)!;
        expect(copy.name).toBe("Untitled Copy");
        expect(copy.code).toBeUndefined();
    });

    it("duplicateAggregate clones members with fresh ids and keeps the repository", () => {
        const model = modelWithContexts();
        const newId = duplicateAggregate(model, "agg-order", { nameSuffix: " 副本" });
        expect(newId).not.toBeNull();
        const copy = findAggregate(model, newId!)!;
        const source = findAggregate(model, "agg-order")!;
        expect(copy.name).toBe("订单 副本");
        expect(copy.contextId).toBe(source.contextId);
        expect(copy.repository).toEqual(source.repository);
        expect(copy.repository).not.toBe(source.repository);
        expect(copy.attributes).toEqual(source.attributes);
        expect(copy.methods).toEqual(source.methods);

        const sourceIds = collectIds(model);
        const copyMemberIds = [
            copy.id,
            ...copy.entities.map((item) => item.id),
            ...copy.valueObjects.map((item) => item.id),
            ...copy.events.map((item) => item.id)
        ];
        for (const id of copyMemberIds) {
            expect(id).toBeTruthy();
            // every copied id is unique; source members keep their own ids
            expect(sourceIds.size).toBe(collectIds(model).size);
            expect([
                source.id,
                ...source.entities.map((item) => item.id),
                ...source.valueObjects.map((item) => item.id),
                ...source.events.map((item) => item.id)
            ]).not.toContain(id);
        }
        expect(copyMemberIds.length).toBe(new Set(copyMemberIds).size);
        expect(model.aggregates[model.aggregates.length - 1].id).toBe(newId);
        expect(duplicateAggregate(model, "missing", { nameSuffix: " 副本" })).toBeNull();
    });
});

describe("deletion and cascade", () => {
    it("deleteContext removes the context, its relationships and its domain-model objects", () => {
        const model = modelWithContexts();
        model.relationships.push({
            id: "rel-catalog-payment",
            fromContextId: "ctx-payment",
            toContextId: "ctx-order",
            pattern: "CONFORMIST"
        });
        addAggregate(model, "ctx-payment", "支付单", "agg-payment");
        addService(model, "ctx-payment", "支付服务", "svc-payment");
        model.aggregateReferences.push({
            id: "ref-payment",
            contextId: "ctx-payment",
            fromAggregateId: "agg-payment",
            toAggregateId: "agg-payment"
        });

        deleteContext(model, "ctx-order");
        expect(model.contexts.map((context) => context.id)).toEqual(["ctx-inventory", "ctx-payment"]);
        expect(model.relationships.some((rel) => rel.fromContextId === "ctx-order" || rel.toContextId === "ctx-order")).toBe(false);
        // the relationship between payment and the deleted order is removed too
        expect(model.relationships.some((rel) => rel.id === "rel-catalog-payment")).toBe(false);
        expect(model.aggregates.every((aggregate) => aggregate.contextId !== "ctx-order")).toBe(true);
        expect(model.aggregates.map((aggregate) => aggregate.id)).toEqual(["agg-stock", "agg-payment"]);
        expect(model.domainServices.every((service) => service.contextId !== "ctx-order")).toBe(true);
        // the order reference goes with ctx-order; the payment reference stays
        expect(model.aggregateReferences.map((reference) => reference.id)).toEqual(["ref-payment"]);
    });

    it("deleteAggregate removes references to/from it and strips it from service uses", () => {
        const model = modelWithContexts();
        model.domainServices[0].uses = ["agg-order", "agg-customer"];
        deleteAggregate(model, "agg-customer");
        expect(model.aggregates.some((aggregate) => aggregate.id === "agg-customer")).toBe(false);
        expect(model.aggregateReferences).toEqual([]);
        expect(model.domainServices[0].uses).toEqual(["agg-order"]);
    });

    it("deletes individual members, repository, service, relationship and reference", () => {
        const model = modelWithContexts();
        const aggregate = findAggregate(model, "agg-order")!;
        const entityId = aggregate.entities[0].id;
        const voId = aggregate.valueObjects[0].id;
        const eventId = aggregate.events[0].id;

        deleteMember(model, "agg-order", "entity", entityId);
        deleteMember(model, "agg-order", "vo", voId);
        deleteMember(model, "agg-order", "event", eventId);
        expect(aggregate.entities).toEqual([]);
        expect(aggregate.valueObjects).toEqual([]);
        expect(aggregate.events).toEqual([]);
        deleteMember(model, "missing", "entity", "x"); // no-op

        deleteRepository(model, "agg-order");
        expect(aggregate.repository).toBeNull();

        deleteService(model, model.domainServices[0].id);
        expect(model.domainServices).toHaveLength(0);
        deleteRelationship(model, model.relationships[0].id);
        expect(model.relationships).toHaveLength(0);
        deleteReference(model, model.aggregateReferences[0].id);
        expect(model.aggregateReferences).toHaveLength(0);
    });

    it("deleteSelection dispatches on every selection kind", () => {
        const model = modelWithContexts();
        const aggregate = findAggregate(model, "agg-order")!;
        const selections: Selection[] = [
            { kind: "entity", id: aggregate.entities[0].id, agg: "agg-order" },
            { kind: "vo", id: aggregate.valueObjects[0].id, agg: "agg-order" },
            { kind: "event", id: aggregate.events[0].id, agg: "agg-order" },
            { kind: "repo", id: "repo", agg: "agg-order" }
        ];
        for (const sel of selections) {
            deleteSelection(model, sel);
        }
        expect(aggregate.entities).toEqual([]);
        expect(aggregate.valueObjects).toEqual([]);
        expect(aggregate.events).toEqual([]);
        expect(aggregate.repository).toBeNull();

        deleteSelection(model, { kind: "reference", id: model.aggregateReferences[0].id });
        deleteSelection(model, { kind: "service", id: model.domainServices[0].id });
        deleteSelection(model, { kind: "relationship", id: model.relationships[0].id });
        deleteSelection(model, { kind: "aggregate", id: "agg-order" });
        expect(model.aggregateReferences).toEqual([]);
        expect(model.domainServices).toHaveLength(0);
        expect(model.relationships).toHaveLength(0);
        expect(findAggregate(model, "agg-order")).toBeUndefined();

        deleteSelection(model, { kind: "context", id: "ctx-inventory" });
        expect(model.contexts.map((context) => context.id)).toEqual(["ctx-order", "ctx-payment"]);
    });

    it("getDeleteImpact reports cascaded counts for the confirmation dialog", () => {
        const model = createSampleModel();
        const contextImpact = getDeleteImpact(model, { kind: "context", id: "ctx-order" });
        expect(contextImpact).toMatchObject({
            name: "订单",
            aggregates: 2,
            services: 1,
            relationships: 3 // rel-1, rel-2, rel-3 touch ctx-order; rel-4 is catalog ↔ inventory
        });

        const aggregateImpact = getDeleteImpact(model, { kind: "aggregate", id: "agg-order" });
        expect(aggregateImpact).toMatchObject({
            name: "订单 Order",
            entities: 1,
            valueObjects: 3,
            events: 3,
            hasRepository: true
        });

        const relImpact = getDeleteImpact(model, { kind: "relationship", id: "rel-1" });
        expect(relImpact.fromName).toBe("订单");
        expect(relImpact.toName).toBe("商品目录");

        expect(getDeleteImpact(model, { kind: "entity", id: "ent-order-item", agg: "agg-order" }).name).toBe("订单项 OrderItem");
        expect(getDeleteImpact(model, { kind: "vo", id: "vo-money", agg: "agg-order" }).name).toBe("金额 Money");
        expect(getDeleteImpact(model, { kind: "event", id: "ev-order-paid", agg: "agg-order" }).name).toBe("订单已支付 OrderPaid");
        expect(getDeleteImpact(model, { kind: "repo", id: "repo", agg: "agg-order" }).name).toBe("OrderRepository");
        expect(getDeleteImpact(model, { kind: "service", id: "svc-pricing" }).name).toBe("订单定价服务 PricingService");
        expect(getDeleteImpact(model, { kind: "reference", id: "ref-1" })).toMatchObject({
            fromName: "订单 Order",
            toName: "客户 Customer"
        });
        expect(getDeleteImpact(model, { kind: "aggregate", id: "agg-customer" }).hasRepository).toBe(true);
        expect(getDeleteImpact(model, { kind: "entity", id: "missing", agg: "agg-order" }).name).toBe("");
    });
});

describe("moveEntry ordering", () => {
    it("reorders top-level contexts and relationships, and stops at the edges", () => {
        const model = modelWithContexts();
        expect(moveEntry(model, "ctx-order", "contexts", "ctx-inventory", 1, undefined)).toBe(true);
        expect(model.contexts.map((context) => context.id)).toEqual(["ctx-order", "ctx-payment", "ctx-inventory"]);
        expect(moveEntry(model, "ctx-order", "contexts", "ctx-inventory", 1)).toBe(false);
        expect(moveEntry(model, "ctx-order", "contexts", "ctx-order", -1)).toBe(false);
        expect(moveEntry(model, "ctx-order", "contexts", "missing", 1)).toBe(false);
    });

    it("reorders aggregates / services / references only among the same context, keeping global positions", () => {
        const model = createEmptyModel("m");
        addContext(model, "A", "a");
        addContext(model, "B", "b");
        addAggregate(model, "a", "A1", "a1");
        addAggregate(model, "b", "B1", "b1");
        addAggregate(model, "a", "A2", "a2");
        addAggregate(model, "b", "B2", "b2");

        expect(moveEntry(model, "a", "aggregates", "a2", -1)).toBe(true);
        expect(model.aggregates.map((aggregate) => aggregate.id)).toEqual(["a2", "b1", "a1", "b2"]);
        expect(moveEntry(model, "a", "aggregates", "a2", -1)).toBe(false);
        expect(moveEntry(model, "a", "aggregates", "a1", 1)).toBe(false);
        // b-scoped ordering is unaffected
        expect(moveEntry(model, "b", "aggregates", "b2", -1)).toBe(true);
        expect(model.aggregates.map((aggregate) => aggregate.id)).toEqual(["a2", "b2", "a1", "b1"]);
        // moving an aggregate id in the wrong context fails
        expect(moveEntry(model, "a", "aggregates", "b1", 1)).toBe(false);

        addService(model, "a", "S1", "s1");
        addService(model, "b", "S2", "s2");
        addService(model, "a", "S3", "s3");
        expect(moveEntry(model, "a", "services", "s3", -1)).toBe(true);
        expect(model.domainServices.map((service) => service.id)).toEqual(["s3", "s2", "s1"]);

        model.aggregateReferences.push(
            { id: "r1", contextId: "a", fromAggregateId: "a2", toAggregateId: "a1" },
            { id: "r2", contextId: "b", fromAggregateId: "b2", toAggregateId: "b1" },
            { id: "r3", contextId: "a", fromAggregateId: "a1", toAggregateId: "a2" }
        );
        expect(moveEntry(model, "a", "references", "r3", -1)).toBe(true);
        expect(model.aggregateReferences.map((reference) => reference.id)).toEqual(["r3", "r2", "r1"]);
    });

    it("reorders entities / value objects / events inside their aggregate", () => {
        const model = createSampleModel();
        const order = findAggregate(model, "agg-order")!;
        expect(order.valueObjects.map((vo) => vo.id)).toEqual(["vo-address", "vo-money", "vo-status"]);
        expect(moveEntry(model, "ctx-order", "vos", "vo-status", -1, "agg-order")).toBe(true);
        expect(order.valueObjects.map((vo) => vo.id)).toEqual(["vo-address", "vo-status", "vo-money"]);
        expect(moveEntry(model, "ctx-order", "vos", "vo-address", -1, "agg-order")).toBe(false);
        expect(moveEntry(model, "ctx-order", "vos", "vo-money", 1, "agg-order")).toBe(false);

        expect(moveEntry(model, "ctx-order", "events", "ev-order-paid", -1, "agg-order")).toBe(true);
        expect(order.events.map((event) => event.id)).toEqual(["ev-order-paid", "ev-order-placed", "ev-order-cancelled"]);

        expect(moveEntry(model, "ctx-order", "entities", "ent-order-item", -1, "agg-order")).toBe(false); // single entity
        expect(moveEntry(model, "ctx-order", "entities", "ent-order-item", -1, "missing")).toBe(false);
        expect(moveEntry(model, "ctx-order", "vos", "vo-money", -1, undefined)).toBe(false);
    });
});

describe("selection resolution", () => {
    it("falls back to the first context / first aggregate of the context when selections are stale", () => {
        const model = createSampleModel();
        const empty = resolveSelection(model, null, null, "");
        expect(empty.mapSel).toEqual({ kind: "context", id: "ctx-order" });
        expect(empty.domainCtxId).toBe("ctx-order");
        expect(empty.domainSel).toEqual({ kind: "aggregate", id: "agg-order" });

        const stale = resolveSelection(
            model,
            { kind: "relationship", id: "gone" },
            { kind: "aggregate", id: "gone" },
            "ctx-gone"
        );
        expect(stale.mapSel).toEqual({ kind: "context", id: "ctx-order" });
        expect(stale.domainCtxId).toBe("ctx-order");
        expect(stale.domainSel).toEqual({ kind: "aggregate", id: "agg-order" });
    });

    it("returns null selections for an empty model", () => {
        expect(resolveSelection(createEmptyModel(""), null, null, "")).toEqual({
            mapSel: null,
            domainSel: null,
            domainCtxId: ""
        });
    });

    it("keeps valid selections and rejects selections belonging to another context", () => {
        const model = createSampleModel();
        expect(resolveSelection(model, { kind: "relationship", id: "rel-2" }, { kind: "service", id: "svc-pricing" }, "ctx-order"))
            .toMatchObject({
                mapSel: { kind: "relationship", id: "rel-2" },
                domainSel: { kind: "service", id: "svc-pricing" },
                domainCtxId: "ctx-order"
            });

        // event in another context → fallback to first aggregate of ctx-catalog
        const cross = resolveSelection(model, { kind: "context", id: "ctx-catalog" }, { kind: "event", id: "ev-order-paid", agg: "agg-order" }, "ctx-catalog");
        expect(cross.domainCtxId).toBe("ctx-catalog");
        expect(cross.domainSel).toEqual({ kind: "aggregate", id: "agg-product" });

        // member selections are valid inside their own aggregate/context
        expect(resolveSelection(model, null, { kind: "entity", id: "ent-order-item", agg: "agg-order" }, "ctx-order").domainSel)
            .toEqual({ kind: "entity", id: "ent-order-item", agg: "agg-order" });
        expect(resolveSelection(model, null, { kind: "repo", id: "repo", agg: "agg-order" }, "ctx-order").domainSel)
            .toEqual({ kind: "repo", id: "repo", agg: "agg-order" });
        expect(resolveSelection(model, null, { kind: "reference", id: "ref-1" }, "ctx-order").domainSel)
            .toEqual({ kind: "reference", id: "ref-1" });
        // aggregate without a repository cannot keep a repo selection
        model.aggregates[1].repository = null;
        expect(resolveSelection(model, null, { kind: "repo", id: "repo", agg: "agg-customer" }, "ctx-order").domainSel)
            .toEqual({ kind: "aggregate", id: "agg-order" });
    });

    it("selects nothing in the domain view when the current context has no aggregates", () => {
        const model = createEmptyModel("m");
        addContext(model, "空上下文", "ctx-empty");
        const resolved = resolveSelection(model, null, null, "ctx-empty");
        expect(resolved.domainSel).toBeNull();
        expect(resolved.domainCtxId).toBe("ctx-empty");
        expect(resolved.mapSel).toEqual({ kind: "context", id: "ctx-empty" });
    });
});

describe("misc helpers", () => {
    it("selectionKey encodes kind, aggregate and id", () => {
        expect(selectionKey(null)).toBe("none");
        expect(selectionKey({ kind: "context", id: "ctx-order" })).toBe("context::ctx-order");
        expect(selectionKey({ kind: "entity", id: "ent-1", agg: "agg-1" })).toBe("entity:agg-1:ent-1");
    });

    it("splitLines trims, drops blanks and keeps order", () => {
        expect(splitLines("  a  \n\n b \r\n c ")).toEqual(["a", "b", "c"]);
        expect(splitLines("")).toEqual([]);
    });

    it("findEventOwner finds the emitting aggregate", () => {
        const model = createSampleModel();
        expect(findEventOwner(model, "ev-order-paid")?.id).toBe("agg-order");
        expect(findEventOwner(model, "ev-stock-reserved")?.id).toBe("agg-stock");
        expect(findEventOwner(model, "missing")).toBeUndefined();
    });
});
