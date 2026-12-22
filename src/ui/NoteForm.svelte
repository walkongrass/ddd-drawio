<script lang="ts">
    import { onMount } from "svelte";
    import { t } from "@/i18n";
    import { findNote, updateNote } from "@/model/uml/operations";
    import { LIMITS, type NoteTargetKind } from "@/model/uml/types";
    import type { ModelStore } from "@/stores/modelStore";
    import { arrowGlyph, classifierChipName, packageTreeName } from "./display";

    let {
        store,
        noteId,
        autofocus = false,
        onToast,
        onSelectTarget,
        onDelete
    }: {
        store: ModelStore;
        noteId: string;
        /** True for a freshly created note: focus the input and select-all its default text. */
        autofocus?: boolean;
        onToast: (message: string) => void;
        onSelectTarget: (targetKind: NoteTargetKind, targetId: string) => void;
        onDelete: () => void;
    } = $props();

    let storeState = $derived($store);
    const model = $derived(storeState.file.model);
    const note = $derived(findNote(model, noteId) ?? null);
    const targetLabel = $derived.by(() => {
        const n = note;
        if (!n) {
            return "";
        }
        if (n.targetKind === "classifier") {
            const classifier = model.classifiers.find((item) => item.id === n.targetId);
            const kindLabel = classifier?.kind === "interface" ? t("kindInterface") : t("kindClass");
            return `${kindLabel} · ${classifierChipName(classifier)}`;
        }
        if (n.targetKind === "package") {
            const pkg = model.packages.find((item) => item.id === n.targetId);
            return `${t("pillPackage")} · ${pkg ? packageTreeName(pkg) : t("unnamedPackage")}`;
        }
        const relation = model.relations.find((item) => item.id === n.targetId);
        if (!relation) {
            return `${t("pillRelation")} · ?`;
        }
        const from = model.classifiers.find((item) => item.id === relation.fromId);
        const to = model.classifiers.find((item) => item.id === relation.toId);
        return `${t("pillRelation")} · ${classifierChipName(from)} ${arrowGlyph(relation.kind)} ${classifierChipName(to)}`;
    });

    let noteError = $state(false);
    let inputEl: HTMLInputElement | undefined = $state();

    onMount(() => {
        if (autofocus && inputEl) {
            inputEl.focus();
            try {
                inputEl.select();
            } catch {
                // select() is optional
            }
        }
    });

    /**
     * v1.5 §11.4 输入即保存: non-empty trimmed text is written immediately (updateNote normalizes and
     * truncates to 200 code points); empty text never writes the model — the input shows the error
     * state until text is typed again or the field blurs (which restores the last valid text).
     */
    function onNoteInput(event: Event): void {
        const input = event.currentTarget as HTMLInputElement;
        let value = input.value;
        const chars = Array.from(value);
        if (chars.length > LIMITS.noteText) {
            value = chars.slice(0, LIMITS.noteText).join("");
            input.value = value;
        }
        if (value.trim() === "") {
            noteError = true;
            return;
        }
        if (noteError) {
            noteError = false;
        }
        store.update(
            (m) => {
                updateNote(m, noteId, value);
            },
            { coalesce: `note:${noteId}` }
        );
    }

    function onNoteBlur(): void {
        const current = note;
        if (!current) {
            return;
        }
        const input = inputEl;
        const empty = noteError || (input?.value ?? "").trim() === "";
        if (!empty) {
            return;
        }
        noteError = false;
        if (input) {
            input.value = current.text;
        }
        onToast(t("noteRequired"));
    }
</script>

{#if note}
    <div class="uml-fhead">
        <div class="uml-fkind"><span class="uml-pill note">{t("note")}</span></div>
        <div class="uml-ftitle" data-testid="form-title">{t("note")}</div>
    </div>
    <div class="uml-fbody">
        <button
            class="uml-note-target"
            type="button"
            data-testid="note-target"
            data-act="note-target"
            title={t("noteAttachedTo") + targetLabel}
            onclick={() => onSelectTarget(note.targetKind, note.targetId)}
        >
            <span class="uml-note-target-k">{t("noteAttachedTo")}</span><b>{targetLabel}</b>
        </button>
        <label class="uml-fld">
            <span class="uml-flabel">{t("noteTextLabel")}</span>
            <input
                bind:this={inputEl}
                class="uml-finput"
                class:is-invalid={noteError}
                data-bind="note.text"
                type="text"
                maxlength={LIMITS.noteText}
                value={note.text}
                placeholder={t("notePlaceholder")}
                autocomplete="off"
                spellcheck="false"
                aria-label={t("noteTextLabel")}
                aria-invalid={noteError ? "true" : "false"}
                aria-describedby="note-text-err"
                oninput={onNoteInput}
                onblur={onNoteBlur}
            />
            <div id="note-text-err" class="uml-ferr" role="alert" data-testid="note-error" hidden={!noteError}>{t("noteRequired")}</div>
        </label>
        <div class="uml-fhint">{t("noteFormHint")}</div>
        <div class="uml-ffoot">
            <button class="uml-btn sm danger" type="button" data-act="del-note" aria-keyshortcuts="Delete" onclick={onDelete}>{t("deleteNote")}</button>
        </div>
    </div>
{/if}
