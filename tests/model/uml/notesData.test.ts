import { describe, expect, it } from "vitest";
import { collectIds } from "@/model/uml/ids";
import { normalizeModel, normalizeNoteText } from "@/model/uml/normalize";
import {
    addNote,
    addClassifier,
    classifierDeleteImpact,
    clearLayoutOverrides,
    clearNoteLayoutOverride,
    contextPackageId,
    deleteClassifier,
    deleteNote,
    deletePackage,
    deleteRelation,
    duplicateClassifier,
    findNote,
    noteDeleteImpact,
    notesForTarget,
    setNoteLayoutOverride,
    updateNote
} from "@/model/uml/operations";
import { createSampleModel, modelCounts } from "@/model/uml/sample";
import { nextModelFile, parseProjectFile, serializeModelFile } from "@/model/uml/storage";
import { validateModel } from "@/model/uml/validate";
import type { Model, Note } from "@/model/uml/types";
import { MAX_NOTES } from "@/model/uml/types";
import { cls, model, pkg, rel } from "./fixtures";

function note(id: string, text: string, targetKind: Note["targetKind"] = "classifier", targetId = "c1"): Note {
    return { id, text, targetKind, targetId };
}

/** A small model with one package, two classifiers and one relation, all valid note targets. */
function baseModel(): Model {
    return model({
        packages: [pkg("p1", "订单"), pkg("p2", "支付")],
        classifiers: [cls("c1", "订单", "class", "p1"), cls("c2", "支付", "class", "p2")],
        relations: [rel("r1", "ASSOCIATION", "c1", "c2")]
    });
}

describe("normalizeNoteText", () => {
    it("unifies line endings, strips trailing whitespace per line, trims overall", () => {
        expect(normalizeNoteText("  a  \r\n  b  \r  c\t ")).toBe("a\n  b\n  c");
        expect(normalizeNoteText("\r\n\t ")).toBe("");
        expect(normalizeNoteText("line1\nline2")).toBe("line1\nline2");
    });

    it("truncates to 200 code points (emoji count as one)", () => {
        expect(normalizeNoteText("a".repeat(205))).toHaveLength(200);
        expect(Array.from(normalizeNoteText("😀".repeat(201)))).toHaveLength(200);
        expect(normalizeNoteText("a".repeat(200))).toBe("a".repeat(200));
    });

    it("coerces non-string values", () => {
        expect(normalizeNoteText(null)).toBe("");
        expect(normalizeNoteText(undefined)).toBe("");
        expect(normalizeNoteText(123)).toBe("123");
    });
});

describe("normalizeModel — notes (§11.1)", () => {
    it("keeps valid notes in array order and omits the notes key when none exist", () => {
        const normalized = normalizeModel({
            ...baseModel(),
            notes: [
                note("nt-1", "挂类", "classifier", "c1"),
                note("nt-2", "挂限界上下文", "package", "p1"),
                note("nt-3", "挂连线", "relation", "r1")
            ]
        });
        expect(normalized.notes).toEqual([
            note("nt-1", "挂类", "classifier", "c1"),
            note("nt-2", "挂限界上下文", "package", "p1"),
            note("nt-3", "挂连线", "relation", "r1")
        ]);
        expect(Object.keys(normalized)).toEqual(["name", "packages", "classifiers", "relations", "notes"]);

        expect(normalizeModel(baseModel())).not.toHaveProperty("notes");
        expect(normalizeModel({ ...baseModel(), notes: [] })).not.toHaveProperty("notes");
        expect(normalizeModel({ ...baseModel(), notes: "bad" })).not.toHaveProperty("notes");
    });

    it("leaves models without notes byte-identical to the 0.2.0 serialization", () => {
        const normalized = normalizeModel(baseModel());
        expect(JSON.stringify(normalized)).toBe(
            JSON.stringify({
                name: "测试模型",
                packages: [
                    { id: "p1", parentId: null, name: "订单" },
                    { id: "p2", parentId: null, name: "支付" }
                ],
                classifiers: [
                    { id: "c1", kind: "class", packageId: "p1", name: "订单", abstract: false, attributes: [], methods: [] },
                    { id: "c2", kind: "class", packageId: "p2", name: "支付", abstract: false, attributes: [], methods: [] }
                ],
                relations: [
                    {
                        id: "r1",
                        kind: "ASSOCIATION",
                        fromId: "c1",
                        toId: "c2",
                        label: "",
                        fromMultiplicity: "",
                        toMultiplicity: ""
                    }
                ]
            })
        );
    });

    it("drops non-objects, empty / duplicate ids, unknown targetKind, dangling or cross-kind targets and empty text", () => {
        const normalized = normalizeModel({
            ...baseModel(),
            notes: [
                null,
                42,
                "text",
                note("", "空 id"),
                note("nt-a", "有效一"),
                note("nt-a", "重复 id 后到先得"),
                { id: "nt-kind", text: "坏类别", targetKind: "note", targetId: "nt-a" },
                { id: "nt-missing", text: "目标不存在", targetKind: "classifier", targetId: "c9" },
                { id: "nt-cross", text: "跨类别", targetKind: "classifier", targetId: "p1" },
                { id: "nt-cross2", text: "跨类别 2", targetKind: "package", targetId: "r1" },
                { id: "nt-self", text: "指向备注", targetKind: "classifier", targetId: "nt-a" },
                note("nt-blank", "   \r\n  "),
                note("nt-empty", ""),
                note("nt-relation", "关系备注", "relation", "r1")
            ]
        });
        expect(normalized.notes).toEqual([note("nt-a", "有效一"), note("nt-relation", "关系备注", "relation", "r1")]);
    });

    it("drops notes whose relation target was itself discarded as dangling", () => {
        const normalized = normalizeModel({
            packages: [],
            classifiers: [cls("c1", "A"), cls("c2", "B")],
            relations: [rel("r-ok", "ASSOCIATION", "c1", "c2"), rel("r-bad", "ASSOCIATION", "c1", "missing")],
            notes: [note("nt-ok", "有效关系", "relation", "r-ok"), note("nt-bad", "悬空关系", "relation", "r-bad")]
        });
        expect(normalized.relations.map((r) => r.id)).toEqual(["r-ok"]);
        expect(normalized.notes).toEqual([note("nt-ok", "有效关系", "relation", "r-ok")]);
    });

    it("normalizes text (CRLF, trailing whitespace, trim, 200-code-point truncation)", () => {
        const normalized = normalizeModel({
            ...baseModel(),
            notes: [
                note("nt-1", "  first  \r\n second \r\n", "classifier", "c1"),
                note("nt-2", "a".repeat(210), "classifier", "c1")
            ]
        });
        expect(normalized.notes?.[0].text).toBe("first\n second");
        expect(normalized.notes?.[1].text).toBe("a".repeat(200));
    });

    it("does not silently truncate the note count (validate reports > 100)", () => {
        const many = Array.from({ length: MAX_NOTES + 5 }, (_, index) => note(`nt-${index}`, "x"));
        const normalized = normalizeModel({ ...baseModel(), notes: many });
        expect(normalized.notes).toHaveLength(MAX_NOTES + 5);
        const codes = validateModel(normalized).map((issue) => issue.code);
        expect(codes).toContain("note.count.tooMany");
    });

    it("is idempotent", () => {
        const raw = {
            ...baseModel(),
            notes: [
                note("nt-1", " 换行\r\n文本 ", "classifier", "c1"),
                note("nt-2", "a".repeat(230), "package", "p2")
            ],
            layout: { notes: { "nt-1": { x: 1.4, y: -2.6 } } }
        };
        const once = normalizeModel(raw);
        const twice = normalizeModel(once);
        expect(twice).toEqual(once);
        expect(JSON.stringify(twice)).toBe(JSON.stringify(once));
    });
});

describe("normalizeModel — layout.notes (§11.1)", () => {
    it("rounds, clamps to ±100000 and keeps valid note overrides", () => {
        const normalized = normalizeModel({
            ...baseModel(),
            notes: [note("nt-1", "一"), note("nt-2", "二")],
            layout: { notes: { "nt-1": { x: 12.6, y: -3.4 }, "nt-2": { x: 999999, y: -999999 } } }
        });
        expect(normalized.layout).toEqual({
            notes: {
                "nt-1": { x: 13, y: -3 },
                "nt-2": { x: 100000, y: -100000 }
            }
        });
    });

    it("drops unknown note ids, non-objects and non-finite / missing coordinates", () => {
        const normalized = normalizeModel({
            ...baseModel(),
            notes: [note("nt-1", "一")],
            layout: {
                notes: {
                    "nt-missing": { x: 1, y: 2 },
                    "nt-1": { x: "1", y: 2 }
                }
            }
        });
        expect(normalized).toEqual(normalizeModel({ ...baseModel(), notes: [note("nt-1", "一")] }));
        expect(normalized).not.toHaveProperty("layout");

        const partial = normalizeModel({
            ...baseModel(),
            notes: [note("nt-1", "一"), note("nt-2", "二")],
            layout: { notes: { "nt-1": { x: Number.NaN, y: 1 }, "nt-2": { x: 3, y: Number.POSITIVE_INFINITY } } }
        });
        expect(partial).not.toHaveProperty("layout");
    });

    it("omits empty layout.notes and drops the whole layout when nothing remains", () => {
        const onlyEmpty = normalizeModel({ ...baseModel(), notes: [note("nt-1", "一")], layout: { notes: {} } });
        expect(onlyEmpty).not.toHaveProperty("layout");

        const danglingOnly = normalizeModel({
            ...baseModel(),
            notes: [note("nt-1", "一")],
            layout: { packages: { nope: { x: 1, y: 2 } }, notes: { "nt-ghost": { x: 1, y: 2 } } }
        });
        expect(danglingOnly).not.toHaveProperty("layout");
    });

    it("keeps layout when only notes overrides exist and serializes notes last", () => {
        const normalized = normalizeModel({
            ...baseModel(),
            notes: [note("nt-1", "一")],
            layout: { notes: { "nt-1": { x: 5, y: 6 } } }
        });
        expect(normalized.layout).toEqual({ notes: { "nt-1": { x: 5, y: 6 } } });
        expect(Object.keys(normalized)).toEqual(["name", "packages", "classifiers", "relations", "notes", "layout"]);
        expect(Object.keys(normalized.layout ?? {})).toEqual(["notes"]);
    });
});

describe("validateModel — notes (§11.1)", () => {
    it("accepts valid notes for classifier, bounded context and relation targets", () => {
        const m = {
            ...baseModel(),
            notes: [
                note("nt-1", "类备注", "classifier", "c1"),
                note("nt-2", "限界上下文备注", "package", "p2"),
                note("nt-3", "关系备注", "relation", "r1")
            ]
        };
        expect(validateModel(m)).toEqual([]);
    });

    it("reports note.text.required for blank text with ownerKind note", () => {
        const m = { ...baseModel(), notes: [note("nt-1", "   \t\n ")] };
        const issues = validateModel(m);
        expect(issues).toHaveLength(1);
        expect(issues[0]).toMatchObject({
            severity: "error",
            code: "note.text.required",
            path: "notes[0].text",
            ownerKind: "note",
            ownerId: "nt-1",
            message: "备注内容不能为空"
        });
    });

    it("reports note.text.tooLong above 200 code points and accepts exactly 200", () => {
        const over = validateModel({ ...baseModel(), notes: [note("nt-1", "😀".repeat(201))] });
        expect(over).toHaveLength(1);
        expect(over[0]).toMatchObject({
            code: "note.text.tooLong",
            path: "notes[0].text",
            ownerKind: "note",
            ownerId: "nt-1",
            message: "备注不能超过 200 个字符"
        });
        expect(validateModel({ ...baseModel(), notes: [note("nt-1", "😀".repeat(200))] })).toEqual([]);
    });

    it("reports note.target.invalid for unknown kind, missing target and cross-kind target", () => {
        const m = {
            ...baseModel(),
            notes: [
                { id: "nt-1", text: "坏类别", targetKind: "note" as unknown as Note["targetKind"], targetId: "c1" },
                note("nt-2", "不存在", "classifier", "c9"),
                note("nt-3", "跨类别", "package", "c1"),
                note("nt-4", "备注指向备注", "classifier", "nt-1")
            ]
        };
        const issues = validateModel(m).filter((issue) => issue.code === "note.target.invalid");
        expect(issues.map((issue) => [issue.ownerId, issue.path, issue.message])).toEqual([
            ["nt-1", "notes[0].targetId", "备注挂靠的对象不存在"],
            ["nt-2", "notes[1].targetId", "备注挂靠的对象不存在"],
            ["nt-3", "notes[2].targetId", "备注挂靠的对象不存在"],
            ["nt-4", "notes[3].targetId", "备注挂靠的对象不存在"]
        ]);
        expect(issues.every((issue) => issue.ownerKind === "note")).toBe(true);
    });

    it("reports note.count.tooMany once above 100 notes and accepts exactly 100", () => {
        const make = (count: number) => Array.from({ length: count }, (_, index) => note(`nt-${index}`, "x"));
        expect(validateModel({ ...baseModel(), notes: make(MAX_NOTES) })).toEqual([]);
        const over = validateModel({ ...baseModel(), notes: make(MAX_NOTES + 1) });
        expect(over).toHaveLength(1);
        expect(over[0]).toMatchObject({
            code: "note.count.tooMany",
            path: "notes",
            ownerKind: "note",
            message: "备注数量不能超过 100 条"
        });
    });

    it("emits note errors after relation errors in a fixed order", () => {
        const m = {
            ...baseModel(),
            classifiers: [cls("c1", "订单", "class", "p1"), cls("c2", "支付", "class", "p2")],
            relations: [rel("r1", "ASSOCIATION", "c1", "c1")],
            notes: [note("nt-1", "", "classifier", "c1")]
        };
        const codes = validateModel(m).map((issue) => issue.code);
        expect(codes.indexOf("relation.invalid")).toBeGreaterThanOrEqual(0);
        expect(codes.indexOf("note.text.required")).toBeGreaterThan(codes.indexOf("relation.invalid"));
    });
});

describe("note operations (§11.4)", () => {
    it("notesForTarget filters by kind and target in array order", () => {
        const m = baseModel();
        addNote(m, "classifier", "c1", "第一条", "nt-a");
        addNote(m, "package", "p2", "限界上下文备注", "nt-b");
        addNote(m, "classifier", "c1", "第二条", "nt-c");
        addNote(m, "relation", "r1", "线备注", "nt-d");
        expect(notesForTarget(m, "classifier", "c1").map((n) => n.id)).toEqual(["nt-a", "nt-c"]);
        expect(notesForTarget(m, "package", "p2").map((n) => n.id)).toEqual(["nt-b"]);
        expect(notesForTarget(m, "relation", "r1").map((n) => n.id)).toEqual(["nt-d"]);
        expect(notesForTarget(m, "classifier", "c2")).toEqual([]);
    });

    it("addNote appends a note with a fresh nt- id and normalizes text", () => {
        const m = baseModel();
        const added = addNote(m, "classifier", "c1", "  备注\r\n内容  ");
        expect(added).not.toBeNull();
        expect(added?.id.startsWith("nt-")).toBe(true);
        expect(added?.text).toBe("备注\n内容");
        expect(added?.targetKind).toBe("classifier");
        expect(added?.targetId).toBe("c1");
        expect(m.notes).toEqual([added]);
        expect(findNote(m, added?.id)).toBe(added);

        const defaulted = addNote(m, "package", "p1");
        expect(defaulted?.text).toBe("新备注");
    });

    it("addNote rejects missing targets, invalid target kinds, blank text and the 101st note", () => {
        const m = baseModel();
        expect(addNote(m, "classifier", "missing", "x")).toBeNull();
        expect(addNote(m, "package", "missing", "x")).toBeNull();
        expect(addNote(m, "relation", "missing", "x")).toBeNull();
        expect(addNote(m, "note" as unknown as Note["targetKind"], "nt-1", "x")).toBeNull();
        expect(addNote(m, "classifier", "c1", "   ")).toBeNull();
        expect(addNote(m, "classifier", "c1", "")).toBeNull();
        expect(m).not.toHaveProperty("notes");

        for (let index = 0; index < MAX_NOTES; index += 1) {
            expect(addNote(m, "classifier", "c1", `n${index}`)).not.toBeNull();
        }
        expect(m.notes).toHaveLength(MAX_NOTES);
        expect(addNote(m, "package", "p1", "第 101 条")).toBeNull();
        expect(m.notes).toHaveLength(MAX_NOTES);
    });

    it("addNote never collides with an existing note id", () => {
        const m = baseModel();
        const taken = new Set<string>(collectIds(m));
        const first = addNote(m, "classifier", "c1", "a");
        expect(first).not.toBeNull();
        taken.add(first!.id);
        expect(collectIds(m).has(first!.id)).toBe(true);
        for (let index = 0; index < 20; index += 1) {
            const next = addNote(m, "classifier", "c1", `n${index}`);
            expect(taken.has(next!.id)).toBe(false);
            taken.add(next!.id);
        }
    });

    it("updateNote normalizes / truncates and rejects empty text without writing", () => {
        const m = baseModel();
        const added = addNote(m, "classifier", "c1", "原文", "nt-1")!;
        expect(updateNote(m, "nt-1", "  新内容 \t ")).toBe(true);
        expect(added.text).toBe("新内容");
        expect(updateNote(m, "nt-1", "x".repeat(230))).toBe(true);
        expect(added.text).toBe("x".repeat(200));
        expect(updateNote(m, "nt-1", "")).toBe(false);
        expect(updateNote(m, "nt-1", " \r\n ")).toBe(false);
        expect(added.text).toBe("x".repeat(200));
        expect(updateNote(m, "nt-missing", "x")).toBe(false);
    });

    it("deleteNote removes the note and its layout override; the last delete removes the notes key", () => {
        const m = baseModel();
        addNote(m, "classifier", "c1", "一", "nt-1");
        addNote(m, "classifier", "c1", "二", "nt-2");
        setNoteLayoutOverride(m, "nt-1", { x: 10, y: 20 });

        expect(deleteNote(m, "nt-1")).toBe(true);
        expect(m.notes?.map((n) => n.id)).toEqual(["nt-2"]);
        expect(m).not.toHaveProperty("layout");
        expect(deleteNote(m, "nt-1")).toBe(false);

        expect(deleteNote(m, "nt-2")).toBe(true);
        expect(m).not.toHaveProperty("notes");
        expect(JSON.stringify(m)).not.toContain("notes");
    });

    it("setNoteLayoutOverride rounds and clamps to ±100000; clear and reset remove overrides", () => {
        const m = baseModel();
        addNote(m, "classifier", "c1", "一", "nt-1");
        expect(setNoteLayoutOverride(m, "nt-missing", { x: 1, y: 2 })).toBe(false);
        expect(setNoteLayoutOverride(m, "nt-1", { x: Number.NaN, y: 2 })).toBe(false);
        expect(m).not.toHaveProperty("layout");

        expect(setNoteLayoutOverride(m, "nt-1", { x: 12.6, y: -3.4 })).toBe(true);
        expect(m.layout?.notes).toEqual({ "nt-1": { x: 13, y: -3 } });
        expect(setNoteLayoutOverride(m, "nt-1", { x: 999999, y: -999999 })).toBe(true);
        expect(m.layout?.notes).toEqual({ "nt-1": { x: 100000, y: -100000 } });
        // Overrides of other kinds survive a note override.
        m.layout!.packages = { p1: { x: 1, y: 2 } };
        expect(setNoteLayoutOverride(m, "nt-1", { x: 5, y: 6 })).toBe(true);
        expect(m.layout?.packages).toEqual({ p1: { x: 1, y: 2 } });

        expect(clearNoteLayoutOverride(m, "nt-missing")).toBe(false);
        expect(clearNoteLayoutOverride(m, "nt-1")).toBe(true);
        expect(clearNoteLayoutOverride(m, "nt-1")).toBe(false);
        expect(m.layout).toEqual({ packages: { p1: { x: 1, y: 2 } } });

        expect(setNoteLayoutOverride(m, "nt-1", { x: 5, y: 6 })).toBe(true);
        expect(clearLayoutOverrides(m)).toBe(true);
        expect(m).not.toHaveProperty("layout");
    });

    it("contextBounded ContextId returns null for a selected note", () => {
        const m = baseModel();
        addNote(m, "classifier", "c1", "一", "nt-1");
        expect(contextPackageId(m, { type: "note", id: "nt-1" })).toBeNull();
    });

    it("modelCounts reports notes", () => {
        const m = baseModel();
        expect(modelCounts(m).notes).toBe(0);
        addNote(m, "classifier", "c1", "一");
        addNote(m, "package", "p1", "二");
        expect(modelCounts(m).notes).toBe(2);
        expect(modelCounts(createSampleModel()).notes).toBe(0);
    });
});

describe("note cascade — deleteClassifier", () => {
    function cascadeModel(): Model {
        return model({
            packages: [pkg("p1", "A"), pkg("p2", "B")],
            classifiers: [cls("c1", "C1", "class", "p1"), cls("c2", "C2", "class", "p2"), cls("c3", "C3", "class", "p2")],
            relations: [rel("r1", "ASSOCIATION", "c1", "c2"), rel("r2", "ASSOCIATION", "c2", "c3", { associationClassId: "c1" })]
        });
    }

    it("removes notes on the classifier and on its removed relations, keeps the rest, and cleans layout", () => {
        const m = cascadeModel();
        addNote(m, "classifier", "c1", "挂在 c1", "nt-c1");
        addNote(m, "relation", "r1", "挂在 r1", "nt-r1");
        addNote(m, "relation", "r2", "挂在 r2（关联类引用 c1 但关系保留）", "nt-r2");
        addNote(m, "classifier", "c2", "挂在 c2", "nt-c2");
        addNote(m, "package", "p1", "挂在 p1", "nt-p1");
        setNoteLayoutOverride(m, "nt-c1", { x: 1, y: 2 });
        setNoteLayoutOverride(m, "nt-c2", { x: 3, y: 4 });

        expect(noteDeleteImpact(m, "classifier", "c1")).toBe(2);
        expect(classifierDeleteImpact(m, "c1")).toEqual({ relations: 1, notes: 2 });

        expect(deleteClassifier(m, "c1")).toBe(1);
        expect(m.relations.map((r) => r.id)).toEqual(["r2"]);
        expect(m.relations[0].associationClassId).toBeUndefined();
        expect(m.notes?.map((n) => n.id)).toEqual(["nt-r2", "nt-c2", "nt-p1"]);
        expect(m.layout?.notes).toEqual({ "nt-c2": { x: 3, y: 4 } });
    });

    it("removes the notes key when the cascade removes the last note", () => {
        const m = cascadeModel();
        addNote(m, "classifier", "c1", "唯一的备注", "nt-1");
        expect(deleteClassifier(m, "c1")).toBe(1);
        expect(m).not.toHaveProperty("notes");
        expect(JSON.stringify(m)).not.toContain("notes");
    });

    it("impact is 0 for missing classifiers and leaves the model untouched on failure", () => {
        const m = cascadeModel();
        addNote(m, "classifier", "c1", "x", "nt-1");
        expect(noteDeleteImpact(m, "classifier", "missing")).toBe(0);
        expect(deleteClassifier(m, "missing")).toBeNull();
        expect(m.notes?.map((n) => n.id)).toEqual(["nt-1"]);
    });
});

describe("note cascade — deleteBounded Context", () => {
    function cascadeModel(): Model {
        return model({
            packages: [pkg("p1", "A"), pkg("p2", "B", "p1"), pkg("p3", "C")],
            classifiers: [
                cls("c1", "C1", "class", "p1"),
                cls("c2", "C2", "class", "p2"),
                cls("c3", "C3", "class", "p3"),
                cls("c4", "C4", "class", "p3")
            ],
            relations: [
                rel("r1", "ASSOCIATION", "c1", "c3"),
                rel("r2", "ASSOCIATION", "c1", "c2"),
                rel("r3", "ASSOCIATION", "c3", "c4", { associationClassId: "c2" })
            ]
        });
    }

    it("removes notes on descendant bounded contexts, removed classifiers and removed relations; keeps the rest", () => {
        const m = cascadeModel();
        addNote(m, "package", "p1", "p1 备注", "nt-p1");
        addNote(m, "package", "p2", "p2 备注", "nt-p2");
        addNote(m, "package", "p3", "p3 备注", "nt-p3");
        addNote(m, "classifier", "c1", "c1 备注", "nt-c1");
        addNote(m, "classifier", "c2", "c2 备注", "nt-c2");
        addNote(m, "classifier", "c3", "c3 备注", "nt-c3");
        addNote(m, "relation", "r1", "r1 备注", "nt-r1");
        addNote(m, "relation", "r2", "r2 备注", "nt-r2");
        addNote(m, "relation", "r3", "r3 备注（c2 只是关联类，关系保留）", "nt-r3");
        setNoteLayoutOverride(m, "nt-p2", { x: 5, y: 6 });
        setNoteLayoutOverride(m, "nt-c3", { x: 7, y: 8 });

        expect(noteDeleteImpact(m, "package", "p1")).toBe(6);
        const result = deletePackage(m, "p1");
        expect(result).toEqual({ packages: 2, classifiers: 2, relations: 2, notes: 6 });
        expect(m.notes?.map((n) => n.id)).toEqual(["nt-p3", "nt-c3", "nt-r3"]);
        expect(m.layout?.notes).toEqual({ "nt-c3": { x: 7, y: 8 } });
        expect(m.relations.map((r) => r.id)).toEqual(["r3"]);
        expect(m.relations[0].associationClassId).toBeUndefined();
    });

    it("removes the notes key and layout when everything is cascaded", () => {
        const m = model({
            packages: [pkg("p1", "A")],
            classifiers: [cls("c1", "C1", "class", "p1")],
            relations: []
        });
        addNote(m, "package", "p1", "x", "nt-1");
        addNote(m, "classifier", "c1", "y", "nt-2");
        setNoteLayoutOverride(m, "nt-1", { x: 1, y: 2 });
        const result = deletePackage(m, "p1");
        expect(result).toEqual({ packages: 1, classifiers: 1, relations: 0, notes: 2 });
        expect(m).not.toHaveProperty("notes");
        expect(m).not.toHaveProperty("layout");
        expect(noteDeleteImpact(m, "package", "missing")).toBe(0);
    });
});

describe("note cascade — deleteRelation", () => {
    it("removes only the notes attached to that relation and cleans their layout overrides", () => {
        const m = baseModel();
        m.relations.push(rel("r2", "DEPENDENCY", "c2", "c1"));
        addNote(m, "relation", "r1", "r1 备注", "nt-r1");
        addNote(m, "relation", "r2", "r2 备注", "nt-r2");
        addNote(m, "relation", "r1", "r1 第二条", "nt-r1b");
        addNote(m, "classifier", "c1", "类备注", "nt-c1");
        setNoteLayoutOverride(m, "nt-r1", { x: 1, y: 2 });
        setNoteLayoutOverride(m, "nt-r2", { x: 3, y: 4 });

        expect(noteDeleteImpact(m, "relation", "r1")).toBe(2);
        expect(deleteRelation(m, "r1")).toBe(true);
        expect(m.notes?.map((n) => n.id)).toEqual(["nt-r2", "nt-c1"]);
        expect(m.layout?.notes).toEqual({ "nt-r2": { x: 3, y: 4 } });
        expect(deleteRelation(m, "r1")).toBe(false);
        expect(noteDeleteImpact(m, "relation", "r1")).toBe(0);
        expect(noteDeleteImpact(m, "relation", "missing")).toBe(0);
    });
});

describe("notes — duplicateClassifier and misc", () => {
    it("project file round-trip keeps notes and layout.notes (schemaVersion stays 4)", () => {
        const m = baseModel();
        addNote(m, "classifier", "c1", " 挂类备注 ", "nt-1");
        addNote(m, "relation", "r1", "挂线备注", "nt-2");
        setNoteLayoutOverride(m, "nt-2", { x: 40, y: -15 });
        const file = nextModelFile({ schemaVersion: 4, rev: 0, updatedAt: "", model: baseModel() }, m, new Date("2026-12-18T00:00:00Z"));
        expect(file.schemaVersion).toBe(4);
        const parsed = parseProjectFile(JSON.parse(serializeModelFile(file)));
        expect(parsed.ok).toBe(true);
        if (parsed.ok) {
            expect(parsed.file.schemaVersion).toBe(4);
            expect(parsed.file.model.notes).toEqual([
                note("nt-1", "挂类备注", "classifier", "c1"),
                note("nt-2", "挂线备注", "relation", "r1")
            ]);
            expect(parsed.file.model.layout?.notes).toEqual({ "nt-2": { x: 40, y: -15 } });
            expect(parsed.file.model).toEqual(normalizeModel(m));
            // Re-serializing a normalized file is stable.
            const reparsed = parseProjectFile(JSON.parse(serializeModelFile(parsed.file)));
            expect(reparsed.ok).toBe(true);
            if (reparsed.ok) {
                expect(serializeModelFile(reparsed.file)).toBe(serializeModelFile(parsed.file));
            }
        }
    });

    it("project file without notes serializes without notes / layout keys", () => {
        const file = nextModelFile({ schemaVersion: 4, rev: 0, updatedAt: "", model: baseModel() }, baseModel());
        const text = serializeModelFile(file);
        expect(text).not.toContain("notes");
        const parsed = parseProjectFile(JSON.parse(text));
        expect(parsed.ok).toBe(true);
        if (parsed.ok) {
            expect(parsed.file.model).not.toHaveProperty("notes");
            expect(parsed.file.model).not.toHaveProperty("layout");
        }
    });

    it("duplicateClassifier does not copy notes", () => {
        const m = baseModel();
        addNote(m, "classifier", "c1", "原类的备注", "nt-1");
        const copy = duplicateClassifier(m, "c1", "c1-copy");
        expect(copy).not.toBeNull();
        expect(m.notes).toEqual([note("nt-1", "原类的备注", "classifier", "c1")]);
        expect(notesForTarget(m, "classifier", "c1-copy")).toEqual([]);
    });

    it("addClassifier does not affect notes and deleting an empty-target model keeps notes intact", () => {
        const m = baseModel();
        addNote(m, "classifier", "c1", "x", "nt-1");
        const added = addClassifier(m, "class", "p1", "新类");
        expect(added).not.toBeNull();
        expect(m.notes).toEqual([note("nt-1", "x", "classifier", "c1")]);
        expect(noteDeleteImpact(m, "classifier", added!.id)).toBe(0);
    });
});
