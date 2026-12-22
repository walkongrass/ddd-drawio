<script lang="ts">
    /**
     * Right-panel forms for the use case diagram view (spec v1.10 §20.6, 0.7.0):
     * model info (nothing selected) + actor / use case / system boundary / relation forms,
     * including the 「＋ 新建关系」 box. Every edit is committed through ModelPanel's
     * `commitEdit` wrapper (one store update + the §20.5.3 overlap solver).
     */
    import { isEnglish, t, tf } from "@/i18n";
    import { useCaseCounts, useCaseKindsFor, useCaseNodeKind, type UseCaseNodeKind } from "@/model/uml/useCase";
    import {
        addUseCaseRelation,
        boundaryUseCaseCount,
        setActorName,
        setBoundaryName,
        setUseCaseBoundary,
        setUseCaseName,
        setUseCaseRelationKind,
        setUseCaseRelationLabel,
        updateUseCaseRelationEndpoints,
        type UseCaseRelationEndpointResult,
        type UseCaseRelationResult
    } from "@/model/uml/useCaseOperations";
    import { USE_CASE_RELATION_KINDS, type UseCaseRelation, type UseCaseRelationKind } from "@/model/uml/types";
    import type { ModelStore } from "@/stores/modelStore";
    import type { CommitEdit } from "./avoid";
    import { actorTreeName, boundaryTreeName, ucNodeTreeName, ucRelGlyph, ucRelShort, useCaseTreeName, type UcSelection } from "./display";
    import { localizeReason } from "./reasonI18n";

    let {
        store,
        selection,
        commitEdit,
        onSelect,
        onToast,
        onModelName,
        onLoadSample,
        onClear,
        onDuplicate,
        onDeleteActor,
        onDeleteUseCase,
        onDeleteBoundary,
        onDeleteRelation,
        onAddUseCaseHere
    }: {
        store: ModelStore;
        selection: UcSelection | null;
        commitEdit: CommitEdit;
        onSelect: (next: UcSelection) => void;
        onToast: (message: string, ms?: number) => void;
        onModelName: (value: string) => void;
        onLoadSample: () => void;
        onClear: () => void;
        onDuplicate: (kind: "actor" | "usecase", id: string) => void;
        onDeleteActor: (id: string) => void;
        onDeleteUseCase: (id: string) => void;
        onDeleteBoundary: (id: string) => void;
        onDeleteRelation: (id: string) => void;
        onAddUseCaseHere: (boundaryId: string) => void;
    } = $props();

    const english = isEnglish();
    const EMPTY_UC = { actors: [], boundaries: [], useCases: [], relations: [] };
    let storeState = $derived($store);
    const model = $derived(storeState.file.model);
    const uc = $derived(model.useCase);
    const sel = $derived(selection);
    const actor = $derived(sel?.type === "actor" ? (uc?.actors.find((item) => item.id === sel.id) ?? null) : null);
    const useCaseNode = $derived(sel?.type === "usecase" ? (uc?.useCases.find((item) => item.id === sel.id) ?? null) : null);
    const boundary = $derived(sel?.type === "boundary" ? (uc?.boundaries.find((item) => item.id === sel.id) ?? null) : null);
    const relation = $derived(sel?.type === "relation" ? (uc?.relations.find((item) => item.id === sel.id) ?? null) : null);
    const named = $derived(actor ?? useCaseNode ?? boundary);
    const nameInvalid = $derived(named !== null && (named.name ?? "").trim() === "");
    const modelNameInvalid = $derived((model.name ?? "").trim() === "");
    const counts = $derived(useCaseCounts(uc ?? EMPTY_UC));
    const relationKindOptions = $derived.by(() => {
        if (!uc || !relation) {
            return [];
        }
        const fromKind = useCaseNodeKind(uc, relation.fromId);
        const toKind = useCaseNodeKind(uc, relation.toId);
        return fromKind && toKind ? useCaseKindsFor(fromKind, toKind) : [];
    });

    let nameEl: HTMLInputElement | undefined = $state();
    let relBoxOpen = $state(false);
    let newKind = $state<UseCaseRelationKind>("ASSOCIATION");
    let newTarget = $state("");
    /** Last selection object the box defaults were reset for (plain variable — not reactive). */
    let boxSelection: UcSelection | null = null;

    function defaultNewKind(next: UcSelection | null): UseCaseRelationKind {
        return next?.type === "usecase" ? "INCLUDE" : "ASSOCIATION";
    }

    // Selecting another object (even the same id again — ModelPanel always sets a fresh object)
    // closes the new-relation box and resets its defaults.
    $effect(() => {
        const cur = selection;
        if (cur !== boxSelection) {
            boxSelection = cur;
            relBoxOpen = false;
            newKind = defaultNewKind(cur);
            newTarget = "";
        }
    });

    export function focusName(): void {
        nameEl?.focus();
        try {
            nameEl?.select();
        } catch {
            // select() is optional for focus behaviour
        }
    }

    function relatedRelations(nodeId: string): UseCaseRelation[] {
        return (uc?.relations ?? []).filter((item) => item.fromId === nodeId || item.toId === nodeId);
    }

    function chipInfo(rel: UseCaseRelation, nodeId: string): { kindShort: string; arrow: string; otherName: string } {
        const outgoing = rel.fromId === nodeId;
        const otherId = outgoing ? rel.toId : rel.fromId;
        return { kindShort: ucRelShort(rel.kind), arrow: outgoing ? "→" : "←", otherName: ucNodeTreeName(uc, otherId) };
    }

    /** Other actors + use cases for the new-relation target / relation endpoint dropdowns (actors first). */
    function otherNodes(curId: string): { id: string; kind: UseCaseNodeKind; name: string }[] {
        const out: { id: string; kind: UseCaseNodeKind; name: string }[] = [];
        if (!uc) {
            return out;
        }
        for (const item of uc.actors) {
            if (item.id !== curId) {
                out.push({ id: item.id, kind: "actor", name: actorTreeName(item) });
            }
        }
        for (const item of uc.useCases) {
            if (item.id !== curId) {
                out.push({ id: item.id, kind: "usecase", name: useCaseTreeName(item) });
            }
        }
        return out;
    }

    function endpointNodes(): { id: string; kind: UseCaseNodeKind; name: string }[] {
        return otherNodes("");
    }

    function nodeOptionLabel(kind: UseCaseNodeKind, name: string): string {
        return `${kind === "actor" ? t("ucLegendActor") : t("ucLegendUseCase")} · ${name}`;
    }

    function newKindOptions(formKind: "actor" | "usecase"): UseCaseRelationKind[] {
        if (formKind === "actor") {
            return USE_CASE_RELATION_KINDS.filter((kind) => kind === "ASSOCIATION" || kind === "GENERALIZATION");
        }
        return [...USE_CASE_RELATION_KINDS];
    }

    const relBoxTargetValue = $derived.by(() => {
        const cur = selection;
        if (!cur) {
            return "";
        }
        const others = otherNodes(cur.id);
        if (newTarget !== "" && others.some((item) => item.id === newTarget)) {
            return newTarget;
        }
        return others[0]?.id ?? "";
    });

    function toggleRelBox(): void {
        relBoxOpen = !relBoxOpen;
        if (relBoxOpen) {
            newKind = defaultNewKind(selection);
            newTarget = "";
        }
    }

    /** Relation chips are role=button spans (keyboard: Enter / Space selects the relation). */
    function onChipKeyDown(event: KeyboardEvent, relationId: string): void {
        if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            onSelect({ type: "relation", id: relationId });
        }
    }

    function onNameInput(value: string): void {
        const cur = selection;
        if (!cur) {
            return;
        }
        if (cur.type === "actor") {
            commitEdit((m) => {
                setActorName(m, cur.id, value);
            }, null, { coalesce: `name:uc:actor:${cur.id}` });
        } else if (cur.type === "usecase") {
            commitEdit((m) => {
                setUseCaseName(m, cur.id, value);
            }, null, { coalesce: `name:uc:usecase:${cur.id}` });
        } else if (cur.type === "boundary") {
            commitEdit((m) => {
                setBoundaryName(m, cur.id, value);
            }, null, { coalesce: `name:uc:boundary:${cur.id}` });
        }
    }

    function onBoundaryChange(value: string): void {
        const node = useCaseNode;
        if (!node) {
            return;
        }
        const id = node.id;
        commitEdit((m) => {
            setUseCaseBoundary(m, id, value === "" ? null : value);
        }, [`usecase:${id}`]);
    }

    function onLabelInput(value: string): void {
        const rel = relation;
        if (!rel) {
            return;
        }
        const id = rel.id;
        commitEdit((m) => {
            setUseCaseRelationLabel(m, id, value);
        }, null, { coalesce: `label:ucrel:${id}` });
    }

    function onKindChange(event: Event): void {
        const select = event.currentTarget as HTMLSelectElement;
        const nextKind = select.value as UseCaseRelationKind;
        const rel = relation;
        if (!rel) {
            return;
        }
        const prevKind = rel.kind;
        const box: { res?: UseCaseRelationResult } = {};
        store.update((m) => {
            box.res = setUseCaseRelationKind(m, rel.id, nextKind);
        });
        const res = box.res;
        if (!res || !res.ok) {
            onToast(tf("toastEdgeKindFailed", { reason: localizeReason(res && !res.ok ? res.reason : "", english) }));
            select.value = prevKind;
        }
    }

    function onEndpointChange(event: Event, which: "from" | "to"): void {
        const select = event.currentTarget as HTMLSelectElement;
        const nextId = select.value;
        const rel = relation;
        if (!rel) {
            return;
        }
        const prevFrom = rel.fromId;
        const prevTo = rel.toId;
        const currentId = which === "from" ? prevFrom : prevTo;
        if (nextId === currentId) {
            return;
        }
        const nextFrom = which === "from" ? nextId : prevFrom;
        const nextTo = which === "to" ? nextId : prevTo;
        const box: { res?: UseCaseRelationEndpointResult } = {};
        store.update((m) => {
            box.res = updateUseCaseRelationEndpoints(m, rel.id, nextFrom, nextTo);
        });
        const res = box.res;
        if (!res) {
            return;
        }
        if (!res.ok) {
            const reason = res.reason;
            if (reason === "关系的起点和终点不能是同一个元素" || reason === "这两个元素之间没有可用的关系类型") {
                onToast(localizeReason(reason, english));
            } else {
                onToast(tf("ucToastModifyFailed", { reason: localizeReason(reason, english) }));
            }
            select.value = currentId;
            return;
        }
        if (res.autoSwitched) {
            onToast(tf("toastAutoSwitched", { kind: ucRelShort(res.autoSwitched.to) }));
        }
    }

    function addNewRelation(): void {
        const cur = selection;
        if (!cur || (cur.type !== "actor" && cur.type !== "usecase") || !uc) {
            return;
        }
        const toId = relBoxTargetValue;
        if (toId === "") {
            onToast(t("ucToastNeedTarget"));
            return;
        }
        const kind = newKind;
        let fromId = cur.id;
        let targetId = toId;
        // usecase → actor association is created in the canonical actor → usecase direction (§20.1.2).
        if (kind === "ASSOCIATION" && cur.type === "usecase" && useCaseNodeKind(uc, toId) === "actor") {
            fromId = toId;
            targetId = cur.id;
        }
        const box: { res?: UseCaseRelationResult } = {};
        store.update((m) => {
            box.res = addUseCaseRelation(m, { kind, fromId, toId: targetId, label: "" });
        });
        const res = box.res;
        if (!res) {
            return;
        }
        if (!res.ok) {
            onToast(tf("toastAddRelationFailed", { reason: localizeReason(res.reason, english) }));
            return;
        }
        relBoxOpen = false;
        newTarget = "";
        newKind = defaultNewKind(selection);
        onSelect({ type: "relation", id: res.relation.id });
        onToast(tf("toastCreatedRelation", { kind: ucRelShort(res.relation.kind) }));
    }
</script>

{#snippet nameField(value: string, invalid: boolean, placeholder: string)}
    <label class="uml-fld">
        <span class="uml-flabel">{t("classifierNameLabel")}</span>
        <input
            bind:this={nameEl}
            class="uml-finput"
            data-bind="uc.name"
            value={value}
            maxlength="40"
            placeholder={placeholder}
            autocomplete="off"
            aria-invalid={invalid ? "true" : "false"}
            oninput={(event) => onNameInput(event.currentTarget.value)}
        />
        <div class="uml-ferr" role="alert" data-testid="name-error" hidden={!invalid}>{t("nameRequired")}</div>
    </label>
{/snippet}

{#snippet relationsSection(nodeId: string, formKind: "actor" | "usecase")}
    <div class="uml-fsec-title">
        {t("relationsLabel")}
        <span class="uml-cnt" data-count="rels">{relatedRelations(nodeId).length}</span>
    </div>
    <div class="uml-rel-list">
        {#if relatedRelations(nodeId).length === 0}
            <span class="uml-fhint">{t("noRelations")}</span>
        {:else}
            {#each relatedRelations(nodeId) as rel (rel.id)}
                {@const info = chipInfo(rel, nodeId)}
                <span
                    class="uml-rel-chip"
                    role="button"
                    tabindex="0"
                    data-rel-chip={rel.id}
                    onclick={() => onSelect({ type: "relation", id: rel.id })}
                    onkeydown={(event) => onChipKeyDown(event, rel.id)}
                >
                    <b>{info.kindShort}</b> {info.arrow} {info.otherName}
                </span>
            {/each}
        {/if}
    </div>
    <button class="uml-btn sm" type="button" data-act="uc-toggle-relbox" aria-expanded={relBoxOpen ? "true" : "false"} onclick={toggleRelBox}>{t("newRelation")}</button>
    {#if relBoxOpen}
        {@const others = otherNodes(nodeId)}
        <div class="uml-iextra" data-testid="new-relation-box">
            <div class="uml-row">
                <label for="uml-uc-newrel-kind">{t("newRelKind")}</label>
                <select
                    id="uml-uc-newrel-kind"
                    data-role="uc-newrel-kind"
                    value={newKind}
                    onchange={(event) => (newKind = event.currentTarget.value as UseCaseRelationKind)}
                >
                    {#each newKindOptions(formKind) as kind (kind)}
                        <option value={kind}>{t(`ucRelLabel.${kind}`)}</option>
                    {/each}
                </select>
            </div>
            <div class="uml-row">
                <label for="uml-uc-newrel-target">{t("newRelTarget")}</label>
                {#if others.length === 0}
                    <select id="uml-uc-newrel-target" data-role="uc-newrel-target" disabled>
                        <option value="">{t("ucNoOtherNodes")}</option>
                    </select>
                {:else}
                    <select
                        id="uml-uc-newrel-target"
                        data-role="uc-newrel-target"
                        value={relBoxTargetValue}
                        onchange={(event) => (newTarget = event.currentTarget.value)}
                    >
                        {#each others as item (item.id)}
                            <option value={item.id}>{nodeOptionLabel(item.kind, item.name)}</option>
                        {/each}
                    </select>
                {/if}
            </div>
            <div class="uml-row end">
                <button class="uml-btn sm" type="button" data-act="uc-cancel-relbox" onclick={() => (relBoxOpen = false)}>{t("confirmCancel")}</button>
                <button class="uml-btn sm primary" type="button" data-act="uc-add-rel-confirm" disabled={others.length === 0} onclick={addNewRelation}>
                    {t("newRelConfirm")}
                </button>
            </div>
            <span class="uml-fhint">{t("ucNewRelHint")}</span>
        </div>
    {/if}
{/snippet}

{#if actor}
    {@const item = actor}
    <div class="uml-fhead">
        <div class="uml-fkind"><span class="uml-pill uc-actor">{t("pillUcActor")}</span> {t("actorWord")}</div>
        <div class="uml-ftitle" data-testid="form-title">{actorTreeName(item)}</div>
    </div>
    <div class="uml-fbody">
        {@render nameField(item.name, nameInvalid, t("ucActorNamePlaceholder"))}
        {@render relationsSection(item.id, "actor")}
        <div class="uml-ffoot">
            <button class="uml-btn sm" type="button" data-act="uc-dup-actor" onclick={() => onDuplicate("actor", item.id)}>{t("duplicate")}</button>
            <span class="uml-grow"></span>
            <button class="uml-btn sm danger" type="button" data-act="uc-del-actor" aria-keyshortcuts="Delete" onclick={() => onDeleteActor(item.id)}>
                {t("deleteUcActorTitle")}
            </button>
        </div>
    </div>
{:else if useCaseNode}
    {@const item = useCaseNode}
    <div class="uml-fhead">
        <div class="uml-fkind"><span class="uml-pill uc-usecase">{t("pillUcUseCase")}</span> {t("useCaseWord")}</div>
        <div class="uml-ftitle" data-testid="form-title">{useCaseTreeName(item)}</div>
    </div>
    <div class="uml-fbody">
        {@render nameField(item.name, nameInvalid, t("ucUseCaseNamePlaceholder"))}
        <label class="uml-fld">
            <span class="uml-flabel">{t("useCaseBoundaryOf")}</span>
            <select class="uml-fselect" data-bind-change="uc.boundaryId" value={item.boundaryId ?? ""} onchange={(event) => onBoundaryChange(event.currentTarget.value)}>
                <option value="">{t("ucUnassignedBoundaryOption")}</option>
                {#each uc?.boundaries ?? [] as b (b.id)}
                    <option value={b.id}>{boundaryTreeName(b)}</option>
                {/each}
            </select>
        </label>
        {@render relationsSection(item.id, "usecase")}
        <div class="uml-ffoot">
            <button class="uml-btn sm" type="button" data-act="uc-dup-usecase" onclick={() => onDuplicate("usecase", item.id)}>{t("duplicate")}</button>
            <span class="uml-grow"></span>
            <button class="uml-btn sm danger" type="button" data-act="uc-del-usecase" aria-keyshortcuts="Delete" onclick={() => onDeleteUseCase(item.id)}>
                {t("deleteUcUseCaseTitle")}
            </button>
        </div>
    </div>
{:else if boundary}
    {@const item = boundary}
    <div class="uml-fhead">
        <div class="uml-fkind"><span class="uml-pill uc-boundary">{t("pillUcBoundary")}</span> {t("boundaryWord")}</div>
        <div class="uml-ftitle" data-testid="form-title">{boundaryTreeName(item)}</div>
    </div>
    <div class="uml-fbody">
        {@render nameField(item.name, nameInvalid, t("ucBoundaryNamePlaceholder"))}
        <div class="uml-fstat" data-testid="uc-boundary-stats">{tf("ucBoundaryStats", { n: boundaryUseCaseCount(model, item.id) })}</div>
        <div class="uml-fsec-title">{t("ucCreateInsideBoundary")}</div>
        <div class="uml-btn-row">
            <button class="uml-btn sm" type="button" data-act="uc-add-usecase-here" onclick={() => onAddUseCaseHere(item.id)}>{t("ucAddUseCase")}</button>
        </div>
        <div class="uml-ffoot">
            <button class="uml-btn sm danger" type="button" data-act="uc-del-boundary" aria-keyshortcuts="Delete" onclick={() => onDeleteBoundary(item.id)}>
                {t("deleteUcBoundaryTitle")}
            </button>
        </div>
    </div>
{:else if relation && uc}
    {@const item = relation}
    {@const ucd = uc}
    <div class="uml-fhead">
        <div class="uml-fkind"><span class="uml-pill rel">{t("pillRelation")}</span> {ucRelShort(item.kind)}</div>
        <div class="uml-ftitle" data-testid="form-title">{ucNodeTreeName(ucd, item.fromId)} {ucRelGlyph(item.kind)} {ucNodeTreeName(ucd, item.toId)}</div>
    </div>
    <div class="uml-fbody">
        <label class="uml-fld">
            <span class="uml-flabel">{t("relationKindLabel")}</span>
            <select class="uml-fselect" data-bind-change="uc.kind" value={item.kind} onchange={onKindChange}>
                {#each relationKindOptions as kind (kind)}
                    <option value={kind}>{t(`ucRelLabel.${kind}`)}</option>
                {/each}
            </select>
        </label>
        <label class="uml-fld">
            <span class="uml-flabel">{t("relationFrom")}</span>
            <select class="uml-fselect" data-bind-change="uc.from" value={item.fromId} onchange={(event) => onEndpointChange(event, "from")}>
                {#each endpointNodes() as node (node.id)}
                    <option value={node.id}>{nodeOptionLabel(node.kind, node.name)}</option>
                {/each}
            </select>
        </label>
        <label class="uml-fld">
            <span class="uml-flabel">{t("relationTo")}</span>
            <select class="uml-fselect" data-bind-change="uc.to" value={item.toId} onchange={(event) => onEndpointChange(event, "to")}>
                {#each endpointNodes() as node (node.id)}
                    <option value={node.id}>{nodeOptionLabel(node.kind, node.name)}</option>
                {/each}
            </select>
        </label>
        {#if item.kind === "ASSOCIATION"}
            <label class="uml-fld">
                <span class="uml-flabel">{t("relationLabel")}</span>
                <input
                    class="uml-finput"
                    data-bind="uc.label"
                    value={item.label ?? ""}
                    maxlength="40"
                    placeholder={t("ucRelLabelPlaceholder")}
                    autocomplete="off"
                    oninput={(event) => onLabelInput(event.currentTarget.value)}
                />
            </label>
        {:else}
            <div class="uml-fstat" data-testid="uc-rel-label-note">
                {item.kind === "GENERALIZATION"
                    ? t("ucRelNoLabel")
                    : tf("ucRelFixedStereo", { stereo: item.kind === "INCLUDE" ? "«include»" : "«extend»" })}
            </div>
        {/if}
        {#if (ucd.relations?.length ?? 0) > 1}
            <span class="uml-fhint">{t("ucRelDoubleClickHint")}</span>
        {/if}
        <div class="uml-fstat" data-testid="rel-desc">{t(`ucRelDesc.${item.kind}`)}</div>
        <div class="uml-ffoot">
            <button class="uml-btn sm danger" type="button" data-act="uc-del-edge" aria-keyshortcuts="Delete" onclick={() => onDeleteRelation(item.id)}>
                {t("deleteRelation")}
            </button>
        </div>
    </div>
{:else}
    <div class="uml-form-empty" data-testid="uc-model-info">
        <div class="uml-fe-ico" aria-hidden="true">◧</div>
        <p>{t("ucFormPlaceholderNone")}</p>
    </div>
    <div class="uml-fbody">
        <div class="uml-fsec-title">{t("fsecModelInfo")}</div>
        <label class="uml-fld">
            <span class="uml-flabel">{t("modelNameFieldLabel")}</span>
            <input
                class="uml-finput"
                data-bind="model.name"
                value={model.name}
                maxlength="60"
                placeholder={t("modelNamePlaceholder")}
                autocomplete="off"
                aria-invalid={modelNameInvalid ? "true" : "false"}
                oninput={(event) => onModelName(event.currentTarget.value)}
            />
            <div class="uml-ferr" role="alert" data-testid="model-name-error" hidden={!modelNameInvalid}>{t("modelNameRequired")}</div>
        </label>
        <div class="uml-fstat" data-testid="model-info-stats">
            {tf("ucModelInfoStats", { actors: counts.actors, useCases: counts.useCases, boundaries: counts.boundaries, relations: counts.relations })}
        </div>
        <div class="uml-ffoot">
            <button class="uml-btn sm" type="button" data-act="sample" onclick={onLoadSample}>{t("loadSampleModel")}</button>
            <button class="uml-btn sm danger" type="button" data-act="clear-model" onclick={onClear}>{t("clearModel")}</button>
        </div>
        <span class="uml-fhint" data-testid="uc-view-hint">{t("ucModelInfoViewHint")}</span>
    </div>
{/if}
