import { isEnglish, t } from "@/i18n";
import { USE_CASE_RELATION_SHORT_ZH } from "@/model/uml/useCase";
import type {
    ActorNode,
    Classifier,
    PackageNode,
    RelationKind,
    SystemBoundary,
    UseCaseDiagram,
    UseCaseNode,
    UseCaseRelationKind
} from "@/model/uml/types";
import { RELATION_SHORT_ZH } from "@/model/uml/validate";
import { RELATION_SHORT_EN } from "./reasonI18n";

/** English short names of the four use case relation kinds (spec §20.9). */
export const USE_CASE_RELATION_SHORT_EN: Record<UseCaseRelationKind, string> = {
    ASSOCIATION: "Association",
    INCLUDE: "Include",
    EXTEND: "Extend",
    GENERALIZATION: "Generalization"
};

/** Localized short use case relation name (关联 / Association …). */
export function ucRelShort(kind: UseCaseRelationKind): string {
    return isEnglish() ? USE_CASE_RELATION_SHORT_EN[kind] : USE_CASE_RELATION_SHORT_ZH[kind];
}

/** Glyph shown in the use case relation form title (关联 ──、包含 / 扩展 - - ▷、泛化 ──▷). */
export function ucRelGlyph(kind: UseCaseRelationKind): string {
    if (kind === "GENERALIZATION") {
        return "──▷";
    }
    if (kind === "INCLUDE" || kind === "EXTEND") {
        return "- - ▷";
    }
    return "──";
}

/** Localized short relation name for both relation families (class RelationKind or use case kind). */
export function shortKindLabel(kind: string): string {
    if (kind === "ASSOCIATION" || kind === "INCLUDE" || kind === "EXTEND" || kind === "GENERALIZATION") {
        if (kind === "ASSOCIATION") {
            return relShort("ASSOCIATION");
        }
        return ucRelShort(kind as UseCaseRelationKind);
    }
    return relShort(kind as RelationKind);
}

/** Tree / inline name of an actor (placeholder when blank). */
export function actorTreeName(actor: Pick<ActorNode, "name">): string {
    const trimmed = (actor.name ?? "").trim();
    return trimmed !== "" ? trimmed : t("ucUnnamedActor");
}

/** Tree / inline name of a use case (placeholder when blank). */
export function useCaseTreeName(node: Pick<UseCaseNode, "name">): string {
    const trimmed = (node.name ?? "").trim();
    return trimmed !== "" ? trimmed : t("ucUnnamedUseCase");
}

/** Tree / inline name of a system boundary (placeholder when blank). */
export function boundaryTreeName(boundary: Pick<SystemBoundary, "name">): string {
    const trimmed = (boundary.name ?? "").trim();
    return trimmed !== "" ? trimmed : t("ucUnnamedBoundary");
}

/** Display name of an actor / use case by id ("?" when missing). */
export function ucNodeTreeName(useCase: Pick<UseCaseDiagram, "actors" | "useCases"> | null | undefined, id: string): string {
    const actor = useCase?.actors.find((item) => item.id === id);
    if (actor) {
        return actorTreeName(actor);
    }
    const node = useCase?.useCases.find((item) => item.id === id);
    return node ? useCaseTreeName(node) : "?";
}

export type UcSelectionType = "actor" | "usecase" | "boundary" | "relation";

/** Use case diagram selection (active diagram = use case). */
export interface UcSelection {
    type: UcSelectionType;
    id: string;
}

/** Kind label shown in forms / placeholders (参与者 / 用例 / 系统边界 / 关系). */
export function ucSelectionKindLabel(type: UcSelectionType): string {
    switch (type) {
        case "actor":
            return t("ucLegendActor");
        case "usecase":
            return t("ucLegendUseCase");
        case "boundary":
            return t("ucLegendBoundary");
        default:
            return t("ucKindRelation");
    }
}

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
