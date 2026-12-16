import { describe, expect, it } from "vitest";
import { createEmptyModel, type Model } from "@/model/ddd/types";
import { DOMAIN_MODEL_PAGE_ID, buildDomainModelPage } from "@/model/drawio/domainModel";
import { DOMAIN_LAYOUT, layoutDomainModel } from "@/model/drawio/layout";
import { getLabels } from "@/model/drawio/labels";
import { validateDrawioXml } from "@/model/drawio/validateXml";
import { buildMxfile, escapeHtml } from "@/model/drawio/xml";
import { sampleModel, specialModel } from "./helpers";

function pageXml(model: Model, includeLegend = true, lang: "zh" | "en" = "zh"): string {
    const page = buildDomainModelPage(model, { includeLegend, labels: getLabels(lang) });
    return buildMxfile({ modified: "2026-12-16T03:30:00.000Z", diagrams: [page] });
}

function cellMap(xml: string): Map<string, Element> {
    const doc = new DOMParser().parseFromString(xml, "text/xml");
    const map = new Map<string, Element>();
    for (const cell of Array.from(doc.querySelectorAll("diagram > mxGraphModel > root > mxCell"))) {
        map.set(cell.getAttribute("id") ?? "", cell);
    }
    return map;
}

function geometryOf(cell: Element | undefined): { x: number; y: number; w: number; h: number } {
    const geometry = cell?.querySelector("mxGeometry");
    return {
        x: Number(geometry?.getAttribute("x")),
        y: Number(geometry?.getAttribute("y")),
        w: Number(geometry?.getAttribute("width")),
        h: Number(geometry?.getAttribute("height"))
    };
}

describe("domain model layout — sample model", () => {
    const model = sampleModel();
    const labels = getLabels("zh");
    const layout = layoutDomainModel(model, { includeLegend: true, labels });

    it("hits the hard-asserted scene widths 632 / 454 / 632 / 454 and page width 1194", () => {
        expect(layout.bands.map((band) => band.w)).toEqual([632, 454, 632, 454]);
        expect(layout.contentW).toBe(1114);
        expect(layout.pageW).toBe(1194);
        expect(layout.contentH).toBe(715);
        expect(layout.pageH).toBe(865);
        expect(layout.legend).toEqual({ x: 40, y: 40 + 715 + 26, w: 1114, h: 44 });
    });

    it("packs bands row by row (ROW_MAX 1300): [order, catalog] then [inventory, payment]", () => {
        const byId = new Map(layout.bands.map((band) => [band.context.id, band]));
        expect([byId.get("ctx-order")?.x, byId.get("ctx-order")?.y, byId.get("ctx-order")?.h]).toEqual([40, 40, 476]);
        expect([byId.get("ctx-catalog")?.x, byId.get("ctx-catalog")?.y, byId.get("ctx-catalog")?.h]).toEqual([700, 40, 195]);
        expect([byId.get("ctx-inventory")?.x, byId.get("ctx-inventory")?.y, byId.get("ctx-inventory")?.h]).toEqual([40, 544, 195]);
        expect([byId.get("ctx-payment")?.x, byId.get("ctx-payment")?.y, byId.get("ctx-payment")?.h]).toEqual([700, 544, 211]);
    });

    it("uses the three-column scene: services left, cards stacked middle, events right", () => {
        const order = layout.bands.find((band) => band.context.id === "ctx-order")!;
        expect(order.headerH).toBe(36);
        // leftW = SW + 42 = 178 → aggX = 16 + 178 = 194; evX = 194 + 216 + 42 = 452.
        expect(order.cards.map((card) => [card.aggregate.id, card.x, card.y, card.w, card.h])).toEqual([
            ["agg-order", 194, 44, 216, 223],
            ["agg-customer", 194, 44 + 223 + 58, 216, 135]
        ]);
        expect(order.events.map((event) => [event.event.id, event.x, event.y, event.w, event.h])).toEqual([
            ["ev-order-placed", 452, 54, 164, 57],
            ["ev-order-paid", 452, 54 + 57 + 10, 164, 44],
            ["ev-order-cancelled", 452, 54 + 57 + 10 + 44 + 10, 164, 57],
            ["ev-customer-registered", 452, 325 + 10, 164, 57]
        ]);
        expect(order.services.map((service) => [service.service.id, service.anchorAggregateId, service.x, service.y, service.w, service.h])).toEqual([
            ["svc-pricing", "agg-order", 16, 44 + 20, 136, 62]
        ]);
        // Catalog has no services: aggX = 16, evX = 16 + 216 + 42 = 274.
        const catalog = layout.bands.find((band) => band.context.id === "ctx-catalog")!;
        expect(catalog.cards[0].x).toBe(16);
        expect(catalog.cards[0].y).toBe(44);
        expect(catalog.events[0].x).toBe(274);
    });

    it("computes card internals: root tag, member rows, invariant and repository regions", () => {
        const order = layout.bands.find((band) => band.context.id === "ctx-order")!;
        const card = order.cards[0];
        expect(card.headerH).toBe(30);
        expect(card.titleLines).toBe(1);
        const orderLabelW = layout.bands[0].cards[0];
        expect(orderLabelW.rootTag.w).toBeGreaterThan(30);
        expect(orderLabelW.rootTag.h).toBe(16);
        expect(card.members.map((row) => [row.kind, row.item.id, row.x, row.y, row.w, row.h])).toEqual([
            ["entity", "ent-order-item", 10, 35, 196, 20],
            ["valueObject", "vo-address", 10, 55, 196, 20],
            ["valueObject", "vo-money", 10, 75, 196, 20],
            ["valueObject", "vo-status", 10, 95, 196, 20]
        ]);
        // Invariants: after members y=115; +3 gap → divider at 118; +1+13 → block at 132, h = 11 + 3*14 = 53.
        expect(card.invariants).toMatchObject({ x: 10, y: 132, w: 196, h: 53, dividerX: 1, dividerY: 118, dividerW: 214 });
        expect(card.invariants?.rules).toHaveLength(3);
        // After invariants y=185; +4 → divider at 189; +1+7 → repo row at 197, h 18 → cardH = 215 + 8 = 223.
        expect(card.repository).toMatchObject({ x: 10, y: 197, w: 196, h: 18, dividerX: 1, dividerY: 189, dividerW: 214 });
        expect(card.h).toBe(223);
    });
});

describe("domain model cells — sample model", () => {
    const model = sampleModel();
    const xml = pageXml(model, true, "zh");
    const cells = cellMap(xml);

    it("emits the nested hierarchy: band → type capsule / cards / events / services, cards → rows", () => {
        expect(cells.size).toBeGreaterThan(40);
        const expectParent = (id: string, parent: string): void => {
            expect(cells.get(id)?.getAttribute("parent"), id).toBe(parent);
        };
        expectParent("band-ctx-order", "1");
        expectParent("band-ctx-order-type", "band-ctx-order");
        expectParent("agg-agg-order", "band-ctx-order");
        expectParent("agg-agg-order-root", "agg-agg-order");
        expectParent("agg-agg-order-e-ent-order-item", "agg-agg-order");
        expectParent("agg-agg-order-vo-vo-address", "agg-agg-order");
        expectParent("div-agg-order-inv", "agg-agg-order");
        expectParent("inv-agg-order", "agg-agg-order");
        expectParent("div-agg-order-repo", "agg-agg-order");
        expectParent("agg-agg-order-repo", "agg-agg-order");
        expectParent("ev-ev-order-placed", "band-ctx-order");
        expectParent("svc-svc-pricing", "band-ctx-order");
        expectParent("edge-agg-order-ev-ev-order-placed", "band-ctx-order");
        expectParent("edge-svc-svc-pricing-agg-order", "band-ctx-order");
        expectParent("ref-ref-1", "band-ctx-order");
        expectParent("legend-domain", "1");
        expect(validateDrawioXml(xml)).toEqual([]);
    });

    it("writes band, capsule, card and row styles with the exact type tokens", () => {
        expect(cells.get("band-ctx-order")?.getAttribute("style")).toBe(
            "swimlane;whiteSpace=wrap;html=1;startSize=36;horizontal=1;rounded=1;arcSize=14;fillColor=#f2f7fe;swimlaneFillColor=#f2f7fe;strokeColor=#6c8ebf;strokeWidth=1.5;verticalAlign=top;align=left;spacingLeft=12;fontStyle=1;fontSize=14.5;fontColor=#2a5687;container=1;collapsible=0;recursiveResize=0;"
        );
        expect(cells.get("band-ctx-payment")?.getAttribute("style")).toContain(
            "fillColor=#fafafa;swimlaneFillColor=#fafafa;strokeColor=#808080;"
        );
        expect(cells.get("band-ctx-order-type")?.getAttribute("value")).toBe("核心域");
        expect(cells.get("band-ctx-order-type")?.getAttribute("style")).toContain(
            "arcSize=50;fillColor=#6c8ebf;strokeColor=none;fontColor=#ffffff;fontSize=9.5;fontStyle=1;"
        );
        expect(cells.get("agg-agg-order")?.getAttribute("style")).toBe(
            "swimlane;whiteSpace=wrap;html=1;startSize=30;horizontal=1;rounded=1;arcSize=10;fillColor=#dae8fc;swimlaneFillColor=#ffffff;strokeColor=#6c8ebf;strokeWidth=1.5;align=left;spacingLeft=10;fontStyle=1;fontSize=13;fontColor=#1f2328;container=1;collapsible=0;recursiveResize=0;"
        );
        expect(cells.get("agg-agg-order")?.getAttribute("value")).toBe("◆ 订单 Order");
        expect(cells.get("agg-agg-order-root")?.getAttribute("value")).toBe("聚合根");
        expect(cells.get("agg-agg-order-e-ent-order-item")?.getAttribute("value")).toBe(
            `<table style="width:100%;border-collapse:collapse"><tr><td style="font-size:11.5px;color:#1f2328;text-align:left">订单项 OrderItem</td><td style="text-align:right;white-space:nowrap"><span style="display:inline-block;padding:0 5px;border-radius:8px;background:#f1f3f5;border:1px solid #d5dae0;color:#5f6368;font-size:9.5px">实体</span></td></tr></table>`
        );
        expect(cells.get("agg-agg-order-vo-vo-address")?.getAttribute("value")).toContain(">值对象</span>");
        expect(cells.get("div-agg-order-inv")?.getAttribute("style")).toBe(
            "rounded=0;whiteSpace=wrap;html=1;fillColor=#6c8ebf;opacity=40;strokeColor=none;"
        );
        expect(cells.get("inv-agg-order")?.getAttribute("value")).toBe(
            '<div style="text-align:left;line-height:1.35"><span style="font-size:9.5px;font-weight:600;color:#5f6368">不变量</span><br>• 订单至少包含 1 个订单项<br>• 已支付订单不可修改商品或金额<br>• 订单总金额 = 各订单项小计之和</div>'
        );
        expect(cells.get("agg-agg-order-repo")?.getAttribute("value")).toBe(
            '<span style="display:inline-block;padding:0 5px;border-radius:8px;background:#e1d5e7;border:1px solid #9673a6;color:#5b3a6e;font-size:9.5px;font-weight:600">仓储</span> <b>OrderRepository</b>'
        );
        expect(geometryOf(cells.get("agg-agg-order"))).toEqual({ x: 194, y: 44, w: 216, h: 223 });
        expect(geometryOf(cells.get("agg-agg-order-repo"))).toEqual({ x: 10, y: 197, w: 196, h: 18 });
    });

    it("renders events, services and the three edge kinds", () => {
        const event = cells.get("ev-ev-order-placed");
        expect(geometryOf(event)).toEqual({ x: 452, y: 54, w: 164, h: 57 });
        expect(event?.getAttribute("style")).toBe(
            "shape=hexagon;perimeter=hexagonPerimeter2;whiteSpace=wrap;html=1;fixedSize=1;size=13;fillColor=#fff2cc;strokeColor=#d6b656;strokeWidth=1.2;fontColor=#1f2328;"
        );
        expect(event?.getAttribute("value")).toBe(
            '<div style="font-size:9px;color:#8a6d1a;line-height:1.2">领域事件</div><div style="font-size:10.8px;font-weight:600;line-height:1.25">订单已创建<br>OrderPlaced</div>'
        );
        const service = cells.get("svc-svc-pricing");
        expect(geometryOf(service)).toEqual({ x: 16, y: 64, w: 136, h: 62 });
        expect(service?.getAttribute("value")).toContain("领域服务</div>");
        expect(service?.getAttribute("value")).toContain("订单定价服务 PricingService");
        expect(service?.getAttribute("style")).toContain(
            "fillColor=#ffe6cc;strokeColor=#d79b00;strokeWidth=1.2;align=left;spacingLeft=8;spacingRight=4;"
        );

        const emit = cells.get("edge-agg-order-ev-ev-order-placed");
        expect(emit?.getAttribute("value")).toBe("发出");
        expect(emit?.getAttribute("source")).toBe("agg-agg-order");
        expect(emit?.getAttribute("target")).toBe("ev-ev-order-placed");
        expect(emit?.getAttribute("style")).toBe(
            "edgeStyle=none;rounded=0;html=1;endArrow=blockThin;endFill=1;dashed=1;dashPattern=4 3;strokeColor=#d6b656;fontSize=10;fontColor=#1f2328;labelBackgroundColor=#ffffff;"
        );
        const use = cells.get("edge-svc-svc-pricing-agg-order");
        expect(use?.getAttribute("value")).toBe("使用");
        expect(use?.getAttribute("style")).toContain("strokeColor=#d79b00;");
        expect(use?.getAttribute("source")).toBe("svc-svc-pricing");
        expect(use?.getAttribute("target")).toBe("agg-agg-order");
        // One use edge per service (only the anchor aggregate).
        const useEdges = Array.from(cells.keys()).filter((id) => id.startsWith("edge-svc-svc-pricing-"));
        expect(useEdges).toEqual(["edge-svc-svc-pricing-agg-order"]);

        // Sample: agg-order → agg-customer are adjacent while agg-stock is alone; ref-1 is adjacent → straight.
        const ref = cells.get("ref-ref-1");
        expect(ref?.getAttribute("value")).toBe("引用 · customerId");
        expect(ref?.getAttribute("source")).toBe("agg-agg-order");
        expect(ref?.getAttribute("target")).toBe("agg-agg-customer");
        expect(ref?.getAttribute("style")).toBe(
            "edgeStyle=none;rounded=0;html=1;endArrow=blockThin;endFill=1;dashed=1;dashPattern=5 4;strokeColor=#6c8ebf;strokeWidth=1.6;fontSize=10.5;fontColor=#2a5687;labelBackgroundColor=#ffffff;"
        );
    });

    it("uses relative geometries and puts the domain legend at the bottom", () => {
        const legend = cells.get("legend-domain");
        expect(geometryOf(legend)).toEqual({ x: 40, y: 781, w: 1114, h: 44 });
        expect(legend?.getAttribute("value")).toContain("<b>图例</b>　聚合卡片（聚合根 / 实体 / 值对象 / 不变量 / 仓储）");
        expect(legend?.getAttribute("style")).toContain(
            "fillColor=#ffffff;strokeColor=#c9d1d9;align=left;spacingLeft=10;fontSize=10.5;fontColor=#3c4043;"
        );
        const legendOff = pageXml(model, false, "zh");
        expect(cellMap(legendOff).has("legend-domain")).toBe(false);
        expect(legendOff).toContain('pageHeight="795"');
    });

    it("labels everything in English when lang=en", () => {
        const enXml = pageXml(model, true, "en");
        const enCells = cellMap(enXml);
        expect(enCells.get("band-ctx-order-type")?.getAttribute("value")).toBe("Core");
        expect(enCells.get("agg-agg-order-root")?.getAttribute("value")).toBe("Aggregate Root");
        expect(enCells.get("agg-agg-order-e-ent-order-item")?.getAttribute("value")).toContain(">Entity</span>");
        expect(enCells.get("agg-agg-order-vo-vo-address")?.getAttribute("value")).toContain(">Value Object</span>");
        expect(enCells.get("inv-agg-order")?.getAttribute("value")).toContain(">Invariants</span>");
        expect(enCells.get("agg-agg-order-repo")?.getAttribute("value")).toContain(">Repository</span>");
        expect(enCells.get("ev-ev-order-placed")?.getAttribute("value")).toContain(">Domain Event</div>");
        expect(enCells.get("svc-svc-pricing")?.getAttribute("value")).toContain(">Domain Service</div>");
        expect(enCells.get("edge-agg-order-ev-ev-order-placed")?.getAttribute("value")).toBe("emits");
        expect(enCells.get("edge-svc-svc-pricing-agg-order")?.getAttribute("value")).toBe("uses");
        expect(enCells.get("ref-ref-1")?.getAttribute("value")).toBe("references · customerId");
        expect(enCells.get("legend-domain")?.getAttribute("value")).toContain("<b>Legend</b>");
    });

    it("is deterministic and not affected by methods / attributes", () => {
        expect(pageXml(model, true, "zh")).toBe(pageXml(model, true, "zh"));
        const withMethods = structuredClone(model);
        withMethods.aggregates[0].methods = ["brandNewMethod(): void"];
        withMethods.aggregates[0].entities[0].methods = ["extra(): int"];
        withMethods.aggregates[0].valueObjects[0].methods = [];
        expect(pageXml(withMethods, true, "zh")).toBe(xml);
        const withoutMethods = structuredClone(model);
        for (const aggregate of withoutMethods.aggregates) {
            aggregate.methods = [];
            for (const entity of aggregate.entities) entity.methods = [];
            for (const vo of aggregate.valueObjects) vo.methods = [];
        }
        expect(pageXml(withoutMethods, true, "zh")).toBe(xml);
    });

    it("uses the page id domain-model", () => {
        const page = buildDomainModelPage(model, { includeLegend: true, labels: getLabels("zh") });
        expect(page.id).toBe(DOMAIN_MODEL_PAGE_ID);
    });
});

describe("domain model — fallback rules (special model)", () => {
    const model = specialModel();
    const labels = getLabels("zh");
    const layout = layoutDomainModel(model, { includeLegend: true, labels });
    const xml = pageXml(model, true, "zh");
    const cells = cellMap(xml);

    it("keeps the nested hierarchy valid with special characters throughout", () => {
        expect(validateDrawioXml(xml)).toEqual([]);
        const band = cells.get("band-c-risk");
        expect(band?.getAttribute("value")).toBe(
            '风控 &amp; &quot;合规&quot; &lt;v2&gt; <span style="font-size:11px;font-weight:400;color:#5f6368">Risk&lt;2&gt;</span>'
        );
        const order = cells.get("band-c-order");
        expect(order?.getAttribute("value")).toContain("订单&#39;s 上下文");
        const card = cells.get("agg-a-rule");
        expect(card?.getAttribute("value")).toBe("◆ 优惠规则 &quot;满减 &amp; 折扣&quot; &lt;Rule&gt;");
        expect(cells.get("agg-a-rule-vo-vo-money")?.getAttribute("value")).toContain("金额 &quot;Money&quot;");
        // Round-trip through XML + innerHTML.
        const doc = new DOMParser().parseFromString(xml, "text/xml");
        const raw = doc.querySelector('mxCell[id="agg-a-rule"]')?.getAttribute("value") ?? "";
        const div = document.createElement("div");
        div.innerHTML = raw;
        expect(div.textContent).toBe("◆ 优惠规则 \"满减 & 折扣\" <Rule>");
    });

    it("uses orthogonal detours for non-adjacent aggregate references, merges duplicates and ignores self references", () => {
        // a-rule(0) → a-tail(2) non-adjacent; labels merged in order.
        const forward = cells.get("ref-ref-nonadj");
        expect(forward?.getAttribute("value")).toBe("引用 · skuId<br>引用 · tailId");
        expect(forward?.getAttribute("source")).toBe("agg-a-rule");
        expect(forward?.getAttribute("target")).toBe("agg-a-tail");
        expect(forward?.getAttribute("style")).toBe(
            "edgeStyle=orthogonalEdgeStyle;rounded=1;jettySize=16;html=1;endArrow=blockThin;endFill=1;dashed=1;dashPattern=5 4;strokeColor=#6c8ebf;strokeWidth=1.6;fontSize=10.5;fontColor=#2a5687;labelBackgroundColor=#ffffff;exitX=1;exitY=0.5;entryX=1;entryY=0.5;"
        );
        // The duplicate second reference is merged into the first edge.
        expect(cells.has("ref-ref-nonadj-2")).toBe(false);
        // Reverse direction is a separate edge, no label → plain 引用. It is routed as an
        // orthogonal detour on the opposite (left) side so lines and labels never overlap
        // with the forward edge (M2 observation).
        const reverse = cells.get("ref-ref-rev");
        expect(reverse?.getAttribute("value")).toBe("引用");
        expect(reverse?.getAttribute("source")).toBe("agg-a-tail");
        expect(reverse?.getAttribute("target")).toBe("agg-a-rule");
        expect(reverse?.getAttribute("style")).toBe(
            "edgeStyle=orthogonalEdgeStyle;rounded=1;jettySize=16;html=1;endArrow=blockThin;endFill=1;dashed=1;dashPattern=5 4;strokeColor=#6c8ebf;strokeWidth=1.6;fontSize=10.5;fontColor=#2a5687;labelBackgroundColor=#ffffff;exitX=0;exitY=0.5;entryX=0;entryY=0.5;"
        );
        // Self references are ignored defensively.
        expect(cells.has("ref-ref-risk-selfcontext")).toBe(false);
    });

    it("routes a non-adjacent reference along the left side when the context has an anchored service and no events", () => {
        const custom = createEmptyModel("left");
        custom.contexts = [{ id: "c1", name: "C1", type: "CORE" }];
        custom.aggregates = [
            { id: "a1", contextId: "c1", name: "A1", entities: [], valueObjects: [], events: [], repository: null, invariants: [] },
            { id: "a2", contextId: "c1", name: "A2", entities: [], valueObjects: [], events: [], repository: null, invariants: [] },
            { id: "a3", contextId: "c1", name: "A3", entities: [], valueObjects: [], events: [], repository: null, invariants: [] }
        ];
        custom.domainServices = [{ id: "s1", contextId: "c1", name: "S1", uses: ["a1"] }];
        custom.aggregateReferences = [
            { id: "r13", contextId: "c1", fromAggregateId: "a1", toAggregateId: "a3", label: "skip" }
        ];
        const result = buildDomainModelPage(custom, { includeLegend: false, labels });
        const map = cellMap(buildMxfile({ modified: "t", diagrams: [result] }));
        const edge = map.get("ref-r13");
        expect(edge?.getAttribute("style")).toContain("edgeStyle=orthogonalEdgeStyle;");
        expect(edge?.getAttribute("style")).toContain("exitX=0;exitY=0.5;entryX=0;entryY=0.5;");
    });

    it("routes the reverse of a bidirectional reference pair on the opposite side (no overlapping lines/labels)", () => {
        const custom = createEmptyModel("bidirectional");
        custom.contexts = [{ id: "c1", name: "C1", type: "CORE" }];
        custom.aggregates = [
            { id: "a1", contextId: "c1", name: "A1", entities: [], valueObjects: [], events: [], repository: null, invariants: [] },
            { id: "a2", contextId: "c1", name: "A2", entities: [], valueObjects: [], events: [], repository: null, invariants: [] }
        ];
        custom.aggregateReferences = [
            { id: "r12", contextId: "c1", fromAggregateId: "a1", toAggregateId: "a2", label: "fwd" },
            { id: "r21", contextId: "c1", fromAggregateId: "a2", toAggregateId: "a1", label: "rev" }
        ];
        const result = buildDomainModelPage(custom, { includeLegend: false, labels });
        const xml = buildMxfile({ modified: "t", diagrams: [result] });
        const map = cellMap(xml);
        // Adjacent forward reference stays a straight edge.
        expect(map.get("ref-r12")?.getAttribute("style")).toContain("edgeStyle=none;");
        // Reverse takes the opposite-side orthogonal detour (default side right → left).
        expect(map.get("ref-r21")?.getAttribute("style")).toContain("edgeStyle=orthogonalEdgeStyle;");
        expect(map.get("ref-r21")?.getAttribute("style")).toContain("exitX=0;exitY=0.5;entryX=0;entryY=0.5;");
        expect(validateDrawioXml(xml)).toEqual([]);
    });

    it("wraps and ellipsizes long event names to at most two lines", () => {
        const midBand = layout.bands.find((band) => band.context.id === "c-order")!;
        const evMid = midBand.events.find((node) => node.event.id === "ev-mid")!;
        expect(evMid.lines).toBe(2);
        // evH = 25 + 2*13 + 6 = 57.
        expect(evMid.h).toBe(57);
        const value = cells.get("ev-ev-mid")?.getAttribute("value") ?? "";
        expect(value).toContain("…");
        expect((value.match(/<br>/g) ?? []).length).toBe(1); // tag line break + name line break
    });

    it("sizes a two-line card title band as 47px and long invariant text by wrapped lines", () => {
        const ruleBand = layout.bands.find((band) => band.context.id === "c-order")!;
        const card = ruleBand.cards.find((item) => item.aggregate.id === "a-rule")!;
        // Name: 优惠规则 "满减 & 折扣" <Rule> at 13px with maxW = 216-22-rootTagW-16.
        expect(card.titleLines).toBeGreaterThanOrEqual(2);
        expect(card.headerH).toBe(17 * card.titleLines + 13);
        expect(cells.get("agg-a-rule")?.getAttribute("style")).toContain(`startSize=${card.headerH};`);
        expect(card.invariants?.rules[0].lines.length).toBeGreaterThanOrEqual(1);
        const expectedInvH = 11 + card.invariants!.rules.reduce((sum, rule) => sum + rule.lines.length * 14, 0);
        expect(card.invariants?.h).toBe(expectedInvH);
    });

    it("places unanchored services in the bottom row and wraps them past 1268px", () => {
        const riskBand = layout.bands.find((band) => band.context.id === "c-risk")!;
        expect(riskBand.anchoredServices.map((node) => node.service.id)).toEqual(["svc-check"]);
        expect(riskBand.looseServices.map((node) => node.service.id)).toEqual(["svc-loose"]);
        const loose = riskBand.looseServices[0];
        // Loose row starts at contentBottom + VGAP of the anchored block, x = PAD.
        expect(loose.x).toBe(DOMAIN_LAYOUT.PAD);
        expect(loose.y).toBeGreaterThan(44);

        const many = createEmptyModel("loose");
        many.contexts = [{ id: "c1", name: "C1", type: "GENERIC" }];
        many.domainServices = Array.from({ length: 10 }, (_, index) => ({
            id: `svc-${index}`,
            contextId: "c1",
            name: `服务 ${index}`,
            uses: []
        }));
        const manyLayout = layoutDomainModel(many, { includeLegend: false, labels });
        const band = manyLayout.bands[0];
        const ys = new Set(band.looseServices.map((node) => node.y));
        expect(ys.size).toBe(2);
        // 8 per row: x = 16 + 7*150 = 1066; the 9th wraps.
        expect(band.looseServices.map((node) => node.x)).toEqual([
            16, 166, 316, 466, 616, 766, 916, 1066, 16, 166
        ]);
        for (const node of band.looseServices) {
            expect(node.x + node.w).toBeLessThanOrEqual(DOMAIN_LAYOUT.ROW_MAX - 2 * DOMAIN_LAYOUT.PAD);
        }
    });

    it("wraps long container titles and shifts the content down (headerH = 36 + 17×(lines−1))", () => {
        const custom = createEmptyModel("wide");
        custom.contexts = [
            {
                id: "c1",
                name: "这是一个非常非常非常非常非常非常非常长的上下文名称需要换行",
                type: "CORE"
            }
        ];
        custom.aggregates = [
            { id: "a1", contextId: "c1", name: "A1", entities: [], valueObjects: [], events: [], repository: null, invariants: [] }
        ];
        const longLayout = layoutDomainModel(custom, { includeLegend: false, labels });
        const band = longLayout.bands[0];
        expect(band.w).toBe(248);
        expect(band.titleLines).toBeGreaterThanOrEqual(2);
        expect(band.headerH).toBe(36 + 17 * (band.titleLines - 1));
        // Content shifts down by the same delta as the header grows.
        expect(band.cards[0].y).toBe(44 + 17 * (band.titleLines - 1));
        // base height 36+8 (card y) + card 43 + 16 pad = 103, plus the header delta.
        expect(band.h).toBe(band.headerH + 8 + 43 + 16);
        const style = cellMap(buildMxfile({
            modified: "t",
            diagrams: [buildDomainModelPage(custom, { includeLegend: false, labels })]
        })).get("band-c1")?.getAttribute("style");
        expect(style).toContain(`startSize=${band.headerH};`);
    });

    it("omits invariants and repository sections when empty", () => {
        const bare = cells.get("agg-a-tail");
        expect(bare).toBeTruthy();
        expect(cells.has("div-a-tail-inv")).toBe(false);
        expect(cells.has("inv-a-tail")).toBe(false);
        expect(cells.has("div-a-tail-repo")).toBe(false);
        expect(cells.has("agg-a-tail-repo")).toBe(false);
        // Sparse card: header 30 + 5 + 4 recovery + 8 = cardH 43? header 30 + y(30+5) + 8.
        const band = layout.bands.find((item) => item.context.id === "c-order")!;
        const tail = band.cards.find((item) => item.aggregate.id === "a-tail")!;
        expect(tail.h).toBe(30 + 5 + 8);
    });

    it("escapes every fixed label with escapeHtml (no raw literal markup)", () => {
        expect(escapeHtml(labels.edgeEmit)).toBe("发出");
        expect(xml).toContain('value="发出"');
    });
});
