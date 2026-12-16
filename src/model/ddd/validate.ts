import { isRelationPattern, LIMITS, type Model } from "./types";

export type IssueSeverity = "error" | "warning";

export interface ValidationIssue {
    severity: IssueSeverity;
    /** Stable machine code (English, dotted), e.g. "relationship.duplicate". */
    code: string;
    /** Indexed path into the model, e.g. "aggregates[0].events[1].name". */
    path: string;
    /** Id of the owning object when the issue can be attached to one. */
    ownerId?: string;
    /** Human-readable message (zh-CN; the UI may localize by `code`). */
    message: string;
}

export interface ValidationSummary {
    errors: ValidationIssue[];
    warnings: ValidationIssue[];
}

function charLength(value: string): number {
    return Array.from(value).length;
}

/**
 * Validates a model against technical plan v1.5 §3.3.
 *
 * Errors block export; warnings are advisory. The function is pure and
 * deterministic: issues come back grouped with all errors first (in document
 * order), then warnings.
 */
export function validateModel(model: Model): ValidationIssue[] {
    const errors: ValidationIssue[] = [];
    const warnings: ValidationIssue[] = [];

    const error = (code: string, path: string, message: string, ownerId?: string): void => {
        errors.push(ownerId === undefined ? { severity: "error", code, path, message } : { severity: "error", code, path, ownerId, message });
    };
    const warn = (code: string, path: string, message: string, ownerId?: string): void => {
        warnings.push(ownerId === undefined ? { severity: "warning", code, path, message } : { severity: "warning", code, path, ownerId, message });
    };

    const checkRequiredName = (
        value: string,
        kind: string,
        path: string,
        ownerId?: string
    ): void => {
        const trimmed = value.trim();
        if (trimmed === "") {
            error("name.required", path, `${kind}名称不能为空`, ownerId);
            return;
        }
        if (charLength(trimmed) > LIMITS.name) {
            error("name.tooLong", path, `${kind}名称不能超过 ${LIMITS.name} 个字符`, ownerId);
        }
    };

    // ---- Model-level rules ----
    const modelName = model.name ?? "";
    if (modelName.trim() === "") {
        error("model.name.required", "name", "模型名称不能为空");
    } else if (charLength(modelName.trim()) > LIMITS.modelName) {
        error("model.name.tooLong", "name", `模型名称不能超过 ${LIMITS.modelName} 个字符`);
    }

    if (
        model.contexts.length === 0 &&
        model.aggregates.length === 0 &&
        model.domainServices.length === 0
    ) {
        error("model.empty", "model", "模型为空：至少需要一个限界上下文或聚合 / 领域服务才能导出");
    }

    // ---- Global id uniqueness (every id-bearing object) ----
    const seenIds = new Map<string, string>();
    const trackId = (id: string, path: string, ownerId?: string): void => {
        const trimmed = (id ?? "").trim();
        if (trimmed === "") {
            error("id.required", `${path}.id`, "缺少 id", ownerId);
            return;
        }
        const first = seenIds.get(trimmed);
        if (first !== undefined) {
            error("id.duplicate", `${path}.id`, `id 重复：${trimmed}（首次出现在 ${first}）`, ownerId);
        } else {
            seenIds.set(trimmed, path);
        }
    };

    const contextIds = new Set<string>();
    model.contexts.forEach((context, index) => {
        const path = `contexts[${index}]`;
        trackId(context.id, path, context.id || undefined);
        if (context.id !== "") {
            contextIds.add(context.id);
        }
    });

    model.relationships.forEach((relationship, index) => {
        trackId(relationship.id, `relationships[${index}]`, relationship.id || undefined);
    });

    const aggregateById = new Map<string, { index: number; contextId: string }>();
    model.aggregates.forEach((aggregate, index) => {
        const path = `aggregates[${index}]`;
        trackId(aggregate.id, path, aggregate.id || undefined);
        if (aggregate.id !== "" && !aggregateById.has(aggregate.id)) {
            aggregateById.set(aggregate.id, { index, contextId: aggregate.contextId });
        }
        aggregate.entities.forEach((entity, entityIndex) => {
            trackId(entity.id, `${path}.entities[${entityIndex}]`, entity.id || undefined);
        });
        aggregate.valueObjects.forEach((valueObject, voIndex) => {
            trackId(valueObject.id, `${path}.valueObjects[${voIndex}]`, valueObject.id || undefined);
        });
        aggregate.events.forEach((event, eventIndex) => {
            trackId(event.id, `${path}.events[${eventIndex}]`, event.id || undefined);
        });
    });

    model.domainServices.forEach((service, index) => {
        trackId(service.id, `domainServices[${index}]`, service.id || undefined);
    });

    model.aggregateReferences.forEach((reference, index) => {
        trackId(reference.id, `aggregateReferences[${index}]`, reference.id || undefined);
    });

    // ---- Context rules + duplicate context names ----
    const contextNameOwners = new Map<string, string>();
    model.contexts.forEach((context, index) => {
        const path = `contexts[${index}]`;
        checkRequiredName(context.name, "上下文", `${path}.name`, context.id || undefined);
        const key = context.name.trim();
        if (key !== "") {
            const first = contextNameOwners.get(key);
            if (first !== undefined) {
                warn("context.name.duplicate", `${path}.name`, `上下文名称重复：${key}（首次出现在 ${first}）`, context.id || undefined);
            } else {
                contextNameOwners.set(key, path);
            }
        }
    });

    // ---- Relationship rules ----
    const relatedContexts = new Set<string>();
    const relationshipPairs = new Map<string, number>();
    model.relationships.forEach((relationship, index) => {
        const path = `relationships[${index}]`;
        const ownerId = relationship.id || undefined;
        relatedContexts.add(relationship.fromContextId);
        relatedContexts.add(relationship.toContextId);

        if (!isRelationPattern(relationship.pattern)) {
            error("relationship.pattern.invalid", `${path}.pattern`, `关系模式不合法：${String(relationship.pattern)}`, ownerId);
        }
        const fromExists = contextIds.has(relationship.fromContextId);
        const toExists = contextIds.has(relationship.toContextId);
        if (!fromExists) {
            error("relationship.from.missing", `${path}.fromContextId`, "关系的下游（消费方）上下文不存在", ownerId);
        }
        if (!toExists) {
            error("relationship.to.missing", `${path}.toContextId`, "关系的上游（供应方）上下文不存在", ownerId);
        }
        if (relationship.fromContextId === relationship.toContextId) {
            error("relationship.fromTo.same", path, "关系的两端不能是同一个上下文", ownerId);
        } else if (fromExists && toExists) {
            const pair = orderedPairKey(relationship.fromContextId, relationship.toContextId);
            const first = relationshipPairs.get(pair);
            if (first !== undefined) {
                error("relationship.duplicate", path, `这两个上下文之间已有关系（每对上下文仅允许 1 条，首次出现在 relationships[${first}]）`, ownerId);
            } else {
                relationshipPairs.set(pair, index);
            }
        }
        checkLabel(relationship.label, `${path}.label`, ownerId);
    });

    // ---- Aggregate rules ----
    const aggregateNamesByContext = new Map<string, Map<string, string>>();
    model.aggregates.forEach((aggregate, index) => {
        const path = `aggregates[${index}]`;
        const ownerId = aggregate.id || undefined;
        if (!contextIds.has(aggregate.contextId)) {
            error("aggregate.context.missing", `${path}.contextId`, "聚合所属的上下文不存在", ownerId);
        }
        checkRequiredName(aggregate.name, "聚合", `${path}.name`, ownerId);

        const scope = aggregateNamesByContext.get(aggregate.contextId) ?? new Map<string, string>();
        aggregateNamesByContext.set(aggregate.contextId, scope);
        const key = aggregate.name.trim();
        if (key !== "") {
            const first = scope.get(key);
            if (first !== undefined) {
                warn("aggregate.name.duplicate", `${path}.name`, `同一上下文中聚合名称重复：${key}（首次出现在 ${first}）`, ownerId);
            } else {
                scope.set(key, path);
            }
        }

        checkEntries(aggregate.attributes, `${path}.attributes`, "aggregate.attributes.tooLong", "聚合属性", ownerId);
        checkEntries(aggregate.methods, `${path}.methods`, "aggregate.methods.tooLong", "聚合方法", ownerId);

        const entityNames = new Map<string, string>();
        aggregate.entities.forEach((entity, entityIndex) => {
            const entityPath = `${path}.entities[${entityIndex}]`;
            const id = entity.id || undefined;
            checkRequiredName(entity.name, "实体", `${entityPath}.name`, id);
            checkEntries(entity.attributes, `${entityPath}.attributes`, "entity.attributes.tooLong", "实体属性", id);
            checkEntries(entity.methods, `${entityPath}.methods`, "entity.methods.tooLong", "实体方法", id);
            recordDuplicateName(entityNames, entity.name, entityPath, "entity.name.duplicate", "同一聚合中实体名称重复", id, warn);
        });

        const valueNames = new Map<string, string>();
        aggregate.valueObjects.forEach((valueObject, voIndex) => {
            const voPath = `${path}.valueObjects[${voIndex}]`;
            const id = valueObject.id || undefined;
            checkRequiredName(valueObject.name, "值对象", `${voPath}.name`, id);
            checkEntries(valueObject.attributes, `${voPath}.attributes`, "valueObject.attributes.tooLong", "值对象属性", id);
            checkEntries(valueObject.methods, `${voPath}.methods`, "valueObject.methods.tooLong", "值对象方法", id);
            recordDuplicateName(valueNames, valueObject.name, voPath, "valueObject.name.duplicate", "同一聚合中值对象名称重复", id, warn);
        });

        const eventNames = new Map<string, string>();
        aggregate.events.forEach((event, eventIndex) => {
            const eventPath = `${path}.events[${eventIndex}]`;
            const id = event.id || undefined;
            checkRequiredName(event.name, "领域事件", `${eventPath}.name`, id);
            recordDuplicateName(eventNames, event.name, eventPath, "event.name.duplicate", "同一聚合中领域事件名称重复", id, warn);
        });

        if (aggregate.repository !== null && aggregate.repository !== undefined) {
            checkRequiredName(aggregate.repository.name, "仓储", `${path}.repository.name`, ownerId);
        }

        if (
            aggregate.entities.length === 0 &&
            aggregate.valueObjects.length === 0 &&
            aggregate.events.length === 0
        ) {
            warn("aggregate.sparse", path, `聚合「${aggregate.name.trim() || "未命名"}」没有实体、值对象或领域事件`, ownerId);
        }
    });

    // ---- Domain service rules ----
    const serviceNamesByContext = new Map<string, Map<string, string>>();
    model.domainServices.forEach((service, index) => {
        const path = `domainServices[${index}]`;
        const ownerId = service.id || undefined;
        if (!contextIds.has(service.contextId)) {
            error("service.context.missing", `${path}.contextId`, "领域服务所属的上下文不存在", ownerId);
        }
        checkRequiredName(service.name, "领域服务", `${path}.name`, ownerId);

        const scope = serviceNamesByContext.get(service.contextId) ?? new Map<string, string>();
        serviceNamesByContext.set(service.contextId, scope);
        const key = service.name.trim();
        if (key !== "") {
            const first = scope.get(key);
            if (first !== undefined) {
                warn("service.name.duplicate", `${path}.name`, `同一上下文中领域服务名称重复：${key}（首次出现在 ${first}）`, ownerId);
            } else {
                scope.set(key, path);
            }
        }

        (service.uses ?? []).forEach((aggregateId, useIndex) => {
            const aggregate = aggregateById.get(aggregateId);
            if (aggregate === undefined) {
                error("service.use.missing", `${path}.uses[${useIndex}]`, `领域服务引用的聚合不存在：${aggregateId}`, ownerId);
            } else if (aggregate.contextId !== service.contextId) {
                error("service.use.crossContext", `${path}.uses[${useIndex}]`, "领域服务只能使用同一上下文中的聚合", ownerId);
            }
        });
    });

    // ---- Aggregate reference rules ----
    const referencePairs = new Map<string, number>();
    model.aggregateReferences.forEach((reference, index) => {
        const path = `aggregateReferences[${index}]`;
        const ownerId = reference.id || undefined;
        if (!contextIds.has(reference.contextId)) {
            error("reference.context.missing", `${path}.contextId`, "聚合引用所属的上下文不存在", ownerId);
        }
        const from = aggregateById.get(reference.fromAggregateId);
        const to = aggregateById.get(reference.toAggregateId);
        if (from === undefined) {
            error("reference.from.missing", `${path}.fromAggregateId`, `引用方聚合不存在：${reference.fromAggregateId}`, ownerId);
        } else if (from.contextId !== reference.contextId) {
            error("reference.from.crossContext", `${path}.fromAggregateId`, "聚合引用只能在同一上下文内建立（引用方不在该上下文中）", ownerId);
        }
        if (to === undefined) {
            error("reference.to.missing", `${path}.toAggregateId`, `被引用方聚合不存在：${reference.toAggregateId}`, ownerId);
        } else if (to.contextId !== reference.contextId) {
            error("reference.to.crossContext", `${path}.toAggregateId`, "聚合引用只能在同一上下文内建立（被引用方不在该上下文中）", ownerId);
        }
        if (reference.fromAggregateId === reference.toAggregateId) {
            error("reference.fromTo.same", path, "聚合不能引用自己", ownerId);
        } else if (from !== undefined && to !== undefined) {
            const pair = orderedPairKey(reference.fromAggregateId, reference.toAggregateId);
            const first = referencePairs.get(pair);
            if (first !== undefined) {
                warn("reference.duplicate", path, `同一对聚合之间有多条引用（导出时会合并为一条，首次出现在 aggregateReferences[${first}]）`, ownerId);
            } else {
                referencePairs.set(pair, index);
            }
        }
        checkLabel(reference.label, `${path}.label`, ownerId);
    });

    // ---- Context coverage warnings ----
    model.contexts.forEach((context, index) => {
        const path = `contexts[${index}]`;
        const ownerId = context.id || undefined;
        if (!relatedContexts.has(context.id)) {
            warn("context.isolated", path, `上下文「${context.name.trim() || "未命名"}」没有任何关系（孤立上下文）`, ownerId);
        }
        const hasAggregate = model.aggregates.some((aggregate) => aggregate.contextId === context.id);
        const hasService = model.domainServices.some((service) => service.contextId === context.id);
        if (!hasAggregate && !hasService) {
            warn("context.empty", path, `上下文「${context.name.trim() || "未命名"}」下没有聚合或领域服务`, ownerId);
        }
    });

    if (model.contexts.length > 30) {
        warn("contexts.many", "contexts", `上下文数量较多（${model.contexts.length} 个，超过 30 个），图面可能较拥挤`);
    }

    if (
        model.contexts.length > 0 &&
        model.aggregates.length === 0 &&
        model.domainServices.length === 0
    ) {
        warn("page2.empty", "model", "领域模型暂无内容，本次导出 1 页");
    }

    return [...errors, ...warnings];

    function checkLabel(label: string | undefined, path: string, ownerId?: string): void {
        if (label === undefined) {
            return;
        }
        if (charLength(label.trim()) > LIMITS.label) {
            warn("label.tooLong", path, `连线说明不能超过 ${LIMITS.label} 个字符`, ownerId);
        }
    }

    function checkEntries(
        entries: string[] | undefined,
        path: string,
        code: string,
        kind: string,
        ownerId?: string
    ): void {
        (entries ?? []).forEach((entry, entryIndex) => {
            if (charLength(entry.trim()) > LIMITS.entry) {
                warn(code, `${path}[${entryIndex}]`, `${kind}条目超过 ${LIMITS.entry} 个字符`, ownerId);
            }
        });
    }

    function recordDuplicateName(
        scope: Map<string, string>,
        name: string,
        path: string,
        code: string,
        label: string,
        ownerId: string | undefined,
        report: typeof warn
    ): void {
        const key = name.trim();
        if (key === "") {
            return;
        }
        const first = scope.get(key);
        if (first !== undefined) {
            report(code, `${path}.name`, `${label}：${key}（首次出现在 ${first}）`, ownerId);
        } else {
            scope.set(key, path);
        }
    }
}

/** Splits a validation result into blocking errors and advisory warnings. */
export function summarizeIssues(issues: ValidationIssue[]): ValidationSummary {
    return {
        errors: issues.filter((issue) => issue.severity === "error"),
        warnings: issues.filter((issue) => issue.severity === "warning")
    };
}

/** True when the model can be exported (no hard errors). */
export function canExport(model: Model): boolean {
    return !validateModel(model).some((issue) => issue.severity === "error");
}

/** First blocking error message, or "" when the model can be exported. */
export function firstErrorMessage(model: Model): string {
    const issue = validateModel(model).find((item) => item.severity === "error");
    return issue?.message ?? "";
}

function orderedPairKey(a: string, b: string): string {
    return a <= b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
}
