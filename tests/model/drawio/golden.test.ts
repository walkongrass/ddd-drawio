import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildDrawio, type DrawioExportOptions } from "@/model/drawio/export";
import { validateDrawioXml } from "@/model/drawio/validateXml";
import { sampleModel, specialModel } from "./helpers";

const NOW = "2026-12-16T03:30:00.000Z";

interface GoldenCase {
    name: string;
    file: string;
    model: () => ReturnType<typeof sampleModel>;
    options: DrawioExportOptions;
}

const CASES: GoldenCase[] = [
    {
        name: "ecommerce-zh (sample model, zh, legend)",
        file: "tests/golden/ecommerce-zh.drawio",
        model: sampleModel,
        options: { now: NOW, lang: "zh", includeLegend: true }
    },
    {
        name: "ecommerce-en (sample model, en, legend)",
        file: "tests/golden/ecommerce-en.drawio",
        model: sampleModel,
        options: { now: NOW, lang: "en", includeLegend: true }
    },
    {
        name: "ecommerce-no-legend (sample model, zh, no legend)",
        file: "tests/golden/ecommerce-no-legend.drawio",
        model: sampleModel,
        options: { now: NOW, lang: "zh", includeLegend: false }
    },
    {
        name: "special-zh (special characters + fallback rules)",
        file: "tests/golden/special-zh.drawio",
        model: specialModel,
        options: { now: NOW, lang: "zh", includeLegend: true }
    }
];

const updateGolden = typeof process !== "undefined" && process.env.UPDATE_GOLDEN === "1";

describe("golden .drawio files", () => {
    it.each(CASES)("$name matches the frozen bytes", (entry) => {
        const result = buildDrawio(entry.model(), entry.options);
        if (updateGolden) {
            mkdirSync("tests/golden", { recursive: true });
            writeFileSync(entry.file, result.xml, "utf8");
        }
        expect(existsSync(entry.file), `missing ${entry.file} (run with UPDATE_GOLDEN=1)`).toBe(true);
        expect(result.xml).toBe(readFileSync(entry.file, "utf8"));
        expect(validateDrawioXml(result.xml)).toEqual([]);
    });

    it("freezes the hard-asserted sample page sizes in the golden files", () => {
        const result = buildDrawio(sampleModel(), { now: NOW, lang: "zh", includeLegend: true });
        expect(result.pages.map((page) => [page.id, page.width, page.height])).toEqual([
            ["context-map", 912, 530],
            ["domain-model", 1194, 865]
        ]);
    });
});
