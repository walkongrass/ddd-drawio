import { describe, expect, it } from "vitest";
import { buildClassDiagramXml } from "@/model/drawio/classDiagram";
import {
    ClassExportError,
    EMPTY_MODEL_MESSAGE,
    checkExportGate,
    exportClassDiagram,
    sanitizeFileName
} from "@/model/drawio/classExport";
import { createEmptyModel, type Model } from "@/model/uml/types";
import { cls, model, pkg, rel } from "../uml/fixtures";
import { boundaryEmptyModel, minPageModel, nestedModel, sampleZhModel, specialModel } from "./umlFixtures";

const NOW = new Date("2026-12-16T08:30:00.000Z");

describe("sanitizeFileName (spec §6.3)", () => {
    it("keeps Chinese names and appends .drawio", () => {
        expect(sanitizeFileName("电商订单系统")).toBe("电商订单系统.drawio");
        expect(sanitizeFileName("UML Class")).toBe("UML Class.drawio");
    });

    it("replaces illegal characters and control characters with spaces, then collapses", () => {
        expect(sanitizeFileName("a/b:c")).toBe("a b c.drawio");
        expect(sanitizeFileName('a\\b:c*d?e"f<g>h|i')).toBe("a b c d e f g h i.drawio");
        expect(sanitizeFileName("a\u0000b\u001fc\td\ne")).toBe("a b c d e.drawio");
        expect(sanitizeFileName("a///b")).toBe("a b.drawio");
    });

    it("trims and drops trailing dots and spaces", () => {
        expect(sanitizeFileName("  name  ")).toBe("name.drawio");
        expect(sanitizeFileName("name...")).toBe("name.drawio");
        expect(sanitizeFileName("name . . ")).toBe("name.drawio");
    });

    it("falls back to uml-class-diagram for empty names", () => {
        expect(sanitizeFileName("")).toBe("uml-class-diagram.drawio");
        expect(sanitizeFileName("   ")).toBe("uml-class-diagram.drawio");
        expect(sanitizeFileName("...")).toBe("uml-class-diagram.drawio");
        expect(sanitizeFileName('\\/:*?"<>|')).toBe("uml-class-diagram.drawio");
    });

    it("truncates to 80 Unicode code points and drops trailing dots/spaces again", () => {
        const long = "名".repeat(100);
        const result = sanitizeFileName(long);
        expect(result).toBe("名".repeat(80) + ".drawio");
        const boundary = "a".repeat(79) + ".b" + "c".repeat(10);
        const truncated = sanitizeFileName(boundary);
        expect(truncated).toBe("a".repeat(79) + ".drawio");
        const trailing = "a".repeat(78) + ".." + "b".repeat(10);
        expect(sanitizeFileName(trailing)).toBe("a".repeat(78) + ".drawio");
        // Emoji count as one code point each.
        const emoji = "😀".repeat(81);
        expect(Array.from(sanitizeFileName(emoji)).length).toBe(80 + ".drawio".length);
    });
});

describe("exportClassDiagram", () => {
    it("exports the sample model with counts, file name, page size and XML", () => {
        const result = exportClassDiagram(sampleZhModel(), { lang: "zh", now: NOW });
        const built = buildClassDiagramXml(sampleZhModel(), { lang: "zh", modified: NOW.toISOString() });
        expect(result.xml).toBe(built.xml);
        expect([result.width, result.height]).toEqual([1029, 394]);
        expect(result.fileName).toBe("电商订单系统.drawio");
        expect(result.counts).toEqual({ packages: 3, classes: 5, interfaces: 1, attributes: 12, methods: 9, relations: 5, notes: 0 });
    });

    it("supports English page name and all fixture models", () => {
        expect(exportClassDiagram(sampleZhModel(), { lang: "en", now: NOW }).xml).toContain('<diagram id="class-diagram" name="Class Diagram">');
        for (const fixture of [nestedModel(), specialModel(), boundaryEmptyModel(), minPageModel()]) {
            const res = exportClassDiagram(fixture, { lang: "zh", now: NOW });
            expect(res.xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
            expect(res.counts.relations).toBe(fixture.relations.length);
        }
    });

    it("throws EMPTY_MODEL for an empty model", () => {
        expect(() => exportClassDiagram(createEmptyModel("x"), { now: NOW })).toThrow(ClassExportError);
        try {
            exportClassDiagram(createEmptyModel("x"), { now: NOW });
        } catch (error) {
            expect(error).toBeInstanceOf(ClassExportError);
            expect((error as ClassExportError).code).toBe("EMPTY_MODEL");
            expect((error as ClassExportError).message).toBe(EMPTY_MODEL_MESSAGE);
        }
    });

    it("defaults the clock to now and uses zh when no options are passed", () => {
        const before = Date.now();
        const res = exportClassDiagram(sampleZhModel());
        const after = Date.now();
        const match = /modified="([^"]+)"/.exec(res.xml);
        expect(match).not.toBeNull();
        const stamp = Date.parse(match![1]);
        expect(stamp).toBeGreaterThanOrEqual(before - 5);
        expect(stamp).toBeLessThanOrEqual(after + 5);
        expect(res.xml).toContain('name="类图"');
    });

    it("produces identical XML on repeated exports with the same clock except modified", () => {
        const a = exportClassDiagram(sampleZhModel(), { now: NOW }).xml;
        const b = exportClassDiagram(sampleZhModel(), { now: NOW }).xml;
        expect(a).toBe(b);
        const c = exportClassDiagram(sampleZhModel(), { now: new Date("2026-12-18T00:00:00.000Z") }).xml;
        expect(c.replace(/modified="[^"]*"/, "")).toBe(a.replace(/modified="[^"]*"/, ""));
    });
});

describe("checkExportGate (spec §6.1)", () => {
    it("passes a valid model", () => {
        expect(checkExportGate(sampleZhModel())).toEqual({ ok: true, issues: [], first: null, toast: "" });
    });

    it("reports the first error with toast text and locator", () => {
        const unnamedModel = model({ name: " " });
        const gate1 = checkExportGate(unnamedModel);
        expect(gate1.ok).toBe(false);
        expect(gate1.toast).toBe("无法导出：工程名称不能为空");
        expect(gate1.first).toMatchObject({ code: "model.name.required", ownerKind: "model" });

        const empty = createEmptyModel("有名字");
        const gate2 = checkExportGate(empty);
        expect(gate2.toast).toBe("无法导出：模型为空：至少添加 1 个类、接口或限界上下文，或 1 个用例、参与者或系统边界，或 1 张带参与者的时序图");
        expect(gate2.first?.code).toBe("model.empty");
    });

    it("blocks unnamed bounded contexts, classes and interfaces and locates them", () => {
        const pkgGate = checkExportGate(model({ packages: [pkg("p1", " ")] }));
        expect(pkgGate.toast).toBe("无法导出：限界上下文名称不能为空");
        expect(pkgGate.first).toMatchObject({ ownerKind: "package", ownerId: "p1" });

        const classGate = checkExportGate(model({ classifiers: [cls("c1", "")] }));
        expect(classGate.toast).toBe("无法导出：类名称不能为空");
        expect(classGate.first).toMatchObject({ ownerKind: "classifier", ownerId: "c1" });

        const ifaceGate = checkExportGate(model({ classifiers: [cls("i1", "   ", "interface")] }));
        expect(ifaceGate.toast).toBe("无法导出：接口名称不能为空");
        expect(ifaceGate.first).toMatchObject({ ownerKind: "classifier", ownerId: "i1" });
    });

    it("blocks invalid relations and locates the relation", () => {
        const m: Model = model({
            classifiers: [cls("a", "A"), cls("i", "I", "interface")],
            relations: [rel("e1", "INHERITANCE", "a", "i")]
        });
        const gate = checkExportGate(m);
        expect(gate.toast).toBe("无法导出：「继承」只能从类指向类");
        expect(gate.first).toMatchObject({ ownerKind: "relation", ownerId: "e1" });

        const dangling = model({
            classifiers: [cls("a", "A")],
            relations: [rel("e2", "ASSOCIATION", "a", "missing")]
        });
        expect(checkExportGate(dangling).toast).toBe("无法导出：存在无效的关系");
    });
});
