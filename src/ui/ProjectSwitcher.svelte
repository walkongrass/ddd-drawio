<script lang="ts">
    import { tick } from "svelte";
    import { t, tf } from "@/i18n";
    import type { ProjectSummary } from "@/model/uml/storage";

    /**
     * v0.2.0 §10.4 top-bar project switcher (AC-63–66):
     * 「工程 [名称输入框] ▾」 — the name input renames the active project directly
     * (debounced autosave through the parent), ▾ opens the project listbox:
     * ✓ / highlight + name (empty → placeholder), inline ✎ rename / ⧉ copy / ✕ delete,
     * bottom 「＋ 新建工程」. Clicking a row name switches; outside click closes.
     * Disabled while a project operation is in flight (`switching`).
     */
    let {
        projects,
        activeProjectId,
        currentName,
        switching,
        onNameInput,
        onSwitch,
        onRename,
        onCopy,
        onDelete,
        onCreate,
        onMenuOpen
    }: {
        projects: ProjectSummary[];
        activeProjectId: string;
        /** Active project's model.name (may be "" → placeholder shows). */
        currentName: string;
        switching: boolean;
        onNameInput: (value: string) => void;
        onSwitch: (id: string) => void;
        onRename: (id: string, name: string) => void;
        onCopy: (id: string) => void;
        onDelete: (id: string) => void;
        onCreate: () => void;
        /** v0.9.0 §22.3.4: called when the project list opens — the panel cancels its transient note-pick state. */
        onMenuOpen?: () => void;
    } = $props();

    let open = $state(false);
    let renamingId = $state<string | null>(null);
    let renameDraft = $state("");

    let rootEl: HTMLDivElement | undefined = $state();
    let nameEl: HTMLInputElement | undefined = $state();
    let renameEl: HTMLInputElement | undefined = $state();

    const multi = $derived(projects.length > 1);

    /** Empty / blank project names show the placeholder (never editable as a value). */
    function displayName(name: string): string {
        return name.trim() === "" ? t("modelNamePlaceholder") : name;
    }

    export function isOpen(): boolean {
        return open;
    }

    export function closeMenu(): void {
        open = false;
        renamingId = null;
    }

    export function focusName(): void {
        nameEl?.focus();
        try {
            nameEl?.select();
        } catch {
            // select() is optional for focus behaviour
        }
    }

    function toggleMenu(): void {
        if (switching) {
            return;
        }
        if (open) {
            closeMenu();
            return;
        }
        open = true;
        renamingId = null;
        onMenuOpen?.();
    }

    function onWindowMouseDown(event: MouseEvent): void {
        if (!open) {
            return;
        }
        const target = event.target as Node | null;
        if (target !== null && rootEl?.contains(target)) {
            return;
        }
        closeMenu();
    }

    function pick(id: string): void {
        if (switching) {
            return;
        }
        closeMenu();
        if (id === activeProjectId) {
            return;
        }
        onSwitch(id);
    }

    function startRowRename(id: string, name: string): void {
        if (switching) {
            return;
        }
        renamingId = id;
        renameDraft = name;
        void tick().then(() => {
            if (renamingId !== id || !renameEl) {
                return;
            }
            renameEl.focus();
            try {
                renameEl.select();
            } catch {
                // select() is optional for focus behaviour
            }
        });
    }

    function commitRowRename(id: string): void {
        if (renamingId !== id) {
            return;
        }
        const value = renameEl ? renameEl.value : renameDraft;
        renamingId = null;
        onRename(id, value);
    }

    function onRenameKeyDown(event: KeyboardEvent, id: string): void {
        if (event.isComposing || event.keyCode === 229) {
            return;
        }
        if (event.key === "Enter") {
            event.preventDefault();
            event.stopPropagation();
            commitRowRename(id);
        } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            if (renamingId === id) {
                renamingId = null;
            }
        }
    }

    function onRenameBlur(_event: FocusEvent, id: string): void {
        commitRowRename(id);
    }

    function duplicate(id: string): void {
        if (switching) {
            return;
        }
        closeMenu();
        onCopy(id);
    }

    function requestDelete(id: string): void {
        if (switching || !multi) {
            return;
        }
        closeMenu();
        onDelete(id);
    }

    function createNew(): void {
        if (switching) {
            return;
        }
        closeMenu();
        onCreate();
    }
</script>

<svelte:window onmousedown={onWindowMouseDown} />

<div class="uml-proj-switcher" id="uml-proj-wrap" data-testid="project-switcher" bind:this={rootEl}>
    <label class="uml-model-name-wrap" title={t("modelNameAria")}>
        <span class="uml-model-name-label">{t("modelNameLabel")}</span>
        <input
            id="uml-model-name"
            class="uml-model-name"
            type="text"
            maxlength="60"
            placeholder={t("modelNamePlaceholder")}
            autocomplete="off"
            aria-label={t("modelNameAria")}
            value={currentName}
            disabled={switching}
            bind:this={nameEl}
            oninput={(event) => onNameInput(event.currentTarget.value)}
        />
    </label>
    <button
        id="uml-btn-proj-menu"
        class="uml-proj-toggle"
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={t("projListAria")}
        title={t("projListAria")}
        disabled={switching}
        data-testid="project-toggle"
        onclick={toggleMenu}
    >▾</button>
    {#if open}
        <div class="uml-proj-menu" id="proj-menu" role="listbox" aria-label={t("projListAria")} data-testid="project-menu">
            <div class="uml-proj-list" id="proj-list">
                {#each projects as project (project.id)}
                    {#if renamingId === project.id}
                        <div class="uml-proj-row is-renaming" data-proj={project.id} data-testid="project-row-rename">
                            <input
                                class="uml-proj-rename-input"
                                data-role="proj-rename"
                                data-testid="project-rename-input"
                                data-proj={project.id}
                                type="text"
                                maxlength="60"
                                placeholder={t("modelNamePlaceholder")}
                                autocomplete="off"
                                aria-label={t("projNameInputAria")}
                                value={renameDraft}
                                bind:this={renameEl}
                                oninput={(event) => (renameDraft = event.currentTarget.value)}
                                onkeydown={(event) => onRenameKeyDown(event, project.id)}
                                onblur={(event) => onRenameBlur(event, project.id)}
                            />
                        </div>
                    {:else}
                        <div
                            class="uml-proj-row"
                            class:is-active={project.id === activeProjectId}
                            data-proj={project.id}
                            data-testid="project-row"
                            role="option"
                            aria-selected={project.id === activeProjectId}
                        >
                            <button
                                class="uml-proj-pick"
                                type="button"
                                data-proj-act="pick"
                                data-proj={project.id}
                                title={tf("projSwitchTitle", { name: displayName(project.name) })}
                                disabled={switching}
                                onclick={() => pick(project.id)}
                            >
                                <span class="uml-proj-check" aria-hidden="true">{project.id === activeProjectId ? "✓" : ""}</span>
                                <span class="uml-proj-row-name" class:is-empty={project.name.trim() === ""}>{displayName(project.name)}</span>
                            </button>
                            <span class="uml-proj-acts">
                                <button
                                    class="uml-ibtn"
                                    type="button"
                                    data-proj-act="rename"
                                    data-proj={project.id}
                                    title={t("projRename")}
                                    aria-label={t("projRenameAria")}
                                    disabled={switching}
                                    onclick={() => startRowRename(project.id, project.name)}>✎</button
                                >
                                <button
                                    class="uml-ibtn"
                                    type="button"
                                    data-proj-act="dup"
                                    data-proj={project.id}
                                    title={t("projCopyTitle")}
                                    aria-label={t("projCopyTitle")}
                                    disabled={switching}
                                    onclick={() => duplicate(project.id)}>⧉</button
                                >
                                <button
                                    class="uml-ibtn danger"
                                    type="button"
                                    data-proj-act="del"
                                    data-proj={project.id}
                                    title={multi ? t("projDeleteTitle") : t("projectDeleteLast")}
                                    aria-label={t("projDeleteAria")}
                                    disabled={!multi || switching}
                                    onclick={() => requestDelete(project.id)}>✕</button
                                >
                            </span>
                        </div>
                    {/if}
                {/each}
            </div>
            <div class="uml-proj-menu-foot">
                <button
                    class="uml-proj-new"
                    id="uml-btn-proj-new"
                    type="button"
                    data-proj-act="new"
                    data-testid="project-new"
                    disabled={switching}
                    onclick={createNew}>{t("projNew")}</button
                >
            </div>
        </div>
    {/if}
</div>
