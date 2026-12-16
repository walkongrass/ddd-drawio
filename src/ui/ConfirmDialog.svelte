<script lang="ts">
    import { t } from "@/i18n";

    let {
        title,
        lines,
        confirmLabel,
        cancelLabel,
        onConfirm,
        onCancel
    }: {
        title: string;
        lines: string[];
        confirmLabel?: string;
        cancelLabel?: string;
        onConfirm: () => void;
        onCancel: () => void;
    } = $props();

    let cancelEl: HTMLButtonElement | undefined = $state();

    // Destructive dialogs focus the safe choice first (Enter must not delete by accident).
    $effect(() => {
        cancelEl?.focus();
    });

    function onMaskClick(event: MouseEvent): void {
        if (event.target === event.currentTarget) {
            onCancel();
        }
    }
</script>

<div class="uml-mask" role="presentation" data-testid="uml-overlay" onclick={onMaskClick}>
    <div class="uml-modal is-small" role="dialog" aria-modal="true" aria-labelledby="uml-confirm-title" data-testid="confirm-dialog">
        <div class="uml-pmhead">
            <h4 id="uml-confirm-title">{title}</h4>
        </div>
        <div class="uml-pmbody">
            {#each lines as line, index (index)}
                <p data-testid="confirm-line">{line}</p>
            {/each}
        </div>
        <div class="uml-pmfoot">
            <button class="uml-btn" type="button" data-testid="confirm-cancel" bind:this={cancelEl} onclick={onCancel}>
                {cancelLabel ?? t("confirmCancel")}
            </button>
            <button class="uml-btn danger-solid" type="button" data-testid="confirm-ok" onclick={onConfirm}>
                {confirmLabel ?? t("confirmDelete")}
            </button>
        </div>
    </div>
</div>
