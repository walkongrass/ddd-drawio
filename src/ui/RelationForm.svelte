<script lang="ts">
    import { t } from "@/i18n";
    import { LIMITS, type BoundedContext, type ContextRelationship, type Model, type RelationPattern } from "@/model/ddd/types";
    import type { DrawioLabels } from "@/model/drawio/labels";
    import { PATTERN_ORDER, patternStyle } from "@/model/drawio/styles";

    let {
        relationship,
        model,
        contexts,
        labels,
        update,
        onRequestDelete
    }: {
        relationship: ContextRelationship;
        model: Model;
        contexts: BoundedContext[];
        labels: DrawioLabels;
        update: (mutator: (draft: Model) => void) => void;
        onRequestDelete: () => void;
    } = $props();

    const directed = $derived(patternStyle(relationship.pattern).directed);
    const sameEnds = $derived(relationship.fromContextId === relationship.toContextId);
    const duplicate = $derived(
        model.relationships.some(
            (other) =>
                other.id !== relationship.id &&
                ((other.fromContextId === relationship.fromContextId && other.toContextId === relationship.toContextId) ||
                    (other.fromContextId === relationship.toContextId && other.toContextId === relationship.fromContextId))
        )
    );
    const displayName = $derived(labels.patternLabel(relationship.pattern) || labels.patternLabel("CUSTOMER_SUPPLIER"));

    function optionLabel(context: BoundedContext): string {
        const name = context.name.trim() || t("unnamedContext", "未命名上下文");
        const code = (context.code ?? "").trim();
        return code !== "" ? `${name} · ${code}` : name;
    }

    function patch(values: Partial<ContextRelationship>): void {
        update((draft) => {
            const target = draft.relationships.find((item) => item.id === relationship.id);
            if (target) {
                Object.assign(target, values);
            }
        });
    }
</script>

<form class="ddd-form-body" data-testid="form-relationship" onsubmit={(event) => event.preventDefault()}>
    <div class="ddd-fhead">
        <div class="ddd-fkind">{t("kindRelationship", "映射关系")}</div>
        <div class="ddd-ftitle" data-testid="form-title">{displayName}</div>
    </div>

    <label class="ddd-fld">
        <span class="ddd-flabel">{t("relationPatternLabel", "关系模式")}</span>
        <select
            class="ddd-fsel"
            data-testid="field-pattern"
            value={relationship.pattern}
            onchange={(event) => patch({ pattern: event.currentTarget.value as RelationPattern })}
        >
            {#each PATTERN_ORDER as pattern (pattern)}
                <option value={pattern}>{labels.patternLabel(pattern)}</option>
            {/each}
        </select>
    </label>

    <label class="ddd-fld">
        <span class="ddd-flabel">
            {directed ? t("relationFromDir", "下游（消费方 / 依赖方）") : t("relationFromSym", "参与方 A")}
            <i class="ddd-req" aria-hidden="true">*</i>
        </span>
        <select
            class="ddd-fsel"
            data-testid="field-from"
            value={relationship.fromContextId}
            onchange={(event) => patch({ fromContextId: event.currentTarget.value })}
        >
            {#each contexts as context (context.id)}
                <option value={context.id}>{optionLabel(context)}</option>
            {/each}
        </select>
    </label>

    <label class="ddd-fld">
        <span class="ddd-flabel">
            {directed ? t("relationToDir", "上游（供应方 / 被依赖方）") : t("relationToSym", "参与方 B")}
            <i class="ddd-req" aria-hidden="true">*</i>
        </span>
        <select
            class="ddd-fsel"
            data-testid="field-to"
            value={relationship.toContextId}
            onchange={(event) => patch({ toContextId: event.currentTarget.value })}
        >
            {#each contexts as context (context.id)}
                <option value={context.id}>{optionLabel(context)}</option>
            {/each}
        </select>
        <span class="ddd-fhint">
            {directed ? t("relationDirHint", "箭头方向：下游 → 上游（依赖方向）") : t("relationSymHint", "对称关系：两端为平等的参与方（不画单向箭头）")}
        </span>
    </label>

    {#if sameEnds}
        <div class="ddd-ferr" role="alert" data-testid="relation-same-error">{t("relationSameError", "两端不能是同一个上下文。")}</div>
    {/if}
    {#if duplicate}
        <div class="ddd-ferr" role="alert" data-testid="relation-dup-error">{t("relationDupError", "这两个上下文之间已存在另一条关系（每对上下文仅允许 1 条）。")}</div>
    {/if}

    <label class="ddd-fld">
        <span class="ddd-flabel">{t("relationLabelLabel", "连线说明（可选）")}</span>
        <input
            class="ddd-fin"
            data-testid="field-label"
            type="text"
            maxlength={LIMITS.label}
            placeholder={t("relationLabelPlaceholder", "显示在连线第二行，如：查询商品与价格")}
            value={relationship.label ?? ""}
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
            value={relationship.note ?? ""}
            oninput={(event) => patch({ note: event.currentTarget.value })}
        ></textarea>
    </label>

    <div class="ddd-ffoot">
        <button class="ddd-btn sm danger" type="button" data-testid="delete" onclick={onRequestDelete}>{t("deleteRelationship", "删除关系")}</button>
    </div>
</form>
