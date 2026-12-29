import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { validateProjectXml } from "@/model/drawio/projectValidateXml";
import { ProjectExportError, exportIssueTarget, exportProjectDiagram } from "@/model/drawio/projectExport";
import {
    SEQ_ACTIVATION_STYLE,
    SEQ_DIAGRAM_ID_PREFIX,
    SEQ_EDGE_BASE_STYLE,
    SEQ_EDGE_KIND_STYLE,
    SEQ_LIFELINE_STYLE,
    SEQ_MSG_LABEL_STYLE,
    SEQ_NOTE_STYLE,
    SEQ_PARTICIPANT_STYLE,
    buildSequenceDiagramLines,
    buildSequenceDiagramXml
} from "@/model/drawio/sequenceDiagram";
import { computeSequenceLayout, seqHeaderWidth, seqLabelWidth, seqReserveWidth } from "@/model/drawio/sequenceLayout";
import { NOTE_STYLE } from "@/model/drawio/classDiagram";
import {
    createFullSampleModel,
    createSampleModel,
    createSampleProjectModel,
    createSequenceSample,
    createUseCaseSample
} from "@/model/uml/sample";
import { createEmptyModel, type Model, type SequenceDiagram } from "@/model/uml/types";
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

function geometryOf(cell: Element): Element | null {
    return Array.from(cell.children).find((child) => child.tagName === "mxGeometry") ?? null;
}

function sequenceOnlyModel(sequence: SequenceDiagram[] = createSequenceSample(), name = "时序图工程"): Model {
    const model = createEmptyModel(name);
    model.sequence = sequence;
    return model;
}

function diagram(participants: Array<[string, string]>, messages: Array<[string, "sync" | "async" | "reply", string, string, string]>, notes: Array<{ id: string; text: string; messageId: string | null }> = [], name = "测试时序图", id = "sd-t"): SequenceDiagram {
    return {
        id,
        name,
        participants: participants.map(([pid, pname]) => ({ id: pid, name: pname })),
        messages: messages.map(([mid, kind, fromId, toId, label]) => ({ id: mid, kind, fromId, toId, label })),
        ...(notes.length ? { notes } : {})
    };
}

describe("sequence page styles (spec v1.17 §25.5)", () => {
    it("freezes the exact style strings", () => {
        expect(SEQ_DIAGRAM_ID_PREFIX).toBe("sequence-diagram-");
        expect(SEQ_PARTICIPANT_STYLE).toBe(
            "rounded=1;arcSize=22;whiteSpace=wrap;html=1;fillColor=#dae8fc;strokeColor=#6c8ebf;strokeWidth=1.5;fontSize=12;fontColor=#1f2328;align=center;verticalAlign=middle;"
        );
        expect(SEQ_LIFELINE_STYLE).toBe(
            "edgeStyle=none;rounded=0;html=1;startArrow=none;endArrow=none;dashed=1;dashPattern=6 4;strokeColor=#6c8ebf;strokeWidth=1.2;"
        );
        expect(SEQ_ACTIVATION_STYLE).toBe("rounded=0;whiteSpace=wrap;html=1;fillColor=#ffffff;strokeColor=#6c8ebf;strokeWidth=1;");
        expect(SEQ_EDGE_BASE_STYLE).toBe("edgeStyle=none;rounded=0;html=1;strokeColor=#475569;strokeWidth=1.5;");
        expect(SEQ_EDGE_KIND_STYLE).toEqual({
            sync: "startArrow=none;endArrow=block;endFill=1;endSize=8;",
            async: "startArrow=none;endArrow=open;endFill=0;endSize=10;",
            reply: "startArrow=none;endArrow=open;endFill=0;endSize=10;dashed=1;dashPattern=6 4;"
        });
        expect(SEQ_MSG_LABEL_STYLE).toBe(
            "text;html=1;align=center;verticalAlign=middle;fontSize=11;fontStyle=1;fontColor=#334155;strokeColor=none;fillColor=none;"
        );
        expect(SEQ_NOTE_STYLE).toBe(NOTE_STYLE);
    });
});

describe("buildSequenceDiagramXml — sample 下单流程 page (AC-441 / AC-442 / AC-443)", () => {
    const model = createFullSampleModel();
    const sd = model.sequence![0];
    const layout = computeSequenceLayout(sd, model);
    const build = buildSequenceDiagramXml(sd, model, { lang: "zh", modified: NOW.toISOString() });
    const xml = build.xml;
    const doc = parse(xml);
    const page = doc.querySelector("diagram")!;
    const cells = cellMap(page);
    const orderedIds = Array.from(page.querySelectorAll("mxCell")).map((cell) => cell.getAttribute("id"));

    it("writes a non-compressed UTF-8 mxfile with the plugin agent and the sequence page id/name/size", () => {
        expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
        const mxfile = doc.documentElement;
        expect(mxfile.tagName).toBe("mxfile");
        expect(mxfile.getAttribute("host")).toBe("app.diagrams.net");
        expect(mxfile.getAttribute("agent")).toBe("siyuan-uml-class-diagram");
        expect(mxfile.getAttribute("modified")).toBe(NOW.toISOString());
        expect(mxfile.getAttribute("version")).toBe("24.7.17");
        expect(page.getAttribute("id")).toBe("sequence-diagram-sd-order");
        expect(page.getAttribute("name")).toBe("下单流程");
        const graph = page.querySelector("mxGraphModel")!;
        expect(graph.getAttribute("pageWidth")).toBe("646");
        expect(graph.getAttribute("pageHeight")).toBe("436");
        expect(build.width).toBe(646);
        expect(build.height).toBe(436);
        expect(build.name).toBe("下单流程");
    });

    it("orders cells: root → participants → lifelines → activations → messages (+ labels) → notes", () => {
        expect(orderedIds).toEqual([
            "0",
            "1",
            "seq-participant-sp-customer",
            "seq-participant-sp-order",
            "seq-participant-sp-stock",
            "seq-participant-sp-pay",
            "seq-lifeline-sp-customer",
            "seq-lifeline-sp-order",
            "seq-lifeline-sp-stock",
            "seq-lifeline-sp-pay",
            "seq-act-sm-1",
            "seq-act-sm-2",
            "seq-act-sm-4",
            "seq-act-sm-6",
            "seq-msg-sm-1",
            "seq-msg-label-sm-1",
            "seq-msg-sm-2",
            "seq-msg-label-sm-2",
            "seq-msg-sm-3",
            "seq-msg-label-sm-3",
            "seq-msg-sm-4",
            "seq-msg-label-sm-4",
            "seq-msg-sm-5",
            "seq-msg-label-sm-5",
            "seq-msg-sm-6",
            "seq-msg-label-sm-6",
            "seq-msg-sm-7",
            "seq-msg-label-sm-7",
            "seq-note-sn-1",
            "seq-note-sn-2"
        ]);
        expect(new Set(orderedIds).size).toBe(orderedIds.length);
    });

    it("participants: header boxes with the display name and frozen geometry", () => {
        const p = cells.get("seq-participant-sp-order")!;
        expect(p.getAttribute("vertex")).toBe("1");
        expect(p.getAttribute("parent")).toBe("1");
        expect(p.getAttribute("value")).toBe("订单服务");
        expect(p.getAttribute("style")).toBe(SEQ_PARTICIPANT_STYLE);
        const geo = geometryOf(p)!;
        expect([geo.getAttribute("x"), geo.getAttribute("y"), geo.getAttribute("width"), geo.getAttribute("height")]).toEqual(["199", "28", "120", "36"]);
    });

    it("lifelines: explicit sourcePoint (center, 64) → targetPoint (center, bottom) with no source/target refs", () => {
        const l = cells.get("seq-lifeline-sp-order")!;
        expect(l.getAttribute("edge")).toBe("1");
        expect(l.getAttribute("style")).toBe(SEQ_LIFELINE_STYLE);
        expect(l.getAttribute("source")).toBeNull();
        expect(l.getAttribute("target")).toBeNull();
        const geo = geometryOf(l)!;
        const points = Array.from(geo.children).filter((child) => child.tagName === "mxPoint");
        expect(points.map((point) => [point.getAttribute("as"), point.getAttribute("x"), point.getAttribute("y")])).toEqual([
            ["sourcePoint", "259", "64"],
            ["targetPoint", "259", "408"]
        ]);
    });

    it("activations: vertices seq-act-{opener} with layout geometry", () => {
        const act = cells.get("seq-act-sm-1")!;
        expect(act.getAttribute("vertex")).toBe("1");
        expect(act.getAttribute("value")).toBe("");
        expect(act.getAttribute("style")).toBe(SEQ_ACTIVATION_STYLE);
        const geo = geometryOf(act)!;
        expect([geo.getAttribute("x"), geo.getAttribute("y"), geo.getAttribute("width"), geo.getAttribute("height")]).toEqual(["254", "92", "10", "292"]);
        const self = geometryOf(cells.get("seq-act-sm-6")!)!;
        expect([self.getAttribute("x"), self.getAttribute("y"), self.getAttribute("width"), self.getAttribute("height")]).toEqual(["254", "326", "10", "18"]);
    });

    it("messages: kind-specific styles, explicit points, label plate right after each edge", () => {
        const sync = cells.get("seq-msg-sm-1")!;
        expect(sync.getAttribute("style")).toBe(SEQ_EDGE_BASE_STYLE + SEQ_EDGE_KIND_STYLE.sync);
        expect(sync.getAttribute("source")).toBeNull();
        expect(sync.getAttribute("target")).toBeNull();
        const syncGeo = geometryOf(sync)!;
        expect(Array.from(syncGeo.children).filter((c) => c.tagName === "mxPoint").map((p) => [p.getAttribute("as"), p.getAttribute("x"), p.getAttribute("y")])).toEqual([
            ["sourcePoint", "88", "92"],
            ["targetPoint", "254", "92"]
        ]);
        expect(syncGeo.querySelector("Array")).toBeNull();

        const reply = cells.get("seq-msg-sm-3")!;
        expect(reply.getAttribute("style")).toBe(SEQ_EDGE_BASE_STYLE + SEQ_EDGE_KIND_STYLE.reply);
        expect(reply.getAttribute("style")).toContain("dashed=1;dashPattern=6 4;");

        const label = cells.get("seq-msg-label-sm-4")!;
        expect(label.getAttribute("vertex")).toBe("1");
        expect(label.getAttribute("value")).toBe("pay(orderId, amount)");
        expect(label.getAttribute("style")).toBe(SEQ_MSG_LABEL_STYLE);
        const lgeo = geometryOf(label)!;
        expect([lgeo.getAttribute("x"), lgeo.getAttribute("y"), lgeo.getAttribute("width"), lgeo.getAttribute("height")]).toEqual(["338.5", "222", "140", "16"]);
    });

    it("self-call: loop edge with two <Array as=points> waypoints and the label on the right", () => {
        const self = cells.get("seq-msg-sm-6")!;
        expect(self.getAttribute("style")).toBe(SEQ_EDGE_BASE_STYLE + SEQ_EDGE_KIND_STYLE.async);
        const geo = geometryOf(self)!;
        expect(Array.from(geo.children).filter((c) => c.tagName === "mxPoint").map((p) => [p.getAttribute("as"), p.getAttribute("x"), p.getAttribute("y")])).toEqual([
            ["sourcePoint", "264", "326"],
            ["targetPoint", "264", "344"]
        ]);
        expect(Array.from(geo.querySelectorAll("Array > mxPoint")).map((p) => [p.getAttribute("x"), p.getAttribute("y")])).toEqual([
            ["300", "326"],
            ["300", "344"]
        ]);
        const label = geometryOf(cells.get("seq-msg-label-sm-6")!)!;
        expect([label.getAttribute("x"), label.getAttribute("y"), label.getAttribute("width"), label.getAttribute("height")]).toEqual(["312", "310", "134", "16"]);
    });

    it("notes: purple sticky note style, wrapped lines joined with <br>, anchored at the source center", () => {
        const note = cells.get("seq-note-sn-1")!;
        expect(note.getAttribute("value")).toBe("校验库存后发起支付");
        expect(note.getAttribute("style")).toBe(NOTE_STYLE);
        const geo = geometryOf(note)!;
        expect([geo.getAttribute("x"), geo.getAttribute("y"), geo.getAttribute("width"), geo.getAttribute("height")]).toEqual(["410", "194", "126", "28"]);
    });

    it("page name falls back to the language placeholder for blank names", () => {
        const blank = diagram([["a", "A"]], [], [], "  ", "sd-blank");
        expect(buildSequenceDiagramXml(blank, null, { lang: "zh", modified: NOW.toISOString() }).name).toBe("未命名时序图");
        expect(buildSequenceDiagramLines(blank, null, { lang: "en", modified: NOW.toISOString() }).name).toBe("Untitled sequence diagram");
        const en = parse(buildSequenceDiagramXml(blank, null, { lang: "en", modified: NOW.toISOString() }).xml);
        expect(en.querySelector("diagram")!.getAttribute("id")).toBe("sequence-diagram-sd-blank");
    });

    it("referenced participants export the target's current name; blank participant / label use placeholders", () => {
        const model2 = createEmptyModel("引用");
        model2.classifiers = [{ id: "c1", kind: "class", packageId: null, name: "订单服务", abstract: false, attributes: [], methods: [] }];
        const sd2: SequenceDiagram = {
            id: "sd-ref",
            name: "引用",
            participants: [
                { id: "p1", name: "旧快照", ref: { kind: "classifier", id: "c1" } },
                { id: "p2", name: "   " }
            ],
            messages: [{ id: "m1", kind: "sync", fromId: "p2", toId: "p1", label: "  " }]
        };
        model2.sequence = [sd2];
        const xml2 = buildSequenceDiagramXml(sd2, model2, { lang: "zh", modified: NOW.toISOString() }).xml;
        const map = cellMap(parse(xml2).querySelector("diagram")!);
        expect(map.get("seq-participant-p1")!.getAttribute("value")).toBe("订单服务");
        expect(map.get("seq-participant-p2")!.getAttribute("value")).toBe("未命名参与者");
        expect(map.get("seq-msg-label-m1")!.getAttribute("value")).toBe("（未填消息）");
        model2.classifiers[0].name = "订单 Order Service 非常长的名称";
        const xml3 = buildSequenceDiagramXml(sd2, model2, { lang: "zh", modified: NOW.toISOString() }).xml;
        expect(cellMap(parse(xml3).querySelector("diagram")!).get("seq-participant-p1")!.getAttribute("value")).toBe("订单 Order Service 非常长的名称");
    });

    it("multi-line notes join wrapped lines with <br> and escape HTML inside lines", () => {
        const sd3 = diagram([["a", "A"]], [], [{ id: "n1", text: "第一行\n第二行 <b>&\"x\"</b>", messageId: null }]);
        const map = cellMap(parse(buildSequenceDiagramXml(sd3, null, { lang: "zh", modified: NOW.toISOString() }).xml).querySelector("diagram")!);
        const value = map.get("seq-note-n1")!.getAttribute("value") ?? "";
        expect(value).toContain("<br>");
        expect(value).toContain("第一行");
        // Two-layer escaping: user text is HTML-escaped into the html=1 value, then the value attribute is XML-escaped.
        expect(value).toContain("&lt;b&gt;&amp;");
        const raw = buildSequenceDiagramXml(sd3, null, { lang: "zh", modified: NOW.toISOString() }).xml;
        expect(raw).toContain("&amp;lt;b&amp;gt;&amp;amp;");
    });

    it("is deterministic except for the injected modified timestamp", () => {
        const a = buildSequenceDiagramXml(sd, model, { lang: "zh", modified: NOW.toISOString() }).xml;
        const b = buildSequenceDiagramXml(sd, model, { lang: "zh", modified: NOW.toISOString() }).xml;
        expect(a).toBe(b);
        const c = buildSequenceDiagramXml(sd, model, { lang: "zh", modified: "2026-12-21T00:00:00.000Z" }).xml;
        expect(c).not.toBe(a);
        expect(c.replace(/ modified="[^"]*"/, "")).toBe(a.replace(/ modified="[^"]*"/, ""));
    });
});

describe("exportProjectDiagram — page order & compatibility (AC-441 / AC-443)", () => {
    it("sequence-only project exports one sequence page", () => {
        const result = exportProjectDiagram(sequenceOnlyModel(), { lang: "zh", now: NOW });
        expect(result.pages).toHaveLength(1);
        expect(result.pages[0]).toMatchObject({
            kind: "sequence",
            key: "sequence:sd-order",
            name: "下单流程",
            width: 646,
            height: 436,
            counts: { participants: 4, messages: 7, notes: 2 }
        });
        expect(result.width).toBe(646);
        expect(result.height).toBe(436);
        expect(result.sequenceLayouts?.["sd-order"]).toBeDefined();
        expect(validateProjectXml(result.xml)).toEqual([]);
    });

    it("class + use case + sequence: fixed page order class → use case → sequence, one page per sequence diagram, array order", () => {
        const model = createFullSampleModel();
        model.sequence!.push(diagram([["a", "A"], ["b", "B"]], [["m1", "sync", "a", "b", "call()"]], [], "第二张", "sd-second"));
        const result = exportProjectDiagram(model, { lang: "zh", now: NOW });
        expect(result.pages.map((page) => [page.kind, page.key, page.name])).toEqual([
            ["class", "class", "类图"],
            ["useCase", "useCase", "用例图"],
            ["sequence", "sequence:sd-order", "下单流程"],
            ["sequence", "sequence:sd-second", "第二张"]
        ]);
        const diagrams = diagramsOf(result.xml);
        expect(diagrams.map((d) => d.getAttribute("id"))).toEqual(["class-diagram", "use-case-diagram", "sequence-diagram-sd-order", "sequence-diagram-sd-second"]);
        expect(validateProjectXml(result.xml)).toEqual([]);
        expect(result.sequenceLayouts?.["sd-second"]).toBeDefined();
    });

    it("without sequence the output is byte-identical to the 0.11.0 two-page golden", () => {
        const model = createSampleProjectModel();
        const result = exportProjectDiagram(model, { lang: "zh", now: NOW });
        expect(result.xml).toBe(readFileSync("tests/golden/two-page-sample.drawio", "utf8"));
        expect(result.pages.map((page) => page.key)).toEqual(["class", "useCase"]);
        expect("sequenceLayouts" in result).toBe(false);
        expect(result.pages.every((page) => page.kind !== "sequence")).toBe(true);
    });

    it("empty sequence diagrams (no participants) take no page and do not make an empty model exportable; notes on them are not exported", () => {
        const emptyDiagram = diagram([], [], [{ id: "n1", text: "顶部注释", messageId: null }], "空图", "sd-empty");
        const withEmpty = sequenceOnlyModel([emptyDiagram]);
        expect(validateModel(withEmpty).map((issue) => issue.code)).toContain("model.empty");
        expect(() => exportProjectDiagram(withEmpty, { lang: "zh", now: NOW })).toThrow(ProjectExportError);

        const classAndEmpty = createSampleModel();
        classAndEmpty.sequence = [emptyDiagram];
        const result = exportProjectDiagram(classAndEmpty, { lang: "zh", now: NOW });
        expect(result.pages.map((page) => page.kind)).toEqual(["class"]);
        expect(result.xml).toBe(exportProjectDiagram(createSampleModel(), { lang: "zh", now: NOW }).xml);
        expect(result.sequenceLayouts).toBeUndefined();
    });

    it("a sequence diagram with participants makes a project exportable and passes the gate", () => {
        const model = sequenceOnlyModel();
        expect(validateModel(model)).toEqual([]);
        expect(() => exportProjectDiagram(model, { lang: "zh", now: NOW })).not.toThrow();
    });

    it("throws EMPTY_MODEL only when all three diagrams are empty (new message)", () => {
        const empty = createEmptyModel("空");
        try {
            exportProjectDiagram(empty, { lang: "zh", now: NOW });
            expect.unreachable("should have thrown");
        } catch (error) {
            expect(error).toBeInstanceOf(ProjectExportError);
            expect((error as ProjectExportError).code).toBe("EMPTY_MODEL");
            expect((error as ProjectExportError).message).toBe("模型为空：至少添加 1 个类、接口或限界上下文，或 1 个用例、参与者或系统边界，或 1 张带参与者的时序图");
        }
    });

    it("sequence counts follow participants / messages / notes of each diagram", () => {
        const model = sequenceOnlyModel([
            createSequenceSample()[0],
            diagram([["a", "A"], ["b", "B"]], [["m1", "sync", "a", "b", "x"]], [], "无注释", "sd-nonote")
        ]);
        const result = exportProjectDiagram(model, { lang: "zh", now: NOW });
        expect(result.pages[1].counts).toEqual({ participants: 2, messages: 1, notes: 0 });
    });

    it("sequence page name uses the export language placeholder for blank names", () => {
        const blank = diagram([["a", "A"]], [], [], "", "sd-blank");
        const zh = exportProjectDiagram(sequenceOnlyModel([blank]), { lang: "zh", now: NOW });
        expect(zh.pages[0].name).toBe("未命名时序图");
        const en = exportProjectDiagram(sequenceOnlyModel([blank]), { lang: "en", now: NOW });
        expect(en.pages[0].name).toBe("Untitled sequence diagram");
    });
});

describe("golden .drawio files (sequence diagram, AC-443)", () => {
    const updateGolden = typeof process !== "undefined" && process.env.UPDATE_GOLDEN === "1";
    const CASES: Array<{ name: string; file: string; model: () => Model; diagrams: number }> = [
        {
            name: "sequence-sample (单页时序图 = 示例「下单流程」)",
            file: "tests/golden/sequence-sample.drawio",
            model: () => sequenceOnlyModel(),
            diagrams: 1
        },
        {
            name: "three-page-sample (类图 + 用例图 + 时序图)",
            file: "tests/golden/three-page-sample.drawio",
            model: () => createFullSampleModel(),
            diagrams: 3
        }
    ];

    it.each(CASES)("$name matches the frozen bytes", (entry) => {
        const result = exportProjectDiagram(entry.model(), { lang: "zh", now: NOW });
        if (updateGolden) {
            mkdirSync("tests/golden", { recursive: true });
            writeFileSync(entry.file, result.xml, "utf8");
        }
        expect(existsSync(entry.file), `missing ${entry.file} (run with UPDATE_GOLDEN=1)`).toBe(true);
        expect(result.xml).toBe(readFileSync(entry.file, "utf8"));
        expect(validateProjectXml(result.xml)).toEqual([]);
        expect(diagramsOf(result.xml)).toHaveLength(entry.diagrams);
    });

    it("the sequence page of three-page-sample equals the standalone sequence-sample page", () => {
        const three = readFileSync("tests/golden/three-page-sample.drawio", "utf8");
        const single = readFileSync("tests/golden/sequence-sample.drawio", "utf8");
        const pageXml = (xml: string): string => {
            const start = xml.indexOf('  <diagram id="sequence-diagram-');
            const end = xml.indexOf("</diagram>", start) + "</diagram>".length;
            return xml.slice(start, end);
        };
        expect(pageWithModified(pageXml(three))).toBe(pageWithModified(pageXml(single)));
        function pageWithModified(text: string): string {
            return text;
        }
    });
});

describe("exportIssueTarget — sequence issues (AC-445)", () => {
    it("returns diagram sequence + diagramId + typed selection for all four owner kinds", () => {
        expect(
            exportIssueTarget({
                severity: "error",
                code: "seq.name.required",
                path: "sequence[0].name",
                message: "时序图名称不能为空",
                ownerKind: "seqDiagram",
                ownerId: "sd-1",
                ownerDiagramId: "sd-1"
            })
        ).toEqual({ diagram: "sequence", diagramId: "sd-1", selection: { type: "seqDiagram", id: "sd-1" } });
        expect(
            exportIssueTarget({
                severity: "error",
                code: "seq.participant.name.required",
                path: "sequence[0].participants[1].name",
                message: "参与者名称不能为空",
                ownerKind: "seqParticipant",
                ownerId: "sp-a",
                ownerDiagramId: "sd-1"
            })
        ).toEqual({ diagram: "sequence", diagramId: "sd-1", selection: { type: "seqParticipant", id: "sp-a" } });
        expect(
            exportIssueTarget({
                severity: "error",
                code: "seq.message.label.required",
                path: "sequence[0].messages[0].label",
                message: "消息文字不能为空",
                ownerKind: "seqMessage",
                ownerId: "sm-1",
                ownerDiagramId: "sd-1"
            })
        ).toEqual({ diagram: "sequence", diagramId: "sd-1", selection: { type: "seqMessage", id: "sm-1" } });
        expect(
            exportIssueTarget({
                severity: "error",
                code: "seq.note.text.required",
                path: "sequence[0].notes[0].text",
                message: "注释内容不能为空",
                ownerKind: "seqNote",
                ownerId: "sn-1",
                ownerDiagramId: "sd-1"
            })
        ).toEqual({ diagram: "sequence", diagramId: "sd-1", selection: { type: "seqNote", id: "sn-1" } });
    });

    it("falls back to ownerId as diagramId when ownerDiagramId is absent", () => {
        expect(
            exportIssueTarget({
                severity: "error",
                code: "seq.message.endpoint.invalid",
                path: "sequence[0].messages[0]",
                message: "消息的发送方 / 接收方不存在",
                ownerKind: "seqMessage",
                ownerId: "sm-x"
            })
        ).toEqual({ diagram: "sequence", diagramId: "sm-x", selection: { type: "seqMessage", id: "sm-x" } });
    });

    it("class / use case targets keep their existing shape (no diagramId)", () => {
        const uc = exportIssueTarget({
            severity: "error",
            code: "uc.actor.name.required",
            path: "useCase.actors[0].name",
            message: "参与者名称不能为空",
            ownerKind: "ucActor",
            ownerId: "ac-1"
        });
        expect(uc).toEqual({ diagram: "useCase", selection: { type: "actor", id: "ac-1" } });
        const cls = exportIssueTarget({
            severity: "error",
            code: "classifier.name.required",
            path: "classifiers[0].name",
            message: "类名称不能为空",
            ownerKind: "classifier",
            ownerId: "n-1"
        });
        expect(cls).toEqual({ diagram: "class", selection: { type: "classifier", id: "n-1" } });
    });
});

describe("sequence export with lifelineExt (spec v1.20 §28.4 / AC-534)", () => {
    const base = createSequenceSample();
    const extended: SequenceDiagram = {
        ...base[0],
        participants: base[0].participants.map((p) => (p.id === "sp-order" ? { ...p, lifelineExt: 120 } : p))
    };
    const model = sequenceOnlyModel([extended], "延长工程");
    const layout = computeSequenceLayout(extended, model);
    const build = buildSequenceDiagramXml(extended, model, { lang: "zh", modified: NOW.toISOString() });
    const doc = parse(build.xml);
    const page = doc.querySelector("diagram")!;
    const cells = cellMap(page);
    const pointsOf = (id: string): Array<[string | null, string | null, string | null]> => {
        const geo = geometryOf(cells.get(id)!)!;
        return Array.from(geo.children)
            .filter((child) => child.tagName === "mxPoint")
            .map((point) => [point.getAttribute("as"), point.getAttribute("x"), point.getAttribute("y")]);
    };

    it("the extended lifeline's targetPoint.y = lifelineEnd[id], others stay at lifelineBottom", () => {
        expect(layout.lifelineBottom).toBe(408);
        expect(layout.lifelineEnd["sp-order"]).toBe(528);
        expect(pointsOf("seq-lifeline-sp-order")).toEqual([
            ["sourcePoint", "259", "64"],
            ["targetPoint", "259", "528"]
        ]);
        for (const id of ["sp-customer", "sp-stock", "sp-pay"]) {
            expect(pointsOf(`seq-lifeline-${id}`)).toEqual([
                ["sourcePoint", String(layout.headerBoxes[id].cx), "64"],
                ["targetPoint", String(layout.headerBoxes[id].cx), "408"]
            ]);
        }
    });

    it("pageHeight follows layout.height (556 with ext 120 on the sample)", () => {
        const graph = page.querySelector("mxGraphModel")!;
        expect(graph.getAttribute("pageHeight")).toBe("556");
        expect(build.height).toBe(556);
        expect(graph.getAttribute("pageWidth")).toBe("646");
    });

    it("every other cell is identical to the un-extended export", () => {
        const plainModel = sequenceOnlyModel();
        const plain = buildSequenceDiagramXml(base[0], plainModel, { lang: "zh", modified: NOW.toISOString() }).xml;
        const extendedXml = build.xml;
        const strip = (xml: string): string => xml.replace(/<diagram id="sequence-diagram-sd-order"[\s\S]*<\/diagram>/, "");
        expect(strip(extendedXml)).toBe(strip(plain));
        // Inside the page: everything except the two lines of the extended lifeline and pageHeight matches.
        const stripPage = (xml: string): string =>
            xml
                .replace(/<mxCell id="seq-lifeline-sp-order"[\s\S]*?<\/mxCell>/, "")
                .replace(/pageHeight="\d+"/, "");
        expect(stripPage(extendedXml)).toBe(stripPage(plain));
    });

    it("a lifelineExt of 0 absent keeps the sample byte-identical (the 15 goldens)", () => {
        const none: SequenceDiagram = { ...base[0], participants: base[0].participants.map((p) => ({ ...p })) };
        const a = buildSequenceDiagramXml(base[0], sequenceOnlyModel(), { lang: "zh", modified: NOW.toISOString() }).xml;
        const b = buildSequenceDiagramXml(none, sequenceOnlyModel([none]), { lang: "zh", modified: NOW.toISOString() }).xml;
        expect(b).toBe(a);
    });
});
