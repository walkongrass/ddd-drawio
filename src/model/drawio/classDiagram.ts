/**
 * Uncompressed single-page mxGraph XML for the UML class diagram
 * (product spec v1.1 §5.6 / §6.5, technical baseline #15 §2–§4, plan A).
 *
 * - class / interface box: native `swimlane` container + attribute rows +
 *   divider + method rows (editable child cells in draw.io);
 * - package: transparent dashed container + `pkg-tab-{id}` child tab;
 * - relation edges: root-layer `parent="1"`; straight edges use
 *   `edgeStyle=none`, blocked (polyline) edges use `orthogonalEdgeStyle`
 *   with two intermediate waypoints and fixed exit/entry ports;
 * - multiplicities: independent text vertices `rel-mf-{id}` / `rel-mt-{id}`;
 * - relation labels: independent text vertices `rel-label-{id}` (edge value ""),
 *   geometry shared with the preview through `layout.labelBoxes`;
 * - notes (v1.5 §11.6): label vertices `note-{id}` (purple rounded note, pre-wrapped
 *   `<br>` text) each immediately followed by a free-endpoint dashed edge
 *   `note-link-{id}` (sourcePoint = note side S, targetPoint = target anchor E).
 *
 * Two-layer escaping: user text is HTML-escaped into html=1 values, then the
 * whole attribute value is XML-escaped on serialization.
 */

import { memberFontStyleCode } from "@/model/uml/parseMember";
import type { Classifier, ClassRelation, Model, RelationKind } from "@/model/uml/types";
import { CLASS_GEOM, UML_COLORS, computeClassLayout, type Box, type ClassLayout, type EdgeGeometry, type Point } from "./classLayout";
import { umlLabels, type ExportLang } from "./umlLabels";
import { escapeAttr, escapeHtml, num } from "./xml";

export const UML_MXFILE_HOST = "app.diagrams.net";
export const UML_MXFILE_AGENT = "siyuan-uml-class-diagram";
export const UML_MXFILE_VERSION = "24.7.17";
export const UML_DIAGRAM_ID = "class-diagram";

const CLASS_STROKE = UML_COLORS.classStroke;
const CLASS_FILL = UML_COLORS.classFill;
const IFACE_STROKE = UML_COLORS.ifaceStroke;
const IFACE_FILL = UML_COLORS.ifaceFill;

// ---- Style strings (frozen by golden; #15 §2–§3) ----

export function classBoxStyle(abstract: boolean): string {
    const fontStyle = abstract ? 3 : 1; // bold; abstract adds italic
    return `swimlane;whiteSpace=wrap;html=1;startSize=${CLASS_GEOM.HDR_CLASS};horizontal=1;rounded=0;fillColor=${CLASS_FILL};swimlaneFillColor=#ffffff;strokeColor=${CLASS_STROKE};strokeWidth=1.5;align=center;verticalAlign=middle;fontStyle=${fontStyle};fontSize=13.5;fontColor=${UML_COLORS.ink};container=1;collapsible=0;recursiveResize=0;`;
}

export function interfaceBoxStyle(): string {
    return `swimlane;whiteSpace=wrap;html=1;startSize=${CLASS_GEOM.HDR_IFACE};horizontal=1;rounded=0;fillColor=${IFACE_FILL};swimlaneFillColor=#ffffff;strokeColor=${IFACE_STROKE};strokeWidth=1.5;align=center;verticalAlign=middle;fontStyle=1;fontSize=13.5;fontColor=${UML_COLORS.ink};container=1;collapsible=0;recursiveResize=0;`;
}

export function interfaceBoxValue(keyword: string, title: string): string {
    return `<div style="line-height:1.2"><span style="font-size:10.5px;font-weight:600;color:${UML_COLORS.ifaceDark}">${escapeHtml(keyword)}</span><br><b>${escapeHtml(title)}</b></div>`;
}

export function memberRowStyle(fontStyle: number): string {
    return `text;html=1;strokeColor=none;fillColor=none;align=left;verticalAlign=middle;spacingLeft=12;spacingRight=12;overflow=hidden;whiteSpace=nowrap;rotatable=0;points=[[0,0.5],[1,0.5]];portConstraint=eastwest;fontSize=11.5;fontColor=${UML_COLORS.ink};fontStyle=${fontStyle};`;
}

export function dividerStyle(stroke: string): string {
    return `rounded=0;whiteSpace=wrap;html=1;fillColor=${stroke};strokeColor=none;`;
}

export function packageBoxStyle(): string {
    return `rounded=0;whiteSpace=wrap;html=1;container=1;collapsible=0;recursiveResize=0;fillColor=none;strokeColor=${UML_COLORS.pkgLine};strokeWidth=1.3;dashed=1;dashPattern=6 4;`;
}

export function packageTabStyle(): string {
    return `rounded=1;arcSize=22;whiteSpace=wrap;html=1;fillColor=${UML_COLORS.pkgTab};strokeColor=${UML_COLORS.pkgLine};fontStyle=1;fontSize=11.5;fontColor=${UML_COLORS.pkgText};align=center;verticalAlign=middle;`;
}

export const EDGE_BASE_STYLE = `rounded=0;html=1;strokeColor=${UML_COLORS.edge};strokeWidth=1.5;labelBackgroundColor=#ffffff;fontSize=11.5;fontStyle=1;fontColor=${UML_COLORS.edgeLabel};`;

export const EDGE_KIND_STYLE: Record<RelationKind, string> = {
    INHERITANCE: "startArrow=none;endArrow=block;endFill=0;endSize=10;",
    REALIZATION: "startArrow=none;endArrow=block;endFill=0;endSize=10;dashed=1;dashPattern=6 4;",
    ASSOCIATION: "startArrow=none;endArrow=none;",
    DIRECTED_ASSOCIATION: "startArrow=none;endArrow=open;endFill=0;endSize=10;",
    AGGREGATION: "startArrow=diamondThin;startFill=0;startSize=10;endArrow=none;endFill=0;",
    COMPOSITION: "startArrow=diamondThin;startFill=1;startSize=10;endArrow=none;endFill=0;",
    DEPENDENCY: "startArrow=none;endArrow=open;endFill=0;endSize=10;dashed=1;dashPattern=6 4;"
};

export const EDGE_STRAIGHT_PREFIX = "edgeStyle=none;";
export const EDGE_ORTHO_PREFIX = "edgeStyle=orthogonalEdgeStyle;jettySize=auto;";
export const EDGE_PORT_BETWEEN = "exitX=1;exitY=0.5;exitDx=0;exitDy=0;entryX=0;entryY=0.5;entryDx=0;entryDy=0;";
export const EDGE_PORT_RIGHT = "exitX=1;exitY=0.5;exitDx=0;exitDy=0;entryX=1;entryY=0.5;entryDx=0;entryDy=0;";

export const MULTIPLICITY_STYLE = `text;html=1;strokeColor=none;fillColor=none;align=center;verticalAlign=middle;fontSize=10.5;fontColor=${UML_COLORS.edge};connectable=0;resizable=0;rotatable=0;`;

/** Relation label text vertex style (v1.2, #25 rev v1.1: independent rel-label-{id} vertex). */
export const RELATION_LABEL_STYLE = `text;html=1;strokeColor=none;fillColor=none;align=center;verticalAlign=middle;fontSize=11.5;fontStyle=1;fontColor=${UML_COLORS.edgeLabel};connectable=0;resizable=0;rotatable=0;`;

/** v0.2.0 §10.8: association-class dashed edge style (free-endpoint edge: sourcePoint + targetPoint, no arrows). */
export const ASSOC_EDGE_STYLE = `edgeStyle=none;rounded=0;html=1;startArrow=none;endArrow=none;dashed=1;dashPattern=6 4;strokeColor=${UML_COLORS.edge};strokeWidth=1.5;`;

/** v1.5 §11.6: note label vertex style — purple rounded sticky note, pre-wrapped html text. */
export const NOTE_STYLE = `rounded=1;arcSize=12;whiteSpace=wrap;html=1;fillColor=${UML_COLORS.noteFill};strokeColor=${UML_COLORS.noteStroke};strokeWidth=1.2;fontSize=11.5;fontColor=${UML_COLORS.noteText};align=left;verticalAlign=middle;spacingLeft=8;spacingRight=8;spacingTop=4;spacingBottom=4;resizable=0;rotatable=0;`;

/** v1.5 §11.6: note dashed-link style — purple dashed free-endpoint edge (distinct from the grey association-class dash). */
export const NOTE_LINK_STYLE = `edgeStyle=none;rounded=0;html=1;startArrow=none;endArrow=none;dashed=1;dashPattern=4 3;strokeColor=${UML_COLORS.noteLink};strokeWidth=1.2;`;

export interface ClassDiagramOptions {
    lang?: ExportLang;
    /** ISO-8601 UTC timestamp injected into mxfile@modified (tests pass a fixed value). */
    modified?: string;
}

export interface ClassDiagramBuild {
    xml: string;
    width: number;
    height: number;
    layout: ClassLayout;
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

export interface ClassDiagramLines {
    /** `<diagram …> … </diagram>` lines (2-space base indent), ready to embed in a multi-page mxfile. */
    lines: string[];
    width: number;
    height: number;
    layout: ClassLayout;
}

function vertexCell(out: XmlLines, id: string, parent: string, value: string, style: string, x: number, y: number, w: number, h: number): void {
    out.push(`        <mxCell id="${escapeAttr(id)}" value="${escapeAttr(value)}" style="${escapeAttr(style)}" vertex="1" parent="${escapeAttr(parent)}">`);
    out.push(`          <mxGeometry x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}" as="geometry" />`);
    out.push("        </mxCell>");
}

function edgeCell(out: XmlLines, id: string, value: string, style: string, source: string, target: string, waypoints: Point[]): void {
    out.push(`        <mxCell id="${escapeAttr(id)}" value="${escapeAttr(value)}" style="${escapeAttr(style)}" edge="1" parent="1" source="${escapeAttr(source)}" target="${escapeAttr(target)}">`);
    if (waypoints.length === 0) {
        out.push('          <mxGeometry relative="1" as="geometry" />');
    } else {
        out.push('          <mxGeometry relative="1" as="geometry">');
        out.push('            <Array as="points">');
        for (const point of waypoints) {
            out.push(`              <mxPoint x="${num(point.x)}" y="${num(point.y)}" />`);
        }
        out.push("            </Array>");
        out.push("          </mxGeometry>");
    }
    out.push("        </mxCell>");
}

function relativeTo(abs: { x: number; y: number }, parentAbs: { x: number; y: number } | null): { x: number; y: number } {
    return parentAbs ? { x: abs.x - parentAbs.x, y: abs.y - parentAbs.y } : { x: abs.x, y: abs.y };
}

/**
 * v1.7 §14.8: fixed exit / entry ports for a manual-route edge. The fractions are the preview's
 * S / E points converted to 0..1 box fractions (clamped, at most 4 decimals, -0 written as 0).
 */
export function manualRoutePortStyle(geo: Pick<EdgeGeometry, "start" | "end">, fromBox: Box, toBox: Box): string {
    const frac = (value: number): string => {
        const clamped = Math.max(0, Math.min(1, value));
        const rounded = Math.round(clamped * 10000) / 10000;
        return String(Object.is(rounded, -0) ? 0 : rounded);
    };
    const exitX = frac((geo.start.x - fromBox.x) / fromBox.w);
    const exitY = frac((geo.start.y - fromBox.y) / fromBox.h);
    const entryX = frac((geo.end.x - toBox.x) / toBox.w);
    const entryY = frac((geo.end.y - toBox.y) / toBox.h);
    return `exitX=${exitX};exitY=${exitY};exitDx=0;exitDy=0;entryX=${entryX};entryY=${entryY};entryDx=0;entryDy=0;`;
}

/**
 * Builds the relation edge style string: straight → edgeStyle=none; automatic polyline →
 * orthogonal + fixed ports; v1.7 manual route (lane null) → edgeStyle=none + base + the S / E
 * port fractions + kind style (reuses EDGE_KIND_STYLE).
 */
export function relationEdgeStyle(relation: ClassRelation, layout: ClassLayout): string {
    const geo = layout.edges[relation.id];
    const kindStyle = EDGE_KIND_STYLE[relation.kind] ?? EDGE_KIND_STYLE.ASSOCIATION;
    if (!geo || geo.route === "straight") {
        return EDGE_STRAIGHT_PREFIX + EDGE_BASE_STYLE + kindStyle;
    }
    if (geo.lane === null) {
        const fromBox = layout.boxes[relation.fromId];
        const toBox = layout.boxes[relation.toId];
        const ports = fromBox && toBox ? manualRoutePortStyle(geo, fromBox, toBox) : "";
        return EDGE_STRAIGHT_PREFIX + EDGE_BASE_STYLE + ports + kindStyle;
    }
    const port = geo.lane === "between" ? EDGE_PORT_BETWEEN : EDGE_PORT_RIGHT;
    return EDGE_ORTHO_PREFIX + EDGE_BASE_STYLE + port + kindStyle;
}

/**
 * Builds the `<diagram …> … </diagram>` block of the class diagram page (v1.10 §20.8.1: shared by
 * the single-page exporter and the multi-page project exporter). Cell order is fixed (#15 §4.3,
 * v1.5 §11.6): root cells → packages (pre-order, each followed by its tab) → classifiers (each
 * followed by its children) → relations (each followed by its multiplicity vertices) → notes
 * (each label vertex immediately followed by its dashed link edge).
 */
export function buildClassDiagramLines(model: Model, options: ClassDiagramOptions = {}): ClassDiagramLines {
    const lang: ExportLang = options.lang ?? "zh";
    const labels = umlLabels(lang);
    const layout = computeClassLayout(model, lang);
    const out = new XmlLines();

    out.push(`  <diagram id="${UML_DIAGRAM_ID}" name="${escapeAttr(labels.diagramName)}">`);
    out.push(
        `    <mxGraphModel dx="1200" dy="800" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="${layout.width}" pageHeight="${layout.height}" math="0" shadow="0">`
    );
    out.push("      <root>");
    out.push('        <mxCell id="0" />');
    out.push('        <mxCell id="1" parent="0" />');

    // 1) Packages (pre-order; parent before child), each followed by its tab cell.
    const packageById = new Map(model.packages.map((pkg) => [pkg.id, pkg]));
    for (const pid of layout.pkgOrder) {
        const box = layout.pkgBoxes[pid];
        const pkg = packageById.get(pid);
        if (!box || !pkg) {
            continue;
        }
        const parentBox = pkg.parentId !== null && layout.pkgBoxes[pkg.parentId] ? layout.pkgBoxes[pkg.parentId] : null;
        const parentCell = pkg.parentId !== null && layout.pkgBoxes[pkg.parentId] ? `pkg-${pkg.parentId}` : "1";
        const pos = relativeTo(box, parentBox);
        vertexCell(out, `pkg-${pkg.id}`, parentCell, "", packageBoxStyle(), pos.x, pos.y, box.w, box.h);
        vertexCell(out, `pkg-tab-${pkg.id}`, `pkg-${pkg.id}`, escapeHtml(box.tabLabel), packageTabStyle(), 0, 0, box.tabW, CLASS_GEOM.PKG_TAB_H);
    }

    // 2) Classifiers in model order; each followed by its child cells
    //    (attribute rows → divider → method rows).
    for (const classifier of model.classifiers) {
        const box = layout.boxes[classifier.id];
        const metrics = layout.metrics[classifier.id];
        if (!box || !metrics) {
            continue;
        }
        const parentPkgBox = classifier.packageId !== null && layout.pkgBoxes[classifier.packageId] ? layout.pkgBoxes[classifier.packageId] : null;
        const parentCell = classifier.packageId !== null && layout.pkgBoxes[classifier.packageId] ? `pkg-${classifier.packageId}` : "1";
        const pos = relativeTo(box, parentPkgBox);
        const isInterface = classifier.kind === "interface";
        const style = isInterface ? interfaceBoxStyle() : classBoxStyle(classifier.abstract);
        const value = isInterface ? interfaceBoxValue(labels.interfaceKeyword, metrics.name) : escapeHtml(metrics.name);
        vertexCell(out, `node-${classifier.id}`, parentCell, value, style, pos.x, pos.y, box.w, box.h);
        writeClassifierChildren(out, classifier, metrics, box.w);
    }

    // 3) Relations in model order; each followed by rel-label (when labelled) → rel-mf → rel-mt.
    for (const relation of model.relations) {
        const geo = layout.edges[relation.id];
        if (!geo) {
            continue;
        }
        // v1.2: the edge cell value is always empty; labels are independent text vertices.
        edgeCell(out, `rel-${relation.id}`, "", relationEdgeStyle(relation, layout), `node-${relation.fromId}`, `node-${relation.toId}`, geo.waypoints);
        const labelBox = layout.labelBoxes[relation.id];
        if (labelBox) {
            const label = (relation.label ?? "").trim();
            vertexCell(out, `rel-label-${relation.id}`, "1", escapeHtml(label), RELATION_LABEL_STYLE, labelBox.x, labelBox.y, labelBox.w, labelBox.h);
        }
        const mult = layout.multBoxes[relation.id];
        const fromMult = (relation.fromMultiplicity ?? "").trim();
        if (fromMult !== "" && mult?.from) {
            const box = mult.from;
            vertexCell(out, `rel-mf-${relation.id}`, "1", escapeHtml(fromMult), MULTIPLICITY_STYLE, box.x, box.y, box.w, box.h);
        }
        const toMult = (relation.toMultiplicity ?? "").trim();
        if (toMult !== "" && mult?.to) {
            const box = mult.to;
            vertexCell(out, `rel-mt-${relation.id}`, "1", escapeHtml(toMult), MULTIPLICITY_STYLE, box.x, box.y, box.w, box.h);
        }
        // v0.2.0 §10.8: association-class dashed edge — free-endpoint edge (sourcePoint = relation
        // midpoint, targetPoint = point on the association class box), no value / source / target.
        const assoc = layout.assocEdges[relation.id];
        if (relation.associationClassId && assoc) {
            out.push(`        <mxCell id="${escapeAttr(`rel-assoc-${relation.id}`)}" style="${escapeAttr(ASSOC_EDGE_STYLE)}" edge="1" parent="1">`);
            out.push('          <mxGeometry relative="1" as="geometry">');
            out.push(`            <mxPoint x="${num(assoc.sx)}" y="${num(assoc.sy)}" as="sourcePoint" />`);
            out.push(`            <mxPoint x="${num(assoc.ex)}" y="${num(assoc.ey)}" as="targetPoint" />`);
            out.push("          </mxGeometry>");
            out.push("        </mxCell>");
        }
    }

    // 4) Notes (v1.5 §11.6): after every relation cell, in model.notes order — each note is a
    //    label vertex `note-{id}` immediately followed by its free-endpoint dashed link
    //    `note-link-{id}` (sourcePoint = S on the note box, targetPoint = E on the target).
    for (const note of model.notes ?? []) {
        const box = layout.noteBoxes[note.id];
        const lines = layout.noteLines[note.id];
        if (!box || !lines) {
            continue;
        }
        const value = lines.map((line) => escapeHtml(line)).join("<br>");
        vertexCell(out, `note-${note.id}`, "1", value, NOTE_STYLE, box.x, box.y, box.w, box.h);
        const link = layout.noteEdges[note.id];
        if (link) {
            out.push(`        <mxCell id="${escapeAttr(`note-link-${note.id}`)}" style="${escapeAttr(NOTE_LINK_STYLE)}" edge="1" parent="1">`);
            out.push('          <mxGeometry relative="1" as="geometry">');
            out.push(`            <mxPoint x="${num(link.sx)}" y="${num(link.sy)}" as="sourcePoint" />`);
            out.push(`            <mxPoint x="${num(link.ex)}" y="${num(link.ey)}" as="targetPoint" />`);
            out.push("          </mxGeometry>");
            out.push("        </mxCell>");
        }
    }

    out.push("      </root>");
    out.push("    </mxGraphModel>");
    out.push("  </diagram>");
    const joined = out.join();
    return { lines: joined.split("\n"), width: layout.width, height: layout.height, layout };
}

/**
 * Generates the complete uncompressed .drawio XML for a model (single class page). Byte-identical
 * to 0.6.0 (v1.10 §20.8.1: pure class output unchanged).
 */
export function buildClassDiagramXml(model: Model, options: ClassDiagramOptions = {}): ClassDiagramBuild {
    const modified = options.modified ?? new Date().toISOString();
    const built = buildClassDiagramLines(model, options);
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

function writeClassifierChildren(
    out: XmlLines,
    classifier: Classifier,
    metrics: ClassLayout["metrics"][string],
    boxW: number
): void {
    const stroke = classifier.kind === "interface" ? IFACE_STROKE : CLASS_STROKE;
    const parent = `node-${classifier.id}`;
    // Attribute rows (including blank lines kept from inline Enter).
    classifier.attributes.forEach((line, index) => {
        const parsed = metrics.attrs[index];
        const style = memberRowStyle(memberFontStyleCode(parsed));
        vertexCell(out, `node-${classifier.id}-a-${line.id}`, parent, escapeHtml(parsed.display), style, 0, metrics.headerH + index * CLASS_GEOM.ROW_H, boxW, CLASS_GEOM.ROW_H);
    });
    // Divider between the attribute area and the method area.
    vertexCell(out, `node-${classifier.id}-div`, parent, "", dividerStyle(stroke), 0, metrics.headerH + metrics.attrH, boxW, 1.1);
    // Method rows.
    classifier.methods.forEach((line, index) => {
        const parsed = metrics.meths[index];
        const style = memberRowStyle(memberFontStyleCode(parsed));
        vertexCell(
            out,
            `node-${classifier.id}-m-${line.id}`,
            parent,
            escapeHtml(parsed.display),
            style,
            0,
            metrics.headerH + metrics.attrH + index * CLASS_GEOM.ROW_H,
            boxW,
            CLASS_GEOM.ROW_H
        );
    });
}
