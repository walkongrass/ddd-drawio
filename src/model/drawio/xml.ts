/**
 * Hand-written uncompressed mxGraph XML builder (technical plan v1.5 §4.1/§4.4).
 *
 * Two-layer escaping:
 *   1. user text is HTML-escaped (plus invalid XML control characters removed)
 *      before being embedded in html=1 cell values;
 *   2. the whole value attribute is XML-attribute-escaped when serialized.
 */

export const MXFILE_HOST = "app.diagrams.net";
export const MXFILE_AGENT = "siyuan-ddd-drawio";
export const MXFILE_VERSION = "24.7.17";

const HTML_ESCAPES: Record<string, string> = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
};

const HTML_ESCAPE_RE = /[&<>"']/g;
// XML 1.0 forbids 0x00-0x08, 0x0B, 0x0C, 0x0E-0x1F (0x09 tab and 0x0A/0x0D newlines stay).
// eslint-disable-next-line no-control-regex
const INVALID_CONTROL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g;

/** Layer 1: HTML-escape user text and drop XML-invalid control characters. */
export function escapeHtml(value: unknown): string {
    return String(value ?? "")
        .replace(/\r\n?/g, "\n")
        .replace(INVALID_CONTROL_RE, "")
        .replace(HTML_ESCAPE_RE, (char) => HTML_ESCAPES[char]);
}

/** Layer 2: XML attribute escaping (ids, styles, geometry and HTML values). */
export function escapeAttr(value: unknown): string {
    return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;")
        .replace(/\n/g, "&#xa;")
        .replace(/\r/g, "");
}

/** Formats a coordinate: integers stay bare, otherwise one decimal. */
export function num(value: number): string {
    const rounded = Math.round(value * 10) / 10;
    const safe = Object.is(rounded, -0) ? 0 : rounded;
    return Number.isInteger(safe) ? String(safe) : safe.toFixed(1);
}

export interface VertexCell {
    kind: "vertex";
    id: string;
    value: string;
    style: string;
    parent: string;
    x: number;
    y: number;
    w: number;
    h: number;
}

export interface EdgeCell {
    kind: "edge";
    id: string;
    value: string;
    style: string;
    parent: string;
    /** Connected edges reference existing vertex cells. */
    source?: string;
    target?: string;
    /** Legend sample lines use explicit source/target points instead. */
    sourcePoint?: { x: number; y: number };
    targetPoint?: { x: number; y: number };
}

export type DiagramCell = VertexCell | EdgeCell;

export function vertex(
    id: string,
    parent: string,
    value: string,
    style: string,
    x: number,
    y: number,
    w: number,
    h: number
): VertexCell {
    return { kind: "vertex", id, value, style, parent, x, y, w, h };
}

export function edge(
    id: string,
    parent: string,
    value: string,
    style: string,
    source: string,
    target: string
): EdgeCell {
    return { kind: "edge", id, value, style, parent, source, target };
}

export function legendEdge(
    id: string,
    value: string,
    style: string,
    sourcePoint: { x: number; y: number },
    targetPoint: { x: number; y: number }
): EdgeCell {
    return {
        kind: "edge",
        id,
        value,
        style,
        parent: "1",
        sourcePoint,
        targetPoint
    };
}

function cellXml(cell: DiagramCell): string[] {
    const lines: string[] = [];
    const id = escapeAttr(cell.id);
    const value = escapeAttr(cell.value);
    const style = escapeAttr(cell.style);
    if (cell.kind === "vertex") {
        lines.push(
            `        <mxCell id="${id}" value="${value}" style="${style}" vertex="1" parent="${escapeAttr(cell.parent)}">`
        );
        lines.push(
            `          <mxGeometry x="${num(cell.x)}" y="${num(cell.y)}" width="${num(cell.w)}" height="${num(cell.h)}" as="geometry" />`
        );
        lines.push("        </mxCell>");
        return lines;
    }
    if (cell.source !== undefined && cell.target !== undefined) {
        lines.push(
            `        <mxCell id="${id}" value="${value}" style="${style}" edge="1" parent="${escapeAttr(cell.parent)}" source="${escapeAttr(cell.source)}" target="${escapeAttr(cell.target)}">`
        );
        lines.push('          <mxGeometry relative="1" as="geometry" />');
        lines.push("        </mxCell>");
        return lines;
    }
    const start = cell.sourcePoint ?? { x: 0, y: 0 };
    const end = cell.targetPoint ?? { x: 0, y: 0 };
    lines.push(
        `        <mxCell id="${id}" value="${value}" style="${style}" edge="1" parent="${escapeAttr(cell.parent)}">`
    );
    lines.push('          <mxGeometry relative="1" as="geometry">');
    lines.push(`            <mxPoint x="${num(start.x)}" y="${num(start.y)}" as="sourcePoint" />`);
    lines.push(`            <mxPoint x="${num(end.x)}" y="${num(end.y)}" as="targetPoint" />`);
    lines.push("          </mxGeometry>");
    lines.push("        </mxCell>");
    return lines;
}

export interface DiagramSpec {
    id: string;
    name: string;
    width: number;
    height: number;
    cells: DiagramCell[];
}

function diagramXml(diagram: DiagramSpec): string[] {
    const lines: string[] = [];
    lines.push(`  <diagram id="${escapeAttr(diagram.id)}" name="${escapeAttr(diagram.name)}">`);
    lines.push(
        `    <mxGraphModel dx="1200" dy="800" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="${Math.round(diagram.width)}" pageHeight="${Math.round(diagram.height)}" math="0" shadow="0">`
    );
    lines.push("      <root>");
    lines.push('        <mxCell id="0" />');
    lines.push('        <mxCell id="1" parent="0" />');
    for (const cell of diagram.cells) {
        lines.push(...cellXml(cell));
    }
    lines.push("      </root>");
    lines.push("    </mxGraphModel>");
    lines.push("  </diagram>");
    return lines;
}

export interface MxfileSpec {
    modified: string;
    diagrams: DiagramSpec[];
}

/** Serializes one or more pages into a deterministic uncompressed .drawio file. */
export function buildMxfile(spec: MxfileSpec): string {
    const lines: string[] = [];
    lines.push(
        `<mxfile host="${MXFILE_HOST}" modified="${escapeAttr(spec.modified)}" agent="${MXFILE_AGENT}" version="${MXFILE_VERSION}" type="device">`
    );
    for (const diagram of spec.diagrams) {
        lines.push(...diagramXml(diagram));
    }
    lines.push("</mxfile>");
    lines.push("");
    return lines.join("\n");
}
