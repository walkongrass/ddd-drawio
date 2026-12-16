<script lang="ts">
    import { t, tf } from "@/i18n";
    import { sanitizeFileName } from "@/model/drawio/export";
    import type { DrawioLabels } from "@/model/drawio/labels";
    import type { Model } from "@/model/ddd/types";
    import { summarizeExport } from "@/ui/exportFlow";

    let {
        model,
        labels,
        includeLegend,
        busy,
        error,
        canCopyXml,
        onToggleLegend,
        onExport,
        onCopyXml,
        onClose
    }: {
        model: Model;
        labels: DrawioLabels;
        includeLegend: boolean;
        busy: boolean;
        error: string;
        canCopyXml: boolean;
        onToggleLegend: (checked: boolean) => void;
        onExport: () => void;
        onCopyXml: () => void;
        onClose: () => void;
    } = $props();

    let dialogEl: HTMLDivElement | undefined = $state();

    const summary = $derived(summarizeExport(model));
    const fileName = $derived(sanitizeFileName(model.name, labels));

    const rows = $derived.by(() => {
        const list: { id: string; title: string; desc: string }[] = [];
        for (const page of summary.pages) {
            if (page === "context-map") {
                list.push({
                    id: page,
                    title: labels.pageContextMap,
                    desc: tf("exportPageMapDesc", {
                        contexts: summary.contextCount,
                        relationships: summary.relationshipCount
                    })
                });
            } else {
                list.push({
                    id: page,
                    title: labels.pageDomainModel,
                    desc: tf("exportPageDomainDesc", {
                        contexts: summary.domainContextCount,
                        aggregates: summary.aggregateCount,
                        services: summary.serviceCount,
                        references: summary.referenceCount
                    })
                });
            }
        }
        return list;
    });

    // Move focus into the dialog when it opens so Esc / Tab act inside it.
    $effect(() => {
        dialogEl?.focus();
    });

    function close(): void {
        if (!busy) {
            onClose();
        }
    }

    function onMaskClick(event: MouseEvent): void {
        if (event.target === event.currentTarget) {
            close();
        }
    }
</script>

<div class="ddd-mask" role="presentation" onclick={onMaskClick}>
    <div
        class="ddd-modal ddd-export-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ddd-export-title"
        tabindex="-1"
        bind:this={dialogEl}
        data-testid="export-dialog"
    >
        <div class="ddd-pmhead">
            <h4 id="ddd-export-title">{t("exportDialogTitle", "导出 .drawio")}</h4>
            <button
                class="ddd-pmx"
                type="button"
                title={t("lpClose", "关闭")}
                aria-label={t("lpClose", "关闭")}
                disabled={busy}
                data-testid="export-close"
                onclick={close}
            >✕</button>
        </div>
        <div class="ddd-pmbody">
            <div class="ddd-export-summary" data-testid="export-summary">
                <div class="ddd-export-summary-title">
                    {tf("exportPagesCount", { n: summary.pages.length })}
                </div>
                {#each rows as row, index (row.id)}
                    <div class="ddd-export-row" data-testid={`export-page-${row.id}`}>
                        <span class="ddd-export-num" aria-hidden="true">{index + 1}</span>
                        <div class="ddd-export-rowtext">
                            <b>{row.title}</b>
                            <span>{row.desc}</span>
                        </div>
                    </div>
                {/each}
                {#if !summary.hasDomain}
                    <div class="ddd-export-note" data-testid="export-domain-empty-note">
                        {labels.dialogDomainEmptyOnePage}
                    </div>
                {/if}
            </div>

            <label class="ddd-chk ddd-export-legend">
                <input
                    type="checkbox"
                    data-testid="export-legend"
                    checked={includeLegend}
                    onchange={(event) => onToggleLegend(event.currentTarget.checked)}
                />
                {labels.dialogIncludeLegend}
                <span class="ddd-fhint ddd-inline-hint">{t("exportLegendHint", "（两页底部均附）")}</span>
            </label>

            <div class="ddd-export-info">
                <div>
                    <span>{t("exportFileName", "文件名")}</span>
                    <b data-testid="export-filename">{fileName}</b>
                </div>
                <div>
                    <span>{t("exportSaveMethod", "保存方式")}</span>
                    <b>{t("exportSaveMethodValue", "系统「另存为」对话框")}</b>
                    <span class="ddd-fhint ddd-inline-hint">{t("exportSaveMethodHint", "（预填文件名，目录由你选）")}</span>
                </div>
            </div>

            <div class="ddd-export-hint">
                {t("exportPersistentHint", "每次导出都按当前模型全量重新生成；在 draw.io 中的手工调整不会回写；是否覆盖由「另存为」对话框确认。")}
            </div>

            {#if error !== ""}
                <div class="ddd-export-error" role="alert" data-testid="export-error">
                    <b>{t("exportFailedTitle", "导出失败：")}</b>
                    <span>{error}</span>
                </div>
            {/if}
        </div>
        <div class="ddd-pmfoot">
            <button class="ddd-btn" type="button" data-testid="export-cancel" disabled={busy} onclick={close}>
                {t("confirmCancel", "取消")}
            </button>
            {#if error !== ""}
                <button
                    class="ddd-btn"
                    type="button"
                    data-testid="export-copy-xml"
                    disabled={busy || !canCopyXml}
                    onclick={onCopyXml}
                >{t("exportCopyXml", "复制 XML")}</button>
                <button
                    class="ddd-btn primary"
                    type="button"
                    data-testid="export-retry"
                    disabled={busy}
                    onclick={onExport}
                >{t("exportRetry", "重试")}</button>
            {:else}
                <button
                    class="ddd-btn primary"
                    type="button"
                    data-testid="export-run"
                    disabled={busy}
                    aria-busy={busy ? "true" : undefined}
                    onclick={onExport}
                >{busy ? t("exporting", "导出中…") : t("exportRun", "导出")}</button>
            {/if}
        </div>
    </div>
</div>
