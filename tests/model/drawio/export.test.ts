import { describe, expect, it } from "vitest";
import { createEmptyModel, type Model } from "@/model/ddd/types";
import {
    ExportError,
    buildDrawio,
    exportPages,
    isDomainModelEmpty,
    sanitizeFileName
} from "@/model/drawio/export";
import { getLabels } from "@/model/drawio/labels";
import { validateDrawioXml } from "@/model/drawio/validateXml";
import { sampleModel } from "./helpers";

const NOW = "2026-12-16T03:30:00.000Z";

function contextsOnlyModel(): Model {
    const model = createEmptyModel("只有上下文");
    model.contexts = [
        { id: "a", name: "A", type: "CORE" },
        { id: "b", name: "B", type: "SUPPORTING" }
    ];
    model.relationships = [{ id: "r", fromContextId: "a", toContextId: "b", pattern: "CONFORMIST" }];
    return model;
}

describe("sanitizeFileName", () => {
    it("keeps normal names and appends .drawio", () => {
        expect(sanitizeFileName("电商订单系统")).toBe("电商订单系统.drawio");
        expect(sanitizeFileName("Order System v2")).toBe("Order System v2.drawio");
    });

    it("replaces illegal and control characters with spaces and collapses whitespace", () => {
        expect(sanitizeFileName('a\\b/c:d*e?f"g<h>i|j')).toBe("a b c d e f g h i j.drawio");
        expect(sanitizeFileName("a  b\tc\nd")).toBe("a b c d.drawio");
        expect(sanitizeFileName("x" + String.fromCharCode(0, 1) + "y")).toBe("x y.drawio");
    });

    it("trims and strips trailing dots and spaces", () => {
        expect(sanitizeFileName("  我的模型..  ")).toBe("我的模型.drawio");
        expect(sanitizeFileName("name. ")).toBe("name.drawio");
    });

    it("falls back to ddd-model when nothing remains", () => {
        expect(sanitizeFileName("")).toBe("ddd-model.drawio");
        expect(sanitizeFileName("   ")).toBe("ddd-model.drawio");
        expect(sanitizeFileName("...")).toBe("ddd-model.drawio");
        expect(sanitizeFileName(String.fromCharCode(0, 31))).toBe("ddd-model.drawio");
        expect(sanitizeFileName("/\\:")).toBe("ddd-model.drawio");
    });

    it("truncates to at most 80 characters before adding the extension", () => {
        const long = "长".repeat(100);
        const result = sanitizeFileName(long);
        expect(result).toBe("长".repeat(80) + ".drawio");
        expect(Array.from(result.replace(/\.drawio$/, ""))).toHaveLength(80);

        const dotsAfterCut = "a".repeat(79) + "..b";
        expect(sanitizeFileName(dotsAfterCut)).toBe("a".repeat(79) + ".drawio");
    });

    it("uses the label fallback name", () => {
        expect(sanitizeFileName("", getLabels("en"))).toBe("ddd-model.drawio");
    });
});

describe("page rules", () => {
    it("lays out the pages in fixed order with localized names", () => {
        const sample = sampleModel();
        expect(exportPages(sample, "zh")).toEqual([
            { id: "context-map", name: "上下文映射" },
            { id: "domain-model", name: "领域模型" }
        ]);
        expect(exportPages(sample, "en")).toEqual([
            { id: "context-map", name: "Context Map" },
            { id: "domain-model", name: "Domain Model" }
        ]);
        expect(exportPages(contextsOnlyModel(), "zh")).toEqual([{ id: "context-map", name: "上下文映射" }]);
        expect(exportPages(createEmptyModel(""), "zh")).toEqual([]);
    });

    it("detects the one-page hint when only contexts exist", () => {
        expect(isDomainModelEmpty(contextsOnlyModel())).toBe(true);
        expect(isDomainModelEmpty(sampleModel())).toBe(false);
        expect(isDomainModelEmpty(createEmptyModel(""))).toBe(false);
    });

    it("builds only page 1 when there is no domain-model content", () => {
        const result = buildDrawio(contextsOnlyModel(), { now: NOW, lang: "zh" });
        expect(result.pageCount).toBe(1);
        expect(result.pages.map((page) => page.id)).toEqual(["context-map"]);
        // Directed relationship → two layers (diagH 280); legend on by default →
        // contentW = max(216, 468, 560) = 560 → pageW 640; pageH = 40+280+28+142+40 = 530.
        expect(result.pages[0]).toMatchObject({ width: 640, height: 530 });
        expect(result.xml).not.toContain('id="domain-model"');
        expect(validateDrawioXml(result.xml)).toEqual([]);
    });

    it("throws ExportError EMPTY_MODEL for a model with no content at all", () => {
        let error: unknown;
        try {
            buildDrawio(createEmptyModel("空"), { now: NOW });
        } catch (err) {
            error = err;
        }
        expect(error).toBeInstanceOf(ExportError);
        expect((error as ExportError).code).toBe("EMPTY_MODEL");
    });
});

describe("buildDrawio", () => {
    it("exports the sample model as two pages with hard-asserted page sizes", () => {
        const result = buildDrawio(sampleModel(), { now: NOW, lang: "zh" });
        expect(result.pageCount).toBe(2);
        expect(result.pages).toEqual([
            { id: "context-map", name: "上下文映射", width: 912, height: 530 },
            { id: "domain-model", name: "领域模型", width: 1194, height: 865 }
        ]);
        expect(result.fileName).toBe("电商订单系统.drawio");
        expect(result.lang).toBe("zh");
        expect(result.includeLegend).toBe(true);
        expect(validateDrawioXml(result.xml)).toEqual([]);
    });

    it("supports English names, legend opt-out and injected timestamps", () => {
        const en = buildDrawio(sampleModel(), { now: new Date("2026-12-16T03:30:00.000Z"), lang: "en_US" });
        expect(en.lang).toBe("en");
        // English labels are longer, so the domain page wraps differently: 915 tall.
        expect(en.pages).toEqual([
            { id: "context-map", name: "Context Map", width: 912, height: 530 },
            { id: "domain-model", name: "Domain Model", width: 1194, height: 915 }
        ]);
        expect(en.xml).toContain('modified="2026-12-16T03:30:00.000Z"');
        expect(en.xml).toContain('name="Context Map"');
        expect(en.xml).toContain('name="Domain Model"');

        const noLegend = buildDrawio(sampleModel(), { now: NOW, lang: "zh", includeLegend: false });
        expect(noLegend.pages[0]).toMatchObject({ width: 912, height: 360 });
        expect(noLegend.pages[1]).toMatchObject({ width: 1194, height: 795 });
        expect(noLegend.xml).not.toContain('id="legend-box"');
        expect(noLegend.xml).not.toContain('id="legend-domain"');
    });

    it("is byte-identical for the same model and options, and changes only modified with now", () => {
        const model = sampleModel();
        const first = buildDrawio(model, { now: NOW, lang: "zh" });
        const second = buildDrawio(sampleModel(), { now: NOW, lang: "zh" });
        expect(first.xml).toBe(second.xml);
        expect(Buffer.from(first.xml, "utf8").equals(Buffer.from(second.xml, "utf8"))).toBe(true);

        const later = buildDrawio(model, { now: "2026-12-17T00:00:00.000Z", lang: "zh" });
        expect(later.xml.replace("2026-12-17T00:00:00.000Z", NOW)).toBe(first.xml);
    });

    it("emits UTF-8 without a BOM", () => {
        const result = buildDrawio(sampleModel(), { now: NOW, lang: "zh" });
        const bytes = Buffer.from(result.xml, "utf8");
        expect(Array.from(bytes.slice(0, 3))).not.toEqual([0xef, 0xbb, 0xbf]);
        expect(bytes[0]).toBe(0x3c);
    });

    it("keeps methods and attributes out of the XML bytes", () => {
        const base = buildDrawio(sampleModel(), { now: NOW, lang: "zh" }).xml;
        const model = sampleModel();
        for (const aggregate of model.aggregates) {
            aggregate.methods = [...(aggregate.methods ?? []), "extraMethod(): void"];
            aggregate.attributes = [...(aggregate.attributes ?? []), "extra: string"];
            for (const entity of aggregate.entities) entity.methods = ["e(): void"];
            for (const vo of aggregate.valueObjects) vo.methods = ["v(): void"];
        }
        expect(buildDrawio(model, { now: NOW, lang: "zh" }).xml).toBe(base);
    });

    it("handles a model with only aggregates/services (no relationships) defensively", () => {
        const model = sampleModel();
        model.relationships = [];
        const result = buildDrawio(model, { now: NOW, lang: "zh" });
        expect(result.pageCount).toBe(2);
        expect(validateDrawioXml(result.xml)).toEqual([]);
    });
});
