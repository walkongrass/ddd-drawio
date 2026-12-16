import type { Aggregate, BoundedContext, DomainEvent, DomainService, Entity, Model, ValueObject } from "@/model/ddd/types";
import {
    DOMAIN_LAYOUT,
    layoutDomainModel,
    type CardLayout,
    type DomainBandLayout,
    type DomainLayout
} from "./layout";
import type { DrawioLabels } from "./labels";
import { wrapMaxLines } from "./textMetrics";
import {
    PALETTE,
    bandStyle,
    cardStyle,
    dividerStyle,
    domainLegendStyle,
    emitEdgeStyle,
    eventStyle,
    invariantsStyle,
    memberRowStyle,
    referenceEdgeStyle,
    repositoryStyle,
    serviceStyle,
    typeCapsuleStyle,
    useEdgeStyle
} from "./styles";
import { edge, escapeHtml, vertex, type DiagramCell, type DiagramSpec } from "./xml";

export const DOMAIN_MODEL_PAGE_ID = "domain-model";
const DIAMOND = "◆";

function bandTitleValue(context: BoundedContext): string {
    const code = (context.code ?? "").trim();
    return (
        escapeHtml(context.name) +
        (code !== ""
            ? ` <span style="font-size:11px;font-weight:400;color:${PALETTE.secondary}">${escapeHtml(code)}</span>`
            : "")
    );
}

function memberRowValue(name: string, tag: string): string {
    return (
        `<table style="width:100%;border-collapse:collapse"><tr>` +
        `<td style="font-size:11.5px;color:${PALETTE.ink};text-align:left">${escapeHtml(name)}</td>` +
        `<td style="text-align:right;white-space:nowrap">` +
        `<span style="display:inline-block;padding:0 5px;border-radius:8px;background:${PALETTE.entityCapBg};border:1px solid ${PALETTE.entityCapBorder};color:${PALETTE.entityCapText};font-size:9.5px">${escapeHtml(tag)}</span>` +
        `</td></tr></table>`
    );
}

function invariantsValue(rules: { text: string }[], labels: DrawioLabels): string {
    const items = rules.map((rule) => `• ${escapeHtml(rule.text)}`).join("<br>");
    return (
        `<div style="text-align:left;line-height:1.35">` +
        `<span style="font-size:9.5px;font-weight:600;color:${PALETTE.secondary}">${escapeHtml(labels.sectionInvariants)}</span>` +
        `<br>${items}</div>`
    );
}

function repositoryValue(name: string, labels: DrawioLabels): string {
    return (
        `<span style="display:inline-block;padding:0 5px;border-radius:8px;background:${PALETTE.repoCapBg};border:1px solid ${PALETTE.repoCapBorder};color:${PALETTE.repoCapText};font-size:9.5px;font-weight:600">${escapeHtml(labels.tagRepository)}</span>` +
        ` <b>${escapeHtml(name)}</b>`
    );
}

function eventValue(event: DomainEvent, labels: DrawioLabels): string {
    const width = DOMAIN_LAYOUT.EW - 42;
    const lines = wrapMaxLines(event.name, width, 10.8, 2).map((line) => escapeHtml(line)).join("<br>");
    return (
        `<div style="font-size:9px;color:${PALETTE.eventTag};line-height:1.2">${escapeHtml(labels.tagDomainEvent)}</div>` +
        `<div style="font-size:10.8px;font-weight:600;line-height:1.25">${lines}</div>`
    );
}

function serviceValue(service: DomainService, labels: DrawioLabels): string {
    return (
        `<div style="font-size:9px;color:${PALETTE.serviceTag};text-align:left;line-height:1.2">${escapeHtml(labels.tagDomainService)}</div>` +
        `<div style="font-size:11.2px;font-weight:600;text-align:left;line-height:1.3">${escapeHtml(service.name)}</div>`
    );
}

function emitBandCells(band: DomainBandLayout, labels: DrawioLabels, cells: DiagramCell[]): void {
    const context = band.context;
    const bandId = `band-${context.id}`;
    cells.push(
        vertex(bandId, "1", bandTitleValue(context), bandStyle(context.type, band.headerH), band.x, band.y, band.w, band.h)
    );
    cells.push(
        vertex(
            `${bandId}-type`,
            bandId,
            escapeHtml(labels.typeLabel(context.type)),
            typeCapsuleStyle(context.type),
            band.typeTag.x,
            band.typeTag.y,
            band.typeTag.w,
            band.typeTag.h
        )
    );

    for (const card of band.cards) {
        emitCardCells(bandId, context, card, labels, cells);
    }
    for (const node of band.events) {
        cells.push(
            vertex(`ev-${node.event.id}`, bandId, eventValue(node.event, labels), eventStyle(), node.x, node.y, node.w, node.h)
        );
    }
    for (const node of band.services) {
        cells.push(
            vertex(
                `svc-${node.service.id}`,
                bandId,
                serviceValue(node.service, labels),
                serviceStyle(),
                node.x,
                node.y,
                node.w,
                node.h
            )
        );
    }
    for (const item of band.emitEdges) {
        cells.push(
            edge(
                `edge-${item.aggId}-ev-${item.eventId}`,
                bandId,
                escapeHtml(labels.edgeEmit),
                emitEdgeStyle(),
                `agg-${item.aggId}`,
                `ev-${item.eventId}`
            )
        );
    }
    for (const item of band.useEdges) {
        cells.push(
            edge(
                `edge-svc-${item.serviceId}-${item.aggregateId}`,
                bandId,
                escapeHtml(labels.edgeUse),
                useEdgeStyle(),
                `svc-${item.serviceId}`,
                `agg-${item.aggregateId}`
            )
        );
    }
    for (const ref of band.refEdges) {
        const value = ref.labels.map((label) => escapeHtml(labels.edgeReference(label))).join("<br>");
        cells.push(
            edge(
                `ref-${ref.id}`,
                bandId,
                value,
                referenceEdgeStyle({ orthogonal: !ref.adjacent, side: ref.side }),
                `agg-${ref.fromAggregateId}`,
                `agg-${ref.toAggregateId}`
            )
        );
    }
}

function emitCardCells(
    bandId: string,
    context: BoundedContext,
    card: CardLayout,
    labels: DrawioLabels,
    cells: DiagramCell[]
): void {
    const aggregate: Aggregate = card.aggregate;
    const aggId = `agg-${aggregate.id}`;
    cells.push(
        vertex(
            aggId,
            bandId,
            escapeHtml(`${DIAMOND} ${aggregate.name}`),
            cardStyle(context.type, card.headerH),
            card.x,
            card.y,
            card.w,
            card.h
        )
    );
    cells.push(
        vertex(
            `${aggId}-root`,
            aggId,
            escapeHtml(labels.tagAggregateRoot),
            typeCapsuleStyle(context.type),
            card.rootTag.x,
            card.rootTag.y,
            card.rootTag.w,
            card.rootTag.h
        )
    );

    for (const row of card.members) {
        const prefix = row.kind === "entity" ? "e" : "vo";
        const item: Entity | ValueObject = row.item;
        const tag = row.kind === "entity" ? labels.tagEntity : labels.tagValueObject;
        cells.push(
            vertex(
                `${aggId}-${prefix}-${item.id}`,
                aggId,
                memberRowValue(item.name, tag),
                memberRowStyle(),
                row.x,
                row.y,
                row.w,
                row.h
            )
        );
    }

    if (card.invariants) {
        const region = card.invariants;
        cells.push(
            vertex(
                `div-${aggregate.id}-inv`,
                aggId,
                "",
                dividerStyle(context.type),
                region.dividerX,
                region.dividerY,
                region.dividerW,
                1
            )
        );
        cells.push(
            vertex(
                `inv-${aggregate.id}`,
                aggId,
                invariantsValue(region.rules, labels),
                invariantsStyle(),
                region.x,
                region.y,
                region.w,
                region.h
            )
        );
    }

    if (card.repository) {
        const region = card.repository;
        cells.push(
            vertex(
                `div-${aggregate.id}-repo`,
                aggId,
                "",
                dividerStyle(context.type),
                region.dividerX,
                region.dividerY,
                region.dividerW,
                1
            )
        );
        cells.push(
            vertex(
                `${aggId}-repo`,
                aggId,
                repositoryValue(region.name, labels),
                repositoryStyle(),
                region.x,
                region.y,
                region.w,
                region.h
            )
        );
    }
}

export function buildDomainModelPage(
    model: Pick<Model, "contexts" | "aggregates" | "domainServices" | "aggregateReferences">,
    options: { includeLegend: boolean; labels: DrawioLabels; layout?: DomainLayout }
): DiagramSpec {
    const { labels } = options;
    const layout = options.layout ?? layoutDomainModel(model, { includeLegend: options.includeLegend, labels });
    const cells: DiagramCell[] = [];
    for (const band of layout.bands) {
        emitBandCells(band, labels, cells);
    }
    if (layout.legend) {
        const { x, y, w, h } = layout.legend;
        cells.push(
            vertex(
                "legend-domain",
                "1",
                `<b>${escapeHtml(labels.legendTitle)}</b>　${escapeHtml(labels.legendDomain)}`,
                domainLegendStyle(),
                x,
                y,
                w,
                h
            )
        );
    }
    return {
        id: DOMAIN_MODEL_PAGE_ID,
        name: labels.pageDomainModel,
        width: layout.pageW,
        height: layout.pageH,
        cells
    };
}
