import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { normalizeModel } from "@/model/ddd/normalize";
import { createEmptyModel, type Model, RELATION_PATTERNS } from "@/model/ddd/types";
import { CONTEXT_MAP_PAGE_ID, buildContextMapPage, contextNodeValue } from "@/model/drawio/contextMap";
import { contextNameFontSize, layoutContextMap } from "@/model/drawio/layout";
import { getLabels } from "@/model/drawio/labels";
import { PATTERN_STYLE, relationshipEdgeStyle } from "@/model/drawio/styles";
import { validateDrawioXml } from "@/model/drawio/validateXml";
import { buildMxfile } from "@/model/drawio/xml";
import { sampleModel } from "./helpers";

function mapXml(model: Model, includeLegend = true): string {
    const labels = getLabels("zh");
    const page = buildContextMapPage(model, { includeLegend, labels });
    return buildMxfile({
        modified: "2026-12-16T03:30:00.000Z",
        diagrams: [page]
    });
}

function cellsOf(xml: string): Element[] {
    const doc = new DOMParser().parseFromString(xml, "text/xml");
    return Array.from(doc.querySelectorAll("diagram > mxGraphModel > root > mxCell"));
}

describe("context map layout — sample model", () => {
    const model = sampleModel();
    const layout = layoutContextMap(model, { includeLegend: true });

    it("places upstream contexts on rank 0 and the downstream order context on rank 1", () => {
        const byId = new Map(layout.nodes.map((node) => [node.context.id, node]));
        expect(byId.get("ctx-order")?.rank).toBe(1);
        expect(byId.get("ctx-catalog")?.rank).toBe(0);
        expect(byId.get("ctx-inventory")?.rank).toBe(0);
        expect(byId.get("ctx-payment")?.rank).toBe(0);
        // Rank 0 keeps contexts[] order and is centred: layer width 3*216+2*92 = 832.
        expect([byId.get("ctx-catalog")?.x, byId.get("ctx-inventory")?.x, byId.get("ctx-payment")?.x]).toEqual([
            40, 348, 656
        ]);
        expect(byId.get("ctx-catalog")?.y).toBe(40);
        // Rank 1 is centred inside diagW 832: x = 40 + (832-216)/2 = 348, y = 40 + 188 = 228.
        expect(byId.get("ctx-order")?.x).toBe(348);
        expect(byId.get("ctx-order")?.y).toBe(228);
        for (const node of layout.nodes) {
            expect([node.w, node.h, node.fontSize]).toEqual([216, 92, 15]);
        }
    });

    it("derives the hard-asserted page size 912×530", () => {
        expect(layout.diagW).toBe(832);
        expect(layout.diagH).toBe(280);
        expect(layout.contentW).toBe(832);
        expect(layout.pageW).toBe(912);
        expect(layout.pageH).toBe(530);
        expect(layout.legend).toEqual({ x: 40, y: 40 + 280 + 28, w: 468, h: 142 });
    });

    it("keeps the symmetric relationship out of layering but still draws its edge", () => {
        const patterns = layout.edges.map((item) => [item.relationship.id, item.pattern]);
        expect(patterns).toEqual([
            ["rel-1", "CUSTOMER_SUPPLIER"],
            ["rel-2", "ANTICORRUPTION_LAYER"],
            ["rel-3", "OPEN_HOST_SERVICE"],
            ["rel-4", "SHARED_KERNEL"]
        ]);
    });
});

describe("context map layout — rules and edge cases", () => {
    it("handles an empty graph, isolated contexts and legend toggling", () => {
        const empty = layoutContextMap(createEmptyModel("x"), { includeLegend: false });
        expect(empty.nodes).toEqual([]);
        expect([empty.pageW, empty.pageH]).toEqual([640, 80]);
        expect(empty.legend).toBeUndefined();

        const isolated = createEmptyModel("iso");
        isolated.contexts = [
            { id: "a", name: "A", type: "CORE" },
            { id: "b", name: "B", type: "GENERIC" }
        ];
        const withLegend = layoutContextMap(isolated, { includeLegend: true });
        // diagW = 524 < min contentW 560, so the row is centred: x0 = 40 + 18 = 58.
        expect(withLegend.nodes.map((node) => [node.context.id, node.rank, node.x, node.y])).toEqual([
            ["a", 0, 58, 40],
            ["b", 0, 366, 40]
        ]);
        // contentW = max(556, 468, 560) = 560 → pageW 640; pageH = 40 + 92 + 170 + 40 = 342.
        expect(withLegend.pageW).toBe(640);
        expect(withLegend.pageH).toBe(342);
        const noLegend = layoutContextMap(isolated, { includeLegend: false });
        expect(noLegend.pageW).toBe(640);
        expect(noLegend.pageH).toBe(172);
        expect(noLegend.legend).toBeUndefined();
    });

    it("protects against cycles in directed relationships", () => {
        const model = createEmptyModel("cycle");
        model.contexts = [
            { id: "a", name: "A", type: "CORE" },
            { id: "b", name: "B", type: "SUPPORTING" },
            { id: "c", name: "C", type: "GENERIC" }
        ];
        model.relationships = [
            { id: "ab", fromContextId: "a", toContextId: "b", pattern: "CUSTOMER_SUPPLIER" },
            { id: "bc", fromContextId: "b", toContextId: "c", pattern: "CONFORMIST" },
            { id: "ca", fromContextId: "c", toContextId: "a", pattern: "OPEN_HOST_SERVICE" }
        ];
        const layout = layoutContextMap(model, { includeLegend: false });
        for (const node of layout.nodes) {
            expect(Number.isFinite(node.rank)).toBe(true);
            expect(node.rank).toBeGreaterThanOrEqual(0);
        }
        expect(layout.nodes.every((node) => Number.isFinite(node.x) && Number.isFinite(node.y))).toBe(true);
    });

    it("treats symmetric patterns as non-directional and ignores invalid edges", () => {
        const model = createEmptyModel("sym");
        model.contexts = [
            { id: "a", name: "A", type: "CORE" },
            { id: "b", name: "B", type: "SUPPORTING" }
        ];
        model.relationships = [
            { id: "p", fromContextId: "a", toContextId: "b", pattern: "PARTNERSHIP" },
            { id: "sk", fromContextId: "a", toContextId: "b", pattern: "SHARED_KERNEL" },
            { id: "sw", fromContextId: "b", toContextId: "a", pattern: "SEPARATE_WAYS" },
            { id: "bad", fromContextId: "a", toContextId: "missing", pattern: "CUSTOMER_SUPPLIER" },
            { id: "self", fromContextId: "a", toContextId: "a", pattern: "CONFORMIST" }
        ];
        const layout = layoutContextMap(model, { includeLegend: false });
        expect(layout.nodes.map((node) => node.rank)).toEqual([0, 0]);
        expect(layout.edges.map((item) => item.relationship.id)).toEqual(["p", "sk", "sw"]);
    });

    it("shrinks long context names down to the 10.5px floor", () => {
        expect(contextNameFontSize("订单")).toBe(15);
        expect(contextNameFontSize("订单 Ordering")).toBe(15);
        const medium = contextNameFontSize("这是一个稍微长一点的上下文名称");
        expect(medium).toBeGreaterThan(10.5);
        expect(medium).toBeLessThan(15);
        const veryLong = contextNameFontSize("这是一个非常非常非常非常非常非常非常非常长的上下文名称用于测试缩字号下限逻辑");
        expect(veryLong).toBe(10.5);
        const nodeValue = contextNodeValue(
            {
                context: { id: "c", name: "一个非常非常非常非常非常非常非常非常长的上下文名称", type: "GENERIC" },
                rank: 0,
                x: 0,
                y: 0,
                w: 216,
                h: 92,
                fontSize: 10.5
            },
            getLabels("zh")
        );
        expect(nodeValue).toContain("font-size:10.5px");
        expect(nodeValue).toContain("通用域");
        expect(nodeValue).not.toContain("<br><span");
    });
});

describe("context map cells", () => {
    const model = sampleModel();
    const labels = getLabels("zh");
    const page = buildContextMapPage(model, { includeLegend: true, labels });

    it("emits one node per context, one edge per relationship and the legend cells", () => {
        const xml = mapXml(model, true);
        const cells = cellsOf(xml);
        const ids = cells.map((cell) => cell.getAttribute("id"));
        expect(new Set(ids).size).toBe(ids.length);
        expect(ids).toContain("ctx-ctx-order");
        expect(ids).toContain("ctx-ctx-catalog");
        expect(ids).toContain("rel-rel-1");
        expect(ids).toContain("legend-box");
        expect(ids).toContain("leg-note");
        for (const pattern of RELATION_PATTERNS) {
            expect(ids).toContain(`leg-line-${pattern}`);
            expect(ids).toContain(`leg-text-${pattern}`);
        }
        expect(validateDrawioXml(xml)).toEqual([]);
    });

    it("renders the context node HTML (type capsule, name, optional code)", () => {
        const xml = mapXml(model, false);
        const cell = cellsOf(xml).find((item) => item.getAttribute("id") === "ctx-ctx-order");
        const value = cell?.getAttribute("value") ?? "";
        expect(value).toContain("核心域");
        expect(value).toContain("#6c8ebf");
        expect(value).toContain("<b style=\"font-size:15px\">订单</b>");
        expect(value).toContain("Ordering");
        expect(cell?.getAttribute("style")).toContain("fillColor=#dae8fc;strokeColor=#6c8ebf;strokeWidth=1.5;");
        expect(cell?.getAttribute("style")).toContain("arcSize=12;");
        const geometry = cell?.querySelector("mxGeometry");
        expect([geometry?.getAttribute("width"), geometry?.getAttribute("height")]).toEqual(["216", "92"]);
    });

    it("draws relationship edges downstream → upstream with pattern styles and two-line labels", () => {
        const xml = mapXml(model, false);
        const cells = cellsOf(xml);
        const rel1 = cells.find((item) => item.getAttribute("id") === "rel-rel-1");
        expect(rel1?.getAttribute("source")).toBe("ctx-ctx-order");
        expect(rel1?.getAttribute("target")).toBe("ctx-ctx-catalog");
        expect(rel1?.getAttribute("parent")).toBe("1");
        expect(rel1?.getAttribute("value")).toBe(
            '客户-供应商 C/S<br><span style="font-size:10px;color:#5f6368">查询商品与价格</span>'
        );
        expect(rel1?.getAttribute("style")).toContain("edgeStyle=none;");
        expect(rel1?.getAttribute("style")).toContain("endArrow=blockThin;endFill=1;");
        expect(rel1?.getAttribute("style")).toContain("startArrow=none;startFill=1;");
        expect(rel1?.getAttribute("style")).toContain("strokeColor=#6c8ebf;");
        expect(rel1?.getAttribute("style")).toContain("strokeWidth=1.5;");
        // SHARED_KERNEL: no arrows, solid, #d79b00.
        const rel4 = cells.find((item) => item.getAttribute("id") === "rel-rel-4");
        expect(rel4?.getAttribute("style")).toContain("startArrow=none;startFill=1;");
        expect(rel4?.getAttribute("style")).toContain("endArrow=none;endFill=1;");
        expect(rel4?.getAttribute("style")).toContain("strokeColor=#d79b00;");
        // ANTICORRUPTION_LAYER: 2.5px red stroke.
        const rel2 = cells.find((item) => item.getAttribute("id") === "rel-rel-2");
        expect(rel2?.getAttribute("style")).toContain("strokeWidth=2.5;strokeColor=#b85450;");
    });

    it("defines all eight pattern styles with the exact colours, widths, dashes and arrows", () => {
        expect(PATTERN_STYLE.PARTNERSHIP).toMatchObject({ color: "#666666", width: 1.5, dashed: false, startArrow: true, endArrow: true });
        expect(PATTERN_STYLE.SHARED_KERNEL).toMatchObject({ color: "#d79b00", width: 1.5, dashed: false, startArrow: false, endArrow: false });
        expect(PATTERN_STYLE.CUSTOMER_SUPPLIER).toMatchObject({ color: "#6c8ebf", width: 1.5, dashed: false, directed: true });
        expect(PATTERN_STYLE.CONFORMIST).toMatchObject({ color: "#9673a6", width: 1.5, dashed: false });
        expect(PATTERN_STYLE.ANTICORRUPTION_LAYER).toMatchObject({ color: "#b85450", width: 2.5, dashed: false });
        expect(PATTERN_STYLE.OPEN_HOST_SERVICE).toMatchObject({ color: "#82b366", width: 1.5, dashed: false });
        expect(PATTERN_STYLE.PUBLISHED_LANGUAGE).toMatchObject({ color: "#82b366", width: 1.5, dashed: true });
        expect(PATTERN_STYLE.SEPARATE_WAYS).toMatchObject({ color: "#666666", width: 1.5, dashed: true, startArrow: false, endArrow: false });
        expect(relationshipEdgeStyle("PUBLISHED_LANGUAGE")).toContain("dashed=1;dashPattern=5 4;");
        expect(relationshipEdgeStyle("PARTNERSHIP")).toContain("startArrow=blockThin;");
        expect(relationshipEdgeStyle("PARTNERSHIP")).toContain("endArrow=blockThin;");
        expect(relationshipEdgeStyle("SEPARATE_WAYS")).not.toContain("blockThin");
    });

    it("places the legend box below the diagram with 2 columns × 4 rows of sample lines", () => {
        const xml = mapXml(model, true);
        const cells = cellsOf(xml);
        const box = cells.find((item) => item.getAttribute("id") === "legend-box");
        const geometry = box?.querySelector("mxGeometry");
        expect([geometry?.getAttribute("x"), geometry?.getAttribute("y"), geometry?.getAttribute("width"), geometry?.getAttribute("height")]).toEqual([
            "40", "348", "468", "142"
        ]);
        // Column 1 row 1 = PARTNERSHIP: sx = 40+12 = 52, ly = 348+42 = 390.
        const line = cells.find((item) => item.getAttribute("id") === "leg-line-PARTNERSHIP");
        const points = Array.from(line?.querySelectorAll("mxPoint") ?? []);
        expect(points.map((point) => [point.getAttribute("x"), point.getAttribute("y"), point.getAttribute("as")])).toEqual([
            ["52", "390", "sourcePoint"],
            ["98", "390", "targetPoint"]
        ]);
        const text = cells.find((item) => item.getAttribute("id") === "leg-text-PARTNERSHIP");
        expect(text?.getAttribute("value")).toBe("合作关系");
        const textGeometry = text?.querySelector("mxGeometry");
        expect([textGeometry?.getAttribute("x"), textGeometry?.getAttribute("y"), textGeometry?.getAttribute("width"), textGeometry?.getAttribute("height")]).toEqual([
            "106", "380", "150", "20"
        ]);
        // Column 2 starts at x = 40 + 12 + (468-24)/2 = 274; row 1 keeps ly 390.
        const col2 = cells.find((item) => item.getAttribute("id") === "leg-line-ANTICORRUPTION_LAYER");
        const col2Points = Array.from(col2?.querySelectorAll("mxPoint") ?? []);
        expect(col2Points[0]?.getAttribute("x")).toBe("274");
        expect(cells.find((item) => item.getAttribute("id") === "leg-note")?.getAttribute("value")).toContain("下游（消费方）");
    });

    it("omits legend cells when includeLegend is false", () => {
        const xml = mapXml(model, false);
        const ids = cellsOf(xml).map((cell) => cell.getAttribute("id"));
        expect(ids).not.toContain("legend-box");
        expect(ids.some((id) => id?.startsWith("leg-"))).toBe(false);
        expect(ids).toContain("ctx-ctx-order");
    });

    it("is deterministic", () => {
        expect(mapXml(model, true)).toBe(mapXml(model, true));
        expect(page.id).toBe(CONTEXT_MAP_PAGE_ID);
    });
});
