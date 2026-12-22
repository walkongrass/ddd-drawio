<script lang="ts">
    import { t, tf } from "@/i18n";
    import {
        addRelation,
        listPackageOptions,
        moveClassifier,
        relatedRelations,
        type RelationResult
    } from "@/model/uml/operations";
    import { RELATION_KINDS, type RelationKind } from "@/model/uml/types";
    import type { ModelStore } from "@/stores/modelStore";
    import type { CommitEdit } from "./avoid";
    import { classifierChipName, classifierOptionLabel, classifierTreeName, packageTreeName, relShort } from "./display";
    import MemberListEditor from "./MemberListEditor.svelte";
    import NoteSection from "./NoteSection.svelte";
    import { isEnglish } from "@/i18n";
    import { localizeReason } from "./reasonI18n";

    let {
        store,
        classifierId,
        onToast,
        onSelectRelation,
        onDuplicate,
        onDelete,
        onSelectNote,
        onAddNote,
        commitEdit
    }: {
        store: ModelStore;
        classifierId: string;
        onToast: (message: string) => void;
        onSelectRelation: (relationId: string) => void;
        onDuplicate: () => void;
        onDelete: () => void;
        /** v1.5 §11.4: note list row click → select that note in the right panel. */
        onSelectNote: (noteId: string) => void;
        /** v1.5 §11.4: "＋ 添加备注" → create a default note on this classifier and select it. */
        onAddNote: () => void;
        /** v1.8 §17.8: ModelPanel's commit-layer legalisation wrapper (default-mode avoidance, active = this node). */
        commitEdit?: CommitEdit;
    } = $props();

    const english = isEnglish();
    let storeState = $derived($store);
    const model = $derived(storeState.file.model);
    const classifier = $derived(model.classifiers.find((item) => item.id === classifierId) ?? null);
    const isIface = $derived(classifier?.kind === "interface");
    const packageOptions = $derived(listPackageOptions(model));
    const related = $derived(relatedRelations(model, classifierId));
    const otherClassifiers = $derived(model.classifiers.filter((item) => item.id !== classifierId));

    let nameEl: HTMLInputElement | undefined = $state();
    let relBoxOpen = $state(false);
    let newKind = $state<RelationKind>("ASSOCIATION");
    let newTarget = $state("");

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
        // v1.8 §17.8: a longer name can grow the box → default-mode avoidance (active = this node).
        commit(
            (m) => {
                const target = m.classifiers.find((item) => item.id === classifierId);
                if (target) {
                    target.name = value;
                }
            },
            [`node:${classifierId}`],
            { coalesce: `name:node:${classifierId}` }
        );
    }

    function onPackageChange(value: string): void {
        // v1.8 §17.4 #7: clearing the override returns the node to the target package's automatic
        // flow; if that flow change collides with a manual unit, the manual unit yields.
        commit(
            (m) => {
                moveClassifier(m, classifierId, value === "" ? null : value);
            },
            [`node:${classifierId}`]
        );
    }

    function onAbstractChange(checked: boolean): void {
        commit(
            (m) => {
                const target = m.classifiers.find((item) => item.id === classifierId);
                if (target && target.kind === "class") {
                    target.abstract = checked;
                }
            },
            [`node:${classifierId}`]
        );
    }

    function addNewRelation(): void {
        if (newTarget === "") {
            onToast(t("toastNeedTarget"));
            return;
        }
        const box: { result?: RelationResult } = {};
        store.update((m) => {
            box.result = addRelation(m, { kind: newKind, fromId: classifierId, toId: newTarget });
        });
        const result = box.result;
        if (!result) {
            return;
        }
        if (!result.ok) {
            onToast(tf("toastAddRelationFailed", { reason: localizeReason(result.reason, english) }));
            return;
        }
        const kindShort = relShort(result.relation.kind);
        relBoxOpen = false;
        newTarget = "";
        newKind = "ASSOCIATION";
        onSelectRelation(result.relation.id);
        onToast(tf("toastCreatedRelation", { kind: kindShort }));
    }

    function chipInfo(relationId: string): { kindShort: string; arrow: string; otherName: string } {
        const relation = related.find((item) => item.id === relationId);
        if (!relation) {
            return { kindShort: "", arrow: "", otherName: "" };
        }
        const outgoing = relation.fromId === classifierId;
        const otherId = outgoing ? relation.toId : relation.fromId;
        const other = model.classifiers.find((item) => item.id === otherId);
        return { kindShort: relShort(relation.kind), arrow: outgoing ? "→" : "←", otherName: classifierChipName(other) };
    }
</script>

{#if classifier}
    <div class="uml-fhead">
        <div class="uml-fkind">
            <span class="uml-pill" class:interface={isIface} class:class={!isIface}>{isIface ? t("pillInterface") : t("pillClass")}</span>
            {isIface ? t("interfaceWord") : t("classWord")}
        </div>
        <div class="uml-ftitle" data-testid="form-title">{classifierTreeName(classifier)}</div>
    </div>
    <div class="uml-fbody">
        <label class="uml-fld">
            <span class="uml-flabel">{t("classifierNameLabel")}</span>
            <input
                bind:this={nameEl}
                class="uml-finput"
                data-bind="node.name"
                value={classifier.name}
                maxlength="40"
                placeholder={isIface ? t("classifierNamePlaceholderInterface") : t("classifierNamePlaceholderClass")}
                autocomplete="off"
                oninput={(event) => onNameInput(event.currentTarget.value)}
            />
            <div class="uml-ferr" data-testid="name-error" hidden={(classifier.name ?? "").trim() !== ""}>{t("nameRequired")}</div>
        </label>
        <label class="uml-fld">
            <span class="uml-flabel">{t("packageOf")}</span>
            <select class="uml-fselect" data-bind-change="node.packageId" value={classifier.packageId ?? ""} onchange={(event) => onPackageChange(event.currentTarget.value)}>
                <option value="">{t("unassignedOption")}</option>
                {#each packageOptions as option (option.id)}
                    <option value={option.id}>{"　".repeat(option.depth) + packageTreeName(option)}</option>
                {/each}
            </select>
        </label>
        {#if !isIface}
            <label class="uml-fchk">
                <input
                    type="checkbox"
                    data-bind-change="node.isAbstract"
                    checked={classifier.abstract}
                    onchange={(event) => onAbstractChange(event.currentTarget.checked)}
                />
                {t("abstractClass")}
            </label>
        {/if}

        <div class="uml-fsec-title">
            {t("attributesLabel")}
            <span class="uml-cnt" data-count="attributes">{classifier.attributes.length}</span>
        </div>
        <MemberListEditor {store} {classifier} field="attributes" {onToast} {commitEdit} />

        <div class="uml-fsec-title">
            {t("methodsLabel")}
            <span class="uml-cnt" data-count="methods">{classifier.methods.length}</span>
        </div>
        <MemberListEditor {store} {classifier} field="methods" {onToast} {commitEdit} />

        <div class="uml-fsec-title">
            {t("relationsLabel")}
            <span class="uml-cnt" data-count="rels">{related.length}</span>
        </div>
        <div class="uml-rel-list">
            {#if related.length === 0}
                <span class="uml-fhint">{t("noRelations")}</span>
            {:else}
                {#each related as relation (relation.id)}
                    {@const info = chipInfo(relation.id)}
                    <button class="uml-rel-chip" type="button" data-rel-chip={relation.id} onclick={() => onSelectRelation(relation.id)}>
                        <b>{info.kindShort}</b> {info.arrow} {info.otherName}
                    </button>
                {/each}
            {/if}
        </div>
        <button class="uml-btn sm" type="button" data-act="toggle-relbox" onclick={() => (relBoxOpen = !relBoxOpen)}>{t("newRelation")}</button>
        {#if relBoxOpen}
            <div class="uml-iextra" data-testid="new-relation-box">
                <div class="uml-row">
                    <label for="uml-newrel-kind">{t("newRelKind")}</label>
                    <select id="uml-newrel-kind" data-role="newrel-kind" bind:value={newKind}>
                        {#each RELATION_KINDS as kind (kind)}
                            <option value={kind}>{t(`relLabel.${kind}`)}</option>
                        {/each}
                    </select>
                </div>
                <div class="uml-row">
                    <label for="uml-newrel-target">{t("newRelTarget")}</label>
                    {#if otherClassifiers.length === 0}
                        <select id="uml-newrel-target" data-role="newrel-target" disabled>
                            <option value="">{t("noOtherNodes")}</option>
                        </select>
                    {:else}
                        <select id="uml-newrel-target" data-role="newrel-target" bind:value={newTarget}>
                            <option value="">{t("chooseTargetOption")}</option>
                            {#each otherClassifiers as item (item.id)}
                                <option value={item.id}>{classifierOptionLabel(item, model.packages)}</option>
                            {/each}
                        </select>
                    {/if}
                </div>
                <div class="uml-row end">
                    <button class="uml-btn sm" type="button" data-act="cancel-relbox" onclick={() => (relBoxOpen = false)}>{t("confirmCancel")}</button>
                    <button class="uml-btn sm primary" type="button" data-act="add-rel-confirm" disabled={otherClassifiers.length === 0} onclick={addNewRelation}>{t("newRelConfirm")}</button>
                </div>
                <span class="uml-fhint">{tf("newRelHint", { name: classifierChipName(classifier) })}</span>
            </div>
        {/if}

        <NoteSection {store} targetKind="classifier" targetId={classifier.id} {onSelectNote} {onAddNote} {onToast} />

        <div class="uml-ffoot">
            <button class="uml-btn sm" type="button" data-act="dup-node" onclick={onDuplicate}>{t("duplicate")}</button>
            <span class="uml-grow"></span>
            <button class="uml-btn sm danger" type="button" data-act="del-node" aria-keyshortcuts="Delete" onclick={onDelete}>{isIface ? t("deleteInterface") : t("deleteClass")}</button>
        </div>
    </div>
{/if}
