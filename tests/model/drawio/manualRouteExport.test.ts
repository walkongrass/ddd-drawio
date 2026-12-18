import { describe, expect, it } from "vitest";
import {
    EDGE_BASE_STYLE,
    EDGE_KIND_STYLE,
    EDGE_ORTHO_PREFIX,
    EDGE_STRAIGHT_PREFIX,
    manualRoutePortStyle,
    relationEdgeStyle
} from "@/model/drawio/classDiagram";
import { exportClassDiagram } from "@/model/drawio/classExport";
import { computeClassLayout, type Box, type EdgeGeometry, type Point } from "@/model/drawio/classLayout";
import { validateClassXml } from "@/model/drawio/classValidateXml";
import { num } from "@/model/drawio/xml";
import type { Classifier, ClassRelation, Model, RoutePoint } from "@/model/uml/types";
import { modelCounts } from "@/model/uml/sample";

const NOW = new Date("2026-12-18T08:30:00.000Z");

function pt(x: number, y: number): RoutePoint {
    return { x, y };
}

function cls(id: string, name: string, attributes: string[] = []): Classifier {
    return {
        id,
        kind: "class",
        packageId: null,
        name,
        abstract: false,
        attributes: attributes.map((text, index) => ({ id: `m-${id}-a${index + 1}`, text })),
        methods: []
    };
}

function rel(id: string, kind: ClassRelation["kind"], fromId: string, toId: string, extra: Partial<ClassRelation> = {}): ClassRelation {
    return { id, kind, fromId, toId, label: "", fromMultiplicity: "", toMultiplicity: "", ...extra };
}

function exportModel(waypoints: RoutePoint[] | null, relationExtra: Partial<ClassRelation> = {}): Model {
    const layout: Model["layout"] = { classifiers: { a: { x: 100, y: 100 }, b: { x: 420, y: 260 } } };
    if (waypoints !== null) {
        layout.relations = { r1: waypoints };
    }
    return {
        name: "手动走线导出",
        packages: [],
        classifiers: [cls("a", "A", ["- a: int"]), cls("b", "B", ["- b: int"])],
        relations: [
            rel("r1", "DEPENDENCY", "a", "b", {
                label: "调用",
                fromMultiplicity: "1",
                toMultiplicity: "0..*",
                ...relationExtra
            })
        ],
        layout
    };
}

function cellIds(xml: string): string[] {
    return Array.from(xml.matchAll(/^\s*<mxCell id="([^"]+)"/gm)).map((match) => match[1]);
}

function relCellBlock(xml: string): string {
    const start = xml.indexOf('id="rel-r1"');
    expect(start).toBeGreaterThanOrEqual(0);
    const end = xml.indexOf("</mxCell>", start);
    return xml.slice(start, end);
}

function styleOf(xml: string): string {
    const match = /<mxCell id="rel-r1"[^>]*style="([^"]*)"/.exec(xml);
    expect(match).not.toBeNull();
    return match![1];
}

describe("manualRoutePortStyle (§14.8)", () => {
    const synthetic = (start: Point, end: Point): EdgeGeometry => ({ start, end }) as unknown as EdgeGeometry;
    const fromBox: Box = { x: 0, y: 0, w: 100, h: 50 };
    const toBox: Box = { x: 200, y: 100, w: 50, h: 100 };

    it("formats exit / entry ports as 0..1 fractions with up to 4 decimals", () => {
        expect(manualRoutePortStyle(synthetic(pt(25, 50), pt(225, 150)), fromBox, toBox)).toBe(
            "exitX=0.25;exitY=1;exitDx=0;exitDy=0;entryX=0.5;entryY=0.5;entryDx=0;entryDy=0;"
        );
        expect(manualRoutePortStyle(synthetic(pt(1, 2), pt(201, 104)), { x: 0, y: 0, w: 3, h: 3 }, { x: 200, y: 100, w: 4, h: 4 })).toBe(
            "exitX=0.3333;exitY=0.6667;exitDx=0;exitDy=0;entryX=0.25;entryY=1;entryDx=0;entryDy=0;"
        );
        // 1 / 3 of a 30px box, 2 / 3 of a 30px box.
        expect(manualRoutePortStyle(synthetic(pt(10, 20), pt(210, 120)), { x: 0, y: 0, w: 30, h: 30 }, { x: 200, y: 100, w: 30, h: 30 })).toBe(
            "exitX=0.3333;exitY=0.6667;exitDx=0;exitDy=0;entryX=0.3333;entryY=0.6667;entryDx=0;entryDy=0;"
        );
    });

    it("clamps out-of-range fractions to 0 / 1 and writes 0 (never -0)", () => {
        expect(manualRoutePortStyle(synthetic(pt(-20, 500), pt(500, -5)), fromBox, toBox)).toBe(
            "exitX=0;exitY=1;exitDx=0;exitDy=0;entryX=1;entryY=0;entryDx=0;entryDy=0;"
        );
        expect(manualRoutePortStyle(synthetic(pt(0, 0), pt(200, 100)), fromBox, toBox)).toBe(
            "exitX=0;exitY=0;exitDx=0;exitDy=0;entryX=0;entryY=0;entryDx=0;entryDy=0;"
        );
    });
});

describe("manual route export (§14.8, AC-154)", () => {
    it("uses edgeStyle=none + base + fixed ports + kind suffix (reusing EDGE_KIND_STYLE) and writes waypoints", () => {
        const W = [pt(320, 160), pt(340, 300)];
        const m = exportModel(W);
        const layout = computeClassLayout(m, "zh");
        const geo = layout.edges.r1;
        const result = exportClassDiagram(m, { lang: "zh", now: NOW });
        const style = styleOf(result.xml);
        const expected = EDGE_STRAIGHT_PREFIX + EDGE_BASE_STYLE + manualRoutePortStyle(geo, layout.boxes.a, layout.boxes.b) + EDGE_KIND_STYLE.DEPENDENCY;
        expect(style).toBe(expected);
        expect(style).toBe(relationEdgeStyle(m.relations[0], layout));
        expect(style.startsWith("edgeStyle=none;rounded=0;html=1;")).toBe(true);
        expect(style).toContain("exitX=");
        expect(style).toContain("entryY=");
        expect(style).toContain("dashed=1;dashPattern=6 4;");
        expect(style).not.toContain(EDGE_ORTHO_PREFIX);
        expect(style).not.toContain("jettySize");

        const block = relCellBlock(result.xml);
        expect(block).toContain('<Array as="points">');
        expect(block.match(/<mxPoint /g)?.length).toBe(2);
        const expectedPoints = geo.waypoints.map((p) => `              <mxPoint x="${num(p.x)}" y="${num(p.y)}" />`).join("\n");
        expect(block).toContain(expectedPoints);
        // Waypoints appear in stored order (no sorting).
        expect(block.indexOf(`x="${num(W[0].x)}"`)).toBeLessThan(block.indexOf(`x="${num(W[1].x)}"`));
        expect(validateClassXml(result.xml)).toEqual([]);
        // Waypoints are page coordinates inside the page.
        for (const p of geo.waypoints) {
            expect(p.x).toBeGreaterThanOrEqual(0);
            expect(p.y).toBeGreaterThanOrEqual(0);
            expect(p.x).toBeLessThanOrEqual(result.width);
            expect(p.y).toBeLessThanOrEqual(result.height);
        }
    });

    it("keeps the same cells / order / counts as the automatic export, adds no cells and is deterministic", () => {
        const W = [pt(320, 160), pt(340, 300)];
        const auto = exportClassDiagram(exportModel(null), { lang: "zh", now: NOW });
        const manual = exportClassDiagram(exportModel(W), { lang: "zh", now: NOW });
        expect(cellIds(manual.xml)).toEqual(cellIds(auto.xml));
        expect(manual.counts).toEqual(auto.counts);
        expect(manual.counts).toEqual(modelCounts(exportModel(W)));
        expect(cellIds(manual.xml)).toContain("rel-r1");
        expect(cellIds(manual.xml)).toContain("rel-label-r1");
        expect(cellIds(manual.xml)).toContain("rel-mf-r1");
        expect(cellIds(manual.xml)).toContain("rel-mt-r1");
        // Automatic export carries no points array.
        expect(relCellBlock(auto.xml)).not.toContain('<Array as="points">');
        // Deterministic for a fixed modified timestamp.
        const again = exportClassDiagram(exportModel(W), { lang: "zh", now: NOW });
        expect(again.xml).toBe(manual.xml);
        expect(again.width).toBe(manual.width);
        expect(again.height).toBe(manual.height);
    });

    it("writes a single waypoint as one mxPoint and shifts negative waypoints into the page", () => {
        const single = exportClassDiagram(exportModel([pt(300, 200)]), { lang: "zh", now: NOW });
        expect(relCellBlock(single.xml).match(/<mxPoint /g)?.length).toBe(1);
        expect(relCellBlock(single.xml)).toContain('<mxPoint x="300" y="200" />');
        expect(validateClassXml(single.xml)).toEqual([]);

        const negative = exportModel([pt(-40, 20), pt(60, -10)]);
        const layout = computeClassLayout(negative, "zh");
        expect(layout.shift).toEqual({ x: 68, y: 38 });
        const result = exportClassDiagram(negative, { lang: "zh", now: NOW });
        const block = relCellBlock(result.xml);
        expect(block).toContain('<mxPoint x="28" y="58" />');
        expect(block).toContain('<mxPoint x="128" y="28" />');
        // Page size covers the shifted waypoints; XML validation stays clean.
        expect(result.width).toBeGreaterThanOrEqual(128 + 28);
        expect(result.height).toBeGreaterThanOrEqual(58 + 28);
        expect(validateClassXml(result.xml)).toEqual([]);
        // The port fractions still reference the page-coordinate S / E on the boxes.
        const style = styleOf(result.xml);
        expect(style).toBe(
            EDGE_STRAIGHT_PREFIX + EDGE_BASE_STYLE + manualRoutePortStyle(layout.edges.r1, layout.boxes.a, layout.boxes.b) + EDGE_KIND_STYLE.DEPENDENCY
        );
    });

    it("adds the association-class dashed edge and note cells after the manual relation, same structure as auto", () => {
        const W = [pt(300, 200), pt(300, 420), pt(900, 420)];
        const m: Model = {
            name: "手动走线关联",
            packages: [],
            classifiers: [cls("a", "A", ["- a: int"]), cls("b", "B", ["- b: int"]), cls("link", "关联类 Link", ["- note: String"])],
            relations: [
                rel("r1", "ASSOCIATION", "a", "b", {
                    label: "走线",
                    fromMultiplicity: "1",
                    toMultiplicity: "0..*",
                    associationClassId: "link"
                })
            ],
            notes: [{ id: "nt-route", text: "沿手动走线", targetKind: "relation", targetId: "r1" }],
            layout: {
                classifiers: { a: { x: 100, y: 100 }, b: { x: 460, y: 100 } },
                relations: { r1: W }
            }
        };
        const result = exportClassDiagram(m, { lang: "zh", now: NOW });
        expect(validateClassXml(result.xml)).toEqual([]);
        const ids = cellIds(result.xml);
        expect(ids).toEqual([
            "0",
            "1",
            "node-a",
            "node-a-a-m-a-a1",
            "node-a-div",
            "node-b",
            "node-b-a-m-b-a1",
            "node-b-div",
            "node-link",
            "node-link-a-m-link-a1",
            "node-link-div",
            "rel-r1",
            "rel-label-r1",
            "rel-mf-r1",
            "rel-mt-r1",
            "rel-assoc-r1",
            "note-nt-route",
            "note-link-nt-route"
        ]);
        const style = styleOf(result.xml);
        expect(style).toBe(
            EDGE_STRAIGHT_PREFIX + EDGE_BASE_STYLE + manualRoutePortStyle(result.layout.edges.r1, result.layout.boxes.a, result.layout.boxes.b) + EDGE_KIND_STYLE.ASSOCIATION
        );
        expect(relCellBlock(result.xml).match(/<mxPoint /g)?.length).toBe(3);
    });
});
