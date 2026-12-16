<script lang="ts">
    import { tick } from "svelte";
    import { t, tf } from "@/i18n";

    let {
        field,
        label,
        example,
        hint,
        values,
        onChange,
        onToast
    }: {
        /** Model field name ("attributes" / "methods"); used for data attributes. */
        field: string;
        label: string;
        example: string;
        hint: string;
        values: string[];
        onChange: (next: string[]) => void;
        onToast: (message: string) => void;
    } = $props();

    let rootEl: HTMLDivElement | undefined = $state();
    let quickInput: HTMLInputElement | undefined = $state();
    let quick = $state("");

    const hasLongEntry = $derived(values.some((value) => Array.from(String(value ?? "").trim()).length > 80));

    function splitEntries(raw: string): string[] {
        return String(raw ?? "")
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter((line) => line !== "");
    }

    function focusQuick(): void {
        void tick().then(() => {
            quickInput?.focus();
        });
    }

    function inlineInput(index: number): HTMLInputElement | null {
        return rootEl?.querySelector<HTMLInputElement>(`input[data-role="inline"][data-idx="${index}"]`) ?? null;
    }

    /** Appends trimmed non-empty lines to the list; returns how many were added. */
    function appendRaw(raw: string): number {
        const parts = splitEntries(raw);
        if (parts.length === 0) {
            return 0;
        }
        onChange([...values, ...parts]);
        onToast(parts.length > 1 ? tf("toastEntriesAdded", { n: parts.length }) : t("toastEntryAdded", "已添加"));
        return parts.length;
    }

    function commitQuick(): void {
        if (quick.trim() === "") {
            return;
        }
        if (appendRaw(quick) > 0) {
            quick = "";
        }
        quickInput?.focus();
    }

    function onQuickAddClick(): void {
        if (quick.trim() === "") {
            quickInput?.focus();
            return;
        }
        commitQuick();
    }

    function onQuickKeydown(event: KeyboardEvent): void {
        if (event.key === "Enter" && !event.isComposing) {
            event.preventDefault();
            commitQuick();
        }
    }

    function onQuickPaste(event: ClipboardEvent): void {
        const text = event.clipboardData?.getData("text") ?? "";
        // A single line pastes natively; multi-line text is split and appended in one batch.
        if (!/\r?\n/.test(text.trim())) {
            return;
        }
        event.preventDefault();
        const prefix = quick.trim();
        const combined = prefix !== "" ? `${prefix}\n${text}` : text;
        if (appendRaw(combined) > 0) {
            quick = "";
        }
        quickInput?.focus();
    }

    function setEntry(index: number, value: string): void {
        const next = values.slice();
        next[index] = value;
        onChange(next);
    }

    function moveEntry(index: number, dir: -1 | 1): void {
        const target = index + dir;
        if (target < 0 || target >= values.length) {
            return;
        }
        const next = values.slice();
        const temp = next[index];
        next[index] = next[target];
        next[target] = temp;
        onChange(next);
    }

    function removeEntry(index: number): void {
        const next = values.slice();
        next.splice(index, 1);
        onChange(next);
    }

    async function onRowKeydown(event: KeyboardEvent, index: number): Promise<void> {
        const input = event.currentTarget as HTMLInputElement;
        if (event.key === "Enter" && !event.isComposing) {
            event.preventDefault();
            if ((values[index] ?? "").trim() === "" && input.value.trim() === "") {
                return;
            }
            const next = values.slice();
            next[index] = input.value;
            next.splice(index + 1, 0, "");
            onChange(next);
            await tick();
            inlineInput(index + 1)?.focus();
            return;
        }
        if (event.key === "Backspace" && input.value === "") {
            event.preventDefault();
            const next = values.slice();
            next.splice(index, 1);
            onChange(next);
            await tick();
            if (index > 0) {
                const previous = inlineInput(index - 1);
                if (previous) {
                    previous.focus();
                    const end = previous.value.length;
                    try {
                        previous.setSelectionRange(end, end);
                    } catch {
                        // Some input types do not support selection ranges.
                    }
                }
            } else {
                quickInput?.focus();
            }
        }
    }
</script>

<div class="ddd-fld ddd-ilist-field" bind:this={rootEl} data-field={field} data-testid={`list-editor-${field}`}>
    <span class="ddd-flabel">
        {label}
        <span class="ddd-icount" data-testid={`list-count-${field}`}>{values.length}</span>
    </span>
    <div class="ddd-ilist">
        {#each values as value, index (index)}
            <div class="ddd-irow" data-testid={`list-row-${field}-${index}`}>
                <input
                    class="ddd-fin ddd-iin"
                    data-role="inline"
                    data-idx={index}
                    type="text"
                    value={value}
                    placeholder={example}
                    aria-label={tf("listItemAria", { label, index: index + 1 })}
                    autocomplete="off"
                    oninput={(event) => setEntry(index, event.currentTarget.value)}
                    onkeydown={(event) => void onRowKeydown(event, index)}
                />
                <button
                    class="ddd-tic"
                    type="button"
                    disabled={index === 0}
                    title={t("listUp", "上移")}
                    aria-label={t("listUp", "上移")}
                    onclick={() => moveEntry(index, -1)}
                >↑</button>
                <button
                    class="ddd-tic"
                    type="button"
                    disabled={index === values.length - 1}
                    title={t("listDown", "下移")}
                    aria-label={t("listDown", "下移")}
                    onclick={() => moveEntry(index, 1)}
                >↓</button>
                <button
                    class="ddd-tic is-danger"
                    type="button"
                    title={t("listRemove", "删除这条")}
                    aria-label={t("listRemove", "删除这条")}
                    onclick={() => removeEntry(index)}
                >✕</button>
            </div>
        {/each}
        <div class="ddd-iquick">
            <input
                class="ddd-fin ddd-iq"
                data-role="quick"
                bind:this={quickInput}
                bind:value={quick}
                type="text"
                placeholder={tf("quickAddPlaceholder", { example })}
                aria-label={tf("quickAddAria", { label })}
                autocomplete="off"
                onkeydown={onQuickKeydown}
                onpaste={onQuickPaste}
            />
            <button
                class="ddd-btn sm ddd-iadd"
                type="button"
                title={t("addEntryTitle", "添加（Enter）")}
                aria-label={t("addEntryTitle", "添加（Enter）")}
                onclick={onQuickAddClick}
            >＋</button>
        </div>
    </div>
    <span class="ddd-fhint">{hint}</span>
    {#if hasLongEntry}
        <span class="ddd-fhint ddd-fwarn" data-testid={`list-warn-${field}`}>
            {t("entryTooLongHint", "有条目超过 80 个字符（仅提示，不截断、不进入导出图）")}
        </span>
    {/if}
</div>
