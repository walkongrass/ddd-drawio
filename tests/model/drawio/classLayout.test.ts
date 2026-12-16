import { describe, expect, it } from "vitest";
import {
    CLASS_GEOM,
    UML_COLORS,
    computeClassLayout,
    edgeLabelPosition,
    fitText,
    multCenter,
    nodeMetrics,
    packRows,
    rectEdge,
    segHitsRect
} from "@/model/drawio/classLayout";
import { estTextWidth } from "@/model/drawio/textMetrics";
import { umlLabels } from "@/model/drawio/umlLabels";
import { parseMember } from "@/model/uml/parseMember";
import {
    betweenLaneModel,
    boundaryEmptyModel,
    minPageModel,
    nestedModel,
    rightLaneModel,
    sampleZhModel
} from "./umlFixtures";

const labelsZh = umlLabels("zh");
const labelsEn = umlLabels("en");

describe("nodeMetrics", () => {
    it("clamps box width to 152–340 and computes the header/area heights", () => {
        const short = nodeMetrics({ id: "a", kind: "class", packageId: null, name: "A", abstract: false, attributes: [], methods: [] }, labelsZh);
        expect(short.w).toBe(152);
        expect(short.h).toBe(30 + 14 + 14);
        expect(short).toMatchObject({ headerH: 30, attrH: 14, methH: 14 });

        const iface = nodeMetrics({ id: "i", kind: "interface", packageId: null, name: "I", abstract: false, attributes: [], methods: [] }, labelsZh);
        expect(iface.headerH).toBe(44);
        expect(iface.h).toBe(44 + 14 + 14);
        // «interface» keyword width is part of the content width.
        const keywordW = estTextWidth("«interface»", 10.5);
        expect(iface.w).toBe(Math.round(Math.max(152, keywordW + 2 * 12 + 6)));

        const longLine = "+ veryLongMethodNameWithManyCharacters(productId: UUID, quantity: int, unitPrice: Money): PaymentResult";
        const wide = nodeMetrics(
            {
                id: "w",
                kind: "class",
                packageId: null,
                name: "Wide",
                abstract: false,
                attributes: [],
                methods: [{ id: "m1", text: longLine }]
            },
            labelsZh
        );
        expect(wide.w).toBe(340);
        expect(wide.h).toBe(30 + 14 + 18);

        const exact = nodeMetrics(
            { id: "e", kind: "class", packageId: null, name: "Exact", abstract: false, attributes: [{ id: "m1", text: "- a: int" }], methods: [] },
            labelsZh
        );
        const expected = Math.round(Math.max(estTextWidth("Exact", 13.5), estTextWidth(parseMember("- a: int").display, 11.5)) + 2 * 12 + 6);
        expect(exact.w).toBe(Math.max(152, Math.min(340, expected)));
        expect(exact.h).toBe(30 + 18 + 14);
    });

    it("runs three attribute rows and two methods to the expected heights", () => {
        const m = nodeMetrics(
            {
                id: "o",
                kind: "class",
                packageId: null,
                name: "订单 Order",
                abstract: false,
                attributes: [
                    { id: "a1", text: "- id: UUID" },
                    { id: "a2", text: "- status: OrderStatus" },
                    { id: "a3", text: "- items: List<OrderItem>" }
                ],
                methods: [
                    { id: "m1", text: "+ total(): Money" },
                    { id: "m2", text: "+ add(): void" }
                ]
            },
            labelsZh
        );
        expect(m).toMatchObject({ headerH: 30, attrH: 54, methH: 36, h: 120 });
        expect(m.name).toBe("订单 Order");
    });

    it("uses the language-specific placeholder for blank names", () => {
        const c = { id: "x", kind: "class" as const, packageId: null, name: "   ", abstract: false, attributes: [], methods: [] };
        expect(nodeMetrics(c, labelsZh).name).toBe("未命名");
        expect(nodeMetrics(c, labelsEn).name).toBe("Untitled");
        const i = { ...c, kind: "interface" as const };
        expect(nodeMetrics(i, labelsZh).name).toBe("未命名");
        expect(nodeMetrics(i, labelsEn).name).toBe("Untitled");
    });
});

describe("sample model layout", () => {
    const layout = computeClassLayout(sampleZhModel(), "zh");

    it("matches the frozen page size and package pre-order", () => {
        expect(layout.width).toBe(1029);
        expect(layout.height).toBe(394);
        expect(layout.pkgOrder).toEqual(["pkg-order", "pkg-product", "pkg-pay"]);
    });

    it("places the three top-level packages in one row at the page margin", () => {
        expect(layout.pkgBoxes["pkg-order"]).toMatchObject({ x: 28, y: 28, w: 332, h: 338 });
        expect(layout.pkgBoxes["pkg-product"]).toMatchObject({ x: 386, y: 28, w: 217, h: 152 });
        expect(layout.pkgBoxes["pkg-pay"]).toMatchObject({ x: 629, y: 28, w: 372, h: 336 });
        // Gaps between packages are ROOT_GAP (26).
        expect(layout.pkgBoxes["pkg-product"].x - (layout.pkgBoxes["pkg-order"].x + layout.pkgBoxes["pkg-order"].w)).toBe(26);
        expect(layout.pkgBoxes["pkg-pay"].x - (layout.pkgBoxes["pkg-product"].x + layout.pkgBoxes["pkg-product"].w)).toBe(26);
    });

    it("stacks classes inside a package, centered, with gaps and padding", () => {
        const pkg = layout.pkgBoxes["pkg-order"];
        const a = layout.boxes["n-order-item"];
        const b = layout.boxes["n-order"];
        expect(a).toMatchObject({ w: 152, h: 102 });
        expect(b).toMatchObject({ w: 300, h: 156 });
        expect(a.y).toBe(pkg.y + CLASS_GEOM.PKG_TAB_H + CLASS_GEOM.PKG_PAD_TOP);
        expect(b.y - (a.y + a.h)).toBe(CLASS_GEOM.NODE_GAP);
        // The column of direct classes is centered inside the 16px padding area;
        // classes inside the column share the column's left edge (column width = widest class).
        const innerX = pkg.x + CLASS_GEOM.PKG_PAD;
        const innerW = pkg.w - 2 * CLASS_GEOM.PKG_PAD;
        const colW = Math.max(a.w, b.w);
        expect(a.x).toBe(innerX + (innerW - colW) / 2);
        expect(b.x).toBe(a.x);
        // Bottom padding 16.
        expect(pkg.y + pkg.h - (b.y + b.h)).toBe(CLASS_GEOM.PKG_PAD);
    });

    it("computes every class box inside its package and the page", () => {
        for (const [id, box] of Object.entries(layout.boxes)) {
            expect(box.x).toBeGreaterThanOrEqual(0);
            expect(box.y).toBeGreaterThanOrEqual(0);
            expect(box.x + box.w).toBeLessThanOrEqual(layout.width);
            expect(box.y + box.h).toBeLessThanOrEqual(layout.height);
        }
        const pay = layout.pkgBoxes["pkg-pay"];
        const channel = layout.boxes["n-channel"];
        const card = layout.boxes["n-card"];
        const alipay = layout.boxes["n-alipay"];
        for (const box of [channel, card, alipay]) {
            expect(box.x).toBeGreaterThanOrEqual(pay.x + CLASS_GEOM.PKG_PAD);
            expect(box.x + box.w).toBeLessThanOrEqual(pay.x + pay.w - CLASS_GEOM.PKG_PAD);
            expect(box.y).toBeGreaterThanOrEqual(pay.y + CLASS_GEOM.PKG_TAB_H + CLASS_GEOM.PKG_PAD_TOP);
            expect(box.y + box.h).toBeLessThanOrEqual(pay.y + pay.h - CLASS_GEOM.PKG_PAD);
        }
        expect([channel.h, card.h, alipay.h]).toEqual([94, 66, 66]);
    });

    it("routes the sample edges: straight when unobstructed, orthogonal when blocked", () => {
        expect(layout.edges["e-order-items"].route).toBe("straight");
        expect(layout.edges["e-order-items"].points).toEqual([
            layout.edges["e-order-items"].start,
            layout.edges["e-order-items"].end
        ]);
        expect(layout.edges["e-item-product"].route).toBe("straight");
        expect(layout.edges["e-card-channel"].route).toBe("straight");

        // Blocked by the Product box → between-columns vertical lane.
        const dep = layout.edges["e-order-pay"];
        expect(dep.route).toBe("polyline");
        expect(dep.lane).toBe("between");
        expect(dep.points).toEqual([
            { x: layout.boxes["n-order"].x + layout.boxes["n-order"].w, y: layout.boxes["n-order"].y + layout.boxes["n-order"].h / 2 },
            { x: 609, y: layout.boxes["n-order"].y + layout.boxes["n-order"].h / 2 },
            { x: 609, y: layout.boxes["n-channel"].y + layout.boxes["n-channel"].h / 2 },
            { x: layout.boxes["n-channel"].x, y: layout.boxes["n-channel"].y + layout.boxes["n-channel"].h / 2 }
        ]);
        expect(dep.waypoints).toEqual(dep.points.slice(1, 3));

        // Blocked by CardPayment → right lane at channel right + 26 (first lane).
        const alipay = layout.edges["e-alipay-channel"];
        expect(alipay.route).toBe("polyline");
        expect(alipay.lane).toBe("right");
        expect(alipay.laneIndex).toBe(0);
        expect(alipay.waypoints[0].x).toBe(layout.boxes["n-channel"].x + layout.boxes["n-channel"].w + 26);
        expect(alipay.points[3]).toEqual({
            x: layout.boxes["n-channel"].x + layout.boxes["n-channel"].w,
            y: layout.boxes["n-channel"].y + layout.boxes["n-channel"].h / 2
        });
    });

    it("is deterministic", () => {
        expect(computeClassLayout(sampleZhModel(), "zh")).toEqual(layout);
    });
});

describe("layout edge cases", () => {
    it("supports 3-level package nesting with relative containment", () => {
        const layout = computeClassLayout(nestedModel(), "zh");
        const platform = layout.pkgBoxes["p-platform"];
        const order = layout.pkgBoxes["p-order"];
        const aggregate = layout.pkgBoxes["p-aggregate"];
        const contain = (outer: { x: number; y: number; w: number; h: number }, inner: { x: number; y: number; w: number; h: number }): void => {
            expect(inner.x).toBeGreaterThanOrEqual(outer.x + CLASS_GEOM.PKG_PAD);
            expect(inner.y).toBeGreaterThanOrEqual(outer.y + CLASS_GEOM.PKG_TAB_H + CLASS_GEOM.PKG_PAD_TOP);
            expect(inner.x + inner.w).toBeLessThanOrEqual(outer.x + outer.w - CLASS_GEOM.PKG_PAD);
            expect(inner.y + inner.h).toBeLessThanOrEqual(outer.y + outer.h - CLASS_GEOM.PKG_PAD);
        };
        contain(platform, order);
        contain(order, aggregate);
        contain(aggregate, layout.boxes["n-order"]);
        expect(layout.pkgOrder).toEqual(["p-platform", "p-order", "p-aggregate", "p-empty"]);
        // Empty package = minimal placeholder 172×50.
        expect(layout.pkgBoxes["p-empty"]).toMatchObject({ w: 172, h: 50 });
        // Unassigned class sits outside every package (root level column first).
        const util = layout.boxes["n-util"];
        expect(util.x).toBe(CLASS_GEOM.MARGIN);
        expect(util.y).toBe(CLASS_GEOM.MARGIN);
        expect(util.x + util.w).toBeLessThanOrEqual(platform.x);
        expect(util.y + util.h).toBeLessThanOrEqual(layout.height);
    });

    it("hits the minimal page size 380×240 for a single small class", () => {
        const layout = computeClassLayout(minPageModel(), "zh");
        expect([layout.width, layout.height]).toEqual([380, 240]);
    });

    it("boundary-empty: empty package + member-less class, minimal height 240", () => {
        const layout = computeClassLayout(boundaryEmptyModel(), "zh");
        expect(layout.pkgBoxes["p-empty"]).toMatchObject({ w: 172, h: 50 });
        expect(layout.metrics["n-empty"]).toMatchObject({ attrH: 14, methH: 14 });
        expect(layout.boxes["n-empty"].h).toBe(58);
        expect([layout.width, layout.height]).toEqual([406, 240]);
        expect(layout.edges).toEqual({});
    });

    it("routes blocked horizontal edges through the between-columns lane", () => {
        const layout = computeClassLayout(betweenLaneModel(), "zh");
        const geo = layout.edges["r-ac"];
        expect(geo.route).toBe("polyline");
        expect(geo.lane).toBe("between");
        const a = layout.boxes["n-left"];
        const b = layout.boxes["n-mid"];
        const c = layout.boxes["n-right"];
        const colRight = Math.max(a.x + a.w, b.x + b.w);
        const laneX = colRight + 22;
        expect(laneX).toBeLessThanOrEqual(c.x - 14);
        expect(geo.points).toEqual([
            { x: a.x + a.w, y: a.y + a.h / 2 },
            { x: laneX, y: a.y + a.h / 2 },
            { x: laneX, y: c.y + c.h / 2 },
            { x: c.x, y: c.y + c.h / 2 }
        ]);
    });

    it("stagger right-side lanes by 12px per additional edge", () => {
        const layout = computeClassLayout(rightLaneModel(), "zh");
        const first = layout.edges["r-ac"];
        const second = layout.edges["r-ca"];
        expect(first.lane).toBe("right");
        expect(second.lane).toBe("right");
        expect(first.laneIndex).toBe(0);
        expect(second.laneIndex).toBe(1);
        const a = layout.boxes["n-a"];
        const c = layout.boxes["n-c"];
        expect(first.waypoints[0].x).toBe(Math.max(a.x + a.w, c.x + c.w) + 26);
        expect(second.waypoints[0].x).toBe(first.waypoints[0].x + 12);
        expect(first.points[3]).toEqual({ x: c.x + c.w, y: c.y + c.h / 2 });
        expect(second.points[3]).toEqual({ x: a.x + a.w, y: a.y + a.h / 2 });
    });
});

describe("geometry helpers", () => {
    it("packRows wraps greedily and reports width/height", () => {
        const packed = packRows(
            [
                { id: "a", w: 100, h: 20 },
                { id: "b", w: 100, h: 30 },
                { id: "c", w: 100, h: 10 }
            ],
            220,
            10
        );
        expect(packed.rows.map((row) => row.items.map((item) => item.id))).toEqual([["a", "b"], ["c"]]);
        expect(packed.width).toBe(210);
        expect(packed.height).toBe(30 + 10 + 10);
        expect(packRows([], 500, 10)).toEqual({ rows: [], width: 0, height: 0 });
    });

    it("segHitsRect detects intersections with padding", () => {
        const rect = { x: 100, y: 100, w: 50, h: 50 };
        expect(segHitsRect(0, 0, 200, 200, rect)).toBe(true);
        expect(segHitsRect(0, 0, 200, 0, rect)).toBe(false);
        expect(segHitsRect(0, 96, 200, 96, rect, 5)).toBe(true);
        expect(segHitsRect(0, 90, 200, 90, rect, 5)).toBe(false);
    });

    it("rectEdge intersects the box boundary along the ray", () => {
        expect(rectEdge({ x: 100, y: 50 }, 40, 20, 1, 0)).toEqual({ x: 120, y: 50 });
        expect(rectEdge({ x: 100, y: 50 }, 40, 20, 0, 1)).toEqual({ x: 100, y: 60 });
        const diagonal = rectEdge({ x: 0, y: 0 }, 40, 20, 1, 1);
        expect(diagonal.x).toBeCloseTo(10);
        expect(diagonal.y).toBeCloseTo(10);
    });

    it("fitText truncates with an ellipsis by code points", () => {
        expect(fitText("short", 11.5, 1000)).toBe("short");
        const fitted = fitText("很长很长很长很长的成员行文本", 11.5, 60);
        expect(fitted.endsWith("…")).toBe(true);
        expect(estTextWidth(fitted, 11.5)).toBeLessThanOrEqual(60);
        expect(fitText("abc", 11.5, 1)).toBe("…");
    });

    it("multCenter follows the endpoint/normal rules for straight vertical and horizontal edges", () => {
        // Two equal-width classes stacked in one package → perfectly vertical edge.
        const verticalModel = {
            name: "V",
            packages: [{ id: "p", parentId: null, name: "P" }],
            classifiers: [
                { id: "a", kind: "class" as const, packageId: "p", name: "A", abstract: false, attributes: [], methods: [] },
                { id: "b", kind: "class" as const, packageId: "p", name: "B", abstract: false, attributes: [], methods: [] }
            ],
            relations: [{ id: "e", kind: "ASSOCIATION" as const, fromId: "a", toId: "b", label: "", fromMultiplicity: "", toMultiplicity: "" }]
        };
        const geo = computeClassLayout(verticalModel, "zh").edges["e"];
        expect(geo.route).toBe("straight");
        expect(Math.abs(geo.endU.x)).toBeLessThan(0.4);
        expect(geo.endU.y).toBe(1);
        const to = "0..*";
        const w = estTextWidth(to, 10.5);
        expect(multCenter("to", to, geo)).toEqual({ x: geo.end.x - 10 - w / 2, y: geo.end.y - geo.endU.y * 17 });
        expect(multCenter("from", "1", geo)).toEqual({ x: geo.start.x - 10 - estTextWidth("1", 10.5) / 2, y: geo.start.y + geo.startU.y * 17 });

        // Between-lane polyline: last segment points right (+x) → horizontal rule with 24px/12px offsets.
        const horizontal = computeClassLayout(betweenLaneModel(), "zh").edges["r-ac"];
        const last = horizontal.endU;
        expect(last.x).toBe(1);
        expect(horizontal.normal).toEqual({ x: 0, y: 1 });
        expect(multCenter("to", "1", horizontal)).toEqual({
            x: horizontal.end.x - 24,
            y: horizontal.end.y + 12
        });
        expect(multCenter("from", "1", horizontal)).toEqual({
            x: horizontal.start.x + 24,
            y: horizontal.start.y + 12
        });
    });

    it("edgeLabelPosition places labels beside the midpoint or longest segment", () => {
        expect(edgeLabelPosition(computeClassLayout(betweenLaneModel(), "zh").edges["r-ac"], "  ")).toBeNull();
        // Vertical straight edge → anchor start, 10px right of the midpoint, 1px below.
        const verticalModel = {
            name: "V",
            packages: [{ id: "p", parentId: null, name: "P" }],
            classifiers: [
                { id: "a", kind: "class" as const, packageId: "p", name: "A", abstract: false, attributes: [], methods: [] },
                { id: "b", kind: "class" as const, packageId: "p", name: "B", abstract: false, attributes: [], methods: [] }
            ],
            relations: [{ id: "e", kind: "ASSOCIATION" as const, fromId: "a", toId: "b", label: "", fromMultiplicity: "", toMultiplicity: "" }]
        };
        const geo = computeClassLayout(verticalModel, "zh").edges["e"];
        expect(Math.abs(geo.endU.x)).toBeLessThan(0.4);
        const pos = edgeLabelPosition(geo, "实现");
        expect(pos).toMatchObject({ anchor: "start", vertical: true });
        expect(pos!.x).toBeCloseTo((geo.start.x + geo.end.x) / 2 + 10);
        expect(pos!.y).toBeCloseTo((geo.start.y + geo.end.y) / 2 + 1);

        // Non-vertical straight edge → midpoint offset 10px along the normal.
        const between = computeClassLayout(betweenLaneModel(), "zh").edges["r-ac"];
        const straightGeo = { ...between, route: "straight" as const };
        const straightPos = edgeLabelPosition(straightGeo, "调用");
        expect(straightPos).toMatchObject({ anchor: "middle", vertical: false });
        expect(straightPos!.x).toBeCloseTo((between.start.x + between.end.x) / 2 - between.normal.x * 10);

        // Polyline: label goes to the longest segment. For e-order-pay the first horizontal
        // run (344→609 = 265px) beats the vertical lane (163px) → 10px above, centered.
        const poly = computeClassLayout(sampleZhModel(), "zh").edges["e-order-pay"];
        const polyPos = edgeLabelPosition(poly, "发起支付");
        expect(polyPos).toMatchObject({ anchor: "middle", vertical: false });
        expect(polyPos!.x).toBeCloseTo((poly.points[0].x + poly.points[1].x) / 2);
        expect(polyPos!.y).toBeCloseTo(poly.points[0].y - 10);
        // A polyline whose longest segment is vertical → 9px right of that segment.
        const verticalPoly = {
            ...poly,
            points: [
                { x: 0, y: 0 },
                { x: 20, y: 0 },
                { x: 20, y: 200 },
                { x: 40, y: 200 }
            ]
        };
        const vPos = edgeLabelPosition(verticalPoly, "标签");
        expect(vPos).toEqual({ x: 29, y: 100, anchor: "start", vertical: true });
    });

    it("uses the documented color tokens", () => {
        expect(UML_COLORS).toMatchObject({
            classFill: "#dae8fc",
            classStroke: "#6c8ebf",
            ifaceFill: "#d5e8d4",
            ifaceStroke: "#82b366",
            pkgTab: "#fff2cc",
            pkgLine: "#c9b25c",
            pkgText: "#7c5a12",
            edge: "#475569",
            accent: "#2563eb",
            danger: "#dc2626"
        });
    });
});
