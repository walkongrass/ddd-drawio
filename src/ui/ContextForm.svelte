<script lang="ts">
    import { t, tf } from "@/i18n";
    import { nameIssue } from "@/ui/formErrors";
    import { CONTEXT_TYPES, LIMITS, type BoundedContext, type ContextType, type Model } from "@/model/ddd/types";
    import { TYPE_STYLE } from "@/model/drawio/styles";
    import type { DrawioLabels } from "@/model/drawio/labels";

    let {
        context,
        stats,
        labels,
        update,
        onDuplicate,
        onRequestDelete
    }: {
        context: BoundedContext;
        stats: { aggregates: number; services: number; relationships: number };
        labels: DrawioLabels;
        update: (mutator: (draft: Model) => void) => void;
        onDuplicate: () => void;
        onRequestDelete: () => void;
    } = $props();

    const nameError = $derived.by(() => {
        const issue = nameIssue(context.name, LIMITS.name);
        if (issue === "required") {
            return t("nameRequired", "名称不能为空");
        }
        if (issue === "tooLong") {
            return tf("nameTooLong", { max: LIMITS.name });
        }
        return "";
    });

    function patch(values: Partial<BoundedContext>): void {
        update((draft) => {
            const target = draft.contexts.find((item) => item.id === context.id);
            if (target) {
                Object.assign(target, values);
            }
        });
    }
</script>

<form class="ddd-form-body" data-testid="form-context" onsubmit={(event) => event.preventDefault()}>
    <div class="ddd-fhead">
        <div class="ddd-fkind">{t("kindContext", "限界上下文")}</div>
        <div class="ddd-ftitle" data-testid="form-title">{context.name.trim() || t("unnamedContext", "未命名上下文")}</div>
    </div>

    <label class="ddd-fld">
        <span class="ddd-flabel">{t("contextNameLabel", "显示名称")} <i class="ddd-req" aria-hidden="true">*</i></span>
        <input
            class="ddd-fin"
            data-testid="field-name"
            type="text"
            maxlength={LIMITS.name}
            placeholder={t("contextNamePlaceholder", "如：订单")}
            aria-required="true"
            aria-invalid={nameError !== "" ? "true" : undefined}
            value={context.name}
            oninput={(event) => patch({ name: event.currentTarget.value })}
        />
    </label>
    {#if nameError}
        <div class="ddd-ferr" role="alert" data-testid="name-error">{nameError}</div>
    {/if}

    <label class="ddd-fld">
        <span class="ddd-flabel">{t("contextCodeLabel", "英文代号")}</span>
        <input
            class="ddd-fin"
            data-testid="field-code"
            type="text"
            maxlength="24"
            placeholder={t("contextCodePlaceholder", "如：Ordering（显示在名称下方）")}
            value={context.code ?? ""}
            oninput={(event) => patch({ code: event.currentTarget.value })}
        />
    </label>

    <div class="ddd-fld" role="radiogroup" aria-label={t("contextTypeLabel", "类型")}>
        <span class="ddd-flabel">{t("contextTypeLabel", "类型")}</span>
        <div class="ddd-typeopts">
            {#each CONTEXT_TYPES as option (option)}
                <label class="ddd-typeopt">
                    <input
                        type="radio"
                        name="ddd-ctype"
                        value={option}
                        data-testid={`field-type-${option}`}
                        checked={context.type === option}
                        onchange={() => patch({ type: option as ContextType })}
                    />
                    <span class="ddd-tdot" style:background={TYPE_STYLE[option].stroke}></span>
                    {labels.typeLabel(option)}
                </label>
            {/each}
        </div>
        <span class="ddd-fhint">{t("contextTypeHint", "决定卡片配色与图例；核心域建议不超过 1–2 个")}</span>
    </div>

    <label class="ddd-fld">
        <span class="ddd-flabel">{t("contextResponsibilityLabel", "职责说明")}</span>
        <textarea
            class="ddd-fta"
            data-testid="field-responsibility"
            rows="3"
            placeholder={t("contextResponsibilityPlaceholder", "这个上下文负责什么？")}
            value={context.responsibility ?? ""}
            oninput={(event) => patch({ responsibility: event.currentTarget.value })}
        ></textarea>
    </label>

    <label class="ddd-fld">
        <span class="ddd-flabel">{t("contextTeamLabel", "负责团队")}</span>
        <input
            class="ddd-fin"
            data-testid="field-team"
            type="text"
            maxlength="30"
            placeholder={t("contextTeamPlaceholder", "可选，如：交易组")}
            value={context.team ?? ""}
            oninput={(event) => patch({ team: event.currentTarget.value })}
        />
    </label>

    <div class="ddd-fstat" data-testid="context-stats">
        {tf("contextStats", { aggregates: stats.aggregates, services: stats.services, relationships: stats.relationships })}
    </div>
    <div class="ddd-ffoot">
        <button class="ddd-btn sm" type="button" data-testid="duplicate" onclick={onDuplicate}>{t("duplicateContext", "复制上下文")}</button>
        <button class="ddd-btn sm danger" type="button" data-testid="delete" onclick={onRequestDelete}>{t("deleteContext", "删除上下文")}</button>
    </div>
</form>
