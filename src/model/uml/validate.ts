import {
    LIMITS,
    MAX_NOTES,
    MAX_ROUTE_POINTS,
    RELATION_ENDPOINTS,
    RELATION_KINDS,
    isNoteTargetKind,
    isRelationKind,
    isUseCaseRelationKind,
    type Classifier,
    type ClassifierKind,
    type ClassRelation,
    type Model,
    type RelationKind
} from "./types";
import { hasSequenceContent, seqRefResolves } from "./sequence";
import { hasUseCaseContent, useCaseKindAllowed } from "./useCase";

/** Empty-model gate text (spec v1.17 §25.9 AC-452: triggered only when all three diagrams are empty). */
export const EMPTY_MODEL_MESSAGE = "模型为空：至少添加 1 个类、接口或限界上下文，或 1 个用例、参与者或系统边界，或 1 张带参与者的时序图";

export type IssueSeverity = "error";

export interface ValidationIssue {
    severity: IssueSeverity;
    /** Stable machine code (English, dotted), e.g. "relation.duplicate". */
    code: string;
    /** Indexed path into the model, e.g. "classifiers[0].name". */
    path: string;
    /** Kind of the object to locate in the UI, when the issue can be attached to one. */
    ownerKind?:
        | "model"
        | "package"
        | "classifier"
        | "relation"
        | "note"
        | "ucActor"
        | "ucBoundary"
        | "ucUseCase"
        | "ucRelation"
        | "seqDiagram"
        | "seqParticipant"
        | "seqMessage"
        | "seqNote";
    /** Id of the owning object when the issue can be attached to one. */
    ownerId?: string;
    /**
     * v1.17 §25.5 AC-445: for sequence diagram issues — object-level issues carry the diagram id
     * here (ownerId = participant / message / note id); diagram-level issues set both to the diagram id.
     */
    ownerDiagramId?: string;
    /** Human-readable message (zh-CN; UI may localize by `code`). */
    message: string;
}

export interface ValidationSummary {
    errors: ValidationIssue[];
    warnings: ValidationIssue[];
}

/** Short Chinese names of the seven relation kinds (used in messages). */
export const RELATION_SHORT_ZH: Record<RelationKind, string> = {
    INHERITANCE: "继承",
    REALIZATION: "实现",
    ASSOCIATION: "关联",
    DIRECTED_ASSOCIATION: "有向关联",
    AGGREGATION: "聚合",
    COMPOSITION: "组合",
    DEPENDENCY: "依赖"
};

/** Code-point length (matches how the UI maxlength counts CJK / emoji). */
export function charLength(value: string): number {
    return Array.from(value).length;
}

export function classifierDisplayName(classifier: Pick<Classifier, "name" | "kind"> | null | undefined): string {
    if (!classifier) {
        return "";
    }
    const trimmed = (classifier.name ?? "").trim();
    if (trimmed !== "") {
        return trimmed;
    }
    return classifier.kind === "interface" ? "未命名接口" : "未命名类";
}

export function packageDisplayName(pkg: { name: string } | null | undefined): string {
    const trimmed = (pkg?.name ?? "").trim();
    return trimmed !== "" ? trimmed : "未命名限界上下文";
}

/**
 * Endpoint-kind rule check (spec §1.6). Returns the zh-CN rejection reason
 * when the pair is not allowed for `kind`, or null when allowed.
 */
export function relationEndpointError(kind: RelationKind, fromKind: ClassifierKind, toKind: ClassifierKind): string | null {
    const rule = RELATION_ENDPOINTS[kind];
    if (rule.from.includes(fromKind) && rule.to.includes(toKind)) {
        return null;
    }
    switch (kind) {
        case "INHERITANCE":
            return "「继承」只能从类指向类";
        case "REALIZATION":
            return "「实现」只能从类指向接口";
        case "AGGREGATION":
        case "COMPOSITION":
            return "「聚合/组合」只能从类指向类";
        default:
            return "关系类型与两端的节点类型不匹配";
    }
}

/** All relation kinds allowed between a source kind and a target kind, in canonical order. */
export function allowedRelationKinds(fromKind: ClassifierKind, toKind: ClassifierKind): RelationKind[] {
    return RELATION_KINDS.filter((kind) => relationEndpointError(kind, fromKind, toKind) === null);
}

/**
 * Whether a relation of `kind` may link `from` → `to` (drag-linking and form
 * validation use the same rule: endpoints must exist, must differ, and the
 * endpoint kinds must be allowed for the kind).
 */
export function canLink(
    kind: RelationKind,
    from: Pick<Classifier, "id" | "kind"> | null | undefined,
    to: Pick<Classifier, "id" | "kind"> | null | undefined
): boolean {
    if (!from || !to || from.id === to.id) {
        return false;
    }
    return relationEndpointError(kind, from.kind, to.kind) === null;
}

/** Finds an existing relation with the same kind and direction, optionally ignoring one id. */
export function findDuplicateRelation(
    model: Model,
    kind: RelationKind,
    fromId: string,
    toId: string,
    ignoreId?: string
): ClassRelation | undefined {
    return model.relations.find(
        (relation) =>
            relation.id !== ignoreId &&
            relation.kind === kind &&
            relation.fromId === fromId &&
            relation.toId === toId
    );
}

/** zh-CN rejection reason for a duplicate relation (spec §1.6). */
export function duplicateRelationMessage(model: Model, kind: RelationKind, fromId: string, toId: string): string {
    const from = model.classifiers.find((classifier) => classifier.id === fromId);
    const to = model.classifiers.find((classifier) => classifier.id === toId);
    const fromName = classifierDisplayName(from) || "?";
    const toName = classifierDisplayName(to) || "?";
    return `已存在相同的「${RELATION_SHORT_ZH[kind]}」关系（${fromName} → ${toName}）`;
}

/**
 * Validates a model against product spec v1.0 §1 / §6.1 / v1.5 §11.1 / v1.7 §14.4. Errors block export.
 * Pure and deterministic: errors come back in a fixed order — model name,
 * packages, classifiers, empty model, relations, notes, route overrides.
 */
export function validateModel(model: Model): ValidationIssue[] {
    const errors: ValidationIssue[] = [];
    const error = (
        code: string,
        path: string,
        message: string,
        ownerKind?: ValidationIssue["ownerKind"],
        ownerId?: string,
        ownerDiagramId?: string
    ): void => {
        const issue: ValidationIssue = { severity: "error", code, path, message };
        if (ownerKind !== undefined) {
            issue.ownerKind = ownerKind;
        }
        if (ownerId !== undefined) {
            issue.ownerId = ownerId;
        }
        if (ownerDiagramId !== undefined) {
            issue.ownerDiagramId = ownerDiagramId;
        }
        errors.push(issue);
    };

    // ---- Project name (= model.name, v0.2.0 §10.4; export validation stays on the name) ----
    const modelName = model.name ?? "";
    if (modelName.trim() === "") {
        error("model.name.required", "name", "工程名称不能为空", "model");
    } else if (charLength(modelName.trim()) > LIMITS.modelName) {
        error("model.name.tooLong", "name", `工程名称不能超过 ${LIMITS.modelName} 个字符`, "model");
    }

    // ---- Packages ----
    const packageById = new Map(model.packages.map((pkg) => [pkg.id, pkg]));
    model.packages.forEach((pkg, index) => {
        const path = `packages[${index}]`;
        if ((pkg.name ?? "").trim() === "") {
            error("package.name.required", `${path}.name`, "限界上下文名称不能为空", "package", pkg.id);
        } else if (charLength(pkg.name.trim()) > LIMITS.packageName) {
            error("package.name.tooLong", `${path}.name`, `限界上下文名称不能超过 ${LIMITS.packageName} 个字符`, "package", pkg.id);
        }
        if (pkg.parentId !== null) {
            const parent = packageById.get(pkg.parentId);
            if (!parent) {
                error("package.parent.invalid", `${path}.parentId`, "限界上下文的上级限界上下文不存在", "package", pkg.id);
            } else {
                // Walk up from this package's parent: reaching this package means a cycle.
                const guard = new Set<string>();
                let cursorId: string | null = pkg.parentId;
                let isDescendant = false;
                while (cursorId !== null && !guard.has(cursorId)) {
                    if (cursorId === pkg.id) {
                        isDescendant = true;
                        break;
                    }
                    guard.add(cursorId);
                    cursorId = packageById.get(cursorId)?.parentId ?? null;
                }
                if (isDescendant) {
                    error("package.parent.cycle", `${path}.parentId`, "限界上下文的上级不能是它自己或它的子限界上下文", "package", pkg.id);
                }
            }
        }
    });

    // ---- Classifiers ----
    const classifierById = new Map(model.classifiers.map((classifier) => [classifier.id, classifier]));
    model.classifiers.forEach((classifier, index) => {
        const path = `classifiers[${index}]`;
        const kindLabel = classifier.kind === "interface" ? "接口" : "类";
        if ((classifier.name ?? "").trim() === "") {
            error("classifier.name.required", `${path}.name`, `${kindLabel}名称不能为空`, "classifier", classifier.id);
        } else if (charLength(classifier.name.trim()) > LIMITS.classifierName) {
            error(
                "classifier.name.tooLong",
                `${path}.name`,
                `${kindLabel}名称不能超过 ${LIMITS.classifierName} 个字符`,
                "classifier",
                classifier.id
            );
        }
        if (classifier.packageId !== null && !packageById.has(classifier.packageId)) {
            error("classifier.package.invalid", `${path}.packageId`, "所属限界上下文不存在", "classifier", classifier.id);
        }
    });

    // ---- Empty model (v1.17 §25.9 AC-452: only when all three diagrams are empty) ----
    if (
        model.packages.length === 0 &&
        model.classifiers.length === 0 &&
        !hasUseCaseContent(model.useCase) &&
        !hasSequenceContent(model.sequence)
    ) {
        error("model.empty", "model", EMPTY_MODEL_MESSAGE, "model");
    }

    // ---- Relations ----
    const seenRelationKeys = new Map<string, ClassRelation>();
    model.relations.forEach((relation, index) => {
        const path = `relations[${index}]`;
        const from = classifierById.get(relation.fromId);
        const to = classifierById.get(relation.toId);
        if (!from || !to || relation.fromId === relation.toId) {
            error("relation.invalid", path, "存在无效的关系", "relation", relation.id);
            return;
        }
        if (!isRelationKind(relation.kind)) {
            error("relation.kind.invalid", `${path}.kind`, "关系类型无效", "relation", relation.id);
            return;
        }
        const endpointError = relationEndpointError(relation.kind, from.kind, to.kind);
        if (endpointError !== null) {
            error("relation.endpointType", `${path}.kind`, endpointError, "relation", relation.id);
        }
        const key = `${relation.kind}\u0000${relation.fromId}\u0000${relation.toId}`;
        if (seenRelationKeys.has(key)) {
            error(
                "relation.duplicate",
                path,
                duplicateRelationMessage(model, relation.kind, relation.fromId, relation.toId),
                "relation",
                relation.id
            );
        } else {
            seenRelationKeys.set(key, relation);
        }
        if (charLength(relation.label ?? "") > LIMITS.label) {
            error("relation.label.tooLong", `${path}.label`, `关系标签不能超过 ${LIMITS.label} 个字符`, "relation", relation.id);
        }
        if (charLength(relation.fromMultiplicity ?? "") > LIMITS.multiplicity) {
            error("relation.multiplicity.tooLong", `${path}.fromMultiplicity`, `多重度不能超过 ${LIMITS.multiplicity} 个字符`, "relation", relation.id);
        }
        if (charLength(relation.toMultiplicity ?? "") > LIMITS.multiplicity) {
            error("relation.multiplicity.tooLong", `${path}.toMultiplicity`, `多重度不能超过 ${LIMITS.multiplicity} 个字符`, "relation", relation.id);
        }
    });

    // ---- Notes (spec v1.5 §11.1; guards hand-edited JSON — normal UI / normalize paths never trigger) ----
    const relationById = new Map(model.relations.map((relation) => [relation.id, relation]));
    const notes = model.notes ?? [];
    notes.forEach((note, index) => {
        const path = `notes[${index}]`;
        const text = note.text ?? "";
        if (text.trim() === "") {
            error("note.text.required", `${path}.text`, "备注内容不能为空", "note", note.id);
        } else if (charLength(text) > LIMITS.noteText) {
            error("note.text.tooLong", `${path}.text`, `备注不能超过 ${LIMITS.noteText} 个字符`, "note", note.id);
        }
        const targetKind = note.targetKind;
        const targetId = note.targetId ?? "";
        let targetExists = false;
        if (isNoteTargetKind(targetKind)) {
            if (targetKind === "classifier") {
                targetExists = classifierById.has(targetId);
            } else if (targetKind === "package") {
                targetExists = packageById.has(targetId);
            } else {
                targetExists = relationById.has(targetId);
            }
        }
        if (!targetExists) {
            error("note.target.invalid", `${path}.targetId`, "备注挂靠的对象不存在", "note", note.id);
        }
    });
    if (notes.length > MAX_NOTES) {
        error("note.count.tooMany", "notes", `备注数量不能超过 ${MAX_NOTES} 条`, "note");
    }

    // ---- Route overrides (spec v1.7 §14.4; guards hand-edited JSON — normal UI / normalize paths never trigger) ----
    const rawRoutes: unknown = model.layout?.relations;
    if (rawRoutes !== null && typeof rawRoutes === "object" && !Array.isArray(rawRoutes)) {
        for (const [relationId, points] of Object.entries(rawRoutes as Record<string, unknown>)) {
            const basePath = `layout.relations.${relationId}`;
            if (!relationById.has(relationId)) {
                error("route.relation.invalid", basePath, "关系不存在", "relation", relationId);
                continue;
            }
            if (!Array.isArray(points)) {
                error("route.point.invalid", basePath, "折点坐标无效", "relation", relationId);
                continue;
            }
            points.forEach((point, index) => {
                const candidate = point as { x?: unknown; y?: unknown } | null;
                const valid =
                    candidate !== null &&
                    typeof candidate === "object" &&
                    !Array.isArray(candidate) &&
                    typeof candidate.x === "number" &&
                    Number.isFinite(candidate.x) &&
                    typeof candidate.y === "number" &&
                    Number.isFinite(candidate.y);
                if (!valid) {
                    error("route.point.invalid", `${basePath}[${index}]`, "折点坐标无效", "relation", relationId);
                }
            });
            if (points.length > MAX_ROUTE_POINTS) {
                error("route.tooMany", basePath, `折点不能超过 ${MAX_ROUTE_POINTS} 个`, "relation", relationId);
            }
        }
    }

    // ---- Use case diagram (spec v1.10 §20.8.4; guards hand-edited JSON — normalize drops these) ----
    // Order inside the use case section: actors → useCases → boundaries → relations (Demo v14
    // collectIssues order, spec §20.8.4 list).
    const useCase = model.useCase;
    if (useCase) {
        useCase.actors.forEach((actor, index) => {
            if ((actor.name ?? "").trim() === "") {
                error("uc.actor.name.required", `useCase.actors[${index}].name`, "参与者名称不能为空", "ucActor", actor.id);
            }
        });
        useCase.useCases.forEach((node, index) => {
            if ((node.name ?? "").trim() === "") {
                error("uc.usecase.name.required", `useCase.useCases[${index}].name`, "用例名称不能为空", "ucUseCase", node.id);
            }
        });
        useCase.boundaries.forEach((boundary, index) => {
            if ((boundary.name ?? "").trim() === "") {
                error("uc.boundary.name.required", `useCase.boundaries[${index}].name`, "系统边界名称不能为空", "ucBoundary", boundary.id);
            }
        });
        const nodeKinds = new Map<string, "actor" | "usecase">();
        useCase.actors.forEach((actor) => nodeKinds.set(actor.id, "actor"));
        useCase.useCases.forEach((node) => nodeKinds.set(node.id, "usecase"));
        const seenUseCaseRelations = new Set<string>();
        useCase.relations.forEach((relation, index) => {
            const path = `useCase.relations[${index}]`;
            const fromKind = nodeKinds.get(relation.fromId);
            const toKind = nodeKinds.get(relation.toId);
            if (
                !isUseCaseRelationKind(relation.kind) ||
                !fromKind ||
                !toKind ||
                relation.fromId === relation.toId ||
                !useCaseKindAllowed(relation.kind, fromKind, toKind)
            ) {
                error("uc.relation.invalid", path, "存在无效的关系", "ucRelation", relation.id);
                return;
            }
            const key = `${relation.kind}\u0000${relation.fromId}\u0000${relation.toId}`;
            if (seenUseCaseRelations.has(key)) {
                error("uc.relation.duplicate", path, "存在重复的关系", "ucRelation", relation.id);
                return;
            }
            seenUseCaseRelations.add(key);
        });
    }

    // ---- Sequence diagrams (spec v1.17 §25.9 AC-451; guards hand-edited JSON — normalize drops these) ----
    // Order inside the sequence section: per diagram → name → participants → messages → notes.
    if (model.sequence) {
        model.sequence.forEach((diagram, dIndex) => {
            const dPath = `sequence[${dIndex}]`;
            if ((diagram.name ?? "").trim() === "") {
                error("seq.name.required", `${dPath}.name`, "时序图名称不能为空", "seqDiagram", diagram.id, diagram.id);
            }
            const participantIds = new Set(diagram.participants.map((participant) => participant.id));
            diagram.participants.forEach((participant, pIndex) => {
                // A participant bound to a live classifier / use case takes its display name from the
                // target (blank snapshot is valid); standalone or dangling-ref participants need a name.
                if ((participant.name ?? "").trim() === "" && !seqRefResolves(model, participant.ref)) {
                    error(
                        "seq.participant.name.required",
                        `${dPath}.participants[${pIndex}].name`,
                        "参与者名称不能为空",
                        "seqParticipant",
                        participant.id,
                        diagram.id
                    );
                }
            });
            diagram.messages.forEach((message, mIndex) => {
                const mPath = `${dPath}.messages[${mIndex}]`;
                if (!participantIds.has(message.fromId) || !participantIds.has(message.toId)) {
                    error(
                        "seq.message.endpoint.invalid",
                        mPath,
                        "消息的发送方 / 接收方不存在",
                        "seqMessage",
                        message.id,
                        diagram.id
                    );
                } else if (message.kind === "reply" && message.fromId === message.toId) {
                    error("seq.message.reply.self", mPath, "返回消息不能发给自己", "seqMessage", message.id, diagram.id);
                } else if ((message.label ?? "").trim() === "") {
                    error("seq.message.label.required", `${mPath}.label`, "消息文字不能为空", "seqMessage", message.id, diagram.id);
                }
            });
            (diagram.notes ?? []).forEach((note, nIndex) => {
                if ((note.text ?? "").trim() === "") {
                    error("seq.note.text.required", `${dPath}.notes[${nIndex}].text`, "注释内容不能为空", "seqNote", note.id, diagram.id);
                }
            });
        });
    }

    return errors;
}

export function summarizeIssues(issues: ValidationIssue[]): ValidationSummary {
    return { errors: issues.filter((issue) => issue.severity === "error"), warnings: [] };
}

export function canExport(model: Model): boolean {
    return validateModel(model).length === 0;
}

export function firstErrorMessage(model: Model): string {
    const issues = validateModel(model);
    return issues.length > 0 ? issues[0].message : "";
}
