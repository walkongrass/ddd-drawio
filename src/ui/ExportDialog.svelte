<script lang="ts">
    import { noun, t, tf } from "@/i18n";
    import type { ClassExportResult } from "@/model/drawio/classExport";

    let {
        result,
        busy,
        error,
        onClose,
        onCopy,
        onExport
    }: {
        result: ClassExportResult;
        busy: boolean;
        error: string;
        onClose: () => void;
        onCopy: () => void;
        onExport: () => void;
    } = $props();

    let dialogEl: HTMLDivElement | undefined = $state();
    $effect(() => {
        dialogEl?.focus();
    });

    function onMaskClick(event: MouseEvent): void {
        if (event.target === event.currentTarget) {
            onClose();
        }
    }
</script>

<div class="uml-mask" role="presentation" data-testid="uml-overlay" onclick={onMaskClick}>
    <div
        class="uml-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="uml-export-title"
        tabindex="-1"
        bind:this={dialogEl}
        data-testid="export-dialog"
    >
        <div class="uml-pmhead">
            <h4 id="uml-export-title">{t("exportTitle")}</h4>
            <button class="uml-x-btn" type="button" aria-label={t("closeAria")} data-testid="export-close" onclick={onClose}>✕</button>
        </div>
        <div class="uml-pmbody">
            <div class="uml-export-sum-title">{t("exportSummaryTitle")}</div>
            <div class="uml-export-row">
                <span class="uml-export-num">1</span>
                <div class="uml-export-rowtext">
                    <b>{t("exportPageName")}</b>
                    <span data-testid="export-counts">
                        {tf("exportCounts", {
                            packages: result.counts.packages,
                            classes: result.counts.classes,
                            interfaces: result.counts.interfaces,
                            attributes: result.counts.attributes,
                            methods: result.counts.methods,
                            relations: result.counts.relations,
                            packagesNoun: noun("exportNounPackage", result.counts.packages),
                            classesNoun: noun("exportNounClass", result.counts.classes),
                            interfacesNoun: noun("exportNounInterface", result.counts.interfaces),
                            attributesNoun: noun("exportNounAttribute", result.counts.attributes),
                            methodsNoun: noun("exportNounMethod", result.counts.methods),
                            relationsNoun: noun("exportNounRelation", result.counts.relations)
                        })}
                    </span>
                </div>
            </div>
            <dl class="uml-export-kv">
                <dt>{t("exportFileName")}</dt>
                <dd data-testid="export-file-name">{result.fileName}</dd>
                <dt>{t("exportPageSize")}</dt>
                <dd data-testid="export-page-size">{result.width} × {result.height}</dd>
                <dt>{t("exportSaveMode")}</dt>
                <dd>{t("exportSaveModeValue")}</dd>
                <dt>{t("exportOpenWith")}</dt>
                <dd>{t("exportOpenWithValue")}</dd>
            </dl>
            {#if error}
                <div class="uml-export-err" role="alert" data-testid="export-error">{error}</div>
            {/if}
            <div class="uml-export-hint">{t("exportHint")}</div>
        </div>
        <div class="uml-pmfoot">
            <button class="uml-btn" type="button" data-testid="export-cancel" disabled={busy} onclick={onClose}>{t("exportCancel")}</button>
            <button class="uml-btn" type="button" data-testid="export-copy" disabled={busy} onclick={onCopy}>{t("exportCopyXml")}</button>
            <button class="uml-btn primary" type="button" data-testid="export-confirm" disabled={busy} onclick={onExport}>
                {error ? t("exportRetry") : t("exportDo")}
            </button>
        </div>
    </div>
</div>
