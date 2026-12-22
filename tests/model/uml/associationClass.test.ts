import { describe, expect, it } from "vitest";
import { normalizeModel } from "@/model/uml/normalize";
import {
    addClassifier,
    addRelation,
    deleteClassifier,
    deletePackage,
    deleteRelation,
    setRelationAssociationClass,
    updateRelation
} from "@/model/uml/operations";
import type { ClassRelation, Model } from "@/model/uml/types";
import { cls, model, pkg, rel } from "./fixtures";

function baseModel(): Model {
    return model({
        packages: [pkg("p1", "P1"), pkg("p2", "P2")],
        classifiers: [
            cls("a", "A"),
            cls("b", "B"),
            cls("c", "C"),
            cls("d", "D", "interface", "p1"),
            cls("e", "E", "class", "p2")
        ],
        relations: [rel("r1", "ASSOCIATION", "a", "b"), rel("r2", "DIRECTED_ASSOCIATION", "b", "c")]
    });
}

describe("associationClassId — data model & normalize (§10.8 / AC-75)", () => {
    it("is optional: relations without one serialize exactly as before (no associationClassId key)", () => {
        const normalized = normalizeModel({
            name: "M",
            classifiers: [{ id: "a", name: "A" }, { id: "b", name: "B" }],
            relations: [{ id: "e1", kind: "ASSOCIATION", fromId: "a", toId: "b" }]
        });
        expect("associationClassId" in normalized.relations[0]).toBe(false);
        expect(JSON.stringify(normalized.relations[0])).toBe(
            '{"id":"e1","kind":"ASSOCIATION","fromId":"a","toId":"b","label":"","fromMultiplicity":"","toMultiplicity":""}'
        );
    });

    it("keeps a valid associationClassId (class or interface) and omits null/empty values", () => {
        const normalized = normalizeModel({
            classifiers: [{ id: "a", name: "A" }, { id: "b", name: "B" }, { id: "c", name: "C" }, { id: "i", kind: "interface", name: "I" }],
            relations: [
                { id: "e1", kind: "ASSOCIATION", fromId: "a", toId: "b", associationClassId: "c" },
                { id: "e2", kind: "ASSOCIATION", fromId: "a", toId: "i", associationClassId: null },
                { id: "e3", kind: "DIRECTED_ASSOCIATION", fromId: "b", toId: "i", associationClassId: "" },
                { id: "e4", kind: "DEPENDENCY", fromId: "b", toId: "c", associationClassId: "i" }
            ]
        });
        expect(normalized.relations.map((r) => r.associationClassId ?? null)).toEqual(["c", null, null, "i"]);
        expect("associationClassId" in normalized.relations[1]).toBe(false);
        expect("associationClassId" in normalized.relations[2]).toBe(false);
    });

    it("drops invalid references: missing node, own endpoints, and duplicates after the first relation", () => {
        const normalized = normalizeModel({
            classifiers: [{ id: "a", name: "A" }, { id: "b", name: "B" }, { id: "c", name: "C" }, { id: "d", name: "D" }],
            relations: [
                { id: "e1", kind: "ASSOCIATION", fromId: "a", toId: "b", associationClassId: "missing" },
                { id: "e2", kind: "ASSOCIATION", fromId: "a", toId: "b", associationClassId: "a" },
                { id: "e3", kind: "ASSOCIATION", fromId: "a", toId: "b", associationClassId: "b" },
                { id: "e4", kind: "ASSOCIATION", fromId: "a", toId: "b", associationClassId: "c" },
                { id: "e5", kind: "ASSOCIATION", fromId: "b", toId: "d", associationClassId: "c" },
                { id: "e6", kind: "ASSOCIATION", fromId: "c", toId: "d", associationClassId: "d" }
            ]
        });
        expect(normalized.relations.map((r) => [r.id, r.associationClassId ?? null])).toEqual([
            ["e1", null],
            ["e2", null],
            ["e3", null],
            ["e4", "c"],
            ["e5", null],
            ["e6", null]
        ]);
        for (const r of normalized.relations) {
            if (r.id !== "e4") {
                expect("associationClassId" in r).toBe(false);
            }
        }
    });

    it("accepts a relation with DIRECTED_ASSOCIATION and an association class together", () => {
        const normalized = normalizeModel({
            classifiers: [{ id: "a", name: "A" }, { id: "b", name: "B" }, { id: "c", name: "C" }],
            relations: [{ id: "e1", kind: "DIRECTED_ASSOCIATION", fromId: "a", toId: "b", associationClassId: "c" }]
        });
        expect(normalized.relations[0]).toMatchObject({ kind: "DIRECTED_ASSOCIATION", associationClassId: "c" });
    });
});

describe("associationClassId — operations (§10.8 / AC-76 / AC-80)", () => {
    it("addRelation never writes an associationClassId key", () => {
        const m = baseModel();
        const res = addRelation(m, { kind: "DIRECTED_ASSOCIATION", fromId: "a", toId: "c" });
        expect(res.ok).toBe(true);
        if (!res.ok) return;
        expect("associationClassId" in res.relation).toBe(false);
    });

    it("setRelationAssociationClass assigns, replaces, clears, and moves a node off its previous relation", () => {
        const m = baseModel();
        const r1 = m.relations[0] as ClassRelation;
        const r2 = m.relations[1] as ClassRelation;

        expect(setRelationAssociationClass(m, r1.id, "d")).toMatchObject({ ok: true });
        expect(r1.associationClassId).toBe("d");

        // Attaching the same node to another relation detaches it from the old one (one relation per node).
        expect(setRelationAssociationClass(m, r2.id, "d")).toMatchObject({ ok: true });
        expect("associationClassId" in r1).toBe(false);
        expect(r2.associationClassId).toBe("d");

        // Replace with another node.
        expect(setRelationAssociationClass(m, r2.id, "e")).toMatchObject({ ok: true });
        expect(r2.associationClassId).toBe("e");

        // Clear with null.
        expect(setRelationAssociationClass(m, r2.id, null)).toMatchObject({ ok: true });
        expect("associationClassId" in r2).toBe(false);
    });

    it("setRelationAssociationClass rejects endpoints, unknown nodes and unknown relations", () => {
        const m = baseModel();
        const r1 = m.relations[0] as ClassRelation;
        const endpoint = setRelationAssociationClass(m, r1.id, "a");
        expect(endpoint.ok).toBe(false);
        expect(r1.associationClassId).toBeUndefined();
        const endpointTo = setRelationAssociationClass(m, r1.id, "b");
        expect(endpointTo.ok).toBe(false);
        const missingNode = setRelationAssociationClass(m, r1.id, "nope");
        expect(missingNode.ok).toBe(false);
        const missingRelation = setRelationAssociationClass(m, "e-missing", "c");
        expect(missingRelation.ok).toBe(false);
        expect(r1.associationClassId).toBeUndefined();
    });

    it("updateRelation clears the association class when an endpoint change makes it an endpoint", () => {
        const m = baseModel();
        const r1 = m.relations[0] as ClassRelation;
        setRelationAssociationClass(m, r1.id, "c");
        // Change target b → d (c is still a valid association class).
        expect(updateRelation(m, r1.id, { toId: "d" })).toMatchObject({ ok: true });
        expect(r1.associationClassId).toBe("c");
        // Change target d → c: the association class becomes an endpoint → reference cleared.
        expect(updateRelation(m, r1.id, { toId: "c" })).toMatchObject({ ok: true });
        expect("associationClassId" in r1).toBe(false);
    });

    it("deleteClassifier clears references to the deleted node and removes endpoint relations as before", () => {
        const m = baseModel();
        setRelationAssociationClass(m, "r1", "c");
        expect(deleteClassifier(m, "c")).toBe(1); // r2 (b → c) is removed as an endpoint relation
        expect(m.relations.map((r) => r.id)).toEqual(["r1"]);
        expect("associationClassId" in m.relations[0]).toBe(false);
        expect(m.classifiers.some((c) => c.id === "c")).toBe(false);
    });

    it("deleteBounded Context clears references to association classes inside the bounded context and keeps surviving relations", () => {
        const m = baseModel();
        setRelationAssociationClass(m, "r1", "d"); // d lives in p1
        expect(deletePackage(m, "p1")).toMatchObject({ classifiers: 1 });
        expect(m.relations.map((r) => r.id)).toEqual(["r1", "r2"]);
        expect("associationClassId" in m.relations[0]).toBe(false);
        expect(m.relations[1].kind).toBe("DIRECTED_ASSOCIATION");
    });

    it("deleteRelation leaves the former association class node in the model untouched", () => {
        const m = baseModel();
        setRelationAssociationClass(m, "r1", "c");
        expect(deleteRelation(m, "r1")).toBe(true);
        expect(m.relations.map((r) => r.id)).toEqual(["r2"]);
        expect(m.classifiers.find((c) => c.id === "c")).toBeTruthy();
        expect(m.classifiers.find((c) => c.id === "c")?.packageId).toBeNull();
    });

    it("new classifiers created for association classes append cleanly", () => {
        const m = baseModel();
        const created = addClassifier(m, "class", null, "关联类");
        expect(created).not.toBeNull();
        if (!created) return;
        expect(setRelationAssociationClass(m, "r1", created.id)).toMatchObject({ ok: true });
        expect(m.relations[0].associationClassId).toBe(created.id);
    });
});
