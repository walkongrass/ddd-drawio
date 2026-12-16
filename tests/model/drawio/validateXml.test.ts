import { describe, expect, it } from "vitest";
import { buildDrawio } from "@/model/drawio/export";
import { validateDrawioXml } from "@/model/drawio/validateXml";
import { buildMxfile, vertex } from "@/model/drawio/xml";
import { sampleModel } from "./helpers";

const NOW = "2026-12-16T03:30:00.000Z";

function sampleXml(includeLegend = true): string {
    return buildDrawio(sampleModel(), { includeLegend, now: NOW, lang: "zh" }).xml;
}

function codes(xml: string): string[] {
    return validateDrawioXml(xml).map((issue) => issue.code);
}

describe("validateDrawioXml", () => {
    it("accepts the generated sample document (2 pages, legend on/off)", () => {
        expect(validateDrawioXml(sampleXml(true))).toEqual([]);
        expect(validateDrawioXml(sampleXml(false))).toEqual([]);
    });

    it("reports unreadable XML", () => {
        expect(codes("<mxfile><diagram></mxfile>")).toContain("xml.parse");
        expect(codes("not xml at all")).toContain("xml.parse");
    });

    it("requires an mxfile root and 1–2 diagrams with known ids", () => {
        expect(codes("<other />")).toEqual(["mxfile.missing"]);
        const three = buildMxfile({
            modified: NOW,
            diagrams: [0, 1, 2].map((index) => ({
                id: "context-map",
                name: "上下文映射",
                width: 100,
                height: 100,
                cells: [vertex("v", "1", "", "text;", 0, 0, 10, 10)]
            }))
        });
        const threeCodes = codes(three);
        expect(threeCodes).toContain("diagram.count");
        expect(threeCodes).toContain("diagram.duplicate");
    });

    it("flags duplicate cell ids, missing endpoints, bad parents, cycles and bad geometry", () => {
        const xml = sampleXml(false);
        // Duplicate id in the same page.
        const dup = xml.replace('<mxCell id="ctx-ctx-catalog"', '<mxCell id="ctx-ctx-order"');
        expect(codes(dup)).toContain("cell.duplicateId");

        // Edge with a missing target.
        const badTarget = xml.replace('target="ctx-ctx-catalog"', 'target="ctx-missing"');
        expect(codes(badTarget)).toContain("edge.target");

        // Missing parent reference.
        const badParent = xml.replace('parent="band-ctx-order"', 'parent="band-missing"');
        expect(codes(badParent)).toContain("cell.parentMissing");

        // Parent cycle.
        const cycle = buildMxfile({
            modified: NOW,
            diagrams: [
                {
                    id: "context-map",
                    name: "上下文映射",
                    width: 100,
                    height: 100,
                    cells: [
                        vertex("a", "b", "A", "text;", 0, 0, 10, 10),
                        vertex("b", "a", "B", "text;", 0, 0, 10, 10)
                    ]
                }
            ]
        });
        expect(codes(cycle)).toContain("cell.parentCycle");

        // Non-numeric / non-positive geometry.
        const badGeometry = xml.replace('width="216" height="92"', 'width="abc" height="0"');
        expect(codes(badGeometry)).toEqual(expect.arrayContaining(["geometry.value", "geometry.size"]));

        // Invalid page size.
        const badPage = xml.replace('pageWidth="912"', 'pageWidth="nope"');
        expect(codes(badPage)).toContain("graphmodel.pageWidth");

        // Edge geometry must be relative.
        const badRelative = xml.replace('<mxGeometry relative="1" as="geometry" />', '<mxGeometry as="geometry" />');
        expect(codes(badRelative)).toContain("edge.relative");
    });

    it("rejects cells disconnected from the default layer or with a broken nested hierarchy", () => {
        const xml = buildMxfile({
            modified: NOW,
            diagrams: [
                {
                    id: "domain-model",
                    name: "领域模型",
                    width: 400,
                    height: 300,
                    cells: [
                        vertex("band-c", "1", "C", "swimlane;", 0, 0, 300, 200),
                        vertex("agg-a", "1", "A", "swimlane;", 10, 40, 100, 100),
                        vertex("ev-e", "1", "E", "hexagon;", 150, 40, 100, 40),
                        vertex("svc-s", "1", "S", "rounded;", 10, 150, 80, 40)
                    ]
                }
            ]
        });
        const result = codes(xml);
        expect(result).toContain("hierarchy.agg");
        expect(result).toContain("hierarchy.event");
        expect(result).toContain("hierarchy.service");
    });

    it("requires the root layer cells 0 and 1", () => {
        const xml = buildMxfile({
            modified: NOW,
            diagrams: [{ id: "context-map", name: "上下文映射", width: 100, height: 100, cells: [] }]
        }).replace('<mxCell id="1" parent="0" />', "");
        expect(codes(xml)).toContain("root.one");
    });
});
