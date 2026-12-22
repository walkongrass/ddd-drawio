import { describe, expect, it } from "vitest";
import { normalizeModel } from "@/model/uml/normalize";
import { createSampleModel } from "@/model/uml/sample";

describe("normalizeModel — baseline", () => {
    it("returns a complete empty model for non-object input", () => {
        for (const raw of [null, undefined, 42, "text", []]) {
            expect(normalizeModel(raw)).toEqual({ name: "", packages: [], classifiers: [], relations: [] });
        }
    });

    it("is a no-op (deep equal, fresh objects) on the sample model", () => {
        const sample = createSampleModel();
        const normalized = normalizeModel(sample);
        expect(normalized).toEqual(sample);
        expect(normalized).not.toBe(sample);
        expect(normalized.packages[0]).not.toBe(sample.packages[0]);
        expect(normalized.classifiers[0].attributes[0]).not.toBe(sample.classifiers[0].attributes[0]);
    });

    it("fills every field and coerces missing values", () => {
        const normalized = normalizeModel({
            packages: [{ id: "p1", name: "限界上下文" }],
            classifiers: [{ id: "c1", name: "类" }]
        });
        expect(normalized.name).toBe("");
        expect(normalized.packages[0]).toEqual({ id: "p1", parentId: null, name: "限界上下文" });
        expect(normalized.classifiers[0]).toEqual({
            id: "c1",
            kind: "class",
            packageId: null,
            name: "类",
            abstract: false,
            attributes: [],
            methods: []
        });
    });
});

describe("normalizeModel — bounded contexts", () => {
    it("drops invalid entries and duplicate ids", () => {
        const normalized = normalizeModel({
            packages: [null, {}, { id: "" }, { id: "p1", name: "A" }, { id: "p1", name: "dup" }, { id: "p2", name: "B" }]
        });
        expect(normalized.packages.map((p) => [p.id, p.name])).toEqual([
            ["p1", "A"],
            ["p2", "B"]
        ]);
    });

    it("clears dangling parent ids and self-parenting", () => {
        const normalized = normalizeModel({
            packages: [
                { id: "p1", parentId: "missing", name: "A" },
                { id: "p2", parentId: "p2", name: "B" }
            ]
        });
        expect(normalized.packages.map((p) => p.parentId)).toEqual([null, null]);
    });

    it("breaks parent cycles deterministically", () => {
        const normalized = normalizeModel({
            packages: [
                { id: "a", parentId: "b", name: "A" },
                { id: "b", parentId: "a", name: "B" },
                { id: "c", parentId: "d", name: "C" },
                { id: "d", parentId: "e", name: "D" },
                { id: "e", parentId: "c", name: "E" }
            ]
        });
        const byId = new Map(normalized.packages.map((p) => [p.id, p]));
        for (const pkg of normalized.packages) {
            const seen = new Set<string>();
            let cursor: string | null = pkg.id;
            while (cursor !== null) {
                expect(seen.has(cursor)).toBe(false);
                seen.add(cursor);
                cursor = byId.get(cursor)?.parentId ?? null;
            }
        }
        // At least one node per cycle was detached to become a root.
        expect(normalized.packages.some((p) => p.parentId === null)).toBe(true);
    });
});

describe("normalizeModel — classifiers and members", () => {
    it("clears dangling bounded contextId and forces interface abstract to false", () => {
        const normalized = normalizeModel({
            classifiers: [
                { id: "c1", kind: "class", packageId: "missing", name: "A", abstract: true },
                { id: "c2", kind: "interface", packageId: "p1", name: "I", abstract: true }
            ],
            packages: [{ id: "p1", name: "P" }]
        });
        expect(normalized.classifiers[0]).toMatchObject({ packageId: null, abstract: true });
        expect(normalized.classifiers[1]).toMatchObject({ packageId: "p1", abstract: false });
    });

    it("normalizes member lines to single-line text and keeps empty lines", () => {
        const normalized = normalizeModel({
            classifiers: [
                {
                    id: "c1",
                    name: "A",
                    attributes: [
                        { id: "m1", text: "- a:\n int" },
                        { id: "m2", text: "" }
                    ],
                    methods: [{ id: "m3", text: "+ run():\tvoid" }]
                }
            ]
        });
        expect(normalized.classifiers[0].attributes).toEqual([
            { id: "m1", text: "- a:  int" },
            { id: "m2", text: "" }
        ]);
        expect(normalized.classifiers[0].methods).toEqual([{ id: "m3", text: "+ run(): void" }]);
    });

    it("accepts legacy string lines and missing ids with deterministic generated ids", () => {
        const normalized = normalizeModel({
            classifiers: [{ id: "c1", name: "A", attributes: ["- x: int", "- y: int"], methods: [{ text: "+ m(): void" }] }]
        });
        const c = normalized.classifiers[0];
        expect(c.attributes).toEqual([
            { id: "m-c1-a1", text: "- x: int" },
            { id: "m-c1-a2", text: "- y: int" }
        ]);
        expect(c.methods).toEqual([{ id: "m-c1-m1", text: "+ m(): void" }]);
    });

    it("drops duplicate classifier ids", () => {
        const normalized = normalizeModel({
            classifiers: [
                { id: "c1", name: "first" },
                { id: "c1", name: "second" }
            ]
        });
        expect(normalized.classifiers).toHaveLength(1);
        expect(normalized.classifiers[0].name).toBe("first");
    });
});

describe("normalizeModel — relations", () => {
    it("discards dangling endpoints, self-loops and duplicate relation ids", () => {
        const normalized = normalizeModel({
            classifiers: [
                { id: "a", name: "A" },
                { id: "b", name: "B" }
            ],
            relations: [
                { id: "e1", kind: "ASSOCIATION", fromId: "a", toId: "b" },
                { id: "e2", kind: "ASSOCIATION", fromId: "a", toId: "missing" },
                { id: "e3", kind: "ASSOCIATION", fromId: "a", toId: "a" },
                { id: "e1", kind: "DEPENDENCY", fromId: "b", toId: "a" },
                { id: "e4", kind: "REALIZATION", fromId: "b", toId: "a" }
            ]
        });
        expect(normalized.relations).toEqual([
            { id: "e1", kind: "ASSOCIATION", fromId: "a", toId: "b", label: "", fromMultiplicity: "", toMultiplicity: "" },
            { id: "e4", kind: "REALIZATION", fromId: "b", toId: "a", label: "", fromMultiplicity: "", toMultiplicity: "" }
        ]);
    });

    it("falls back to ASSOCIATION for unknown kinds and keeps multiplicities verbatim", () => {
        const normalized = normalizeModel({
            classifiers: [
                { id: "a", name: "A" },
                { id: "b", name: "B" }
            ],
            relations: [
                { id: "e1", kind: "bogus", fromId: "a", toId: "b", label: " 订单项 ", fromMultiplicity: " 1 ", toMultiplicity: "0..*" }
            ]
        });
        expect(normalized.relations[0]).toEqual({
            id: "e1",
            kind: "ASSOCIATION",
            fromId: "a",
            toId: "b",
            label: " 订单项 ",
            fromMultiplicity: " 1 ",
            toMultiplicity: "0..*"
        });
    });

    it("accepts demo-style lowercase kinds", () => {
        const normalized = normalizeModel({
            classifiers: [
                { id: "a", name: "A" },
                { id: "b", name: "B" }
            ],
            relations: [{ id: "e1", kind: "inheritance", fromId: "a", toId: "b" }]
        });
        expect(normalized.relations[0].kind).toBe("INHERITANCE");
    });
});
