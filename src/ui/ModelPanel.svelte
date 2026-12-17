<script lang="ts">
    import { onMount, tick } from "svelte";
    import { isEnglish, t, tf } from "@/i18n";
    import { computeClassLayout } from "@/model/drawio/classLayout";
    import {
        checkExportGate,
        exportClassDiagram,
        type ClassExportResult
    } from "@/model/drawio/classExport";
    import {
        addClassifier,
        addPackage,
        addRelation,
        classifierDeleteImpact,
        clearLayoutOverrides,
        contextPackageId,
        deleteClassifier,
        deletePackage,
        deleteRelation,
        duplicateClassifier,
        moveClassifier,
        packageStats,
        setClassifierLayoutOverride,
        setPackageLayoutOverride,
        type RelationResult,
        type Selection
    } from "@/model/uml/operations";
    import { createSampleModel } from "@/model/uml/sample";
    import { createEmptyModel, type ClassifierLayoutOverride, type PackageLayoutOverride } from "@/model/uml/types";
    import type { ValidationIssue } from "@/model/uml/validate";
    import { consumeExportRequest, subscribeExportRequest } from "@/stores/exportBus";
    import type { ModelStore } from "@/stores/modelStore";
    import ClassifierForm from "@/ui/ClassifierForm.svelte";
    import ClassPreview from "@/ui/ClassPreview.svelte";
    import ConfirmDialog from "@/ui/ConfirmDialog.svelte";
    import ExportDialog from "@/ui/ExportDialog.svelte";
    import HelpDialog from "@/ui/HelpDialog.svelte";
    import ModelInfoForm from "@/ui/ModelInfoForm.svelte";
    import ModelTree from "@/ui/ModelTree.svelte";
    import PackageForm from "@/ui/PackageForm.svelte";
    import RelationForm from "@/ui/RelationForm.svelte";
    import { classifierChipName, classifierTreeName, packageTreeName, relShort } from "@/ui/display";
    import { localizeReason } from "@/ui/reasonI18n";
    import { copyTextToClipboard, saveBlobFile, type SaveDeps } from "@/ui/saveFile";
    import { ZOOM_MAX, ZOOM_MIN, clampZoom, fitZoom, stepZoom, wheelZoom, zoomPercent } from "@/ui/zoom";

    let {
        store,
        saveDeps,
        now
    }: {
        store: ModelStore;
        lang?: string;
        /** Test seams for the save channel (Electron anchor download / browser picker). */
        saveDeps?: SaveDeps;
        /** Injectable clock for the mxfile@modified timestamp (tests). */
        now?: () => Date;
    } = $props();

    let storeState = $derived($store);
    const model = $derived(storeState.file.model);
    const english = isEnglish();

    let selection = $state<Selection | null>(null);
    let confirmState = $state<{ title: string; lines: string[]; confirmLabel?: string; onConfirm: () => void } | null>(null);
    let exportState = $state<ClassExportResult | null>(null);
    let exportError = $state("");
    let exportBusy = $state(false);
    let helpOpen = $state(false);
    let noticeDismissed = $state(false);
    let toastMsg = $state("");
    let toastTimer: ReturnType<typeof setTimeout> | null = null;
    let packageForm: any = $state();
    let classifierForm: any = $state();
    /** Pure view state: canvas zoom (default 100%), never written to the model or exported. */
    let zoom = $state(1);
    let scrollEl: HTMLDivElement | undefined = $state();
    let lastWheelAt = 0;

    const selectedPackage = $derived(selection?.type === "package" ? model.packages.find((item) => item.id === selection?.id) ?? null : null);
    const selectedClassifier = $derived(
        selection?.type === "classifier" ? model.classifiers.find((item) => item.id === selection?.id) ?? null : null
    );
    const selectedRelation = $derived(selection?.type === "relation" ? model.relations.find((item) => item.id === selection?.id) ?? null : null);
    const isEmptyModel = $derived(model.packages.length === 0 && model.classifiers.length === 0);
    const hasManualLayout = $derived(
        Object.keys(model.layout?.packages ?? {}).length > 0 || Object.keys(model.layout?.classifiers ?? {}).length > 0
    );
    const zoomPct = $derived(zoomPercent(zoom));
    const zoomAtMin = $derived(zoom <= ZOOM_MIN + 1e-6);
    const zoomAtMax = $derived(zoom >= ZOOM_MAX - 1e-6);

    const layoutSize = $derived.by(() => {
        const layout = computeClassLayout(model, english ? "en" : "zh");
        return { w: layout.width, h: layout.height };
    });

    const noticeText = $derived(storeState.loadWarning || storeState.notice || (storeState.conflict ? t("conflictNotice") : ""));

    const saveState = $derived(storeState.error ? "error" : storeState.saving ? "saving" : storeState.savedAt ? "saved" : storeState.dirty ? "dirty" : "idle");
    const saveText = $derived.by(() => {
        if (storeState.error) {
            return t("saveFailedShort");
        }
        if (storeState.saving) {
            return t("saving");
        }
        if (storeState.savedAt) {
            return tf("savedAt", { time: formatTime(storeState.savedAt) });
        }
        if (storeState.dirty) {
            return t("unsaved");
        }
        return t("notSavedYet");
    });

    function formatTime(iso: string): string {
        const date = new Date(iso);
        if (Number.isNaN(date.getTime())) {
            return "";
        }
        const pad = (value: number): string => String(value).padStart(2, "0");
        return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
    }

    function showToast(message: string, ms = 2600): void {
        toastMsg = message;
        if (toastTimer !== null) {
            clearTimeout(toastTimer);
        }
        toastTimer = setTimeout(() => {
            toastMsg = "";
            toastTimer = null;
        }, ms);
    }

    function askConfirm(title: string, lines: string[], onConfirm: () => void, confirmLabel?: string): void {
        confirmState = { title, lines, confirmLabel, onConfirm };
    }

    function onConfirmOk(): void {
        const pending = confirmState;
        confirmState = null;
        pending?.onConfirm();
    }

    function onConfirmCancel(): void {
        confirmState = null;
    }

    function onWindowKeydown(event: KeyboardEvent): void {
        if (event.key === "Escape") {
            if (confirmState) {
                event.preventDefault();
                confirmState = null;
                return;
            }
            if (exportState) {
                event.preventDefault();
                closeExportDialog();
                return;
            }
            if (helpOpen) {
                event.preventDefault();
                helpOpen = false;
            }
            return;
        }
        // Ctrl/⌘ + = / - / 0 zoom shortcuts; ignored while any dialog is open (spec v1.2 §2.8).
        if (!(event.ctrlKey || event.metaKey)) {
            return;
        }
        if (confirmState || exportState || helpOpen || isEmptyModel) {
            return;
        }
        if (event.key === "=" || event.key === "+") {
            event.preventDefault();
            void zoomStep(1);
        } else if (event.key === "-" || event.key === "_") {
            event.preventDefault();
            void zoomStep(-1);
        } else if (event.key === "0") {
            event.preventDefault();
            void zoomReset100();
        }
    }

    // ---- Canvas zoom (pure view state, spec v1.2 §2.8 / #25 §4) ----

    function viewportCenter(): { x: number; y: number } {
        if (!scrollEl) {
            return { x: 0, y: 0 };
        }
        const rect = scrollEl.getBoundingClientRect();
        return { x: rect.left + scrollEl.clientWidth / 2, y: rect.top + scrollEl.clientHeight / 2 };
    }

    function svgInScroller(): SVGSVGElement | null {
        return scrollEl ? (scrollEl.querySelector(".uml-diagram") as SVGSVGElement | null) : null;
    }

    async function applyZoom(next: number, anchor?: { x: number; y: number }): Promise<void> {
        const target = clampZoom(next);
        const scroll = scrollEl;
        const svg = svgInScroller();
        let before: { x: number; y: number } | null = null;
        if (anchor && svg && zoom > 0) {
            const rect = svg.getBoundingClientRect();
            if (rect.width > 0) {
                before = { x: (anchor.x - rect.left) / zoom, y: (anchor.y - rect.top) / zoom };
            }
        }
        zoom = target;
        if (anchor && before && scroll) {
            await tick();
            const svgAfter = svgInScroller();
            if (!svgAfter) {
                return;
            }
            const rectAfter = svgAfter.getBoundingClientRect();
            const cur = { x: (anchor.x - rectAfter.left) / target, y: (anchor.y - rectAfter.top) / target };
            scroll.scrollLeft += (before.x - cur.x) * target;
            scroll.scrollTop += (before.y - cur.y) * target;
        }
    }

    async function zoomStep(direction: 1 | -1, anchor?: { x: number; y: number }): Promise<void> {
        if (isEmptyModel) {
            return;
        }
        const next = stepZoom(zoom, direction);
        if (Math.abs(next - zoom) < 1e-6) {
            return;
        }
        await applyZoom(next, anchor ?? viewportCenter());
    }

    function zoomWheelStep(direction: 1 | -1, anchor: { x: number; y: number }): void {
        if (isEmptyModel) {
            return;
        }
        const next = wheelZoom(zoom, direction);
        if (Math.abs(next - zoom) < 1e-6) {
            return;
        }
        void applyZoom(next, anchor);
    }

    async function zoomReset100(): Promise<void> {
        if (isEmptyModel || Math.abs(zoom - 1) < 0.001) {
            return;
        }
        await applyZoom(1, viewportCenter());
    }

    async function zoomFit(): Promise<void> {
        if (isEmptyModel || !scrollEl) {
            return;
        }
        const fit = fitZoom(layoutSize.w, layoutSize.h, scrollEl.clientWidth, scrollEl.clientHeight);
        await applyZoom(fit);
        if (scrollEl) {
            scrollEl.scrollLeft = 0;
            scrollEl.scrollTop = 0;
        }
        showToast(tf("zoomFitToast", { pct: zoomPercent(zoom) }), 1800);
    }

    function onCanvasWheel(event: WheelEvent): void {
        if (!(event.ctrlKey || event.metaKey)) {
            return;
        }
        event.preventDefault();
        if (isEmptyModel) {
            return;
        }
        const nowMs = Date.now();
        if (nowMs - lastWheelAt < 40) {
            return;
        }
        lastWheelAt = nowMs;
        zoomWheelStep(event.deltaY < 0 ? 1 : -1, { x: event.clientX, y: event.clientY });
    }

    function setSelection(next: Selection | null): void {
        selection = next;
    }

    function onModelName(value: string): void {
        store.update((m) => {
            m.name = value;
        });
    }

    async function focusFormName(kind: "package" | "classifier"): Promise<void> {
        await tick();
        if (kind === "package") {
            packageForm?.focusName?.();
        } else {
            classifierForm?.focusName?.();
        }
    }

    function addTopPackage(): void {
        const box: { id: string } = { id: "" };
        store.update((m) => {
            const created = addPackage(m, null, t("newPackageName"));
            if (created) {
                box.id = created.id;
            }
        });
        if (box.id === "") {
            return;
        }
        selection = { type: "package", id: box.id };
        void focusFormName("package");
    }

    function createClassifierIn(packageId: string | null, kind: "class" | "interface"): void {
        const box: { id: string } = { id: "" };
        store.update((m) => {
            const created = addClassifier(m, kind, packageId, kind === "interface" ? t("newInterfaceName") : t("newClassName"));
            if (created) {
                box.id = created.id;
            }
        });
        if (box.id === "") {
            return;
        }
        selection = { type: "classifier", id: box.id };
        void focusFormName("classifier");
    }

    function addClassInContext(): void {
        createClassifierIn(contextPackageId(model, selection), "class");
    }

    function addInterfaceInContext(): void {
        createClassifierIn(contextPackageId(model, selection), "interface");
    }

    function addFirstClass(): void {
        createClassifierIn(null, "class");
    }

    function onPackageAddChild(kind: "class" | "interface" | "package"): void {
        if (!selectedPackage) {
            return;
        }
        if (kind === "package") {
            const parentId = selectedPackage.id;
            const box: { id: string } = { id: "" };
            store.update((m) => {
                const created = addPackage(m, parentId, t("newSubpackageName"));
                if (created) {
                    box.id = created.id;
                }
            });
            if (box.id !== "") {
                selection = { type: "package", id: box.id };
                void focusFormName("package");
            }
            return;
        }
        createClassifierIn(selectedPackage.id, kind);
    }

    function doLoadSample(): void {
        store.replaceModel(createSampleModel());
        selection = null;
        zoom = 1;
        showToast(t("toastSampleLoaded"));
    }

    function requestLoadSample(): void {
        if (isEmptyModel) {
            doLoadSample();
            return;
        }
        askConfirm(t("sampleConfirmTitle"), [t("sampleConfirmLine")], doLoadSample);
    }

    function doClearModel(): void {
        store.replaceModel(createEmptyModel());
        selection = null;
        zoom = 1;
        showToast(t("toastCleared"));
    }

    function requestClearModel(): void {
        askConfirm(t("clearModelTitle"), [t("clearModelLine")], doClearModel);
    }

    function requestDeletePackage(): void {
        const pkg = selectedPackage;
        if (!pkg) {
            return;
        }
        const stats = packageStats(model, pkg.id);
        const lines = [
            tf("deletePackageQuestion", { name: packageTreeName(pkg) }),
            tf("deletePackageImpact", { pkgs: stats.packages, classes: stats.classes, interfaces: stats.interfaces, relations: stats.relations })
        ];
        const id = pkg.id;
        askConfirm(t("deletePackageTitle"), lines, () => {
            store.update((m) => {
                deletePackage(m, id);
            });
            selection = null;
            showToast(t("toastDeletedPackage"));
        });
    }

    function requestDeleteClassifier(): void {
        const classifier = selectedClassifier;
        if (!classifier) {
            return;
        }
        const impact = classifierDeleteImpact(model, classifier.id);
        const isIface = classifier.kind === "interface";
        const kindLabel = isIface ? t("kindInterface") : t("kindClass");
        const lines = [tf("deleteClassifierQuestion", { kind: kindLabel, name: classifierTreeName(classifier) })];
        if (impact.relations > 0) {
            lines.push(tf("deleteClassifierImpact", { n: impact.relations }));
        }
        const id = classifier.id;
        askConfirm(isIface ? t("deleteInterfaceTitle") : t("deleteClassTitle"), lines, () => {
            store.update((m) => {
                deleteClassifier(m, id);
            });
            selection = null;
            showToast(isIface ? t("toastDeletedInterface") : t("toastDeletedClass"));
        });
    }

    function requestDeleteRelation(): void {
        const relation = selectedRelation;
        if (!relation) {
            return;
        }
        const from = model.classifiers.find((item) => item.id === relation.fromId);
        const to = model.classifiers.find((item) => item.id === relation.toId);
        const lines = [tf("deleteRelationQuestion", { kind: relShort(relation.kind), from: classifierChipName(from), to: classifierChipName(to) })];
        const id = relation.id;
        askConfirm(t("deleteRelationTitle"), lines, () => {
            store.update((m) => {
                deleteRelation(m, id);
            });
            selection = null;
            showToast(t("toastDeletedRelation"));
        });
    }

    function onDuplicateClassifier(): void {
        const classifier = selectedClassifier;
        if (!classifier) {
            return;
        }
        const box: { id: string } = { id: "" };
        const options = english ? { suffix: t("duplicateSuffix"), unnamed: t("duplicateBase") } : undefined;
        store.update((m) => {
            const copy = duplicateClassifier(m, classifier.id, undefined, options);
            if (copy) {
                box.id = copy.id;
            }
        });
        if (box.id === "") {
            return;
        }
        selection = { type: "classifier", id: box.id };
        void focusFormName("classifier");
        showToast(t("toastDuplicated"));
    }

    function onLink(fromId: string, toId: string): void {
        const box: { result?: RelationResult } = {};
        store.update((m) => {
            box.result = addRelation(m, { kind: "ASSOCIATION", fromId, toId });
        });
        const result = box.result;
        if (!result) {
            return;
        }
        if (!result.ok) {
            showToast(tf("toastLinkFailed", { reason: localizeReason(result.reason, english) }));
            return;
        }
        const from = model.classifiers.find((item) => item.id === fromId);
        const to = model.classifiers.find((item) => item.id === toId);
        selection = { type: "relation", id: result.relation.id };
        showToast(tf("toastLinkCreated", { from: classifierChipName(from), to: classifierChipName(to) }), 3400);
    }

    function onSelectRelation(relationId: string): void {
        selection = { type: "relation", id: relationId };
    }

    /** v0.2.0 §10.8: after creating an association class, select the new node and focus its name input. */
    function onSelectClassifierFromRelation(classifierId: string): void {
        selection = { type: "classifier", id: classifierId };
        void focusFormName("classifier");
    }

    /** Package move/resize release: persist the geometry override (move passes {x,y}; resize passes all four). */
    function onCommitPackageLayout(id: string, patch: PackageLayoutOverride): void {
        store.update((m) => {
            setPackageLayoutOverride(m, id, patch);
        });
    }

    /** Class / interface resize release (v0.2.0 §10.10): persist {x, y, w, h}; moving later preserves w / h. */
    function onCommitClassifierLayout(id: string, patch: ClassifierLayoutOverride): void {
        store.update((m) => {
            setClassifierLayoutOverride(m, id, patch);
        });
    }

    function requestResetLayout(): void {
        if (!hasManualLayout) {
            return;
        }
        askConfirm(
            t("resetLayout"),
            [t("resetLayoutConfirmLine")],
            () => {
                store.update((m) => {
                    clearLayoutOverrides(m);
                });
                showToast(t("resetLayoutDone"));
            },
            t("resetLayout")
        );
    }

    /**
     * Node body drop (spec v1.3 §2.9): commit effective package ownership + manual position in ONE
     * store update. `position` is relative to the target package frame, or world coordinates
     * (before page normalization) when the node is dropped outside every package.
     */
    function onDropClassifier(id: string, targetPackageId: string | null, position: ClassifierLayoutOverride): void {
        const node = model.classifiers.find((item) => item.id === id);
        if (!node) {
            return;
        }
        const current = node.packageId ?? null;
        const name = classifierChipName(node);
        const pkgLabel = (pid: string): string => {
            const pkg = model.packages.find((item) => item.id === pid);
            return pkg ? packageTreeName(pkg) : t("unnamedPackage");
        };
        selection = { type: "classifier", id };
        store.update((m) => {
            // v0.2.0 §10.10: moving a node (same package / in-out / into another package) keeps its
            // w / h size override; only the position changes. moveClassifier clears the whole entry,
            // so carry the previous w / h across explicitly.
            const prev = m.layout?.classifiers?.[id];
            const moved: ClassifierLayoutOverride = { x: position.x, y: position.y };
            if (prev?.w !== undefined) {
                moved.w = prev.w;
            }
            if (prev?.h !== undefined) {
                moved.h = prev.h;
            }
            moveClassifier(m, id, targetPackageId);
            setClassifierLayoutOverride(m, id, moved);
        });
        if (targetPackageId !== null && targetPackageId !== current) {
            showToast(tf("toastNodeMovedIn", { name, pkg: pkgLabel(targetPackageId) }));
        } else if (targetPackageId === null && current !== null) {
            showToast(tf("toastNodeMovedOut", { name }));
        } else {
            showToast(tf("toastNodeMoved", { name }));
        }
    }

    // ---- Export flow (spec v1.1 §6) ----

    function locateIssue(issue: ValidationIssue | null): void {
        if (!issue) {
            return;
        }
        if (issue.ownerKind === "model") {
            selection = null;
            return;
        }
        if (!issue.ownerId) {
            return;
        }
        if (issue.ownerKind === "package") {
            selection = { type: "package", id: issue.ownerId };
        } else if (issue.ownerKind === "classifier") {
            selection = { type: "classifier", id: issue.ownerId };
        } else if (issue.ownerKind === "relation") {
            selection = { type: "relation", id: issue.ownerId };
        }
    }

    function handleExportClick(): void {
        const gate = checkExportGate(model);
        if (!gate.ok && gate.first) {
            locateIssue(gate.first);
            showToast(tf("exportBlocked", { reason: localizeReason(gate.first.message, english) }));
            return;
        }
        try {
            const result = exportClassDiagram(model, {
                lang: english ? "en" : "zh",
                now: now ? now() : new Date()
            });
            exportState = result;
            exportError = "";
            exportBusy = false;
        } catch (error) {
            showToast(tf("exportFailed", { message: error instanceof Error ? error.message : String(error) }));
        }
    }

    async function runExport(): Promise<void> {
        const current = exportState;
        if (!current || exportBusy) {
            return;
        }
        exportBusy = true;
        exportError = "";
        const blob = new Blob([current.xml], { type: "application/xml;charset=utf-8" });
        try {
            const outcome = await saveBlobFile(
                current.fileName,
                blob,
                { mimeType: "application/xml;charset=utf-8", extension: ".drawio", description: "Draw.io" },
                saveDeps ?? {}
            );
            exportBusy = false;
            if (outcome === "saved") {
                exportState = null;
                showToast(tf("exportSuccess", { file: current.fileName }), 3600);
            }
            // "cancelled" (browser picker): no error, no file, model unchanged, dialog stays open.
        } catch (error) {
            exportBusy = false;
            exportError = tf("exportFailed", { message: error instanceof Error ? error.message : String(error) });
        }
    }

    async function copyExportXml(): Promise<void> {
        if (!exportState) {
            return;
        }
        const copied = await copyTextToClipboard(exportState.xml);
        showToast(copied ? t("exportCopied") : t("exportCopyFailed"));
    }

    function closeExportDialog(): void {
        if (exportBusy) {
            return;
        }
        exportState = null;
        exportError = "";
    }

    onMount(() => {
        const unsubscribe = subscribeExportRequest(() => {
            handleExportClick();
        });
        if (consumeExportRequest()) {
            handleExportClick();
        }
        // Wheel listeners need { passive: false } so Ctrl/⌘ + wheel can preventDefault and zoom.
        scrollEl?.addEventListener("wheel", onCanvasWheel, { passive: false });
        return () => {
            unsubscribe();
            scrollEl?.removeEventListener("wheel", onCanvasWheel);
        };
    });
</script>

<div class="uml-model-panel">
    <div class="uml-topbar-shell">
    <header class="uml-topbar">
        <div class="uml-brand">
            <span class="uml-brand-ico" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="18" height="18">
                    <rect x="2.5" y="4" width="19" height="16" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.8" />
                    <path d="M2.5 9h19M2.5 14.5h19" stroke="currentColor" stroke-width="1.5" />
                </svg>
            </span>
            <span class="uml-brand-name">{t("brandName")}</span>
        </div>
        <div class="uml-top-mid">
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
                    value={model.name}
                    oninput={(event) => onModelName(event.currentTarget.value)}
                />
            </label>
            <span class="uml-save" data-testid="save-status" data-state={saveState} title={storeState.error || ""}>
                {saveText}
                {#if storeState.error}
                    <button class="uml-btn sm" type="button" data-testid="save-retry" onclick={() => void store.flush()}>{t("retry")}</button>
                {/if}
            </span>
        </div>
        <div class="uml-top-actions">
            <button id="uml-btn-help" class="uml-btn ghost" type="button" onclick={() => (helpOpen = true)}>{t("btnHelp")}</button>
            <button
                id="uml-btn-sample"
                class="uml-btn ghost"
                type="button"
                onclick={requestLoadSample}>{t("btnSample")}</button
            >
            <button
                id="uml-btn-export"
                class="uml-btn primary"
                type="button"
                disabled={exportBusy}
                onclick={handleExportClick}
            >
                <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
                    <path d="M12 3v12m0 0 4.5-4.5M12 15 7.5 10.5M4 19h16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
                </svg>
                {t("btnExport")}
            </button>
        </div>
    </header>
    </div>

    {#if noticeText && !noticeDismissed}
        <div class="uml-notice" role="status" data-testid="notice-bar">
            <span>{noticeText}</span>
            <button class="uml-x-btn" type="button" aria-label={t("dismissAria")} onclick={() => (noticeDismissed = true)}>✕</button>
        </div>
    {/if}

    <main id="uml-workspace" class="uml-workspace">
        <ModelTree
            {model}
            {selection}
            onSelect={setSelection}
            onAddPackage={addTopPackage}
            onAddClass={addClassInContext}
            onAddInterface={addInterfaceInContext}
        />

        <section class="uml-pane uml-canvas-pane" aria-label={t("canvasAria")}>
            <div class="uml-canvas-cap">
                <span id="uml-canvas-caption" data-testid="canvas-caption">
                    {isEmptyModel ? t("canvasCaptionEmpty") : tf("canvasCaption", { w: layoutSize.w, h: layoutSize.h })}
                </span>
                <div class="uml-cap-right">
                    <span class="uml-cap-hint">{t("canvasHint")}</span>
                    <div class="uml-zoom-tools" role="toolbar" aria-label={t("zoomToolbarAria")}>
                        <button
                            id="uml-zoom-out"
                            class="uml-zoom-btn"
                            type="button"
                            disabled={isEmptyModel || zoomAtMin}
                            title={t("zoomOutTitle")}
                            aria-label={t("zoomOut")}
                            onclick={() => void zoomStep(-1)}>−</button
                        >
                        <button
                            id="uml-zoom-pct"
                            class="uml-zoom-pct"
                            type="button"
                            data-testid="zoom-pct"
                            disabled={isEmptyModel}
                            title={t("zoomResetTitle")}
                            aria-label={tf("zoomPctAria", { pct: zoomPct })}
                            onclick={() => void zoomReset100()}>{zoomPct}</button
                        >
                        <button
                            id="uml-zoom-in"
                            class="uml-zoom-btn"
                            type="button"
                            disabled={isEmptyModel || zoomAtMax}
                            title={t("zoomInTitle")}
                            aria-label={t("zoomIn")}
                            onclick={() => void zoomStep(1)}>＋</button
                        >
                        <button
                            id="uml-zoom-fit"
                            class="uml-btn ghost sm"
                            type="button"
                            disabled={isEmptyModel}
                            title={t("zoomFitTitle")}
                            onclick={() => void zoomFit()}>{t("zoomFit")}</button
                        >
                        <button
                            id="uml-reset-layout"
                            class="uml-btn ghost sm"
                            type="button"
                            disabled={!hasManualLayout}
                            title={t("resetLayoutTitle")}
                            onclick={requestResetLayout}>{t("resetLayout")}</button
                        >
                    </div>
                </div>
            </div>
            <div class="uml-canvas-scroll" bind:this={scrollEl}>
                <div class="uml-canvas-stage">
                    {#if isEmptyModel}
                        <div class="uml-empty-state" data-testid="empty-state">
                            <div class="uml-empty-ico" aria-hidden="true">✦</div>
                            <h4>{t("emptyTitle")}</h4>
                            <p>{t("emptyDesc")}</p>
                            <div class="uml-empty-acts">
                                <button id="uml-empty-add-class" class="uml-btn primary" type="button" data-testid="empty-add-class" onclick={addFirstClass}>
                                    {t("emptyAddClass")}
                                </button>
                                <button id="uml-empty-sample" class="uml-btn" type="button" data-testid="empty-sample" onclick={requestLoadSample}>
                                    {t("emptySample")}
                                </button>
                            </div>
                        </div>
                    {:else}
                        <ClassPreview
                            {model}
                            {selection}
                            {zoom}
                            interactive={!confirmState && !helpOpen && !exportState}
                            onSelect={setSelection}
                            onLink={onLink}
                            onDropClassifier={onDropClassifier}
                            onCommitClassifierLayout={onCommitClassifierLayout}
                            onCommitPackageLayout={onCommitPackageLayout}
                            onToast={showToast}
                        />
                    {/if}
                </div>
            </div>
            <div class="uml-toast" class:show={toastMsg !== ""} role="status" aria-live="polite" data-testid="toast">{toastMsg}</div>
        </section>

        <aside id="uml-form" class="uml-pane uml-form-pane" aria-label={t("formAria")}>
            {#if selectedPackage}
                <PackageForm
                    bind:this={packageForm}
                    {store}
                    packageId={selectedPackage.id}
                    onAddChild={onPackageAddChild}
                    onDelete={requestDeletePackage}
                />
            {:else if selectedClassifier}
                {#key selectedClassifier.id}
                    <ClassifierForm
                        bind:this={classifierForm}
                        {store}
                        classifierId={selectedClassifier.id}
                        onToast={showToast}
                        onSelectRelation={onSelectRelation}
                        onDuplicate={onDuplicateClassifier}
                        onDelete={requestDeleteClassifier}
                    />
                {/key}
            {:else if selectedRelation}
                {#key selectedRelation.id}
                    <RelationForm
                        {store}
                        relationId={selectedRelation.id}
                        onToast={showToast}
                        onDelete={requestDeleteRelation}
                        onSelectClassifier={onSelectClassifierFromRelation}
                    />
                {/key}
            {:else}
                <ModelInfoForm {model} onModelName={onModelName} onLoadSample={requestLoadSample} onClear={requestClearModel} />
            {/if}
        </aside>
    </main>

    {#if helpOpen}
        <HelpDialog onClose={() => (helpOpen = false)} />
    {/if}

    {#if confirmState}
        <ConfirmDialog title={confirmState.title} lines={confirmState.lines} confirmLabel={confirmState.confirmLabel} onConfirm={onConfirmOk} onCancel={onConfirmCancel} />
    {/if}

    {#if exportState}
        <ExportDialog
            result={exportState}
            busy={exportBusy}
            error={exportError}
            onClose={closeExportDialog}
            onCopy={() => void copyExportXml()}
            onExport={() => void runExport()}
        />
    {/if}

</div>

<svelte:window onkeydown={onWindowKeydown} />
