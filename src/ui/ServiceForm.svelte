<script lang="ts">
    import { t, tf } from "@/i18n";
    import { LIMITS, type Aggregate, type DomainService, type Model } from "@/model/ddd/types";
    import { nameIssue } from "@/ui/formErrors";

    let {
        service,
        aggregates,
        update,
        onRequestDelete
    }: {
        service: DomainService;
        /** Aggregates of the service's own context (the only valid uses[] targets). */
        aggregates: Aggregate[];
        update: (mutator: (draft: Model) => void) => void;
        onRequestDelete: () => void;
    } = $props();

    const uses = $derived(service.uses ?? []);

    const nameError = $derived.by(() => {
        const issue = nameIssue(service.name, LIMITS.name);
        if (issue === "required") {
            return t("nameRequired", "名称不能为空");
        }
        if (issue === "tooLong") {
            return tf("nameTooLong", { max: LIMITS.name });
        }
        return "";
    });

    function patch(values: Partial<DomainService>): void {
        update((draft) => {
            const target = draft.domainServices.find((item) => item.id === service.id);
            if (target) {
                Object.assign(target, values);
            }
        });
    }

    function toggleUse(aggregateId: string, checked: boolean): void {
        update((draft) => {
            const target = draft.domainServices.find((item) => item.id === service.id);
            if (!target) {
                return;
            }
            const list = Array.isArray(target.uses) ? target.uses : (target.uses = []);
            const index = list.indexOf(aggregateId);
            if (checked && index < 0) {
                list.push(aggregateId);
            } else if (!checked && index >= 0) {
                list.splice(index, 1);
            }
        });
    }
</script>

<form class="ddd-form-body" data-testid="form-service" onsubmit={(event) => event.preventDefault()}>
    <div class="ddd-fhead">
        <div class="ddd-fkind">{t("kindService", "领域服务")}</div>
        <div class="ddd-ftitle" data-testid="form-title">{service.name.trim() || t("unnamedService", "未命名服务")}</div>
    </div>

    <label class="ddd-fld">
        <span class="ddd-flabel">{t("nameLabel", "名称")} <i class="ddd-req" aria-hidden="true">*</i></span>
        <input
            class="ddd-fin"
            data-testid="field-name"
            type="text"
            maxlength={LIMITS.name}
            placeholder={t("serviceNamePlaceholder", "如：订单定价服务 PricingService")}
            aria-required="true"
            aria-invalid={nameError !== "" ? "true" : undefined}
            value={service.name}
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
            placeholder={t("optionalPlaceholder", "可选")}
            value={service.description ?? ""}
            oninput={(event) => patch({ description: event.currentTarget.value })}
        ></textarea>
    </label>

    <div class="ddd-fld" role="group" aria-label={t("serviceUsesLabel", "使用的聚合")}>
        <span class="ddd-flabel">{t("serviceUsesLabel", "使用的聚合")}</span>
        <div class="ddd-chklist">
            {#if aggregates.length === 0}
                <span class="ddd-fhint">{t("serviceUsesEmpty", "当前上下文还没有聚合")}</span>
            {:else}
                {#each aggregates as aggregate (aggregate.id)}
                    <label class="ddd-chk">
                        <input
                            type="checkbox"
                            data-field="uses"
                            data-testid={`uses-${aggregate.id}`}
                            value={aggregate.id}
                            checked={uses.includes(aggregate.id)}
                            onchange={(event) => toggleUse(aggregate.id, event.currentTarget.checked)}
                        />
                        ◆ {aggregate.name.trim() || t("unnamedAggregate", "未命名聚合")}
                    </label>
                {/each}
            {/if}
        </div>
        <span class="ddd-fhint">{t("serviceUsesHint", "勾选的聚合会画一条虚线箭头「使用」")}</span>
    </div>

    <div class="ddd-ffoot">
        <button class="ddd-btn sm danger" type="button" data-testid="delete" onclick={onRequestDelete}>{t("deleteService", "删除领域服务")}</button>
    </div>
</form>
