import { describe, expect, it } from "vitest";
import { buildClassDiagramXml } from "@/model/drawio/classDiagram";
import { validateClassXml } from "@/model/drawio/classValidateXml";
import type { Classifier, Model } from "@/model/uml/types";

const NOW = "2026-12-16T08:30:00.000Z";

function sizedModel(): Model {
    const a: Classifier = {
        id: "a",
        kind: "class",
        packageId: "p",
        name: "订单",
        abstract: false,
        attributes: [{ id: "m-a1", text: "- id: UUID" }],
        methods: [{ id: "m-m1", text: "+ total(): Money" }]
    };
    return {
        name: "sized",
        packages: [{ id: "p", parentId: null, name: "限界上下文" }],
        classifiers: [a],
        relations: []
    };
}

describe("class diagram export — classifier w / h size override (v0.2.0 §10.10 / AC-92)", () => {
    it("exports node-{id} with the effective width / height, member rows span it, rows stay top-aligned, XML is valid", () => {
        const model = sizedModel();
        model.layout = { classifiers: { a: { x: 16, y: 34, w: 320, h: 200 } } };
        const build = buildClassDiagramXml(model, { lang: "zh", modified: NOW });
        const xml = build.xml;
        expect(validateClassXml(xml)).toEqual([]);

        // Row parent = package; geometry uses the enlarged 320 × 200 box.
        expect(xml).toMatch(/<mxCell id="node-a" [^>]*vertex="1" parent="pkg-p">\s*<mxGeometry x="16" y="34" width="320" height="200" as="geometry" \/>/);
        // Member rows + divider keep their natural row offsets (top-aligned) and span the effective width.
        expect(xml).toContain('<mxGeometry x="0" y="30" width="320" height="18" as="geometry" />');
        expect(xml).toContain('<mxGeometry x="0" y="48" width="320" height="1.1" as="geometry" />');
        expect(xml).toContain('<mxGeometry x="0" y="48" width="320" height="18" as="geometry" />');
        // Package natural size encloses the sized manual node: 16 + 320 + 16 × 34 + 200 + 16 = 352 × 250; page 408 × 306.
        expect(xml).toMatch(/<mxCell id="pkg-p" [^>]*vertex="1" parent="1">\s*<mxGeometry x="28" y="28" width="352" height="250" as="geometry" \/>/);
        expect(build.width).toBe(408);
        expect(build.height).toBe(306);
        expect(xml).toContain('pageWidth="408" pageHeight="306"');
    });

    it("ignores a w / h override below the natural content size (export = natural box)", () => {
        const model = sizedModel();
        const plain = buildClassDiagramXml(model, { lang: "zh", modified: NOW }).xml;
        model.layout = { classifiers: { a: { x: 16, y: 34, w: 100, h: 20 } } };
        const shrunk = buildClassDiagramXml(model, { lang: "zh", modified: NOW });
        expect(validateClassXml(shrunk.xml)).toEqual([]);
        // Natural box of this class: 30 + 18 + 18 = 66 tall; width >= 152.
        const m = /<mxCell id="node-a" [^>]*>\s*<mxGeometry x="16" y="34" width="(\d+)" height="(\d+)"/.exec(shrunk.xml);
        expect(m).not.toBeNull();
        expect(Number(m![2])).toBe(66);
        const natural = /<mxCell id="node-a" [^>]*>\s*<mxGeometry x="[\d.]+" y="[\d.]+" width="(\d+)" height="(\d+)"/.exec(plain);
        expect(Number(m![1])).toBe(Number(natural![1]));
        expect(Number(m![2])).toBe(Number(natural![2]));
    });

    it("root-level sized node exports its enlarged geometry with parent=\"1\" and grows the page", () => {
        const model: Model = {
            name: "root",
            packages: [],
            classifiers: [{ id: "a", kind: "class", packageId: null, name: "A", abstract: false, attributes: [], methods: [] }],
            relations: []
        };
        model.layout = { classifiers: { a: { x: 28, y: 28, w: 500, h: 60 } } };
        const build = buildClassDiagramXml(model, { lang: "zh", modified: NOW });
        expect(validateClassXml(build.xml)).toEqual([]);
        expect(build.xml).toMatch(/<mxCell id="node-a" [^>]*vertex="1" parent="1">\s*<mxGeometry x="28" y="28" width="500" height="60" as="geometry" \/>/);
        // Page width = 28 + 500 + 28 = 556 (wider than the 380 minimum).
        expect(build.width).toBe(556);
    });
});
