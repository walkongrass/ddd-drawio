import { isEnglish, t } from "@/i18n";
import { seqParticipantDisplayName, seqRefResolves, type SeqMessageKind, type SeqParticipantRef } from "@/model/uml/sequence";
import { USE_CASE_RELATION_SHORT_ZH } from "@/model/uml/useCase";
import type {
    ActorNode,
    Classifier,
    ClassifierKind,
    Model,
    PackageNode,
    RelationKind,
    SeqMessage,
    SeqNote,
    SeqParticipant,
    SequenceDiagram,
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

export type SeqSelectionType = "seqDiagram" | "seqParticipant" | "seqMessage" | "seqNote";

/** Sequence diagram selection (active diagram = sequence), v1.17 §25.2 / §25.5 (0.12.0). */
export interface SeqSelection {
    type: SeqSelectionType;
    id: string;
}

/** Short kind label shown in the left tree for a sequence message (同步 / 异步 / 返回). */
export function seqMsgKindShort(kind: SeqMessageKind): string {
    if (kind === "async") {
        return t("seqMsgKindShortAsync");
    }
    if (kind === "reply") {
        return t("seqMsgKindShortReply");
    }
    return t("seqMsgKindShortSync");
}

/** Arrow glyph for a sequence message kind shown in the form title (──▶ / ──▷ / - -▷). */
export function seqMsgKindGlyph(kind: SeqMessageKind): string {
    if (kind === "async") {
        return "──▷";
    }
    if (kind === "reply") {
        return "- -▷";
    }
    return "──▶";
}

/** Kind label of a referenced sequence participant target (类 / 接口 / 用例 — AC-446 / §25.7; en class / interface / use case). */
export function seqRefKindLabel(ref: SeqParticipantRef, classifierKind?: ClassifierKind): string {
    const english = isEnglish();
    if (ref.kind === "usecase") {
        return english ? "use case" : "用例";
    }
    if (classifierKind === "interface") {
        return english ? "interface" : "接口";
    }
    return english ? "class" : "类";
}

/** Tree / form title of a sequence diagram (placeholder 未命名时序图 when blank). */
export function seqDiagramTreeName(diagram: Pick<SequenceDiagram, "name"> | null | undefined): string {
    const trimmed = (diagram?.name ?? "").trim();
    return trimmed !== "" ? trimmed : t("seqUnnamedDiagram");
}

/** Tree / form title of a sequence participant: the live display name (follows references; 未命名参与者 placeholder). */
export function seqParticipantTreeName(model: Pick<Model, "classifiers" | "useCase">, participant: SeqParticipant): string {
    return seqParticipantDisplayName(model, participant);
}

/** Tree / message-form title text (placeholder （未填消息） when blank). */
export function seqMessageTreeName(message: Pick<SeqMessage, "label"> | null | undefined): string {
    const trimmed = (message?.label ?? "").trim();
    return trimmed !== "" ? trimmed : t("seqUnnamedMessage");
}

/** Tree / note-form title text. */
export function seqNoteTreeName(note: Pick<SeqNote, "text"> | null | undefined): string {
    const trimmed = (note?.text ?? "").trim();
    return trimmed !== "" ? trimmed : t("seqPillNote");
}

/** Short sub label shown after a sequence message row: 「同步 · 源→目标」. */
export function seqMessageSub(model: Pick<Model, "classifiers" | "useCase">, diagram: SequenceDiagram, message: SeqMessage): string {
    const from = diagram.participants.find((participant) => participant.id === message.fromId);
    const to = diagram.participants.find((participant) => participant.id === message.toId);
    const fromName = from ? seqParticipantDisplayName(model, from) : "?";
    const toName = to ? seqParticipantDisplayName(model, to) : "?";
    return `${seqMsgKindShort(message.kind)} · ${fromName}→${toName}`;
}

/** Whether the participant's ref currently resolves to a live classifier / use case (for the 「· 引用」 tree badge). */
export function seqParticipantHasLiveRef(model: Pick<Model, "classifiers" | "useCase">, participant: SeqParticipant): boolean {
    return seqRefResolves(model, participant.ref);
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
