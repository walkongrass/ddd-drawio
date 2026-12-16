import { describe, expect, it } from "vitest";
import { getLabels } from "@/model/drawio/labels";
import { wrapLines } from "@/model/drawio/textMetrics";
import { layoutContextMap, layoutDomainModel } from "@/model/drawio/layout";
import {
    mapPreviewRelationships,
    previewSelectionKey,
    renderContextMapPreview,
    renderDomainPreview,
    type PreviewSvg
} from "@/model/drawio/preview";
import { createEmptyModel, type Model } from "@/model/ddd/types";
import { sampleModel, specialModel } from "./helpers";

const ZH = getLabels("zh");
const EN = getLabels("en");

function parse(svg: string): Document {
    const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
    expect(doc.querySelector("parsererror")).toBeNull();
    return doc;
}

function texts(svg: string): string[] {
    const doc = parse(svg);
    return Array.from(doc.querySelectorAll("text")).map((node) => node.textContent ?? "");
}

function nodeGroups(svg: string): Element[] {
    const doc = parse(svg);
    return Array.from(doc.querySelectorAll("g[data-node]"));
}

function group(svg: string, key: string): Element {
    const doc = parse(svg);
    const found = Array.from(doc.querySelectorAll("g[data-node]")).find((el) => el.getAttribute("data-node") === key);
    if (!found) {
        throw new Error(`group not found: ${key}`);
    }
    return found;
}

describe("mapPreviewRelationships (validity + duplicate handling)", () => {
    it("keeps the first relationship of each undirected context pair and drops invalid ones", () => {
        const model: Model = createEmptyModel("m");
        model.contexts = [
            { id: "a", name: "A", type: "CORE" },
            { id: "b", name: "B", type: "SUPPORTING" }
        ];
        model.relationships = [
            { id: "r1", fromContextId: "a", toContextId: "b", pattern: "CUSTOMER_SUPPLIER" },
            { id: "r2", fromContextId: "b", toContextId: "a", pattern: "CONFORMIST" }, // reversed duplicate
            { id: "r3", fromContextId: "a", toContextId: "a", pattern: "SHARED_KERNEL" }, // self
            { id: "r4", fromContextId: "a", toContextId: "missing", pattern: "PARTNERSHIP" }, // unknown endpoint
            { id: "r5", fromContextId: "missing", toContextId: "b", pattern: "PARTNERSHIP" }
        ];
        expect(mapPreviewRelationships(model).map((relationship) => relationship.id)).toEqual(["r1"]);
    });
});

describe("renderContextMapPreview", () => {
    const sample = sampleModel();
    const result = renderContextMapPreview(sample, { labels: ZH, includeLegend: true });

    it("uses the export layout geometry: page size and node boxes are identical to layoutContextMap", () => {
        const layout = layoutContextMap(sample, { includeLegend: true });
        expect(result.width).toBe(layout.pageW);
        expect(result.height).toBe(layout.pageH);
        expect(result.viewBox).toEqual({ x: 0, y: 0, width: layout.pageW, height: layout.pageH });
        expect([result.width, result.height]).toEqual([912, 530]);
        expect(result.nodes.map((node) => [node.key, node.x, node.y, node.w, node.h])).toEqual(
            layout.nodes.map((node) => [`ctx:${node.context.id}`, node.x, node.y, node.w, node.h])
        );
    });

    it("renders a well-formed SVG with one clickable group per context", () => {
        const doc = parse(result.svg);
        expect(doc.documentElement.tagName).toBe("svg");
        expect(doc.documentElement.getAttribute("viewBox")).toBe("0 0 912 530");
        expect(doc.documentElement.getAttribute("preserveAspectRatio")).toBe("xMidYMid meet");
        const groups = doc.querySelectorAll('g[data-node][data-kind="ctx"]');
        expect(Array.from(groups).map((node) => node.getAttribute("data-node"))).toEqual([
            "ctx:ctx-order",
            "ctx:ctx-catalog",
            "ctx:ctx-inventory",
            "ctx:ctx-payment"
        ]);
        for (const groupEl of Array.from(groups)) {
            expect(groupEl.querySelector(".lnk-dot")).not.toBeNull();
            expect(groupEl.querySelector("rect")).not.toBeNull();
        }
    });

    it("renders context names, codes, type capsules, relationship labels and notes", () => {
        const all = texts(result.svg);
        for (const expected of ["订单", "Ordering", "商品目录", "Catalog", "库存", "Inventory", "支付", "Payment"]) {
            expect(all).toContain(expected);
        }
        expect(all).toContain(ZH.typeLabel("CORE"));
        expect(all).toContain(ZH.typeLabel("SUPPORTING"));
        expect(all).toContain(ZH.typeLabel("GENERIC"));
        expect(all).toContain("查询商品与价格");
        expect(all).toContain("锁定 / 扣减库存");
        expect(all).toContain("发起支付 / 接收支付结果");
        expect(all).toContain("共享 SKU 编码");
        for (const pattern of ["CUSTOMER_SUPPLIER", "ANTICORRUPTION_LAYER", "OPEN_HOST_SERVICE", "SHARED_KERNEL"] as const) {
            expect(all).toContain(ZH.patternLabel(pattern));
        }
    });

    it("draws the legend with all eight patterns and the direction footnote", () => {
        const all = texts(result.svg);
        expect(all).toContain(ZH.legendTitle);
        for (const pattern of [
            "PARTNERSHIP",
            "SHARED_KERNEL",
            "CUSTOMER_SUPPLIER",
            "CONFORMIST",
            "ANTICORRUPTION_LAYER",
            "OPEN_HOST_SERVICE",
            "PUBLISHED_LANGUAGE",
            "SEPARATE_WAYS"
        ] as const) {
            expect(all).toContain(ZH.patternLabel(pattern));
        }
        expect(all).toContain(ZH.legendNote);
        // 8 legend sample lines + 4 relationship lines
        expect(parse(result.svg).querySelectorAll("line").length).toBe(8 + 4);
    });

    it("omits the legend and shrinks the page when includeLegend is false", () => {
        const layout = layoutContextMap(sample, { includeLegend: false });
        const without = renderContextMapPreview(sample, { labels: ZH, includeLegend: false });
        expect([without.width, without.height]).toEqual([layout.pageW, layout.pageH]);
        expect([without.width, without.height]).toEqual([912, 360]);
        const all = texts(without.svg);
        expect(all).not.toContain(ZH.legendNote);
        expect(all).not.toContain(ZH.legendTitle);
        // only the 4 relationship lines remain
        expect(parse(without.svg).querySelectorAll("line").length).toBe(4);
    });

    it("localizes type, pattern and legend text to English", () => {
        const en = renderContextMapPreview(sample, { labels: EN, includeLegend: true });
        const all = texts(en.svg);
        expect(all).toContain("Core");
        expect(all).toContain(EN.typeLabel("SUPPORTING"));
        expect(all).toContain(EN.typeLabel("GENERIC"));
        expect(all).toContain(EN.patternLabel("CUSTOMER_SUPPLIER"));
        expect(all).toContain(EN.legendTitle);
        // the longer English footnote wraps inside the 468px legend box
        for (const line of wrapLines(EN.legendNote, 468 - 24, 10.5)) {
            expect(all).toContain(line);
        }
        // user-entered names are never translated
        expect(all).toContain("订单");
        expect(all).toContain("查询商品与价格");
    });

    it("marks the selected node and drag-target highlight with classes", () => {
        expect(group(result.svg, "ctx:ctx-order").getAttribute("class")).not.toContain("is-selected");

        const selected = renderContextMapPreview(sample, { labels: ZH, selectedKey: "ctx:ctx-catalog" });
        expect(group(selected.svg, "ctx:ctx-catalog").getAttribute("class")).toContain("is-selected");
        expect(group(selected.svg, "ctx:ctx-order").getAttribute("class")).not.toContain("is-selected");

        const ok = renderContextMapPreview(sample, { labels: ZH, highlightKey: "ctx:ctx-payment", highlightOk: true });
        expect(group(ok.svg, "ctx:ctx-payment").getAttribute("class")).toContain("lnk-ok");
        const bad = renderContextMapPreview(sample, { labels: ZH, highlightKey: "ctx:ctx-payment", highlightOk: false });
        expect(group(bad.svg, "ctx:ctx-payment").getAttribute("class")).toContain("lnk-bad");
    });

    it("skips duplicate relationships in the drawing (product v4 §2.8)", () => {
        const model = sampleModel();
        model.relationships.push({
            id: "rel-dup",
            fromContextId: "ctx-catalog",
            toContextId: "ctx-order",
            pattern: "CONFORMIST",
            label: "重复关系"
        });
        const preview = renderContextMapPreview(model, { labels: ZH, includeLegend: false });
        const all = texts(preview.svg);
        expect(all).not.toContain("重复关系");
        expect(all).not.toContain(ZH.patternLabel("CONFORMIST"));
        expect(parse(preview.svg).querySelectorAll("line").length).toBe(4);
    });

    it("skips relationships with a missing endpoint or identical ends", () => {
        const model = sampleModel();
        model.relationships.push(
            { id: "rel-bad-1", fromContextId: "ctx-order", toContextId: "ctx-order", pattern: "CONFORMIST" },
            { id: "rel-bad-2", fromContextId: "ctx-order", toContextId: "missing", pattern: "CONFORMIST" }
        );
        const preview = renderContextMapPreview(model, { labels: ZH, includeLegend: false });
        expect(preview.width).toBe(912);
        expect(parse(preview.svg).querySelectorAll("line").length).toBe(4);
    });

    it("renders a context without a code or with a long name without errors", () => {
        const model = createEmptyModel("m");
        model.contexts = [
            { id: "x", name: "A very long bounded context name that needs to shrink", type: "CORE" },
            { id: "y", name: "短", code: "S", type: "GENERIC" }
        ];
        model.relationships = [{ id: "r", fromContextId: "x", toContextId: "y", pattern: "PARTNERSHIP" }];
        const preview = renderContextMapPreview(model, { labels: ZH, includeLegend: false });
        const all = texts(preview.svg);
        expect(all).toContain("A very long bounded context name that needs to shrink");
        expect(all).toContain("短");
        expect(all).toContain("S");
        // no code line rendered for x: the y node is the only one with a code
        expect(parse(preview.svg).querySelectorAll("g[data-node]").length).toBe(2);
    });

    it("escapes special characters in names and labels", () => {
        const model = specialModel();
        const preview = renderContextMapPreview(model, { labels: ZH, includeLegend: true });
        // raw markup never leaks into the SVG source
        expect(preview.svg).not.toContain("<v2>");
        expect(preview.svg).not.toContain(" & ");
        expect(preview.svg).toContain("&lt;v2&gt;");
        expect(preview.svg).toContain("&amp;");
        const doc = parse(preview.svg);
        const all = Array.from(doc.querySelectorAll("text")).map((node) => node.textContent ?? "");
        expect(all).toContain("订单's 上下文");
        expect(all).toContain('风控 & "合规" <v2>');
        expect(all).toContain("Ordering & Co");
        expect(all).toContain("Risk<2>");
        expect(all).toContain("ACL · 运单 & 轨迹回传");
    });

    it("falls back for a blank context name", () => {
        const model = createEmptyModel("m");
        model.contexts = [{ id: "x", name: "   ", type: "SUPPORTING" }];
        const preview = renderContextMapPreview(model, { labels: ZH, strings: { unnamedContext: "未命名上下文" } });
        expect(texts(preview.svg)).toContain("未命名上下文");
    });
});

describe("renderDomainPreview", () => {
    const sample = sampleModel();

    it("renders only one context band using the export layout for that band", () => {
        const labels = ZH;
        const layout = layoutDomainModel(
            {
                contexts: [sample.contexts[0]],
                aggregates: sample.aggregates,
                domainServices: sample.domainServices,
                aggregateReferences: sample.aggregateReferences
            },
            { includeLegend: false, labels }
        );
        const band = layout.bands[0];
        const preview = renderDomainPreview(sample, "ctx-order", { labels });
        expect(preview).not.toBeNull();
        const result = preview as PreviewSvg;
        expect([result.width, result.height]).toEqual([band.w, band.h]);
        expect(result.viewBox).toEqual({ x: band.x, y: band.y, width: band.w, height: band.h });
        const doc = parse(result.svg);
        expect(doc.documentElement.getAttribute("viewBox")).toBe(`${band.x} ${band.y} ${band.w} ${band.h}`);

        // nodes: 2 aggregates, 3 events, 1 service of 订单 only
        expect(result.nodes.map((node) => node.key).sort()).toEqual(
            [
                "agg:agg-order",
                "agg:agg-customer",
                "ev:ev-order-placed",
                "ev:ev-order-paid",
                "ev:ev-order-cancelled",
                "ev:ev-customer-registered",
                "svc:svc-pricing"
            ].sort()
        );
        // card box is the layout's card box translated by the band origin
        const orderCard = result.nodes.find((node) => node.key === "agg:agg-order")!;
        const card = band.cards.find((item) => item.aggregate.id === "agg-order")!;
        expect([orderCard.x, orderCard.y, orderCard.w, orderCard.h]).toEqual([
            band.x + card.x,
            band.y + card.y,
            card.w,
            card.h
        ]);
    });

    it("renders card contents, events, services and edge labels for the current context", () => {
        const result = renderDomainPreview(sample, "ctx-order", { labels: ZH })!;
        const all = texts(result.svg);
        for (const expected of [
            "订单",
            "Ordering",
            "核心域",
            "◆ 订单 Order",
            "◆ 客户 Customer",
            "聚合根",
            "实体",
            "值对象",
            "订单项 OrderItem",
            "金额 Money",
            "不变量",
            "• 订单至少包含 1 个订单项",
            "仓储",
            "OrderRepository",
            "订单定价服务",
            "PricingService",
            "发出",
            "使用",
            "引用 · customerId"
        ]) {
            expect(all).toContain(expected);
        }
        // events are rendered with their tag; long names wrap over up to 2 lines
        const eventGroup = group(result.svg, "ev:ev-order-placed");
        expect(eventGroup.getAttribute("data-kind")).toBe("ev");
        expect(eventGroup.querySelector("polygon")).not.toBeNull();
        expect(eventGroup.textContent).toContain("领域事件");
        // services, context nodes, aggregate cards expose data-node for linking
        expect(group(result.svg, "svc:svc-pricing").getAttribute("data-kind")).toBe("svc");
        expect(group(result.svg, "agg:agg-order").querySelector(".lnk-dot")).not.toBeNull();
        expect(group(result.svg, "ev:ev-order-placed").querySelector(".lnk-dot")).toBeNull();
    });

    it("never draws other contexts' items", () => {
        const result = renderDomainPreview(sample, "ctx-order", { labels: ZH })!;
        const all = texts(result.svg).join("\n");
        expect(all).not.toContain("库存项 StockItem");
        expect(all).not.toContain("商品 Product");
        expect(all).not.toContain("支付单 Payment");
        expect(all).not.toContain("StockItemRepository");
        expect(all).not.toContain("库存分配服务 AllocationService");
        expect(result.nodes.some((node) => node.id === "agg-product")).toBe(false);
    });

    it("never renders attributes, methods or descriptions (not part of the diagram)", () => {
        const result = renderDomainPreview(sample, "ctx-order", { labels: ZH })!;
        const all = result.svg;
        expect(all).not.toContain("addItem(productId, quantity)");
        expect(all).not.toContain("totalAmount: Money");
        expect(all).not.toContain("id: OrderId");
        expect(all).not.toContain("subtotal(): Money");
        expect(all).not.toContain("承载下单、支付、取消的完整生命周期");
        // changing methods/attributes must not change the preview bytes
        const changed = sampleModel();
        changed.aggregates[0].methods = ["x(): void"];
        changed.aggregates[0].attributes = ["y: int"];
        expect(renderDomainPreview(changed, "ctx-order", { labels: ZH })!.svg).toBe(result.svg);
    });

    it("localizes fixed labels to English while keeping user text as entered", () => {
        const en = renderDomainPreview(sample, "ctx-order", { labels: EN })!;
        const all = texts(en.svg);
        for (const expected of ["Core", "Aggregate Root", "Entity", "Value Object", "Invariants", "Repository", "Domain Event", "Domain Service", "emits", "uses", "references · customerId"]) {
            expect(all).toContain(expected);
        }
        expect(all).toContain("◆ 订单 Order");
        expect(all).toContain("订单定价服务");
        expect(all).toContain("PricingService");
    });

    it("highlights the selected card (also when a member is selected) and the drag target", () => {
        const aggregateSelected = renderDomainPreview(sample, "ctx-order", { labels: ZH, selectedKey: "agg:agg-order" })!;
        expect(group(aggregateSelected.svg, "agg:agg-order").getAttribute("class")).toContain("is-selected");
        expect(group(aggregateSelected.svg, "agg:agg-customer").getAttribute("class")).not.toContain("is-selected");

        const eventSelected = renderDomainPreview(sample, "ctx-order", { labels: ZH, selectedKey: "ev:ev-order-paid" })!;
        expect(group(eventSelected.svg, "ev:ev-order-paid").getAttribute("class")).toContain("is-selected");

        const serviceSelected = renderDomainPreview(sample, "ctx-order", { labels: ZH, selectedKey: "svc:svc-pricing" })!;
        expect(group(serviceSelected.svg, "svc:svc-pricing").getAttribute("class")).toContain("is-selected");

        const bad = renderDomainPreview(sample, "ctx-order", { labels: ZH, highlightKey: "agg:agg-customer", highlightOk: false })!;
        expect(group(bad.svg, "agg:agg-customer").getAttribute("class")).toContain("lnk-bad");
        const ok = renderDomainPreview(sample, "ctx-order", { labels: ZH, highlightKey: "agg:agg-customer", highlightOk: true })!;
        expect(group(ok.svg, "agg:agg-customer").getAttribute("class")).toContain("lnk-ok");
    });

    it("returns null for an unknown context id", () => {
        expect(renderDomainPreview(sample, "ctx-missing", { labels: ZH })).toBeNull();
    });

    it("draws an empty-band placeholder for a context without aggregates or services", () => {
        const model = createEmptyModel("m");
        model.contexts = [{ id: "empty", name: "空上下文", code: "Empty", type: "SUPPORTING" }];
        const result = renderDomainPreview(model, "empty", { labels: ZH, strings: { emptyDomainHint: "还没有聚合 —— 在左侧「聚合」中新建" } })!;
        expect(result.width).toBe(332);
        expect(result.height).toBe(82);
        expect(result.nodes).toEqual([]);
        const all = texts(result.svg);
        expect(all).toContain("空上下文");
        expect(all).toContain("Empty");
        expect(all).toContain(ZH.typeLabel("SUPPORTING"));
        expect(all).toContain("还没有聚合 —— 在左侧「聚合」中新建");
    });

    it("draws a band with only services (loose services, no aggregates)", () => {
        const model = createEmptyModel("m");
        model.contexts = [{ id: "c", name: "服务上下文", type: "CORE" }];
        model.domainServices = [{ id: "s", contextId: "c", name: "独立服务", description: "", uses: [] }];
        const result = renderDomainPreview(model, "c", { labels: ZH })!;
        expect(result.nodes.map((node) => node.key)).toEqual(["svc:s"]);
        expect(texts(result.svg)).toContain("独立服务");
        // no edges to draw
        expect(parse(result.svg).querySelectorAll("line[stroke-dasharray]").length).toBe(0);
    });

    it("routes non-adjacent aggregate references orthogonally and merges same-direction labels", () => {
        const model = createEmptyModel("m");
        model.contexts = [{ id: "c", name: "上下文", type: "CORE" }];
        const makeAgg = (id: string, name: string): Model["aggregates"][number] => ({
            id,
            contextId: "c",
            name,
            entities: [],
            valueObjects: [],
            events: [],
            repository: null
        });
        model.aggregates = [makeAgg("a", "聚合A"), makeAgg("b", "聚合B"), makeAgg("c", "聚合C")];
        model.aggregateReferences = [
            { id: "r1", contextId: "c", fromAggregateId: "a", toAggregateId: "b", label: "skuId" },
            { id: "r2", contextId: "c", fromAggregateId: "b", toAggregateId: "a", label: "" },
            { id: "r3", contextId: "c", fromAggregateId: "a", toAggregateId: "c", label: "tailId" },
            { id: "r4", contextId: "c", fromAggregateId: "c", toAggregateId: "a", label: "extra" }
        ];
        const result = renderDomainPreview(model, "c", { labels: ZH })!;
        const doc = parse(result.svg);
        const all = texts(result.svg);
        // adjacent a→b and its reverse b→a
        expect(all).toContain("引用 · skuId");
        expect(all).toContain("引用");
        // The first direction of a bidirectional pair keeps its route (a→b straight, a→c
        // orthogonal right); each reverse direction (b→a, c→a) takes an orthogonal detour on
        // the opposite side, so lines and labels never overlap.
        const dashedLines = Array.from(doc.querySelectorAll("line")).filter(
            (line) => line.getAttribute("stroke-dasharray") === "5 4"
        );
        expect(dashedLines.length).toBe(1); // a→b straight
        const paths = Array.from(doc.querySelectorAll("path")).filter((path) => path.getAttribute("stroke-dasharray") === "5 4");
        expect(paths.length).toBe(3); // reverse b→a + forward a→c (right) + reverse c→a (left)
        for (const path of paths) {
            expect(path.getAttribute("d")).toMatch(/^M [\d.-]+,[\d.-]+ L [\d.-]+,[\d.-]+ L [\d.-]+,[\d.-]+ L [\d.-]+,[\d.-]+$/);
        }
        expect(all).toContain("引用 · tailId");
        expect(all).toContain("引用 · extra");
    });

    it("routes the reverse of a bidirectional pair on the opposite side (no overlapping lines or pills)", () => {
        const model = createEmptyModel("m");
        model.contexts = [{ id: "c", name: "上下文", type: "CORE" }];
        model.aggregates = [
            { id: "a", contextId: "c", name: "聚合A", entities: [], valueObjects: [], events: [], repository: null },
            { id: "b", contextId: "c", name: "聚合B", entities: [], valueObjects: [], events: [], repository: null },
            { id: "c", contextId: "c", name: "聚合C", entities: [], valueObjects: [], events: [], repository: null }
        ];
        model.aggregateReferences = [
            { id: "r1", contextId: "c", fromAggregateId: "a", toAggregateId: "c", label: "fwd" },
            { id: "r2", contextId: "c", fromAggregateId: "c", toAggregateId: "a", label: "rev" }
        ];
        const result = renderDomainPreview(model, "c", { labels: ZH })!;
        const doc = parse(result.svg);
        const paths = Array.from(doc.querySelectorAll("path")).filter((path) => path.getAttribute("stroke-dasharray") === "5 4");
        expect(paths.length).toBe(2);
        const outXs = paths.map((path) => {
            const match = /^M ([\d.-]+),([\d.-]+) L ([\d.-]+),([\d.-]+) L (.+) L /.exec(path.getAttribute("d") ?? "");
            expect(match).not.toBeNull();
            return Number(match![3]);
        });
        // One detour leaves to the right of the cards, the other to the left.
        const cardA = result.nodes.find((node) => node.key === "agg:a")!;
        const rightX = Math.max(...outXs);
        const leftX = Math.min(...outXs);
        expect(rightX).toBeGreaterThan(cardA.x + cardA.w);
        expect(leftX).toBeLessThan(cardA.x);
        const all = texts(result.svg);
        expect(all).toContain("引用 · fwd");
        expect(all).toContain("引用 · rev");
        // The two labels sit on different sides of the cards (distinct pill x centres).
        const pillXs = Array.from(doc.querySelectorAll("text"))
            .filter((node) => (node.textContent ?? "").startsWith("引用 · "))
            .map((node) => Number(node.getAttribute("x")));
        expect(pillXs).toHaveLength(2);
        expect(Math.abs(pillXs[0] - pillXs[1])).toBeGreaterThan(cardA.w / 2);
    });

    it("merges multiple references on the same pair into stacked label pills", () => {
        const model = createEmptyModel("m");
        model.contexts = [{ id: "c", name: "上下文", type: "CORE" }];
        model.aggregates = [
            { id: "a", contextId: "c", name: "聚合A", entities: [], valueObjects: [], events: [], repository: null },
            { id: "b", contextId: "c", name: "聚合B", entities: [], valueObjects: [], events: [], repository: null }
        ];
        model.aggregateReferences = [
            { id: "r1", contextId: "c", fromAggregateId: "a", toAggregateId: "b", label: "skuId" },
            { id: "r2", contextId: "c", fromAggregateId: "a", toAggregateId: "b", label: "tailId" }
        ];
        const result = renderDomainPreview(model, "c", { labels: ZH })!;
        const all = texts(result.svg);
        expect(all).toContain("引用 · skuId");
        expect(all).toContain("引用 · tailId");
        // one dashed reference line for the merged pair
        const doc = parse(result.svg);
        expect(Array.from(doc.querySelectorAll("line")).filter((line) => line.getAttribute("stroke-dasharray") === "5 4").length).toBe(1);
    });

    it("escapes special characters in cards, events and services", () => {
        const model = specialModel();
        const ctx = model.contexts.find((context) =>
            model.aggregates.some((aggregate) => aggregate.contextId === context.id && aggregate.events.length > 0)
        )!;
        const result = renderDomainPreview(model, ctx.id, { labels: ZH })!;
        expect(result.svg).not.toContain("<script>");
        const doc = parse(result.svg);
        expect(doc.querySelectorAll("g[data-node]").length).toBeGreaterThan(0);
    });
});

describe("previewSelectionKey", () => {
    it("maps map and domain selections to the preview node they highlight", () => {
        expect(previewSelectionKey("map", { kind: "context", id: "ctx-1" })).toBe("ctx:ctx-1");
        expect(previewSelectionKey("map", { kind: "relationship", id: "rel-1" })).toBeNull();
        expect(previewSelectionKey("map", null)).toBeNull();
        expect(previewSelectionKey("domain", { kind: "aggregate", id: "a" })).toBe("agg:a");
        expect(previewSelectionKey("domain", { kind: "entity", id: "e", agg: "a" })).toBe("agg:a");
        expect(previewSelectionKey("domain", { kind: "vo", id: "v", agg: "a" })).toBe("agg:a");
        expect(previewSelectionKey("domain", { kind: "repo", id: "repo", agg: "a" })).toBe("agg:a");
        expect(previewSelectionKey("domain", { kind: "event", id: "ev1", agg: "a" })).toBe("ev:ev1");
        expect(previewSelectionKey("domain", { kind: "service", id: "s" })).toBe("svc:s");
        expect(previewSelectionKey("domain", { kind: "reference", id: "ref-1" })).toBeNull();
        expect(previewSelectionKey("domain", null)).toBeNull();
    });
});
