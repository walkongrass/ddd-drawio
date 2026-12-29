/**
 * Uncompressed mxGraph XML for a sequence diagram page (product spec v1.17 §25.5, 0.12.0),
 * following `useCaseDiagram.ts` / `classDiagram.ts`: same mxfile host / agent / version, same
 * two-space indentation, same two-layer escaping (`escapeHtml` into html=1 values, then
 * `escapeAttr` on serialization; `<br>` joins note lines).
 *
 * Cell order is fixed (AC-442): root cells → participant header boxes (`seq-participant-{id}`)
 * → lifelines (`seq-lifeline-{id}`, explicit sourcePoint / targetPoint) → activations
 * (`seq-act-{openerMsgId}`) → messages (`seq-msg-{id}`) each immediately followed by its label
 * plate (`seq-msg-label-{id}`) → notes (`seq-note-{id}`). Every edge uses explicit points
 * (no source / target refs) so draw.io never re-anchors them; geometry = `computeSequenceLayout`.
 */

import { seqDiagramExportName, seqMessageLabelText, seqParticipantDisplayName } from "@/model/uml/sequence";
import type { Model, SeqMessageKind, SequenceDiagram } from "@/model/uml/types";
import { UML_MXFILE_AGENT, UML_MXFILE_HOST, UML_MXFILE_VERSION, NOTE_STYLE } from "./classDiagram";
import { computeSequenceLayout, type SequenceLayout } from "./sequenceLayout";
import type { ExportLang } from "./umlLabels";
import { escapeAttr, escapeHtml } from "./xml";

/** `<diagram id="sequence-diagram-{sd.id}">` prefix. */
export const SEQ_DIAGRAM_ID_PREFIX = "sequence-diagram-";

// ---- Style strings (frozen by the sequence golden; spec §25.5) ----

export const SEQ_PARTICIPANT_STYLE =
    "rounded=1;arcSize=22;whiteSpace=wrap;html=1;fillColor=#dae8fc;strokeColor=#6c8ebf;strokeWidth=1.5;fontSize=12;fontColor=#1f2328;align=center;verticalAlign=middle;";

export const SEQ_LIFELINE_STYLE =
    "edgeStyle=none;rounded=0;html=1;startArrow=none;endArrow=none;dashed=1;dashPattern=6 4;strokeColor=#6c8ebf;strokeWidth=1.2;";

export const SEQ_ACTIVATION_STYLE =
    "rounded=0;whiteSpace=wrap;html=1;fillColor=#ffffff;strokeColor=#6c8ebf;strokeWidth=1;";

export const SEQ_EDGE_BASE_STYLE = "edgeStyle=none;rounded=0;html=1;strokeColor=#475569;strokeWidth=1.5;";

export const SEQ_EDGE_KIND_STYLE: Record<SeqMessageKind, string> = {
    sync: "startArrow=none;endArrow=block;endFill=1;endSize=8;",
    async: "startArrow=none;endArrow=open;endFill=0;endSize=10;",
    reply: "startArrow=none;endArrow=open;endFill=0;endSize=10;dashed=1;dashPattern=6 4;"
};

export const SEQ_MSG_LABEL_STYLE =
    "text;html=1;align=center;verticalAlign=middle;fontSize=11;fontStyle=1;fontColor=#334155;strokeColor=none;fillColor=none;";

/** Notes reuse the class diagram note style (purple sticky note). */
export const SEQ_NOTE_STYLE = NOTE_STYLE;

export interface SequenceDiagramOptions {
    lang?: ExportLang;
    /** ISO-8601 UTC timestamp injected into mxfile@modified (tests pass a fixed value). */
    modified?: string;
}

export interface SequenceDiagramLines {
    /** `<diagram …> … </diagram>` lines (2-space base indent), ready to embed in a multi-page mxfile. */
    lines: string[];
    width: number;
    height: number;
    layout: SequenceLayout;
    /** Export page name (`sd.name` or the language-dependent placeholder). */
    name: string;
}

export interface SequenceDiagramBuild {
    xml: string;
    width: number;
    height: number;
    layout: SequenceLayout;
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

function vertexCell(out: XmlLines, id: string, value: string, style: string, x: number, y: number, w: number, h: number): void {
    out.push(`        <mxCell id="${escapeAttr(id)}" value="${escapeAttr(value)}" style="${escapeAttr(style)}" vertex="1" parent="1">`);
    out.push(`          <mxGeometry x="${numCell(x)}" y="${numCell(y)}" width="${numCell(w)}" height="${numCell(h)}" as="geometry" />`);
    out.push("        </mxCell>");
}

/** Formats a coordinate: integers stay bare, otherwise up to one decimal. */
function numCell(value: number): string {
    const rounded = Math.round(value * 10) / 10;
    const safe = Object.is(rounded, -0) ? 0 : rounded;
    return Number.isInteger(safe) ? String(safe) : safe.toFixed(1);
}

interface ExplicitPoint {
    x: number;
    y: number;
}

/** Edge with explicit sourcePoint / targetPoint and optional waypoints (never source / target refs). */
function explicitEdgeCell(out: XmlLines, id: string, style: string, points: ExplicitPoint[], waypoints: ExplicitPoint[] = []): void {
    out.push(`        <mxCell id="${escapeAttr(id)}" value="" style="${escapeAttr(style)}" edge="1" parent="1">`);
    if (waypoints.length === 0) {
        out.push('          <mxGeometry relative="1" as="geometry">');
        out.push(`            <mxPoint x="${numCell(points[0].x)}" y="${numCell(points[0].y)}" as="sourcePoint" />`);
        out.push(`            <mxPoint x="${numCell(points[points.length - 1].x)}" y="${numCell(points[points.length - 1].y)}" as="targetPoint" />`);
        out.push("          </mxGeometry>");
    } else {
        out.push('          <mxGeometry relative="1" as="geometry">');
        out.push(`            <mxPoint x="${numCell(points[0].x)}" y="${numCell(points[0].y)}" as="sourcePoint" />`);
        out.push(`            <mxPoint x="${numCell(points[points.length - 1].x)}" y="${numCell(points[points.length - 1].y)}" as="targetPoint" />`);
        out.push('            <Array as="points">');
        for (const point of waypoints) {
            out.push(`              <mxPoint x="${numCell(point.x)}" y="${numCell(point.y)}" />`);
        }
        out.push("            </Array>");
        out.push("          </mxGeometry>");
    }
    out.push("        </mxCell>");
}

/**
 * Builds the `<diagram …> … </diagram>` block of one sequence diagram page. Geometry comes from
 * `computeSequenceLayout` — the same result the preview SVG renders (preview = export).
 */
export function buildSequenceDiagramLines(
    diagram: SequenceDiagram,
    model: Pick<Model, "classifiers" | "useCase"> | null | undefined,
    options: SequenceDiagramOptions = {}
): SequenceDiagramLines {
    const lang: ExportLang = options.lang ?? "zh";
    const name = seqDiagramExportName(diagram, lang);
    const layout = computeSequenceLayout(diagram, model);
    const out = new XmlLines();

    out.push(`  <diagram id="${escapeAttr(SEQ_DIAGRAM_ID_PREFIX + diagram.id)}" name="${escapeAttr(name)}">`);
    out.push(
        `    <mxGraphModel dx="1200" dy="800" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="${layout.width}" pageHeight="${layout.height}" math="0" shadow="0">`
    );
    out.push("      <root>");
    out.push('        <mxCell id="0" />');
    out.push('        <mxCell id="1" parent="0" />');

    // 1) Participant header boxes (participants array order).
    for (const participant of diagram.participants) {
        const box = layout.headerBoxes[participant.id];
        if (!box) {
            continue;
        }
        vertexCell(out, `seq-participant-${participant.id}`, escapeHtml(seqParticipantDisplayName(model, participant)), SEQ_PARTICIPANT_STYLE, box.x, box.y, box.w, box.h);
    }

    // 2) Lifelines: explicit points (center, headerBottom) → (center, bottom).
    for (const participant of diagram.participants) {
        const box = layout.headerBoxes[participant.id];
        if (!box) {
            continue;
        }
        explicitEdgeCell(out, `seq-lifeline-${participant.id}`, SEQ_LIFELINE_STYLE, [
            { x: box.cx, y: layout.headerBottom },
            { x: box.cx, y: layout.lifelineEnd[participant.id] ?? layout.lifelineBottom }
        ]);
    }

    // 3) Activations (derived, in derivation order).
    for (const act of layout.activations) {
        vertexCell(out, act.id, "", SEQ_ACTIVATION_STYLE, act.x, act.y, act.w, act.h);
    }

    // 4) Messages, each immediately followed by its label plate.
    for (const message of diagram.messages) {
        const geo = layout.messageGeo[message.id];
        if (!geo) {
            continue;
        }
        const style = SEQ_EDGE_BASE_STYLE + (SEQ_EDGE_KIND_STYLE[message.kind] ?? SEQ_EDGE_KIND_STYLE.sync);
        const selfCall = message.fromId === message.toId;
        explicitEdgeCell(out, `seq-msg-${message.id}`, style, geo.pts, selfCall ? geo.pts.slice(1, 3) : []);
        const label = geo.label;
        vertexCell(
            out,
            `seq-msg-label-${message.id}`,
            escapeHtml(seqMessageLabelText(message)),
            SEQ_MSG_LABEL_STYLE,
            label.x,
            label.y,
            label.w,
            label.h
        );
    }

    // 5) Notes: wrapped lines joined with <br>.
    for (const note of diagram.notes ?? []) {
        const geo = layout.noteGeo[note.id];
        if (!geo) {
            continue;
        }
        const value = geo.lines.map((line) => escapeHtml(line)).join("<br>");
        vertexCell(out, `seq-note-${note.id}`, value, SEQ_NOTE_STYLE, geo.x, geo.y, geo.w, geo.h);
    }

    out.push("      </root>");
    out.push("    </mxGraphModel>");
    out.push("  </diagram>");
    return { lines: out.join().split("\n"), width: layout.width, height: layout.height, layout, name };
}

/** Complete single-page .drawio XML for one sequence diagram (used by the golden fixture and tests). */
export function buildSequenceDiagramXml(
    diagram: SequenceDiagram,
    model: Pick<Model, "classifiers" | "useCase"> | null | undefined,
    options: SequenceDiagramOptions = {}
): SequenceDiagramBuild {
    const modified = options.modified ?? new Date().toISOString();
    const built = buildSequenceDiagramLines(diagram, model, options);
    const out = new XmlLines();
    out.push('<?xml version="1.0" encoding="UTF-8"?>');
    out.push(
        `<mxfile host="${UML_MXFILE_HOST}" modified="${escapeAttr(modified)}" agent="${UML_MXFILE_AGENT}" version="${UML_MXFILE_VERSION}" type="device">`
    );
    for (const line of built.lines) {
        out.push(line);
    }
    out.push("</mxfile>");
    return { xml: `${out.join()}\n`, width: built.width, height: built.height, layout: built.layout, name: built.name };
}
