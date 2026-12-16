<script lang="ts">
    import { t, tf } from "@/i18n";
    import type { ModelStore } from "@/stores/modelStore";

    let { store }: { store: ModelStore } = $props();
    let state = $derived($store);

    const status = $derived(
        state.saving
            ? t("saving", "保存中…")
            : state.dirty
              ? t("unsaved", "未保存")
              : state.savedAt !== ""
                ? tf("savedAt", { time: formatTime(state.savedAt) })
                : t("notSavedYet", "尚未保存")
    );

    function formatTime(iso: string): string {
        const date = new Date(iso);
        if (Number.isNaN(date.getTime())) {
            return iso;
        }
        const pad = (value: number) => String(value).padStart(2, "0");
        return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
    }

    function onNameInput(event: Event): void {
        const value = (event.currentTarget as HTMLInputElement).value;
        store.update((draft) => {
            draft.name = value;
        });
    }

    function onDescriptionInput(event: Event): void {
        const value = (event.currentTarget as HTMLTextAreaElement).value;
        store.update((draft) => {
            draft.description = value;
        });
    }
</script>

<section class="ddd-scaffold" data-testid="ddd-scaffold">
    <h2 class="ddd-scaffold-title">{t("panelTitle", "DDD 建模")}</h2>
    <p class="ddd-scaffold-hint">{t("scaffoldHint")}</p>

    <label class="ddd-scaffold-field">
        <span>{t("modelName", "模型名称")}</span>
        <input
            class="ddd-scaffold-input"
            data-testid="scaffold-model-name"
            type="text"
            value={state.file.model.name}
            placeholder={t("modelNamePlaceholder")}
            oninput={onNameInput}
        />
    </label>

    <label class="ddd-scaffold-field">
        <span>{t("description", "模型描述")}</span>
        <textarea
            class="ddd-scaffold-input"
            data-testid="scaffold-model-description"
            rows="3"
            value={state.file.model.description ?? ""}
            placeholder={t("descriptionPlaceholder")}
            oninput={onDescriptionInput}
        ></textarea>
    </label>

    <div class="ddd-scaffold-bar">
        <button
            class="ddd-scaffold-button"
            data-testid="scaffold-save-now"
            type="button"
            disabled={state.saving}
            onclick={() => void store.flush()}
        >{t("saveNow", "立即保存")}</button>
        <span class="ddd-scaffold-status" data-testid="scaffold-status">{status}</span>
    </div>

    {#if state.loadWarning !== ""}
        <div class="ddd-scaffold-warning" role="status" data-testid="scaffold-load-warning">
            {state.loadWarning}
        </div>
    {/if}
    {#if state.conflict !== ""}
        <div class="ddd-scaffold-warning" role="status" data-testid="scaffold-conflict">
            {state.conflict}
        </div>
    {/if}
    {#if state.error !== ""}
        <div class="ddd-scaffold-message" role="alert" data-testid="scaffold-error">
            {state.error}
        </div>
    {/if}
</section>
