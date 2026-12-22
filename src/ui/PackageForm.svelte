<script lang="ts">
    import { t, tf } from "@/i18n";
    import { listPackageOptions, movePackage, packageStats } from "@/model/uml/operations";
    import type { ModelStore } from "@/stores/modelStore";
    import type { CommitEdit } from "./avoid";
    import { packageTreeName } from "./display";
    import NoteSection from "./NoteSection.svelte";

    let {
        store,
        packageId,
        onAddChild,
        onDelete,
        onToast,
        onSelectNote,
        onAddNote,
        commitEdit
    }: {
        store: ModelStore;
        packageId: string;
        onAddChild: (kind: "class" | "interface" | "package") => void;
        onDelete: () => void;
        onToast: (message: string) => void;
        /** v1.5 §11.4: note list row click → select that note in the right panel. */
        onSelectNote: (noteId: string) => void;
        /** v1.5 §11.4: "＋ 添加备注" → create a default note on this package and select it. */
        onAddNote: () => void;
        /** v1.8 §17.8: ModelPanel's commit-layer legalisation wrapper (default-mode avoidance, active = this package). */
        commitEdit?: CommitEdit;
    } = $props();

    let storeState = $derived($store);
    const model = $derived(storeState.file.model);
    const pkg = $derived(model.packages.find((item) => item.id === packageId) ?? null);
    const options = $derived(listPackageOptions(model, packageId));
    const stats = $derived(packageStats(model, packageId));

    let nameEl: HTMLInputElement | undefined = $state();

    /** Runs the edit through ModelPanel's `afterEdit` wrapper when provided (falls back to a plain store update). */
    const commit: CommitEdit = (mutate, active, opts) => {
        if (commitEdit) {
            return commitEdit(mutate, active, opts);
        }
        store.update(mutate);
        return { moved: [], toast: "", suffix: "" };
    };

    export function focusName(): void {
        nameEl?.focus();
        try {
            nameEl?.select();
        } catch {
            // select() is optional for focus behaviour
        }
    }

    function onNameInput(value: string): void {
        // v1.8 §17.8: a longer package name can widen the package box → default-mode avoidance (active = this package).
        commit(
            (m) => {
                const target = m.packages.find((item) => item.id === packageId);
                if (target) {
                    target.name = value;
                }
            },
            [`pkg:${packageId}`],
            { coalesce: `name:pkg:${packageId}` }
        );
    }

    function onParentChange(value: string): void {
        // v1.8 §17.4 #7: clearing the override returns the package to its new parent's automatic flow;
        // if that flow change collides with a manual unit, the manual unit yields.
        commit(
            (m) => {
                movePackage(m, packageId, value === "" ? null : value);
            },
            [`pkg:${packageId}`]
        );
    }
</script>

{#if pkg}
    <div class="uml-fhead">
        <div class="uml-fkind"><span class="uml-pill pkg">{t("pillPackage")}</span> {t("pkgWord")}</div>
        <div class="uml-ftitle" data-testid="form-title">{packageTreeName(pkg)}</div>
    </div>
    <div class="uml-fbody">
        <label class="uml-fld">
            <span class="uml-flabel">{t("pkgNameLabel")}</span>
            <input
                bind:this={nameEl}
                class="uml-finput"
                data-bind="pkg.name"
                value={pkg.name}
                maxlength="40"
                placeholder={t("pkgNamePlaceholder")}
                autocomplete="off"
                oninput={(event) => onNameInput(event.currentTarget.value)}
            />
            <div class="uml-ferr" data-testid="name-error" hidden={(pkg.name ?? "").trim() !== ""}>{t("nameRequired")}</div>
        </label>
        <label class="uml-fld">
            <span class="uml-flabel">{t("parentPackage")}</span>
            <select class="uml-fselect" data-bind-change="pkg.parentId" value={pkg.parentId ?? ""} onchange={(event) => onParentChange(event.currentTarget.value)}>
                <option value="">{t("topLevelPackage")}</option>
                {#each options as option (option.id)}
                    <option value={option.id}>{"　".repeat(option.depth) + packageTreeName(option)}</option>
                {/each}
            </select>
        </label>
        <div class="uml-fstat" data-testid="pkg-stats">{tf("pkgStats", { pkgs: stats.packages, classes: stats.classes, interfaces: stats.interfaces })}</div>
        <div class="uml-fsec-title">{t("createInsidePkg")}</div>
        <div class="uml-btn-row">
            <button class="uml-btn sm" type="button" data-act="add-class-here" onclick={() => onAddChild("class")}>{t("addClass")}</button>
            <button class="uml-btn sm" type="button" data-act="add-iface-here" onclick={() => onAddChild("interface")}>{t("addInterface")}</button>
            <button class="uml-btn sm" type="button" data-act="add-subpkg" onclick={() => onAddChild("package")}>{t("addSubpackage")}</button>
        </div>
        <NoteSection {store} targetKind="package" targetId={pkg.id} {onSelectNote} {onAddNote} {onToast} />

        <div class="uml-ffoot">
            <button class="uml-btn sm danger" type="button" data-act="del-pkg" aria-keyshortcuts="Delete" onclick={onDelete}>{t("deletePackage")}</button>
        </div>
    </div>
{/if}
