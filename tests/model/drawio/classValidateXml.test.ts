import { describe, expect, it } from "vitest";
import { validateClassXml } from "@/model/drawio/classValidateXml";
import { buildClassDiagramXml } from "@/model/drawio/classDiagram";
import { boundaryEmptyModel, nestedModel, rightLaneModel, sampleZhModel, specialModel } from "./umlFixtures";

const NOW = "2026-12-16T08:30:00.000Z";

function xmlOf(model = sampleZhModel()): string {
    return buildClassDiagramXml(model, { lang: "zh", modified: NOW }).xml;
}

function codes(xml: string): string[] {
    return validateClassXml(xml).map((issue) => issue.code);
}

describe("validateClassXml", () => {
    it("accepts the generated sample, nested, special, boundary and right-lane files", () => {
        expect(validateClassXml(xmlOf(sampleZhModel()))).toEqual([]);
        expect(validateClassXml(xmlOf(nestedModel()))).toEqual([]);
        expect(validateClassXml(xmlOf(specialModel()))).toEqual([]);
        expect(validateClassXml(xmlOf(boundaryEmptyModel()))).toEqual([]);
        expect(validateClassXml(xmlOf(rightLaneModel()))).toEqual([]);
    });

    it("reports malformed XML and a wrong root", () => {
        expect(codes("<mxfile><diagram>")).toContain("xml.parse");
        expect(codes("<root />")).toContain("mxfile.missing");
    });

    it("requires exactly one diagram with id/name and one mxGraphModel", () => {
        const xml = xmlOf();
        const two = xml.replace("</mxfile>", '  <diagram id="other" name="x"><mxGraphModel pageWidth="10" pageHeight="10"><root /></mxGraphModel></diagram>\n</mxfile>');
        expect(codes(two)).toContain("diagram.count");
        const unnamed = xml.replace('name="类图"', 'name=" "');
        expect(codes(unnamed)).toContain("diagram.name");
        const noId = xml.replace('id="class-diagram"', 'id=""');
        expect(codes(noId)).toContain("diagram.id");
    });

    it("flags duplicate ids", () => {
        const xml = xmlOf().replace('id="rel-e-item-product"', 'id="rel-e-order-items"');
        expect(codes(xml)).toContain("cell.id.duplicate");
    });

    it("flags missing parent references on vertices and edges", () => {
        const missingParent = xmlOf().replace('vertex="1" parent="pkg-pkg-order"', 'vertex="1" parent="pkg-missing"');
        expect(codes(missingParent)).toContain("cell.parent.missing");
        const missingSource = xmlOf().replace('source="node-n-order-item"', 'source="node-missing"');
        expect(codes(missingSource)).toContain("edge.source.missing");
        const missingTarget = xmlOf().replace('target="node-n-channel"', 'target="node-missing"');
        expect(codes(missingTarget)).toContain("edge.target.missing");
    });

    it("flags vertices whose accumulated absolute coordinates leave the page", () => {
        const xml = xmlOf();
        // Push the last-level package way outside the page.
        const overflow = xml.replace('<mxGeometry x="16" y="34" width="152" height="102" as="geometry" />', '<mxGeometry x="5000" y="34" width="152" height="102" as="geometry" />');
        expect(codes(overflow)).toContain("vertex.outOfPage");
        // A top-level class pushed past the bottom edge.
        const tall = xml.replace('<mxGeometry x="28" y="28" width="332" height="338" as="geometry" />', '<mxGeometry x="28" y="28" width="332" height="900" as="geometry" />');
        expect(codes(tall)).toContain("vertex.outOfPage");
    });

    it("flags invalid vertex geometry (negative size, non-numeric)", () => {
        const negative = xmlOf().replace('width="109" height="24"', 'width="-5" height="24"');
        expect(codes(negative)).toContain("vertex.geometry.invalid");
        const nonNumeric = xmlOf().replace('x="0" y="0" width="109" height="24"', 'x="abc" y="0" width="109" height="24"');
        expect(codes(nonNumeric)).toContain("vertex.geometry.invalid");
    });

    it("flags missing geometry and an empty modified attribute", () => {
        const noGeo = xmlOf().replace(/<mxGeometry x="0" y="30" width="152" height="18" as="geometry" \/>/, "");
        expect(codes(noGeo)).toContain("cell.geometry.missing");
        const noModified = xmlOf().replace(/ modified="[^"]*"/, ' modified=""');
        expect(codes(noModified)).toContain("mxfile.modified");
    });

    it("flags invalid edge waypoint coordinates", () => {
        const bad = xmlOf().replace('<mxPoint x="609" y="272" />', '<mxPoint x="oops" y="272" />');
        expect(codes(bad)).toContain("edge.point.invalid");
    });

    it("accumulates nested relative coordinates correctly (deep node inside 3-level bounded contexts)", () => {
        const xml = xmlOf(nestedModel());
        // Sanity: the file has nested parents and still validates clean.
        expect(validateClassXml(xml)).toEqual([]);
        // Moving the innermost node by a small offset keeps it inside the page.
        const moved = xml.replace(/(<mxCell id="node-n-order"[\s\S]*?<mxGeometry x=")16(" y=")/, "$160$2");
        expect(validateClassXml(moved)).toEqual([]);
    });
});
