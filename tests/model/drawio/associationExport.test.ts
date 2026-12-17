import { describe, expect, it } from "vitest";
import {
    ASSOC_EDGE_STYLE,
    EDGE_BASE_STYLE,
    EDGE_KIND_STYLE,
    EDGE_STRAIGHT_PREFIX,
    buildClassDiagramXml
} from "@/model/drawio/classDiagram";
import { computeClassLayout } from "@/model/drawio/classLayout";
import { validateClassXml } from "@/model/drawio/classValidateXml";
import { num } from "@/model/drawio/xml";
import { directedAssociationModel, sampleZhModel } from "./umlFixtures";

const NOW = "2026-12-17T08:30:00.000Z";

function parse(xml: string): Document {
    return new DOMParser().parseFromString(xml, "text/xml");
}

function cell(doc: Document, id: string): Element {
    const found = doc.querySelector(`mxCell[id="${id}"]`);
    expect(found, `cell ${id}`).not.toBeNull();
    return found as Element;
}

describe("directed association + association class export (§10.5 / §10.8 / AC-70 / AC-79)", () => {
    it("exports DIRECTED_ASSOCIATION as a solid open-arrow edge (no dash) and emits rel-assoc-{edgeId}", () => {
        const model = directedAssociationModel();
        const layout = computeClassLayout(model, "zh");
        const build = buildClassDiagramXml(model, { lang: "zh", modified: NOW });
        const doc = parse(build.xml);

        // 1) The relation edge uses the directed-association style (solid line + open arrow at the target).
        const rel = cell(doc, "rel-e-customer-order");
        const relStyle = rel.getAttribute("style") ?? "";
        expect(relStyle.endsWith(EDGE_KIND_STYLE.DIRECTED_ASSOCIATION)).toBe(true);
        expect(EDGE_KIND_STYLE.DIRECTED_ASSOCIATION).toBe("startArrow=none;endArrow=open;endFill=0;endSize=10;");
        expect(relStyle).not.toContain("dashed=1");
        expect(rel.getAttribute("value")).toBe("");
        if (layout.edges["e-customer-order"].route === "straight") {
            expect(relStyle).toBe(EDGE_STRAIGHT_PREFIX + EDGE_BASE_STYLE + EDGE_KIND_STYLE.DIRECTED_ASSOCIATION);
        }

        // 2) The free-endpoint dashed edge rel-assoc-{edgeId}: style, points, no value / source / target.
        const assoc = cell(doc, "rel-assoc-e-customer-order");
        expect(assoc.getAttribute("edge")).toBe("1");
        expect(assoc.getAttribute("parent")).toBe("1");
        expect(assoc.getAttribute("style")).toBe(
            "edgeStyle=none;rounded=0;html=1;startArrow=none;endArrow=none;dashed=1;dashPattern=6 4;strokeColor=#475569;strokeWidth=1.5;"
        );
        expect(assoc.getAttribute("style")).toBe(ASSOC_EDGE_STYLE);
        expect(assoc.getAttribute("value")).toBeNull();
        expect(assoc.getAttribute("source")).toBeNull();
        expect(assoc.getAttribute("target")).toBeNull();
        const assocGeo = layout.assocEdges["e-customer-order"];
        const points = Array.from(assoc.querySelectorAll("mxGeometry > mxPoint"));
        expect(points.map((p) => [p.getAttribute("as"), p.getAttribute("x"), p.getAttribute("y")])).toEqual([
            ["sourcePoint", num(assocGeo.sx), num(assocGeo.sy)],
            ["targetPoint", num(assocGeo.ex), num(assocGeo.ey)]
        ]);

        // 3) Cell order inside the relation block: rel → label → rel-mf → rel-mt → rel-assoc.
        const order = ["rel-e-customer-order\"", "rel-label-e-customer-order\"", "rel-mf-e-customer-order\"", "rel-mt-e-customer-order\"", "rel-assoc-e-customer-order\""].map(
            (needle) => build.xml.indexOf(needle)
        );
        expect(order.every((index) => index >= 0)).toBe(true);
        expect([...order].sort((a, b) => a - b)).toEqual(order);

        // 4) The anchored association class node is a root-level vertex inside the page; page size matches layout.
        const node = cell(doc, "node-n-order-line");
        expect(node.getAttribute("parent")).toBe("1");
        const geo = node.querySelector("mxGeometry") as Element;
        expect(Number(geo.getAttribute("x"))).toBe(layout.boxes["n-order-line"].x);
        expect(Number(geo.getAttribute("y"))).toBe(layout.boxes["n-order-line"].y);
        expect(build.width).toBe(layout.width);
        expect(build.height).toBe(layout.height);
        expect(layout.boxes["n-order-line"].y).toBeGreaterThan(layout.assocEdges["e-customer-order"].ay);
        expect(layout.boxes["n-order-line"].y + layout.boxes["n-order-line"].h).toBeLessThanOrEqual(layout.height);

        // 5) Structural validator accepts the free-endpoint edge.
        expect(validateClassXml(build.xml)).toEqual([]);
    });

    it("does not emit rel-assoc cells when no relation has an association class", () => {
        const build = buildClassDiagramXml(sampleZhModel(), { lang: "zh", modified: NOW });
        expect(build.xml).not.toContain("rel-assoc-");
        expect(validateClassXml(build.xml)).toEqual([]);
    });
});

describe("validateClassXml — free-endpoint edges (AC-79)", () => {
    function directedXml(): string {
        return buildClassDiagramXml(directedAssociationModel(), { lang: "zh", modified: NOW }).xml;
    }

    it("accepts a free-endpoint edge carrying sourcePoint and targetPoint without source / target", () => {
        const xml = directedXml();
        expect(xml).toMatch(/<mxCell id="rel-assoc-e-customer-order"[^>]*edge="1"[^>]*>/);
        expect(validateClassXml(xml)).toEqual([]);
    });

    it("flags a free-endpoint edge that lacks sourcePoint / targetPoint", () => {
        const xml = directedXml().replace(/\s*<mxPoint[^>]*as="targetPoint"[^>]*\/>/, "");
        expect(validateClassXml(xml).map((issue) => issue.code)).toContain("edge.endpoint.missing");
    });

    it("flags non-numeric sourcePoint / targetPoint coordinates on a free-endpoint edge", () => {
        const xml = directedXml().replace(/(as="sourcePoint")/, 'x="oops" $1').replace(/<mxPoint[^>]*as="sourcePoint"[^>]*\/>/, '<mxPoint x="oops" y="0" as="sourcePoint" />');
        expect(validateClassXml(xml).map((issue) => issue.code)).toContain("edge.point.invalid");
    });
});
