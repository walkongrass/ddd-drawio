<script module lang="ts">
    // Only one multiplicity dropdown may be open at a time across all instances.
    let activeClose: (() => void) | null = null;
</script>

<script lang="ts">
    import { onMount, tick } from "svelte";
    import { t, tf } from "@/i18n";
    import { MULTIPLICITY_PRESETS } from "@/model/uml/types";
    import { multDescKey } from "./display";

    let {
        id,
        label,
        hint,
        placeholder,
        value,
        onChange
    }: {
        id: string;
        label: string;
        hint: string;
        placeholder: string;
        /** Raw stored string (verbatim, may contain spaces). */
        value: string;
        onChange: (value: string) => void;
    } = $props();

    interface Option {
        value: string;
        label: string;
        desc: string;
        selected: boolean;
        custom: boolean;
    }

    let open = $state(false);
    let activeIndex = $state(-1);
    let inputEl: HTMLInputElement | undefined = $state();
    let rootEl: HTMLDivElement | undefined = $state();

    const listId = $derived(`${id}-list`);

    const options = $derived.by<Option[]>(() => {
        const current = (value ?? "").trim();
        const presets: Option[] = MULTIPLICITY_PRESETS.map((preset) => ({
            value: preset,
            label: preset === "" ? t("multNone") : preset,
            desc: t(multDescKey(preset)),
            selected: preset === current,
            custom: false
        }));
        const isCustom = current !== "" && !(MULTIPLICITY_PRESETS as readonly string[]).includes(current);
        if (isCustom) {
            presets.push({ value: current, label: current, desc: t("multCustom"), selected: true, custom: true });
        }
        return presets;
    });

    const activeId = $derived(open && activeIndex >= 0 && activeIndex < options.length ? `${id}-opt-${activeIndex}` : undefined);

    function currentIndex(): number {
        const idx = options.findIndex((option) => option.selected);
        return idx >= 0 ? idx : 0;
    }

    function openList(active?: "current" | "reset"): void {
        if (!open && activeClose && activeClose !== closeList) {
            activeClose();
        }
        open = true;
        activeClose = closeList;
        if (active === "current") {
            activeIndex = currentIndex();
        } else if (active === "reset") {
            activeIndex = -1;
        }
    }

    function closeList(): void {
        open = false;
        activeIndex = -1;
        if (activeClose === closeList) {
            activeClose = null;
        }
    }

    function moveActive(delta: 1 | -1): void {
        const count = options.length;
        if (count === 0) {
            return;
        }
        let idx = activeIndex;
        if (idx < 0 || idx >= count) {
            idx = delta > 0 ? -1 : count;
        }
        activeIndex = (idx + delta + count) % count;
    }

    async function pick(next: string): Promise<void> {
        onChange(next);
        closeList();
        await tick();
        inputEl?.focus();
    }

    function onInputClick(): void {
        if (!open) {
            openList();
        }
    }

    function onToggleClick(): void {
        if (open) {
            closeList();
        } else {
            openList();
        }
        inputEl?.focus();
    }

    function onInput(event: Event): void {
        const next = (event.currentTarget as HTMLInputElement).value;
        onChange(next);
        if (open) {
            activeIndex = -1;
        }
    }

    function onKeydown(event: KeyboardEvent): void {
        if (event.isComposing || event.keyCode === 229) {
            return;
        }
        if (event.key === "ArrowDown") {
            event.preventDefault();
            if (!open) {
                openList("current");
            } else {
                moveActive(1);
            }
        } else if (event.key === "ArrowUp") {
            event.preventDefault();
            if (!open) {
                openList("current");
            } else {
                moveActive(-1);
            }
        } else if (event.key === "Enter") {
            if (open) {
                event.preventDefault();
                const active = activeIndex >= 0 && activeIndex < options.length ? options[activeIndex] : null;
                if (active) {
                    void pick(active.value);
                } else {
                    closeList();
                }
            }
        } else if (event.key === "Escape") {
            if (open) {
                event.preventDefault();
                event.stopPropagation();
                closeList();
            }
        } else if (event.key === "Tab") {
            if (open) {
                closeList();
            }
        }
    }

    function onOptionMousedown(event: MouseEvent, option: Option): void {
        // Keep focus in the input (no blur) while picking.
        event.preventDefault();
        void pick(option.value);
    }

    onMount(() => {
        const onDocMousedown = (event: MouseEvent): void => {
            if (!open) {
                return;
            }
            const target = event.target as Node | null;
            if (rootEl && target && rootEl.contains(target)) {
                return;
            }
            closeList();
        };
        document.addEventListener("mousedown", onDocMousedown);
        return () => {
            document.removeEventListener("mousedown", onDocMousedown);
            if (activeClose === closeList) {
                activeClose = null;
            }
        };
    });

    $effect(() => {
        if (open && activeId) {
            const el = document.getElementById(activeId);
            if (el && typeof el.scrollIntoView === "function") {
                el.scrollIntoView({ block: "nearest" });
            }
        }
    });
</script>

<div class="uml-fld">
    <label class="uml-flabel" for={id}>
        <span>{label}</span>
        <span class="uml-flabel-opt">{hint}</span>
    </label>
    <div class="uml-combo" bind:this={rootEl} data-combo={id}>
        <input
            {id}
            bind:this={inputEl}
            class="uml-finput uml-combo-input"
            type="text"
            maxlength="10"
            {placeholder}
            autocomplete="off"
            spellcheck="false"
            value={value}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={open}
            aria-controls={listId}
            aria-haspopup="listbox"
            aria-activedescendant={activeId}
            onclick={onInputClick}
            oninput={onInput}
            onkeydown={onKeydown}
        />
        <button
            class="uml-combo-btn"
            type="button"
            tabindex="-1"
            aria-label={tf("multToggleAria", { label })}
            title={t("multToggleTitle")}
            onmousedown={(event) => event.preventDefault()}
            onclick={onToggleClick}
        >
            <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true">
                <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
        </button>
        <ul id={listId} class="uml-combo-list" role="listbox" aria-label={tf("multListAria", { label })} hidden={!open}>
            {#each options as option, index (option.value + (option.custom ? "#custom" : ""))}
                <li
                    id={`${id}-opt-${index}`}
                    class="uml-combo-opt"
                    class:is-on={option.selected}
                    class:is-active={open && activeIndex === index}
                    class:is-custom={option.custom}
                    role="option"
                    aria-selected={option.selected ? "true" : "false"}
                    onmousedown={(event) => onOptionMousedown(event, option)}
                >
                    <span class="uml-co-val">{option.label}</span>
                    <span class="uml-co-desc">{option.desc}</span>
                    {#if option.selected}<span class="uml-co-chk" aria-hidden="true">✓</span>{/if}
                </li>
            {/each}
        </ul>
    </div>
</div>
