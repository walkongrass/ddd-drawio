import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { setMessages } from "@/i18n";
import {
    formatClassMultiDelete,
    formatUcMultiDelete,
    multiDeletedToast,
    performClassMultiDelete,
    performUcMultiDelete,
    planClassMultiDelete,
    planUcMultiDelete
} from "@/model/uml/batchDelete";
import { createSampleModel, createUseCaseSample } from "@/model/uml/sample";
import type { Model } from "@/model/uml/types";

const zh = JSON.parse(readFileSync("i18n/zh_CN.json", "utf8")) as Record<string, string>;
const en = JSON.parse(readFileSync("i18n/en_US.json", "utf8")) as Record<string, string>;

function ucModel(): Model {
    return { name: "uc", packages: [], classifiers: [], relations: [], useCase: createUseCaseSample() };
}

beforeEach(() => {
    setMessages(zh, "zh-CN");
});

describe("0.10.0 §23.4 class batch delete (AC-367–372 core)", () => {
    it("counts selected by type and cascade = delete union − selected set (bounded context + a member already inside it)", () => {
        const model = createSampleModel();
        const items = [
            { type: "package" as const, id: "pkg-pay" },
            { type: "classifier" as const, id: "n-card" }
        ];
        const plan = planClassMultiDelete(model, items);
        expect(plan.selectedCount).toBe(2);
        // 选中：类 1（n-card）、包 1（pkg-pay）
        expect(plan.selected).toEqual({ classes: 1, interfaces: 0, packages: 1, notes: 0 });
        // 将一并删除：类 1（n-alipay）、接口 1（n-channel）、关系 3（e-card-channel / e-alipay-channel / e-order-pay）
        expect(plan.cascade).toEqual({ subPackages: 0, classes: 1, interfaces: 1, relations: 3, notes: 0 });
        expect(plan.hasCascade).toBe(true);
        // Planning never mutates the model.
        expect(model.packages.some((p) => p.id === "pkg-pay")).toBe(true);
        expect(model.classifiers.some((c) => c.id === "n-card")).toBe(true);

        const text = formatClassMultiDelete(plan);
        expect(text.title).toBe("删除选中的 2 项");
        expect(text.selectedLine).toBe("选中：类 1 个、限界上下文 1 个。");
        expect(text.impactLine).toBe("将一并删除：类 1 个、接口 1 个、关系 3 条。");
        expect(text.lines).toEqual([text.selectedLine, text.impactLine]);
    });

    it("deduplicates overlapping selections (bounded context + descendant bounded context + member) and performs the deletes once", () => {
        const model: Model = {
            name: "nested",
            packages: [
                { id: "P", name: "P", parentId: null },
                { id: "C", name: "C", parentId: "P" },
                { id: "Q", name: "Q", parentId: null }
            ],
            classifiers: [
                { id: "a", kind: "class", packageId: "P", name: "A", abstract: false, attributes: [], methods: [] },
                { id: "b", kind: "class", packageId: "C", name: "B", abstract: false, attributes: [], methods: [] },
                { id: "q", kind: "class", packageId: "Q", name: "QClass", abstract: false, attributes: [], methods: [] }
            ],
            relations: [{ id: "r-ab", kind: "ASSOCIATION", fromId: "a", toId: "b", label: "", fromMultiplicity: "", toMultiplicity: "" }]
        };
        const plan = planClassMultiDelete(model, [
            { type: "package", id: "P" },
            { type: "package", id: "C" },
            { type: "classifier", id: "b" }
        ]);
        // 选中：类 1、包 2；级联：类 1（a）、关系 1
        expect(plan.selected).toEqual({ classes: 1, interfaces: 0, packages: 2, notes: 0 });
        expect(plan.cascade).toEqual({ subPackages: 0, classes: 1, interfaces: 0, relations: 1, notes: 0 });

        const count = performClassMultiDelete(model, [
            { type: "package", id: "P" },
            { type: "package", id: "C" },
            { type: "classifier", id: "b" }
        ]);
        expect(count).toBe(3);
        expect(model.packages.map((p) => p.id)).toEqual(["Q"]);
        expect(model.classifiers.map((c) => c.id)).toEqual(["q"]);
        expect(model.relations).toEqual([]);
    });

    it("notes only (≥ 2): selected line only, no impact line; single note delete behaviour is untouched elsewhere", () => {
        const model = createSampleModel();
        model.notes = [
            { id: "nt1", targetKind: "classifier", targetId: "n-order", text: "one" },
            { id: "nt2", targetKind: "package", targetId: "pkg-order", text: "two" }
        ];
        model.layout = { notes: { nt1: { x: 10, y: 20 } } };
        const items = [
            { type: "note" as const, id: "nt1" },
            { type: "note" as const, id: "nt2" }
        ];
        const plan = planClassMultiDelete(model, items);
        expect(plan.selected).toEqual({ classes: 0, interfaces: 0, packages: 0, notes: 2 });
        expect(plan.cascade).toEqual({ subPackages: 0, classes: 0, interfaces: 0, relations: 0, notes: 0 });
        expect(plan.hasCascade).toBe(false);
        const text = formatClassMultiDelete(plan);
        expect(text.selectedLine).toBe("选中：备注 2 条。");
        expect(text.impactLine).toBe("");
        expect(text.lines).toEqual(["选中：备注 2 条。"]);

        const count = performClassMultiDelete(model, items);
        expect(count).toBe(2);
        expect(model.notes).toBeUndefined();
        expect(model.layout?.notes).toBeUndefined();
    });

    it("deleting a classifier cascades its relations and attached notes (counts in the impact line)", () => {
        const model = createSampleModel();
        model.notes = [
            { id: "nt-rel", targetKind: "relation", targetId: "e-order-items", text: "rel note" },
            { id: "nt-cls", targetKind: "classifier", targetId: "n-order-item", text: "cls note" },
            { id: "nt-keep", targetKind: "classifier", targetId: "n-product", text: "keep" }
        ];
        const plan = planClassMultiDelete(model, [
            { type: "classifier", id: "n-order" },
            { type: "classifier", id: "n-order-item" }
        ]);
        expect(plan.selected).toEqual({ classes: 2, interfaces: 0, packages: 0, notes: 0 });
        // relations touching n-order or n-order-item: e-order-items, e-item-product, e-order-pay → 3; notes: nt-rel + nt-cls → 2
        expect(plan.cascade).toEqual({ subPackages: 0, classes: 0, interfaces: 0, relations: 3, notes: 2 });
        expect(formatClassMultiDelete(plan).impactLine).toBe("将一并删除：关系 3 条、备注 2 条。");

        performClassMultiDelete(model, [
            { type: "classifier", id: "n-order" },
            { type: "classifier", id: "n-order-item" }
        ]);
        expect(model.classifiers.some((c) => c.id === "n-order")).toBe(false);
        expect(model.classifiers.some((c) => c.id === "n-order-item")).toBe(false);
        expect(model.relations.map((r) => r.id)).toEqual(["e-card-channel", "e-alipay-channel"]);
        expect(model.notes?.map((n) => n.id)).toEqual(["nt-keep"]);
        expect(model.layout).toBeUndefined();
    });
});

describe("0.10.0 §23.4 use case batch delete (AC-367–372 core)", () => {
    it("boundary + a member: relation cascade counted once; unselected members become unassigned and are reported", () => {
        const model = ucModel();
        const items = [
            { type: "boundary" as const, id: "sb-shop" },
            { type: "usecase" as const, id: "uc-browse" },
            { type: "actor" as const, id: "ac-customer" }
        ];
        const plan = planUcMultiDelete(model, items);
        expect(plan.selectedCount).toBe(3);
        expect(plan.selected).toEqual({ actors: 1, useCases: 1, boundaries: 1 });
        // relations touching ac-customer: ur-c-browse, ur-c-order, ur-c-query, ur-c-cancel, ur-vip-gen = 5
        expect(plan.cascade).toEqual({ relations: 5 });
        expect(plan.hasCascade).toBe(true);
        // sb-shop has 8 use cases; uc-browse is selected → 7 unselected members survive as unassigned.
        expect(plan.unassignedUseCases).toBe(7);

        const text = formatUcMultiDelete(plan);
        expect(text.title).toBe("删除选中的 3 项");
        expect(text.selectedLine).toBe("选中：参与者 1 个、用例 1 个、系统边界 1 个。");
        expect(text.impactLine).toBe("将一并删除：关系 5 条。");
        expect(text.unassignedLine).toBe("边界内的 7 个用例不会删除，将变为未归属。");
        expect(text.lines).toEqual([text.selectedLine, text.impactLine, text.unassignedLine]);

        const count = performUcMultiDelete(model, items);
        expect(count).toBe(3);
        const uc = model.useCase!;
        expect(uc.actors.map((a) => a.id)).toEqual(["ac-vip", "ac-paygate", "ac-admin"]);
        expect(uc.useCases.some((n) => n.id === "uc-browse")).toBe(false);
        expect(uc.useCases).toHaveLength(7);
        expect(uc.useCases.every((n) => n.boundaryId === null)).toBe(true);
        expect(uc.boundaries).toEqual([]);
        expect(uc.relations.map((r) => r.id).sort()).toEqual(["ur-admin-manage", "ur-cancel-order", "ur-order-ship", "ur-pay-pay", "ur-refund-query"]);
    });

    it("boundary with all of its members selected → no unassigned sentence; boundary only → no relation cascade", () => {
        const model = ucModel();
        const items = [
            ...model.useCase!.useCases.map((n) => ({ type: "usecase" as const, id: n.id })),
            { type: "boundary" as const, id: "sb-shop" }
        ];
        const plan = planUcMultiDelete(model, items);
        expect(plan.selected.boundaries).toBe(1);
        expect(plan.selected.useCases).toBe(8);
        expect(plan.unassignedUseCases).toBe(0);
        expect(formatUcMultiDelete(plan).unassignedLine).toBe("");
        // all 8 use cases selected → the 9 use-case-side relations cascade; actor-only ur-vip-gen survives
        expect(plan.cascade.relations).toBe(9);

        const model2 = ucModel();
        const plan2 = planUcMultiDelete(model2, [
            { type: "boundary", id: "sb-shop" },
            { type: "actor", id: "ac-vip" }
        ]);
        expect(plan2.selected).toEqual({ actors: 1, useCases: 0, boundaries: 1 });
        // ac-vip only has ur-vip-gen → cascade relations 1
        expect(plan2.cascade.relations).toBe(1);
        expect(plan2.unassignedUseCases).toBe(8);
    });

    it("empty / missing use case diagram returns zero counts", () => {
        const model: Model = { name: "empty", packages: [], classifiers: [], relations: [] };
        const plan = planUcMultiDelete(model, [
            { type: "actor", id: "a" },
            { type: "usecase", id: "u" }
        ]);
        expect(plan.selected).toEqual({ actors: 0, useCases: 0, boundaries: 0 });
        expect(plan.hasCascade).toBe(false);
        expect(plan.unassignedUseCases).toBe(0);
    });
});

describe("0.10.0 §23.5 batch delete copy (zh / en)", () => {
    it("English locale formats the same structure with the en-US fragment keys", () => {
        setMessages(en, "en_US");
        const plan = planClassMultiDelete(createSampleModel(), [
            { type: "package", id: "pkg-pay" },
            { type: "classifier", id: "n-card" }
        ]);
        const text = formatClassMultiDelete(plan);
        expect(text.title).toBe("Delete 2 selected items");
        expect(text.selectedLine).toBe("Selected: 1 class(es), 1 bounded context(s).");
        expect(text.impactLine).toBe("Will also delete: 1 class(es), 1 interface(s), 3 relation(s).");
        expect(multiDeletedToast(2)).toBe("Deleted 2 selected items");
        setMessages(zh, "zh-CN");
        expect(multiDeletedToast(2)).toBe("已删除选中的 2 项");
    });
});
