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
import { computeClassLayout } from "@/model/drawio/classLayout";
import { validateClassXml } from "@/model/drawio/classValidateXml";
import { num } from "@/model/drawio/xml";
import type { Classifier, ClassRelation, Model, RoutePoint } from "@/model/uml/types";

const NOW = new Date("2026-12-21T08:30:00.000Z");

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

/** Two classes, one DEPENDENCY with label + multiplicities; optional manual waypoints. */
function twoClassModel(waypoints: RoutePoint[] | null = null, relationExtra: Partial<ClassRelation> = {}): Model {
    const layout: NonNullable<Model["layout"]> = { classifiers: { a: { x: 100, y: 100 }, b: { x: 420, y: 260 } } };
    if (waypoints !== null) {
        layout.relations = { r1: waypoints };
    }
    return {
        name: "线型导出",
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

/**
 * Three collinear classes with a middle blocker box; the relation carries a label, multiplicities,
 * an association class and a relation note so every relation-adjacent cell is present.
 */
function blockedModel(relationExtra: Partial<ClassRelation> = {}): Model {
    return {
        name: "直线导出",
        packages: [],
        classifiers: [
            cls("a", "A", ["- a: int"]),
            cls("mid", "Mid", ["- m: int"]),
            cls("b", "B", ["- b: int"]),
            cls("link", "关联类 Link", ["- note: String"])
        ],
        relations: [
            rel("r1", "DEPENDENCY", "a", "b", {
                label: "调用",
                fromMultiplicity: "1",
                toMultiplicity: "0..*",
                associationClassId: "link",
                ...relationExtra
            })
        ],
        notes: [{ id: "nt-1", text: "关系备注", targetKind: "relation", targetId: "r1" }],
        layout: {
            classifiers: { a: { x: 100, y: 100 }, mid: { x: 300, y: 100 }, b: { x: 560, y: 100 } }
        }
    };
}

function cellIds(xml: string): string[] {
    return Array.from(xml.matchAll(/^\s*<mxCell id="([^"]+)"/gm)).map((match) => match[1]);
}

function relCellBlock(xml: string, id = "rel-r1"): string {
    const start = xml.indexOf(`id="${id}"`);
    expect(start).toBeGreaterThanOrEqual(0);
    const end = xml.indexOf("</mxCell>", start);
    return xml.slice(start, end);
}

function styleOf(xml: string, id = "rel-r1"): string {
    const match = new RegExp(`<mxCell id="${id}"[^>]*style="([^"]*)"`).exec(xml);
    expect(match).not.toBeNull();
    return match![1];
}

describe("straight line style export (§22.2.2 / §22.7, AC-313)", () => {
    it("exports edgeStyle=none + base + kind style with no ports and no points, even through a blocker", () => {
        const m = blockedModel({ lineStyle: "straight" });
        const result = exportClassDiagram(m, { lang: "zh", now: NOW });
        const layout = computeClassLayout(m, "zh");
        const style = styleOf(result.xml);
        const expected = EDGE_STRAIGHT_PREFIX + EDGE_BASE_STYLE + EDGE_KIND_STYLE.DEPENDENCY;
        expect(style).toBe(expected);
        expect(style).toBe(relationEdgeStyle(m.relations[0], layout));
        expect(style).not.toContain("exitX=");
        expect(style).not.toContain("entryX=");
        expect(style).not.toContain("exitY=");
        expect(style).not.toContain("entryY=");
        expect(style).not.toContain(EDGE_ORTHO_PREFIX);
        expect(style).not.toContain("jettySize");
        const block = relCellBlock(result.xml);
        expect(block).not.toContain('<Array as="points">');
        expect(block).not.toContain("<mxPoint");
        expect(result.layout.edges.r1.route).toBe("straight");
        expect(result.layout.edges.r1.waypoints).toEqual([]);
        expect(result.layout.edges.r1.lane).toBeNull();
        expect(result.layout.edges.r1.laneIndex).toBe(0);
        expect(validateClassXml(result.xml)).toEqual([]);

        // The same model in auto mode is a blocked orthogonal edge with fixed ports + waypoints.
        const auto = exportClassDiagram(blockedModel(), { lang: "zh", now: NOW });
        expect(auto.layout.edges.r1.route).toBe("polyline");
        expect(auto.layout.edges.r1.lane).toBe("between");
        expect(styleOf(auto.xml)).toBe(EDGE_ORTHO_PREFIX + EDGE_BASE_STYLE + "exitX=1;exitY=0.5;exitDx=0;exitDy=0;entryX=0;entryY=0.5;entryDx=0;entryDy=0;" + EDGE_KIND_STYLE.DEPENDENCY);
        expect(relCellBlock(auto.xml)).toContain('<Array as="points">');
        expect(validateClassXml(auto.xml)).toEqual([]);

        // Cell ids / order / counts stay exactly the same (no cells added, removed or reordered).
        expect(cellIds(result.xml)).toEqual(cellIds(auto.xml));
        expect(cellIds(result.xml)).toEqual([
            "0",
            "1",
            "node-a",
            "node-a-a-m-a-a1",
            "node-a-div",
            "node-mid",
            "node-mid-a-m-mid-a1",
            "node-mid-div",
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
            "note-nt-1",
            "note-link-nt-1"
        ]);
        expect(result.counts).toEqual(auto.counts);
        // Deterministic for a fixed timestamp.
        expect(exportClassDiagram(m, { lang: "zh", now: NOW }).xml).toBe(result.xml);
    });

    it("is byte-identical to the automatic straight edge of an unobstructed relation", () => {
        const auto = exportClassDiagram(twoClassModel(), { lang: "zh", now: NOW });
        const straight = exportClassDiagram(twoClassModel(null, { lineStyle: "straight" }), { lang: "zh", now: NOW });
        expect(straight.xml).toBe(auto.xml);
        expect(styleOf(straight.xml)).toBe(EDGE_STRAIGHT_PREFIX + EDGE_BASE_STYLE + EDGE_KIND_STYLE.DEPENDENCY);
        expect(relCellBlock(straight.xml)).not.toContain('<Array as="points">');
        expect([straight.width, straight.height]).toEqual([auto.width, auto.height]);
    });

    it("straight wins over stored bend points: no ports and no waypoints, points data kept", () => {
        const W = [pt(320, 160), pt(340, 300)];
        const m = twoClassModel(W, { lineStyle: "straight" });
        const result = exportClassDiagram(m, { lang: "zh", now: NOW });
        const style = styleOf(result.xml);
        expect(style).toBe(EDGE_STRAIGHT_PREFIX + EDGE_BASE_STYLE + EDGE_KIND_STYLE.DEPENDENCY);
        expect(style).not.toContain("exitX=");
        expect(style).not.toContain("entryX=");
        const block = relCellBlock(result.xml);
        expect(block).not.toContain('<Array as="points">');
        expect(block).not.toContain("<mxPoint");
        expect(result.layout.edges.r1.route).toBe("straight");
        expect(result.layout.edges.r1.waypoints).toEqual([]);
        // Same bytes as the plain automatic export (the unused points stay inside the page bounds).
        const auto = exportClassDiagram(twoClassModel(), { lang: "zh", now: NOW });
        expect(result.xml).toBe(auto.xml);
        // The stored bend points are preserved untouched.
        expect(m.layout?.relations?.r1).toEqual(W);
        expect(validateClassXml(result.xml)).toEqual([]);
    });
});

describe("bend line style export (§22.2.3 / §22.7, AC-314)", () => {
    it("without bend points exports the automatic form (orthogonal when blocked, straight when clear)", () => {
        const auto = exportClassDiagram(blockedModel(), { lang: "zh", now: NOW });
        const bend = exportClassDiagram(blockedModel({ lineStyle: "bend" }), { lang: "zh", now: NOW });
        expect(bend.xml).toBe(auto.xml);
        expect(styleOf(bend.xml)).toContain(EDGE_ORTHO_PREFIX);
        expect(relCellBlock(bend.xml)).toContain('<Array as="points">');
        expect(validateClassXml(bend.xml)).toEqual([]);

        const autoClear = exportClassDiagram(twoClassModel(), { lang: "zh", now: NOW });
        const bendClear = exportClassDiagram(twoClassModel(null, { lineStyle: "bend" }), { lang: "zh", now: NOW });
        expect(bendClear.xml).toBe(autoClear.xml);
        expect(styleOf(bendClear.xml)).toBe(EDGE_STRAIGHT_PREFIX + EDGE_BASE_STYLE + EDGE_KIND_STYLE.DEPENDENCY);
        expect(relCellBlock(bendClear.xml)).not.toContain('<Array as="points">');
    });

    it("with bend points exports the manual-route form (ports + <Array as='points'>), byte-identical to old data", () => {
        const W = [pt(320, 160), pt(340, 300)];
        const old = exportClassDiagram(twoClassModel(W), { lang: "zh", now: NOW });
        const bend = exportClassDiagram(twoClassModel(W, { lineStyle: "bend" }), { lang: "zh", now: NOW });
        expect(bend.xml).toBe(old.xml);
        const layout = computeClassLayout(twoClassModel(W, { lineStyle: "bend" }), "zh");
        const geo = layout.edges.r1;
        const style = styleOf(bend.xml);
        const expected = EDGE_STRAIGHT_PREFIX + EDGE_BASE_STYLE + manualRoutePortStyle(geo, layout.boxes.a, layout.boxes.b) + EDGE_KIND_STYLE.DEPENDENCY;
        expect(style).toBe(expected);
        expect(style).toContain("exitX=");
        expect(style).toContain("entryY=");
        expect(style).not.toContain(EDGE_ORTHO_PREFIX);
        const block = relCellBlock(bend.xml);
        expect(block).toContain('<Array as="points">');
        expect(block.match(/<mxPoint /g)?.length).toBe(2);
        const expectedPoints = geo.waypoints.map((p) => `              <mxPoint x="${num(p.x)}" y="${num(p.y)}" />`).join("\n");
        expect(block).toContain(expectedPoints);
        expect(validateClassXml(bend.xml)).toEqual([]);
        // Same cells / order as the automatic export; waypoints stay in page coordinates inside the page.
        expect(cellIds(bend.xml)).toEqual(cellIds(old.xml));
        expect(cellIds(bend.xml)).toEqual(cellIds(exportClassDiagram(twoClassModel(), { lang: "zh", now: NOW }).xml));
        for (const p of geo.waypoints) {
            expect(p.x).toBeGreaterThanOrEqual(0);
            expect(p.y).toBeGreaterThanOrEqual(0);
            expect(p.x).toBeLessThanOrEqual(bend.width);
            expect(p.y).toBeLessThanOrEqual(bend.height);
        }
    });
});
