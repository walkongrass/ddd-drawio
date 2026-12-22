/**
 * Export / layout labels for the UML class diagram (shared by preview and
 * export). User-entered text is never translated; only injected keywords,
 * placeholders and the page name follow the SiYuan UI language.
 */

export type ExportLang = "zh" | "en";

export interface UmlLabels {
    /** <diagram name> — zh「类图」/ en「Class Diagram」. */
    diagramName: string;
    packageKeyword: string;
    interfaceKeyword: string;
    /** Generic placeholder for a class/interface box name. */
    unnamed: string;
    unnamedPackage: string;
    unnamedClass: string;
    unnamedInterface: string;
}

const LABELS: Record<ExportLang, UmlLabels> = {
    zh: {
        diagramName: "类图",
        packageKeyword: "«package»",
        interfaceKeyword: "«interface»",
        unnamed: "未命名",
        unnamedPackage: "未命名限界上下文",
        unnamedClass: "未命名类",
        unnamedInterface: "未命名接口"
    },
    en: {
        diagramName: "Class Diagram",
        packageKeyword: "«package»",
        interfaceKeyword: "«interface»",
        unnamed: "Untitled",
        unnamedPackage: "Untitled bounded context",
        unnamedClass: "Untitled class",
        unnamedInterface: "Untitled interface"
    }
};

export function umlLabels(lang: ExportLang): UmlLabels {
    return LABELS[lang] ?? LABELS.zh;
}

/** Tab label shown in the package's tab cell: "«package» {name}". */
export function packageTabLabel(labels: UmlLabels, name: string): string {
    const trimmed = (name ?? "").trim();
    return `${labels.packageKeyword} ${trimmed !== "" ? trimmed : labels.unnamedPackage}`;
}

/** Classifier box title: trimmed name or the generic unnamed placeholder. */
export function classifierBoxTitle(labels: UmlLabels, name: string): string {
    const trimmed = (name ?? "").trim();
    return trimmed !== "" ? trimmed : labels.unnamed;
}
