import type { ContextRelationship, Model } from "@/model/ddd/types";
import {
    DOMAIN_LAYOUT,
    layoutContextMap,
    layoutDomainModel,
    type CardLayout,
    type DomainBandLayout,
    type RefEdgeLayout
} from "./layout";
import type { DrawioLabels } from "./labels";
import { estTextWidth, wrapLines, wrapMaxLines } from "./textMetrics";
import { PALETTE, PATTERN_ORDER, PATTERN_STYLE, TYPE_STYLE, type TypeStyle } from "./styles";
import { escapeHtml } from "./xml";

/**
 * Pure SVG preview renderers. The preview reuses the exact layout functions
 * and style tokens of the .drawio export (technical plan v1.5 §2.4 B / product
 * plan v4 §2.7): page 1 draws `layoutContextMap`, the domain view draws one
 * context band from `layoutDomainModel`. Interactivity (selection highlight,
 * hover "+" handle, drag target highlight) is expressed through classes and
 * `data-node="<type>:<id>"` attributes that PreviewSvg.svelte handles.
 */

export const PREVIEW_FONT = "Microsoft YaHei, PingFang SC, Segoe UI, system-ui, sans-serif";
export const PREVIEW_LINK_BLUE = "#3575f0";
export const PREVIEW_LINK_RED = "#c0392b";

const CAPSULE_PADDING = 12;
const EMPTY_BAND_W = 332;
const EMPTY_BAND_H = DOMAIN_LAYOUT.HDR + 46;

export interface PreviewNodeBox {
    /** data-node key, e.g. "ctx:ctx-order", "agg:agg-order", "ev:ev-1", "svc:svc-1". */
    key: string;
    type: "ctx" | "agg" | "svc" | "ev";
    id: string;
    x: number;
    y: number;
    w: number;
    h: number;
}

export interface PreviewViewBox {
    x: number;
    y: number;
    width: number;
    height: number;
}

export interface PreviewSvg {
    svg: string;
    width: number;
    height: number;
    viewBox: PreviewViewBox;
    nodes: PreviewNodeBox[];
}

export interface PreviewStrings {
    unnamedContext: string;
    emptyDomainHint: string;
}

const DEFAULT_STRINGS: PreviewStrings = {
    unnamedContext: "未命名上下文",
    emptyDomainHint: "还没有聚合 —— 在左侧「聚合」中新建"
};

export interface PreviewRenderOptions {
    labels: DrawioLabels;
    includeLegend?: boolean;
    /** data-node key of the selected item (node gets `.is-selected`). */
    selectedKey?: string | null;
    /** data-node key of the node under the drag cursor. */
    highlightKey?: string | null;
    /** true → `.lnk-ok` (blue), false → `.lnk-bad` (red). */
    highlightOk?: boolean;
    strings?: Partial<PreviewStrings>;
}

// ---- Low-level SVG string helpers ----

function f(value: number): string {
    const rounded = Math.round(value * 10) / 10;
    return Object.is(rounded, -0) ? "0" : String(rounded);
}

function esc(value: unknown): string {
    return escapeHtml(value);
}

function capsuleWidth(label: string): number {
    return estTextWidth(label, 9.5) + CAPSULE_PADDING;
}

function nodeClass(
    key: string,
    selectedKey: string | null | undefined,
    highlightKey: string | null | undefined,
    highlightOk: boolean | undefined
): string {
    let cls = "lnk-node";
    if (selectedKey && selectedKey === key) {
        cls += " is-selected";
    }
    if (highlightKey && highlightKey === key) {
        cls += highlightOk ? " lnk-ok" : " lnk-bad";
    }
    return cls;
}

function arrowPoly(x: number, y: number, angle: number, color: string, size = 8): string {
    const a1 = angle + Math.PI - 0.4;
    const a2 = angle + Math.PI + 0.4;
    const p1x = x + Math.cos(a1) * size * 1.15;
    const p1y = y + Math.sin(a1) * size * 1.15;
    const p2x = x + Math.cos(a2) * size * 1.15;
    const p2y = y + Math.sin(a2) * size * 1.15;
    return `<polygon points="${f(x)},${f(y)} ${f(p1x)},${f(p1y)} ${f(p2x)},${f(p2y)}" fill="${color}"/>`;
}

interface EdgeLineOptions {
    color: string;
    width: number;
    dash?: string | null;
    startArrow?: boolean;
    endArrow?: boolean;
    arrowSize?: number;
}

function edgeLine(x1: number, y1: number, x2: number, y2: number, options: EdgeLineOptions): string {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const angle = Math.atan2(dy, dx);
    const trim = 4;
    let sx = x1;
    let sy = y1;
    let ex = x2;
    let ey = y2;
    if (options.endArrow) {
        ex -= Math.cos(angle) * trim;
        ey -= Math.sin(angle) * trim;
    }
    if (options.startArrow) {
        sx += Math.cos(angle) * trim;
        sy += Math.sin(angle) * trim;
    }
    let svg = `<line x1="${f(sx)}" y1="${f(sy)}" x2="${f(ex)}" y2="${f(ey)}" stroke="${options.color}" stroke-width="${options.width}"${options.dash ? ` stroke-dasharray="${options.dash}"` : ""} stroke-linecap="round"/>`;
    if (options.endArrow) {
        svg += arrowPoly(x2, y2, angle, options.color, options.arrowSize ?? 8);
    }
    if (options.startArrow) {
        svg += arrowPoly(x1, y1, angle + Math.PI, options.color, options.arrowSize ?? 8);
    }
    return svg;
}

interface LabelPillOptions {
    fontSize?: number;
    color?: string;
    strokeColor?: string;
}

/** White rounded label pill with one bold line and an optional smaller second line. */
function labelPill(cx: number, cy: number, main: string, sub: string | null, options: LabelPillOptions = {}): string {
    const fontSize = options.fontSize ?? 11;
    const subFontSize = 10;
    const w1 = estTextWidth(main, fontSize);
    const w2 = sub ? estTextWidth(sub, subFontSize) : 0;
    const width = Math.max(w1, w2) + 14;
    const height = sub ? 32 : 19;
    const x = cx - width / 2;
    const y = cy - height / 2;
    const stroke = options.strokeColor ?? "#d5dbe2";
    const color = options.color ?? PALETTE.ink;
    let svg = `<rect x="${f(x)}" y="${f(y)}" width="${f(width)}" height="${height}" rx="${sub ? 7 : 9.5}" fill="#ffffff" fill-opacity="0.97" stroke="${stroke}" stroke-width="0.8"/>`;
    if (sub) {
        svg += `<text x="${f(cx)}" y="${f(cy - 2.5)}" text-anchor="middle" font-size="${fontSize}" font-weight="600" fill="${color}">${esc(main)}</text>`;
        svg += `<text x="${f(cx)}" y="${f(cy + 11)}" text-anchor="middle" font-size="${subFontSize}" font-weight="400" fill="${PALETTE.secondary}">${esc(sub)}</text>`;
    } else {
        svg += `<text x="${f(cx)}" y="${f(cy + 3.8)}" text-anchor="middle" font-size="${fontSize}" font-weight="600" fill="${color}">${esc(main)}</text>`;
    }
    return svg;
}

/** Stack of pill labels (one per line, e.g. merged aggregate references) centred on (cx, cy). */
function labelPillStack(cx: number, cy: number, lines: string[], options: LabelPillOptions = {}): string {
    if (lines.length === 0) {
        return "";
    }
    const fontSize = options.fontSize ?? 10.5;
    const color = options.color ?? PALETTE.ink;
    const stroke = options.strokeColor ?? "#d5dbe2";
    const pillH = 19;
    const gap = 3;
    const total = lines.length * pillH + (lines.length - 1) * gap;
    let top = cy - total / 2;
    let svg = "";
    for (const line of lines) {
        const width = estTextWidth(line, fontSize) + 14;
        const pillCy = top + pillH / 2;
        svg += `<rect x="${f(cx - width / 2)}" y="${f(top)}" width="${f(width)}" height="${pillH}" rx="9.5" fill="#ffffff" fill-opacity="0.97" stroke="${stroke}" stroke-width="0.8"/>`;
        svg += `<text x="${f(cx)}" y="${f(pillCy + 3.8)}" text-anchor="middle" font-size="${fontSize}" font-weight="600" fill="${color}">${esc(line)}</text>`;
        top += pillH + gap;
    }
    return svg;
}

/** Point where the ray from rect centre towards (tx, ty) leaves the rect (w × h). */
function clipToRect(cx: number, cy: number, w: number, h: number, tx: number, ty: number): [number, number] {
    const dx = tx - cx;
    const dy = ty - cy;
    if (dx === 0 && dy === 0) {
        return [cx, cy];
    }
    const sx = dx !== 0 ? w / 2 / Math.abs(dx) : Infinity;
    const sy = dy !== 0 ? h / 2 / Math.abs(dy) : Infinity;
    const t = Math.min(sx, sy);
    return [cx + dx * t, cy + dy * t];
}

function linkDot(cx: number, cy: number): string {
    return (
        `<g class="lnk-dot" transform="translate(${f(cx)},${f(cy)})" aria-hidden="true">` +
        `<circle r="7" fill="#ffffff" stroke="${PREVIEW_LINK_BLUE}" stroke-width="1.6"/>` +
        `<path d="M-3.6 0H3.6M0 -3.6V3.6" stroke="${PREVIEW_LINK_BLUE}" stroke-width="1.6" stroke-linecap="round" fill="none"/>` +
        `</g>`
    );
}

function wrapSvg(viewBox: PreviewViewBox, body: string, ariaLabel: string): string {
    return (
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${f(viewBox.x)} ${f(viewBox.y)} ${f(viewBox.width)} ${f(viewBox.height)}" ` +
        `width="${f(viewBox.width)}" height="${f(viewBox.height)}" preserveAspectRatio="xMidYMid meet" role="img" ` +
        `aria-label="${esc(ariaLabel)}" font-family="${PREVIEW_FONT}">${body}</svg>`
    );
}

// ============================================================================
// Page 1 · context map preview
// ============================================================================

/**
 * Relationships the preview may draw: both ends exist, no self link, and only
 * the first relationship per (undirected) context pair. Duplicates stay in the
 * model (the form flags them red) but are skipped in the drawing, matching
 * product plan v4 §2.8.
 */
export function mapPreviewRelationships(
    model: Pick<Model, "contexts" | "relationships">
): ContextRelationship[] {
    const contextIds = new Set(model.contexts.map((context) => context.id));
    const seen = new Set<string>();
    const result: ContextRelationship[] = [];
    for (const relationship of model.relationships) {
        if (!contextIds.has(relationship.fromContextId) || !contextIds.has(relationship.toContextId)) {
            continue;
        }
        if (relationship.fromContextId === relationship.toContextId) {
            continue;
        }
        const a = relationship.fromContextId;
        const b = relationship.toContextId;
        const key = a <= b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
        if (seen.has(key)) {
            continue;
        }
        seen.add(key);
        result.push(relationship);
    }
    return result;
}

function legendBoxSvg(legend: { x: number; y: number; w: number; h: number }, labels: DrawioLabels): string {
    const { x, y, w, h } = legend;
    let svg = `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="8" fill="#ffffff" stroke="${PALETTE.legendBorder}" stroke-width="1"/>`;
    svg += `<text x="${f(x + 12)}" y="${f(y + 20)}" font-size="12" font-weight="700" fill="${PALETTE.ink}">${esc(labels.legendTitle)}</text>`;
    const colWidth = (w - 24) / 2;
    PATTERN_ORDER.forEach((pattern, index) => {
        const style = PATTERN_STYLE[pattern];
        const column = index < 4 ? 0 : 1;
        const row = index % 4;
        const sx = x + 12 + column * colWidth;
        const ly = y + 42 + row * 22;
        svg += edgeLine(sx, ly, sx + 46, ly, {
            color: style.color,
            width: style.width,
            dash: style.dashed ? "5 4" : null,
            startArrow: style.startArrow,
            endArrow: style.endArrow,
            arrowSize: 6
        });
        svg += `<text x="${f(sx + 54)}" y="${f(ly + 3.8)}" font-size="11" font-weight="500" fill="${PALETTE.ink}">${esc(labels.patternLabel(pattern))}</text>`;
    });
    const noteLines = wrapLines(labels.legendNote, w - 24, 10.5);
    noteLines.forEach((line, index) => {
        const baseline = y + h - 10 - (noteLines.length - 1 - index) * 13;
        svg += `<text x="${f(x + 12)}" y="${f(baseline)}" font-size="10.5" fill="${PALETTE.secondary}">${esc(line)}</text>`;
    });
    return svg;
}

/**
 * Live preview of page 1 (context map). Uses `layoutContextMap` with the same
 * legend option as the export, so node positions, page size and legend size
 * match the exported page 1 exactly.
 */
export function renderContextMapPreview(
    model: Pick<Model, "contexts" | "relationships">,
    options: PreviewRenderOptions
): PreviewSvg {
    const { labels } = options;
    const includeLegend = options.includeLegend ?? true;
    const strings: PreviewStrings = { ...DEFAULT_STRINGS, ...options.strings };
    const relationships = mapPreviewRelationships(model);
    const layout = layoutContextMap({ contexts: model.contexts ?? [], relationships }, { includeLegend });

    const nodeByContext = new Map(layout.nodes.map((node) => [node.context.id, node]));
    const nodes: PreviewNodeBox[] = layout.nodes.map((node) => ({
        key: `ctx:${node.context.id}`,
        type: "ctx",
        id: node.context.id,
        x: node.x,
        y: node.y,
        w: node.w,
        h: node.h
    }));

    let body = "";

    // Edges first so nodes and labels render above the lines.
    for (const { relationship, pattern } of layout.edges) {
        const from = nodeByContext.get(relationship.fromContextId);
        const to = nodeByContext.get(relationship.toContextId);
        if (!from || !to) {
            continue;
        }
        const fromCx = from.x + from.w / 2;
        const fromCy = from.y + from.h / 2;
        const toCx = to.x + to.w / 2;
        const toCy = to.y + to.h / 2;
        const p1 = clipToRect(fromCx, fromCy, from.w, from.h, toCx, toCy);
        const p2 = clipToRect(toCx, toCy, to.w, to.h, fromCx, fromCy);
        const style = PATTERN_STYLE[pattern];
        body += edgeLine(p1[0], p1[1], p2[0], p2[1], {
            color: style.color,
            width: style.width,
            dash: style.dashed ? "5 4" : null,
            startArrow: style.startArrow,
            endArrow: style.endArrow,
            arrowSize: 8
        });
        const note = (relationship.label ?? "").trim();
        body += labelPill((p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2, labels.patternLabel(pattern), note !== "" ? note : null);
    }

    for (const node of layout.nodes) {
        const context = node.context;
        const typeStyle: TypeStyle = TYPE_STYLE[context.type] ?? TYPE_STYLE.GENERIC;
        const key = `ctx:${context.id}`;
        const cls = nodeClass(key, options.selectedKey, options.highlightKey, options.highlightOk);
        const { x, y, w, h } = node;
        const typeLabel = labels.typeLabel(context.type);
        const pillW = estTextWidth(typeLabel, 10) + 16;
        const name = context.name.trim() || strings.unnamedContext;
        const code = (context.code ?? "").trim();
        let svg = `<g data-node="${esc(key)}" data-kind="ctx" data-id="${esc(context.id)}" class="${cls}">`;
        svg += `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="12" fill="${typeStyle.fill}" stroke="${typeStyle.stroke}" stroke-width="1.5"/>`;
        svg += `<rect x="${f(x + w / 2 - pillW / 2)}" y="${f(y + 10)}" width="${f(pillW)}" height="17" rx="8.5" fill="${typeStyle.stroke}"/>`;
        svg += `<text x="${f(x + w / 2)}" y="${f(y + 22.2)}" text-anchor="middle" font-size="10" font-weight="600" fill="#ffffff">${esc(typeLabel)}</text>`;
        svg += `<text x="${f(x + w / 2)}" y="${f(y + (code !== "" ? 52 : 56))}" text-anchor="middle" font-size="${f(node.fontSize)}" font-weight="700" fill="${PALETTE.ink}">${esc(name)}</text>`;
        if (code !== "") {
            svg += `<text x="${f(x + w / 2)}" y="${f(y + 72)}" text-anchor="middle" font-size="11" font-weight="500" fill="${PALETTE.secondary}">${esc(code)}</text>`;
        }
        svg += linkDot(x + w, y + h / 2);
        svg += `</g>`;
        body += svg;
    }

    if (layout.legend) {
        body += legendBoxSvg(layout.legend, labels);
    }

    const viewBox: PreviewViewBox = { x: 0, y: 0, width: layout.pageW, height: layout.pageH };
    return {
        svg: wrapSvg(viewBox, body, labels.pageContextMap),
        width: layout.pageW,
        height: layout.pageH,
        viewBox,
        nodes
    };
}

// ============================================================================
// Page 2 · domain model preview (one context band)
// ============================================================================

function cardSvg(
    card: CardLayout,
    typeStyle: TypeStyle,
    ox: number,
    oy: number,
    labels: DrawioLabels
): string {
    const x = ox + card.x;
    const y = oy + card.y;
    const w = card.w;
    const h = card.h;
    const headerH = card.headerH;
    const aggregate = card.aggregate;

    let svg = `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="10" fill="#ffffff" stroke="${typeStyle.stroke}" stroke-width="1.5"/>`;
    svg += `<path d="M ${f(x)},${f(y + 10)} a 10 10 0 0 1 10 -10 h ${f(w - 20)} a 10 10 0 0 1 10 10 v ${f(headerH - 10)} h ${f(-w)} z" fill="${typeStyle.fill}"/>`;
    svg += `<line x1="${f(x)}" y1="${f(y + headerH)}" x2="${f(x + w)}" y2="${f(y + headerH)}" stroke="${typeStyle.stroke}" stroke-width="1"/>`;

    const titleMaxW = w - 22 - card.rootTag.w - 16;
    const titleLines = wrapLines(`◆ ${aggregate.name}`, titleMaxW, 13);
    titleLines.forEach((line, index) => {
        svg += `<text x="${f(x + 10)}" y="${f(y + 21.5 + index * 17)}" font-size="13" font-weight="700" fill="${PALETTE.ink}">${esc(line)}</text>`;
    });

    const rootX = x + card.rootTag.x;
    const rootY = y + card.rootTag.y;
    svg += `<rect x="${f(rootX)}" y="${f(rootY)}" width="${f(card.rootTag.w)}" height="${f(card.rootTag.h)}" rx="${f(card.rootTag.h / 2)}" fill="${typeStyle.stroke}"/>`;
    svg += `<text x="${f(rootX + card.rootTag.w / 2)}" y="${f(rootY + card.rootTag.h / 2 + 3.4)}" text-anchor="middle" font-size="9.5" font-weight="600" fill="#ffffff">${esc(labels.tagAggregateRoot)}</text>`;

    for (const row of card.members) {
        const tag = row.kind === "entity" ? labels.tagEntity : labels.tagValueObject;
        const tagW = capsuleWidth(tag);
        const rowX = x + row.x;
        const rowY = y + row.y;
        const nameMaxW = row.w - tagW - 8;
        const lines = wrapLines(row.item.name, nameMaxW, 11.5);
        lines.forEach((line, index) => {
            svg += `<text x="${f(rowX)}" y="${f(rowY + 15 + index * 16)}" font-size="11.5" font-weight="500" fill="${PALETTE.ink}">${esc(line)}</text>`;
        });
        const capX = rowX + row.w - tagW;
        svg += `<rect x="${f(capX)}" y="${f(rowY + 3)}" width="${f(tagW)}" height="16" rx="8" fill="${PALETTE.entityCapBg}" stroke="${PALETTE.entityCapBorder}" stroke-width="0.8"/>`;
        svg += `<text x="${f(capX + tagW / 2)}" y="${f(rowY + 14.5)}" text-anchor="middle" font-size="9.5" font-weight="500" fill="${PALETTE.entityCapText}">${esc(tag)}</text>`;
    }

    if (card.invariants) {
        const region = card.invariants;
        const regionY = y + region.y;
        svg += `<line x1="${f(x + region.dividerX)}" y1="${f(y + region.dividerY)}" x2="${f(x + region.dividerX + region.dividerW)}" y2="${f(y + region.dividerY)}" stroke="${typeStyle.stroke}" stroke-opacity="0.4" stroke-width="1"/>`;
        svg += `<text x="${f(x + region.x)}" y="${f(regionY + 3.5)}" font-size="9.5" font-weight="600" fill="${PALETTE.secondary}">${esc(labels.sectionInvariants)}</text>`;
        let lineIndex = 0;
        for (const rule of region.rules) {
            for (const line of rule.lines) {
                svg += `<text x="${f(x + region.x)}" y="${f(regionY + 11 + lineIndex * 14 + 12)}" font-size="10.5" fill="${PALETTE.invariantText}">${esc(line)}</text>`;
                lineIndex += 1;
            }
        }
    }

    if (card.repository) {
        const region = card.repository;
        const regionY = y + region.y;
        svg += `<line x1="${f(x + region.dividerX)}" y1="${f(y + region.dividerY)}" x2="${f(x + region.dividerX + region.dividerW)}" y2="${f(y + region.dividerY)}" stroke="${typeStyle.stroke}" stroke-opacity="0.4" stroke-width="1"/>`;
        const tag = labels.tagRepository;
        const tagW = capsuleWidth(tag);
        const capX = x + region.x;
        svg += `<rect x="${f(capX)}" y="${f(regionY)}" width="${f(tagW)}" height="16" rx="8" fill="${PALETTE.repoCapBg}" stroke="${PALETTE.repoCapBorder}" stroke-width="0.8"/>`;
        svg += `<text x="${f(capX + tagW / 2)}" y="${f(regionY + 11.5)}" text-anchor="middle" font-size="9.5" font-weight="600" fill="${PALETTE.repoCapText}">${esc(tag)}</text>`;
        const nameLines = wrapLines(region.name, region.w - tagW - 6, 11.5);
        nameLines.forEach((line, index) => {
            svg += `<text x="${f(capX + tagW + 6)}" y="${f(regionY + 12 + index * 16)}" font-size="11.5" font-weight="700" fill="${PALETTE.ink}">${esc(line)}</text>`;
        });
    }

    return svg;
}

function eventSvg(
    x: number,
    y: number,
    w: number,
    h: number,
    name: string,
    key: string,
    className: string,
    eventId: string,
    labels: DrawioLabels
): string {
    const cut = 13;
    const points = [
        [x + cut, y],
        [x + w - cut, y],
        [x + w, y + h / 2],
        [x + w - cut, y + h],
        [x + cut, y + h],
        [x, y + h / 2]
    ]
        .map((point) => `${f(point[0])},${f(point[1])}`)
        .join(" ");
    const lines = wrapMaxLines(name, w - 42, 10.8, 2);
    const cx = x + w / 2;
    const top = y + h / 2 - (lines.length * 13 + 11) / 2;
    let svg = `<g data-node="${esc(key)}" data-kind="ev" data-id="${esc(eventId)}" class="${className}">`;
    svg += `<polygon points="${points}" fill="${PALETTE.eventFill}" stroke="${PALETTE.eventStroke}" stroke-width="1.2" stroke-linejoin="round"/>`;
    svg += `<text x="${f(cx)}" y="${f(top + 9)}" text-anchor="middle" font-size="9" font-weight="500" fill="${PALETTE.eventTag}">${esc(labels.tagDomainEvent)}</text>`;
    lines.forEach((line, index) => {
        svg += `<text x="${f(cx)}" y="${f(top + 23 + index * 13)}" text-anchor="middle" font-size="10.8" font-weight="600" fill="${PALETTE.ink}">${esc(line)}</text>`;
    });
    svg += `</g>`;
    return svg;
}

function serviceSvg(
    x: number,
    y: number,
    w: number,
    h: number,
    name: string,
    key: string,
    className: string,
    serviceId: string,
    labels: DrawioLabels
): string {
    const lines = wrapLines(name, w - 20, 11.2);
    let svg = `<g data-node="${esc(key)}" data-kind="svc" data-id="${esc(serviceId)}" class="${className}">`;
    svg += `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="8" fill="${PALETTE.serviceFill}" stroke="${PALETTE.serviceStroke}" stroke-width="1.2"/>`;
    svg += `<text x="${f(x + 10)}" y="${f(y + 15)}" font-size="9" font-weight="500" fill="${PALETTE.serviceTag}">${esc(labels.tagDomainService)}</text>`;
    lines.forEach((line, index) => {
        svg += `<text x="${f(x + 10)}" y="${f(y + 30 + index * 14)}" font-size="11.2" font-weight="600" fill="${PALETTE.ink}">${esc(line)}</text>`;
    });
    svg += linkDot(x + w, y + h / 2);
    svg += `</g>`;
    return svg;
}

function bandHeaderSvg(
    band: DomainBandLayout,
    ox: number,
    oy: number,
    width: number,
    height: number,
    typeStyle: TypeStyle,
    labels: DrawioLabels,
    unnamedContext: string
): string {
    const context = band.context;
    const code = (context.code ?? "").trim();
    const name = context.name.trim() || unnamedContext;
    const typeLabel = labels.typeLabel(context.type);
    const typeTagAbsX = ox + band.typeTag.x;
    const typeTagAbsY = oy + band.typeTag.y;

    let svg = `<rect x="${f(ox)}" y="${f(oy)}" width="${f(width)}" height="${f(height)}" rx="14" fill="${typeStyle.tint}" stroke="${typeStyle.stroke}" stroke-width="1.5"/>`;

    const titleText = `${context.name}${code !== "" ? ` ${code}` : ""}`;
    const titleMaxW = width - 12 - band.typeTag.w - 20;
    const titleLines = wrapLines(titleText, titleMaxW, 14.5);
    const firstBaseline = oy + band.headerH / 2 - ((band.titleLines - 1) * 17) / 2 + 5.5;
    if (titleLines.length <= 1) {
        svg += `<text x="${f(ox + 12)}" y="${f(firstBaseline)}" font-size="14.5" font-weight="700" fill="${typeStyle.dark}">${esc(name)}</text>`;
        if (code !== "") {
            const nameWidth = estTextWidth(name, 14.5);
            svg += `<text x="${f(ox + 12 + nameWidth + 8)}" y="${f(firstBaseline)}" font-size="11" font-weight="500" fill="${PALETTE.secondary}">${esc(code)}</text>`;
        }
    } else {
        titleLines.forEach((line, index) => {
            svg += `<text x="${f(ox + 12)}" y="${f(firstBaseline + index * 17)}" font-size="14.5" font-weight="700" fill="${typeStyle.dark}">${esc(line)}</text>`;
        });
    }

    svg += `<rect x="${f(typeTagAbsX)}" y="${f(typeTagAbsY)}" width="${f(band.typeTag.w)}" height="${f(band.typeTag.h)}" rx="${f(band.typeTag.h / 2)}" fill="${typeStyle.stroke}"/>`;
    svg += `<text x="${f(typeTagAbsX + band.typeTag.w / 2)}" y="${f(typeTagAbsY + band.typeTag.h / 2 + 3.4)}" text-anchor="middle" font-size="9.5" font-weight="600" fill="#ffffff">${esc(typeLabel)}</text>`;
    return svg;
}

/**
 * Orthogonal route for a non-adjacent aggregate reference on the given side
 * (technical plan v1.5 §5.2): exit the source card's side centre, run out
 * `jetty` px, move vertically, then enter the target card on the same side.
 */
function orthogonalRoute(
    from: { x: number; y: number; w: number; h: number },
    to: { x: number; y: number; w: number; h: number },
    side: "left" | "right"
): { path: string; arrowX: number; arrowY: number; arrowAngle: number; pillX: number; pillY: number } {
    const right = side === "right";
    const exitX = right ? from.x + from.w : from.x;
    const entryX = right ? to.x + to.w : to.x;
    const y1 = from.y + from.h / 2;
    const y2 = to.y + to.h / 2;
    const jetty = 16;
    const outX = right ? exitX + jetty : exitX - jetty;
    // Coming from the outside, the last horizontal run travels inward: leftwards on the right side.
    const lineEndX = right ? entryX + 4 : entryX - 4;
    const path = `M ${f(exitX)},${f(y1)} L ${f(outX)},${f(y1)} L ${f(outX)},${f(y2)} L ${f(lineEndX)},${f(y2)}`;
    return {
        path,
        arrowX: entryX,
        arrowY: y2,
        arrowAngle: right ? Math.PI : 0,
        pillX: outX,
        pillY: (y1 + y2) / 2
    };
}

function referenceEdgeSvg(
    ref: RefEdgeLayout,
    from: { x: number; y: number; w: number; h: number },
    to: { x: number; y: number; w: number; h: number },
    bandBounds: { x: number; y: number; width: number },
    labels: DrawioLabels
): string {
    const lines = ref.labels.map((label) => labels.edgeReference(label));
    let svg = "";
    if (ref.adjacent) {
        const fcx = from.x + from.w / 2;
        const fcy = from.y + from.h / 2;
        const tcx = to.x + to.w / 2;
        const tcy = to.y + to.h / 2;
        const p1 = clipToRect(fcx, fcy, from.w, from.h, tcx, tcy);
        const p2 = clipToRect(tcx, tcy, to.w, to.h, fcx, fcy);
        svg += edgeLine(p1[0], p1[1], p2[0], p2[1], {
            color: PALETTE.referenceStroke,
            width: 1.6,
            dash: "5 4",
            endArrow: true,
            arrowSize: 7
        });
        svg += labelPillStack((p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2, lines, {
            fontSize: 10.5,
            color: PALETTE.referenceText,
            strokeColor: "#c9d8ec"
        });
    } else {
        const route = orthogonalRoute(from, to, ref.side);
        svg += `<path d="${route.path}" fill="none" stroke="${PALETTE.referenceStroke}" stroke-width="1.6" stroke-dasharray="5 4" stroke-linecap="round"/>`;
        svg += arrowPoly(route.arrowX, route.arrowY, route.arrowAngle, PALETTE.referenceStroke, 7);
        const maxPillW = Math.max(...lines.map((line) => estTextWidth(line, 10.5) + 14), 0);
        const minX = bandBounds.x + maxPillW / 2 + 4;
        const maxX = bandBounds.x + bandBounds.width - maxPillW / 2 - 4;
        const pillX = maxX >= minX ? Math.min(Math.max(route.pillX, minX), maxX) : route.pillX;
        svg += labelPillStack(pillX, route.pillY, lines, {
            fontSize: 10.5,
            color: PALETTE.referenceText,
            strokeColor: "#c9d8ec"
        });
    }
    return svg;
}

function bandBodySvg(
    band: DomainBandLayout,
    ox: number,
    oy: number,
    width: number,
    height: number,
    typeStyle: TypeStyle,
    labels: DrawioLabels,
    options: PreviewRenderOptions,
    strings: PreviewStrings,
    nodes: PreviewNodeBox[]
): string {
    let svg = bandHeaderSvg(band, ox, oy, width, height, typeStyle, labels, strings.unnamedContext);

    const cardById = new Map(band.cards.map((card) => [card.aggregate.id, card]));
    const eventByEventId = new Map(band.events.map((node) => [node.event.id, node]));
    const serviceById = new Map(band.services.map((node) => [node.service.id, node]));

    // ---- Edges under nodes ----
    for (const item of band.emitEdges) {
        const card = cardById.get(item.aggId);
        const eventNode = eventByEventId.get(item.eventId);
        if (!card || !eventNode) {
            continue;
        }
        const ax = ox + card.x;
        const ay = oy + card.y;
        const ex = ox + eventNode.x;
        const ey = oy + eventNode.y;
        const eventCenterY = ey + eventNode.h / 2;
        const startY = Math.min(Math.max(eventCenterY, ay + 20), ay + card.h - 12);
        const x1 = ax + card.w;
        const x2 = ex;
        svg += edgeLine(x1, startY, x2, eventCenterY, {
            color: PALETTE.eventStroke,
            width: 1.3,
            dash: "4 3",
            endArrow: true,
            arrowSize: 6
        });
        svg += labelPill((x1 + x2) / 2, (startY + eventCenterY) / 2, labels.edgeEmit, null, {
            fontSize: 10,
            strokeColor: "#e9e0bd"
        });
    }

    for (const item of band.useEdges) {
        const serviceNode = serviceById.get(item.serviceId);
        const card = cardById.get(item.aggregateId);
        if (!serviceNode || !card) {
            continue;
        }
        const sx = ox + serviceNode.x;
        const sy = oy + serviceNode.y;
        const ax = ox + card.x;
        const cy = sy + serviceNode.h / 2;
        const x1 = sx + serviceNode.w;
        const x2 = ax;
        svg += edgeLine(x1, cy, x2, cy, {
            color: PALETTE.serviceStroke,
            width: 1.3,
            dash: "4 3",
            endArrow: true,
            arrowSize: 6
        });
        svg += labelPill((x1 + x2) / 2, cy, labels.edgeUse, null, { fontSize: 10, strokeColor: "#edd3a8" });
    }

    const bounds = { x: ox, y: oy, width };
    for (const ref of band.refEdges) {
        const from = cardById.get(ref.fromAggregateId);
        const to = cardById.get(ref.toAggregateId);
        if (!from || !to) {
            continue;
        }
        const fromRect = { x: ox + from.x, y: oy + from.y, w: from.w, h: from.h };
        const toRect = { x: ox + to.x, y: oy + to.y, w: to.w, h: to.h };
        svg += referenceEdgeSvg(ref, fromRect, toRect, bounds, labels);
    }

    // ---- Cards, events, services ----
    for (const card of band.cards) {
        const key = `agg:${card.aggregate.id}`;
        const cls = nodeClass(key, options.selectedKey, options.highlightKey, options.highlightOk);
        svg += `<g data-node="${esc(key)}" data-kind="agg" data-id="${esc(card.aggregate.id)}" class="${cls}">`;
        svg += cardSvg(card, typeStyle, ox, oy, labels);
        svg += linkDot(ox + card.x + card.w, oy + card.y + card.h / 2);
        svg += `</g>`;
        nodes.push({
            key,
            type: "agg",
            id: card.aggregate.id,
            x: ox + card.x,
            y: oy + card.y,
            w: card.w,
            h: card.h
        });
    }

    for (const node of band.events) {
        const key = `ev:${node.event.id}`;
        const cls = nodeClass(key, options.selectedKey, options.highlightKey, options.highlightOk);
        const x = ox + node.x;
        const y = oy + node.y;
        svg += eventSvg(x, y, node.w, node.h, node.event.name, key, cls, node.event.id, labels);
        nodes.push({ key, type: "ev", id: node.event.id, x, y, w: node.w, h: node.h });
    }

    for (const node of band.services) {
        const key = `svc:${node.service.id}`;
        const cls = nodeClass(key, options.selectedKey, options.highlightKey, options.highlightOk);
        const x = ox + node.x;
        const y = oy + node.y;
        svg += serviceSvg(x, y, node.w, node.h, node.service.name, key, cls, node.service.id, labels);
        nodes.push({ key, type: "svc", id: node.service.id, x, y, w: node.w, h: node.h });
    }

    return svg;
}

/**
 * Live preview of the domain model for one context only (the export's page 2
 * contains every context with content; the preview zooms into the current
 * one). Returns null when `contextId` is not in the model.
 */
export function renderDomainPreview(
    model: Pick<Model, "contexts" | "aggregates" | "domainServices" | "aggregateReferences">,
    contextId: string,
    options: PreviewRenderOptions
): PreviewSvg | null {
    const context = (model.contexts ?? []).find((item) => item.id === contextId);
    if (!context) {
        return null;
    }
    const { labels } = options;
    const strings: PreviewStrings = { ...DEFAULT_STRINGS, ...options.strings };
    const typeStyle: TypeStyle = TYPE_STYLE[context.type] ?? TYPE_STYLE.GENERIC;

    const layout = layoutDomainModel(
        {
            contexts: [context],
            aggregates: model.aggregates ?? [],
            domainServices: model.domainServices ?? [],
            aggregateReferences: model.aggregateReferences ?? []
        },
        { includeLegend: false, labels }
    );
    const band = layout.bands[0];

    const nodes: PreviewNodeBox[] = [];
    if (!band) {
        // Context without aggregates or services: draw the empty band placeholder.
        const oy = 0;
        let svg = `<rect x="0" y="0" width="${EMPTY_BAND_W}" height="${EMPTY_BAND_H}" rx="14" fill="${typeStyle.tint}" stroke="${typeStyle.stroke}" stroke-width="1.5"/>`;
        const code = (context.code ?? "").trim();
        const name = context.name.trim() || strings.unnamedContext;
        svg += `<text x="16" y="23.5" font-size="14.5" font-weight="700" fill="${typeStyle.dark}">${esc(name)}</text>`;
        if (code !== "") {
            svg += `<text x="${f(16 + estTextWidth(name, 14.5) + 8)}" y="23.5" font-size="11" font-weight="500" fill="${PALETTE.secondary}">${esc(code)}</text>`;
        }
        const typeLabel = labels.typeLabel(context.type);
        const tagW = capsuleWidth(typeLabel);
        svg += `<rect x="${f(EMPTY_BAND_W - DOMAIN_LAYOUT.PAD - tagW)}" y="10" width="${f(tagW)}" height="17" rx="8.5" fill="${typeStyle.stroke}"/>`;
        svg += `<text x="${f(EMPTY_BAND_W - DOMAIN_LAYOUT.PAD - tagW / 2)}" y="21.8" text-anchor="middle" font-size="9.5" font-weight="600" fill="#ffffff">${esc(typeLabel)}</text>`;
        svg += `<text x="${f(EMPTY_BAND_W / 2)}" y="${f(oy + DOMAIN_LAYOUT.HDR + 27)}" text-anchor="middle" font-size="11.5" fill="${PALETTE.secondary}">${esc(strings.emptyDomainHint)}</text>`;
        const viewBox: PreviewViewBox = { x: 0, y: 0, width: EMPTY_BAND_W, height: EMPTY_BAND_H };
        return { svg: wrapSvg(viewBox, svg, labels.pageDomainModel), width: EMPTY_BAND_W, height: EMPTY_BAND_H, viewBox, nodes };
    }

    const ox = band.x;
    const oy = band.y;
    const width = band.w;
    const height = band.h;
    const body = bandBodySvg(band, ox, oy, width, height, typeStyle, labels, options, strings, nodes);
    const viewBox: PreviewViewBox = { x: ox, y: oy, width, height };
    return { svg: wrapSvg(viewBox, body, labels.pageDomainModel), width, height, viewBox, nodes };
}

/** Group key ("agg:<id>") highlighted when a member or the aggregate is selected. */
export function previewSelectionKey(
    view: "map" | "domain",
    selection: { kind: string; id: string; agg?: string } | null
): string | null {
    if (!selection) {
        return null;
    }
    if (view === "map") {
        return selection.kind === "context" ? `ctx:${selection.id}` : null;
    }
    switch (selection.kind) {
        case "aggregate":
            return `agg:${selection.id}`;
        case "entity":
        case "vo":
        case "repo":
            return selection.agg ? `agg:${selection.agg}` : null;
        case "event":
            return `ev:${selection.id}`;
        case "service":
            return `svc:${selection.id}`;
        default:
            return null;
    }
}
