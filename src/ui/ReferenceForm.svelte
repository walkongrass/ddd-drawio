<script lang="ts">
    import { t } from "@/i18n";
    import { LIMITS, type Aggregate, type AggregateReference, type Model } from "@/model/ddd/types";

    let {
        reference,
        aggregates,
        update,
        onRequestDelete
    }: {
        reference: AggregateReference;
        /** Aggregates of the reference's context (both ends must come from here). */
        aggregates: Aggregate[];
        update: (mutator: (draft: Model) => void) => void;
        onRequestDelete: () => void;
    } = $props();

    const selfReference = $derived(reference.fromAggregateId === reference.toAggregateId);

    function patch(values: Partial<AggregateReference>): void {
        update((draft) => {
            const target = draft.aggregateReferences.find((item) => item.id === reference.id);
            if (target) {
                Object.assign(target, values);
            }
        });
    }
</script>

<form class="ddd-form-body" data-testid="form-reference" onsubmit={(event) => event.preventDefault()}>
    <div class="ddd-fhead">
        <div class="ddd-fkind">{t("kindReference", "聚合间引用")}</div>
        <div class="ddd-ftitle" data-testid="form-title">{t("referenceTitle", "按 ID 引用另一个聚合")}</div>
    </div>

    <label class="ddd-fld">
        <span class="ddd-flabel">{t("referenceFromLabel", "引用方聚合")} <i class="ddd-req" aria-hidden="true">*</i></span>
        <select
            class="ddd-fsel"
            data-testid="field-from"
            value={reference.fromAggregateId}
            onchange={(event) => patch({ fromAggregateId: event.currentTarget.value })}
        >
            {#each aggregates as aggregate (aggregate.id)}
                <option value={aggregate.id}>{aggregate.name.trim() || t("unnamedAggregate", "未命名聚合")}</option>
            {/each}
        </select>
    </label>

    <label class="ddd-fld">
        <span class="ddd-flabel">{t("referenceToLabel", "被引用聚合")} <i class="ddd-req" aria-hidden="true">*</i></span>
        <select
            class="ddd-fsel"
            data-testid="field-to"
            value={reference.toAggregateId}
            onchange={(event) => patch({ toAggregateId: event.currentTarget.value })}
        >
            {#each aggregates as aggregate (aggregate.id)}
                <option value={aggregate.id}>{aggregate.name.trim() || t("unnamedAggregate", "未命名聚合")}</option>
            {/each}
        </select>
        {#if selfReference}
            <div class="ddd-ferr" role="alert" data-testid="reference-self-error">{t("referenceSelfError", "聚合不能引用自己。")}</div>
        {/if}
        <span class="ddd-fhint">{t("referenceHint", "仅限同一上下文内的聚合；跨上下文请用上下文映射关系表达")}</span>
    </label>

    <label class="ddd-fld">
        <span class="ddd-flabel">{t("referenceLabelLabel", "引用字段 / 说明（可选）")}</span>
        <input
            class="ddd-fin"
            data-testid="field-label"
            type="text"
            maxlength={LIMITS.label}
            placeholder={t("referenceLabelPlaceholder", "如：customerId（显示为「引用 · customerId」）")}
            value={reference.label ?? ""}
            oninput={(event) => patch({ label: event.currentTarget.value })}
        />
    </label>

    <label class="ddd-fld">
        <span class="ddd-flabel">{t("relationNoteLabel", "备注（仅记录，不进入图）")}</span>
        <textarea
            class="ddd-fta"
            data-testid="field-note"
            rows="2"
            placeholder={t("optionalPlaceholder", "可选")}
            value={reference.note ?? ""}
            oninput={(event) => patch({ note: event.currentTarget.value })}
        ></textarea>
    </label>

    <div class="ddd-ffoot">
        <button class="ddd-btn sm danger" type="button" data-testid="delete" onclick={onRequestDelete}>{t("deleteReference", "删除引用")}</button>
    </div>
</form>
