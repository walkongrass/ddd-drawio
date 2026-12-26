import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { exportClassDiagram } from "@/model/drawio/classExport";
import { validateProjectXml } from "@/model/drawio/projectValidateXml";
import {
    ProjectExportError,
    exportIssueTarget,
    exportProjectDiagram
} from "@/model/drawio/projectExport";
import {
    UC_ACTOR_STYLE,
    UC_BOUNDARY_STYLE,
    UC_EDGE_BASE_STYLE,
    UC_EDGE_KIND_STYLE,
    UC_REL_LABEL_STYLE,
    UC_USECASE_STYLE,
    USE_CASE_DIAGRAM_ID,
    buildUseCaseDiagramLines,
    buildUseCaseDiagramXml
} from "@/model/drawio/useCaseDiagram";
import { computeUseCaseLayout } from "@/model/drawio/useCaseLayout";
import { escapeHtml } from "@/model/drawio/xml";
import { createSampleModel, createSampleProjectModel, createUseCaseSample } from "@/model/uml/sample";
import { createEmptyModel, type Model, type UseCaseDiagram } from "@/model/uml/types";
import { validateModel } from "@/model/uml/validate";

const NOW = new Date("2026-12-20T09:00:00.000Z");

function parse(xml: string): Document {
    return new DOMParser().parseFromString(xml, "text/xml");
}

function diagramsOf(xml: string): Element[] {
    return Array.from(parse(xml).documentElement.children).filter((child) => child.tagName === "diagram");
}

function cellMap(diagram: Element): Map<string, Element> {
    const map = new Map<string, Element>();
    for (const cell of Array.from(diagram.querySelectorAll("mxCell"))) {
        map.set(cell.getAttribute("id") ?? "", cell);
    }
    return map;
}

function geoOf(cell: Element): { x: string; y: string; width: string; height: string } {
    const geometry = cell.querySelector("mxGeometry");
    return {
        x: geometry?.getAttribute("x") ?? "",
        y: geometry?.getAttribute("y") ?? "",
        width: geometry?.getAttribute("width") ?? "",
        height: geometry?.getAttribute("height") ?? ""
    };
}

function useCaseOnlyModel(uc: UseCaseDiagram = createUseCaseSample(), name = "电商订单系统"): Model {
    const model = createEmptyModel(name);
    model.useCase = uc;
    return model;
}

/** v1.12 §21.8 fixture: manual boundary x/y + w/h, a manual member, a manual actor and a manual unassigned use case. */
function useCaseOverridesModel(): Model {
    const uc = createUseCaseSample();
    uc.useCases.push({ id: "uc-notify", name: "发送通知", boundaryId: null });
    uc.layout = {
        actors: { "ac-customer": { x: 40, y: 420 } },
        boundaries: { "sb-shop": { x: 420, y: 60, w: 420, h: 480 } },
        useCases: {
            "uc-manage": { x: 660, y: 420 },
            "uc-notify": { x: 980, y: 200 }
        }
    };
    return useCaseOnlyModel(uc);
}

describe("use case page styles (spec §20.8.2)", () => {
    it("freezes the exact style strings", () => {
        expect(USE_CASE_DIAGRAM_ID).toBe("use-case-diagram");
        expect(UC_BOUNDARY_STYLE).toBe(
            "swimlane;whiteSpace=wrap;html=1;startSize=34;horizontal=1;rounded=0;fillColor=#fff2cc;strokeColor=#c9b25c;strokeWidth=1.3;fontStyle=1;fontSize=12;fontColor=#7c5a12;align=left;spacingLeft=12;container=1;collapsible=0;recursiveResize=0;"
        );
        expect(UC_ACTOR_STYLE).toBe(
            "shape=umlActor;verticalLabelPosition=bottom;verticalAlign=top;html=1;outlineConnect=0;strokeColor=#1f2328;fillColor=#ffffff;fontSize=12;fontColor=#1f2328;"
        );
        expect(UC_USECASE_STYLE).toBe(
            "ellipse;whiteSpace=wrap;html=1;fillColor=#dae8fc;strokeColor=#6c8ebf;strokeWidth=1.5;fontSize=12;fontColor=#1f2328;"
        );
        expect(UC_EDGE_BASE_STYLE).toBe("edgeStyle=none;rounded=0;html=1;strokeColor=#475569;strokeWidth=1.5;labelBackgroundColor=#ffffff;");
        expect(UC_EDGE_KIND_STYLE.ASSOCIATION).toBe("startArrow=none;endArrow=none;");
        expect(UC_EDGE_KIND_STYLE.INCLUDE).toBe("startArrow=none;endArrow=open;endFill=0;endSize=10;dashed=1;dashPattern=6 4;");
        expect(UC_EDGE_KIND_STYLE.EXTEND).toBe("startArrow=none;endArrow=open;endFill=0;endSize=10;dashed=1;dashPattern=6 4;");
        expect(UC_EDGE_KIND_STYLE.GENERALIZATION).toBe("startArrow=none;endArrow=block;endFill=0;endSize=10;");
        expect(UC_REL_LABEL_STYLE).toBe(
            "text;html=1;align=center;verticalAlign=middle;fontSize=11;fontStyle=1;fontColor=#334155;strokeColor=none;fillColor=none;"
        );
    });
});

describe("buildUseCaseDiagramXml — sample use case page structure (AC-277)", () => {
    const layout = computeUseCaseLayout(createUseCaseSample());
    const build = buildUseCaseDiagramXml(createUseCaseSample(), { lang: "zh", modified: NOW.toISOString() });
    const xml = build.xml;
    const doc = parse(xml);
    const diagram = doc.querySelector("diagram")!;
    const cells = cellMap(diagram);
    const orderedIds = Array.from(diagram.querySelectorAll("mxCell")).map((cell) => cell.getAttribute("id"));

    it("writes a non-compressed UTF-8 mxfile with the class exporter agent and the use-case page id/name", () => {
        expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
        const mxfile = doc.documentElement;
        expect(mxfile.tagName).toBe("mxfile");
        expect(mxfile.getAttribute("host")).toBe("app.diagrams.net");
        expect(mxfile.getAttribute("agent")).toBe("siyuan-uml-class-diagram");
        expect(mxfile.getAttribute("modified")).toBe(NOW.toISOString());
        expect(mxfile.getAttribute("version")).toBe("24.7.17");
        expect(diagram.getAttribute("id")).toBe("use-case-diagram");
        expect(diagram.getAttribute("name")).toBe("用例图");
        const model = diagram.querySelector("mxGraphModel")!;
        expect(model.getAttribute("pageWidth")).toBe(String(layout.width));
        expect(model.getAttribute("pageHeight")).toBe(String(layout.height));
        expect(model.getAttribute("dx")).toBe("1200");
        expect(model.getAttribute("grid")).toBe("1");
        expect(model.getAttribute("math")).toBe("0");
        expect(xml).toContain('<mxCell id="0" />');
        expect(xml).toContain('<mxCell id="1" parent="0" />');
    });

    it("uses the English page name for en", () => {
        const en = buildUseCaseDiagramXml(createUseCaseSample(), { lang: "en", modified: NOW.toISOString() }).xml;
        expect(diagramsOf(en)[0].getAttribute("name")).toBe("Use Case Diagram");
    });

    it("orders cells: root → boundaries → actors → use cases → relations (each followed by its label)", () => {
        expect(orderedIds).toEqual([
            "0",
            "1",
            "uc-boundary-sb-shop",
            "uc-actor-ac-customer",
            "uc-actor-ac-vip",
            "uc-actor-ac-paygate",
            "uc-actor-ac-admin",
            "uc-usecase-uc-browse",
            "uc-usecase-uc-order",
            "uc-usecase-uc-pay",
            "uc-usecase-uc-ship",
            "uc-usecase-uc-cancel",
            "uc-usecase-uc-query",
            "uc-usecase-uc-refund",
            "uc-usecase-uc-manage",
            "uc-rel-ur-c-browse",
            "uc-rel-ur-c-order",
            "uc-rel-ur-c-query",
            "uc-rel-ur-c-cancel",
            "uc-rel-ur-pay-pay",
            "uc-rel-ur-admin-manage",
            "uc-rel-ur-vip-gen",
            "uc-rel-ur-order-ship",
            "uc-rel-label-ur-order-ship",
            "uc-rel-ur-refund-query",
            "uc-rel-label-ur-refund-query",
            "uc-rel-ur-cancel-order",
            "uc-rel-label-ur-cancel-order"
        ]);
    });

    it("writes the boundary swimlane with the exact style and page geometry", () => {
        const cell = cells.get("uc-boundary-sb-shop")!;
        expect(cell.getAttribute("vertex")).toBe("1");
        expect(cell.getAttribute("parent")).toBe("1");
        expect(cell.getAttribute("value")).toBe("电商订单系统");
        expect(cell.getAttribute("style")).toBe(UC_BOUNDARY_STYLE);
        expect(geoOf(cell)).toEqual({ x: "193", y: "28", width: "300", height: "340" });
    });

    it("writes actors as 30×42 umlActor cells centred in the actor box on parent 1", () => {
        const customer = cells.get("uc-actor-ac-customer")!;
        expect(customer.getAttribute("value")).toBe("顾客");
        expect(customer.getAttribute("style")).toBe(UC_ACTOR_STYLE);
        expect(customer.getAttribute("parent")).toBe("1");
        // actor box (28,28,46,64) → x = 28 + (46−30)/2 = 36
        expect(geoOf(customer)).toEqual({ x: "36", y: "28", width: "30", height: "42" });
        // VIP 顾客 box w = 61 → x = 28 + 15.5 = 43.5 (one decimal)
        const vip = cells.get("uc-actor-ac-vip")!;
        expect(geoOf(vip)).toEqual({ x: "43.5", y: "126", width: "30", height: "42" });
    });

    it("writes use cases as ellipses inside the boundary with relative coordinates", () => {
        const cell = cells.get("uc-usecase-uc-browse")!;
        expect(cell.getAttribute("value")).toBe("浏览商品");
        expect(cell.getAttribute("style")).toBe(UC_USECASE_STYLE);
        expect(cell.getAttribute("parent")).toBe("uc-boundary-sb-shop");
        // box (217,82,112,46) relative to boundary (193,28) → (24,54)
        expect(geoOf(cell)).toEqual({ x: "24", y: "54", width: "112", height: "46" });
        const pay = cells.get("uc-usecase-uc-pay")!;
        expect(geoOf(pay)).toEqual({ x: "24", y: "126", width: "112", height: "46" });
    });

    it("writes relations as straight edges with kind-specific styles and label plates right after the edge", () => {
        const assoc = cells.get("uc-rel-ur-c-browse")!;
        expect(assoc.getAttribute("edge")).toBe("1");
        expect(assoc.getAttribute("parent")).toBe("1");
        expect(assoc.getAttribute("value")).toBe("");
        expect(assoc.getAttribute("source")).toBe("uc-actor-ac-customer");
        expect(assoc.getAttribute("target")).toBe("uc-usecase-uc-browse");
        expect(assoc.getAttribute("style")).toBe(UC_EDGE_BASE_STYLE + UC_EDGE_KIND_STYLE.ASSOCIATION);
        expect(assoc.querySelector("mxGeometry")?.getAttribute("relative")).toBe("1");

        const gen = cells.get("uc-rel-ur-vip-gen")!;
        expect(gen.getAttribute("source")).toBe("uc-actor-ac-vip");
        expect(gen.getAttribute("target")).toBe("uc-actor-ac-customer");
        expect(gen.getAttribute("style")).toBe(UC_EDGE_BASE_STYLE + UC_EDGE_KIND_STYLE.GENERALIZATION);

        const inc = cells.get("uc-rel-ur-order-ship")!;
        expect(inc.getAttribute("style")).toBe(UC_EDGE_BASE_STYLE + UC_EDGE_KIND_STYLE.INCLUDE);
        const ext = cells.get("uc-rel-ur-cancel-order")!;
        expect(ext.getAttribute("style")).toBe(UC_EDGE_BASE_STYLE + UC_EDGE_KIND_STYLE.EXTEND);

        const label = cells.get("uc-rel-label-ur-order-ship")!;
        expect(label.getAttribute("vertex")).toBe("1");
        expect(label.getAttribute("parent")).toBe("1");
        expect(label.getAttribute("value")).toBe("«include»");
        expect(label.getAttribute("style")).toBe(UC_REL_LABEL_STYLE);
        const expected = layout.edgeGeo["ur-order-ship"].label!;
        expect(geoOf(label)).toEqual({
            x: String(Math.round(expected.x * 10) / 10),
            y: String(Math.round(expected.y * 10) / 10),
            width: String(expected.w),
            height: String(expected.h)
        });
        expect(cells.get("uc-rel-label-ur-cancel-order")!.getAttribute("value")).toBe("«extend»");
        // association without a label → no label cell; include / generalization without plate → none
        expect(cells.has("uc-rel-label-ur-c-browse")).toBe(false);
        expect(cells.has("uc-rel-label-ur-vip-gen")).toBe(false);
    });

    it("passes the multi-page XML validator", () => {
        expect(validateProjectXml(xml, { diagrams: [{ id: "use-case-diagram", name: "用例图" }] })).toEqual([]);
    });

    it("is deterministic except for the modified timestamp", () => {
        const a = buildUseCaseDiagramXml(createUseCaseSample(), { lang: "zh", modified: NOW.toISOString() }).xml;
        const b = buildUseCaseDiagramXml(createUseCaseSample(), { lang: "zh", modified: NOW.toISOString() }).xml;
        expect(a).toBe(b);
        const c = buildUseCaseDiagramXml(createUseCaseSample(), { lang: "zh", modified: "2026-12-21T00:00:00.000Z" }).xml;
        expect(c.replace(/modified="[^"]*"/, "")).toBe(a.replace(/modified="[^"]*"/, ""));
    });

    it("buildUseCaseDiagramLines matches buildUseCaseDiagramXml and the layout page size", () => {
        const lines = buildUseCaseDiagramLines(createUseCaseSample(), { lang: "zh" });
        expect([lines.width, lines.height]).toEqual([layout.width, layout.height]);
        expect(lines.lines[0].startsWith('  <diagram id="use-case-diagram"')).toBe(true);
        expect(lines.lines[lines.lines.length - 1]).toBe("  </diagram>");
        const xml = buildUseCaseDiagramXml(createUseCaseSample(), { lang: "zh", modified: NOW.toISOString() }).xml;
        expect(xml).toContain(lines.lines.join("\n"));
    });
});

describe("buildUseCaseDiagramXml — escaping, labels, unassigned use cases, long titles", () => {
    it("double-escapes names with XML / HTML special characters", () => {
        const uc: UseCaseDiagram = {
            actors: [{ id: "ac-1", name: `A&B <x> "q" 's'` }],
            boundaries: [{ id: "sb-1", name: "边界 <1> & \"2\"" }],
            useCases: [{ id: "uc-1", name: "下单 <fast> & \"now\"", boundaryId: "sb-1" }],
            relations: [{ id: "ur-1", kind: "ASSOCIATION", fromId: "ac-1", toId: "uc-1", label: "a & b < c" }]
        };
        const xml = buildUseCaseDiagramXml(uc, { lang: "zh", modified: NOW.toISOString() }).xml;
        expect(validateProjectXml(xml)).toEqual([]);
        const cells = cellMap(diagramsOf(xml)[0]);
        expect(cells.get("uc-actor-ac-1")!.getAttribute("value")).toBe(escapeHtml(`A&B <x> "q" 's'`));
        expect(cells.get("uc-boundary-sb-1")!.getAttribute("value")).toBe(escapeHtml(`边界 <1> & "2"`));
        expect(cells.get("uc-usecase-uc-1")!.getAttribute("value")).toBe(escapeHtml(`下单 <fast> & "now"`));
        // association label plate shows the trimmed label, double-escaped
        expect(cells.get("uc-rel-label-ur-1")!.getAttribute("value")).toBe(escapeHtml("a & b < c"));
        // raw XML carries the second escaping layer
        expect(xml).toContain("&amp;amp;");
        expect(xml).toContain("&amp;lt;");
    });

    it("writes unassigned use cases on parent 1 with page coordinates", () => {
        const uc: UseCaseDiagram = {
            actors: [],
            boundaries: [],
            useCases: [
                { id: "u1", name: "甲", boundaryId: null },
                { id: "u2", name: "乙", boundaryId: null }
            ],
            relations: []
        };
        const xml = buildUseCaseDiagramXml(uc, { lang: "zh", modified: NOW.toISOString() }).xml;
        expect(validateProjectXml(xml)).toEqual([]);
        const cells = cellMap(diagramsOf(xml)[0]);
        expect(cells.get("uc-usecase-u1")!.getAttribute("parent")).toBe("1");
        expect(geoOf(cells.get("uc-usecase-u1")!)).toEqual({ x: "28", y: "28", width: "112", height: "46" });
        expect(geoOf(cells.get("uc-usecase-u2")!)).toEqual({ x: "168", y: "28", width: "112", height: "46" });
    });

    it("widens a long-title boundary and keeps the full name in the cell value", () => {
        const longTitle = "这是一个非常非常非常长的系统边界标题需要加宽";
        const uc: UseCaseDiagram = {
            actors: [],
            boundaries: [{ id: "sb-1", name: longTitle }],
            useCases: [{ id: "uc-1", name: "A", boundaryId: "sb-1" }],
            relations: []
        };
        const xml = buildUseCaseDiagramXml(uc, { lang: "zh", modified: NOW.toISOString() }).xml;
        expect(validateProjectXml(xml)).toEqual([]);
        const cell = cellMap(diagramsOf(xml)[0]).get("uc-boundary-sb-1")!;
        expect(cell.getAttribute("value")).toBe(longTitle);
        // 22 CJK chars × 12px + 32 = 296 > 220 (min width) → the boundary widens to fit the title
        expect(Number(geoOf(cell).width)).toBe(296);
        expect(Number(geoOf(cell).width)).toBeGreaterThan(220);
    });

    it("uses placeholder names when a name is blank (the gate blocks real exports before this)", () => {
        const uc: UseCaseDiagram = {
            actors: [{ id: "a", name: "  " }],
            boundaries: [{ id: "b", name: "" }],
            useCases: [{ id: "u", name: "", boundaryId: "b" }],
            relations: []
        };
        const cells = cellMap(diagramsOf(buildUseCaseDiagramXml(uc, { lang: "zh", modified: NOW.toISOString() }).xml)[0]);
        expect(cells.get("uc-actor-a")!.getAttribute("value")).toBe("未命名参与者");
        expect(cells.get("uc-boundary-b")!.getAttribute("value")).toBe("未命名边界");
        expect(cells.get("uc-usecase-u")!.getAttribute("value")).toBe("未命名用例");
    });
});

describe("exportProjectDiagram — multi-page rules (AC-276 / AC-277 / AC-279)", () => {
    it("class only: output is byte-identical to exportClassDiagram / 0.6.0", () => {
        const sample = createSampleModel();
        const project = exportProjectDiagram(sample, { lang: "zh", now: NOW });
        const legacy = exportClassDiagram(sample, { lang: "zh", now: NOW });
        expect(project.xml).toBe(legacy.xml);
        expect(project.pages).toHaveLength(1);
        expect(project.pages[0]).toMatchObject({ kind: "class", name: "类图", width: 1029, height: 394 });
        expect(project.width).toBe(1029);
        expect(project.height).toBe(394);
        expect(project.counts).toEqual(legacy.counts);
        expect(diagramsOf(project.xml).map((d) => d.getAttribute("id"))).toEqual(["class-diagram"]);

        const en = exportProjectDiagram(sample, { lang: "en", now: NOW });
        expect(en.pages[0].name).toBe("Class Diagram");
        expect(en.xml).toBe(exportClassDiagram(sample, { lang: "en", now: NOW }).xml);
    });

    it("class + use case: two pages in one mxfile (class first, use case second)", () => {
        const both = createSampleProjectModel();
        const project = exportProjectDiagram(both, { lang: "zh", now: NOW });
        expect(project.fileName).toBe("电商订单系统.drawio");
        expect(project.pages.map((p) => [p.kind, p.name])).toEqual([
            ["class", "类图"],
            ["useCase", "用例图"]
        ]);
        const classPage = project.pages[0];
        const ucPage = project.pages[1];
        expect([classPage.width, classPage.height]).toEqual([1029, 394]);
        const ucLayout = computeUseCaseLayout(both.useCase!);
        expect([ucPage.width, ucPage.height]).toEqual([ucLayout.width, ucLayout.height]);
        expect(ucPage.counts).toEqual({ actors: 4, useCases: 8, boundaries: 1, relations: 10 });
        expect([project.width, project.height]).toEqual([1029, 394]);

        const diagrams = diagramsOf(project.xml);
        expect(diagrams).toHaveLength(2);
        expect(diagrams[0].getAttribute("id")).toBe("class-diagram");
        expect(diagrams[0].getAttribute("name")).toBe("类图");
        expect(diagrams[1].getAttribute("id")).toBe("use-case-diagram");
        expect(diagrams[1].getAttribute("name")).toBe("用例图");
        expect(new Set(diagrams.map((d) => d.getAttribute("id"))).size).toBe(2);
        expect(validateProjectXml(project.xml, { diagrams: [{ id: "class-diagram", name: "类图" }, { id: "use-case-diagram", name: "用例图" }] })).toEqual([]);

        // first page bytes == class-only exporter output for the same class content
        const legacy = exportClassDiagram({ ...both, useCase: undefined }, { lang: "zh", now: NOW });
        expect(diagramsOf(project.xml)).toHaveLength(2);
        expect(project.xml.startsWith(legacy.xml.slice(0, legacy.xml.indexOf("</mxfile>")))).toBe(true);

        const en = exportProjectDiagram(both, { lang: "en", now: NOW });
        expect(en.pages.map((p) => p.name)).toEqual(["Class Diagram", "Use Case Diagram"]);
        expect(diagramsOf(en.xml).map((d) => d.getAttribute("name"))).toEqual(["Class Diagram", "Use Case Diagram"]);
    });

    it("use case only: single use-case page, no empty class page", () => {
        const model = useCaseOnlyModel();
        const project = exportProjectDiagram(model, { lang: "zh", now: NOW });
        expect(project.fileName).toBe("电商订单系统.drawio");
        expect(project.pages).toHaveLength(1);
        expect(project.pages[0]).toMatchObject({ kind: "useCase", name: "用例图" });
        expect(project.pages[0].counts).toEqual({ actors: 4, useCases: 8, boundaries: 1, relations: 10 });
        const ucLayout = computeUseCaseLayout(model.useCase!);
        expect([project.width, project.height]).toEqual([ucLayout.width, ucLayout.height]);
        const diagrams = diagramsOf(project.xml);
        expect(diagrams).toHaveLength(1);
        expect(diagrams[0].getAttribute("id")).toBe("use-case-diagram");
        expect(project.xml).toBe(buildUseCaseDiagramXml(model.useCase!, { lang: "zh", modified: NOW.toISOString() }).xml);
        expect(validateProjectXml(project.xml, { diagrams: [{ id: "use-case-diagram", name: "用例图" }] })).toEqual([]);
    });

    it("throws ProjectExportError(EMPTY_MODEL) only when both diagrams are empty", () => {
        const empty = createEmptyModel("空");
        expect(() => exportProjectDiagram(empty, { now: NOW })).toThrow(ProjectExportError);
        try {
            exportProjectDiagram(empty, { now: NOW });
        } catch (error) {
            expect((error as ProjectExportError).code).toBe("EMPTY_MODEL");
            expect((error as ProjectExportError).message).toBe("模型为空：至少添加 1 个类、接口或限界上下文，或 1 个用例、参与者或系统边界，或 1 张带参与者的时序图");
        }
        // class diagram empty but use case diagram non-empty is exportable, and vice versa
        expect(exportProjectDiagram(useCaseOnlyModel(), { now: NOW }).pages).toHaveLength(1);
        const classOnly = createSampleModel();
        expect(exportProjectDiagram(classOnly, { now: NOW }).pages).toHaveLength(1);
    });

    it("sanitizes the project name and defaults the language to zh", () => {
        const model = createSampleProjectModel();
        model.name = 'a/b:c "订单"';
        const project = exportProjectDiagram(model, { now: NOW });
        expect(project.fileName).toBe("a b c 订单.drawio");
        expect(project.pages.map((p) => p.name)).toEqual(["类图", "用例图"]);
    });

    it("is deterministic for the same clock", () => {
        const model = createSampleProjectModel();
        expect(exportProjectDiagram(model, { now: NOW }).xml).toBe(exportProjectDiagram(model, { now: NOW }).xml);
    });
});

describe("exportIssueTarget — locate the first gate issue across both diagrams (AC-278)", () => {
    it("maps class issues to the class diagram and use case issues to the use case diagram", () => {
        expect(exportIssueTarget(null)).toBeNull();
        expect(exportIssueTarget({ severity: "error", code: "model.name.required", path: "name", message: "工程名称不能为空", ownerKind: "model" })).toBeNull();
        expect(
            exportIssueTarget({ severity: "error", code: "classifier.name.required", path: "classifiers[0].name", message: "类名称不能为空", ownerKind: "classifier", ownerId: "n-1" })
        ).toEqual({ diagram: "class", selection: { type: "classifier", id: "n-1" } });
        expect(
            exportIssueTarget({ severity: "error", code: "uc.actor.name.required", path: "useCase.actors[0].name", message: "参与者名称不能为空", ownerKind: "ucActor", ownerId: "ac-1" })
        ).toEqual({ diagram: "useCase", selection: { type: "actor", id: "ac-1" } });
        expect(
            exportIssueTarget({ severity: "error", code: "uc.usecase.name.required", path: "useCase.useCases[0].name", message: "用例名称不能为空", ownerKind: "ucUseCase", ownerId: "uc-1" })
        ).toEqual({ diagram: "useCase", selection: { type: "usecase", id: "uc-1" } });
        expect(
            exportIssueTarget({ severity: "error", code: "uc.boundary.name.required", path: "useCase.boundaries[0].name", message: "系统边界名称不能为空", ownerKind: "ucBoundary", ownerId: "sb-1" })
        ).toEqual({ diagram: "useCase", selection: { type: "boundary", id: "sb-1" } });
        expect(
            exportIssueTarget({ severity: "error", code: "uc.relation.invalid", path: "useCase.relations[0]", message: "存在无效的关系", ownerKind: "ucRelation", ownerId: "ur-1" })
        ).toEqual({ diagram: "useCase", selection: { type: "relation", id: "ur-1" } });
    });

    it("finds use case issues first when the class diagram is clean (via validateModel order)", () => {
        const model = createSampleProjectModel();
        model.useCase!.actors[0].name = "";
        const first = validateModel(model)[0];
        expect(first.code).toBe("uc.actor.name.required");
        expect(exportIssueTarget(first)).toEqual({ diagram: "useCase", selection: { type: "actor", id: "ac-customer" } });
    });
});

describe("manual boundary / member overrides export (v1.12 §21.8, AC-308)", () => {
    const model = useCaseOverridesModel();
    const built = buildUseCaseDiagramXml(model.useCase!, { lang: "zh", modified: NOW.toISOString() });
    const layout = computeUseCaseLayout(model.useCase!);
    const cells = cellMap(diagramsOf(built.xml)[0]);

    it("writes the manual boundary swimlane geometry = effective box (override origin + max(natural, manual w/h, hull))", () => {
        // override (420,60,420,480); natural 376×430 → effective 420×480
        expect(layout.boundaryBoxes["sb-shop"]).toEqual({ x: 420, y: 60, w: 420, h: 480 });
        const cell = cells.get("uc-boundary-sb-shop")!;
        expect(cell.getAttribute("style")).toBe(UC_BOUNDARY_STYLE);
        expect(geoOf(cell)).toEqual({ x: "420", y: "60", width: "420", height: "480" });
    });

    it("keeps auto members relative to the manual boundary origin and converts manual members to boundary-relative coordinates", () => {
        // auto grid anchored at origin + (24, 54): 444, 114 → relative (24, 54)
        expect(geoOf(cells.get("uc-usecase-uc-browse")!)).toEqual({ x: "24", y: "54", width: "112", height: "46" });
        expect(cells.get("uc-usecase-uc-browse")!.getAttribute("parent")).toBe("uc-boundary-sb-shop");
        // manual member uc-manage at world (660,420) → relative (240, 360)
        expect(geoOf(cells.get("uc-usecase-uc-manage")!)).toEqual({ x: "240", y: "360", width: "112", height: "46" });
        expect(cells.get("uc-usecase-uc-manage")!.getAttribute("parent")).toBe("uc-boundary-sb-shop");
        // unassigned manual use case on parent 1 with page coordinates
        expect(geoOf(cells.get("uc-usecase-uc-notify")!)).toEqual({ x: "980", y: "200", width: "112", height: "46" });
        expect(cells.get("uc-usecase-uc-notify")!.getAttribute("parent")).toBe("1");
        // manual actor at world (40,420) → icon x = 40 + (46−30)/2 = 48
        expect(geoOf(cells.get("uc-actor-ac-customer")!)).toEqual({ x: "48", y: "420", width: "30", height: "42" });
    });

    it("preview == export: page size and every cell geometry come from the same computeUseCaseLayout result", () => {
        expect([built.width, built.height]).toEqual([layout.width, layout.height]);
        expect([layout.width, layout.height]).toEqual([1120, 568]);
        expect(layout.shift).toEqual({ x: 0, y: 0 });
        expect(validateProjectXml(built.xml)).toEqual([]);
        // a manual boundary with negative raw coordinates shifts both preview and export identically
        const shifted: UseCaseDiagram = {
            actors: [],
            boundaries: [{ id: "sb-1", name: "边界" }],
            useCases: [{ id: "u1", name: "A", boundaryId: null }],
            relations: [],
            layout: { boundaries: { "sb-1": { x: -100, y: -50, w: 300, h: 120 } }, useCases: { u1: { x: -60, y: -20 } } }
        };
        const sl = computeUseCaseLayout(shifted);
        const sb = buildUseCaseDiagramXml(shifted, { lang: "zh", modified: NOW.toISOString() });
        const scells = cellMap(diagramsOf(sb.xml)[0]);
        expect(sl.shift.x).toBe(128);
        expect(sl.shift.y).toBe(78);
        expect(geoOf(scells.get("uc-boundary-sb-1")!)).toEqual({ x: String(sl.boundaryBoxes["sb-1"].x), y: String(sl.boundaryBoxes["sb-1"].y), width: "300", height: "120" });
        expect(geoOf(scells.get("uc-usecase-u1")!)).toEqual({ x: String(sl.ucBoxes["u1"].x), y: String(sl.ucBoxes["u1"].y), width: "112", height: "46" });
        expect(sb.width).toBe(sl.width);
        expect(sb.height).toBe(sl.height);
    });
});

describe("golden .drawio files (use case diagram)", () => {
    const updateGolden = typeof process !== "undefined" && process.env.UPDATE_GOLDEN === "1";
    const CASES: Array<{ name: string; file: string; model: () => Model; lang: "zh" | "en"; diagrams: number }> = [
        {
            name: "use-case-sample (示例用例图, zh single page)",
            file: "tests/golden/use-case-sample.drawio",
            model: () => useCaseOnlyModel(),
            lang: "zh",
            diagrams: 1
        },
        {
            name: "two-page-sample (类图 + 用例图, 2 pages)",
            file: "tests/golden/two-page-sample.drawio",
            model: () => createSampleProjectModel(),
            lang: "zh",
            diagrams: 2
        },
        {
            name: "use-case-overrides (manual boundary x/y + w/h, manual member, manual actor & unassigned use case; v1.12 §21.8)",
            file: "tests/golden/use-case-overrides.drawio",
            model: () => useCaseOverridesModel(),
            lang: "zh",
            diagrams: 1
        }
    ];

    it.each(CASES)("$name matches the frozen bytes", (entry) => {
        const result = exportProjectDiagram(entry.model(), { lang: entry.lang, now: NOW });
        if (updateGolden) {
            mkdirSync("tests/golden", { recursive: true });
            writeFileSync(entry.file, result.xml, "utf8");
        }
        expect(existsSync(entry.file), `missing ${entry.file} (run with UPDATE_GOLDEN=1)`).toBe(true);
        expect(result.xml).toBe(readFileSync(entry.file, "utf8"));
        expect(validateProjectXml(result.xml)).toEqual([]);
        expect(diagramsOf(result.xml)).toHaveLength(entry.diagrams);
    });
});
