<script lang="ts">
    import { onMount, tick } from "svelte";
    import { getLocale, t, tf } from "@/i18n";
    import {
        addAggregate,
        addContext,
        addMember,
        addReference,
        addRelationship,
        addRepository,
        addService,
        deleteSelection,
        duplicateAggregate,
        duplicateContext,
        findEventOwner,
        findRelationship,
        getDeleteImpact,
        moveEntry,
        resolveSelection,
        selectionKey,
        type MovableList,
        type PanelView,
        type Selection
    } from "@/model/ddd/operations";
    import { createSampleModel } from "@/model/ddd/sample";
    import { LIMITS, type Model, type RelationPattern } from "@/model/ddd/types";
    import type { ValidationIssue } from "@/model/ddd/validate";
    import { getLabels } from "@/model/drawio/labels";
    import { previewSelectionKey } from "@/model/drawio/preview";
    import { patternStyle } from "@/model/drawio/styles";
    import { consumeExportRequest, subscribeExportRequest } from "@/stores/exportBus";
    import type { ModelStore } from "@/stores/modelStore";
    import ConfirmDialog from "@/ui/ConfirmDialog.svelte";
    import ExportDialog from "@/ui/ExportDialog.svelte";
    import {
        buildExportDocument,
        contextIdForSelection,
        firstBlockingIssue,
        selectionForIssue,
        viewForSelection
    } from "@/ui/exportFlow";
    import LinkPopover from "@/ui/LinkPopover.svelte";
    import ModelTree from "@/ui/ModelTree.svelte";
    import PreviewSvg from "@/ui/PreviewSvg.svelte";
    import PropertyForm from "@/ui/PropertyForm.svelte";
    import { copyTextToClipboard, saveBlobFile, type SaveDeps } from "@/ui/saveFile";
    import {
        DEFAULT_LINK_PATTERN,
        canLink,
        parseNodeKey,
        performLink,
        popoverTargetExists,
        setLinkLabel,
        setRelationshipPattern,
        swapLinkEnds,
        undoLink,
        type LinkCheck,
        type LinkCreation,
        type LinkDropPoint,
        type LinkNode,
        type LinkPopoverState
    } from "@/ui/linkDrag";

    let {
        store,
        lang,
        saveDeps,
        now
    }: {
        store: ModelStore;
        /** SiYuan UI locale (e.g. "zh_CN" / "en_US"); defaults to the i18n locale. */
        lang?: string;
        /** Test seams for the save channel (Electron anchor download / browser picker). */
        saveDeps?: SaveDeps;
        /** Injectable clock for the mxfile@modified timestamp (tests). */
        now?: () => Date;
    } = $props();

    let storeState = $derived($store);
    const model = $derived(storeState.file.model);
    const labels = $derived(getLabels(lang ?? getLocale()));

    // ---- Panel-local state (never persisted) ----
    let view = $state<PanelView>("map");
    let mapSel = $state<Selection | null>(null);
    let domainSel = $state<Selection | null>(null);
    let domainCtxId = $state("");
    let lastPattern = $state<RelationPattern>(DEFAULT_LINK_PATTERN);
    let popover = $state<LinkPopoverState | null>(null);
    let confirm = $state<{ target: Selection; lines: string[] } | null>(null);
    let toast = $state<{ id: number; message: string } | null>(null);

    // ---- Export dialog state ----
    let exportOpen = $state(false);
    let exportLegend = $state(true);
    let exportBusy = $state(false);
    let exportError = $state("");
    /** XML of the last successful generation; kept for the "copy XML" fallback after a save failure. */
    let exportXml = $state<string | null>(null);

    let toastTimer: ReturnType<typeof setTimeout> | null = null;
    let toastSeq = 0;

    let canvasEl: HTMLElement | undefined = $state();
    let canvasWidth = $state(0);
    let canvasHeight = $state(0);
    let formHostEl: HTMLElement | undefined = $state();

    const resolved = $derived(resolveSelection(model, mapSel, domainSel, domainCtxId));
    const activeSel = $derived(view === "map" ? resolved.mapSel : resolved.domainSel);
    const activeCtxId = $derived(resolved.domainCtxId);
    const selKey = $derived(selectionKey(activeSel));
    const selectedNodeKey = $derived(
        view === "map"
            ? previewSelectionKey("map", resolved.mapSel)
            : previewSelectionKey("domain", resolved.domainSel)
    );

    const previewStrings = $derived({
        unnamedContext: t("unnamedContext", "未命名上下文"),
        emptyDomainHint: t("emptyDomainHint", "还没有聚合 —— 在左侧「聚合」中新建")
    });

    const caption = $derived.by(() => {
        if (view === "map") {
            return t("previewCaptionMap", "实时预览 · 上下文映射（与导出第 1 页一致）");
        }
        const context = model.contexts.find((item) => item.id === activeCtxId);
        const name = (context?.name ?? "").trim() || t("unnamedContext", "未命名上下文");
        return tf("previewCaptionDomain", { name });
    });

    const saveStatus = $derived.by(() => {
        if (storeState.error !== "") {
            return {
                text: t("saveFailedShort", "保存失败"),
                saving: false,
                error: true,
                state: "error"
            };
        }
        if (storeState.saving || storeState.dirty) {
            return {
                text: t("saving", "保存中…"),
                saving: true,
                error: false,
                state: "saving"
            };
        }
        if (storeState.savedAt !== "") {
            return {
                text: tf("savedAt", { time: formatClock(storeState.savedAt) }),
                saving: false,
                error: false,
                state: "saved"
            };
        }
        return {
            text: t("notSavedYet", "尚未保存"),
            saving: false,
            error: false,
            state: "idle"
        };
    });

    function formatClock(iso: string): string {
        const date = new Date(iso);
        if (Number.isNaN(date.getTime())) {
            return iso;
        }
        const pad = (value: number): string => String(value).padStart(2, "0");
        return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
    }

    function update(mutator: (draft: Model) => void): void {
        store.update(mutator);
    }

    // ---- Toast ----

    function showToast(message: string, duration = 2600): void {
        toastSeq += 1;
        const id = toastSeq;
        toast = { id, message };
        if (toastTimer !== null) {
            clearTimeout(toastTimer);
        }
        toastTimer = setTimeout(() => {
            if (toast && toast.id === id) {
                toast = null;
            }
            toastTimer = null;
        }, duration);
    }

    // ---- Popover / confirm / selection helpers ----

    function closePopover(): void {
        if (popover !== null) {
            popover = null;
        }
    }

    function select(sel: Selection): void {
        closePopover();
        if (view === "map") {
            mapSel = sel;
        } else {
            domainSel = sel;
        }
    }

    function handleViewChange(next: PanelView): void {
        if (view === next) {
            return;
        }
        closePopover();
        confirm = null;
        view = next;
    }

    function handleContextChange(id: string): void {
        closePopover();
        domainCtxId = id;
        domainSel = null;
    }

    async function focusFormName(): Promise<void> {
        await tick();
        const input = formHostEl?.querySelector<HTMLInputElement>(".ddd-fin");
        if (input) {
            input.focus();
            input.select?.();
        }
    }

    // ---- Model tree actions ----

    function handleModelName(value: string): void {
        update((draft) => {
            draft.name = value;
        });
    }

    async function handleAddContext(): Promise<void> {
        closePopover();
        const out: { id: string | null } = { id: null };
        update((draft) => {
            out.id = addContext(draft, t("newContextName", "新上下文")).id;
        });
        if (out.id !== null) {
            mapSel = { kind: "context", id: out.id };
            void focusFormName();
        }
    }

    function handleAddRelationship(): void {
        closePopover();
        const out: { id: string | null } = { id: null };
        update((draft) => {
            out.id = addRelationship(draft)?.id ?? null;
        });
        if (out.id !== null) {
            mapSel = { kind: "relationship", id: out.id };
        } else {
            showToast(t("toastAllConnected", "每对上下文之间仅允许 1 条关系，已全部连接"));
        }
    }

    async function handleAddAggregate(): Promise<void> {
        closePopover();
        const ctxId = activeCtxId;
        if (ctxId === "") {
            return;
        }
        const out: { id: string | null } = { id: null };
        update((draft) => {
            out.id = addAggregate(draft, ctxId, t("newAggregateName", "新聚合")).id;
        });
        if (out.id !== null) {
            domainSel = { kind: "aggregate", id: out.id };
            void focusFormName();
        }
    }

    async function handleAddMember(aggId: string, kind: "entity" | "vo" | "event"): Promise<void> {
        closePopover();
        const name =
            kind === "entity"
                ? t("newEntityName", "新实体")
                : kind === "vo"
                  ? t("newValueObjectName", "新值对象")
                  : t("newEventName", "新领域事件");
        const out: { sel: Selection | null } = { sel: null };
        update((draft) => {
            out.sel = addMember(draft, aggId, kind, name);
        });
        if (out.sel !== null) {
            domainSel = out.sel;
            void focusFormName();
        }
    }

    async function handleAddRepository(aggId: string): Promise<void> {
        closePopover();
        const out = { ok: false };
        update((draft) => {
            out.ok = addRepository(draft, aggId, t("newRepositoryName", "新仓储"));
        });
        if (out.ok) {
            domainSel = { kind: "repo", id: "repo", agg: aggId };
            void focusFormName();
        }
    }

    async function handleAddService(): Promise<void> {
        closePopover();
        const ctxId = activeCtxId;
        if (ctxId === "") {
            return;
        }
        const out: { id: string | null } = { id: null };
        update((draft) => {
            out.id = addService(draft, ctxId, t("newServiceName", "新领域服务")).id;
        });
        if (out.id !== null) {
            domainSel = { kind: "service", id: out.id };
            void focusFormName();
        }
    }

    function handleAddReference(): void {
        closePopover();
        const ctxId = activeCtxId;
        if (ctxId === "") {
            return;
        }
        const out: { id: string | null } = { id: null };
        update((draft) => {
            out.id = addReference(draft, ctxId)?.id ?? null;
        });
        if (out.id !== null) {
            domainSel = { kind: "reference", id: out.id };
        } else {
            showToast(t("toastAllReferencePairs", "已有引用覆盖了所有聚合对"));
        }
    }

    function handleMove(list: MovableList, id: string, dir: -1 | 1, aggId?: string): void {
        closePopover();
        update((draft) => {
            moveEntry(draft, activeCtxId, list, id, dir, aggId);
        });
    }

    function handleDuplicate(kind: "context" | "aggregate", id: string): void {
        closePopover();
        const out: { id: string | null } = { id: null };
        if (kind === "context") {
            update((draft) => {
                out.id = duplicateContext(draft, id, {
                    nameSuffix: t("copySuffix", " 副本"),
                    codeSuffix: t("codeCopySuffix", "Copy"),
                    fallbackName: t("unnamed", "未命名")
                });
            });
            if (out.id !== null) {
                mapSel = { kind: "context", id: out.id };
            }
        } else {
            update((draft) => {
                out.id = duplicateAggregate(draft, id, {
                    nameSuffix: t("copySuffix", " 副本"),
                    fallbackName: t("unnamedAggregate", "未命名聚合")
                });
            });
            if (out.id !== null) {
                domainSel = { kind: "aggregate", id: out.id };
            }
        }
    }

    // ---- Delete confirmation ----

    function buildConfirmLines(sel: Selection): string[] {
        const impact = getDeleteImpact(model, sel);
        const unnamed = t("unnamed", "未命名");
        const name = impact.name.trim() || unnamed;
        switch (sel.kind) {
            case "context":
                return [
                    tf("deleteContextQ", { name }),
                    tf("deleteContextDetail", {
                        aggregates: impact.aggregates,
                        services: impact.services,
                        relationships: impact.relationships
                    })
                ];
            case "relationship": {
                const relationship = findRelationship(model, sel.id);
                const arrow = patternStyle(relationship?.pattern ?? "").directed ? "→" : "↔";
                return [
                    tf("deleteRelationshipQ", {
                        from: (impact.fromName ?? "").trim() || unnamed,
                        to: (impact.toName ?? "").trim() || unnamed,
                        arrow
                    })
                ];
            }
            case "aggregate": {
                const repo = impact.hasRepository ? t("deleteAggregateRepo", "、仓储") : "";
                return [
                    tf("deleteAggregateQ", { name }),
                    tf("deleteAggregateDetail", {
                        entities: impact.entities,
                        valueObjects: impact.valueObjects,
                        events: impact.events,
                        repo
                    })
                ];
            }
            case "entity":
                return [tf("deleteEntityQ", { name })];
            case "vo":
                return [tf("deleteValueObjectQ", { name })];
            case "event":
                return [tf("deleteEventQ", { name })];
            case "repo":
                return [tf("deleteRepositoryQ", { name })];
            case "service":
                return [tf("deleteServiceQ", { name })];
            case "reference": {
                const lines = [t("deleteReferenceQ", "删除这条聚合间引用？")];
                if ((impact.fromName ?? "") !== "" || (impact.toName ?? "") !== "") {
                    lines.push(
                        tf("deleteReferenceDetail", {
                            from: (impact.fromName ?? "").trim() || t("unnamedAggregate", "未命名聚合"),
                            to: (impact.toName ?? "").trim() || t("unnamedAggregate", "未命名聚合")
                        })
                    );
                }
                return lines;
            }
        }
    }

    function handleRequestDelete(sel: Selection): void {
        closePopover();
        confirm = { target: sel, lines: buildConfirmLines(sel) };
    }

    function handleConfirmDelete(): void {
        if (!confirm) {
            return;
        }
        const target = confirm.target;
        confirm = null;
        update((draft) => {
            deleteSelection(draft, target);
        });
        if (popover && !popoverTargetExists(store.getState().file.model, popover)) {
            popover = null;
        }
    }

    function handleConfirmCancel(): void {
        confirm = null;
    }

    function handleLoadSample(): void {
        closePopover();
        store.replaceModel(createSampleModel());
        domainCtxId = "ctx-order";
        mapSel = { kind: "context", id: "ctx-order" };
        domainSel = { kind: "aggregate", id: "agg-order" };
        showToast(t("toastSampleLoaded", "已加载示例模型"));
    }

    // ---- Preview interactions ----

    function checkLink(source: LinkNode, target: LinkNode): LinkCheck {
        return canLink(view, source, target, model, activeCtxId);
    }

    function handlePreviewNodeSelect(key: string): void {
        const node = parseNodeKey(key);
        if (!node) {
            return;
        }
        closePopover();
        if (node.type === "ctx") {
            mapSel = { kind: "context", id: node.id };
            return;
        }
        if (node.type === "agg") {
            domainSel = { kind: "aggregate", id: node.id };
            return;
        }
        if (node.type === "svc") {
            domainSel = { kind: "service", id: node.id };
            return;
        }
        const owner = findEventOwner(model, node.id);
        if (owner) {
            domainSel = { kind: "event", id: node.id, agg: owner.id };
        }
    }

    function handleLinkDrop(source: LinkNode, target: LinkNode | null, drop: LinkDropPoint): void {
        if (!target) {
            showToast(t("toastLinkDropBlank", "拖到另一个节点上松开即可连线"));
            return;
        }
        const check = canLink(view, source, target, model, activeCtxId);
        if (!check.ok) {
            showToast(t(`linkError.${check.code}`, check.reason));
            return;
        }
        const rect = canvasEl?.getBoundingClientRect();
        const x = rect ? drop.clientX - rect.left : 0;
        const y = rect ? drop.clientY - rect.top : 0;
        const out: { creation: LinkCreation | null } = { creation: null };
        update((draft) => {
            out.creation = performLink(draft, check, { lastPattern, target: { x, y } });
        });
        const creation = out.creation;
        if (!creation) {
            return;
        }
        const info = creation.toast;
        if (creation.popover.kind === "relationship") {
            mapSel = creation.selection;
            showToast(
                tf("toastLinkRelationship", {
                    from: info.fromName || t("unnamedContext", "未命名上下文"),
                    to: info.toName || t("unnamedContext", "未命名上下文")
                })
            );
        } else if (creation.popover.kind === "reference") {
            domainSel = creation.selection;
            showToast(
                tf("toastLinkReference", {
                    from: info.fromName || t("unnamedAggregate", "未命名聚合"),
                    to: info.toName || t("unnamedAggregate", "未命名聚合")
                })
            );
        } else {
            domainSel = creation.selection;
            if (info.anchored) {
                showToast(
                    tf("toastLinkUse", {
                        service: info.fromName || t("lpServiceFallback", "领域服务"),
                        aggregate: info.toName || t("lpAggregateFallback", "聚合")
                    })
                );
            } else {
                showToast(
                    tf("toastLinkUseNonAnchor", {
                        anchor: info.anchorName || t("lpAggregateFallback", "聚合")
                    })
                );
            }
        }
        popover = creation.popover;
    }

    function handlePopoverPattern(pattern: RelationPattern): void {
        if (!popover) {
            return;
        }
        const current = popover;
        lastPattern = pattern;
        update((draft) => {
            setRelationshipPattern(draft, current.id, pattern);
        });
    }

    function handlePopoverSwap(): void {
        if (!popover) {
            return;
        }
        const current = popover;
        update((draft) => {
            swapLinkEnds(draft, current);
        });
    }

    function handlePopoverLabel(value: string): void {
        if (!popover) {
            return;
        }
        const current = popover;
        update((draft) => {
            setLinkLabel(draft, current, value);
        });
    }

    function handlePopoverUndo(): void {
        if (!popover) {
            return;
        }
        const current = popover;
        popover = null;
        update((draft) => {
            undoLink(draft, current);
        });
        showToast(t("toastLinkUndone", "已撤销这条连线"));
    }

    function handlePopoverDone(): void {
        closePopover();
    }

    // ---- Export flow (product plan v4 §4 / technical plan v1.5 §4.5) ----

    /** Selects the model object behind a validation issue (switching view / context when needed). */
    function locateIssue(issue: ValidationIssue): void {
        const target = selectionForIssue(model, issue);
        if (!target) {
            return;
        }
        const nextView = viewForSelection(target);
        view = nextView;
        confirm = null;
        popover = null;
        if (nextView === "map") {
            mapSel = target;
            return;
        }
        const ctxId = contextIdForSelection(model, target);
        if (ctxId !== null) {
            domainCtxId = ctxId;
        }
        domainSel = target;
    }

    function openExportDialog(): void {
        closePopover();
        confirm = null;
        if (model.contexts.length === 0) {
            showToast(t("exportDisabledNoContext", "先添加至少 1 个限界上下文"));
            return;
        }
        // Export gate: hard validation errors block the export and locate the first one.
        const firstIssue = firstBlockingIssue(model);
        if (firstIssue) {
            locateIssue(firstIssue);
            showToast(tf("exportBlockedErrors", { message: firstIssue.message }));
            return;
        }
        exportError = "";
        exportXml = null;
        exportLegend = true; // legend is on by default each time the dialog opens
        exportOpen = true;
    }

    function handleExportRequest(): void {
        openExportDialog();
    }

    function handleExportClose(): void {
        if (exportBusy) {
            return;
        }
        exportOpen = false;
        exportError = "";
    }

    async function handleRunExport(): Promise<void> {
        if (exportBusy) {
            return;
        }
        exportError = "";
        exportBusy = true;
        try {
            const built = buildExportDocument(model, {
                includeLegend: exportLegend,
                lang: labels.lang,
                now: now?.()
            });
            if (!built.ok) {
                exportBusy = false;
                if (built.code === "INVALID_MODEL" && built.firstIssue) {
                    exportOpen = false;
                    locateIssue(built.firstIssue);
                    showToast(tf("exportBlockedErrors", { message: built.message }));
                    return;
                }
                exportError = built.message;
                return;
            }
            exportXml = built.xml;
            const blob = new Blob([built.xml], { type: "application/xml;charset=utf-8" });
            const result = await saveBlobFile(
                built.fileName,
                blob,
                { mimeType: "application/xml;charset=utf-8", extension: ".drawio", description: "Draw.io" },
                saveDeps
            );
            exportBusy = false;
            if (result === "saved") {
                exportOpen = false;
                showToast(labels.toastExported(built.fileName, built.pageCount), 4000);
            }
            // "cancelled" (browser picker): treated as not exported — no error, model unchanged, dialog stays open.
        } catch (error) {
            exportBusy = false;
            exportError = error instanceof Error ? error.message : String(error);
        }
    }

    async function handleCopyXml(): Promise<void> {
        if (exportXml === null) {
            return;
        }
        const copied = await copyTextToClipboard(exportXml);
        showToast(
            copied
                ? t("exportCopiedXml", "已复制 XML，可粘贴保存为 .drawio")
                : t("exportCopyFailed", "复制失败，请手动复制")
        );
    }

    // ---- Global keys / cleanup ----

    function onWindowKeydown(event: KeyboardEvent): void {
        if (event.key !== "Escape") {
            return;
        }
        if (exportOpen) {
            if (!exportBusy) {
                event.preventDefault();
                exportOpen = false;
                exportError = "";
            }
            return;
        }
        if (confirm) {
            event.preventDefault();
            confirm = null;
            return;
        }
        if (popover) {
            event.preventDefault();
            popover = null;
        }
    }

    onMount(() => {
        window.addEventListener("keydown", onWindowKeydown);
        const unsubscribeExport = subscribeExportRequest(() => {
            if (consumeExportRequest()) {
                handleExportRequest();
            }
        });
        // A request issued before the panel mounted (command → openTab) is picked up here.
        if (consumeExportRequest()) {
            handleExportRequest();
        }
        return () => {
            unsubscribeExport();
            window.removeEventListener("keydown", onWindowKeydown);
            if (toastTimer !== null) {
                clearTimeout(toastTimer);
                toastTimer = null;
            }
        };
    });
</script>

<div class="ddd-model-panel" data-testid="model-panel" data-view={view}>
    <header class="ddd-pbar">
        <div class="ddd-pbrand">
            <span class="ddd-pappicon" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="16" height="16">
                    <path d="M12 2.8 20 7.4v9.2L12 21.2 4 16.6V7.4z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" />
                    <circle cx="12" cy="12" r="2.4" fill="currentColor" />
                    <path d="M12 9.6V5.6M14 13.2l3.4 2M10 13.2l-3.4 2" stroke="currentColor" stroke-width="1.4" fill="none" />
                </svg>
            </span>
            <span class="ddd-pappname">{t("panelTitle", "DDD 建模")}</span>
            <span class="ddd-psep" aria-hidden="true">/</span>
            <input
                class="ddd-pmodel"
                data-testid="model-name"
                type="text"
                maxlength={LIMITS.modelName}
                value={model.name}
                placeholder={t("modelNamePlaceholder", "未命名模型")}
                title={t("modelNameAria", "模型名称（也是导出文件名）")}
                aria-label={t("modelNameAria", "模型名称（也是导出文件名）")}
                oninput={(event) => handleModelName(event.currentTarget.value)}
            />
        </div>
        <div class="ddd-pseg" role="tablist" aria-label={t("viewsAria", "视图")}>
            <button
                class="ddd-psegbtn"
                class:on={view === "map"}
                type="button"
                role="tab"
                aria-selected={view === "map"}
                data-testid="view-map"
                onclick={() => handleViewChange("map")}
            >{t("viewMap", "上下文映射")}</button>
            <button
                class="ddd-psegbtn"
                class:on={view === "domain"}
                type="button"
                role="tab"
                aria-selected={view === "domain"}
                data-testid="view-domain"
                onclick={() => handleViewChange("domain")}
            >{t("viewDomain", "领域模型")}</button>
        </div>
        <div class="ddd-pright">
            <span
                class="ddd-psave"
                class:is-saving={saveStatus.saving}
                class:is-error={saveStatus.error}
                data-testid="save-status"
                data-state={saveStatus.state}
                title={saveStatus.error ? storeState.error : undefined}
            >{saveStatus.text}</span>
            <button
                class="ddd-btn primary ddd-export-btn"
                data-testid="export-button"
                type="button"
                disabled={model.contexts.length === 0}
                title={model.contexts.length === 0 ? t("exportDisabledNoContext", "先添加至少 1 个限界上下文") : undefined}
                onclick={openExportDialog}
            >{t("exportButton", "导出 .drawio")}</button>
        </div>
    </header>

    {#if storeState.loadWarning !== "" || storeState.conflict !== "" || storeState.error !== ""}
        <div class="ddd-banners">
            {#if storeState.loadWarning !== ""}
                <div class="ddd-banner is-warn" role="status" data-testid="banner-load-warning">{storeState.loadWarning}</div>
            {/if}
            {#if storeState.conflict !== ""}
                <div class="ddd-banner is-warn" role="status" data-testid="banner-conflict">{storeState.conflict}</div>
            {/if}
            {#if storeState.error !== ""}
                <div class="ddd-banner is-error" role="alert" data-testid="banner-save-error">{storeState.error}</div>
            {/if}
        </div>
    {/if}

    <div class="ddd-pbody">
        <ModelTree
            {model}
            {view}
            {labels}
            mapSel={resolved.mapSel}
            domainSel={resolved.domainSel}
            domainCtxId={activeCtxId}
            onSelect={select}
            onMove={handleMove}
            onAddContext={() => void handleAddContext()}
            onAddRelationship={handleAddRelationship}
            onAddAggregate={() => void handleAddAggregate()}
            onAddMember={(aggId, kind) => void handleAddMember(aggId, kind)}
            onAddRepository={(aggId) => void handleAddRepository(aggId)}
            onAddReference={handleAddReference}
            onAddService={() => void handleAddService()}
            onDuplicate={handleDuplicate}
            onRequestDelete={handleRequestDelete}
            onContextChange={handleContextChange}
        />

        <main
            class="ddd-canvas"
            bind:this={canvasEl}
            bind:clientWidth={canvasWidth}
            bind:clientHeight={canvasHeight}
            data-testid="canvas"
        >
            {#if model.contexts.length === 0}
                <div class="ddd-ponboard" data-testid="empty-state">
                    <div class="ddd-poicon" aria-hidden="true">✦</div>
                    <h4>{t("emptyPreviewTitle", "还没有模型内容")}</h4>
                    <p>{t("emptyPreviewText", "从第一个限界上下文开始，或加载示例模型看看导出效果。")}</p>
                    <div class="ddd-poacts">
                        <button class="ddd-btn primary" type="button" data-testid="empty-add-context" onclick={() => void handleAddContext()}>
                            {t("emptyCreateContext", "＋ 新建第一个上下文")}
                        </button>
                        <button class="ddd-btn" type="button" data-testid="empty-load-sample" onclick={handleLoadSample}>
                            {t("loadSample", "加载示例模型")}
                        </button>
                    </div>
                </div>
            {:else}
                <div class="ddd-pcanvas-cap" data-testid="preview-caption">{caption}</div>
                <PreviewSvg
                    {model}
                    {view}
                    domainCtxId={activeCtxId}
                    {labels}
                    selectedKey={selectedNodeKey}
                    {checkLink}
                    onSelectNode={handlePreviewNodeSelect}
                    onLinkDrop={handleLinkDrop}
                    onBlankPointerDown={closePopover}
                    strings={previewStrings}
                />
            {/if}

            {#if popover}
                <LinkPopover
                    popover={popover}
                    {model}
                    {labels}
                    {canvasWidth}
                    {canvasHeight}
                    onPattern={handlePopoverPattern}
                    onSwap={handlePopoverSwap}
                    onLabel={handlePopoverLabel}
                    onUndo={handlePopoverUndo}
                    onDone={handlePopoverDone}
                />
            {/if}

            <div class="ddd-toast" class:show={toast !== null} role="status" aria-live="polite" data-testid="toast">
                {toast?.message ?? ""}
            </div>
        </main>

        <aside
            class="ddd-form"
            bind:this={formHostEl}
            aria-label={t("formAria", "属性表单")}
            data-testid="form-host"
            onpointerdown={closePopover}
        >
            {#key `${selKey}:${view}`}
                <PropertyForm
                    {model}
                    sel={activeSel}
                    {labels}
                    update={update}
                    onRequestDelete={handleRequestDelete}
                    onDuplicate={handleDuplicate}
                    onToast={showToast}
                />
            {/key}
        </aside>
    </div>

    {#if confirm}
        <ConfirmDialog
            title={t("confirmTitle", "确认删除")}
            lines={confirm.lines}
            onConfirm={handleConfirmDelete}
            onCancel={handleConfirmCancel}
        />
    {/if}

    {#if exportOpen}
        <ExportDialog
            {model}
            {labels}
            includeLegend={exportLegend}
            busy={exportBusy}
            error={exportError}
            canCopyXml={exportXml !== null}
            onToggleLegend={(checked) => {
                exportLegend = checked;
            }}
            onExport={() => void handleRunExport()}
            onCopyXml={() => void handleCopyXml()}
            onClose={handleExportClose}
        />
    {/if}
</div>
