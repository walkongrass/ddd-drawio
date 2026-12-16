import type { ContextType, RelationPattern } from "@/model/ddd/types";

/** Export language: SiYuan UI locales starting with "zh" map to zh, others to en. */
export type ExportLang = "zh" | "en";

export function resolveLang(locale?: string): ExportLang {
    return String(locale ?? "zh")
        .trim()
        .toLowerCase()
        .startsWith("zh")
        ? "zh"
        : "en";
}

const TYPE_KEYS: Record<ContextType, string> = {
    CORE: "type.CORE",
    SUPPORTING: "type.SUPPORTING",
    GENERIC: "type.GENERIC"
};

const PATTERN_KEYS: Record<RelationPattern, string> = {
    PARTNERSHIP: "pattern.PARTNERSHIP",
    SHARED_KERNEL: "pattern.SHARED_KERNEL",
    CUSTOMER_SUPPLIER: "pattern.CUSTOMER_SUPPLIER",
    CONFORMIST: "pattern.CONFORMIST",
    ANTICORRUPTION_LAYER: "pattern.ANTICORRUPTION_LAYER",
    OPEN_HOST_SERVICE: "pattern.OPEN_HOST_SERVICE",
    PUBLISHED_LANGUAGE: "pattern.PUBLISHED_LANGUAGE",
    SEPARATE_WAYS: "pattern.SEPARATE_WAYS"
};

/** Full fixed-string dictionary (technical plan v1.5 §4.6). */
export const LABEL_DICTIONARY: Record<ExportLang, Record<string, string>> = {
    zh: {
        "plugin.name": "DDD 建模",
        "page.contextMap": "上下文映射",
        "page.domainModel": "领域模型",
        "type.CORE": "核心域",
        "type.SUPPORTING": "支撑域",
        "type.GENERIC": "通用域",
        "tag.aggregateRoot": "聚合根",
        "tag.entity": "实体",
        "tag.valueObject": "值对象",
        "tag.domainEvent": "领域事件",
        "tag.domainService": "领域服务",
        "tag.repository": "仓储",
        "section.invariants": "不变量",
        "edge.emit": "发出",
        "edge.use": "使用",
        "edge.reference": "引用 · {label}",
        "edge.referenceEmpty": "引用",
        "legend.title": "图例",
        "legend.note": "箭头方向：下游（消费方）→ 上游（供应方）；连线第二行为补充说明",
        "legend.domain":
            "聚合卡片（聚合根 / 实体 / 值对象 / 不变量 / 仓储）· 领域事件（虚线「发出」）· 领域服务（虚线「使用」）· 聚合间引用（虚线「引用 · 字段」）",
        "pattern.PARTNERSHIP": "合作关系",
        "pattern.SHARED_KERNEL": "共享内核 SK",
        "pattern.CUSTOMER_SUPPLIER": "客户-供应商 C/S",
        "pattern.CONFORMIST": "跟随者 CF",
        "pattern.ANTICORRUPTION_LAYER": "防腐层 ACL",
        "pattern.OPEN_HOST_SERVICE": "开放主机服务 OHS",
        "pattern.PUBLISHED_LANGUAGE": "发布语言 PL",
        "pattern.SEPARATE_WAYS": "各行其道",
        "file.defaultName": "ddd-model",
        "toast.exported": "已导出 {file}（{n} 页）",
        "dialog.exportPages": "将导出以下页面",
        "dialog.includeLegend": "包含图例",
        "dialog.domainEmptyOnePage": "领域模型暂无内容，本次仅导出 1 页"
    },
    en: {
        "plugin.name": "DDD Modeler",
        "page.contextMap": "Context Map",
        "page.domainModel": "Domain Model",
        "type.CORE": "Core",
        "type.SUPPORTING": "Supporting",
        "type.GENERIC": "Generic",
        "tag.aggregateRoot": "Aggregate Root",
        "tag.entity": "Entity",
        "tag.valueObject": "Value Object",
        "tag.domainEvent": "Domain Event",
        "tag.domainService": "Domain Service",
        "tag.repository": "Repository",
        "section.invariants": "Invariants",
        "edge.emit": "emits",
        "edge.use": "uses",
        "edge.reference": "references · {label}",
        "edge.referenceEmpty": "references",
        "legend.title": "Legend",
        "legend.note":
            "Arrows point from downstream (consumer) to upstream (supplier); the second line is a note",
        "legend.domain":
            'Aggregate card (aggregate root / entity / value object / invariants / repository) · Domain event (dashed "emits") · Domain service (dashed "uses") · Aggregate reference (dashed "references · field")',
        "pattern.PARTNERSHIP": "Partnership",
        "pattern.SHARED_KERNEL": "Shared Kernel (SK)",
        "pattern.CUSTOMER_SUPPLIER": "Customer/Supplier (C/S)",
        "pattern.CONFORMIST": "Conformist (CF)",
        "pattern.ANTICORRUPTION_LAYER": "Anticorruption Layer (ACL)",
        "pattern.OPEN_HOST_SERVICE": "Open Host Service (OHS)",
        "pattern.PUBLISHED_LANGUAGE": "Published Language (PL)",
        "pattern.SEPARATE_WAYS": "Separate Ways",
        "file.defaultName": "ddd-model",
        "toast.exported": "Exported {file} ({n} pages)",
        "dialog.exportPages": "Pages to export",
        "dialog.includeLegend": "Include legend",
        "dialog.domainEmptyOnePage": "No domain model content yet — only 1 page will be exported"
    }
};

export interface DrawioLabels {
    lang: ExportLang;
    pluginName: string;
    pageContextMap: string;
    pageDomainModel: string;
    typeLabel(type: ContextType): string;
    tagAggregateRoot: string;
    tagEntity: string;
    tagValueObject: string;
    tagDomainEvent: string;
    tagDomainService: string;
    tagRepository: string;
    sectionInvariants: string;
    edgeEmit: string;
    edgeUse: string;
    edgeReference(label?: string): string;
    legendTitle: string;
    legendNote: string;
    legendDomain: string;
    patternLabel(pattern: RelationPattern): string;
    defaultFileName: string;
    toastExported(file: string, pages: number): string;
    dialogExportPages: string;
    dialogIncludeLegend: string;
    dialogDomainEmptyOnePage: string;
}

/** Returns the label helpers for one export language. */
export function getLabels(lang?: string | ExportLang): DrawioLabels {
    const resolved: ExportLang = lang === "zh" || lang === "en" ? lang : resolveLang(lang);
    const dict = LABEL_DICTIONARY[resolved];
    const text = (key: string): string => dict[key] ?? key;
    return {
        lang: resolved,
        pluginName: text("plugin.name"),
        pageContextMap: text("page.contextMap"),
        pageDomainModel: text("page.domainModel"),
        typeLabel: (type) => text(TYPE_KEYS[type] ?? "type.CORE"),
        tagAggregateRoot: text("tag.aggregateRoot"),
        tagEntity: text("tag.entity"),
        tagValueObject: text("tag.valueObject"),
        tagDomainEvent: text("tag.domainEvent"),
        tagDomainService: text("tag.domainService"),
        tagRepository: text("tag.repository"),
        sectionInvariants: text("section.invariants"),
        edgeEmit: text("edge.emit"),
        edgeUse: text("edge.use"),
        edgeReference: (label) => {
            const trimmed = (label ?? "").trim();
            if (trimmed === "") {
                return text("edge.referenceEmpty");
            }
            return text("edge.reference").replace("{label}", trimmed);
        },
        legendTitle: text("legend.title"),
        legendNote: text("legend.note"),
        legendDomain: text("legend.domain"),
        patternLabel: (pattern) => text(PATTERN_KEYS[pattern] ?? ""),
        defaultFileName: text("file.defaultName"),
        toastExported: (file, pages) => {
            let template = text("toast.exported");
            if (resolved === "en" && pages === 1) {
                template = template.replace("({n} pages)", "({n} page)");
            }
            return template.replace("{file}", file).replace("{n}", String(pages));
        },
        dialogExportPages: text("dialog.exportPages"),
        dialogIncludeLegend: text("dialog.includeLegend"),
        dialogDomainEmptyOnePage: text("dialog.domainEmptyOnePage")
    };
}
