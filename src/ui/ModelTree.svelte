<script lang="ts">
    import { t } from "@/i18n";
    import type { MovableList, Selection, SelectionKind } from "@/model/ddd/operations";
    import type { BoundedContext, Model } from "@/model/ddd/types";
    import type { DrawioLabels } from "@/model/drawio/labels";
    import { TYPE_STYLE, patternStyle } from "@/model/drawio/styles";

    let {
        model,
        view,
        labels,
        mapSel,
        domainSel,
        domainCtxId,
        onSelect,
        onMove,
        onAddContext,
        onAddRelationship,
        onAddAggregate,
        onAddMember,
        onAddRepository,
        onAddReference,
        onAddService,
        onDuplicate,
        onRequestDelete,
        onContextChange
    }: {
        model: Model;
        view: "map" | "domain";
        labels: DrawioLabels;
        mapSel: Selection | null;
        domainSel: Selection | null;
        domainCtxId: string;
        onSelect: (sel: Selection) => void;
        onMove: (list: MovableList, id: string, dir: -1 | 1, aggId?: string) => void;
        onAddContext: () => void;
        onAddRelationship: () => void;
        onAddAggregate: () => void;
        onAddMember: (aggId: string, kind: "entity" | "vo" | "event") => void;
        onAddRepository: (aggId: string) => void;
        onAddReference: () => void;
        onAddService: () => void;
        onDuplicate: (kind: "context" | "aggregate", id: string) => void;
        onRequestDelete: (sel: Selection) => void;
        onContextChange: (id: string) => void;
    } = $props();

    const currentContext = $derived(model.contexts.find((context) => context.id === domainCtxId) ?? model.contexts[0] ?? null);
    const aggregates = $derived(currentContext ? model.aggregates.filter((a) => a.contextId === currentContext.id) : []);
    const services = $derived(
        currentContext ? model.domainServices.filter((s) => s.contextId === currentContext.id) : []
    );
    const references = $derived(
        currentContext ? model.aggregateReferences.filter((r) => r.contextId === currentContext.id) : []
    );

    function isSel(sel: Selection | null, kind: SelectionKind, id: string, agg?: string): boolean {
        if (!sel || sel.kind !== kind || sel.id !== id) {
            return false;
        }
        if (agg !== undefined && sel.agg !== agg) {
            return false;
        }
        return true;
    }

    function text(value: string | undefined, fallback: string): string {
        return (value ?? "").trim() || fallback;
    }

    function ctxName(id: string): string {
        return text(
            model.contexts.find((context) => context.id === id)?.name,
            t("unnamedContext", "未命名上下文")
        );
    }

    function aggName(id: string): string {
        return text(model.aggregates.find((aggregate) => aggregate.id === id)?.name, t("unnamedAggregate", "未命名聚合"));
    }

    function ctxOptionLabel(context: BoundedContext): string {
        const name = text(context.name, t("unnamedContext", "未命名上下文"));
        const code = (context.code ?? "").trim();
        return code !== "" ? `${name} · ${code}` : name;
    }

    function relationArrow(pattern: string): "→" | "↔" {
        return patternStyle(pattern).directed ? "→" : "↔";
    }
</script>

{#snippet memberRow(
    item: { id: string; name: string },
    kind: SelectionKind,
    list: MovableList,
    index: number,
    total: number,
    aggId: string,
    testId: string
)}
    <div
        class="ddd-trow is-member"
        class:on={isSel(domainSel, kind, item.id, aggId)}
        data-testid={testId}
        data-id={item.id}
        data-agg={aggId}
    >
        <button
            class="ddd-tmain"
            type="button"
            onclick={() => onSelect({ kind, id: item.id, agg: aggId })}
        >
            <span class="ddd-tlabel">
                <span class="ddd-tname" title={text(item.name, t("unnamed", "未命名"))}>
                    {text(item.name, t("unnamed", "未命名"))}
                </span>
            </span>
        </button>
        <span class="ddd-tacts">
            <button
                class="ddd-tic"
                type="button"
                disabled={index === 0}
                title={t("moveUp", "上移")}
                aria-label={t("moveUp", "上移")}
                onclick={() => onMove(list, item.id, -1, aggId)}
            >↑</button>
            <button
                class="ddd-tic"
                type="button"
                disabled={index === total - 1}
                title={t("moveDown", "下移")}
                aria-label={t("moveDown", "下移")}
                onclick={() => onMove(list, item.id, 1, aggId)}
            >↓</button>
            <button
                class="ddd-tic is-danger"
                type="button"
                title={t("deleteItem", "删除")}
                aria-label={t("deleteItem", "删除")}
                onclick={() => onRequestDelete({ kind, id: item.id, agg: aggId })}
            >✕</button>
        </span>
    </div>
{/snippet}

<aside class="ddd-tree" aria-label={t("treeAria", "模型树")} data-testid="model-tree">
    {#if view === "map"}
        <div class="ddd-tsec">
            <div class="ddd-thead">
                <span>{t("sectionContexts", "限界上下文")}</span><span class="ddd-tcount">{model.contexts.length}</span>
            </div>
            {#each model.contexts as context, index (context.id)}
                <div class="ddd-trow" class:on={isSel(mapSel, "context", context.id)} data-testid="tree-context" data-id={context.id}>
                    <button class="ddd-tmain" type="button" onclick={() => onSelect({ kind: "context", id: context.id })}>
                        <span
                            class="ddd-tdot"
                            style:background={(TYPE_STYLE[context.type] ?? TYPE_STYLE.GENERIC).stroke}
                        ></span>
                        <span class="ddd-tlabel">
                            <span class="ddd-tname" title={text(context.name, t("unnamed", "未命名"))}>
                                {text(context.name, t("unnamed", "未命名"))}
                            </span>
                            {#if (context.code ?? "").trim() !== ""}
                                <span class="ddd-tsub">{(context.code ?? "").trim()}</span>
                            {/if}
                        </span>
                    </button>
                    <span class="ddd-tacts">
                        <button
                            class="ddd-tic"
                            type="button"
                            disabled={index === 0}
                            title={t("moveUp", "上移")}
                            aria-label={t("moveUp", "上移")}
                            onclick={() => onMove("contexts", context.id, -1)}
                        >↑</button>
                        <button
                            class="ddd-tic"
                            type="button"
                            disabled={index === model.contexts.length - 1}
                            title={t("moveDown", "下移")}
                            aria-label={t("moveDown", "下移")}
                            onclick={() => onMove("contexts", context.id, 1)}
                        >↓</button>
                    </span>
                </div>
            {/each}
            <button class="ddd-tadd" type="button" data-testid="add-context" onclick={onAddContext}>
                {t("addContext", "＋ 新建上下文")}
            </button>
        </div>

        <div class="ddd-tsec">
            <div class="ddd-thead">
                <span>{t("sectionRelationships", "映射关系")}</span><span class="ddd-tcount">{model.relationships.length}</span>
            </div>
            {#each model.relationships as relationship, index (relationship.id)}
                <div
                    class="ddd-trow is-rel"
                    class:on={isSel(mapSel, "relationship", relationship.id)}
                    data-testid="tree-relationship"
                    data-id={relationship.id}
                >
                    <button
                        class="ddd-tmain"
                        type="button"
                        onclick={() => onSelect({ kind: "relationship", id: relationship.id })}
                    >
                        <span class="ddd-tlabel">
                            <span class="ddd-tname">
                                {ctxName(relationship.fromContextId)}
                                <span class="ddd-arrow">{relationArrow(relationship.pattern)}</span>
                                {ctxName(relationship.toContextId)}
                            </span>
                            <span class="ddd-tsub">
                                {labels.patternLabel(relationship.pattern) || labels.patternLabel("CUSTOMER_SUPPLIER")}
                            </span>
                        </span>
                    </button>
                    <span class="ddd-tacts">
                        <button
                            class="ddd-tic"
                            type="button"
                            disabled={index === 0}
                            title={t("moveUp", "上移")}
                            aria-label={t("moveUp", "上移")}
                            onclick={() => onMove("relationships", relationship.id, -1)}
                        >↑</button>
                        <button
                            class="ddd-tic"
                            type="button"
                            disabled={index === model.relationships.length - 1}
                            title={t("moveDown", "下移")}
                            aria-label={t("moveDown", "下移")}
                            onclick={() => onMove("relationships", relationship.id, 1)}
                        >↓</button>
                    </span>
                </div>
            {/each}
            <button
                class="ddd-tadd"
                type="button"
                data-testid="add-relationship"
                disabled={model.contexts.length < 2}
                title={model.contexts.length < 2 ? t("addRelationshipDisabledHint", "至少需要 2 个上下文") : undefined}
                onclick={onAddRelationship}
            >{t("addRelationship", "＋ 新建关系")}</button>
        </div>
    {:else if !currentContext}
        <div class="ddd-tempty">{t("noContextsTreeHint", "还没有限界上下文。请切到「上下文映射」视图新建上下文。")}</div>
    {:else}
        <div class="ddd-tctxsel">
            <label for="ddd-domain-ctx-select">{t("currentContext", "当前上下文")}</label>
            <select
                id="ddd-domain-ctx-select"
                data-testid="domain-context-select"
                value={currentContext.id}
                onchange={(event) => onContextChange(event.currentTarget.value)}
            >
                {#each model.contexts as context (context.id)}
                    <option value={context.id}>{ctxOptionLabel(context)}</option>
                {/each}
            </select>
        </div>

        <div class="ddd-tsec">
            <div class="ddd-thead"><span>{t("sectionAggregates", "聚合")}</span><span class="ddd-tcount">{aggregates.length}</span></div>
            {#each aggregates as aggregate, aggIndex (aggregate.id)}
                <div class="ddd-tgroup" data-testid="tree-aggregate-group" data-id={aggregate.id}>
                    <div class="ddd-trow is-lv0" class:on={isSel(domainSel, "aggregate", aggregate.id)}>
                        <button
                            class="ddd-tmain"
                            type="button"
                            data-testid="tree-aggregate"
                            data-id={aggregate.id}
                            onclick={() => onSelect({ kind: "aggregate", id: aggregate.id })}
                        >
                            <span class="ddd-tdiamond" aria-hidden="true">◆</span>
                            <span class="ddd-tlabel">
                                <span class="ddd-tname" title={text(aggregate.name, t("unnamedAggregate", "未命名聚合"))}>
                                    {text(aggregate.name, t("unnamedAggregate", "未命名聚合"))}
                                </span>
                            </span>
                        </button>
                        <span class="ddd-tacts">
                            <button
                                class="ddd-tic"
                                type="button"
                                disabled={aggIndex === 0}
                                title={t("moveUp", "上移")}
                                aria-label={t("moveUp", "上移")}
                                onclick={() => onMove("aggregates", aggregate.id, -1)}
                            >↑</button>
                            <button
                                class="ddd-tic"
                                type="button"
                                disabled={aggIndex === aggregates.length - 1}
                                title={t("moveDown", "下移")}
                                aria-label={t("moveDown", "下移")}
                                onclick={() => onMove("aggregates", aggregate.id, 1)}
                            >↓</button>
                            <button
                                class="ddd-tic"
                                type="button"
                                title={t("duplicateAggregate", "复制聚合")}
                                aria-label={t("duplicateAggregate", "复制聚合")}
                                onclick={() => onDuplicate("aggregate", aggregate.id)}
                            >⧉</button>
                            <button
                                class="ddd-tic is-danger"
                                type="button"
                                title={t("deleteItem", "删除")}
                                aria-label={t("deleteItem", "删除")}
                                onclick={() => onRequestDelete({ kind: "aggregate", id: aggregate.id })}
                            >✕</button>
                        </span>
                    </div>

                    <div class="ddd-tsubhead">
                        <span>{t("subEntities", "实体")}</span>
                        <button
                            class="ddd-tic add"
                            type="button"
                            title={t("addEntity", "添加实体")}
                            aria-label={t("addEntity", "添加实体")}
                            onclick={() => onAddMember(aggregate.id, "entity")}
                        >＋</button>
                    </div>
                    {#each aggregate.entities as entity, index (entity.id)}
                        {@render memberRow(entity, "entity", "entities", index, aggregate.entities.length, aggregate.id, "tree-entity")}
                    {/each}

                    <div class="ddd-tsubhead">
                        <span>{t("subValueObjects", "值对象")}</span>
                        <button
                            class="ddd-tic add"
                            type="button"
                            title={t("addValueObject", "添加值对象")}
                            aria-label={t("addValueObject", "添加值对象")}
                            onclick={() => onAddMember(aggregate.id, "vo")}
                        >＋</button>
                    </div>
                    {#each aggregate.valueObjects as valueObject, index (valueObject.id)}
                        {@render memberRow(valueObject, "vo", "vos", index, aggregate.valueObjects.length, aggregate.id, "tree-vo")}
                    {/each}

                    <div class="ddd-tsubhead">
                        <span>{t("subEvents", "领域事件")}</span>
                        <button
                            class="ddd-tic add"
                            type="button"
                            title={t("addDomainEvent", "添加领域事件")}
                            aria-label={t("addDomainEvent", "添加领域事件")}
                            onclick={() => onAddMember(aggregate.id, "event")}
                        >＋</button>
                    </div>
                    {#each aggregate.events as event, index (event.id)}
                        {@render memberRow(event, "event", "events", index, aggregate.events.length, aggregate.id, "tree-event")}
                    {/each}

                    <div class="ddd-tsubhead">
                        <span>{t("subRepository", "仓储")}</span>
                        {#if !aggregate.repository}
                            <button
                                class="ddd-tic add"
                                type="button"
                                title={t("addRepository", "添加仓储")}
                                aria-label={t("addRepository", "添加仓储")}
                                onclick={() => onAddRepository(aggregate.id)}
                            >＋</button>
                        {/if}
                    </div>
                    {#if aggregate.repository}
                        <div
                            class="ddd-trow is-member"
                            class:on={isSel(domainSel, "repo", "repo", aggregate.id)}
                            data-testid="tree-repo"
                            data-id="repo"
                            data-agg={aggregate.id}
                        >
                            <button
                                class="ddd-tmain"
                                type="button"
                                onclick={() => onSelect({ kind: "repo", id: "repo", agg: aggregate.id })}
                            >
                                <span class="ddd-tpill repo">{t("subRepository", "仓储")}</span>
                                <span class="ddd-tlabel">
                                    <span class="ddd-tname" title={text(aggregate.repository.name, t("unnamedRepository", "未命名仓储"))}>
                                        {text(aggregate.repository.name, t("unnamedRepository", "未命名仓储"))}
                                    </span>
                                </span>
                            </button>
                        </div>
                    {/if}
                </div>
            {/each}
            <button class="ddd-tadd" type="button" data-testid="add-aggregate" onclick={onAddAggregate}>
                {t("addAggregate", "＋ 新建聚合")}
            </button>
        </div>

        <div class="ddd-tsec">
            <div class="ddd-thead"><span>{t("sectionReferences", "聚合间引用")}</span><span class="ddd-tcount">{references.length}</span></div>
            {#each references as reference, index (reference.id)}
                <div
                    class="ddd-trow is-rel"
                    class:on={isSel(domainSel, "reference", reference.id)}
                    data-testid="tree-reference"
                    data-id={reference.id}
                >
                    <button class="ddd-tmain" type="button" onclick={() => onSelect({ kind: "reference", id: reference.id })}>
                        <span class="ddd-tlabel">
                            <span class="ddd-tname">
                                {aggName(reference.fromAggregateId)}
                                <span class="ddd-arrow">→</span>
                                {aggName(reference.toAggregateId)}
                            </span>
                            <span class="ddd-tsub">{text(reference.label, t("edgeReferenceEmpty", "引用"))}</span>
                        </span>
                    </button>
                    <span class="ddd-tacts">
                        <button
                            class="ddd-tic"
                            type="button"
                            disabled={index === 0}
                            title={t("moveUp", "上移")}
                            aria-label={t("moveUp", "上移")}
                            onclick={() => onMove("references", reference.id, -1)}
                        >↑</button>
                        <button
                            class="ddd-tic"
                            type="button"
                            disabled={index === references.length - 1}
                            title={t("moveDown", "下移")}
                            aria-label={t("moveDown", "下移")}
                            onclick={() => onMove("references", reference.id, 1)}
                        >↓</button>
                    </span>
                </div>
            {/each}
            <button
                class="ddd-tadd"
                type="button"
                data-testid="add-reference"
                disabled={aggregates.length < 2}
                title={aggregates.length < 2 ? t("addReferenceDisabledHint", "至少需要 2 个聚合") : undefined}
                onclick={onAddReference}
            >{t("addReference", "＋ 新建引用")}</button>
        </div>

        <div class="ddd-tsec">
            <div class="ddd-thead"><span>{t("sectionServices", "领域服务")}</span><span class="ddd-tcount">{services.length}</span></div>
            {#each services as service, index (service.id)}
                <div
                    class="ddd-trow"
                    class:on={isSel(domainSel, "service", service.id)}
                    data-testid="tree-service"
                    data-id={service.id}
                >
                    <button class="ddd-tmain" type="button" onclick={() => onSelect({ kind: "service", id: service.id })}>
                        <span class="ddd-tservice" aria-hidden="true"></span>
                        <span class="ddd-tlabel">
                            <span class="ddd-tname" title={text(service.name, t("unnamedService", "未命名服务"))}>
                                {text(service.name, t("unnamedService", "未命名服务"))}
                            </span>
                        </span>
                    </button>
                    <span class="ddd-tacts">
                        <button
                            class="ddd-tic"
                            type="button"
                            disabled={index === 0}
                            title={t("moveUp", "上移")}
                            aria-label={t("moveUp", "上移")}
                            onclick={() => onMove("services", service.id, -1)}
                        >↑</button>
                        <button
                            class="ddd-tic"
                            type="button"
                            disabled={index === services.length - 1}
                            title={t("moveDown", "下移")}
                            aria-label={t("moveDown", "下移")}
                            onclick={() => onMove("services", service.id, 1)}
                        >↓</button>
                    </span>
                </div>
            {/each}
            <button class="ddd-tadd" type="button" data-testid="add-service" onclick={onAddService}>
                {t("addService", "＋ 新建领域服务")}
            </button>
        </div>
    {/if}
</aside>
