<script lang="ts">
    import { t, tf } from "@/i18n";
    import { findAggregate } from "@/model/ddd/operations";
    import { LIMITS, type Aggregate, type DomainEvent, type Entity, type Model, type Repository, type ValueObject } from "@/model/ddd/types";
    import { nameIssue } from "@/ui/formErrors";
    import ListEditor from "@/ui/ListEditor.svelte";

    let {
        kind,
        aggregate,
        itemId,
        update,
        onRequestDelete,
        onToast
    }: {
        kind: "entity" | "vo" | "event" | "repo";
        aggregate: Aggregate;
        /** Member id for entity / vo / event; ignored for "repo". */
        itemId: string;
        update: (mutator: (draft: Model) => void) => void;
        onRequestDelete: () => void;
        onToast: (message: string) => void;
    } = $props();

    const entity = $derived(kind === "entity" ? (aggregate.entities.find((item) => item.id === itemId) ?? null) : null);
    const valueObject = $derived(
        kind === "vo" ? (aggregate.valueObjects.find((item) => item.id === itemId) ?? null) : null
    );
    const event = $derived(kind === "event" ? (aggregate.events.find((item) => item.id === itemId) ?? null) : null);
    const repository = $derived(kind === "repo" ? (aggregate.repository ?? null) : null);
    const listItem = $derived(kind === "entity" || kind === "vo" ? (entity ?? valueObject) : null);

    const aggregateName = $derived(aggregate.name.trim() || t("unnamedAggregate", "未命名聚合"));

    const kindLine = $derived.by(() => {
        if (kind === "entity") {
            return tf("kindEntityOf", { agg: aggregateName });
        }
        if (kind === "vo") {
            return tf("kindValueObjectOf", { agg: aggregateName });
        }
        if (kind === "event") {
            return tf("kindEventOf", { agg: aggregateName });
        }
        return tf("kindRepositoryOf", { agg: aggregateName });
    });

    const title = $derived.by(() => {
        if (kind === "entity") {
            return entity?.name.trim() || t("unnamed", "未命名");
        }
        if (kind === "vo") {
            return valueObject?.name.trim() || t("unnamed", "未命名");
        }
        if (kind === "event") {
            return event?.name.trim() || t("unnamedEvent", "未命名事件");
        }
        return repository?.name.trim() || t("unnamedRepository", "未命名仓储");
    });

    const currentName = $derived.by(() => {
        if (kind === "repo") {
            return repository?.name ?? "";
        }
        return listItem?.name ?? event?.name ?? "";
    });

    const nameError = $derived.by(() => {
        const issue = nameIssue(currentName, LIMITS.name);
        if (issue === "required") {
            return t("nameRequired", "名称不能为空");
        }
        if (issue === "tooLong") {
            return tf("nameTooLong", { max: LIMITS.name });
        }
        return "";
    });

    const deleteLabel = $derived.by(() => {
        if (kind === "entity") {
            return t("deleteEntity", "删除实体");
        }
        if (kind === "vo") {
            return t("deleteValueObject", "删除值对象");
        }
        if (kind === "event") {
            return t("deleteEvent", "删除领域事件");
        }
        return t("removeRepository", "移除仓储");
    });

    const descriptionLabel = $derived(kind === "event" ? t("eventDescriptionLabel", "触发说明") : t("fieldDescription", "说明"));
    const descriptionValue = $derived(
        kind === "repo" ? (repository?.description ?? "") : kind === "event" ? (event?.description ?? "") : (listItem?.description ?? "")
    );
    const descriptionPlaceholder = $derived.by(() => {
        if (kind === "event") {
            return t("eventDescriptionPlaceholder", "什么时候发出？携带什么信息？");
        }
        if (kind === "repo") {
            return t("repoDescriptionPlaceholder", "可选：查询 / 保存的约定");
        }
        return t("optionalPlaceholder", "可选");
    });

    function patchItem(values: Partial<Entity & ValueObject & DomainEvent>): void {
        update((draft) => {
            const owner = findAggregate(draft, aggregate.id);
            if (!owner) {
                return;
            }
            if (kind === "entity") {
                const target = owner.entities.find((item) => item.id === itemId);
                if (target) {
                    Object.assign(target, values);
                }
            } else if (kind === "vo") {
                const target = owner.valueObjects.find((item) => item.id === itemId);
                if (target) {
                    Object.assign(target, values);
                }
            } else if (kind === "event") {
                const target = owner.events.find((item) => item.id === itemId);
                if (target) {
                    Object.assign(target, values);
                }
            }
        });
    }

    function patchRepository(values: Partial<Repository>): void {
        update((draft) => {
            const owner = findAggregate(draft, aggregate.id);
            if (owner?.repository) {
                Object.assign(owner.repository, values);
            }
        });
    }

    function setEntries(field: "attributes" | "methods", next: string[]): void {
        update((draft) => {
            const owner = findAggregate(draft, aggregate.id);
            if (!owner) {
                return;
            }
            if (kind === "entity") {
                const target = owner.entities.find((item) => item.id === itemId);
                if (target) {
                    target[field] = next;
                }
            } else if (kind === "vo") {
                const target = owner.valueObjects.find((item) => item.id === itemId);
                if (target) {
                    target[field] = next;
                }
            }
        });
    }

    function onNameInput(value: string): void {
        if (kind === "repo") {
            patchRepository({ name: value });
        } else {
            patchItem({ name: value });
        }
    }

    function onDescriptionInput(value: string): void {
        if (kind === "repo") {
            patchRepository({ description: value });
        } else {
            patchItem({ description: value });
        }
    }
</script>

{#if kind === "repo" ? repository !== null : kind === "event" ? event !== null : listItem !== null}
    <form class="ddd-form-body" data-testid={`form-${kind}`} onsubmit={(event) => event.preventDefault()}>
        <div class="ddd-fhead">
            <div class="ddd-fkind">{kindLine}</div>
            <div class="ddd-ftitle" data-testid="form-title">{title}</div>
        </div>

        <label class="ddd-fld">
            <span class="ddd-flabel">
                {kind === "repo" ? t("repoNameLabel", "仓储类名") : t("nameLabel", "名称")} <i class="ddd-req" aria-hidden="true">*</i>
            </span>
            <input
                class="ddd-fin"
                data-testid="field-name"
                type="text"
                maxlength={LIMITS.name}
                placeholder={kind === "repo" ? t("repoNamePlaceholder", "如：OrderRepository") : kind === "event" ? t("eventNamePlaceholder", "如：订单已创建 OrderPlaced") : ""}
                aria-required="true"
                aria-invalid={nameError !== "" ? "true" : undefined}
                value={currentName}
                oninput={(event) => onNameInput(event.currentTarget.value)}
            />
        </label>
        {#if nameError}
            <div class="ddd-ferr" role="alert" data-testid="name-error">{nameError}</div>
        {/if}

        <label class="ddd-fld">
            <span class="ddd-flabel">{descriptionLabel}</span>
            <textarea
                class="ddd-fta"
                data-testid="field-description"
                rows="2"
                placeholder={descriptionPlaceholder}
                value={descriptionValue}
                oninput={(event) => onDescriptionInput(event.currentTarget.value)}
            ></textarea>
        </label>

        {#if kind === "entity"}
            <ListEditor
                field="attributes"
                label={t("entityAttributes", "属性")}
                example={t("entityAttributesExample", "如：quantity: int")}
                hint={t("listHint", "回车添加并继续输入下一条；粘贴多行可批量添加；仅记录在模型中，不进入图")}
                values={entity?.attributes ?? []}
                onChange={(next) => setEntries("attributes", next)}
                {onToast}
            />
            <ListEditor
                field="methods"
                label={t("entityMethods", "方法")}
                example={t("entityMethodsExample", "如：subtotal(): Money")}
                hint={t("listHint", "回车添加并继续输入下一条；粘贴多行可批量添加；仅记录在模型中，不进入图")}
                values={entity?.methods ?? []}
                onChange={(next) => setEntries("methods", next)}
                {onToast}
            />
        {:else if kind === "vo"}
            <ListEditor
                field="attributes"
                label={t("entityAttributes", "属性")}
                example={t("valueObjectAttributesExample", "如：amount")}
                hint={t("listHint", "回车添加并继续输入下一条；粘贴多行可批量添加；仅记录在模型中，不进入图")}
                values={valueObject?.attributes ?? []}
                onChange={(next) => setEntries("attributes", next)}
                {onToast}
            />
            <ListEditor
                field="methods"
                label={t("entityMethods", "方法")}
                example={t("valueObjectMethodsExample", "如：add(other): Money")}
                hint={t("listHint", "回车添加并继续输入下一条；粘贴多行可批量添加；仅记录在模型中，不进入图")}
                values={valueObject?.methods ?? []}
                onChange={(next) => setEntries("methods", next)}
                {onToast}
            />
        {/if}

        <div class="ddd-ffoot">
            <button class="ddd-btn sm danger" type="button" data-testid="delete" onclick={onRequestDelete}>{deleteLabel}</button>
        </div>
    </form>
{/if}
