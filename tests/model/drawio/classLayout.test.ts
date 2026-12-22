import { describe, expect, it } from "vitest";
import {
    CLASS_GEOM,
    UML_COLORS,
    computeClassLayout,
    fitText,
    multBox,
    nodeMetrics,
    packRows,
    rectEdge,
    segHitsRect,
    type Box
} from "@/model/drawio/classLayout";
import { estTextWidth } from "@/model/drawio/textMetrics";
import { umlLabels } from "@/model/drawio/umlLabels";
import { parseMember } from "@/model/uml/parseMember";
import type { Model, RelationKind } from "@/model/uml/types";
import {
    betweenLaneModel,
    boundaryEmptyModel,
    minPageModel,
    nestedModel,
    rightLaneModel,
    sampleZhModel,
    specialModel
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

    it("matches the frozen page size and bounded context pre-order", () => {
        expect(layout.width).toBe(1029);
        expect(layout.height).toBe(394);
        expect(layout.pkgOrder).toEqual(["pkg-order", "pkg-product", "pkg-pay"]);
    });

    it("places the three top-level bounded contexts in one row at the page margin", () => {
        expect(layout.pkgBoxes["pkg-order"]).toMatchObject({ x: 28, y: 28, w: 332, h: 338 });
        expect(layout.pkgBoxes["pkg-product"]).toMatchObject({ x: 386, y: 28, w: 217, h: 152 });
        expect(layout.pkgBoxes["pkg-pay"]).toMatchObject({ x: 629, y: 28, w: 372, h: 336 });
        // Gaps between packages are ROOT_GAP (26).
        expect(layout.pkgBoxes["pkg-product"].x - (layout.pkgBoxes["pkg-order"].x + layout.pkgBoxes["pkg-order"].w)).toBe(26);
        expect(layout.pkgBoxes["pkg-pay"].x - (layout.pkgBoxes["pkg-product"].x + layout.pkgBoxes["pkg-product"].w)).toBe(26);
    });

    it("stacks classes inside a bounded context, centered, with gaps and padding", () => {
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

    it("computes every class box inside its bounded context and the page", () => {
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
    it("supports 3-level bounded context nesting with relative containment", () => {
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

    it("boundary-empty: empty bounded context + member-less class, minimal height 240", () => {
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

    it("multBox hugs the endpoint: 4px along the edge and 4px beside the line", () => {
        // Two equal-width classes stacked in one package → perfectly vertical edge.
        const verticalModel: Model = {
            name: "V",
            packages: [{ id: "p", parentId: null, name: "P" }],
            classifiers: [
                { id: "a", kind: "class", packageId: "p", name: "A", abstract: false, attributes: [], methods: [] },
                { id: "b", kind: "class", packageId: "p", name: "B", abstract: false, attributes: [], methods: [] }
            ],
            relations: [{ id: "e", kind: "ASSOCIATION", fromId: "a", toId: "b", label: "", fromMultiplicity: "", toMultiplicity: "" }]
        };
        const layout = computeClassLayout(verticalModel, "zh");
        const geo = layout.edges["e"];
        expect(geo.route).toBe("straight");
        expect(Math.abs(geo.endU.x)).toBeLessThan(0.4);
        expect(geo.endU.y).toBe(1);

        const toText = "0..*";
        const wTo = Math.round(estTextWidth(toText, 10.5)) + 10;
        // to end: U = -endU = (0,-1), S = (1,0), gap 4, sideGap 4 (association has no marker).
        expect(multBox("to", toText, geo, "ASSOCIATION", layout)).toEqual({
            x: geo.end.x + 4,
            y: geo.end.y - 20,
            w: wTo,
            h: 16
        });
        const fromText = "1";
        const wFrom = Math.round(estTextWidth(fromText, 10.5)) + 10;
        // from end: U = startU = (0,1), S = (-1,0) → the other side of the line.
        expect(multBox("from", fromText, geo, "ASSOCIATION", layout)).toEqual({
            x: geo.start.x - 4 - wFrom,
            y: geo.start.y + 4,
            w: wFrom,
            h: 16
        });
    });

    it("multBox uses an 8px side gap at marker ends and follows polyline end directions", () => {
        const verticalWith = (kind: RelationKind): Model => ({
            name: "V",
            packages: [{ id: "p", parentId: null, name: "P" }],
            classifiers: [
                { id: "a", kind: "class", packageId: "p", name: "A", abstract: false, attributes: [], methods: [] },
                { id: "b", kind: "class", packageId: "p", name: "B", abstract: false, attributes: [], methods: [] }
            ],
            relations: [{ id: "e", kind, fromId: "a", toId: "b", label: "", fromMultiplicity: "", toMultiplicity: "" }]
        });
        const baseLayout = computeClassLayout(verticalWith("ASSOCIATION"), "zh");
        const baseGeo = baseLayout.edges["e"];
        // from-end markers: aggregation / composition diamonds (sideGap 8).
        for (const kind of ["AGGREGATION", "COMPOSITION"] as const) {
            const layout = computeClassLayout(verticalWith(kind), "zh");
            const box = multBox("from", "1", layout.edges["e"], kind, layout);
            expect(box.x + box.w).toBe(baseGeo.start.x - 8);
            expect(box.y).toBe(baseGeo.start.y + 4);
        }
        // to-end markers: inheritance / realization triangles and the dependency arrow (sideGap 8).
        for (const kind of ["INHERITANCE", "REALIZATION", "DEPENDENCY", "DIRECTED_ASSOCIATION"] as const) {
            const layout = computeClassLayout(verticalWith(kind), "zh");
            const box = multBox("to", "0..*", layout.edges["e"], kind, layout);
            expect(box.x).toBe(baseGeo.end.x + 8);
            expect(box.y).toBe(baseGeo.end.y - 20);
        }

        // Between-lanes polyline: both straight runs are horizontal; from leaves to the right
        // (S below the line), to's leaving direction points left (S above the line).
        const polyLayout = computeClassLayout(betweenLaneModel(), "zh");
        const poly = polyLayout.edges["r-ac"];
        expect(poly.route).toBe("polyline");
        expect(poly.startU).toEqual({ x: 1, y: 0 });
        expect(poly.endU).toEqual({ x: 1, y: 0 });
        const wFrom = Math.round(estTextWidth("1", 10.5)) + 10;
        const wTo = Math.round(estTextWidth("0..*", 10.5)) + 10;
        expect(multBox("from", "1", poly, "DEPENDENCY", polyLayout)).toEqual({
            x: poly.start.x + 4,
            y: poly.start.y + 4,
            w: wFrom,
            h: 16
        });
        // DEPENDENCY has an open arrow at the to end → sideGap 8.
        expect(multBox("to", "0..*", poly, "DEPENDENCY", polyLayout)).toEqual({
            x: poly.end.x - 4 - wTo,
            y: poly.end.y - 8 - 16,
            w: wTo,
            h: 16
        });
    });

    it("multBox falls back deterministically: flip side first, then widen the gap", () => {
        const verticalModel: Model = {
            name: "V",
            packages: [{ id: "p", parentId: null, name: "P" }],
            classifiers: [
                { id: "a", kind: "class", packageId: "p", name: "A", abstract: false, attributes: [], methods: [] },
                { id: "b", kind: "class", packageId: "p", name: "B", abstract: false, attributes: [], methods: [] }
            ],
            relations: [{ id: "e", kind: "ASSOCIATION", fromId: "a", toId: "b", label: "", fromMultiplicity: "", toMultiplicity: "" }]
        };
        const layout = computeClassLayout(verticalModel, "zh");
        const geo = layout.edges["e"];
        const preferred = multBox("to", "0..*", geo, "ASSOCIATION", layout);
        expect(preferred.x).toBe(geo.end.x + 4);
        // Obstacle covering the preferred side → candidate ② flips to the other side.
        const flipped = multBox("to", "0..*", geo, "ASSOCIATION", layout, [preferred]);
        expect(flipped.x + flipped.w).toBe(geo.end.x - 4);
        expect(flipped.y).toBe(geo.end.y - 20);
        // Obstacles that block only the 4px-gap candidates on both sides → candidate ③ (preferred side, gap 10).
        const blockPreferred4 = { x: geo.end.x + 6, y: geo.end.y - 8, w: 4, h: 6 };
        const blockOther4 = { x: geo.end.x - 10, y: geo.end.y - 8, w: 4, h: 6 };
        const wide = multBox("to", "0..*", geo, "ASSOCIATION", layout, [blockPreferred4, blockOther4]);
        expect(wide.x).toBe(geo.end.x + 4);
        expect(wide.y).toBe(geo.end.y - 26);
    });

    it("labelBoxes place centered label rectangles beside the midpoint or longest segment", () => {
        const verticalModel: Model = {
            name: "V",
            packages: [{ id: "p", parentId: null, name: "P" }],
            classifiers: [
                { id: "a", kind: "class", packageId: "p", name: "A", abstract: false, attributes: [], methods: [] },
                { id: "b", kind: "class", packageId: "p", name: "B", abstract: false, attributes: [], methods: [] }
            ],
            relations: [{ id: "e", kind: "ASSOCIATION", fromId: "a", toId: "b", label: "调用", fromMultiplicity: "", toMultiplicity: "" }]
        };
        const layout = computeClassLayout(verticalModel, "zh");
        const geo = layout.edges["e"];
        expect(Math.abs(geo.endU.x)).toBeLessThan(0.4);
        const w = Math.round(estTextWidth("调用", 11.5)) + 10;
        const mid = { x: (geo.start.x + geo.end.x) / 2, y: (geo.start.y + geo.end.y) / 2 };
        // Vertical straight edge: the label rectangle starts 10px right of the midpoint, vertically centered at mid.y + 1.
        expect(layout.labelBoxes["e"]).toEqual({ x: mid.x + 10, y: mid.y + 1 - 9, w, h: 18 });

        // Polyline: label sits 10px above the longest horizontal run, centered horizontally.
        const sampleLayout = computeClassLayout(sampleZhModel(), "zh");
        const poly = sampleLayout.edges["e-order-pay"];
        const labelBox = sampleLayout.labelBoxes["e-order-pay"]!;
        const labelW = Math.round(estTextWidth("发起支付", 11.5)) + 10;
        expect(labelBox.w).toBe(labelW);
        expect(labelBox.h).toBe(18);
        expect(labelBox.x + labelBox.w / 2).toBeCloseTo((poly.points[0].x + poly.points[1].x) / 2);
        expect(labelBox.y + labelBox.h / 2).toBeCloseTo(poly.points[0].y - 10);

        // Empty labels produce no box.
        const unlabeled = computeClassLayout(betweenLaneModel(), "zh");
        expect(unlabeled.labelBoxes["r-ac"]).toBeNull();
    });

    it("jointly places both multiplicities, label and boxes with zero overlap (AC-35–AC-37)", () => {
        // Short vertical edge (30px gap) with both multiplicities and a label: the label must
        // yield outward along the side normal until nothing overlaps.
        const shortModel: Model = {
            name: "S",
            packages: [{ id: "p", parentId: null, name: "P" }],
            classifiers: [
                { id: "a", kind: "class", packageId: "p", name: "A", abstract: false, attributes: [], methods: [] },
                { id: "b", kind: "class", packageId: "p", name: "B", abstract: false, attributes: [], methods: [] }
            ],
            relations: [
                { id: "e", kind: "ASSOCIATION", fromId: "a", toId: "b", label: "关联", fromMultiplicity: "1", toMultiplicity: "0..*" }
            ]
        };
        const layout = computeClassLayout(shortModel, "zh");
        const geo = layout.edges["e"];
        const label = layout.labelBoxes["e"]!;
        const from = layout.multBoxes["e"].from!;
        const to = layout.multBoxes["e"].to!;
        expect(from).toBeDefined();
        expect(to).toBeDefined();
        const mid = { x: (geo.start.x + geo.end.x) / 2, y: (geo.start.y + geo.end.y) / 2 };
        // The to-multiplicity sits on the right of the line, so the label is pushed right
        // until its box clears it (first zero-overlap candidate: +36px along the side normal).
        expect(label.x).toBe(mid.x + 10 + 36);
        expect(label.y).toBe(mid.y + 1 - 9);
        // from stays on the left, to stays on the right (their default sides).
        expect(from.x + from.w).toBe(geo.start.x - 4);
        expect(to.x).toBe(geo.end.x + 4);

        const overlap = (a: Box, b: Box, pad = 2): number => {
            const x1 = Math.max(a.x, b.x - pad);
            const y1 = Math.max(a.y, b.y - pad);
            const x2 = Math.min(a.x + a.w, b.x + b.w + pad);
            const y2 = Math.min(a.y + a.h, b.y + b.h + pad);
            return x2 > x1 && y2 > y1 ? (x2 - x1) * (y2 - y1) : 0;
        };
        const classBoxes = Object.values(layout.boxes);
        for (const ann of [label, from, to]) {
            for (const cb of classBoxes) {
                expect(overlap(ann, cb)).toBe(0);
            }
        }
        expect(overlap(label, from)).toBe(0);
        expect(overlap(label, to)).toBe(0);
        expect(overlap(from, to)).toBe(0);
    });

    it("sample model annotations stay clear of class boxes and inside the page", () => {
        const model = sampleZhModel();
        const layout = computeClassLayout(model, "zh");
        const overlap = (a: Box, b: Box, pad = 2): number => {
            const x1 = Math.max(a.x, b.x - pad);
            const y1 = Math.max(a.y, b.y - pad);
            const x2 = Math.min(a.x + a.w, b.x + b.w + pad);
            const y2 = Math.min(a.y + a.h, b.y + b.h + pad);
            return x2 > x1 && y2 > y1 ? (x2 - x1) * (y2 - y1) : 0;
        };
        const classBoxes = Object.values(layout.boxes);
        for (const relation of model.relations) {
            const label = layout.labelBoxes[relation.id];
            const mult = layout.multBoxes[relation.id] ?? {};
            const annotations = [label, mult.from, mult.to].filter((box): box is Box => Boolean(box));
            for (const box of annotations) {
                expect(box.x).toBeGreaterThanOrEqual(0);
                expect(box.y).toBeGreaterThanOrEqual(0);
                expect(box.x + box.w).toBeLessThanOrEqual(layout.width);
                expect(box.y + box.h).toBeLessThanOrEqual(layout.height);
            }
            // Multiplicity boxes keep their 2px obstacle clearance from every class box.
            for (const mbox of [mult.from, mult.to].filter((box): box is Box => Boolean(box))) {
                for (const cb of classBoxes) {
                    expect(overlap(mbox, cb, 2), `multiplicity overlaps class box on ${relation.id}`).toBe(0);
                }
            }
            // The unshifted label base keeps its 10px side offset and just clears the class boxes.
            if (label) {
                for (const cb of classBoxes) {
                    expect(overlap(label, cb, 0), `label overlaps class box on ${relation.id}`).toBe(0);
                }
            }
            if (mult.from && mult.to) {
                expect(overlap(mult.from, mult.to, 2)).toBe(0);
            }
        }
        // The sample's short composition edge: the 4px candidates for 0..* run into the
        // adjacent class boxes, so the fixed sequence falls back to (-S, gap 10) — the
        // nearest class-safe spot (4px beside the line); the label then yields 12px
        // sideways (away from the line and clear of the order box below).
        const to = layout.multBoxes["e-order-items"].to!;
        const w = Math.round(estTextWidth("0..*", 10.5)) + 10;
        expect(to).toEqual({ x: 157.70256852143285, y: 168.5297492641634, w, h: 16 });
        const label = layout.labelBoxes["e-order-items"]!;
        expect(label.w).toBe(Math.round(estTextWidth("订单项", 11.5)) + 10);
        expect(label.h).toBe(18);
        expect(label.x).toBeCloseTo(107.15078441684011, 5);
        expect(label.y).toBeCloseTo(174.21948777941773, 5);
        // Label box and multiplicity box clear each other with the 2px obstacle pad.
        expect(overlap(label, to, 2)).toBe(0);
        const glyph = (box: Box, text: string, fs: number): Box => ({
            x: box.x + box.w / 2 - estTextWidth(text, fs) / 2,
            y: box.y + box.h / 2 - fs * 0.7,
            w: estTextWidth(text, fs),
            h: fs * 1.4
        });
        expect(overlap(glyph(label, "订单项", 11.5), glyph(to, "0..*", 10.5), 0)).toBe(0);
    });

    it("keeps annotation boxes inside every fixture page (page size is computed after labels)", () => {
        for (const model of [sampleZhModel(), nestedModel(), specialModel()]) {
            const layout = computeClassLayout(model, "zh");
            const boxes: Box[] = [
                ...Object.values(layout.boxes),
                ...Object.values(layout.pkgBoxes),
                ...Object.values(layout.labelBoxes).filter((box): box is Box => box !== null),
                ...Object.values(layout.multBoxes).flatMap((mult) => [mult.from, mult.to].filter((box): box is Box => Boolean(box)))
            ];
            for (const box of boxes) {
                expect(box.x).toBeGreaterThanOrEqual(-0.05);
                expect(box.y).toBeGreaterThanOrEqual(-0.05);
                expect(box.x + box.w).toBeLessThanOrEqual(layout.width + 0.05);
                expect(box.y + box.h).toBeLessThanOrEqual(layout.height + 0.05);
            }
        }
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
