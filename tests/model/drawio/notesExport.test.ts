import { describe, expect, it } from "vitest";
import { NOTE_LINK_STYLE, NOTE_STYLE, buildClassDiagramXml } from "@/model/drawio/classDiagram";
import { exportClassDiagram } from "@/model/drawio/classExport";
import { computeClassLayout, noteMetrics, type ClassLayout } from "@/model/drawio/classLayout";
import { validateClassXml } from "@/model/drawio/classValidateXml";
import { num } from "@/model/drawio/xml";
import type { Model, Note } from "@/model/uml/types";
import { notesModel, sampleZhModel } from "./umlFixtures";

const NOW = "2026-12-16T08:30:00.000Z";

function xmlOf(model: Model): string {
    return buildClassDiagramXml(model, { lang: "zh", modified: NOW }).xml;
}

function parseXml(xml: string): Document {
    return new DOMParser().parseFromString(xml, "text/xml");
}

function cellById(xml: string, id: string): Element | null {
    return parseXml(xml).querySelector(`mxCell[id="${id}"]`);
}

function codes(xml: string): string[] {
    return validateClassXml(xml).map((issue) => issue.code);
}

function cellBlock(xml: string, id: string): string {
    const start = xml.indexOf(`id="${id}"`) >= 0 ? xml.lastIndexOf("<mxCell", xml.indexOf(`id="${id}"`)) : -1;
    expect(start).toBeGreaterThanOrEqual(0);
    const end = xml.indexOf("</mxCell>", start);
    return xml.slice(start, end + "</mxCell>".length);
}

function note(id: string, text: string, targetKind: Note["targetKind"], targetId: string): Note {
    return { id, text, targetKind, targetId };
}

describe("note styles (v1.5 §11.6)", () => {
    it("freezes NOTE_STYLE and NOTE_LINK_STYLE strings", () => {
        expect(NOTE_STYLE).toBe(
            "rounded=1;arcSize=12;whiteSpace=wrap;html=1;fillColor=#f5f0ff;strokeColor=#9c85d6;strokeWidth=1.2;fontSize=11.5;fontColor=#4a3a7a;align=left;verticalAlign=middle;spacingLeft=8;spacingRight=8;spacingTop=4;spacingBottom=4;resizable=0;rotatable=0;"
        );
        expect(NOTE_LINK_STYLE).toBe(
            "edgeStyle=none;rounded=0;html=1;startArrow=none;endArrow=none;dashed=1;dashPattern=4 3;strokeColor=#9c85d6;strokeWidth=1.2;"
        );
    });
});

describe("notes export — cell order, structure and geometry (v1.5 §11.6)", () => {
    it("appends note-{id} + note-link-{id} after every relation cell, in model.notes order", () => {
        const model = notesModel();
        const xml = xmlOf(model);
        const doc = parseXml(xml);
        const ids = Array.from(doc.querySelectorAll("mxCell"))
            .map((cell) => cell.getAttribute("id") ?? "")
            .filter((id) => id !== "0" && id !== "1");
        const expectedNoteIds = model.notes!.flatMap((item) => [`note-${item.id}`, `note-link-${item.id}`]);
        expect(ids.slice(-expectedNoteIds.length)).toEqual(expectedNoteIds);
        // Nothing note-related appears before the last relation / association-class / label / multiplicity cell.
        const firstNoteIndex = ids.indexOf(`note-${model.notes![0].id}`);
        const before = ids.slice(0, firstNoteIndex);
        expect(before.some((id) => id.startsWith("note-"))).toBe(false);
        expect(before.some((id) => id.startsWith("rel-assoc-"))).toBe(true);
        expect(before.some((id) => id.startsWith("rel-label-"))).toBe(true);
        expect(before.some((id) => id.startsWith("rel-mt-"))).toBe(true);
        // Every note vertex is immediately followed by its link edge.
        for (const item of model.notes!) {
            const index = ids.indexOf(`note-${item.id}`);
            expect(ids[index + 1]).toBe(`note-link-${item.id}`);
        }
    });

    it("writes note vertices with NOTE_STYLE, pre-wrapped <br> text and the layout box geometry", () => {
        const model = notesModel();
        const layout = computeClassLayout(model, "zh");
        const doc = parseXml(xmlOf(model));
        for (const item of model.notes!) {
            const cell = doc.querySelector(`mxCell[id="note-${item.id}"]`)!;
            expect(cell.getAttribute("vertex")).toBe("1");
            expect(cell.getAttribute("parent")).toBe("1");
            expect(cell.getAttribute("style")).toBe(NOTE_STYLE);
            expect(cell.getAttribute("value")).toBe(layout.noteLines[item.id].join("<br>"));
            const geometry = cell.querySelector("mxGeometry")!;
            const box = layout.noteBoxes[item.id];
            expect(Number(geometry.getAttribute("x"))).toBe(box.x);
            expect(Number(geometry.getAttribute("y"))).toBe(box.y);
            expect(Number(geometry.getAttribute("width"))).toBe(box.w);
            expect(Number(geometry.getAttribute("height"))).toBe(box.h);
            expect(box.w).toBe(noteMetrics(item.text).w);
            expect(box.h).toBe(noteMetrics(item.text).h);
        }
    });

    it("writes free-endpoint dashed link edges (no source / target / value) with S and E points", () => {
        const model = notesModel();
        const layout = computeClassLayout(model, "zh");
        const doc = parseXml(xmlOf(model));
        for (const item of model.notes!) {
            const cell = doc.querySelector(`mxCell[id="note-link-${item.id}"]`)!;
            expect(cell.getAttribute("edge")).toBe("1");
            expect(cell.getAttribute("parent")).toBe("1");
            expect(cell.getAttribute("style")).toBe(NOTE_LINK_STYLE);
            expect(cell.getAttribute("source")).toBeNull();
            expect(cell.getAttribute("target")).toBeNull();
            expect(cell.getAttribute("value")).toBeNull();
            const points = Array.from(cell.querySelectorAll("mxPoint"));
            const source = points.find((point) => point.getAttribute("as") === "sourcePoint")!;
            const target = points.find((point) => point.getAttribute("as") === "targetPoint")!;
            const link = layout.noteEdges[item.id];
            expect(Number(source.getAttribute("x"))).toBeCloseTo(link.sx, 5);
            expect(Number(source.getAttribute("y"))).toBeCloseTo(link.sy, 5);
            expect(Number(target.getAttribute("x"))).toBeCloseTo(link.ex, 5);
            expect(Number(target.getAttribute("y"))).toBeCloseTo(link.ey, 5);
        }
    });

    it("escapes special characters twice, keeps empty lines as consecutive <br> and round-trips", () => {
        const text = `a < b & "c" 'd'\n\nnext line`;
        const model: Model = {
            name: "转义",
            packages: [],
            classifiers: [
                {
                    id: "c1",
                    kind: "class",
                    packageId: null,
                    name: "A",
                    abstract: false,
                    attributes: [],
                    methods: []
                }
            ],
            relations: [],
            notes: [note("nt-esc", text, "classifier", "c1")]
        };
        const xml = xmlOf(model);
        expect(validateClassXml(xml)).toEqual([]);
        // Double-layer escaping in the raw attribute: HTML entities are themselves XML-escaped.
        expect(xml).toContain("value=\"a &amp;lt; b &amp;amp; &amp;quot;c&amp;quot; &amp;#39;d&amp;#39;&lt;br&gt;&lt;br&gt;next line\"");
        const cell = cellById(xml, "note-nt-esc")!;
        const value = cell.getAttribute("value")!;
        const lines = value.split("<br>");
        expect(lines).toEqual(["a &lt; b &amp; &quot;c&quot; &#39;d&#39;", "", "next line"]);
        // The plain-text lines are untouched when unescaping the HTML layer.
        const decoded = lines.map((line) =>
            line.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&")
        );
        expect(decoded.join("\n")).toBe(text);
        const layout = computeClassLayout(model, "zh");
        expect(layout.noteLines["nt-esc"]).toEqual(["a < b & \"c\" 'd'", "", "next line"]);
    });

    it("adds no note cells for models without notes (existing 8 goldens stay byte-identical)", () => {
        const xml = xmlOf(sampleZhModel());
        expect(xml).not.toContain('id="note-');
        expect(xml).not.toContain("note-link-");
        expect(xml).not.toContain(NOTE_STYLE);
    });

    it("is deterministic except for the injected modified timestamp", () => {
        const a = buildClassDiagramXml(notesModel(), { lang: "zh", modified: NOW });
        const b = buildClassDiagramXml(notesModel(), { lang: "zh", modified: NOW });
        expect(a.xml).toBe(b.xml);
        const c = buildClassDiagramXml(notesModel(), { lang: "zh", modified: "2026-12-17T00:00:00.000Z" });
        expect(c.xml).not.toBe(a.xml);
        expect(c.xml.replace(/ modified="[^"]*"/, "")).toBe(a.xml.replace(/ modified="[^"]*"/, ""));
    });

    it("includes note boxes in the page size and reports counts.notes", () => {
        const result = exportClassDiagram(notesModel(), { lang: "zh", now: new Date(NOW) });
        const layout = computeClassLayout(notesModel(), "zh");
        expect(result.counts).toEqual({ packages: 3, classes: 5, interfaces: 0, attributes: 6, methods: 2, relations: 2, notes: 4 });
        expect([result.width, result.height]).toEqual([748, 384]);
        expect([layout.width, layout.height]).toEqual([748, 384]);
        expect(result.xml).toContain('pageWidth="748" pageHeight="384"');
        expect(validateClassXml(result.xml)).toEqual([]);
        // The page covers the lowest note label (nt-relation bottom = 350) plus the 28px margin.
        const lowestNoteBottom = Math.max(...Object.values(layout.noteBoxes).map((box) => box.y + box.h));
        expect(result.height).toBeGreaterThanOrEqual(lowestNoteBottom + 28);
        expect(result.counts.notes).toBe(4);
    });

    it("validates the generated notes.drawio golden XML", () => {
        expect(validateClassXml(exportClassDiagram(notesModel(), { lang: "zh", now: new Date(NOW) }).xml)).toEqual([]);
    });
});

describe("validateClassXml — free-endpoint note links and note vertices", () => {
    it("still rejects a note-link missing targetPoint or sourcePoint", () => {
        const xml = xmlOf(notesModel());
        const link = cellBlock(xml, "note-link-nt-order");
        const noTarget = xml.replace(link, link.replace(/<mxPoint[^>]*as="targetPoint" \/>/, ""));
        expect(codes(noTarget)).toContain("edge.endpoint.missing");
        const noSource = xml.replace(link, link.replace(/<mxPoint[^>]*as="sourcePoint" \/>/, ""));
        expect(codes(noSource)).toContain("edge.endpoint.missing");
    });

    it("still rejects non-numeric note-link coordinates", () => {
        const xml = xmlOf(notesModel());
        const link = cellBlock(xml, "note-link-nt-order");
        const badTarget = xml.replace(link, link.replace(/(<mxPoint x=")[^"]+(" y="[^"]+" as="targetPoint")/, "$1abc$2"));
        expect(codes(badTarget)).toContain("edge.point.invalid");
        const badSource = xml.replace(link, link.replace(/(<mxPoint x="[^"]+" y=")[^"]+(" as="sourcePoint")/, "$1NaN$2"));
        expect(codes(badSource)).toContain("edge.point.invalid");
    });

    it("still rejects a note vertex pushed out of the page", () => {
        const model = notesModel();
        const layout: ClassLayout = computeClassLayout(model, "zh");
        const xml = xmlOf(model);
        const box = layout.noteBoxes["nt-order"];
        const cell = cellBlock(xml, "note-nt-order");
        const shifted = cell.replace(
            `<mxGeometry x="${num(box.x)}" y="${num(box.y)}" width="${num(box.w)}" height="${num(box.h)}" as="geometry" />`,
            `<mxGeometry x="99999" y="${num(box.y)}" width="${num(box.w)}" height="${num(box.h)}" as="geometry" />`
        );
        expect(shifted).not.toBe(cell);
        expect(codes(xml.replace(cell, shifted))).toContain("vertex.outOfPage");
    });
});
