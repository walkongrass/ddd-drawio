import { describe, expect, it } from "vitest";
import {
    EDGE_BASE_STYLE,
    EDGE_KIND_STYLE,
    EDGE_ORTHO_PREFIX,
    EDGE_PORT_BETWEEN,
    EDGE_PORT_RIGHT,
    EDGE_STRAIGHT_PREFIX,
    MULTIPLICITY_STYLE,
    RELATION_LABEL_STYLE,
    UML_MXFILE_AGENT,
    UML_MXFILE_VERSION,
    buildClassDiagramXml,
    classBoxStyle,
    dividerStyle,
    interfaceBoxStyle,
    memberRowStyle,
    packageBoxStyle,
    packageTabStyle
} from "@/model/drawio/classDiagram";
import { computeClassLayout } from "@/model/drawio/classLayout";
import { estTextWidth } from "@/model/drawio/textMetrics";
import type { Model } from "@/model/uml/types";
import {
    betweenLaneModel,
    nestedModel,
    rightLaneModel,
    sampleZhModel,
    specialModel
} from "./umlFixtures";

const NOW = "2026-12-16T08:30:00.000Z";

function parse(xml: string): Document {
    const doc = new DOMParser().parseFromString(xml, "text/xml");
    expect(doc.querySelector("parsererror")).toBeNull();
    return doc;
}

function cells(doc: Document): Element[] {
    return Array.from(doc.querySelectorAll("root > mxCell"));
}

function cell(doc: Document, id: string): Element {
    const found = cells(doc).find((item) => item.getAttribute("id") === id);
    expect(found, `cell ${id} not found`).toBeDefined();
    return found as Element;
}

function geometry(el: Element): Element {
    const geo = Array.from(el.children).find((child) => child.tagName === "mxGeometry");
    expect(geo).toBeDefined();
    return geo as Element;
}

describe("XML skeleton and ordering", () => {
    const build = buildClassDiagramXml(sampleZhModel(), { lang: "zh", modified: NOW });

    it("emits the XML declaration and frozen mxfile header", () => {
        expect(build.xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<mxfile host="app.diagrams.net" modified="2026-12-16T08:30:00.000Z" agent="siyuan-uml-class-diagram" version="24.7.17" type="device">')).toBe(true);
        expect(UML_MXFILE_AGENT).toBe("siyuan-uml-class-diagram");
        expect(UML_MXFILE_VERSION).toBe("24.7.17");
        expect(build.xml.endsWith("</mxfile>\n")).toBe(true);
        const doc = parse(build.xml);
        expect(doc.documentElement.tagName).toBe("mxfile");
    });

    it("has exactly one compressed-free diagram named per language", () => {
        const zh = parse(build.xml);
        const diagrams = zh.querySelectorAll("diagram");
        expect(diagrams).toHaveLength(1);
        expect(diagrams[0].getAttribute("id")).toBe("class-diagram");
        expect(diagrams[0].getAttribute("name")).toBe("类图");
        expect(build.xml).not.toContain("base64");
        const en = parse(buildClassDiagramXml(sampleZhModel(), { lang: "en", modified: NOW }).xml);
        expect(en.querySelector("diagram")?.getAttribute("name")).toBe("Class Diagram");
    });

    it("sets page size from the shared layout on mxGraphModel", () => {
        const doc = parse(build.xml);
        const model = doc.querySelector("mxGraphModel") as Element;
        const layout = computeClassLayout(sampleZhModel(), "zh");
        expect(model.getAttribute("pageWidth")).toBe(String(layout.width));
        expect(model.getAttribute("pageHeight")).toBe(String(layout.height));
        expect(model.getAttribute("dx")).toBe("1200");
        expect(model.getAttribute("page")).toBe("1");
        expect(Array.from(doc.querySelectorAll("root > mxCell")).slice(0, 2).map((c) => [c.getAttribute("id"), c.getAttribute("parent")])).toEqual([
            ["0", null],
            ["1", "0"]
        ]);
        expect(build.xml).toContain('<mxCell id="0" />');
        expect(build.xml).toContain('<mxCell id="1" parent="0" />');
    });

    it("orders cells: bounded contexts+tab → classifiers+children → relations+multiplicities", () => {
        const doc = parse(build.xml);
        const ids = cells(doc).map((c) => c.getAttribute("id"));
        expect(ids.slice(0, 8)).toEqual([
            "0",
            "1",
            "pkg-pkg-order",
            "pkg-tab-pkg-order",
            "pkg-pkg-product",
            "pkg-tab-pkg-product",
            "pkg-pkg-pay",
            "pkg-tab-pkg-pay"
        ]);
        // 订单行 OrderItem: 3 attrs → div → 1 method.
        const start = ids.indexOf("node-n-order-item");
        expect(ids.slice(start, start + 6)).toEqual([
            "node-n-order-item",
            "node-n-order-item-a-m-order-item-a1",
            "node-n-order-item-a-m-order-item-a2",
            "node-n-order-item-a-m-order-item-a3",
            "node-n-order-item-div",
            "node-n-order-item-m-m-order-item-m1"
        ]);
        // Relations: each edge is followed by rel-label-{id} (when labelled) → rel-mf → rel-mt.
        const relStart = ids.indexOf("rel-e-order-items");
        expect(ids.slice(relStart)).toEqual([
            "rel-e-order-items",
            "rel-label-e-order-items",
            "rel-mt-e-order-items",
            "rel-e-item-product",
            "rel-mt-e-item-product",
            "rel-e-order-pay",
            "rel-label-e-order-pay",
            "rel-e-card-channel",
            "rel-e-alipay-channel"
        ]);
    });
});

describe("class / interface swimlane boxes", () => {
    const doc = parse(buildClassDiagramXml(sampleZhModel(), { lang: "zh", modified: NOW }).xml);

    it("renders class boxes as native swimlane containers with frozen styles", () => {
        const order = cell(doc, "node-n-order");
        expect(order.getAttribute("parent")).toBe("pkg-pkg-order");
        expect(order.getAttribute("value")).toBe("订单 Order");
        expect(order.getAttribute("style")).toBe(classBoxStyle(false));
        expect(order.getAttribute("style")).toBe(
            "swimlane;whiteSpace=wrap;html=1;startSize=30;horizontal=1;rounded=0;fillColor=#dae8fc;swimlaneFillColor=#ffffff;strokeColor=#6c8ebf;strokeWidth=1.5;align=center;verticalAlign=middle;fontStyle=1;fontSize=13.5;fontColor=#1f2328;container=1;collapsible=0;recursiveResize=0;"
        );
    });

    it("uses fontStyle=3 for abstract classes", () => {
        const nested = parse(buildClassDiagramXml(nestedModel(), { lang: "zh", modified: NOW }).xml);
        expect(cell(nested, "node-n-entity").getAttribute("style")).toContain("fontStyle=3;");
        expect(cell(nested, "node-n-entity").getAttribute("style")).toBe(classBoxStyle(true));
    });

    it("renders interface boxes with the two-line «interface» header (HTML value)", () => {
        const channel = cell(doc, "node-n-channel");
        expect(channel.getAttribute("style")).toBe(interfaceBoxStyle());
        expect(channel.getAttribute("style")).toContain("startSize=44;");
        expect(channel.getAttribute("style")).toContain("fillColor=#d5e8d4;");
        expect(channel.getAttribute("style")).toContain("strokeColor=#82b366;");
        expect(channel.getAttribute("value")).toBe(
            '<div style="line-height:1.2"><span style="font-size:10.5px;font-weight:600;color:#2f5d27">«interface»</span><br><b>支付渠道 PaymentChannel</b></div>'
        );
        // In the raw XML the HTML markup is attribute-escaped.
        expect(buildClassDiagramXml(sampleZhModel(), { lang: "zh", modified: NOW }).xml).toContain(
            'value="&lt;div style=&quot;line-height:1.2&quot;&gt;&lt;span style=&quot;font-size:10.5px;font-weight:600;color:#2f5d27&quot;&gt;«interface»&lt;/span&gt;&lt;br&gt;&lt;b&gt;支付渠道 PaymentChannel&lt;/b&gt;&lt;/div&gt;"'
        );
    });

    it("emits attribute rows, divider and method rows as child cells with relative geometry", () => {
        const order = cell(doc, "node-n-order");
        const layout = computeClassLayout(sampleZhModel(), "zh");
        const orderBox = layout.boxes["n-order"];
        const pkgBox = layout.pkgBoxes["pkg-order"];
        const geo = geometry(order);
        expect([geo.getAttribute("x"), geo.getAttribute("y"), geo.getAttribute("width"), geo.getAttribute("height")]).toEqual([
            String(orderBox.x - pkgBox.x),
            String(orderBox.y - pkgBox.y),
            String(orderBox.w),
            String(orderBox.h)
        ]);

        // Attribute rows: y = headerH + i*18, h=18, x=0, w=boxW.
        const a1 = cell(doc, "node-n-order-a-m-order-a1");
        expect(a1.getAttribute("parent")).toBe("node-n-order");
        expect(a1.getAttribute("value")).toBe("- id: UUID");
        expect(geometry(a1).getAttribute("x")).toBe("0");
        expect(geometry(a1).getAttribute("y")).toBe("30");
        expect(geometry(a1).getAttribute("width")).toBe("300");
        expect(geometry(a1).getAttribute("height")).toBe("18");
        expect(a1.getAttribute("style")).toBe(memberRowStyle(0));
        expect(a1.getAttribute("style")).toContain("overflow=hidden;whiteSpace=nowrap;");
        expect(geometry(cell(doc, "node-n-order-a-m-order-a4")).getAttribute("y")).toBe(String(30 + 3 * 18));

        // Divider at y = headerH + attrH (30 + 72 = 102), h = 1.1.
        const div = cell(doc, "node-n-order-div");
        expect(div.getAttribute("style")).toBe(dividerStyle("#6c8ebf"));
        expect(div.getAttribute("value")).toBe("");
        expect([geometry(div).getAttribute("x"), geometry(div).getAttribute("y"), geometry(div).getAttribute("width"), geometry(div).getAttribute("height")]).toEqual([
            "0",
            "102",
            "300",
            "1.1"
        ]);

        // Method rows start at headerH + attrH (30 + 72) and step by 18.
        expect(geometry(cell(doc, "node-n-order-m-m-order-m1")).getAttribute("y")).toBe("102");
        expect(geometry(cell(doc, "node-n-order-m-m-order-m2")).getAttribute("y")).toBe("120");
        expect(geometry(cell(doc, "node-n-order-m-m-order-m3")).getAttribute("y")).toBe("138");
    });

    it("keeps a 14px empty section without child cells and puts the divider between the sections", () => {
        const nested = parse(buildClassDiagramXml(nestedModel(), { lang: "zh", modified: NOW }).xml);
        // n-order-item: 2 attributes, no methods.
        const item = cell(nested, "node-n-order-item");
        expect(geometry(item).getAttribute("height")).toBe(String(30 + 36 + 14));
        expect(cell(nested, "node-n-order-item-div").getAttribute("style")).toBe(dividerStyle("#6c8ebf"));
        expect([geometry(cell(nested, "node-n-order-item-div")).getAttribute("y"), geometry(cell(nested, "node-n-order-item-div")).getAttribute("height")]).toEqual(["66", "1.1"]);
        expect(cells(nested).some((c) => (c.getAttribute("id") ?? "").startsWith("node-n-order-item-m-"))).toBe(false);

        // n-repo: interface with no attributes, 2 methods; divider is at 44+14 = 58.
        const repo = cell(nested, "node-n-repo");
        expect(geometry(repo).getAttribute("height")).toBe(String(44 + 14 + 36));
        expect(dividerColor(nested, "node-n-repo-div")).toBe("#82b366");
        expect(geometry(cell(nested, "node-n-repo-div")).getAttribute("y")).toBe("58");
        expect(geometry(cell(nested, "node-n-repo-m-m-repo-m1")).getAttribute("y")).toBe("58");
        expect(geometry(cell(nested, "node-n-repo-m-m-repo-m1")).getAttribute("height")).toBe("18");
    });

    it("applies fontStyle 4 for {static}, 2 for {abstract}, 2 when both; strips the markers", () => {
        const order = cell(doc, "node-n-order-m-m-order-m3");
        expect(order.getAttribute("value")).toBe("+ create(customerId: UUID): Order");
        expect(order.getAttribute("style")).toContain("fontStyle=4;");

        const special = parse(buildClassDiagramXml(specialModel(), { lang: "zh", modified: NOW }).xml);
        // child a3: "{ABSTRACT} - quoted..." → italic, markers removed.
        const a3 = cell(special, "node-sp-child-a-m-sp-child-a3");
        expect(a3.getAttribute("value")).toBe("- quoted: &quot;x&quot; &#39;y&#39; &amp; z");
        expect(a3.getAttribute("style")).toContain("fontStyle=2;");
        // child a4: "{Static} + count..." → underline.
        const a4 = cell(special, "node-sp-child-a-m-sp-child-a4");
        expect(a4.getAttribute("value")).toBe("+ count: int = 3");
        expect(a4.getAttribute("style")).toContain("fontStyle=4;");
        // mixed case abstract in method m2.
        const m2 = cell(special, "node-sp-child-m-m-sp-child-m2");
        expect(m2.getAttribute("value")).toBe("~ + apply(a: A&amp;B): void");
        expect(m2.getAttribute("style")).toContain("fontStyle=2;");
        // abstract method on the abstract parent.
        const parentM1 = cell(special, "node-sp-parent-m-m-sp-parent-m1");
        expect(parentM1.getAttribute("value")).toBe("+ run(): void");
        expect(parentM1.getAttribute("style")).toContain("fontStyle=2;");
        // static method on the interface.
        const ifaceM2 = cell(special, "node-sp-iface-m-m-sp-iface-m2");
        expect(ifaceM2.getAttribute("value")).toBe("+ open(): Closeable");
        expect(ifaceM2.getAttribute("style")).toContain("fontStyle=4;");
        // Both markers → abstract wins (italic 2, not 6 or 4+2).
        const dual = parse(
            buildClassDiagramXml(
                {
                    name: "M",
                    packages: [],
                    classifiers: [
                        {
                            id: "n-x",
                            kind: "class",
                            packageId: null,
                            name: "X",
                            abstract: false,
                            attributes: [],
                            methods: [{ id: "m1", text: "{static} {abstract} + both(): void" }]
                        }
                    ],
                    relations: []
                },
                { lang: "zh", modified: NOW }
            ).xml
        );
        expect(cell(dual, "node-n-x-m-m1").getAttribute("style")).toContain("fontStyle=2;");
        expect(cell(dual, "node-n-x-m-m1").getAttribute("value")).toBe("+ both(): void");
    });

    it("keeps blank member lines as an empty text cell of row height 18", () => {
        const model: Model = {
            name: "空行",
            packages: [],
            classifiers: [
                {
                    id: "n-x",
                    kind: "class",
                    packageId: null,
                    name: "X",
                    abstract: false,
                    attributes: [],
                    methods: [
                        { id: "m1", text: "+ a(): void" },
                        { id: "m2", text: "" },
                        { id: "m3", text: "+ b(): void" }
                    ]
                }
            ],
            relations: []
        };
        const withBlank = parse(buildClassDiagramXml(model, { lang: "zh", modified: NOW }).xml);
        const blank = cell(withBlank, "node-n-x-m-m2");
        expect(blank.getAttribute("value")).toBe("");
        expect(geometry(blank).getAttribute("y")).toBe(String(30 + 14 + 18));
        expect(geometry(blank).getAttribute("height")).toBe("18");
        expect(geometry(withBlank.querySelector('mxCell[id="node-n-x"]') as Element).getAttribute("height")).toBe(String(30 + 14 + 54));
    });
});

function dividerColor(doc: Document, id: string): string {
    const match = /fillColor=([^;]+);/.exec(cell(doc, id).getAttribute("style") ?? "");
    return match ? match[1] : "";
}

describe("packages", () => {
    const nested = parse(buildClassDiagramXml(nestedModel(), { lang: "zh", modified: NOW }).xml);

    it("uses transparent dashed containers + pkg-tab child cells with relative coordinates", () => {
        const platform = cell(nested, "pkg-p-platform");
        expect(platform.getAttribute("parent")).toBe("1");
        expect(platform.getAttribute("style")).toBe(packageBoxStyle());
        expect(platform.getAttribute("style")).toBe(
            "rounded=0;whiteSpace=wrap;html=1;container=1;collapsible=0;recursiveResize=0;fillColor=none;strokeColor=#c9b25c;strokeWidth=1.3;dashed=1;dashPattern=6 4;"
        );
        const order = cell(nested, "pkg-p-order");
        expect(order.getAttribute("parent")).toBe("pkg-p-platform");
        const aggregate = cell(nested, "pkg-p-aggregate");
        expect(aggregate.getAttribute("parent")).toBe("pkg-p-order");

        // Relative coordinates: child abs − parent abs, across 3 levels.
        const layout = computeClassLayout(nestedModel(), "zh");
        const rel = (childId: string, parentId: string | null): [string, string] => {
            const child = layout.pkgBoxes[childId];
            const parent = parentId ? layout.pkgBoxes[parentId] : { x: 0, y: 0 };
            return [String(child.x - parent.x), String(child.y - parent.y)];
        };
        expect([geometry(order).getAttribute("x"), geometry(order).getAttribute("y")]).toEqual(rel("p-order", "p-platform"));
        expect([geometry(aggregate).getAttribute("x"), geometry(aggregate).getAttribute("y")]).toEqual(rel("p-aggregate", "p-order"));
        // The tab cell sits at (0,0) of its package with height 24.
        const tab = cell(nested, "pkg-tab-p-aggregate");
        expect(tab.getAttribute("parent")).toBe("pkg-p-aggregate");
        expect(tab.getAttribute("value")).toBe("«package» 聚合");
        expect(tab.getAttribute("style")).toBe(packageTabStyle());
        expect([geometry(tab).getAttribute("x"), geometry(tab).getAttribute("y"), geometry(tab).getAttribute("height")]).toEqual(["0", "0", "24"]);
        const tabW = Math.round(estTextWidth("«package» 聚合", 11.5)) + 22;
        expect(geometry(tab).getAttribute("width")).toBe(String(tabW));

        // Unassigned classifier sits under the root cell "1".
        expect(cell(nested, "node-n-util").getAttribute("parent")).toBe("1");
        // Classifier inside the 3rd-level package is parented to it, relative to that package.
        const orderNode = cell(nested, "node-n-order");
        expect(orderNode.getAttribute("parent")).toBe("pkg-p-aggregate");
        const aggBox = layout.pkgBoxes["p-aggregate"];
        const orderBox = layout.boxes["n-order"];
        expect([geometry(orderNode).getAttribute("x"), geometry(orderNode).getAttribute("y")]).toEqual([
            String(orderBox.x - aggBox.x),
            String(orderBox.y - aggBox.y)
        ]);
    });

    it("renders the empty bounded context as a minimal 172×50 container with only its tab", () => {
        const empty = cell(nested, "pkg-p-empty");
        expect([geometry(empty).getAttribute("width"), geometry(empty).getAttribute("height")]).toEqual(["172", "50"]);
        const children = cells(nested).filter((c) => c.getAttribute("parent") === "pkg-p-empty").map((c) => c.getAttribute("id"));
        expect(children).toEqual(["pkg-tab-p-empty"]);
    });
});

describe("relations and multiplicities", () => {
    const sampleBuild = buildClassDiagramXml(sampleZhModel(), { lang: "zh", modified: NOW });
    const doc = parse(sampleBuild.xml);

    it("emits root-layer edges with frozen base style and per-kind endpoint segments", () => {
        const composition = cell(doc, "rel-e-order-items");
        expect(composition.getAttribute("edge")).toBe("1");
        expect(composition.getAttribute("parent")).toBe("1");
        expect(composition.getAttribute("source")).toBe("node-n-order");
        expect(composition.getAttribute("target")).toBe("node-n-order-item");
        // v1.2: the edge cell value is always empty; the label is a separate rel-label vertex.
        expect(composition.getAttribute("value")).toBe("");
        expect(composition.getAttribute("style")).toBe(EDGE_STRAIGHT_PREFIX + EDGE_BASE_STYLE + EDGE_KIND_STYLE.COMPOSITION);
        expect(composition.getAttribute("style")).toContain("startArrow=diamondThin;startFill=1;startSize=10;endArrow=none;endFill=0;");

        const assoc = cell(doc, "rel-e-item-product");
        expect(assoc.getAttribute("value")).toBe("");
        expect(assoc.getAttribute("style")).toBe(EDGE_STRAIGHT_PREFIX + EDGE_BASE_STYLE + "startArrow=none;endArrow=none;");

        const realize = cell(doc, "rel-e-card-channel");
        expect(realize.getAttribute("style")).toBe(EDGE_STRAIGHT_PREFIX + EDGE_BASE_STYLE + "startArrow=none;endArrow=block;endFill=0;endSize=10;dashed=1;dashPattern=6 4;");

        // Dependency is blocked → orthogonal + between ports + 2 waypoints.
        const dependency = cell(doc, "rel-e-order-pay");
        expect(dependency.getAttribute("value")).toBe("");
        expect(dependency.getAttribute("style")).toBe(
            EDGE_ORTHO_PREFIX + EDGE_BASE_STYLE + EDGE_PORT_BETWEEN + "startArrow=none;endArrow=open;endFill=0;endSize=10;dashed=1;dashPattern=6 4;"
        );
        const points = Array.from(geometry(dependency).querySelectorAll("Array > mxPoint"));
        expect(points.map((p) => [p.getAttribute("x"), p.getAttribute("y")])).toEqual([
            ["609", "272"],
            ["609", "109"]
        ]);
        // Straight edges have an empty geometry element (no Array, no ports).
        expect(geometry(assoc).children).toHaveLength(0);
        expect(assoc.getAttribute("style")).not.toContain("exitX");
    });

    it("covers inheritance / aggregation / realization kind style tokens", () => {
        expect(EDGE_KIND_STYLE.INHERITANCE).toBe("startArrow=none;endArrow=block;endFill=0;endSize=10;");
        expect(EDGE_KIND_STYLE.REALIZATION).toBe("startArrow=none;endArrow=block;endFill=0;endSize=10;dashed=1;dashPattern=6 4;");
        expect(EDGE_KIND_STYLE.ASSOCIATION).toBe("startArrow=none;endArrow=none;");
        expect(EDGE_KIND_STYLE.AGGREGATION).toBe("startArrow=diamondThin;startFill=0;startSize=10;endArrow=none;endFill=0;");
        expect(EDGE_KIND_STYLE.COMPOSITION).toBe("startArrow=diamondThin;startFill=1;startSize=10;endArrow=none;endFill=0;");
        expect(EDGE_KIND_STYLE.DEPENDENCY).toBe("startArrow=none;endArrow=open;endFill=0;endSize=10;dashed=1;dashPattern=6 4;");
        // v0.2.0 §10.5: directed association = dependency arrow on a solid line.
        expect(EDGE_KIND_STYLE.DIRECTED_ASSOCIATION).toBe("startArrow=none;endArrow=open;endFill=0;endSize=10;");
        // Nested sample uses all six kinds.
        const nested = parse(buildClassDiagramXml(nestedModel(), { lang: "zh", modified: NOW }).xml);
        const styles = Object.fromEntries(["r-inherit", "r-realize", "r-assoc", "r-aggregate", "r-compose", "r-depend"].map((id) => [id, cell(nested, `rel-${id}`).getAttribute("style")]));
        for (const kind of ["INHERITANCE", "REALIZATION", "ASSOCIATION", "AGGREGATION", "COMPOSITION", "DEPENDENCY"] as const) {
            expect(Object.values(styles).some((style) => style!.endsWith(EDGE_KIND_STYLE[kind]))).toBe(true);
        }
    });

    it("uses right-lane ports and 2 intermediate waypoints for right-side routes", () => {
        const right = parse(buildClassDiagramXml(rightLaneModel(), { lang: "zh", modified: NOW }).xml);
        const layout = computeClassLayout(rightLaneModel(), "zh");
        const edge = cell(right, "rel-r-ac");
        expect(edge.getAttribute("style")).toContain(EDGE_ORTHO_PREFIX);
        expect(edge.getAttribute("style")).toContain(EDGE_PORT_RIGHT);
        expect(edge.getAttribute("style")).not.toContain("entryX=0;");
        const points = Array.from(geometry(edge).querySelectorAll("Array > mxPoint")).map((p) => [p.getAttribute("x"), p.getAttribute("y")]);
        const geo = layout.edges["r-ac"];
        expect(points).toEqual([
            [String(geo.waypoints[0].x), String(geo.waypoints[0].y)],
            [String(geo.waypoints[1].x), String(geo.waypoints[1].y)]
        ]);
        expect(points).toHaveLength(2);
    });

    it("emits relation-label text vertices with frozen style and the shared labelBox geometry", () => {
        const layout = computeClassLayout(sampleZhModel(), "zh");
        expect(RELATION_LABEL_STYLE).toBe(
            "text;html=1;strokeColor=none;fillColor=none;align=center;verticalAlign=middle;fontSize=11.5;fontStyle=1;fontColor=#334155;connectable=0;resizable=0;rotatable=0;"
        );
        const round1 = (n: number): string => {
            const r = Math.round(n * 10) / 10;
            return Number.isInteger(r) ? String(r) : r.toFixed(1);
        };
        const label = cell(doc, "rel-label-e-order-items");
        expect(label.getAttribute("parent")).toBe("1");
        expect(label.getAttribute("vertex")).toBe("1");
        expect(label.getAttribute("value")).toBe("订单项");
        expect(label.getAttribute("style")).toBe(RELATION_LABEL_STYLE);
        const g = geometry(label);
        const lb = layout.labelBoxes["e-order-items"]!;
        expect(g.getAttribute("width")).toBe(String(Math.round(estTextWidth("订单项", 11.5)) + 10));
        expect(g.getAttribute("height")).toBe("18");
        expect(g.getAttribute("x")).toBe(round1(lb.x));
        expect(g.getAttribute("y")).toBe(round1(lb.y));
        expect(lb.w).toBe(Math.round(estTextWidth("订单项", 11.5)) + 10);

        // Polyline edge e-order-pay also gets its label as a vertex.
        const payLabel = cell(doc, "rel-label-e-order-pay");
        expect(payLabel.getAttribute("value")).toBe("发起支付");
        expect(payLabel.getAttribute("style")).toBe(RELATION_LABEL_STYLE);
        const plb = layout.labelBoxes["e-order-pay"]!;
        expect(geometry(payLabel).getAttribute("x")).toBe(round1(plb.x));
        expect(geometry(payLabel).getAttribute("y")).toBe(round1(plb.y));

        // Unlabelled relations have no rel-label vertex.
        expect(cells(doc).some((c) => c.getAttribute("id") === "rel-label-e-item-product")).toBe(false);
        expect(cells(doc).some((c) => c.getAttribute("id") === "rel-label-e-card-channel")).toBe(false);
    });

    it("emits multiplicity vertices only when trimmed text is non-empty, with frozen style and geometry from multBoxes", () => {
        const layout = computeClassLayout(sampleZhModel(), "zh");
        const mt = cell(doc, "rel-mt-e-order-items");
        expect(mt.getAttribute("parent")).toBe("1");
        expect(mt.getAttribute("value")).toBe("0..*");
        expect(mt.getAttribute("style")).toBe(MULTIPLICITY_STYLE);
        expect(MULTIPLICITY_STYLE).toContain("connectable=0;resizable=0;rotatable=0;");
        const w = Math.round(estTextWidth("0..*", 10.5)) + 10;
        const g = geometry(mt);
        expect(g.getAttribute("width")).toBe(String(w));
        expect(g.getAttribute("height")).toBe("16");
        // x, y are rounded to 1 decimal by num(); position is the shared multBox rectangle.
        const round1 = (n: number): string => {
            const r = Math.round(n * 10) / 10;
            return Number.isInteger(r) ? String(r) : r.toFixed(1);
        };
        const box = layout.multBoxes["e-order-items"].to!;
        expect(box.w).toBe(w);
        expect(g.getAttribute("x")).toBe(round1(box.x));
        expect(g.getAttribute("y")).toBe(round1(box.y));

        // No multiplicity vertices for relations without multiplicities.
        expect(cells(doc).some((c) => c.getAttribute("id") === "rel-mf-e-order-items")).toBe(false);
        expect(cells(doc).some((c) => c.getAttribute("id")?.startsWith("rel-m"))).toBe(true);
        expect(cells(doc).some((c) => c.getAttribute("id") === "rel-mf-e-order-pay")).toBe(false);
        expect(cells(doc).some((c) => c.getAttribute("id") === "rel-mt-e-order-pay")).toBe(false);

        // from + to both present (nested r-compose has label "包含" plus "1" and "0..*").
        const nested = parse(buildClassDiagramXml(nestedModel(), { lang: "zh", modified: NOW }).xml);
        expect(cell(nested, "rel-mf-r-compose").getAttribute("value")).toBe("1");
        expect(cell(nested, "rel-mt-r-compose").getAttribute("value")).toBe("0..*");
        const nestedLayout = computeClassLayout(nestedModel(), "zh");
        const nestedFrom = nestedLayout.multBoxes["r-compose"].from!;
        const nestedTo = nestedLayout.multBoxes["r-compose"].to!;
        expect(geometry(cell(nested, "rel-mf-r-compose")).getAttribute("x")).toBe(round1(nestedFrom.x));
        expect(geometry(cell(nested, "rel-mt-r-compose")).getAttribute("y")).toBe(round1(nestedTo.y));
        // Order: rel → rel-label → rel-mf → rel-mt.
        const ids = cells(nested).map((c) => c.getAttribute("id"));
        const at = ids.indexOf("rel-r-compose");
        expect(ids.slice(at, at + 4)).toEqual(["rel-r-compose", "rel-label-r-compose", "rel-mf-r-compose", "rel-mt-r-compose"]);
    });

    it("trims label and multiplicity for output but leaves user text otherwise untouched", () => {
        const model: Model = {
            name: "M",
            packages: [],
            classifiers: [
                { id: "a", kind: "class", packageId: null, name: "A", abstract: false, attributes: [], methods: [] },
                { id: "b", kind: "class", packageId: null, name: "B", abstract: false, attributes: [], methods: [] }
            ],
            relations: [
                { id: "e1", kind: "ASSOCIATION", fromId: "a", toId: "b", label: "  关联  ", fromMultiplicity: " 1 ", toMultiplicity: " 0..* " }
            ]
        };
        const trimmed = parse(buildClassDiagramXml(model, { lang: "zh", modified: NOW }).xml);
        expect(cell(trimmed, "rel-e1").getAttribute("value")).toBe("");
        expect(cell(trimmed, "rel-label-e1").getAttribute("value")).toBe("关联");
        expect(cell(trimmed, "rel-mf-e1").getAttribute("value")).toBe("1");
        expect(cell(trimmed, "rel-mt-e1").getAttribute("value")).toBe("0..*");
        const ids = cells(trimmed).map((c) => c.getAttribute("id"));
        expect(ids.slice(ids.indexOf("rel-e1"), ids.indexOf("rel-e1") + 4)).toEqual(["rel-e1", "rel-label-e1", "rel-mf-e1", "rel-mt-e1"]);
    });

    it("exports handwritten multiplicity values identically to presets", () => {
        const model: Model = {
            name: "M",
            packages: [],
            classifiers: [
                { id: "a", kind: "class", packageId: null, name: "A", abstract: false, attributes: [], methods: [] },
                { id: "b", kind: "class", packageId: null, name: "B", abstract: false, attributes: [], methods: [] }
            ],
            relations: [{ id: "e1", kind: "ASSOCIATION", fromId: "a", toId: "b", label: "", fromMultiplicity: "2..5", toMultiplicity: "n" }]
        };
        const docM = parse(buildClassDiagramXml(model, { lang: "zh", modified: NOW }).xml);
        expect(cell(docM, "rel-mf-e1").getAttribute("value")).toBe("2..5");
        expect(cell(docM, "rel-mt-e1").getAttribute("value")).toBe("n");
    });
});

describe("escaping and special characters", () => {
    const build = buildClassDiagramXml(specialModel(), { lang: "zh", modified: NOW });
    const doc = parse(build.xml);

    it("round-trips & < > \" ' through both escape layers", () => {
        expect(cell(doc, "node-sp-child").getAttribute("value")).toBe("子类 Child &amp; &lt;派生&gt; &quot;Q&quot;");
        expect(cell(doc, "node-sp-parent").getAttribute("value")).toBe("父类 Parent «基» &amp; &quot;P&quot;");
        expect(cell(doc, "pkg-tab-sp-pkg").getAttribute("value")).toBe("«package» A&amp;B &lt;包&gt; &quot;一&quot; &#39;x&#39;（组）");
        expect(cell(doc, "node-sp-child-a-m-sp-child-a1").getAttribute("value")).toBe("- items: List&lt;Map&lt;String, Int&gt;&gt;");
        expect(cell(doc, "node-sp-child-a-m-sp-child-a2").getAttribute("value")).toBe("- formula: a &lt; b &amp;&amp; c &gt; d");
        expect(cell(doc, "node-sp-child-m-m-sp-child-m3").getAttribute("value")).toBe("+ &quot;quoted&quot;(): &#39;single&#39; &amp; &lt;ok&gt;");
        expect(cell(doc, "rel-sp-inherit").getAttribute("value")).toBe("");
        expect(cell(doc, "rel-sp-inherit").getAttribute("source")).toBe("node-sp-child");
        expect(cell(doc, "rel-sp-inherit").getAttribute("target")).toBe("node-sp-parent");
        expect(cell(doc, "rel-label-sp-inherit").getAttribute("value")).toBe("继承 &amp; &lt;泛化&gt; &quot;x&quot;");
        expect(cell(doc, "rel-mt-sp-inherit").getAttribute("value")).toBe("a&amp;b&lt;c&gt;");
        expect(cell(doc, "rel-sp-depend").getAttribute("value")).toBe("");
        expect(cell(doc, "rel-label-sp-depend").getAttribute("value")).toBe("使用 &#39;I/O&#39; &amp; &lt;流&gt;（依赖）");
    });

    it("keeps the XML well-formed and the raw attribute double-escaped", () => {
        expect(build.xml).toContain("List&amp;lt;Map&amp;lt;String, Int&amp;gt;&amp;gt;");
        expect(build.xml).not.toContain("<流>");
        expect(build.xml).not.toContain("a < b");
    });
});
