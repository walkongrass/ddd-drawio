<script lang="ts">
    import { t, tf } from "@/i18n";
    import type { PluginUpdateState } from "@/model/pluginUpdate";

    let {
        state,
        onUpdate
    }: {
        state: PluginUpdateState;
        onUpdate: () => void;
    } = $props();

    // Desktop only (spec v1.13 §22.4.5): idle / checking / no update / offline /
    // disallowUpdate render nothing and reserve no space.
    const visible = $derived(
        state.phase === "available" || state.phase === "updating" || state.phase === "failed"
    );
    const busy = $derived(state.phase === "updating");

    const label = $derived(
        state.phase === "available"
            ? tf("updateTo", { version: state.latestVersion })
            : state.phase === "updating"
              ? t("updateInProgress", "正在更新…")
              : state.phase === "failed"
                ? t("updateRetry", "重试更新")
                : ""
    );

    const ariaLabel = $derived(
        state.phase === "failed" ? tf("updateRetryAria", { version: state.latestVersion }) : undefined
    );

    const title = $derived(
        state.phase === "available"
            ? tf("updateHint", { version: state.latestVersion })
            : state.phase === "updating"
              ? t("updateInProgress", "正在更新…")
              : state.phase === "failed"
                ? tf("updateRetryAria", { version: state.latestVersion })
                : undefined
    );
</script>

{#if visible}
    <button
        class="update-pill"
        class:is-failed={state.phase === "failed"}
        data-testid="update-pill"
        data-state={state.phase}
        type="button"
        aria-label={ariaLabel}
        aria-busy={state.phase === "updating" ? "true" : undefined}
        title={title}
        disabled={busy}
        onclick={() => {
            if (!busy) {
                onUpdate();
            }
        }}
    >
        {#if state.phase === "updating"}
            <span class="update-spinner" aria-hidden="true"></span>
            <span>{t("updateInProgress", "正在更新…")}</span>
        {:else if state.phase === "failed"}
            <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
                <path
                    d="M13 8a5 5 0 1 1-1.46-3.54M13 3.2v2.6h-2.6"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.4"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                />
            </svg>
            <span>{t("updateRetry", "重试更新")}</span>
        {:else if state.phase === "available"}
            <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
                <circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" stroke-width="1.4" />
                <path
                    d="M8 11.2V4.9m0 0L5.6 7.3M8 4.9l2.4 2.4"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.4"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                />
            </svg>
            <span>{label}</span>
        {/if}
    </button>
{/if}

<style>
    .update-pill {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 4px;
        box-sizing: border-box;
        flex: none;
        height: 28px;
        padding: 0 10px 0 8px;
        border: 1px solid color-mix(in srgb, var(--uml-accent, #2563eb) 55%, var(--b3-border-color, #d7dae0));
        border-radius: 4px;
        background: color-mix(in srgb, var(--uml-accent, #2563eb) 10%, var(--b3-theme-background, #fff));
        color: color-mix(in srgb, var(--uml-accent, #2563eb) 60%, var(--b3-theme-on-background, #1f2328));
        font: inherit;
        font-size: 12px;
        font-weight: 600;
        line-height: 18px;
        white-space: nowrap;
        cursor: pointer;
    }

    .update-pill svg {
        width: 14px;
        height: 14px;
        flex: none;
        display: block;
    }

    .update-pill:hover {
        background: color-mix(in srgb, var(--uml-accent, #2563eb) 18%, var(--b3-theme-background, #fff));
        border-color: var(--uml-accent, #2563eb);
    }

    .update-pill:active {
        background: color-mix(in srgb, var(--uml-accent, #2563eb) 26%, var(--b3-theme-background, #fff));
    }

    .update-pill:focus-visible {
        outline: 2px solid var(--uml-accent, #2563eb);
        outline-offset: 1px;
    }

    .update-pill:disabled {
        cursor: default;
        opacity: 0.8;
    }

    .update-pill.is-failed {
        color: #92400e;
        border-color: color-mix(in srgb, #d97706 55%, var(--b3-border-color, #d7dae0));
        background: color-mix(in srgb, #d97706 12%, var(--b3-theme-background, #fff));
    }

    .update-pill.is-failed:hover {
        background: color-mix(in srgb, #d97706 20%, var(--b3-theme-background, #fff));
        border-color: #d97706;
    }

    :global([data-theme-mode="dark"]) .update-pill.is-failed {
        color: #fcd34d;
    }

    .update-spinner {
        width: 12px;
        height: 12px;
        flex: none;
        box-sizing: border-box;
        border: 2px solid currentColor;
        border-right-color: transparent;
        border-radius: 50%;
        animation: update-spin 0.8s linear infinite;
    }

    @keyframes update-spin {
        to {
            transform: rotate(360deg);
        }
    }

    @media (prefers-reduced-motion: reduce) {
        .update-spinner {
            animation: none;
        }
    }
</style>
