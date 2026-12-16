<script lang="ts">
    import { t, tf } from "@/i18n";
    import { findAggregate, splitLines } from "@/model/ddd/operations";
    import { LIMITS, type Aggregate, type Model } from "@/model/ddd/types";
    import { nameIssue } from "@/ui/formErrors";
    import ListEditor from "@/ui/ListEditor.svelte";

    let {
        aggregate,
        update,
        onDuplicate,
        onRequestDelete,
        onToast
    }: {
        aggregate: Aggregate;
        update: (mutator: (draft: Model) => void) => void;
        onDuplicate: () => void;
        onRequestDelete: () => void;
        onToast: (message: string) => void;
    } = $props();

    // Local buffer so typing a trailing newline does not get collapsed by normalization.
    // The component is re-created ({#key} in PropertyForm) whenever the selection changes.
    // svelte-ignore state_referenced_locally
    let invariantsText = $state((aggregate.invariants ?? []).join("\n"));

    const nameError = $derived.by(() => {
        const issue = nameIssue(aggregate.name, LIMITS.name);
        if (issue === "required") {
            return t("nameRequired", "名称不能为空");
        }
        if (issue === "tooLong") {
            return tf("nameTooLong", { max: LIMITS.name });
        }
        return "";
    });

    function patch(values: Partial<Aggregate>): void {
        update((draft) => {
            const target = findAggregate(draft, aggregate.id);
            if (target) {
                Object.assign(target, values);
            }
        });
    }

    function setEntries(field: "attributes" | "methods", next: string[]): void {
        update((draft) => {
            const target = findAggregate(draft, aggregate.id);
            if (target) {
                target[field] = next;
            }
        });
    }

    function onInvariantsInput(value: string): void {
        invariantsText = value;
        patch({ invariants: splitLines(value) });
    }
</script>

<form class="ddd-form-body" data-testid="form-aggregate" onsubmit={(event) => event.preventDefault()}>
    <div class="ddd-fhead">
        <div class="ddd-fkind">{t("kindAggregate", "聚合（聚合根）")}</div>
        <div class="ddd-ftitle" data-testid="form-title">{aggregate.name.trim() || t("unnamedAggregate", "未命名聚合")}</div>
    </div>

    <label class="ddd-fld">
        <span class="ddd-flabel">{t("aggregateNameLabel", "聚合名称")} <i class="ddd-req" aria-hidden="true">*</i></span>
        <input
            class="ddd-fin"
            data-testid="field-name"
            type="text"
            maxlength={LIMITS.name}
            placeholder={t("aggregateNamePlaceholder", "聚合以聚合根命名，如：订单 Order")}
            aria-required="true"
            aria-invalid={nameError !== "" ? "true" : undefined}
            value={aggregate.name}
            oninput={(event) => patch({ name: event.currentTarget.value })}
        />
    </label>
    {#if nameError}
        <div class="ddd-ferr" role="alert" data-testid="name-error">{nameError}</div>
    {/if}

    <label class="ddd-fld">
        <span class="ddd-flabel">{t("fieldDescription", "说明")}</span>
        <textarea
            class="ddd-fta"
            data-testid="field-description"
            rows="2"
            placeholder={t("aggregateDescriptionPlaceholder", "可选：这个聚合负责什么")}
            value={aggregate.description ?? ""}
            oninput={(event) => patch({ description: event.currentTarget.value })}
        ></textarea>
    </label>

    <ListEditor
        field="attributes"
        label={t("aggregateAttributes", "聚合根属性")}
        example={t("aggregateAttributesExample", "如：status: OrderStatus")}
        hint={t("listHint", "回车添加并继续输入下一条；粘贴多行可批量添加；仅记录在模型中，不进入图")}
        values={aggregate.attributes ?? []}
        onChange={(next) => setEntries("attributes", next)}
        {onToast}
    />

    <ListEditor
        field="methods"
        label={t("aggregateMethods", "聚合根方法")}
        example={t("aggregateMethodsExample", "如：addItem(productId, quantity): void")}
        hint={t("listHint", "回车添加并继续输入下一条；粘贴多行可批量添加；仅记录在模型中，不进入图")}
        values={aggregate.methods ?? []}
        onChange={(next) => setEntries("methods", next)}
        {onToast}
    />

    <label class="ddd-fld">
        <span class="ddd-flabel">{t("invariantsLabel", "不变量 / 业务规则")}</span>
        <textarea
            class="ddd-fta"
            data-testid="field-invariants"
            rows="4"
            placeholder={t("invariantsPlaceholder", "每行一条，如：订单至少包含 1 个订单项")}
            value={invariantsText}
            oninput={(event) => onInvariantsInput(event.currentTarget.value)}
        ></textarea>
        <span class="ddd-fhint">{t("invariantsHint", "显示在聚合卡片底部；留空则不显示该区")}</span>
    </label>

    <div class="ddd-fstat">{t("aggregateMembersHint", "实体、值对象、领域事件、仓储在左侧聚合树中维护")}</div>
    <div class="ddd-ffoot">
        <button class="ddd-btn sm" type="button" data-testid="duplicate" onclick={onDuplicate}>{t("duplicateAggregate", "复制聚合")}</button>
        <button class="ddd-btn sm danger" type="button" data-testid="delete" onclick={onRequestDelete}>{t("deleteAggregate", "删除聚合")}</button>
    </div>
</form>
