import type { Model } from "@/model/ddd/types";
import { layoutContextMap, type MapLayout, type MapNodeLayout } from "./layout";
import type { DrawioLabels } from "./labels";
import {
    PALETTE,
    PATTERN_ORDER,
    TYPE_STYLE,
    contextNodeStyle,
    legendBoxStyle,
    legendNoteStyle,
    legendTextStyle,
    relationshipEdgeStyle
} from "./styles";
import {
    edge,
    escapeHtml,
    legendEdge,
    num,
    vertex,
    type DiagramCell,
    type DiagramSpec
} from "./xml";

export const CONTEXT_MAP_PAGE_ID = "context-map";

/** HTML value of a context node: type capsule → name → optional code. */
export function contextNodeValue(node: MapNodeLayout, labels: DrawioLabels): string {
    const context = node.context;
    const type = TYPE_STYLE[context.type] ?? TYPE_STYLE.GENERIC;
    const typeLabel = escapeHtml(labels.typeLabel(context.type));
    const code = (context.code ?? "").trim();
    const codeLine =
        code !== "" ? `<br><span style="font-size:11px;color:${PALETTE.secondary}">${escapeHtml(code)}</span>` : "";
    return (
        `<div style="line-height:1.35">` +
        `<span style="display:inline-block;padding:1px 8px;border-radius:8px;background:${type.stroke};color:#ffffff;font-size:10px;font-weight:600">${typeLabel}</span>` +
        `<br><b style="font-size:${num(node.fontSize)}px">${escapeHtml(context.name)}</b>` +
        `${codeLine}</div>`
    );
}

export function buildContextMapPage(
    model: Pick<Model, "contexts" | "relationships">,
    options: { includeLegend: boolean; labels: DrawioLabels; layout?: MapLayout }
): DiagramSpec {
    const { labels } = options;
    const layout = options.layout ?? layoutContextMap(model, { includeLegend: options.includeLegend });
    const cells: DiagramCell[] = [];
    const nodeById = new Map(layout.nodes.map((node) => [node.context.id, node]));

    for (const node of layout.nodes) {
        cells.push(
            vertex(
                `ctx-${node.context.id}`,
                "1",
                contextNodeValue(node, labels),
                contextNodeStyle(node.context.type),
                node.x,
                node.y,
                node.w,
                node.h
            )
        );
    }

    for (const { relationship, pattern } of layout.edges) {
        if (!nodeById.has(relationship.fromContextId) || !nodeById.has(relationship.toContextId)) {
            continue;
        }
        const patternLabel = escapeHtml(labels.patternLabel(pattern));
        const note = (relationship.label ?? "").trim();
        const value =
            note !== ""
                ? `${patternLabel}<br><span style="font-size:10px;color:${PALETTE.secondary}">${escapeHtml(note)}</span>`
                : patternLabel;
        cells.push(
            edge(
                `rel-${relationship.id}`,
                "1",
                value,
                relationshipEdgeStyle(pattern),
                `ctx-${relationship.fromContextId}`,
                `ctx-${relationship.toContextId}`
            )
        );
    }

    if (layout.legend) {
        const { x, y, w, h } = layout.legend;
        cells.push(vertex("legend-box", "1", escapeHtml(labels.legendTitle), legendBoxStyle(), x, y, w, h));
        const colW = (w - 24) / 2;
        PATTERN_ORDER.forEach((pattern, index) => {
            const column = index < 4 ? 0 : 1;
            const row = index % 4;
            const sx = x + 12 + column * colW;
            const ly = y + 42 + row * 22;
            cells.push(
                legendEdge(
                    `leg-line-${pattern}`,
                    "",
                    relationshipEdgeStyle(pattern),
                    { x: sx, y: ly },
                    { x: sx + 46, y: ly }
                )
            );
            cells.push(
                vertex(
                    `leg-text-${pattern}`,
                    "1",
                    escapeHtml(labels.patternLabel(pattern)),
                    legendTextStyle(),
                    sx + 54,
                    ly - 10,
                    150,
                    20
                )
            );
        });
        cells.push(
            vertex(
                "leg-note",
                "1",
                escapeHtml(labels.legendNote),
                legendNoteStyle(),
                x + 12,
                y + h - 24,
                w - 24,
                18
            )
        );
    }

    return {
        id: CONTEXT_MAP_PAGE_ID,
        name: labels.pageContextMap,
        width: layout.pageW,
        height: layout.pageH,
        cells
    };
}
