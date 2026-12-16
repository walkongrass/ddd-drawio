import { describe, expect, it } from "vitest";
import { normalizeEntries, normalizeModel } from "@/model/ddd/normalize";

describe("normalizeEntries", () => {
    it("trims entries, drops blanks and non-strings, and keeps order", () => {
        expect(normalizeEntries(["  id: string  ", "", "   ", 42, null, "name: string"])).toEqual([
            "id: string",
            "name: string"
        ]);
    });

    it("ignores non-array input", () => {
        expect(normalizeEntries(undefined)).toEqual([]);
        expect(normalizeEntries(null)).toEqual([]);
        expect(normalizeEntries("id: string")).toEqual([]);
        expect(normalizeEntries({ 0: "x" })).toEqual([]);
    });

    it("never truncates long entries (over 80 chars only triggers a soft warning)", () => {
        const long = "x".repeat(120);
        expect(normalizeEntries([long])).toEqual([long]);
    });
});

describe("normalizeModel", () => {
    it("returns an empty model for non-object input", () => {
        expect(normalizeModel(null)).toEqual({
            name: "",
            contexts: [],
            relationships: [],
            aggregates: [],
            domainServices: [],
            aggregateReferences: []
        });
        expect(normalizeModel("nope").contexts).toEqual([]);
        expect(normalizeModel([]).aggregates).toEqual([]);
    });

    it("fills missing arrays and legacy fields including methods: []", () => {
        const model = normalizeModel({
            name: "旧数据",
            contexts: [{ id: "c1", name: "订单", type: "CORE" }],
            relationships: [],
            aggregates: [
                {
                    id: "a1",
                    contextId: "c1",
                    name: "订单",
                    entities: [{ id: "e1", name: "订单行" }, null, "junk"],
                    valueObjects: [{ id: "v1", name: "地址" }],
                    events: [{ id: "ev1", name: "已支付" }]
                },
                {
                    id: "a2",
                    contextId: "c1",
                    name: "客户",
                    attributes: [" id: string ", ""],
                    invariants: [" 金额 ≥ 0 ", "  "]
                }
            ],
            domainServices: [{ id: "s1", contextId: "c1", name: "计价" }],
            aggregateReferences: [
                { id: "r1", contextId: "c1", fromAggregateId: "a1", toAggregateId: "a2" }
            ]
        });

        expect(model.aggregates[0]).toMatchObject({
            attributes: [],
            methods: [],
            invariants: [],
            repository: null,
            entities: [{ id: "e1", name: "订单行", attributes: [], methods: [] }],
            valueObjects: [{ id: "v1", name: "地址", attributes: [], methods: [] }],
            events: [{ id: "ev1", name: "已支付" }]
        });
        expect(model.aggregates[1].attributes).toEqual(["id: string"]);
        expect(model.aggregates[1].methods).toEqual([]);
        expect(model.aggregates[1].invariants).toEqual(["金额 ≥ 0"]);
        expect(model.aggregates[1].repository).toBeNull();
        expect(model.aggregates[1].entities).toEqual([]);
        expect(model.domainServices[0].uses).toEqual([]);
        expect(model.aggregateReferences[0]).toMatchObject({
            fromAggregateId: "a1",
            toAggregateId: "a2"
        });
    });

    it("normalizes methods and attributes the same way and keeps entities' methods", () => {
        const model = normalizeModel({
            name: "M",
            aggregates: [
                {
                    id: "a1",
                    contextId: "c1",
                    name: "订单",
                    attributes: ["a: int ", "  "],
                    methods: [" addItem(x): void", "", " pay(): void "],
                    entities: [
                        {
                            id: "e1",
                            name: "订单行",
                            attributes: [" qty: int"],
                            methods: [" subtotal(): Money "]
                        }
                    ],
                    valueObjects: [
                        { id: "v1", name: "金额", attributes: [" amount: int"], methods: [" zero(): Money"] }
                    ]
                }
            ]
        });
        const aggregate = model.aggregates[0];
        expect(aggregate.attributes).toEqual(["a: int"]);
        expect(aggregate.methods).toEqual(["addItem(x): void", "pay(): void"]);
        expect(aggregate.entities[0].methods).toEqual(["subtotal(): Money"]);
        expect(aggregate.valueObjects[0].methods).toEqual(["zero(): Money"]);
    });

    it("defaults an unknown context type to CORE but keeps invalid patterns for validate to flag", () => {
        const model = normalizeModel({
            name: "M",
            contexts: [{ id: "c1", name: "A", type: "WEIRD" }],
            relationships: [{ id: "r1", fromContextId: "c1", toContextId: "c2", pattern: "MADE_UP" }]
        });
        expect(model.contexts[0].type).toBe("CORE");
        expect(model.relationships[0].pattern).toBe("MADE_UP");
    });

    it("keeps a repository object (even with an empty name) so validate can flag it", () => {
        const model = normalizeModel({
            name: "M",
            aggregates: [{ id: "a1", contextId: "c1", name: "订单", repository: {} }]
        });
        expect(model.aggregates[0].repository).toEqual({ name: "" });
        const withRepo = normalizeModel({
            name: "M",
            aggregates: [
                { id: "a1", contextId: "c1", name: "订单", repository: { name: " 订单仓储 ", description: "d" } }
            ]
        });
        expect(withRepo.aggregates[0].repository).toEqual({ name: " 订单仓储 ", description: "d" });
        const badRepo = normalizeModel({
            name: "M",
            aggregates: [{ id: "a1", contextId: "c1", name: "订单", repository: "nope" }]
        });
        expect(badRepo.aggregates[0].repository).toBeNull();
    });

    it("keeps optional text fields and noteRef only when well-formed", () => {
        const model = normalizeModel({
            name: "M",
            description: "描述",
            noteRef: { docId: "doc-1", hpath: "/a/b" },
            contexts: [
                { id: "c1", name: "A", type: "GENERIC", code: "A", responsibility: "R", team: "T" }
            ],
            relationships: [{ id: "r1", fromContextId: "c1", toContextId: "c1", pattern: "PARTNERSHIP", label: "l", note: "n" }]
        });
        expect(model.description).toBe("描述");
        expect(model.noteRef).toEqual({ docId: "doc-1", hpath: "/a/b" });
        expect(model.contexts[0]).toEqual({
            id: "c1",
            name: "A",
            type: "GENERIC",
            code: "A",
            responsibility: "R",
            team: "T"
        });
        expect(model.relationships[0]).toMatchObject({ label: "l", note: "n" });

        const noNote = normalizeModel({ name: "M", noteRef: { docId: "" } });
        expect(noNote.noteRef).toBeUndefined();
    });
});
