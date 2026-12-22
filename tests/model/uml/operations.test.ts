import { describe, expect, it } from "vitest";
import {
    addClassifier,
    addMemberLines,
    addPackage,
    addRelation,
    childPackages,
    classifierDeleteImpact,
    contextPackageId,
    deleteClassifier,
    deleteMemberLine,
    deletePackage,
    deleteRelation,
    duplicateClassifier,
    findClassifier,
    findPackage,
    findRelation,
    insertMemberLine,
    listPackageOptions,
    moveClassifier,
    moveMemberLine,
    movePackage,
    packageDescendants,
    packageDepth,
    packagesInPreorder,
    packageStats,
    relatedRelations,
    splitMemberLines,
    updateMemberLine,
    updateRelation
} from "@/model/uml/operations";
import { createSampleModel, modelCounts } from "@/model/uml/sample";
import { cls, clone, model, pkg, rel, validModel } from "./fixtures";

describe("sample model", () => {
    it("matches spec §1.7 counts", () => {
        const sample = createSampleModel();
        expect(modelCounts(sample)).toEqual({
            packages: 3,
            classes: 5,
            interfaces: 1,
            attributes: 12,
            methods: 9,
            relations: 5,
            notes: 0
        });
        expect(sample.name).toBe("电商订单系统");
        expect(sample.classifiers.map((c) => [c.id, c.kind, c.packageId])).toEqual([
            ["n-order-item", "class", "pkg-order"],
            ["n-order", "class", "pkg-order"],
            ["n-product", "class", "pkg-product"],
            ["n-channel", "interface", "pkg-pay"],
            ["n-card", "class", "pkg-pay"],
            ["n-alipay", "class", "pkg-pay"]
        ]);
        expect(sample.relations.map((r) => [r.id, r.kind, r.fromId, r.toId, r.label, r.fromMultiplicity, r.toMultiplicity])).toEqual([
            ["e-order-items", "COMPOSITION", "n-order", "n-order-item", "订单项", "", "0..*"],
            ["e-item-product", "ASSOCIATION", "n-order-item", "n-product", "", "", "1"],
            ["e-order-pay", "DEPENDENCY", "n-order", "n-channel", "发起支付", "", ""],
            ["e-card-channel", "REALIZATION", "n-card", "n-channel", "", "", ""],
            ["e-alipay-channel", "REALIZATION", "n-alipay", "n-channel", "", "", ""]
        ]);
        // Fresh copy each call.
        const other = createSampleModel();
        other.packages[0].name = "changed";
        expect(createSampleModel().packages[0].name).toBe("订单");
    });
});

describe("bounded context operations", () => {
    it("adds top-level and child bounded contexts with generated ids", () => {
        const m = model();
        const top = addPackage(m, null, "新限界上下文");
        expect(top).not.toBeNull();
        expect(top!.id).toMatch(/^pkg-/);
        expect(top!.parentId).toBeNull();
        const child = addPackage(m, top!.id, "新子限界上下文");
        expect(child!.parentId).toBe(top!.id);
        expect(addPackage(m, "missing")).toBeNull();
        expect(m.packages).toHaveLength(2);
    });

    it("returns descendants, depth, preorder and child lists", () => {
        const m = model({
            packages: [pkg("a", "A"), pkg("b", "B", "a"), pkg("c", "C", "b"), pkg("d", "D"), pkg("e", "E", "a")]
        });
        expect([...packageDescendants(m, "a")]).toEqual(["a", "b", "c", "e"]);
        expect(packageDepth(m, "c")).toBe(2);
        expect(packageDepth(m, "d")).toBe(0);
        expect(packagesInPreorder(m).map((p) => p.id)).toEqual(["a", "b", "c", "e", "d"]);
        expect(childPackages(m, "a").map((p) => p.id)).toEqual(["b", "e"]);
    });

    it("lists dropdown options with depth and excludes self + descendants", () => {
        const m = model({
            packages: [pkg("a", "A"), pkg("b", "B", "a"), pkg("c", "C", "b"), pkg("d", "D")]
        });
        expect(listPackageOptions(m).map((o) => [o.id, o.depth])).toEqual([
            ["a", 0],
            ["b", 1],
            ["c", 2],
            ["d", 0]
        ]);
        expect(listPackageOptions(m, "b").map((o) => o.id)).toEqual(["a", "d"]);
    });

    it("moves bounded contexts and refuses self / descendant / missing targets", () => {
        const m = model({ packages: [pkg("a", "A"), pkg("b", "B", "a"), pkg("c", "C", "b"), pkg("d", "D")] });
        expect(movePackage(m, "a", "c")).toBe(false);
        expect(movePackage(m, "a", "a")).toBe(false);
        expect(movePackage(m, "c", "d")).toBe(true);
        expect(findPackage(m, "c")!.parentId).toBe("d");
        expect(movePackage(m, "a", "c")).toBe(true);
        expect(movePackage(m, "a", "missing")).toBe(false);
        expect(movePackage(m, "missing", null)).toBe(false);
        expect(movePackage(m, "c", null)).toBe(true);
        expect(findPackage(m, "c")!.parentId).toBeNull();
    });

    it("computes bounded context stats including descendants", () => {
        const m = model({
            packages: [pkg("a", "A"), pkg("b", "B", "a"), pkg("c", "C", "b"), pkg("d", "D")],
            classifiers: [
                cls("k1", "K1", "class", "a"),
                cls("k2", "K2", "class", "b"),
                cls("k3", "K3", "interface", "c"),
                cls("k4", "K4", "class", "d")
            ],
            relations: [
                rel("r1", "ASSOCIATION", "k1", "k2"),
                rel("r2", "ASSOCIATION", "k2", "k4"),
                rel("r3", "ASSOCIATION", "k3", "k1"),
                rel("r4", "ASSOCIATION", "k4", "k4") // invalid self but still counted if touching
            ]
        });
        expect(packageStats(m, "a")).toEqual({ packages: 2, classes: 2, interfaces: 1, relations: 3 });
        expect(packageStats(m, "b")).toEqual({ packages: 1, classes: 1, interfaces: 1, relations: 3 });
        expect(packageStats(m, "d")).toEqual({ packages: 0, classes: 1, interfaces: 0, relations: 2 });
    });

    it("deletes a bounded context with cascade and reports counts", () => {
        const m = model({
            packages: [pkg("a", "A"), pkg("b", "B", "a"), pkg("d", "D")],
            classifiers: [cls("k1", "K1", "class", "a"), cls("k2", "K2", "class", "b"), cls("k4", "K4", "class", "d")],
            relations: [rel("r1", "ASSOCIATION", "k1", "k4"), rel("r2", "DEPENDENCY", "k2", "k1"), rel("r3", "ASSOCIATION", "k4", "k4")]
        });
        expect(deletePackage(m, "a")).toEqual({ packages: 2, classifiers: 2, relations: 2, notes: 0 });
        expect(m.packages.map((p) => p.id)).toEqual(["d"]);
        expect(m.classifiers.map((c) => c.id)).toEqual(["k4"]);
        expect(m.relations.map((r) => r.id)).toEqual(["r3"]);
        expect(deletePackage(m, "missing")).toBeNull();
    });
});

describe("classifier operations", () => {
    it("adds classes / interfaces with spec default names", () => {
        const m = model({ packages: [pkg("p1", "P")] });
        const c = addClassifier(m, "class", "p1");
        const i = addClassifier(m, "interface");
        expect(c).toMatchObject({ kind: "class", packageId: "p1", name: "新类", abstract: false, attributes: [], methods: [] });
        expect(i).toMatchObject({ kind: "interface", packageId: null, name: "新接口" });
        expect(c!.id).toMatch(/^n-/);
        expect(addClassifier(m, "class", "missing")).toBeNull();
    });

    it("duplicates a classifier after the original with fresh member ids and no relations", () => {
        const m = createSampleModel();
        const before = m.classifiers.length;
        const copy = duplicateClassifier(m, "n-order", "n-order-copy")!;
        expect(m.classifiers).toHaveLength(before + 1);
        expect(m.classifiers[m.classifiers.findIndex((c) => c.id === "n-order-copy") - 1].id).toBe("n-order");
        expect(copy.name).toBe("订单 Order 副本");
        expect(copy.packageId).toBe("pkg-order");
        expect(copy.attributes.map((a) => a.text)).toEqual(findClassifier(m, "n-order")!.attributes.map((a) => a.text));
        expect(copy.methods).toHaveLength(3);
        const originalIds = new Set([...findClassifier(m, "n-order")!.attributes, ...findClassifier(m, "n-order")!.methods].map((l) => l.id));
        for (const line of [...copy.attributes, ...copy.methods]) {
            expect(line.id).toMatch(/^m-/);
            expect(originalIds.has(line.id)).toBe(false);
        }
        // Relations are not copied.
        expect(relatedRelations(m, "n-order-copy")).toEqual([]);
    });

    it("uses 未命名 when the name is blank and truncates to 40 code points", () => {
        const m = model({ classifiers: [cls("a", "   "), cls("b", "长".repeat(40))] });
        expect(duplicateClassifier(m, "a")!.name).toBe("未命名 副本");
        const longCopy = duplicateClassifier(m, "b")!;
        expect(Array.from(longCopy.name).length).toBe(40);
        expect(longCopy.name.startsWith("长".repeat(39))).toBe(true);
        const shorter = model({ classifiers: [cls("c", "长".repeat(39))] });
        expect(duplicateClassifier(shorter, "c")!.name).toBe("长".repeat(39) + " ");
        const fits = model({ classifiers: [cls("d", "短名".repeat(12))] });
        expect(duplicateClassifier(fits, "d")!.name.endsWith("副本")).toBe(true);
        expect(Array.from(duplicateClassifier(fits, "d")!.name).length).toBeLessThanOrEqual(40);
        expect(duplicateClassifier(m, "missing")).toBeNull();
    });

    it("moves classifiers between bounded contexts and to root", () => {
        const m = createSampleModel();
        expect(moveClassifier(m, "n-order", "pkg-pay")).toBe(true);
        expect(findClassifier(m, "n-order")!.packageId).toBe("pkg-pay");
        expect(moveClassifier(m, "n-order", null)).toBe(true);
        expect(findClassifier(m, "n-order")!.packageId).toBeNull();
        expect(moveClassifier(m, "n-order", "missing")).toBe(false);
        expect(moveClassifier(m, "missing", null)).toBe(false);
    });

    it("deletes a classifier and all relations touching it", () => {
        const m = createSampleModel();
        expect(classifierDeleteImpact(m, "n-channel")).toEqual({ relations: 3, notes: 0 });
        expect(deleteClassifier(m, "n-channel")).toBe(3);
        expect(findClassifier(m, "n-channel")).toBeUndefined();
        expect(m.relations.map((r) => r.id)).toEqual(["e-order-items", "e-item-product"]);
        expect(deleteClassifier(m, "missing")).toBeNull();
    });
});

describe("relation operations", () => {
    it("adds relations with ASSOCIATION default and validates rules", () => {
        const m = model({ classifiers: [cls("a", "A"), cls("b", "B"), cls("i", "I", "interface")] });
        const first = addRelation(m, { fromId: "a", toId: "b" });
        expect(first.ok).toBe(true);
        if (first.ok) {
            expect(first.relation).toMatchObject({ kind: "ASSOCIATION", fromId: "a", toId: "b", label: "", fromMultiplicity: "", toMultiplicity: "" });
            expect(first.relation.id).toMatch(/^e-/);
        }
        // Reverse direction is allowed.
        expect(addRelation(m, { fromId: "b", toId: "a" }).ok).toBe(true);
        // Same kind + same direction is a duplicate.
        const dup = addRelation(m, { fromId: "a", toId: "b" });
        expect(dup).toEqual({ ok: false, reason: "已存在相同的「关联」关系（A → B）" });
        // Different kind on the same pair is allowed.
        expect(addRelation(m, { fromId: "a", toId: "b", kind: "COMPOSITION" }).ok).toBe(true);
        // Self link.
        expect(addRelation(m, { fromId: "a", toId: "a" })).toEqual({ ok: false, reason: "不能连到自身" });
        // Endpoint type rules.
        expect(addRelation(m, { fromId: "i", toId: "a", kind: "INHERITANCE" })).toEqual({ ok: false, reason: "「继承」只能从类指向类" });
        expect(addRelation(m, { fromId: "a", toId: "i", kind: "REALIZATION" }).ok).toBe(true);
        expect(addRelation(m, { fromId: "a", toId: "i", kind: "AGGREGATION" })).toEqual({ ok: false, reason: "「聚合/组合」只能从类指向类" });
        expect(addRelation(m, { fromId: "a", toId: "missing" })).toEqual({ ok: false, reason: "起点或终点不存在" });
    });

    it("updates fields and rejects type changes that violate endpoint rules", () => {
        const m = model({ classifiers: [cls("a", "A"), cls("b", "B"), cls("i", "I", "interface")] });
        const added = addRelation(m, { fromId: "a", toId: "b" }, "e1");
        expect(added.ok).toBe(true);
        const ok = updateRelation(m, "e1", { kind: "COMPOSITION", label: "订单项", toMultiplicity: "0..*" });
        expect(ok).toMatchObject({ ok: true });
        expect(findRelation(m, "e1")).toMatchObject({ kind: "COMPOSITION", label: "订单项", toMultiplicity: "0..*" });
        const bad = updateRelation(m, "e1", { kind: "REALIZATION" });
        expect(bad).toEqual({ ok: false, reason: "「实现」只能从类指向接口" });
        expect(findRelation(m, "e1")!.kind).toBe("COMPOSITION");
        expect(updateRelation(m, "missing", { label: "x" })).toEqual({ ok: false, reason: "关系不存在" });
    });

    it("auto-switches the kind to ASSOCIATION when an endpoint change makes it invalid", () => {
        const m = model({ classifiers: [cls("a", "A"), cls("b", "B"), cls("i", "I", "interface")] });
        addRelation(m, { fromId: "a", toId: "b", kind: "COMPOSITION" }, "e1");
        const res = updateRelation(m, "e1", { toId: "i" });
        expect(res).toMatchObject({ ok: true, autoSwitched: { from: "COMPOSITION", to: "ASSOCIATION" } });
        expect(findRelation(m, "e1")).toMatchObject({ kind: "ASSOCIATION", fromId: "a", toId: "i" });

        // REALIZATION class→interface moved to class→class falls back to ASSOCIATION too.
        addRelation(m, { fromId: "a", toId: "i", kind: "REALIZATION" }, "e2");
        const res2 = updateRelation(m, "e2", { toId: "b" });
        expect(res2).toMatchObject({ ok: true, autoSwitched: { from: "REALIZATION", to: "ASSOCIATION" } });
        expect(findRelation(m, "e2")).toMatchObject({ kind: "ASSOCIATION", fromId: "a", toId: "b" });
    });

    it("keeps the kind when it is still allowed after an endpoint change", () => {
        const m = model({ classifiers: [cls("a", "A"), cls("b", "B"), cls("c", "C")] });
        addRelation(m, { fromId: "a", toId: "b", kind: "INHERITANCE" }, "e1");
        const res = updateRelation(m, "e1", { toId: "c" });
        expect(res.ok).toBe(true);
        if (res.ok) {
            expect(res.autoSwitched).toBeUndefined();
        }
        expect(findRelation(m, "e1")).toMatchObject({ kind: "INHERITANCE", fromId: "a", toId: "c" });
    });

    it("rejects endpoint changes to the same node, duplicates, or missing endpoints without mutating", () => {
        const m = model({ classifiers: [cls("a", "A"), cls("b", "B"), cls("c", "C")] });
        addRelation(m, { fromId: "a", toId: "b", kind: "ASSOCIATION" }, "e1");
        addRelation(m, { fromId: "a", toId: "c", kind: "ASSOCIATION" }, "e2");
        const self = updateRelation(m, "e1", { toId: "a" });
        expect(self).toEqual({ ok: false, reason: "关系的起点和终点不能是同一个节点" });
        const dup = updateRelation(m, "e1", { toId: "c" });
        expect(dup).toEqual({ ok: false, reason: "已存在相同的「关联」关系（A → C）" });
        const missing = updateRelation(m, "e1", { toId: "missing" });
        expect(missing).toEqual({ ok: false, reason: "起点或终点不存在" });
        expect(findRelation(m, "e1")).toMatchObject({ fromId: "a", toId: "b", kind: "ASSOCIATION" });
    });

    it("deletes relations", () => {
        const m = createSampleModel();
        expect(deleteRelation(m, "e-order-pay")).toBe(true);
        expect(findRelation(m, "e-order-pay")).toBeUndefined();
        expect(deleteRelation(m, "e-order-pay")).toBe(false);
    });
});

describe("member line operations", () => {
    it("splits batch input into trimmed non-empty lines", () => {
        expect(splitMemberLines("- a: int\r\n\r\n  - b: int  \n\t\n")).toEqual(["- a: int", "- b: int"]);
        expect(splitMemberLines("")).toEqual([]);
    });

    it("appends batch lines, ignoring blanks, with unique ids", () => {
        const m = model({ classifiers: [cls("c1", "A")] });
        const res = addMemberLines(m, "c1", "attributes", ["- a: int", "   ", " - b: int ", "- a: int"]);
        expect(res.added.map((l) => l.text)).toEqual(["- a: int", "- b: int", "- a: int"]);
        expect(new Set(res.added.map((l) => l.id)).size).toBe(3);
        for (const line of res.added) {
            expect(line.id).toMatch(/^m-/);
        }
        expect(findClassifier(m, "c1")!.attributes).toHaveLength(3);
        expect(addMemberLines(m, "missing", "attributes", ["x"]).added).toEqual([]);
    });

    it("keeps empty lines when inserting after a line", () => {
        const m = model({ classifiers: [cls("c1", "A", "class", null, { methods: [{ id: "m1", text: "+ a()" }] })] });
        const blank = insertMemberLine(m, "c1", "methods", "m1");
        expect(blank).toMatchObject({ text: "" });
        expect(findClassifier(m, "c1")!.methods.map((l) => l.text)).toEqual(["+ a()", ""]);
        const tail = insertMemberLine(m, "c1", "methods", null, "+ z()");
        expect(findClassifier(m, "c1")!.methods.map((l) => l.text)).toEqual(["+ a()", "", "+ z()"]);
        expect(tail!.text).toBe("+ z()");
    });

    it("updates, deletes and reorders lines with boundary checks", () => {
        const m = model({
            classifiers: [
                cls("c1", "A", "class", null, {
                    attributes: [
                        { id: "m1", text: "- a" },
                        { id: "m2", text: "- b" },
                        { id: "m3", text: "- c" }
                    ]
                })
            ]
        });
        expect(updateMemberLine(m, "c1", "attributes", "m2", "- B\nx")).toBe(true);
        expect(findClassifier(m, "c1")!.attributes[1].text).toBe("- B x");
        expect(updateMemberLine(m, "c1", "attributes", "missing", "x")).toBe(false);

        expect(moveMemberLine(m, "c1", "attributes", "m1", -1)).toBe(false);
        expect(moveMemberLine(m, "c1", "attributes", "m3", 1)).toBe(false);
        expect(moveMemberLine(m, "c1", "attributes", "m3", -1)).toBe(true);
        expect(findClassifier(m, "c1")!.attributes.map((l) => l.id)).toEqual(["m1", "m3", "m2"]);
        expect(moveMemberLine(m, "c1", "attributes", "m1", 1)).toBe(true);
        expect(findClassifier(m, "c1")!.attributes.map((l) => l.id)).toEqual(["m3", "m1", "m2"]);

        expect(deleteMemberLine(m, "c1", "attributes", "m1")).toBe(true);
        expect(findClassifier(m, "c1")!.attributes.map((l) => l.id)).toEqual(["m3", "m2"]);
        expect(deleteMemberLine(m, "c1", "attributes", "m1")).toBe(false);
    });
});

describe("selection context helpers", () => {
    it("resolves the context bounded context for the add buttons", () => {
        const m = createSampleModel();
        expect(contextPackageId(m, { type: "package", id: "pkg-pay" })).toBe("pkg-pay");
        expect(contextPackageId(m, { type: "classifier", id: "n-card" })).toBe("pkg-pay");
        expect(contextPackageId(m, { type: "relation", id: "e-order-pay" })).toBeNull();
        expect(contextPackageId(m, null)).toBeNull();
        expect(contextPackageId(m, { type: "classifier", id: "missing" })).toBeNull();
        const root = addClassifier(m, "class", null, "Root");
        expect(contextPackageId(m, { type: "classifier", id: root!.id })).toBeNull();
    });

    it("valid clone fixture still validates (sanity)", () => {
        expect(validModel()).toEqual(clone(createSampleModel()));
    });
});
