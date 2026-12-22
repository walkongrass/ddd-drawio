import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildClassDiagramXml } from "@/model/drawio/classDiagram";
import { exportClassDiagram } from "@/model/drawio/classExport";
import { validateClassXml } from "@/model/drawio/classValidateXml";
import type { ExportLang } from "@/model/drawio/umlLabels";
import type { Model } from "@/model/uml/types";
import { boundaryEmptyModel, directedAssociationModel, manualRouteModel, nestedModel, nodeOverridesModel, notesModel, overridesModel, sampleZhModel, specialModel } from "./umlFixtures";

const NOW = "2026-12-16T08:30:00.000Z";

interface GoldenCase {
    name: string;
    file: string;
    model: () => Model;
    lang: ExportLang;
}

const CASES: GoldenCase[] = [
    { name: "sample-zh (sample model, zh)", file: "tests/golden/sample-zh.drawio", model: sampleZhModel, lang: "zh" },
    { name: "sample-en (sample model, en)", file: "tests/golden/sample-en.drawio", model: sampleZhModel, lang: "en" },
    { name: "special-chars (escaping + fontStyle markers)", file: "tests/golden/special-chars.drawio", model: specialModel, lang: "zh" },
    { name: "nested (3-level bounded contexts, empty pkg, unassigned, 6 kinds)", file: "tests/golden/nested.drawio", model: nestedModel, lang: "zh" },
    { name: "boundary-empty (empty pkg + member-less class, min height)", file: "tests/golden/boundary-empty.drawio", model: boundaryEmptyModel, lang: "zh" },
    { name: "overrides (root move + resize, negative x left overflow)", file: "tests/golden/overrides.drawio", model: overridesModel, lang: "zh" },
    { name: "node-overrides (in-bounded context manual node + root-level negative x/y)", file: "tests/golden/node-overrides.drawio", model: nodeOverridesModel, lang: "zh" },
    { name: "directed-association (7th kind + association class)", file: "tests/golden/directed-association.drawio", model: directedAssociationModel, lang: "zh" },
    { name: "notes (class / bounded context / relation + association class + manual position + shift)", file: "tests/golden/notes.drawio", model: notesModel, lang: "zh" },
    { name: "manual-route (manual waypoints, negative shift, association class + note)", file: "tests/golden/manual-route.drawio", model: manualRouteModel, lang: "zh" }
];

const updateGolden = typeof process !== "undefined" && process.env.UPDATE_GOLDEN === "1";

function stripModified(xml: string): string {
    return xml.replace(/ modified="[^"]*"/, ' modified=""');
}

describe("golden .drawio files (UML class diagram)", () => {
    it.each(CASES)("$name matches the frozen bytes", (entry) => {
        const result = exportClassDiagram(entry.model(), { lang: entry.lang, now: new Date(NOW) });
        if (updateGolden) {
            mkdirSync("tests/golden", { recursive: true });
            writeFileSync(entry.file, result.xml, "utf8");
        }
        expect(existsSync(entry.file), `missing ${entry.file} (run with UPDATE_GOLDEN=1)`).toBe(true);
        expect(result.xml).toBe(readFileSync(entry.file, "utf8"));
        expect(validateClassXml(result.xml)).toEqual([]);
    });

    it("freezes the sample page size and key counts", () => {
        const result = exportClassDiagram(sampleZhModel(), { lang: "zh", now: new Date(NOW) });
        expect(result.fileName).toBe("电商订单系统.drawio");
        expect(result.counts).toEqual({ packages: 3, classes: 5, interfaces: 1, attributes: 12, methods: 9, relations: 5, notes: 0 });
        expect([result.width, result.height]).toEqual([1029, 394]);
    });

    it("is deterministic except for the injected modified timestamp", () => {
        const a = buildClassDiagramXml(sampleZhModel(), { lang: "zh", modified: NOW });
        const b = buildClassDiagramXml(sampleZhModel(), { lang: "zh", modified: NOW });
        expect(a.xml).toBe(b.xml);
        const c = buildClassDiagramXml(sampleZhModel(), { lang: "zh", modified: "2026-12-17T00:00:00.000Z" });
        expect(c.xml).not.toBe(a.xml);
        expect(stripModified(c.xml)).toBe(stripModified(a.xml));
        // Every golden case except boundary-empty is stable across repeated exports too.
        for (const entry of CASES) {
            const first = exportClassDiagram(entry.model(), { lang: entry.lang, now: new Date(NOW) }).xml;
            const second = exportClassDiagram(entry.model(), { lang: entry.lang, now: new Date(NOW) }).xml;
            expect(second).toBe(first);
        }
    });
});
