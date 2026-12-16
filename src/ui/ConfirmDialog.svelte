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

<div class="ddd-mask" role="presentation" onclick={onMaskClick}>
    <div class="ddd-modal is-small" role="dialog" aria-modal="true" aria-labelledby="ddd-confirm-title" data-testid="confirm-dialog">
        <div class="ddd-pmhead">
            <h4 id="ddd-confirm-title">{title}</h4>
        </div>
        <div class="ddd-pmbody">
            {#each lines as line, index (index)}
                <p data-testid="confirm-line">{line}</p>
            {/each}
        </div>
        <div class="ddd-pmfoot">
            <button class="ddd-btn" type="button" data-testid="confirm-cancel" bind:this={cancelEl} onclick={onCancel}>
                {cancelLabel ?? t("confirmCancel", "取消")}
            </button>
            <button class="ddd-btn danger-solid" type="button" data-testid="confirm-ok" onclick={onConfirm}>
                {confirmLabel ?? t("confirmDelete", "删除")}
            </button>
        </div>
    </div>
</div>
