import { describe, expect, it } from "vitest";
import { LABEL_DICTIONARY, getLabels, resolveLang } from "@/model/drawio/labels";
import { PATTERN_ORDER } from "@/model/drawio/styles";

describe("resolveLang", () => {
    it("maps zh* locales to zh and everything else to en", () => {
        expect(resolveLang("zh_CN")).toBe("zh");
        expect(resolveLang("zh-CN")).toBe("zh");
        expect(resolveLang("zh_Hans")).toBe("zh");
        expect(resolveLang("en_US")).toBe("en");
        expect(resolveLang("ja_JP")).toBe("en");
        expect(resolveLang("")).toBe("en");
        expect(resolveLang()).toBe("zh");
    });
});

describe("label dictionary", () => {
    it("has the same key set in zh and en with no key left untranslated", () => {
        const zhKeys = Object.keys(LABEL_DICTIONARY.zh).sort();
        const enKeys = Object.keys(LABEL_DICTIONARY.en).sort();
        expect(zhKeys).toEqual(enKeys);
        for (const key of zhKeys) {
            expect(LABEL_DICTIONARY.zh[key]).not.toBe("");
            expect(LABEL_DICTIONARY.en[key]).not.toBe("");
        }
    });

    it("matches the technical plan fixed strings for zh and en", () => {
        const zh = getLabels("zh");
        const en = getLabels("en");
        expect(zh.pluginName).toBe("DDD 建模");
        expect(zh.pageContextMap).toBe("上下文映射");
        expect(zh.pageDomainModel).toBe("领域模型");
        expect(en.pluginName).toBe("DDD Modeler");
        expect(en.pageContextMap).toBe("Context Map");
        expect(en.pageDomainModel).toBe("Domain Model");
        expect(zh.typeLabel("CORE")).toBe("核心域");
        expect(zh.typeLabel("SUPPORTING")).toBe("支撑域");
        expect(zh.typeLabel("GENERIC")).toBe("通用域");
        expect(en.typeLabel("CORE")).toBe("Core");
        expect(en.typeLabel("SUPPORTING")).toBe("Supporting");
        expect(en.typeLabel("GENERIC")).toBe("Generic");
        expect(zh.tagAggregateRoot).toBe("聚合根");
        expect(en.tagAggregateRoot).toBe("Aggregate Root");
        expect(zh.tagEntity).toBe("实体");
        expect(zh.tagValueObject).toBe("值对象");
        expect(en.tagEntity).toBe("Entity");
        expect(en.tagValueObject).toBe("Value Object");
        expect(zh.tagDomainEvent).toBe("领域事件");
        expect(zh.tagDomainService).toBe("领域服务");
        expect(zh.tagRepository).toBe("仓储");
        expect(en.tagDomainEvent).toBe("Domain Event");
        expect(en.tagDomainService).toBe("Domain Service");
        expect(en.tagRepository).toBe("Repository");
        expect(zh.sectionInvariants).toBe("不变量");
        expect(en.sectionInvariants).toBe("Invariants");
        expect(zh.edgeEmit).toBe("发出");
        expect(zh.edgeUse).toBe("使用");
        expect(en.edgeEmit).toBe("emits");
        expect(en.edgeUse).toBe("uses");
        expect(zh.edgeReference("customerId")).toBe("引用 · customerId");
        expect(zh.edgeReference("")).toBe("引用");
        expect(zh.edgeReference(undefined)).toBe("引用");
        expect(en.edgeReference("customerId")).toBe("references · customerId");
        expect(en.edgeReference(" ")).toBe("references");
        expect(zh.legendTitle).toBe("图例");
        expect(en.legendTitle).toBe("Legend");
        expect(zh.legendNote).toBe("箭头方向：下游（消费方）→ 上游（供应方）；连线第二行为补充说明");
        expect(zh.legendDomain).toContain("聚合卡片（聚合根 / 实体 / 值对象 / 不变量 / 仓储）");
        expect(en.legendDomain).toContain("Aggregate card (aggregate root / entity / value object / invariants / repository)");
        expect(zh.dialogExportPages).toBe("将导出以下页面");
        expect(zh.dialogIncludeLegend).toBe("包含图例");
        expect(zh.dialogDomainEmptyOnePage).toBe("领域模型暂无内容，本次仅导出 1 页");
        expect(en.dialogDomainEmptyOnePage).toContain("only 1 page will be exported");
    });

    it("labels all eight patterns in both languages", () => {
        const zh = getLabels("zh");
        const en = getLabels("en");
        const expected: Record<string, [string, string]> = {
            PARTNERSHIP: ["合作关系", "Partnership"],
            SHARED_KERNEL: ["共享内核 SK", "Shared Kernel (SK)"],
            CUSTOMER_SUPPLIER: ["客户-供应商 C/S", "Customer/Supplier (C/S)"],
            CONFORMIST: ["跟随者 CF", "Conformist (CF)"],
            ANTICORRUPTION_LAYER: ["防腐层 ACL", "Anticorruption Layer (ACL)"],
            OPEN_HOST_SERVICE: ["开放主机服务 OHS", "Open Host Service (OHS)"],
            PUBLISHED_LANGUAGE: ["发布语言 PL", "Published Language (PL)"],
            SEPARATE_WAYS: ["各行其道", "Separate Ways"]
        };
        expect(PATTERN_ORDER).toHaveLength(8);
        for (const pattern of PATTERN_ORDER) {
            expect(zh.patternLabel(pattern)).toBe(expected[pattern][0]);
            expect(en.patternLabel(pattern)).toBe(expected[pattern][1]);
        }
    });

    it("formats the export toast with English pluralization", () => {
        expect(getLabels("zh").toastExported("a.drawio", 1)).toBe("已导出 a.drawio（1 页）");
        expect(getLabels("zh").toastExported("a.drawio", 2)).toBe("已导出 a.drawio（2 页）");
        expect(getLabels("en").toastExported("a.drawio", 1)).toBe("Exported a.drawio (1 page)");
        expect(getLabels("en").toastExported("a.drawio", 2)).toBe("Exported a.drawio (2 pages)");
    });
});
