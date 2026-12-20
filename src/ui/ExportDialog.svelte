<script lang="ts">
    import { isEnglish, noun, t, tf } from "@/i18n";
    import type { ExportPage, ProjectExportResult } from "@/model/drawio/projectExport";

    let {
        result,
        busy,
        error,
        onClose,
        onCopy,
        onExport
    }: {
        result: ProjectExportResult;
        busy: boolean;
        error: string;
        onClose: () => void;
        onCopy: () => void;
        onExport: () => void;
    } = $props();

    const english = isEnglish();

    let dialogEl: HTMLDivElement | undefined = $state();
    $effect(() => {
        dialogEl?.focus();
    });

    function onMaskClick(event: MouseEvent): void {
        if (event.target === event.currentTarget) {
            onClose();
        }
    }

    /** Counts line for one export page: class page = 0.6.0 wording (notes suffix when > 0); use case page = §20.9 counts. */
    function pageCountsText(page: ExportPage): string {
        if (page.kind === "useCase") {
            return tf("exportUcCounts", {
                actors: page.counts.actors,
                useCases: page.counts.useCases,
                boundaries: page.counts.boundaries,
                relations: page.counts.relations
            });
        }
        const counts = page.counts;
        const base = tf("exportCounts", {
            packages: counts.packages,
            classes: counts.classes,
            interfaces: counts.interfaces,
            attributes: counts.attributes,
            methods: counts.methods,
            relations: counts.relations,
            packagesNoun: noun("exportNounPackage", counts.packages),
            classesNoun: noun("exportNounClass", counts.classes),
            interfacesNoun: noun("exportNounInterface", counts.interfaces),
            attributesNoun: noun("exportNounAttribute", counts.attributes),
            methodsNoun: noun("exportNounMethod", counts.methods),
            relationsNoun: noun("exportNounRelation", counts.relations)
        });
        if (counts.notes > 0) {
            return `${base} ${tf("exportCountsNotes", { n: counts.notes, notesNoun: noun("exportNounNote", counts.notes) })}`;
        }
        return base;
    }

    /** Single page → "W × H"; multiple pages → "类图 W × H；用例图 W × H" (spec §20.8.4). */
    const dimsText = $derived(
        result.pages.length > 1
            ? result.pages.map((page) => `${page.name} ${page.width} × ${page.height}`).join(english ? "; " : "；")
            : `${result.width} × ${result.height}`
    );

    /** Single class page keeps the 0.6.0 hint verbatim; multi-page / use-case-only use the v1.10 texts. */
    const hintKey = $derived(
        result.pages.length === 1 && result.pages[0].kind === "class"
            ? "exportHint"
            : result.pages[0].kind === "class"
              ? "exportHintBoth"
              : "exportHintUseCaseOnly"
    );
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
            <div class="uml-export-sum-title">{result.pages.length > 1 ? t("exportSummaryTitleMulti") : t("exportSummaryTitle")}</div>
            {#each result.pages as page, i (page.kind)}
                <div class="uml-export-row" data-testid="export-page-row" data-page-kind={page.kind}>
                    <span class="uml-export-num">{i + 1}</span>
                    <div class="uml-export-rowtext">
                        <b>{page.name}</b>
                        <span data-testid={i === 0 ? "export-counts" : `export-counts-${page.kind}`}>
                            {pageCountsText(page)}
                        </span>
                    </div>
                </div>
            {/each}
            <dl class="uml-export-kv">
                <dt>{t("exportFileName")}</dt>
                <dd data-testid="export-file-name">{result.fileName}</dd>
                <dt>{t("exportPageSize")}</dt>
                <dd data-testid="export-page-size">{dimsText}</dd>
                <dt>{t("exportSaveMode")}</dt>
                <dd>{t("exportSaveModeValue")}</dd>
                <dt>{t("exportOpenWith")}</dt>
                <dd>{t("exportOpenWithValue")}</dd>
            </dl>
            {#if error}
                <div class="uml-export-err" role="alert" data-testid="export-error">{error}</div>
            {/if}
            <div class="uml-export-hint">{t(hintKey)}</div>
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
