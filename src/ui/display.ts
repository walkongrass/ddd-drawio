import { isEnglish, t } from "@/i18n";
import type { Classifier, PackageNode, RelationKind } from "@/model/uml/types";
import { RELATION_SHORT_ZH } from "@/model/uml/validate";
import { RELATION_SHORT_EN } from "./reasonI18n";

/** Localized short relation name (继承 / Inheritance …). */
export function relShort(kind: RelationKind): string {
    return isEnglish() ? RELATION_SHORT_EN[kind] : RELATION_SHORT_ZH[kind];
}

/** ASCII arrow glyph shown in the relation form title. */
export function arrowGlyph(kind: RelationKind): string {
    if (kind === "INHERITANCE" || kind === "REALIZATION" || kind === "DEPENDENCY" || kind === "DIRECTED_ASSOCIATION") {
        return "──▷";
    }
    if (kind === "AGGREGATION" || kind === "COMPOSITION") {
        return "◇──";
    }
    return "──";
}

/** Tree / form title for a classifier (kind-specific placeholder when blank). */
export function classifierTreeName(classifier: Pick<Classifier, "name" | "kind">): string {
    const trimmed = (classifier.name ?? "").trim();
    if (trimmed !== "") {
        return trimmed;
    }
    return classifier.kind === "interface" ? t("unnamedInterface") : t("unnamedClass");
}

/** Package title (placeholder when blank). */
export function packageTreeName(pkg: Pick<PackageNode, "name">): string {
    const trimmed = (pkg.name ?? "").trim();
    return trimmed !== "" ? trimmed : t("unnamedPackage");
}

/** Short chip / toast name for a classifier (generic "未命名" placeholder). */
export function classifierChipName(classifier: Pick<Classifier, "name" | "kind"> | null | undefined): string {
    if (!classifier) {
        return "?";
    }
    const trimmed = (classifier.name ?? "").trim();
    return trimmed !== "" ? trimmed : t("unnamed");
}

/** "类 · 名称（包）" option label for classifier selects. */
export function classifierOptionLabel(
    classifier: Classifier,
    packages: PackageNode[]
): string {
    const kindLabel = classifier.kind === "interface" ? t("kindInterface") : t("kindClass");
    const pkg = classifier.packageId !== null ? packages.find((item) => item.id === classifier.packageId) : undefined;
    const base = `${kindLabel} · ${classifierChipName(classifier)}`;
    return pkg ? `${base}（${packageTreeName(pkg)}）` : base;
}

/** Dictionary key for a multiplicity preset description. */
export function multDescKey(value: string): string {
    switch (value) {
        case "":
            return "multDescNone";
        case "1":
            return "multDesc1";
        case "0..1":
            return "multDesc01";
        case "0..*":
            return "multDesc0Star";
        case "1..*":
            return "multDesc1Star";
        case "*":
            return "multDescStar";
        default:
            return "multCustom";
    }
}
