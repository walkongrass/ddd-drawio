<script lang="ts">
    import { tick } from "svelte";
    import { t, tf } from "@/i18n";
    import {
        addMemberLines,
        deleteMemberLine,
        insertMemberLine,
        moveMemberLine,
        splitMemberLines,
        updateMemberLine,
        type MemberField
    } from "@/model/uml/operations";
    import type { Classifier } from "@/model/uml/types";
    import type { ModelStore } from "@/stores/modelStore";
    import { appendAvoidSuffix, type CommitEdit } from "./avoid";

    let {
        store,
        classifier,
        field,
        onToast,
        commitEdit
    }: {
        store: ModelStore;
        classifier: Classifier;
        field: MemberField;
        onToast: (message: string) => void;
        /** v1.8 §17.8: ModelPanel's commit-layer legalisation wrapper (default-mode avoidance, active = this node). */
        commitEdit?: CommitEdit;
    } = $props();

    /** Runs the edit through ModelPanel's `afterEdit` wrapper when provided (falls back to a plain store update). */
    const commit: CommitEdit = (mutate, active, opts) => {
        if (commitEdit) {
            return commitEdit(mutate, active, opts);
        }
        store.update(mutate);
        return { moved: [], toast: "", suffix: "" };
    };

    const isAttr = $derived(field === "attributes");
    const lines = $derived(classifier[field]);
    const quickPlaceholder = $derived.by(() => {
        if (field === "attributes") {
            return classifier.kind === "interface" ? t("quickAttrPlaceholderInterface") : t("quickAttrPlaceholderClass");
        }
        return classifier.kind === "interface" ? t("quickMethodPlaceholderInterface") : t("quickMethodPlaceholderClass");
    });
    const quickAria = $derived(field === "attributes" ? t("quickAttrAria") : t("quickMethodAria"));
    const addAria = $derived(field === "attributes" ? t("addAttributeAria") : t("addMethodAria"));
    const inlinePlaceholder = $derived(field === "attributes" ? t("inlineAttrPlaceholder") : t("inlineMethodPlaceholder"));

    let quickEl: HTMLInputElement | undefined = $state();
    let rowsEl: HTMLDivElement | undefined = $state();
    let quickText = $state("");

    async function focusLine(lineId: string | undefined): Promise<void> {
        if (!lineId) {
            return;
        }
        await tick();
        const input = rowsEl?.querySelector<HTMLInputElement>(`input[data-line-id="${lineId}"]`);
        if (input) {
            input.focus();
            try {
                const len = input.value.length;
                input.setSelectionRange(len, len);
            } catch {
                // setSelectionRange is unsupported on some input types
            }
        }
    }

    function addQuick(): void {
        const parts = splitMemberLines(quickText);
        if (parts.length === 0) {
            quickEl?.focus();
            return;
        }
        // v1.8 §17.8 / §17.10: quick add can grow the box → avoidance suffix merged after「已添加 {n} 条」/「已添加」.
        const outcome = commit(
            (m) => {
                addMemberLines(m, classifier.id, field, parts);
            },
            [`node:${classifier.id}`],
            { toast: false }
        );
        quickText = "";
        quickEl?.focus();
        const base = parts.length > 1 ? tf("toastAddedN", { n: parts.length }) : t("toastAdded");
        onToast(appendAvoidSuffix(base, outcome.suffix));
    }

    function onQuickKeydown(event: KeyboardEvent): void {
        if (event.isComposing || event.keyCode === 229) {
            return;
        }
        if (event.key === "Enter") {
            event.preventDefault();
            addQuick();
        }
    }

    function onQuickPaste(event: ClipboardEvent): void {
        const text = event.clipboardData?.getData("text") ?? "";
        if (!/\r?\n/.test(text.trim())) {
            return;
        }
        event.preventDefault();
        const prefix = quickText.trim();
        const combined = prefix ? `${prefix}\n${text}` : text;
        const parts = splitMemberLines(combined);
        if (parts.length === 0) {
            return;
        }
        // v1.8 §17.8 / §17.10: pasted lines can grow the box → avoidance suffix merged after「已添加 {n} 条」.
        const outcome = commit(
            (m) => {
                addMemberLines(m, classifier.id, field, parts);
            },
            [`node:${classifier.id}`],
            { toast: false }
        );
        quickText = "";
        onToast(appendAvoidSuffix(tf("toastAddedN", { n: parts.length }), outcome.suffix));
        quickEl?.focus();
    }

    function onInlineInput(lineId: string, event: Event): void {
        const value = (event.currentTarget as HTMLInputElement).value;
        // v1.8 §17.8: typing can grow the row / box → default-mode avoidance (standalone toast on move).
        commit(
            (m) => {
                updateMemberLine(m, classifier.id, field, lineId, value);
            },
            [`node:${classifier.id}`],
            { coalesce: `member:${classifier.id}:${lineId}` }
        );
    }

    async function onInlineKeydown(lineId: string, index: number, event: KeyboardEvent): Promise<void> {
        if (event.isComposing || event.keyCode === 229) {
            return;
        }
        const input = event.currentTarget as HTMLInputElement;
        if (event.key === "Enter") {
            event.preventDefault();
            if (input.value.trim() === "") {
                return;
            }
            const value = input.value;
            let newId: string | null = null;
            commit(
                (m) => {
                    updateMemberLine(m, classifier.id, field, lineId, value);
                    const inserted = insertMemberLine(m, classifier.id, field, lineId, "");
                    newId = inserted?.id ?? null;
                },
                [`node:${classifier.id}`]
            );
            if (newId) {
                await focusLine(newId);
            }
        } else if (event.key === "Backspace" && input.value === "") {
            event.preventDefault();
            const previousId = index > 0 ? lines[index - 1]?.id : undefined;
            // v1.8 §17.8: deletion only releases space (no conflict can arise) — still committed through the
            // default-mode wrapper with active = this node (a no-op whenever the layout is legal).
            commit(
                (m) => {
                    deleteMemberLine(m, classifier.id, field, lineId);
                },
                [`node:${classifier.id}`]
            );
            if (previousId) {
                await focusLine(previousId);
            } else {
                quickEl?.focus();
            }
        }
    }

    function removeLine(lineId: string): void {
        commit(
            (m) => {
                deleteMemberLine(m, classifier.id, field, lineId);
            },
            [`node:${classifier.id}`]
        );
    }

    function moveLine(lineId: string, delta: -1 | 1): void {
        commit(
            (m) => {
                moveMemberLine(m, classifier.id, field, lineId, delta);
            },
            [`node:${classifier.id}`]
        );
    }
</script>

<div class="uml-ilist" data-list={field}>
    <div class="uml-irows" bind:this={rowsEl}>
        {#each lines as line, index (line.id)}
            <div class="uml-irow" data-row={`${field}-${index}`}>
                <input
                    class="uml-iinput"
                    type="text"
                    data-role="inline"
                    data-list={field}
                    data-line-id={line.id}
                    value={line.text}
                    placeholder={inlinePlaceholder}
                    aria-label={tf(isAttr ? "memberRowAriaAttr" : "memberRowAriaMethod", { n: index + 1 })}
                    autocomplete="off"
                    spellcheck="false"
                    oninput={(event) => onInlineInput(line.id, event)}
                    onkeydown={(event) => void onInlineKeydown(line.id, index, event)}
                />
                <button
                    class="uml-ibtn"
                    type="button"
                    title={t("memberUp")}
                    aria-label={t("memberUp")}
                    disabled={index === 0}
                    onclick={() => moveLine(line.id, -1)}>↑</button
                >
                <button
                    class="uml-ibtn"
                    type="button"
                    title={t("memberDown")}
                    aria-label={t("memberDown")}
                    disabled={index === lines.length - 1}
                    onclick={() => moveLine(line.id, 1)}>↓</button
                >
                <button
                    class="uml-ibtn danger"
                    type="button"
                    title={t("memberDelete")}
                    aria-label={t("memberDelete")}
                    onclick={() => removeLine(line.id)}>✕</button
                >
            </div>
        {/each}
    </div>
    <div class="uml-iquick">
        <input
            bind:this={quickEl}
            class="uml-iinput"
            type="text"
            data-role="quick"
            data-list={field}
            placeholder={quickPlaceholder}
            aria-label={quickAria}
            autocomplete="off"
            spellcheck="false"
            bind:value={quickText}
            onkeydown={onQuickKeydown}
            onpaste={onQuickPaste}
        />
        <button class="uml-ibtn" type="button" title={t("memberAddTitle")} aria-label={addAria} onclick={addQuick}>＋</button>
    </div>
</div>
<span class="uml-fhint">{t(isAttr ? "memberHintAttr" : "memberHintMethod")}</span>
