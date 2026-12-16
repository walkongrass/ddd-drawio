<script lang="ts">
    import { t, tf } from "@/i18n";
    import { findAggregate, findRelationship, findService } from "@/model/ddd/operations";
    import { LIMITS, type Model, type RelationPattern } from "@/model/ddd/types";
    import type { DrawioLabels } from "@/model/drawio/labels";
    import { PATTERN_ORDER, patternStyle } from "@/model/drawio/styles";
    import { serviceAnchorId, type LinkPopoverState } from "@/ui/linkDrag";

    let {
        popover,
        model,
        labels,
        canvasWidth,
        canvasHeight,
        onPattern,
        onSwap,
        onLabel,
        onUndo,
        onDone
    }: {
        popover: LinkPopoverState;
        model: Model;
        labels: DrawioLabels;
        canvasWidth: number;
        canvasHeight: number;
        onPattern: (pattern: RelationPattern) => void;
        onSwap: () => void;
        onLabel: (value: string) => void;
        onUndo: () => void;
        onDone: () => void;
    } = $props();

    let popW = $state(272);
    let popH = $state(220);

    const relationship = $derived(
        popover.kind === "relationship" ? (findRelationship(model, popover.id) ?? null) : null
    );
    const reference = $derived(
        popover.kind === "reference"
            ? (model.aggregateReferences.find((item) => item.id === popover.id) ?? null)
            : null
    );
    const service = $derived(popover.kind === "use" ? (findService(model, popover.id) ?? null) : null);

    const left = $derived(
        Math.min(Math.max(8, popover.x - popW / 2), Math.max(8, canvasWidth - popW - 8))
    );
    const top = $derived.by(() => {
        let value = popover.y + 14;
        if (value + popH > canvasHeight - 8) {
            value = Math.max(8, popover.y - popH - 14);
        }
        return value;
    });

    function display(name: string | undefined, fallback: string): string {
        return (name ?? "").trim() || fallback;
    }

    // ---- Relationship view data ----
    const relFrom = $derived(relationship ? findContextRawName(model, relationship.fromContextId) : "");
    const relTo = $derived(relationship ? findContextRawName(model, relationship.toContextId) : "");
    const relDirected = $derived(relationship ? patternStyle(relationship.pattern).directed : true);

    // ---- Reference view data ----
    const refFrom = $derived(reference ? display(findAggregate(model, reference.fromAggregateId)?.name, t("lpAggregateFallback", "聚合")) : "");
    const refTo = $derived(reference ? display(findAggregate(model, reference.toAggregateId)?.name, t("lpAggregateFallback", "聚合")) : "");

    // ---- Use view data ----
    const useServiceName = $derived(
        service ? display(service.name, t("lpServiceFallback", "领域服务")) : ""
    );
    const useAggregateName = $derived(
        service && popover.aggId
            ? display(findAggregate(model, popover.aggId)?.name, t("lpAggregateFallback", "聚合"))
            : ""
    );
    const useAnchor = $derived.by(() => {
        if (!service) {
            return null;
        }
        const anchorId = serviceAnchorId(model, service);
        const anchored = anchorId !== null && anchorId === popover.aggId;
        const anchorName = anchorId === null ? "" : display(findAggregate(model, anchorId)?.name, t("lpAggregateFallback", "聚合"));
        return { anchored, anchorName };
    });

    function findContextRawName(model: Model, id: string): string {
        return display(model.contexts.find((context) => context.id === id)?.name, t("unnamedContext", "未命名上下文"));
    }
</script>

{#if relationship}
    <div
        class="ddd-linkpop"
        role="dialog"
        aria-label={t("lpAria", "连线快捷设置")}
        data-testid="link-popover"
        data-kind="relationship"
        bind:clientWidth={popW}
        bind:clientHeight={popH}
        style:left="{left}px"
        style:top="{top}px"
    >
        <div class="ddd-lp-head">
            <b>{t("lpTitleRelationship", "新建映射关系")}</b>
            <button class="ddd-pmx" type="button" title={t("lpClose", "关闭")} aria-label={t("lpClose", "关闭")} onclick={onDone}>✕</button>
        </div>
        <div class="ddd-lp-dir">
            <span>{relFrom}</span>
            <span class="ddd-arrow">{relDirected ? "→" : "↔"}</span>
            <span>{relTo}</span>
            <button class="ddd-btn sm" type="button" title={t("lpSwapTitle", "互换两端")} onclick={onSwap}>{t("lpSwap", "⇄ 互换")}</button>
        </div>
        <div class="ddd-lp-hint">
            {relDirected
                ? t("lpHintRelationshipDir", "拖出 = 下游（消费方），拖入 = 上游（供应方）；箭头指向被依赖的上游")
                : t("lpHintRelationshipSym", "对称关系：两端为平等的参与方（无单向箭头）")}
        </div>
        <div class="ddd-lp-pats">
            {#each PATTERN_ORDER as key}
                <button
                    class="ddd-lp-pat"
                    class:on={relationship.pattern === key}
                    type="button"
                    aria-pressed={relationship.pattern === key}
                    data-pattern={key}
                    onclick={() => onPattern(key)}
                >{labels.patternLabel(key)}</button>
            {/each}
        </div>
        <input
            class="ddd-fin ddd-lp-in"
            type="text"
            maxlength={LIMITS.label}
            placeholder={t("lpLabelPlaceholderRelationship", "连线说明（可选，显示在第二行）")}
            aria-label={t("lpLabelAriaRelationship", "连线说明")}
            value={relationship.label ?? ""}
            oninput={(event) => onLabel(event.currentTarget.value)}
        />
        <div class="ddd-lp-foot">
            <button class="ddd-btn sm danger" type="button" data-testid="link-undo" onclick={onUndo}>{t("lpUndo", "撤销这条连线")}</button>
            <span class="grow"></span>
            <button class="ddd-btn sm primary" type="button" data-testid="link-done" onclick={onDone}>{t("lpDone", "完成")}</button>
        </div>
    </div>
{:else if reference}
    <div
        class="ddd-linkpop"
        role="dialog"
        aria-label={t("lpAria", "连线快捷设置")}
        data-testid="link-popover"
        data-kind="reference"
        bind:clientWidth={popW}
        bind:clientHeight={popH}
        style:left="{left}px"
        style:top="{top}px"
    >
        <div class="ddd-lp-head">
            <b>{t("lpTitleReference", "新建聚合间引用")}</b>
            <button class="ddd-pmx" type="button" title={t("lpClose", "关闭")} aria-label={t("lpClose", "关闭")} onclick={onDone}>✕</button>
        </div>
        <div class="ddd-lp-dir">
            <span>{refFrom}</span>
            <span class="ddd-arrow">→</span>
            <span>{refTo}</span>
            <button class="ddd-btn sm" type="button" title={t("lpSwapTitle", "互换两端")} onclick={onSwap}>{t("lpSwap", "⇄ 互换")}</button>
        </div>
        <div class="ddd-lp-hint">{t("lpHintReference", "拖出 = 引用方，拖入 = 被引用聚合（仅限同一上下文内的聚合）")}</div>
        <input
            class="ddd-fin ddd-lp-in"
            type="text"
            maxlength={LIMITS.label}
            placeholder={t("lpLabelPlaceholderReference", "引用字段 / 说明（可选，如 customerId）")}
            aria-label={t("lpLabelAriaReference", "引用字段或说明")}
            value={reference.label ?? ""}
            oninput={(event) => onLabel(event.currentTarget.value)}
        />
        <div class="ddd-lp-foot">
            <button class="ddd-btn sm danger" type="button" data-testid="link-undo" onclick={onUndo}>{t("lpUndo", "撤销这条连线")}</button>
            <span class="grow"></span>
            <button class="ddd-btn sm primary" type="button" data-testid="link-done" onclick={onDone}>{t("lpDone", "完成")}</button>
        </div>
    </div>
{:else if service && useAnchor}
    <div
        class="ddd-linkpop"
        role="dialog"
        aria-label={t("lpAria", "连线快捷设置")}
        data-testid="link-popover"
        data-kind="use"
        bind:clientWidth={popW}
        bind:clientHeight={popH}
        style:left="{left}px"
        style:top="{top}px"
    >
        <div class="ddd-lp-head">
            <b>{t("lpTitleUse", "已连接：领域服务使用聚合")}</b>
            <button class="ddd-pmx" type="button" title={t("lpClose", "关闭")} aria-label={t("lpClose", "关闭")} onclick={onDone}>✕</button>
        </div>
        <div class="ddd-lp-dir">
            <span>{useServiceName}</span>
            <span class="ddd-arrow">→</span>
            <span>{useAggregateName}</span>
        </div>
        <div class="ddd-lp-hint">
            {useAnchor.anchored
                ? t("lpHintUseAnchor", "已加入该服务的「使用的聚合」，图中会画一条虚线箭头「使用」")
                : tf("lpHintUseNonAnchor", { anchor: useAnchor.anchorName })}
        </div>
        <div class="ddd-lp-foot">
            <button class="ddd-btn sm danger" type="button" data-testid="link-undo" onclick={onUndo}>{t("lpUndo", "撤销这条连线")}</button>
            <span class="grow"></span>
            <button class="ddd-btn sm primary" type="button" data-testid="link-done" onclick={onDone}>{t("lpDone", "完成")}</button>
        </div>
    </div>
{/if}
