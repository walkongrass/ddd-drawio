<script lang="ts">
    import { isEnglish, t, tf } from "@/i18n";
    import {
        addClassifier,
        effectiveLineStyle,
        findRelation,
        setRelationAssociationClass,
        setRelationLineStyle,
        updateRelation,
        type RelationUpdateResult,
        type SetRelationLineStyleResult
    } from "@/model/uml/operations";
    import type { Classifier, ClassRelation, LineStyle, RelationKind } from "@/model/uml/types";
    import { allowedRelationKinds, canLink } from "@/model/uml/validate";
    import type { ModelStore } from "@/stores/modelStore";
    import { appendAvoidSuffix, type CommitEdit } from "./avoid";
    import { arrowGlyph, classifierChipName, classifierOptionLabel, relShort } from "./display";
    import MultiplicityCombobox from "./MultiplicityCombobox.svelte";
    import NoteSection from "./NoteSection.svelte";
    import { localizeReason } from "./reasonI18n";

    let {
        store,
        relationId,
        onToast,
        onDelete,
        onSelectClassifier,
        onSelectNote,
        onAddNote,
        commitEdit
    }: {
        store: ModelStore;
        relationId: string;
        onToast: (message: string) => void;
        onDelete: () => void;
        /** v0.2.0 §10.8: called after "＋ 新建关联类" to select the new node and focus its name input. */
        onSelectClassifier: (classifierId: string) => void;
        /** v1.5 §11.4: note list row click → select that note in the right panel. */
        onSelectNote: (noteId: string) => void;
        /** v1.5 §11.4: "＋ 添加备注" → create a default note on this relation and select it. */
        onAddNote: () => void;
        /** v1.8 §17.4 #9: ModelPanel's commit-layer legalisation wrapper (default-mode avoidance, active = the association class). */
        commitEdit?: CommitEdit;
    } = $props();

    const english = isEnglish();
    let storeState = $derived($store);
    const model = $derived(storeState.file.model);
    const relation = $derived(model.relations.find((item) => item.id === relationId) ?? null);
    const from = $derived(relation ? model.classifiers.find((item) => item.id === relation.fromId) ?? null : null);
    const to = $derived(relation ? model.classifiers.find((item) => item.id === relation.toId) ?? null : null);
    const kindOptions = $derived(from && to ? allowedRelationKinds(from.kind, to.kind) : []);
    // v0.2.0 §10.8: every node except the relation's own endpoints may become its association class.
    const assocOptions = $derived(
        relation ? model.classifiers.filter((item) => item.id !== relation.fromId && item.id !== relation.toId) : []
    );
    const assocValue = $derived(relation?.associationClassId ?? "");
    // v1.7 §14.3 / AC-148: manual route row + reset button only when this relation has a manual route.
    const routeCount = $derived(relation ? (model.layout?.relations?.[relation.id]?.length ?? 0) : 0);
    // 0.9.0 §22.2.5: the dropdown shows the effective style — old projects with bend points but no
    // lineStyle display 「折线（任意弯折）」; an explicit "straight" wins over leftover bend points.
    const lineStyleValue = $derived(relation ? effectiveLineStyle(relation, model.layout) : "auto");

    function patch(patchValue: Parameters<typeof updateRelation>[2]): { res: RelationUpdateResult } {
        const box: { res?: RelationUpdateResult } = {};
        store.update((m) => {
            box.res = updateRelation(m, relationId, patchValue);
        });
        return { res: box.res as RelationUpdateResult };
    }

    function onKindChange(event: Event): void {
        const select = event.currentTarget as HTMLSelectElement;
        const nextKind = select.value as RelationKind;
        if (!relation) {
            return;
        }
        const { res } = patch({ kind: nextKind });
        if (!res.ok) {
            onToast(tf("toastEdgeKindFailed", { reason: localizeReason(res.reason, english) }));
            select.value = relation.kind;
        }
    }

    function onEndpointChange(event: Event, which: "from" | "to"): void {
        const select = event.currentTarget as HTMLSelectElement;
        const nextId = select.value;
        if (!relation || !from || !to) {
            return;
        }
        const currentId = which === "from" ? relation.fromId : relation.toId;
        if (nextId === currentId) {
            return;
        }
        const nextFromId = which === "from" ? nextId : relation.fromId;
        const nextToId = which === "to" ? nextId : relation.toId;
        if (nextFromId === nextToId) {
            onToast(tf("toastEdgeEndpointFailed", { reason: localizeReason("关系的起点和终点不能是同一个节点", english) }));
            select.value = currentId;
            return;
        }
        const { res } = patch(which === "from" ? { fromId: nextId } : { toId: nextId });
        if (!res.ok) {
            onToast(tf("toastEdgeEndpointFailed", { reason: localizeReason(res.reason, english) }));
            select.value = currentId;
            return;
        }
        if (res.autoSwitched) {
            onToast(tf("toastAutoSwitched", { kind: relShort(res.autoSwitched.to) }));
        }
    }

    function onLabelInput(value: string): void {
        store.update(
            (m) => {
                const target = findRelation(m, relationId);
                if (target) {
                    target.label = value;
                }
            },
            { coalesce: `label:rel:${relationId}` }
        );
    }

    function onMultiplicityChange(field: "fromMultiplicity" | "toMultiplicity", value: string): void {
        store.update((m) => {
            const target = findRelation(m, relationId);
            if (target) {
                target[field] = value;
            }
        });
    }

    function descFor(rel: ClassRelation): string {
        const ok = from && to && canLink(rel.kind, from, to);
        return ok ? t(`relDesc.${rel.kind}`) : "";
    }

    /** Association class option label: "类 · 名称" / "接口 · 名称" (no package suffix, §10.8). */
    function assocLabel(item: Classifier): string {
        const kindLabel = item.kind === "interface" ? t("kindInterface") : t("kindClass");
        return `${kindLabel} · ${classifierChipName(item)}`;
    }

    /** Runs an edit through ModelPanel's `afterEdit` wrapper when provided (falls back to a plain store update). */
    const commit: CommitEdit = (mutate, active, opts) => {
        if (commitEdit) {
            return commitEdit(mutate, active, opts);
        }
        store.update(mutate);
        return { moved: [], toast: "", suffix: "" };
    };

    function onAssocChange(event: Event): void {
        const select = event.currentTarget as HTMLSelectElement;
        const nextId = select.value === "" ? null : select.value;
        const box: { res?: { ok: boolean; reason?: string } } = {};
        // v1.8 §17.4 #9: selecting an existing association class re-anchors it → default-mode avoidance
        // with active = that classifier (clearing the association class has no active object).
        commit(
            (m) => {
                box.res = setRelationAssociationClass(m, relationId, nextId);
            },
            nextId === null ? null : [`node:${nextId}`]
        );
        const res = box.res;
        if (res && !res.ok) {
            onToast(tf("toastAssocFailed", { reason: localizeReason(res.reason ?? "", english) }));
            select.value = relation?.associationClassId ?? "";
        }
    }

    function onNewAssoc(): void {
        const box: { id: string } = { id: "" };
        // v1.8 §17.4 #9: the new association class keeps the existing anchoring rule; a default-mode
        // pass (active = the new node) clears any residual conflict. No avoidance → toast unchanged.
        const outcome = commit(
            (m) => {
                const created = addClassifier(m, "class", null, t("newAssociationClassName"));
                if (created) {
                    const res = setRelationAssociationClass(m, relationId, created.id);
                    if (res.ok) {
                        box.id = created.id;
                    }
                }
            },
            () => (box.id === "" ? null : [`node:${box.id}`]),
            { toast: false }
        );
        if (box.id === "") {
            return;
        }
        onSelectClassifier(box.id);
        onToast(appendAvoidSuffix(tf("toastAssocCreated", { name: t("newAssociationClassName") }), outcome.suffix));
    }

    /**
     * 0.9.0 §22.2.1 / §22.2.4 (AC-312 / AC-315): line-style select — takes effect and saves at once.
     * Switching to 「自动」 or 「直线」 clears this relation's bend points; with ≥ 1 point cleared the
     * toast announces it once (「折线」 only writes lineStyle "bend" and never creates or clears points).
     */
    function onLineStyleChange(event: Event): void {
        const select = event.currentTarget as HTMLSelectElement;
        const next = select.value as LineStyle;
        if (!relation) {
            return;
        }
        const box: { res?: SetRelationLineStyleResult } = {};
        store.update((m) => {
            box.res = setRelationLineStyle(m, relationId, next);
        });
        const res = box.res;
        if (!res || !res.ok) {
            select.value = lineStyleValue;
            return;
        }
        if (res.clearedPoints > 0) {
            const styleLabel = next === "straight" ? t("lineStyleStraight") : t("lineStyleAuto");
            onToast(tf("toastLineStyleRouteCleared", { style: styleLabel, n: res.clearedPoints }));
        }
    }

    /** v1.7 §14.3 + 0.9.0 §22.2.4: right-panel fallback entry — clears this relation's manual route, puts the line style back to 「自动」 and keeps it selected. */
    function onResetRoute(): void {
        if (!relation || routeCount === 0) {
            return;
        }
        store.update((m) => {
            setRelationLineStyle(m, relationId, "auto");
        });
        onToast(t("toastRelationRouteReset"));
    }
</script>

{#if relation && from && to}
    <div class="uml-fhead">
        <div class="uml-fkind"><span class="uml-pill rel">{t("pillRelation")}</span> {relShort(relation.kind)}</div>
        <div class="uml-ftitle" data-testid="form-title">{classifierChipName(from)} {arrowGlyph(relation.kind)} {classifierChipName(to)}</div>
    </div>
    <div class="uml-fbody">
        <label class="uml-fld">
            <span class="uml-flabel">{t("relationKindLabel")}</span>
            <select class="uml-fselect" data-bind-change="edge.kind" value={relation.kind} onchange={onKindChange}>
                {#each kindOptions as kind (kind)}
                    <option value={kind}>{t(`relLabel.${kind}`)}</option>
                {/each}
            </select>
        </label>
        <label class="uml-fld">
            <span class="uml-flabel">{t("relationFrom")}</span>
            <select class="uml-fselect" data-bind-change="edge.from" value={relation.fromId} onchange={(event) => onEndpointChange(event, "from")}>
                {#each model.classifiers as item (item.id)}
                    <option value={item.id}>{classifierOptionLabel(item, model.packages)}</option>
                {/each}
            </select>
        </label>
        <label class="uml-fld">
            <span class="uml-flabel">{t("relationTo")}</span>
            <select class="uml-fselect" data-bind-change="edge.to" value={relation.toId} onchange={(event) => onEndpointChange(event, "to")}>
                {#each model.classifiers as item (item.id)}
                    <option value={item.id}>{classifierOptionLabel(item, model.packages)}</option>
                {/each}
            </select>
        </label>
        <label class="uml-fld">
            <span class="uml-flabel">{t("relationLabel")}</span>
            <input
                class="uml-finput"
                data-bind="edge.label"
                value={relation.label}
                maxlength="40"
                placeholder={t("relationLabelPlaceholder")}
                autocomplete="off"
                oninput={(event) => onLabelInput(event.currentTarget.value)}
            />
        </label>
        <MultiplicityCombobox
            id="uml-mult-from"
            label={t("multFromLabel")}
            hint={t("multHint")}
            placeholder={t("multFromPlaceholder")}
            value={relation.fromMultiplicity}
            onChange={(value) => onMultiplicityChange("fromMultiplicity", value)}
        />
        <MultiplicityCombobox
            id="uml-mult-to"
            label={t("multToLabel")}
            hint={t("multHint")}
            placeholder={t("multToPlaceholder")}
            value={relation.toMultiplicity}
            onChange={(value) => onMultiplicityChange("toMultiplicity", value)}
        />
        <label class="uml-fld">
            <span class="uml-flabel">
                {t("relationAssocLabel")}
                <span class="uml-flabel-opt">{t("relationAssocHint")}</span>
            </span>
            <select
                class="uml-fselect"
                data-bind-change="edge.associationClassId"
                value={assocValue}
                onchange={onAssocChange}
            >
                <option value="">{t("relationAssocNone")}</option>
                {#each assocOptions as item (item.id)}
                    <option value={item.id}>{assocLabel(item)}</option>
                {/each}
            </select>
        </label>
        <div class="uml-assoc-actions">
            <button class="uml-btn sm" type="button" data-act="edge-add-assoc" onclick={onNewAssoc}>{t("relationAssocNew")}</button>
        </div>
        <label class="uml-fld">
            <span class="uml-flabel">{t("relationLineStyle")}</span>
            <select
                class="uml-fselect"
                data-bind-change="edge.lineStyle"
                data-testid="edge-line-style"
                value={lineStyleValue}
                onchange={onLineStyleChange}
            >
                <option value="auto">{t("lineStyleAuto")}</option>
                <option value="straight">{t("lineStyleStraight")}</option>
                <option value="bend">{t("lineStyleBend")}</option>
            </select>
        </label>
        {#if lineStyleValue === "bend" && routeCount === 0}
            <div class="uml-fhint uml-line-style-hint" data-testid="line-style-bend-hint">{t("lineStyleBendHint")}</div>
        {/if}
        {#if routeCount > 0}
            <div class="uml-route-row" data-testid="relation-route">
                <div class="uml-fstat" data-testid="relation-route-info">{tf("relationRouteInfo", { n: routeCount })}</div>
                <button class="uml-btn sm" type="button" data-act="edge-reset-route" onclick={onResetRoute}>{t("resetRoute")}</button>
            </div>
        {/if}
        <div class="uml-fstat" data-testid="rel-desc">{descFor(relation)}</div>
        <NoteSection {store} targetKind="relation" targetId={relation.id} {onSelectNote} {onAddNote} {onToast} />
        <div class="uml-ffoot">
            <button class="uml-btn sm danger" type="button" data-act="del-edge" aria-keyshortcuts="Delete" onclick={onDelete}>{t("deleteRelation")}</button>
        </div>
    </div>
{/if}
