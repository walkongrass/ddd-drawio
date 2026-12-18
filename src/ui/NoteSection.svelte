<script lang="ts">
    import { t } from "@/i18n";
    import { deleteNote, notesForTarget } from "@/model/uml/operations";
    import { MAX_NOTES, type NoteTargetKind } from "@/model/uml/types";
    import type { ModelStore } from "@/stores/modelStore";

    let {
        store,
        targetKind,
        targetId,
        onSelectNote,
        onAddNote,
        onToast
    }: {
        store: ModelStore;
        targetKind: NoteTargetKind;
        targetId: string;
        onSelectNote: (noteId: string) => void;
        onAddNote: () => void;
        onToast: (message: string) => void;
    } = $props();

    let storeState = $derived($store);
    const model = $derived(storeState.file.model);
    const notes = $derived(notesForTarget(model, targetKind, targetId));
    const limitReached = $derived((model.notes ?? []).length >= MAX_NOTES);

    /** v1.5 §11.4: row ✕ deletes the note immediately (no confirm), stays on the target form. */
    function onDeleteNote(id: string): void {
        store.update((m) => {
            deleteNote(m, id);
        });
        onToast(t("toastNoteDeleted"));
    }
</script>

<div class="uml-fsec-title" data-testid="note-section">
    {t("note")}
    <span class="uml-cnt" data-count="notes">{notes.length}</span>
</div>
<div class="uml-note-list" data-testid="note-list">
    {#each notes as item (item.id)}
        <div class="uml-note-row" data-note-row={item.id}>
            <button class="uml-note-row-main" type="button" data-act="note-row-open" title={item.text} onclick={() => onSelectNote(item.id)}>
                {item.text}
            </button>
            <button
                class="uml-note-row-del"
                type="button"
                data-act="note-row-del"
                aria-label={t("deleteNote")}
                title={t("deleteNote")}
                onclick={() => onDeleteNote(item.id)}
            >✕</button>
        </div>
    {/each}
</div>
<div class="uml-btn-row">
    <button
        class="uml-btn sm"
        type="button"
        data-act="note-add"
        disabled={limitReached}
        title={limitReached ? t("noteLimitTitle") : undefined}
        onclick={() => onAddNote()}
    >{t("addNote")}</button>
</div>
