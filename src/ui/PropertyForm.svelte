<script lang="ts">
    import { t } from "@/i18n";
    import { findAggregate } from "@/model/ddd/operations";
    import type { Model } from "@/model/ddd/types";
    import type { DrawioLabels } from "@/model/drawio/labels";
    import type { Selection } from "@/model/ddd/operations";
    import AggregateForm from "@/ui/AggregateForm.svelte";
    import ContextForm from "@/ui/ContextForm.svelte";
    import MemberForm from "@/ui/MemberForm.svelte";
    import ModelInfoForm from "@/ui/ModelInfoForm.svelte";
    import ReferenceForm from "@/ui/ReferenceForm.svelte";
    import RelationForm from "@/ui/RelationForm.svelte";
    import ServiceForm from "@/ui/ServiceForm.svelte";

    let {
        model,
        sel,
        labels,
        update,
        onRequestDelete,
        onDuplicate,
        onToast
    }: {
        model: Model;
        sel: Selection | null;
        labels: DrawioLabels;
        update: (mutator: (draft: Model) => void) => void;
        onRequestDelete: (sel: Selection) => void;
        onDuplicate: (kind: "context" | "aggregate", id: string) => void;
        onToast: (message: string) => void;
    } = $props();

    const context = $derived(sel?.kind === "context" ? (model.contexts.find((item) => item.id === sel.id) ?? null) : null);
    const relationship = $derived(
        sel?.kind === "relationship" ? (model.relationships.find((item) => item.id === sel.id) ?? null) : null
    );
    const aggregate = $derived.by(() => {
        if (!sel) {
            return null;
        }
        if (sel.kind === "aggregate") {
            return findAggregate(model, sel.id) ?? null;
        }
        if (sel.kind === "entity" || sel.kind === "vo" || sel.kind === "event" || sel.kind === "repo") {
            return findAggregate(model, sel.agg) ?? null;
        }
        return null;
    });
    const service = $derived(
        sel?.kind === "service" ? (model.domainServices.find((item) => item.id === sel.id) ?? null) : null
    );
    const reference = $derived(
        sel?.kind === "reference" ? (model.aggregateReferences.find((item) => item.id === sel.id) ?? null) : null
    );

    const contextStats = $derived.by(() => {
        if (!context) {
            return { aggregates: 0, services: 0, relationships: 0 };
        }
        const id = context.id;
        return {
            aggregates: model.aggregates.filter((item) => item.contextId === id).length,
            services: model.domainServices.filter((item) => item.contextId === id).length,
            relationships: model.relationships.filter(
                (item) => item.fromContextId === id || item.toContextId === id
            ).length
        };
    });

    const serviceAggregates = $derived(
        service ? model.aggregates.filter((item) => item.contextId === service.contextId) : []
    );
    const referenceAggregates = $derived(
        reference ? model.aggregates.filter((item) => item.contextId === reference.contextId) : []
    );

    const memberSel = $derived.by((): { kind: "entity" | "vo" | "event" | "repo"; id: string; agg?: string } | null => {
        if (sel && (sel.kind === "entity" || sel.kind === "vo" || sel.kind === "event" || sel.kind === "repo")) {
            return { kind: sel.kind, id: sel.id, agg: sel.agg };
        }
        return null;
    });
</script>

{#if context}
    <ContextForm
        {context}
        stats={contextStats}
        {labels}
        {update}
        onDuplicate={() => onDuplicate("context", context.id)}
        onRequestDelete={() => onRequestDelete({ kind: "context", id: context.id })}
    />
{:else if relationship}
    <RelationForm
        {relationship}
        {model}
        contexts={model.contexts}
        {labels}
        {update}
        onRequestDelete={() => onRequestDelete({ kind: "relationship", id: relationship.id })}
    />
{:else if sel?.kind === "aggregate" && aggregate}
    <AggregateForm
        {aggregate}
        {update}
        onDuplicate={() => onDuplicate("aggregate", aggregate.id)}
        onRequestDelete={() => onRequestDelete({ kind: "aggregate", id: aggregate.id })}
        {onToast}
    />
{:else if memberSel && aggregate}
    <MemberForm
        kind={memberSel.kind}
        {aggregate}
        itemId={memberSel.id}
        {update}
        onRequestDelete={() => onRequestDelete(memberSel)}
        {onToast}
    />
{:else if service}
    <ServiceForm
        {service}
        aggregates={serviceAggregates}
        {update}
        onRequestDelete={() => onRequestDelete({ kind: "service", id: service.id })}
    />
{:else if reference}
    <ReferenceForm
        {reference}
        aggregates={referenceAggregates}
        {update}
        onRequestDelete={() => onRequestDelete({ kind: "reference", id: reference.id })}
    />
{:else}
    <div class="ddd-fempty" data-testid="form-empty">
        <div class="ddd-feicon" aria-hidden="true">{model.contexts.length === 0 ? "✦" : "◧"}</div>
        <p>
            {model.contexts.length === 0
                ? t("formEmptyNoContexts", "从左侧「新建上下文」开始，或加载示例模型。")
                : t("formEmptySelect", "在左侧选择一项即可编辑它的属性")}
        </p>
    </div>
    <div class="ddd-modelinfo" data-testid="model-info">
        <div class="ddd-fhead">
            <div class="ddd-fkind">{t("modelInfoTitle", "模型信息")}</div>
        </div>
        <ModelInfoForm {model} {update} />
    </div>
{/if}
