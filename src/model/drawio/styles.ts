import type { ContextType, RelationPattern } from "@/model/ddd/types";

export interface TypeStyle {
    /** Type light fill (context node fill / aggregate title band fill). */
    fill: string;
    /** Container tint (context band background). */
    tint: string;
    /** Type stroke (borders, capsules). */
    stroke: string;
    /** Deep type colour for band titles. */
    dark: string;
}

export const TYPE_STYLE: Record<ContextType, TypeStyle> = {
    CORE: { fill: "#dae8fc", tint: "#f2f7fe", stroke: "#6c8ebf", dark: "#2a5687" },
    SUPPORTING: { fill: "#d5e8d4", tint: "#f3f9f1", stroke: "#82b366", dark: "#3f6b34" },
    GENERIC: { fill: "#f5f5f5", tint: "#fafafa", stroke: "#808080", dark: "#525252" }
};

export interface PatternStyle {
    color: string;
    width: number;
    dashed: boolean;
    /** true for directional patterns (they take part in layering). */
    directed: boolean;
    startArrow: boolean;
    endArrow: boolean;
}

/** The eight context-mapping patterns, in legend order (column 1 then 2). */
export const PATTERN_ORDER: readonly RelationPattern[] = [
    "PARTNERSHIP",
    "SHARED_KERNEL",
    "CUSTOMER_SUPPLIER",
    "CONFORMIST",
    "ANTICORRUPTION_LAYER",
    "OPEN_HOST_SERVICE",
    "PUBLISHED_LANGUAGE",
    "SEPARATE_WAYS"
];

export const PATTERN_STYLE: Record<RelationPattern, PatternStyle> = {
    PARTNERSHIP: { color: "#666666", width: 1.5, dashed: false, directed: false, startArrow: true, endArrow: true },
    SHARED_KERNEL: { color: "#d79b00", width: 1.5, dashed: false, directed: false, startArrow: false, endArrow: false },
    CUSTOMER_SUPPLIER: { color: "#6c8ebf", width: 1.5, dashed: false, directed: true, startArrow: false, endArrow: true },
    CONFORMIST: { color: "#9673a6", width: 1.5, dashed: false, directed: true, startArrow: false, endArrow: true },
    ANTICORRUPTION_LAYER: { color: "#b85450", width: 2.5, dashed: false, directed: true, startArrow: false, endArrow: true },
    OPEN_HOST_SERVICE: { color: "#82b366", width: 1.5, dashed: false, directed: true, startArrow: false, endArrow: true },
    PUBLISHED_LANGUAGE: { color: "#82b366", width: 1.5, dashed: true, directed: true, startArrow: false, endArrow: true },
    SEPARATE_WAYS: { color: "#666666", width: 1.5, dashed: true, directed: false, startArrow: false, endArrow: false }
};

export const UNKNOWN_PATTERN_STYLE: PatternStyle = PATTERN_STYLE.CUSTOMER_SUPPLIER;

export function patternStyle(pattern: string): PatternStyle {
    return PATTERN_STYLE[pattern as RelationPattern] ?? UNKNOWN_PATTERN_STYLE;
}

// ---- Palette constants (single source for cell HTML) ----

export const PALETTE = {
    ink: "#1f2328",
    secondary: "#5f6368",
    invariantText: "#3c4043",
    legendBorder: "#c9d1d9",
    eventFill: "#fff2cc",
    eventStroke: "#d6b656",
    eventTag: "#8a6d1a",
    serviceFill: "#ffe6cc",
    serviceStroke: "#d79b00",
    serviceTag: "#9a5b00",
    referenceStroke: "#6c8ebf",
    referenceText: "#2a5687",
    entityCapBg: "#f1f3f5",
    entityCapBorder: "#d5dae0",
    entityCapText: "#5f6368",
    repoCapBg: "#e1d5e7",
    repoCapBorder: "#9673a6",
    repoCapText: "#5b3a6e"
} as const;

// ---- Element style strings (technical plan v1.5 §4.3) ----

export function contextNodeStyle(type: ContextType): string {
    const t = TYPE_STYLE[type] ?? TYPE_STYLE.GENERIC;
    return `rounded=1;whiteSpace=wrap;html=1;arcSize=12;fillColor=${t.fill};strokeColor=${t.stroke};strokeWidth=1.5;fontColor=${PALETTE.ink};`;
}

export function bandStyle(type: ContextType, headerH: number): string {
    const t = TYPE_STYLE[type] ?? TYPE_STYLE.GENERIC;
    return (
        `swimlane;whiteSpace=wrap;html=1;startSize=${headerH};horizontal=1;rounded=1;arcSize=14;` +
        `fillColor=${t.tint};swimlaneFillColor=${t.tint};strokeColor=${t.stroke};strokeWidth=1.5;` +
        `verticalAlign=top;align=left;spacingLeft=12;fontStyle=1;fontSize=14.5;fontColor=${t.dark};` +
        `container=1;collapsible=0;recursiveResize=0;`
    );
}

export function typeCapsuleStyle(type: ContextType): string {
    const t = TYPE_STYLE[type] ?? TYPE_STYLE.GENERIC;
    return `rounded=1;whiteSpace=wrap;html=1;arcSize=50;fillColor=${t.stroke};strokeColor=none;fontColor=#ffffff;fontSize=9.5;fontStyle=1;`;
}

export function cardStyle(type: ContextType, headerH: number): string {
    const t = TYPE_STYLE[type] ?? TYPE_STYLE.GENERIC;
    return (
        `swimlane;whiteSpace=wrap;html=1;startSize=${headerH};horizontal=1;rounded=1;arcSize=10;` +
        `fillColor=${t.fill};swimlaneFillColor=#ffffff;strokeColor=${t.stroke};strokeWidth=1.5;` +
        `align=left;spacingLeft=10;fontStyle=1;fontSize=13;fontColor=${PALETTE.ink};` +
        `container=1;collapsible=0;recursiveResize=0;`
    );
}

export function memberRowStyle(): string {
    return `text;html=1;whiteSpace=wrap;align=left;verticalAlign=middle;fontSize=11.5;fontColor=${PALETTE.ink};strokeColor=none;fillColor=none;`;
}

export function dividerStyle(type: ContextType): string {
    const t = TYPE_STYLE[type] ?? TYPE_STYLE.GENERIC;
    return `rounded=0;whiteSpace=wrap;html=1;fillColor=${t.stroke};opacity=40;strokeColor=none;`;
}

export function invariantsStyle(): string {
    return `text;html=1;whiteSpace=wrap;align=left;verticalAlign=top;fontSize=10.5;fontColor=${PALETTE.invariantText};strokeColor=none;fillColor=none;`;
}

export function repositoryStyle(): string {
    return `text;html=1;whiteSpace=wrap;align=left;verticalAlign=middle;fontSize=11.5;fontStyle=1;fontColor=${PALETTE.ink};strokeColor=none;fillColor=none;`;
}

export function eventStyle(): string {
    return (
        `shape=hexagon;perimeter=hexagonPerimeter2;whiteSpace=wrap;html=1;fixedSize=1;size=13;` +
        `fillColor=${PALETTE.eventFill};strokeColor=${PALETTE.eventStroke};strokeWidth=1.2;fontColor=${PALETTE.ink};`
    );
}

export function serviceStyle(): string {
    return (
        `rounded=1;whiteSpace=wrap;html=1;arcSize=14;fillColor=${PALETTE.serviceFill};strokeColor=${PALETTE.serviceStroke};` +
        `strokeWidth=1.2;align=left;spacingLeft=8;spacingRight=4;fontColor=${PALETTE.ink};`
    );
}

export function emitEdgeStyle(): string {
    return `edgeStyle=none;rounded=0;html=1;endArrow=blockThin;endFill=1;dashed=1;dashPattern=4 3;strokeColor=${PALETTE.eventStroke};fontSize=10;fontColor=${PALETTE.ink};labelBackgroundColor=#ffffff;`;
}

export function useEdgeStyle(): string {
    return `edgeStyle=none;rounded=0;html=1;endArrow=blockThin;endFill=1;dashed=1;dashPattern=4 3;strokeColor=${PALETTE.serviceStroke};fontSize=10;fontColor=${PALETTE.ink};labelBackgroundColor=#ffffff;`;
}

export function referenceEdgeStyle(options: { orthogonal?: boolean; side?: "left" | "right" } = {}): string {
    const base =
        `endArrow=blockThin;endFill=1;dashed=1;dashPattern=5 4;strokeColor=${PALETTE.referenceStroke};strokeWidth=1.6;` +
        `fontSize=10.5;fontColor=${PALETTE.referenceText};labelBackgroundColor=#ffffff;`;
    if (!options.orthogonal) {
        return `edgeStyle=none;rounded=0;html=1;${base}`;
    }
    const side = options.side ?? "right";
    const edge = side === "left" ? 0 : 1;
    return (
        `edgeStyle=orthogonalEdgeStyle;rounded=1;jettySize=16;html=1;${base}` +
        `exitX=${edge};exitY=0.5;entryX=${edge};entryY=0.5;`
    );
}

/** Relationship edge style for one of the eight patterns. */
export function relationshipEdgeStyle(pattern: string): string {
    const p = patternStyle(pattern);
    return (
        `edgeStyle=none;rounded=0;html=1;` +
        `endArrow=${p.endArrow ? "blockThin" : "none"};endFill=1;` +
        `startArrow=${p.startArrow ? "blockThin" : "none"};startFill=1;` +
        `strokeWidth=${p.width};strokeColor=${p.color};` +
        `${p.dashed ? "dashed=1;dashPattern=5 4;" : ""}` +
        `fontSize=11;fontColor=${PALETTE.ink};labelBackgroundColor=#ffffff;`
    );
}

export function legendBoxStyle(): string {
    return `rounded=1;whiteSpace=wrap;html=1;arcSize=8;fillColor=#ffffff;strokeColor=${PALETTE.legendBorder};align=left;verticalAlign=top;spacingLeft=10;spacingTop=4;fontSize=12;fontStyle=1;fontColor=${PALETTE.ink};`;
}

export function legendTextStyle(): string {
    return `text;html=1;align=left;verticalAlign=middle;fontSize=11;fontColor=${PALETTE.ink};strokeColor=none;fillColor=none;`;
}

export function legendNoteStyle(): string {
    return `text;html=1;align=left;verticalAlign=middle;fontSize=10.5;fontColor=${PALETTE.secondary};strokeColor=none;fillColor=none;`;
}

export function domainLegendStyle(): string {
    return `rounded=1;whiteSpace=wrap;html=1;arcSize=8;fillColor=#ffffff;strokeColor=${PALETTE.legendBorder};align=left;spacingLeft=10;fontSize=10.5;fontColor=${PALETTE.invariantText};`;
}
