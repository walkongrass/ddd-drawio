import {
    isRelationPattern,
    type Aggregate,
    type AggregateReference,
    type BoundedContext,
    type ContextRelationship,
    type DomainEvent,
    type DomainService,
    type Entity,
    type Model,
    type RelationPattern,
    type ValueObject
} from "@/model/ddd/types";
import type { DrawioLabels } from "./labels";
import { estTextWidth, wrapLines, wrapMaxLines } from "./textMetrics";

// ---- Page 1 · context map constants (technical plan v1.5 §5.1) ----

export const MAP_LAYOUT = {
    M: 40,
    NW: 216,
    NH: 92,
    GAPX: 92,
    GAPY: 96,
    LEG_W: 468,
    LEG_H: 142,
    LEG_GAP: 28,
    MIN_CONTENT_W: 560,
    /** Vertical pixels per layer = NH + GAPY. */
    LAYER_H: 188
} as const;

// ---- Page 2 · domain model constants (technical plan v1.5 §5.2) ----

export const DOMAIN_LAYOUT = {
    M: 40,
    ROW_MAX: 1300,
    CGAP: 28,
    RGAP: 28,
    PAD: 16,
    HDR: 36,
    AW: 216,
    EW: 164,
    SW: 136,
    LANG_GAP: 42,
    VGAP: 58,
    EV_TOP: 10,
    SVC_TOP: 20,
    STACK_GAP: 10,
    LOOSE_GAP: 14,
    LEG_H: 44,
    LEG_GAP: 26,
    MIN_CONTENT_W: 640
} as const;

const DEFAULT_PATTERN: RelationPattern = "CUSTOMER_SUPPLIER";

export function normalizePattern(pattern: unknown): RelationPattern {
    return isRelationPattern(pattern) ? pattern : DEFAULT_PATTERN;
}

// ============================================================================
// Page 1 · context map layout
// ============================================================================

export interface MapNodeLayout {
    context: BoundedContext;
    rank: number;
    x: number;
    y: number;
    w: number;
    h: number;
    /** Context name font size in the HTML value. */
    fontSize: number;
}

export interface MapEdgeLayout {
    relationship: ContextRelationship;
    pattern: RelationPattern;
}

export interface MapLayout {
    nodes: MapNodeLayout[];
    edges: MapEdgeLayout[];
    pageW: number;
    pageH: number;
    contentW: number;
    diagW: number;
    diagH: number;
    legend?: { x: number; y: number; w: number; h: number };
}

/** Computes the bounded-context node font size (shrinks long names to fit). */
export function contextNameFontSize(name: string): number {
    const available = MAP_LAYOUT.NW - 24;
    const estimated = estTextWidth(name, 15);
    if (estimated <= 0) {
        return 15;
    }
    const size = Math.min(15, (14.5 * available) / estimated);
    const clamped = Math.max(10.5, size);
    return Math.round(clamped * 10) / 10;
}

/**
 * Layered layout for the context map: directed patterns rank upstream at the
 * top (rank 0); symmetric patterns do not participate. Deterministic:
 * contexts keep array order inside each layer and layers are centred.
 */
export function layoutContextMap(
    model: Pick<Model, "contexts" | "relationships">,
    options: { includeLegend: boolean }
): MapLayout {
    const contexts = model.contexts ?? [];
    const byId = new Map(contexts.map((context) => [context.id, context]));
    const outgoing = new Map<string, string[]>();
    const edges: MapEdgeLayout[] = [];

    for (const relationship of model.relationships ?? []) {
        const fromExists = byId.has(relationship.fromContextId);
        const toExists = byId.has(relationship.toContextId);
        if (!fromExists || !toExists || relationship.fromContextId === relationship.toContextId) {
            continue;
        }
        const pattern = normalizePattern(relationship.pattern);
        edges.push({ relationship, pattern });
        if (pattern !== "PARTNERSHIP" && pattern !== "SHARED_KERNEL" && pattern !== "SEPARATE_WAYS") {
            const list = outgoing.get(relationship.fromContextId) ?? [];
            list.push(relationship.toContextId);
            outgoing.set(relationship.fromContextId, list);
        }
    }

    const ranks = new Map<string, number>();
    const visiting = new Set<string>();
    const rankOf = (id: string): number => {
        const known = ranks.get(id);
        if (known !== undefined) {
            return known;
        }
        if (visiting.has(id)) {
            return 0;
        }
        visiting.add(id);
        let rank = 0;
        for (const upstream of outgoing.get(id) ?? []) {
            rank = Math.max(rank, 1 + rankOf(upstream));
        }
        visiting.delete(id);
        ranks.set(id, rank);
        return rank;
    };
    for (const context of contexts) {
        rankOf(context.id);
    }

    const maxRank = contexts.length === 0 ? -1 : Math.max(...contexts.map((context) => ranks.get(context.id) ?? 0));
    const layers: BoundedContext[][] = [];
    for (let rank = 0; rank <= maxRank; rank += 1) {
        layers.push(contexts.filter((context) => (ranks.get(context.id) ?? 0) === rank));
    }

    const { M, NW, NH, GAPX, GAPY, LEG_W, LEG_H, LEG_GAP, MIN_CONTENT_W } = MAP_LAYOUT;
    const layerWidths = layers.map((layer) => layer.length * NW + Math.max(0, layer.length - 1) * GAPX);
    const diagW = Math.max(0, ...layerWidths);
    const layerCount = layers.length;
    const diagH = layerCount * NH + Math.max(0, layerCount - 1) * GAPY;
    const contentW = Math.max(diagW, options.includeLegend ? LEG_W : 0, MIN_CONTENT_W);
    const pageW = contentW + 2 * M;
    const pageH = M + diagH + (options.includeLegend ? LEG_GAP + LEG_H : 0) + M;

    const x0 = M + (contentW - diagW) / 2;
    const nodes: MapNodeLayout[] = [];
    layers.forEach((layer, rank) => {
        const layerW = layerWidths[rank];
        const startX = x0 + (diagW - layerW) / 2;
        const y = M + rank * (NH + GAPY);
        layer.forEach((context, index) => {
            nodes.push({
                context,
                rank,
                x: startX + index * (NW + GAPX),
                y,
                w: NW,
                h: NH,
                fontSize: contextNameFontSize(context.name)
            });
        });
    });

    // Order nodes in model.contexts[] order regardless of layer grouping.
    const order = new Map(contexts.map((context, index) => [context.id, index]));
    nodes.sort((a, b) => (order.get(a.context.id) ?? 0) - (order.get(b.context.id) ?? 0));

    return {
        nodes,
        edges,
        pageW,
        pageH,
        contentW,
        diagW,
        diagH,
        legend: options.includeLegend
            ? { x: M, y: M + diagH + LEG_GAP, w: LEG_W, h: LEG_H }
            : undefined
    };
}

// ============================================================================
// Page 2 · domain model layout
// ============================================================================

export interface MemberRowLayout {
    kind: "entity" | "valueObject";
    item: Entity | ValueObject;
    x: number;
    y: number;
    w: number;
    h: number;
    lines: number;
}

export interface InvariantsRegionLayout {
    x: number;
    y: number;
    w: number;
    h: number;
    dividerX: number;
    dividerY: number;
    dividerW: number;
    rules: { text: string; lines: string[] }[];
}

export interface RepositoryRegionLayout {
    x: number;
    y: number;
    w: number;
    h: number;
    dividerX: number;
    dividerY: number;
    dividerW: number;
    lines: number;
    name: string;
}

export interface CardLayout {
    aggregate: Aggregate;
    x: number;
    y: number;
    w: number;
    h: number;
    headerH: number;
    titleLines: number;
    rootTag: { x: number; y: number; w: number; h: number };
    members: MemberRowLayout[];
    invariants?: InvariantsRegionLayout;
    repository?: RepositoryRegionLayout;
}

export interface EventNodeLayout {
    aggregate: Aggregate;
    event: DomainEvent;
    x: number;
    y: number;
    w: number;
    h: number;
    lines: number;
}

export interface ServiceNodeLayout {
    service: DomainService;
    anchorAggregateId: string | null;
    x: number;
    y: number;
    w: number;
    h: number;
    lines: number;
}

export interface RefEdgeLayout {
    id: string;
    fromAggregateId: string;
    toAggregateId: string;
    labels: string[];
    adjacent: boolean;
    side: "left" | "right";
}

export interface DomainBandLayout {
    context: BoundedContext;
    x: number;
    y: number;
    w: number;
    h: number;
    headerH: number;
    titleLines: number;
    typeTag: { x: number; y: number; w: number; h: number };
    cards: CardLayout[];
    events: EventNodeLayout[];
    services: ServiceNodeLayout[];
    anchoredServices: ServiceNodeLayout[];
    looseServices: ServiceNodeLayout[];
    emitEdges: { aggId: string; eventId: string }[];
    useEdges: { serviceId: string; aggregateId: string }[];
    refEdges: RefEdgeLayout[];
}

export interface DomainLayout {
    pageW: number;
    pageH: number;
    contentW: number;
    contentH: number;
    includeLegend: boolean;
    legend?: { x: number; y: number; w: number; h: number };
    bands: DomainBandLayout[];
}

const CAPSULE_PADDING = 12;

function capsuleWidth(label: string): number {
    return estTextWidth(label, 9.5) + CAPSULE_PADDING;
}

/** Layout of one aggregate card (coordinates relative to the card top-left). */
function layoutCard(aggregate: Aggregate, labels: DrawioLabels): Omit<CardLayout, "x" | "y"> {
    const { AW } = DOMAIN_LAYOUT;
    const rootTagW = capsuleWidth(labels.tagAggregateRoot);
    const rootTagH = 16;
    // Title band: ◆ name at 13px bold, maxW = 216 − 22 − rootTagW − 16.
    const titleMaxW = AW - 22 - rootTagW - 16;
    const titleLines = Math.max(1, wrapLines(`◆ ${aggregate.name}`, titleMaxW, 13).length);
    const headerH = 17 * titleLines + 13;

    const rowX = 10;
    const rowW = 196;
    let y = headerH + 5;

    const members: MemberRowLayout[] = [];
    const memberDefs: { kind: "entity" | "valueObject"; item: Entity | ValueObject; tag: string }[] = [
        ...aggregate.entities.map((item) => ({ kind: "entity" as const, item, tag: labels.tagEntity })),
        ...aggregate.valueObjects.map((item) => ({ kind: "valueObject" as const, item, tag: labels.tagValueObject }))
    ];
    for (const def of memberDefs) {
        const tagW = capsuleWidth(def.tag);
        const nameMaxW = rowW - tagW - 8;
        const lines = Math.max(1, wrapLines(def.item.name, nameMaxW, 11.5).length);
        const h = Math.max(20, lines * 16 + 4);
        members.push({ kind: def.kind, item: def.item, x: rowX, y, w: rowW, h, lines });
        y += h;
    }

    let invariants: InvariantsRegionLayout | undefined;
    const rules = (aggregate.invariants ?? []).map((rule) => String(rule)).filter((rule) => rule.trim() !== "");
    if (rules.length > 0) {
        y += 3;
        const dividerY = y;
        y += 1;
        y += 13;
        const invY = y;
        let invH = 11;
        const laidOutRules = rules.map((text) => {
            const wrapped = wrapLines(`• ${text}`, rowW, 10.5);
            invH += wrapped.length * 14;
            return { text, lines: wrapped };
        });
        invariants = {
            x: rowX,
            y: invY,
            w: rowW,
            h: invH,
            dividerX: 1,
            dividerY,
            dividerW: 214,
            rules: laidOutRules
        };
        y = invY + invH;
    }

    let repository: RepositoryRegionLayout | undefined;
    const repoName = aggregate.repository?.name?.trim() ?? "";
    if (aggregate.repository && repoName !== "") {
        y += 4;
        const dividerY = y;
        y += 1;
        y += 7;
        const repoY = y;
        const repoCapW = capsuleWidth(labels.tagRepository);
        const nameMaxW = rowW - repoCapW - 6;
        const lines = Math.max(1, wrapLines(repoName, nameMaxW, 11.5).length);
        const h = Math.max(18, lines * 16 + 2);
        repository = {
            x: rowX,
            y: repoY,
            w: rowW,
            h,
            dividerX: 1,
            dividerY,
            dividerW: 214,
            lines,
            name: repoName
        };
        y = repoY + h;
    }

    const h = y + 8;
    return {
        aggregate,
        w: AW,
        h,
        headerH,
        titleLines,
        rootTag: { x: AW - rootTagW - 8, y: 7, w: rootTagW, h: rootTagH },
        members,
        invariants,
        repository
    };
}

function serviceLayout(service: DomainService, labels: DrawioLabels): { h: number; lines: number } {
    const lines = Math.max(1, wrapLines(service.name, DOMAIN_LAYOUT.SW - 20, 11.2).length);
    return { h: Math.max(48, 26 + lines * 14 + 8), lines };
}

function eventLayout(event: DomainEvent): { h: number; lines: number } {
    const wrapped = wrapMaxLines(event.name, DOMAIN_LAYOUT.EW - 42, 10.8, 2);
    return { h: Math.max(36, 25 + wrapped.length * 13 + 6), lines: wrapped.length };
}

/** Computes one context's band at origin (0,0); page packing translates it. */
function layoutBand(
    context: BoundedContext,
    model: Pick<Model, "aggregates" | "domainServices" | "aggregateReferences">,
    labels: DrawioLabels
): DomainBandLayout {
    const { PAD, HDR, AW, EW, SW, LANG_GAP, VGAP, EV_TOP, SVC_TOP, STACK_GAP, LOOSE_GAP, ROW_MAX } = DOMAIN_LAYOUT;

    const aggregates = (model.aggregates ?? []).filter((aggregate) => aggregate.contextId === context.id);
    const services = (model.domainServices ?? []).filter((service) => service.contextId === context.id);
    const aggregateIds = new Set(aggregates.map((aggregate) => aggregate.id));

    const anySvc = services.length > 0;
    const anyEvents = aggregates.some((aggregate) => (aggregate.events ?? []).length > 0);
    const leftW = anySvc ? SW + LANG_GAP : 0;
    const aggX = PAD + leftW;
    const evX = aggX + AW + LANG_GAP;
    const svcX = PAD;

    // Anchor = first id in uses[] that is an aggregate of this context.
    const anchorOf = new Map<string, string | null>();
    for (const service of services) {
        const anchor = (service.uses ?? []).find((id) => aggregateIds.has(id)) ?? null;
        anchorOf.set(service.id, anchor);
    }

    const cards: CardLayout[] = [];
    const events: EventNodeLayout[] = [];
    const anchoredServices: ServiceNodeLayout[] = [];
    const looseServices: ServiceNodeLayout[] = [];
    const emitEdges: { aggId: string; eventId: string }[] = [];
    const useEdges: { serviceId: string; aggregateId: string }[] = [];

    let curY = HDR + 8;
    let contentBottom = 0;
    let contentRight = 0;

    for (const aggregate of aggregates) {
        const cardCore = layoutCard(aggregate, labels);
        const card: CardLayout = { ...cardCore, x: aggX, y: curY };
        cards.push(card);

        const cardBottom = curY + card.h;

        // Events stack (right column), top-aligned at card top + 10.
        let evY = curY + EV_TOP;
        let eventBottom = curY;
        const aggEvents = aggregate.events ?? [];
        aggEvents.forEach((event, index) => {
            const { h, lines } = eventLayout(event);
            events.push({ aggregate, event, x: evX, y: evY, w: EW, h, lines });
            emitEdges.push({ aggId: aggregate.id, eventId: event.id });
            evY += h + (index < aggEvents.length - 1 ? STACK_GAP : 0);
            eventBottom = evY;
        });
        if (aggEvents.length === 0) {
            eventBottom = curY;
        }

        // Anchored services stack (left column), top-aligned at card top + 20.
        let sY = curY + SVC_TOP;
        let stackBottom = curY;
        const anchored = services.filter((service) => anchorOf.get(service.id) === aggregate.id);
        anchored.forEach((service, index) => {
            const { h, lines } = serviceLayout(service, labels);
            anchoredServices.push({
                service,
                anchorAggregateId: aggregate.id,
                x: svcX,
                y: sY,
                w: SW,
                h,
                lines
            });
            useEdges.push({ serviceId: service.id, aggregateId: aggregate.id });
            sY += h + (index < anchored.length - 1 ? STACK_GAP : 0);
            stackBottom = sY;
        });
        if (anchored.length === 0) {
            stackBottom = curY;
        }

        const blockBottom = Math.max(cardBottom, eventBottom, stackBottom);
        contentBottom = Math.max(contentBottom, blockBottom);
        contentRight = Math.max(contentRight, aggX + AW + (aggEvents.length > 0 ? LANG_GAP + EW : 0));
        curY = blockBottom + VGAP;
    }

    // Unanchored services go to a bottom row (wrapping past ROW_MAX - 2×PAD).
    const loose = services.filter((service) => anchorOf.get(service.id) === null);
    if (loose.length > 0) {
        let rowY = aggregates.length > 0 ? contentBottom + VGAP : HDR + 8;
        let x = PAD;
        let rowMaxH = 0;
        const looseLimit = ROW_MAX - 2 * PAD;
        for (const service of loose) {
            const { h, lines } = serviceLayout(service, labels);
            if (x !== PAD && x + SW > looseLimit) {
                rowY += rowMaxH + STACK_GAP;
                x = PAD;
                rowMaxH = 0;
            }
            looseServices.push({
                service,
                anchorAggregateId: null,
                x,
                y: rowY,
                w: SW,
                h,
                lines
            });
            contentRight = Math.max(contentRight, x + SW);
            rowMaxH = Math.max(rowMaxH, h);
            x += SW + LOOSE_GAP;
        }
        contentBottom = Math.max(contentBottom, rowY + rowMaxH);
    }

    // All services in domainServices[] relative order for stable cell output.
    const serviceOrder = new Map(services.map((service, index) => [service.id, index]));
    const allServices = [...anchoredServices, ...looseServices].sort(
        (a, b) => (serviceOrder.get(a.service.id) ?? 0) - (serviceOrder.get(b.service.id) ?? 0)
    );

    // Aggregate references: merge duplicates per ordered (from, to) pair.
    const refsByPair = new Map<string, { first: AggregateReference; labels: string[] }>();
    for (const reference of model.aggregateReferences ?? []) {
        if (reference.contextId !== context.id) {
            continue;
        }
        if (!aggregateIds.has(reference.fromAggregateId) || !aggregateIds.has(reference.toAggregateId)) {
            continue;
        }
        if (reference.fromAggregateId === reference.toAggregateId) {
            continue;
        }
        const key = `${reference.fromAggregateId}\u0000${reference.toAggregateId}`;
        const existing = refsByPair.get(key);
        if (existing) {
            existing.labels.push(reference.label ?? "");
        } else {
            refsByPair.set(key, { first: reference, labels: [reference.label ?? ""] });
        }
    }
    const position = new Map(aggregates.map((aggregate, index) => [aggregate.id, index]));
    const hasAnchoredService = anchoredServices.length > 0;
    const defaultSide: "left" | "right" = hasAnchoredService && !anyEvents ? "left" : "right";
    const refEntries = Array.from(refsByPair.values());
    // When two aggregates reference each other, the first direction keeps the
    // standard route (straight for neighbours, orthogonal detour otherwise) and
    // the reverse direction is drawn as an orthogonal detour on the opposite
    // side, so the two edges and their labels never overlap.
    const unorderedKey = (a: string, b: string): string => (a <= b ? `${a}\u0000${b}` : `${b}\u0000${a}`);
    const directionKeys = new Set(
        refEntries.map((entry) => `${entry.first.fromAggregateId}\u0000${entry.first.toAggregateId}`)
    );
    const routedPairs = new Set<string>();
    const refEdges: RefEdgeLayout[] = [];
    for (const { first, labels: refLabels } of refEntries) {
        const fromIndex = position.get(first.fromAggregateId) ?? 0;
        const toIndex = position.get(first.toAggregateId) ?? 0;
        const adjacent = Math.abs(fromIndex - toIndex) === 1;
        const unordered = unorderedKey(first.fromAggregateId, first.toAggregateId);
        const hasReverse = directionKeys.has(`${first.toAggregateId}\u0000${first.fromAggregateId}`);
        let side: "left" | "right" = defaultSide;
        let detourAdjacent = adjacent;
        if (hasReverse && routedPairs.has(unordered)) {
            side = defaultSide === "right" ? "left" : "right";
            detourAdjacent = false;
        }
        routedPairs.add(unordered);
        refEdges.push({
            id: first.id,
            fromAggregateId: first.fromAggregateId,
            toAggregateId: first.toAggregateId,
            labels: refLabels,
            adjacent: detourAdjacent,
            side
        });
    }

    let width = contentRight + PAD;
    let height = contentBottom + PAD;

    // Container title wrapping fallback (§5.2 A12).
    const typeLabel = labels.typeLabel(context.type);
    const typeTagW = capsuleWidth(typeLabel);
    const typeTagH = 17;
    const titleText = `${context.name}${context.code && context.code.trim() !== "" ? ` ${context.code.trim()}` : ""}`;
    const titleMaxW = width - 12 - typeTagW - 20;
    const titleLines = Math.max(1, wrapLines(titleText, titleMaxW, 14.5).length);
    const delta = 17 * (titleLines - 1);
    const headerH = HDR + delta;
    if (delta > 0) {
        for (const card of cards) {
            card.y += delta;
        }
        for (const node of events) {
            node.y += delta;
        }
        for (const node of allServices) {
            node.y += delta;
        }
        height += delta;
    }

    return {
        context,
        x: 0,
        y: 0,
        w: width,
        h: height,
        headerH,
        titleLines,
        typeTag: { x: width - PAD - typeTagW, y: 10, w: typeTagW, h: typeTagH },
        cards,
        events,
        services: allServices,
        anchoredServices,
        looseServices,
        emitEdges,
        useEdges,
        refEdges
    };
}

/**
 * Domain model page layout: each context with content becomes a band; bands
 * are packed row by row (ROW_MAX = 1300) in contexts[] order, each band is a
 * three-column scene (services | aggregate cards stacked | events).
 */
export function layoutDomainModel(
    model: Pick<Model, "contexts" | "aggregates" | "domainServices" | "aggregateReferences">,
    options: { includeLegend: boolean; labels: DrawioLabels }
): DomainLayout {
    const { M, ROW_MAX, CGAP, RGAP, LEG_H, LEG_GAP, MIN_CONTENT_W } = DOMAIN_LAYOUT;
    const active = (model.contexts ?? []).filter(
        (context) =>
            (model.aggregates ?? []).some((aggregate) => aggregate.contextId === context.id) ||
            (model.domainServices ?? []).some((service) => service.contextId === context.id)
    );

    const bands = active.map((context) => layoutBand(context, model, options.labels));
    if (bands.length === 0) {
        return {
            pageW: 0,
            pageH: 0,
            contentW: 0,
            contentH: 0,
            includeLegend: options.includeLegend,
            bands: []
        };
    }

    interface Row {
        items: DomainBandLayout[];
        w: number;
        h: number;
    }
    const rows: Row[] = [];
    let current: Row = { items: [], w: 0, h: 0 };
    for (const band of bands) {
        const add = current.items.length > 0 ? CGAP + band.w : band.w;
        if (current.items.length > 0 && current.w + add > ROW_MAX) {
            rows.push(current);
            current = { items: [], w: 0, h: 0 };
        }
        current.w += current.items.length > 0 ? CGAP + band.w : band.w;
        current.h = Math.max(current.h, band.h);
        current.items.push(band);
    }
    if (current.items.length > 0) {
        rows.push(current);
    }

    const rowMaxW = Math.max(...rows.map((row) => row.w));
    const contentW = Math.max(rowMaxW, MIN_CONTENT_W);
    const contentH = rows.reduce((sum, row) => sum + row.h, 0) + RGAP * (rows.length - 1);
    const pageW = contentW + 2 * M;
    const pageH = M + contentH + (options.includeLegend ? LEG_GAP + LEG_H : 0) + M;

    let y = M;
    for (const row of rows) {
        let x = M;
        for (const band of row.items) {
            band.x = x;
            band.y = y;
            x += band.w + CGAP;
        }
        y += row.h + RGAP;
    }

    return {
        pageW,
        pageH,
        contentW,
        contentH,
        includeLegend: options.includeLegend,
        legend: options.includeLegend
            ? { x: M, y: M + contentH + LEG_GAP, w: contentW, h: LEG_H }
            : undefined,
        bands
    };
}
