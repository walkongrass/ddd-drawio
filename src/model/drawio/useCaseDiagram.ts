/**
 * Uncompressed mxGraph XML for the use case diagram page (product spec v1.10 §20.8.2, AC-277),
 * ported from Demo v14 `buildUcDrawioPage` and aligned with the plugin's exporter conventions
 * (`classDiagram.ts`): same mxfile host / agent / version, same indentation, same two-layer
 * escaping (`escapeHtml` into html=1 values, then `escapeAttr` on serialization).
 *
 * Cell order is fixed: root cells → system boundaries (`uc-boundary-{id}` swimlanes) → actors
 * (`uc-actor-{id}`, 30×42 umlActor cells) → use cases (`uc-usecase-{id}` ellipses, parent =
 * their boundary with relative coordinates or parent 1) → relations (`uc-rel-{id}` edges, each
 * immediately followed by its label plate `uc-rel-label-{id}` when one is shown).
 */

import { actorDisplayName, boundaryDisplayName, useCaseDisplayName, useCaseNodeKind } from "@/model/uml/useCase";
import type { UseCaseDiagram, UseCaseRelationKind } from "@/model/uml/types";
import { UML_MXFILE_AGENT, UML_MXFILE_HOST, UML_MXFILE_VERSION } from "./classDiagram";
import { computeUseCaseLayout, type UseCaseLayoutInfo } from "./useCaseLayout";
import type { ExportLang } from "./umlLabels";
import { escapeAttr, escapeHtml, num } from "./xml";

export const USE_CASE_DIAGRAM_ID = "use-case-diagram";

/** Page name per export language (spec §20.8.1: zh 用例图 / en Use Case Diagram). */
export function useCaseDiagramName(lang: ExportLang): string {
    return lang === "en" ? "Use Case Diagram" : "用例图";
}

// ---- Style strings (frozen by the use-case golden; spec §20.8.2) ----

export const UC_BOUNDARY_STYLE =
    "swimlane;whiteSpace=wrap;html=1;startSize=34;horizontal=1;rounded=0;fillColor=#fff2cc;strokeColor=#c9b25c;strokeWidth=1.3;fontStyle=1;fontSize=12;fontColor=#7c5a12;align=left;spacingLeft=12;container=1;collapsible=0;recursiveResize=0;";

export const UC_ACTOR_STYLE =
    "shape=umlActor;verticalLabelPosition=bottom;verticalAlign=top;html=1;outlineConnect=0;strokeColor=#1f2328;fillColor=#ffffff;fontSize=12;fontColor=#1f2328;";

export const UC_USECASE_STYLE =
    "ellipse;whiteSpace=wrap;html=1;fillColor=#dae8fc;strokeColor=#6c8ebf;strokeWidth=1.5;fontSize=12;fontColor=#1f2328;";

export const UC_EDGE_BASE_STYLE = "edgeStyle=none;rounded=0;html=1;strokeColor=#475569;strokeWidth=1.5;labelBackgroundColor=#ffffff;";

export const UC_EDGE_KIND_STYLE: Record<UseCaseRelationKind, string> = {
    ASSOCIATION: "startArrow=none;endArrow=none;",
    INCLUDE: "startArrow=none;endArrow=open;endFill=0;endSize=10;dashed=1;dashPattern=6 4;",
    EXTEND: "startArrow=none;endArrow=open;endFill=0;endSize=10;dashed=1;dashPattern=6 4;",
    GENERALIZATION: "startArrow=none;endArrow=block;endFill=0;endSize=10;"
};

export const UC_REL_LABEL_STYLE =
    "text;html=1;align=center;verticalAlign=middle;fontSize=11;fontStyle=1;fontColor=#334155;strokeColor=none;fillColor=none;";

export interface UseCaseDiagramOptions {
    lang?: ExportLang;
    /** ISO-8601 UTC timestamp injected into mxfile@modified (tests pass a fixed value). */
    modified?: string;
}

export interface UseCaseDiagramBuild {
    xml: string;
    width: number;
    height: number;
    layout: UseCaseLayoutInfo;
}

export interface UseCaseDiagramLines {
    /** `<diagram …> … </diagram>` lines (2-space base indent), ready to embed in a multi-page mxfile. */
    lines: string[];
    width: number;
    height: number;
    layout: UseCaseLayoutInfo;
    name: string;
}

class XmlLines {
    private readonly lines: string[] = [];

    push(line: string): void {
        this.lines.push(line);
    }

    join(): string {
        return this.lines.join("\n");
    }
}

function vertexCell(out: XmlLines, id: string, parent: string, value: string, style: string, x: number, y: number, w: number, h: number): void {
    out.push(`        <mxCell id="${escapeAttr(id)}" value="${escapeAttr(value)}" style="${escapeAttr(style)}" vertex="1" parent="${escapeAttr(parent)}">`);
    out.push(`          <mxGeometry x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}" as="geometry" />`);
    out.push("        </mxCell>");
}

function edgeCell(out: XmlLines, id: string, style: string, source: string, target: string): void {
    out.push(
        `        <mxCell id="${escapeAttr(id)}" value="" style="${escapeAttr(style)}" edge="1" parent="1" source="${escapeAttr(source)}" target="${escapeAttr(target)}">`
    );
    out.push('          <mxGeometry relative="1" as="geometry" />');
    out.push("        </mxCell>");
}

/**
 * Builds the `<diagram …> … </diagram>` block of the use case page. Geometry comes from
 * `computeUseCaseLayout` — the same result the preview canvas renders (preview = export, §20.8.3).
 */
export function buildUseCaseDiagramLines(useCase: UseCaseDiagram, options: UseCaseDiagramOptions = {}): UseCaseDiagramLines {
    const lang: ExportLang = options.lang ?? "zh";
    const name = useCaseDiagramName(lang);
    const layout = computeUseCaseLayout(useCase);
    const out = new XmlLines();

    out.push(`  <diagram id="${USE_CASE_DIAGRAM_ID}" name="${escapeAttr(name)}">`);
    out.push(
        `    <mxGraphModel dx="1200" dy="800" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="${layout.width}" pageHeight="${layout.height}" math="0" shadow="0">`
    );
    out.push("      <root>");
    out.push('        <mxCell id="0" />');
    out.push('        <mxCell id="1" parent="0" />');

    // 1) System boundaries (swimlane containers), in boundaries array order.
    for (const boundary of useCase.boundaries) {
        const box = layout.boundaryBoxes[boundary.id];
        if (!box) {
            continue;
        }
        vertexCell(out, `uc-boundary-${boundary.id}`, "1", escapeHtml(boundaryDisplayName(boundary)), UC_BOUNDARY_STYLE, box.x, box.y, box.w, box.h);
    }

    // 2) Actors: 30×42 umlActor cells centred horizontally in the actor box, top-aligned with it.
    for (const actor of useCase.actors) {
        const box = layout.actorBoxes[actor.id];
        if (!box) {
            continue;
        }
        const x = box.x + (box.w - 30) / 2;
        vertexCell(out, `uc-actor-${actor.id}`, "1", escapeHtml(actorDisplayName(actor)), UC_ACTOR_STYLE, x, box.y, 30, 42);
    }

    // 3) Use cases: ellipses; inside a boundary → child cell with relative coordinates.
    for (const node of useCase.useCases) {
        const box = layout.ucBoxes[node.id];
        if (!box) {
            continue;
        }
        const boundaryId = node.boundaryId && layout.boundaryBoxes[node.boundaryId] ? node.boundaryId : null;
        const boundaryBox = boundaryId ? layout.boundaryBoxes[boundaryId] : null;
        const gx = box.x - (boundaryBox ? boundaryBox.x : 0);
        const gy = box.y - (boundaryBox ? boundaryBox.y : 0);
        const parent = boundaryId ? `uc-boundary-${boundaryId}` : "1";
        vertexCell(out, `uc-usecase-${node.id}`, parent, escapeHtml(useCaseDisplayName(node)), UC_USECASE_STYLE, gx, gy, box.w, box.h);
    }

    // 4) Relations (straight edges) each immediately followed by its label plate when shown.
    for (const relation of useCase.relations) {
        const geo = layout.edgeGeo[relation.id];
        const fromKind = useCaseNodeKind(useCase, relation.fromId);
        const toKind = useCaseNodeKind(useCase, relation.toId);
        if (!geo || !fromKind || !toKind) {
            continue;
        }
        const source = `uc-${fromKind === "actor" ? "actor" : "usecase"}-${relation.fromId}`;
        const target = `uc-${toKind === "actor" ? "actor" : "usecase"}-${relation.toId}`;
        const style = UC_EDGE_BASE_STYLE + (UC_EDGE_KIND_STYLE[relation.kind] ?? UC_EDGE_KIND_STYLE.ASSOCIATION);
        edgeCell(out, `uc-rel-${relation.id}`, style, source, target);
        if (geo.label) {
            vertexCell(out, `uc-rel-label-${relation.id}`, "1", escapeHtml(geo.label.text), UC_REL_LABEL_STYLE, geo.label.x, geo.label.y, geo.label.w, geo.label.h);
        }
    }

    out.push("      </root>");
    out.push("    </mxGraphModel>");
    out.push("  </diagram>");
    return { lines: out.join().split("\n"), width: layout.width, height: layout.height, layout, name };
}

/** Complete single-page .drawio XML for a use case diagram (used by the golden fixture and tests). */
export function buildUseCaseDiagramXml(useCase: UseCaseDiagram, options: UseCaseDiagramOptions = {}): UseCaseDiagramBuild {
    const modified = options.modified ?? new Date().toISOString();
    const built = buildUseCaseDiagramLines(useCase, options);
    const out = new XmlLines();
    out.push('<?xml version="1.0" encoding="UTF-8"?>');
    out.push(
        `<mxfile host="${UML_MXFILE_HOST}" modified="${escapeAttr(modified)}" agent="${UML_MXFILE_AGENT}" version="${UML_MXFILE_VERSION}" type="device">`
    );
    for (const line of built.lines) {
        out.push(line);
    }
    out.push("</mxfile>");
    return { xml: `${out.join()}\n`, width: built.width, height: built.height, layout: built.layout };
}
